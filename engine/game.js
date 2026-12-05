// Redline game engine. Pure game logic, no networking.
//
// Round structure
//   1. PLAN     (simultaneous, secret): pick a gear and play that many cards.
//   2. RESOLVE  (leader first): reveal → move → react (boost / cool / draft /
//               discard) → corner checks → refill hand.
//   3. Round end: finishers are placed, next round begins.
//
// Every number that matters lives in `rules` (see mods/core/mod.json), and
// mods can hook into the flow with api.on(event, fn). See MODDING.md.

import { builtinEffects } from './effects.js';
import { botPlan, botReact, botUnderdog, botDraft, botDiscard } from './bot.js';
import { clone, makeRng, mod, GameError } from './util.js';

const KIND_DEFAULTS = {
  smoke: { playable: 'forced', discardable: false, coolable: true },
  throttle: { playable: 'always', discardable: true, coolable: false },
  special: { playable: 'always', discardable: true, coolable: false },
};

export function normalizeCard(def) {
  const kind = def.kind || 'throttle';
  return {
    value: 0,
    effects: [],
    text: '',
    ...(KIND_DEFAULTS[kind] || KIND_DEFAULTS.special),
    ...def,
    kind,
  };
}

const err = (msg) => new GameError(msg);
// Only mention autopilot once per turn.
const t0Logged = (game, pid) => {
  const t = game.turn;
  if (!t || t.pid !== pid || t.autoLogged) return false;
  return (t.autoLogged = true);
};
const STAGE_NAMES = { move: 'move', underdog: 'last-place bonus', react: 'cool / boost', draft: 'draft', corners: 'corner check', discard: 'discard', draw: 'draw' };

export class Game {
  constructor({ content, roster, seed = Date.now(), clock = Date.now }) {
    this.content = content;
    this.rules = content.rules;
    this.cards = content.cards;
    this.map = content.map;
    this.N = this.map.spaces;
    this.lanes = this.rules.lanes || this.map.lanes || 2;
    // Sprint tracks run once from a start line to a separate finish line.
    this.sprint = this.map.type === 'sprint';
    this.laps = this.sprint ? 1 : this.rules.laps || this.map.laps || 2;
    this.rng = makeRng(seed);
    this.clock = clock;
    this.hooks = content.hooks || {};
    this.effects = { ...builtinEffects, ...(content.effects || {}) };

    this.round = 0;
    this.phase = 'setup';
    this.log = [];
    this.notices = {};
    this.modState = {};
    this.turn = null;
    this.queue = [];
    this.turnIndex = -1;
    this.deadline = null;
    this.phaseStartedAt = clock();
    this.nextPlace = 1;
    this.finishSeq = 0;
    this.uid = 1;
    this.version = 0;
    this.history = []; // one entry per completed turn, for the race review

    const grid = this.shuffle(roster.slice());
    this.players = grid.map((r, i) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      bot: !!r.bot,
      car: { pos: -1 - Math.floor(i / this.lanes), lane: i % this.lanes, gear: this.rules.startGear },
      engine: this.rules.engineSmoke,
      deck: [],
      hand: [],
      discard: [],
      plan: null,
      skipTurns: 0,
      underdog: false,
      finished: false,
      retired: false,
      place: null,
      finishRound: null,
      last: null,
      stats: { spinouts: 0, smokePaid: 0, boosts: 0, drafts: 0, distance: 0 },
    }));
  }

  // ───────────────────────────── setup ─────────────────────────────

  start() {
    for (const p of this.players) {
      for (const [id, count] of Object.entries(this.rules.deck)) {
        for (let i = 0; i < count; i++) p.deck.push(this.makeCard(id));
      }
      this.shuffle(p.deck);
    }
    this.emit('raceStart');
    for (const p of this.players) this.refill(p);
    this.logMsg(`Lights out at ${this.map.name}! ${this.laps} lap${this.laps > 1 ? 's' : ''}.`, 'big');
    this.startRound();
  }

  // ───────────────────────────── helpers (also the mod API) ─────────────────────────────

  player(id) {
    return this.players.find((p) => p.id === id);
  }

  makeCard(id) {
    if (!this.cards[id]) throw err(`Unknown card "${id}"`);
    return { uid: this.uid++, id };
  }

  random() {
    return this.rng();
  }

  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /** Draw one card, reshuffling the discard pile into the deck when needed. */
  draw(p) {
    if (!p.deck.length) {
      if (!p.discard.length) return null;
      p.deck = this.shuffle(p.discard);
      p.discard = [];
    }
    return p.deck.pop();
  }

  refill(p) {
    while (p.hand.length < this.rules.handSize) {
      const c = this.draw(p);
      if (!c) break;
      p.hand.push(c);
    }
  }

  /** Add a fresh card to a player's hand / discard / deck. */
  addCard(p, id, to = 'discard') {
    const c = this.makeCard(id);
    if (to === 'hand') p.hand.push(c);
    else if (to === 'deckTop') p.deck.push(c);
    else if (to === 'deck') {
      p.deck.push(c);
      this.shuffle(p.deck);
    } else p.discard.push(c);
    return c;
  }

  /** Move up to n Smoke from the engine into the discard pile. Returns how many moved. */
  gainSmoke(p, n) {
    const k = Math.max(0, Math.min(n, p.engine));
    p.engine -= k;
    for (let i = 0; i < k; i++) p.discard.push(this.makeCard(this.rules.smokeCard));
    return k;
  }

  /**
   * Flip cards from the deck until `pred(def)` matches. Non-matches go to
   * discard. The match goes to `into` (default: the turn's flipped cards,
   * kept apart from the cards the player actually played).
   */
  revealUntil(p, turn, pred, into = turn?.flipped) {
    const guard = p.deck.length + p.discard.length + 1;
    for (let i = 0; i < guard; i++) {
      const c = this.draw(p);
      if (!c) return null;
      turn?.revealed.push(c.id);
      if (pred(this.cards[c.id])) {
        (into || p.discard).push(c);
        return c;
      }
      p.discard.push(c);
    }
    return null;
  }

  logMsg(text, kind = 'info') {
    this.log.push({ r: this.round, text, kind });
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
  }

  /** Mods: show a banner to everyone. Pass null text to remove it. */
  setNotice(id, text) {
    if (text == null) delete this.notices[id];
    else this.notices[id] = String(text);
  }

  emit(event, ...args) {
    for (const fn of this.hooks[event] || []) {
      try {
        fn(this, ...args);
      } catch (e) {
        console.error(`[mod hook ${event}]`, e);
        this.logMsg(`⚠ Mod error during "${event}": ${e.message}`, 'error');
      }
    }
  }

  onTrack() {
    return this.players.filter((p) => !p.finished && !p.retired);
  }

  /** Racers still running, leader first. */
  runningOrder() {
    return this.onTrack().sort((a, b) => b.car.pos - a.car.pos || a.car.lane - b.car.lane);
  }

  /** Full classification: finished (by place), running, retired. */
  standings() {
    const fin = this.players
      .filter((p) => p.finished)
      .sort((a, b) => (a.place ?? 1e9) - (b.place ?? 1e9) || a.finishRound - b.finishRound || b.car.pos - a.car.pos);
    const ret = this.players.filter((p) => p.retired && !p.finished);
    return [...fin, ...this.runningOrder(), ...ret];
  }

  lapOf(p) {
    return Math.min(this.laps, Math.max(1, Math.floor(p.car.pos / this.N) + 1));
  }

  /** Which physical space a position is on (loops wrap around; sprints don't). */
  wrap(pos) {
    return this.sprint ? pos : mod(pos, this.N);
  }

  /** How many spaces `to` is ahead of `from` (on a loop, measured forwards around the lap). */
  ahead(from, to) {
    return this.sprint ? to - from : mod(to - from, this.N);
  }

  /** Position a car must reach to finish. */
  finishPos() {
    return this.laps * this.N;
  }

  carsAt(pos, except) {
    const s = this.wrap(pos);
    return this.onTrack().filter((q) => q !== except && this.wrap(q.car.pos) === s);
  }

  spaceFull(pos, except) {
    return this.carsAt(pos, except).length >= this.lanes;
  }

  freeLane(pos, except) {
    const used = new Set(this.carsAt(pos, except).map((q) => q.car.lane));
    for (let l = 0; l < this.lanes; l++) if (!used.has(l)) return l;
    return 0;
  }

  /** Where would a car end up moving n spaces forward (blocked by full spaces)? */
  simulateMove(p, n, from = p.car.pos) {
    let target = from + Math.max(0, n);
    while (target > from && this.spaceFull(target, p)) target--;
    return target;
  }

  /** Move forward up to n spaces. Returns spaces actually moved. */
  moveCar(p, n) {
    const start = p.car.pos;
    const target = this.simulateMove(p, n);
    if (target === start) return 0;
    p.car.lane = this.freeLane(target, p);
    p.car.pos = target;
    p.stats.distance += target - start;
    return target - start;
  }

  /** Put a car at `pos`, or the first free space behind it. */
  placeCar(p, pos) {
    let target = pos;
    for (let i = 0; i < this.N * this.lanes && this.spaceFull(target, p); i++) target--;
    p.car.lane = this.freeLane(target, p);
    p.car.pos = target;
  }

  // ───────────────────────────── corners ─────────────────────────────

  /** Corner limit after mods (e.g. weather) have had their say. */
  cornerLimit(corner) {
    const info = { limit: corner.limit };
    this.emit('cornerLimit', corner, info);
    return info.limit;
  }

  /** Corners whose line is crossed moving from `from` to `to` (absolute positions). */
  cornersCrossed(from, to) {
    const out = [];
    to = Math.min(to, this.finishPos()); // corners after the finish line don't count
    if (to <= from) return out;
    for (const corner of this.map.corners) {
      if (this.sprint) {
        if (from < corner.space && corner.space <= to) out.push({ corner, boundary: corner.space });
        continue;
      }
      let b = corner.space + Math.ceil((from + 1 - corner.space) / this.N) * this.N;
      for (; b <= to; b += this.N) out.push({ corner, boundary: b });
    }
    return out.sort((a, b) => a.boundary - b.boundary);
  }

  /** Total Smoke owed for crossing corners between from→to at `speed`. */
  cornerCost(from, to, speed) {
    let total = 0;
    const each = [];
    for (const { corner } of this.cornersCrossed(from, to)) {
      const limit = this.cornerLimit(corner);
      const cost = Math.ceil(Math.max(0, speed - limit) * this.rules.corners.smokePerExcess);
      each.push({ space: corner.space, limit, cost });
      total += cost;
    }
    return { total, each };
  }

  // ───────────────────────────── round flow ─────────────────────────────

  underdogCount() {
    const counts = this.rules.underdog.counts || { 2: 1 };
    let k = 0;
    for (const [threshold, n] of Object.entries(counts)) if (this.players.length >= Number(threshold)) k = n;
    return k;
  }

  setDeadline(seconds) {
    this.deadline = seconds > 0 ? this.clock() + seconds * 1000 : null;
  }

  startRound() {
    this.round++;
    if (this.round > this.rules.finish.maxRounds) return this.endRace('Round limit reached.');
    const running = this.runningOrder();
    if (!running.length) return this.endRace();

    for (const p of this.players) {
      p.underdog = false;
      p.plan = null;
    }
    const ud = this.rules.underdog;
    if (ud.enabled && running.length >= 2) {
      const k = Math.min(this.underdogCount(), running.length - 1);
      if (k > 0) running.slice(-k).forEach((p) => (p.underdog = true));
    }
    for (const p of running) {
      if (p.skipTurns > 0) {
        p.plan = { skip: true };
        p.skipTurns--;
      }
    }
    this.phase = 'plan';
    this.phaseStartedAt = this.clock();
    this.setDeadline(this.rules.timers.plan);
    this.planDeadline = this.deadline;
    this.graceUntil = null;
    this.emit('roundStart');
    this.version++;
    this.checkAllPlanned();
  }

  cardsRequired(p, gear) {
    const need = this.rules.gears[gear]?.cards ?? 0;
    const eligible = p.hand.filter((c) => this.cards[c.id].playable !== 'never').length;
    return Math.min(need, eligible);
  }

  shiftCost(p, gear) {
    const sh = this.rules.shifting;
    const diff = Math.abs(gear - p.car.gear);
    return Math.max(0, diff - sh.freeShift) * sh.smokePerExtraGear;
  }

  validatePlan(p, gear, uids) {
    gear = Number(gear);
    if (!this.rules.gears[gear]) return { error: 'Invalid gear.' };
    const diff = Math.abs(gear - p.car.gear);
    if (diff > this.rules.shifting.maxShift) return { error: `You can shift at most ${this.rules.shifting.maxShift} gears at once.` };
    const shiftCost = this.shiftCost(p, gear);
    if (shiftCost > p.engine) return { error: 'Not enough Smoke in your engine to shift that far.' };
    const need = this.cardsRequired(p, gear);
    if (!Array.isArray(uids) || new Set(uids).size !== uids.length) return { error: 'Bad card selection.' };
    if (uids.length !== need) return { error: `Gear ${gear} plays exactly ${need} card${need === 1 ? '' : 's'}.` };
    const cards = uids.map((u) => p.hand.find((c) => c.uid === u));
    if (cards.some((c) => !c)) return { error: 'That card is not in your hand.' };
    const defs = cards.map((c) => this.cards[c.id]);
    if (defs.some((d) => d.playable === 'never')) return { error: 'One of those cards cannot be played.' };
    const forced = defs.filter((d) => d.playable === 'forced').length;
    const normal = p.hand.filter((c) => this.cards[c.id].playable === 'always').length;
    if (forced > Math.max(0, need - normal)) return { error: 'Smoke can only be played when you have nothing else to play.' };
    return { gear, uids, shiftCost };
  }

  submitPlan(pid, gear, uids) {
    if (this.phase !== 'plan') throw err('It is not the planning phase.');
    const p = this.player(pid);
    if (!p || p.finished || p.retired) throw err('You are not racing.');
    if (p.plan) throw err('You are already locked in.');
    const v = this.validatePlan(p, gear, uids);
    if (v.error) throw err(v.error);
    p.plan = { gear: v.gear, uids: v.uids, shiftCost: v.shiftCost };
    this.version++;
    this.checkAllPlanned();
  }

  /** Can a locked plan still be taken back under the current lock mode? */
  canRetract() {
    const mode = this.rules.planning?.lockMode;
    return this.phase === 'plan' && (mode === 'untilAll' || mode === 'untilFirstMove');
  }

  retractPlan(pid) {
    const p = this.player(pid);
    if (this.phase !== 'plan' || !p?.plan || p.plan.skip) throw err('Nothing to change.');
    if (!this.canRetract()) throw err('Your plan is locked in.');
    p.plan = null;
    if (this.graceUntil) {
      this.graceUntil = null;
      this.deadline = this.planDeadline;
    }
    this.version++;
  }

  checkAllPlanned() {
    if (this.phase !== 'plan' || !this.runningOrder().every((p) => p.plan)) return;
    const pl = this.rules.planning || {};
    const humansWaiting = this.runningOrder().some((p) => !p.bot && !p.plan.skip);
    if (pl.lockMode === 'untilFirstMove' && pl.graceSeconds > 0 && humansWaiting) {
      // Everyone is ready, but plans stay open until the first car moves.
      this.graceUntil = this.clock() + pl.graceSeconds * 1000;
      this.deadline = this.graceUntil;
      this.version++;
      return;
    }
    this.beginResolve();
  }

  /** Time-based progress (grace window). Returns true if something changed. */
  advance(now = this.clock()) {
    if (this.phase === 'plan' && this.graceUntil && now >= this.graceUntil) {
      this.beginResolve();
      return true;
    }
    return false;
  }

  beginResolve() {
    this.phase = 'resolve';
    this.deadline = null;
    this.graceUntil = null;
    this.queue = this.runningOrder().map((p) => p.id);
    this.turnIndex = -1;
    this.emit('resolveStart');
    this.nextTurn();
  }

  nextTurn() {
    for (;;) {
      this.turnIndex++;
      if (this.turnIndex >= this.queue.length) {
        this.turn = null;
        return this.endRound();
      }
      const p = this.player(this.queue[this.turnIndex]);
      if (!p || p.finished || p.retired) continue;
      if (!p.plan || p.plan.skip) {
        this.logMsg(`${p.name} sits this round out.`);
        p.last = { skipped: true };
        continue;
      }
      this.startTurn(p);
      return;
    }
  }

  turnSpeed(t) {
    return t.cardSpeed + t.bonusMove + t.boostSpeed;
  }

  cornerSpeedOf(t) {
    const r = this.rules;
    return (
      t.cardSpeed +
      (r.underdog.countsForCorners ? t.bonusMove : 0) +
      (r.boost.countsForCorners ? t.boostSpeed : 0) +
      (r.draft.countsForCorners ? t.draftMoved : 0) +
      t.cornerSpeedMod
    );
  }

  /** Smoke the player can still spend this turn (engine minus what they already owe). */
  available(p, t = this.turn) {
    return p.engine - (t && t.pid === p.id ? t.owed : 0);
  }

  // A turn is a fixed list of steps. Steps marked auto run by themselves;
  // the others wait for the player's "End step".
  //   move (auto) → underdog → react (cool / boost / cards, any order) → draft
  //   → corners (auto) → discard → draw (auto)
  startTurn(p) {
    const plan = p.plan;
    const gearDef = this.rules.gears[plan.gear];
    const t = (this.turn = {
      pid: p.id,
      startPos: p.car.pos,
      fromGear: p.car.gear,
      gear: plan.gear,
      played: [],
      flipped: [],
      boostCards: [],
      revealed: [],
      boostRevealed: [],
      cooled: [],
      cardSpeed: 0,
      bonusMove: 0,
      bonusTaken: false,
      boostSpeed: 0,
      boosts: 0,
      cool: gearDef.cool || 0,
      draftBonus: 0,
      draftMoved: 0,
      cornerSpeedMod: 0,
      drafted: false,
      owed: plan.shiftCost || 0, // paid in the discard step
      shaken: 0,
      discarded: 0,
      drew: 0,
      corners: [],
      stage: 'move',
      trail: [],
      startedAt: this.clock(),
    });
    if (plan.shiftCost) this.logMsg(`${p.name} jumps from gear ${t.fromGear} to ${plan.gear} (${plan.shiftCost} Smoke, paid at discard).`);
    p.car.gear = plan.gear;

    // MOVE (auto)
    for (const uid of plan.uids) {
      const i = p.hand.findIndex((c) => c.uid === uid);
      if (i >= 0) t.played.push(p.hand.splice(i, 1)[0]);
    }
    for (const card of t.played.slice()) this.playCard(p, card, t);
    const auto = p.underdog && this.underdogMode() === 'auto';
    if (auto) this.applyUnderdog(p, t, false);
    this.emit('beforeMove', p, t);
    const speed = t.cardSpeed + t.bonusMove;
    const moved = this.moveCar(p, speed);
    const names = t.played.map((c) => this.cards[c.id].name).join(', ');
    this.logMsg(
      `${p.name} (gear ${t.gear}) plays ${names || 'nothing'}${auto && t.bonusMove ? ` +${t.bonusMove} last-place bonus` : ''} → speed ${speed}` +
        (moved < speed ? ` (boxed in, moved ${moved})` : ''),
    );
    this.emit('afterMove', p, t);
    this.passStage(p, t, 'move', `speed ${speed}${moved < speed ? ` (moved ${moved})` : ''}`);
    this.setDeadline(this.rules.timers.react);
    this.enterStage(p, t, 'underdog');
  }

  underdogMode() {
    const u = this.rules.underdog;
    return !u.enabled ? 'off' : u.mode === 'auto' ? 'auto' : 'choice';
  }

  applyUnderdog(p, t, move = true) {
    t.bonusTaken = true;
    t.bonusMove += this.rules.underdog.bonusMove;
    t.cool += this.rules.underdog.bonusCool;
    if (move) {
      const moved = this.moveCar(p, this.rules.underdog.bonusMove);
      this.logMsg(`${p.name} takes the last-place bonus: +${moved}.`);
    }
  }

  passStage(p, t, id, detail = '', skipped = false) {
    t.trail.push({ id, d: detail, skipped });
    this.emit('stageEnd', p, t, id);
  }

  /** Does the player have anything to decide in this step? */
  stageIsManual(p, t, id) {
    if (id === 'underdog') return p.underdog && this.underdogMode() === 'choice';
    if (id === 'react') return true;
    if (id === 'draft') return this.canDraft(p, t);
    if (id === 'discard') return true;
    return false;
  }

  /** Go to step `id`, running automatic steps (and skipping empty ones) on the way. */
  enterStage(p, t, id) {
    const order = ['underdog', 'react', 'draft', 'corners', 'discard', 'draw'];
    for (let i = order.indexOf(id); i < order.length; i++) {
      const st = order[i];
      t.stage = st;
      if (st === 'corners') {
        t.corners = this.resolveCorners(p, t);
        this.passStage(p, t, 'corners', '');
        continue;
      }
      if (st === 'draw') return this.finishTurn(p, t);
      if (st === 'discard') this.startDiscard(p, t);
      if (this.stageIsManual(p, t, st)) {
        t.stageAt = this.clock();
        this.emit('stageStart', p, t, st);
        this.version++;
        return;
      }
      const why = { underdog: p.underdog ? 'automatic' : 'not last', draft: 'no car to draft' }[st] || '';
      if (st === 'underdog' && p.underdog) this.passStage(p, t, st, `+${t.bonusMove} speed`);
      else this.passStage(p, t, st, why, true);
    }
  }

  /** Discard step begins: Smoke owed this turn is paid and the played cards go to the discard pile. */
  startDiscard(p, t) {
    if (t.owed > 0) {
      const paid = this.gainSmoke(p, t.owed);
      p.stats.smokePaid += paid;
      t.paid = paid;
      this.logMsg(`${p.name} pays ${paid} Smoke.`);
    }
    t.owed = 0;
    p.discard.push(...t.played, ...t.flipped, ...t.boostCards);
    t.cleared = t.played.length + t.flipped.length + t.boostCards.length;
    t.played = [];
    t.flipped = [];
    t.boostCards = [];
  }

  playCard(p, card, t) {
    const def = this.cards[card.id];
    t.cardSpeed += def.value || 0;
    for (const eff of def.effects || []) {
      const fn = this.effects[eff.type];
      if (!fn) {
        this.logMsg(`⚠ Unknown card effect "${eff.type}" on ${def.name}.`, 'error');
        continue;
      }
      try {
        fn(this, { player: p, turn: t, card, def, params: eff });
      } catch (e) {
        console.error(e);
        this.logMsg(`⚠ Effect "${eff.type}" failed: ${e.message}`, 'error');
      }
    }
    this.emit('cardPlayed', p, card, def, t);
  }

  requireStage(pid, ...stages) {
    const t = this.turn;
    if (this.phase !== 'resolve' || !t || t.pid !== pid) throw err("It isn't your turn.");
    if (stages.length && !stages.includes(t.stage)) throw err(`You can't do that in the ${STAGE_NAMES[t.stage] || t.stage} step.`);
    return { p: this.player(pid), t };
  }

  draftDistance(t) {
    return this.rules.draft.distance + (t?.draftBonus || 0);
  }

  canDraft(p, t) {
    const d = this.rules.draft;
    if (!d.enabled || t.drafted) return false;
    if (this.turnSpeed(t) < (d.minSpeed ?? 0)) return false;
    return this.onTrack().some((q) => q !== p && this.ahead(p.car.pos, q.car.pos) <= d.range && this.ahead(p.car.pos, q.car.pos) >= 0);
  }

  boost(pid) {
    const { p, t } = this.requireStage(pid, 'react');
    const b = this.rules.boost;
    if (!b.enabled) throw err('Boosting is disabled.');
    if (t.boosts >= b.maxPerTurn) throw err('You already boosted this turn.');
    if (this.available(p, t) < b.smokeCost) throw err('Not enough Smoke in your engine.');
    this.gainSmoke(p, b.smokeCost); // boost Smoke is paid straight away
    p.stats.smokePaid += b.smokeCost;
    t.boosts++;
    p.stats.boosts++;
    const before = t.revealed.length;
    const found = this.revealUntil(p, t, (d) => d.kind === 'throttle', t.boostCards);
    t.boostRevealed.push(...t.revealed.splice(before));
    const info = { value: found ? this.cards[found.id].value || 0 : 0 };
    this.emit('boost', p, t, info);
    t.boostSpeed += info.value;
    const moved = this.moveCar(p, info.value);
    this.logMsg(`${p.name} boosts: +${info.value}${moved < info.value ? ` (moved ${moved})` : ''}.`);
    this.version++;
  }

  /** Cool one Smoke card from hand back into the engine. */
  cool(pid, uid) {
    const { p, t } = this.requireStage(pid, 'react');
    if (t.cooled.length >= t.cool) throw err(t.cool ? `You can cool at most ${t.cool} card${t.cool === 1 ? '' : 's'} this turn.` : `Gear ${t.gear} can't cool.`);
    const i = p.hand.findIndex((c) => c.uid === uid);
    if (i < 0 || !this.cards[p.hand[i].id].coolable) throw err('You can only cool Smoke cards from your hand.');
    t.cooled.push(p.hand.splice(i, 1)[0]);
    p.engine++;
    this.version++;
  }

  /** Take a cooled card back (changed your mind). */
  uncool(pid, uid) {
    const { p, t } = this.requireStage(pid, 'react');
    const i = t.cooled.findIndex((c) => c.uid === uid);
    if (i < 0) throw err('That card was not cooled.');
    if (this.available(p, t) < 1) throw err('That Smoke is already spent.');
    p.hand.push(t.cooled.splice(i, 1)[0]);
    p.engine--;
    this.version++;
  }

  /**
   * Finish the current step. Choices for this step:
   *   underdog: { underdog: true|false }   take the last-place bonus?
   *   draft:    { draft: true|false }
   *   discard:  { discard: [uid, …] }      optional discards from hand
   */
  endStep(pid, choice = {}) {
    const { p, t } = this.requireStage(pid);
    const st = t.stage;
    if (st === 'underdog') {
      if (choice.underdog) this.applyUnderdog(p, t);
      this.passStage(p, t, st, choice.underdog ? `+${t.bonusMove} speed` : 'declined');
      return this.enterStage(p, t, 'react');
    }
    if (st === 'react') {
      if (t.cooled.length) this.logMsg(`${p.name} cools ${t.cooled.length} Smoke.`);
      const bits = [];
      if (t.flipped.length) bits.push(`flipped ${t.flipped.map((c) => this.cards[c.id].name).join(', ')}`);
      if (t.boosts) bits.push(`boost +${t.boostSpeed}`);
      if (t.cooled.length) bits.push(`cooled ${t.cooled.length}`);
      this.passStage(p, t, st, bits.join(' · ') || '—');
      return this.enterStage(p, t, 'draft');
    }
    if (st === 'draft') {
      if (choice.draft) {
        t.draftMoved = this.moveCar(p, this.draftDistance(t));
        t.drafted = true;
        p.stats.drafts++;
        this.logMsg(`${p.name} drafts +${t.draftMoved}.`);
      }
      this.passStage(p, t, st, t.drafted ? `+${t.draftMoved}` : 'no draft');
      return this.enterStage(p, t, 'corners');
    }
    if (st === 'discard') {
      const discard = [...new Set(choice.discard || [])];
      for (const uid of discard) {
        const c = p.hand.find((x) => x.uid === uid);
        if (!c) throw err('Bad discard selection.');
        if (this.cards[c.id].discardable === false) throw err(`${this.cards[c.id].name} can't be discarded.`);
      }
      for (const uid of discard) p.discard.push(p.hand.splice(p.hand.findIndex((c) => c.uid === uid), 1)[0]);
      t.discarded = discard.length;
      const bits = [];
      if (t.paid) bits.push(`paid ${t.paid}♨`);
      bits.push(t.discarded ? `${t.discarded} card${t.discarded > 1 ? 's' : ''}` : 'no extra cards');
      this.passStage(p, t, st, bits.join(' · '));
      return this.enterStage(p, t, 'draw');
    }
    throw err('Nothing to finish.');
  }

  /** DRAW (auto): spin-out cards arrive, hand refills, finish line, next player. */
  finishTurn(p, t) {
    t.stage = 'draw';
    const f = t.shakenRule;
    for (let i = 0; i < t.shaken; i++) this.addCard(p, this.rules.shakenCard, f?.shakenTo || 'hand');
    const before = p.hand.length;
    this.refill(p);
    t.drew = Math.max(0, p.hand.length - before);
    this.passStage(p, t, 'draw', `drew ${t.drew}${t.shaken ? ` + ${t.shaken} ${this.cards[this.rules.shakenCard].name}` : ''}`);
    if (!p.retired && !p.finished && p.car.pos >= this.finishPos()) {
      p.finished = true;
      p.finishRound = this.round;
      p.finishSeq = this.finishSeq++;
      this.logMsg(`🏁 ${p.name} takes the chequered flag!`, 'big');
    }
    p.last = {
      round: this.round,
      gear: t.gear,
      cards: t.trailCards || [],
      flipped: t.flippedIds || [],
      boostCards: t.boostIds || [],
      revealed: t.revealed,
      speed: this.turnSpeed(t),
      cardSpeed: t.cardSpeed,
      bonusMove: t.bonusMove,
      boostSpeed: t.boostSpeed,
      boosted: t.boosts > 0,
      cooled: t.cooled.length,
      drafted: t.drafted,
      draftMoved: t.draftMoved,
      corners: t.corners,
      paid: t.paid || 0,
      discarded: t.discarded,
      drew: t.drew,
      trail: t.trail,
    };
    this.history.push({
      round: this.round,
      pid: p.id,
      gear: t.gear,
      speed: this.turnSpeed(t),
      boosted: t.boosts > 0,
      drafted: t.drafted,
      bonus: t.bonusTaken,
      smoke: (t.paid || 0) + t.boosts * this.rules.boost.smokeCost,
      spun: t.corners.some((c) => c.failed),
      pos: p.car.pos,
    });
    this.emit('turnEnd', p, t);
    this.turn = null;
    this.version++;
    this.nextTurn();
  }

  resolveCorners(p, t) {
    const speed = this.cornerSpeedOf(t);
    const results = [];
    // Card ids for the round summary, before the cards leave play.
    t.trailCards = t.played.map((c) => c.id);
    t.flippedIds = t.flipped.map((c) => c.id);
    t.boostIds = t.boostCards.map((c) => c.id);
    for (const { corner, boundary } of this.cornersCrossed(t.startPos, p.car.pos)) {
      const info = {
        corner,
        boundary,
        speed,
        limit: this.cornerLimit(corner),
        smokePerExcess: this.rules.corners.smokePerExcess,
      };
      this.emit('cornerCheck', p, t, info);
      const excess = Math.max(0, info.speed - info.limit);
      const cost = Math.ceil(excess * info.smokePerExcess);
      if (cost === 0) {
        results.push({ space: corner.space, limit: info.limit, speed: info.speed, cost: 0 });
        continue;
      }
      if (this.available(p, t) >= cost) {
        t.owed += cost; // paid in the discard step
        results.push({ space: corner.space, limit: info.limit, speed: info.speed, cost });
        this.logMsg(`${p.name} takes a ${info.limit} corner at ${info.speed}: ${cost} Smoke.`);
        continue;
      }
      info.cost = cost;
      info.fail = clone(this.rules.overspeedFail);
      this.emit('overspeedFail', p, t, info);
      this.applyOverspeedFail(p, t, info);
      results.push({ space: corner.space, limit: info.limit, speed: info.speed, cost, failed: true });
      break;
    }
    return results;
  }

  applyOverspeedFail(p, t, info) {
    const f = info.fail || {};
    p.stats.spinouts++;
    let paid = 0;
    if (f.payWhatYouCan) {
      paid = this.available(p, t);
      t.owed = p.engine; // the whole engine empties in the discard step
    }
    const what = `${p.name} overcooks a ${info.limit} corner at ${info.speed}`;
    if (f.retire) {
      p.retired = true;
      this.logMsg(`💥 ${what} and is out of the race!`, 'bad');
      return;
    }
    if (f.moveBack === 'beforeCorner') this.placeCar(p, info.boundary - 1 - (f.extraSpacesBack || 0));
    else if (f.moveBack === 'turnStart') this.placeCar(p, t.startPos);
    const sc = f.shakenCards || {};
    const n = sc[t.gear] ?? sc.default ?? 0;
    t.shaken += n; // they arrive in the draw step
    t.shakenRule = f;
    if (f.resetGear) p.car.gear = f.resetGear;
    if (f.skipTurns) p.skipTurns += f.skipTurns;
    const bits = [];
    if (paid) bits.push(`loses ${paid} more Smoke`);
    if (n) bits.push(`takes ${n} ${this.cards[this.rules.shakenCard].name}`);
    if (f.resetGear) bits.push(`drops to gear ${f.resetGear}`);
    if (f.skipTurns) bits.push(`misses ${f.skipTurns} round${f.skipTurns > 1 ? 's' : ''}`);
    this.logMsg(`💥 ${what} and spins out${bits.length ? ' — ' + bits.join(', ') : ''}.`, 'bad');
  }

  endRound() {
    const fresh = this.players.filter((p) => p.finished && p.place == null);
    fresh.sort(
      this.rules.finish.tiebreak === 'order'
        ? (a, b) => a.finishSeq - b.finishSeq
        : (a, b) => b.car.pos - a.car.pos || a.finishSeq - b.finishSeq,
    );
    for (const p of fresh) {
      p.place = this.nextPlace++;
      this.logMsg(`${p.name} finishes P${p.place}.`, 'big');
    }
    this.emit('roundEnd');
    if (!this.runningOrder().length) return this.endRace();
    if (this.rules.finish.endWhen === 'firstFinisherRound' && this.players.some((p) => p.finished)) return this.endRace();
    this.startRound();
  }

  endRace(reason) {
    for (const p of this.runningOrder()) {
      p.place = this.nextPlace++;
      p.classified = true;
    }
    for (const p of this.players.filter((p) => p.retired)) p.place = this.nextPlace++;
    this.phase = 'finished';
    this.deadline = null;
    this.turn = null;
    if (reason) this.logMsg(reason);
    this.logMsg(`Race over — ${this.standings()[0]?.name} wins!`, 'big');
    this.emit('raceEnd');
    this.version++;
  }

  // ───────────────────────────── automation ─────────────────────────────

  /** Who are we waiting on? [{pid, kind:'plan'|'react', stage}] */
  needsInput() {
    if (this.phase === 'plan') return this.runningOrder().filter((p) => !p.plan).map((p) => ({ pid: p.id, kind: 'plan' }));
    if (this.phase === 'resolve' && this.turn) return [{ pid: this.turn.pid, kind: 'react', stage: this.turn.stage }];
    return [];
  }

  /**
   * Let the built-in AI act for a player (bots, timeouts, disconnects).
   * Finishes their whole turn, or just the current step with { oneStep: true }.
   */
  autoPlay(pid, reason, { oneStep = false } = {}) {
    const p = this.player(pid);
    if (!p) return;
    if (this.phase === 'plan' && !p.plan && !p.finished && !p.retired) {
      const plan = botPlan(this, p);
      this.submitPlan(pid, plan.gear, plan.uids);
      if (reason) this.logMsg(`${p.name}: autopilot (${reason}).`, 'dim');
      return;
    }
    if (this.phase !== 'resolve' || this.turn?.pid !== pid) return;
    if (reason && t0Logged(this, pid)) this.logMsg(`${p.name}: autopilot (${reason}).`, 'dim');
    const t = this.turn;
    for (let guard = 0; this.turn === t && guard < 10; guard++) {
      const st = t.stage;
      if (st === 'underdog') this.endStep(pid, { underdog: botUnderdog(this, p) });
      else if (st === 'react') {
        const r = botReact(this, p);
        for (const uid of r.cool) this.cool(pid, uid);
        if (r.boost) {
          try {
            this.boost(pid);
          } catch {
            /* ignore */
          }
        }
        this.endStep(pid);
      } else if (st === 'draft') this.endStep(pid, { draft: botDraft(this, p) });
      else if (st === 'discard') this.endStep(pid, { discard: botDiscard(this, p) });
      else break;
      if (oneStep) break;
    }
  }

  // ───────────────────────────── client view ─────────────────────────────

  view(viewerId) {
    const me = this.player(viewerId);
    const t = this.turn;
    let turn = null;
    if (t) {
      const tp = this.player(t.pid);
      turn = {
        pid: t.pid,
        gear: t.gear,
        stage: t.stage,
        trail: t.trail,
        played: t.trailCards || t.played.map((c) => c.id),
        flipped: t.flippedIds || t.flipped.map((c) => c.id),
        boostCards: t.boostIds || t.boostCards.map((c) => c.id),
        cooled: t.cooled,
        owed: t.owed,
        paid: t.paid || 0,
        available: this.available(tp, t),
        bonusTaken: t.bonusTaken,
        corners: t.corners,
        shaken: t.shaken,
        boostRevealed: t.boostRevealed,
        revealed: t.revealed,
        speed: this.turnSpeed(t),
        cardSpeed: t.cardSpeed,
        bonusMove: t.bonusMove,
        boostSpeed: t.boostSpeed,
        boosts: t.boosts,
        cool: t.cool,
        startPos: t.startPos,
        cornerSpeed: this.cornerSpeedOf(t),
        canDraft: this.canDraft(tp, t),
        draftDistance: this.draftDistance(t),
      };
      if (tp === me) {
        const dTo = this.simulateMove(tp, turn.draftDistance);
        const extra = this.rules.draft.countsForCorners ? dTo - tp.car.pos : 0;
        const bonus = this.rules.underdog.bonusMove;
        const bTo = this.simulateMove(tp, bonus);
        turn.preview = {
          bonusTo: bTo,
          bonus: t.stage === 'underdog' ? this.cornerCost(t.startPos, bTo, turn.cornerSpeed + (this.rules.underdog.countsForCorners ? bonus : 0)) : null,
          stay: this.cornerCost(t.startPos, tp.car.pos, turn.cornerSpeed),
          draft: turn.canDraft ? this.cornerCost(t.startPos, dTo, turn.cornerSpeed + extra) : null,
          draftTo: dTo,
        };
      }
    }
    const r = this.rules;
    return {
      phase: this.phase,
      round: this.round,
      laps: this.laps,
      N: this.N,
      sprint: this.sprint,
      history: this.phase === 'finished' ? this.history : undefined,
      lanes: this.lanes,
      map: this.map,
      cornerLimits: this.map.corners.map((c) => this.cornerLimit(c)),
      deadline: this.deadline,
      graceUntil: this.graceUntil || null,
      canRetract: this.canRetract(),
      notices: Object.values(this.notices),
      rules: {
        gears: r.gears,
        shifting: r.shifting,
        boost: r.boost,
        draft: r.draft,
        underdog: r.underdog,
        corners: r.corners,
        handSize: r.handSize,
        overspeedFail: r.overspeedFail,
        smokeCard: r.smokeCard,
        shakenCard: r.shakenCard,
        timers: r.timers,
        planning: r.planning,
        engineSmoke: r.engineSmoke,
      },
      cards: this.cards,
      standings: this.standings().map((p) => p.id),
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        bot: p.bot,
        pos: p.car.pos,
        lane: p.car.lane,
        gear: p.car.gear,
        lap: this.lapOf(p),
        engine: p.engine,
        hand: p.hand.length,
        deck: p.deck.length,
        discard: p.discard.length,
        planned: !!p.plan && !p.plan.skip,
        skipping: !!p.plan?.skip || p.skipTurns > 0,
        underdog: p.underdog,
        finished: p.finished,
        retired: p.retired,
        classified: !!p.classified,
        place: p.place,
        last: p.last,
        stats: p.stats,
      })),
      turn,
      me: me
        ? {
            id: me.id,
            hand: me.hand,
            plan: me.plan,
            deckCount: me.deck.length,
            discardCount: me.discard.length,
            discardTop: me.discard.slice(-3).map((c) => c.id),
          }
        : null,
      log: this.log.slice(-80),
    };
  }
}
