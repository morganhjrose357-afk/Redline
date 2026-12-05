// Simple heuristic AI. Used for bot players and as "autopilot" when a
// human's turn timer runs out or they disconnect.

const AVG_REVEAL = 2.5;

function* combos(arr, k, start = 0, acc = []) {
  if (acc.length === k) {
    yield acc.slice();
    return;
  }
  for (let i = start; i <= arr.length - (k - acc.length); i++) {
    acc.push(arr[i]);
    yield* combos(arr, k, i + 1, acc);
    acc.pop();
  }
}

function estimate(game, p, gear, cards) {
  let speed = 0;
  let cool = game.rules.gears[gear].cool || 0;
  let smoke = 0;
  let cornerMod = 0;
  for (const c of cards) {
    const d = game.cards[c.id];
    speed += d.value || 0;
    for (const e of d.effects || []) {
      if (e.type === 'speed') speed += e.amount ?? 0;
      else if (e.type === 'reveal') speed += AVG_REVEAL * (e.count ?? 1) * (e.multiplier ?? 1);
      else if (e.type === 'cool') cool += e.amount ?? 1;
      else if (e.type === 'smoke') smoke += e.amount ?? 1;
      else if (e.type === 'cornerSpeed') cornerMod += e.amount ?? 0;
      else speed += 1; // unknown mod effect: assume it helps a little
    }
  }
  if (p.underdog) {
    speed += game.rules.underdog.bonusMove;
    cool += game.rules.underdog.bonusCool;
  }
  return { speed: Math.round(speed), cool, smoke, cornerMod };
}

export function botPlan(game, p) {
  const gears = Object.keys(game.rules.gears).map(Number).sort((a, b) => a - b);
  let best = null;
  for (const g of gears) {
    if (Math.abs(g - p.car.gear) > game.rules.shifting.maxShift) continue;
    const shiftCost = game.shiftCost(p, g);
    if (shiftCost > p.engine) continue;
    const need = game.cardsRequired(p, g);
    const seen = new Set();
    for (const combo of combos(p.hand, need)) {
      const sig = combo.map((c) => c.id).sort().join('|');
      if (seen.has(sig)) continue;
      seen.add(sig);
      const uids = combo.map((c) => c.uid);
      if (game.validatePlan(p, g, uids).error) continue;
      const score = scorePlan(game, p, g, combo, shiftCost);
      if (!best || score > best.score) best = { score, gear: g, uids };
    }
  }
  if (best) return best;
  // Fallback: stay in gear and play whatever is legal.
  const g = p.car.gear;
  const need = game.cardsRequired(p, g);
  const sorted = p.hand.slice().sort((a, b) => order(game, a) - order(game, b));
  return { gear: g, uids: sorted.slice(0, need).map((c) => c.uid) };
}

const order = (game, c) => ({ always: 0, forced: 1, never: 2 })[game.cards[c.id].playable] ?? 0;

function scorePlan(game, p, g, combo, shiftCost) {
  const e = estimate(game, p, g, combo);
  const smokeInHand = p.hand.filter((c) => game.cards[c.id].coolable && !combo.includes(c)).length;
  const coolUse = Math.min(e.cool, smokeInHand);
  const engineAfter = p.engine - shiftCost - e.smoke + coolUse;
  const from = p.car.pos;
  const cost = game.cornerCost(from, from + e.speed, e.speed + e.cornerMod).total;
  let score = e.speed;
  if (cost > engineAfter) score -= 25 + e.speed;
  else score -= cost * 1.4;
  score -= (shiftCost + e.smoke) * 1.2;
  score += coolUse * 0.9;
  // Look ahead: landing in a high gear right before a slow corner is risky.
  const land = from + e.speed;
  const next = game.cornersCrossed(land, land + game.N)[0];
  if (next) {
    const dist = next.boundary - land;
    const limit = game.cornerLimit(next.corner);
    const minNext = Math.max(1, g - 1) * 1.5;
    if (dist < g * 3 && minNext > limit) score -= (minNext - limit) * 0.8;
  }
  return score + game.random() * 0.3;
}

export function botUnderdog(game, p) {
  const t = game.turn;
  const bonus = game.rules.underdog.bonusMove;
  const speed = game.cornerSpeedOf(t);
  const stay = game.cornerCost(t.startPos, p.car.pos, speed).total;
  const to = game.simulateMove(p, bonus);
  const go = game.cornerCost(t.startPos, to, speed + (game.rules.underdog.countsForCorners ? bonus : 0)).total;
  const spare = game.available(p, t) + game.rules.underdog.bonusCool;
  return go <= stay || go <= spare - 2;
}

export function botReact(game, p) {
  const t = game.turn;
  const cool = p.hand.filter((c) => game.cards[c.id].coolable).slice(0, Math.max(0, t.cool - t.cooled.length)).map((c) => c.uid);
  const b = game.rules.boost;
  const spare = game.available(p, t) + cool.length;
  if (!b.enabled || t.boosts >= b.maxPerTurn || spare < b.smokeCost + 2) return { boost: false, cool };
  const worst = game.cornerSpeedOf(t) + (b.countsForCorners ? 5 : 0);
  const risk = game.cornerCost(t.startPos, p.car.pos + 5, worst).total;
  return { boost: risk === 0, cool };
}

export function botDraft(game, p) {
  const t = game.turn;
  if (!game.canDraft(p, t)) return false;
  const spare = game.available(p, t);
  const speed = game.cornerSpeedOf(t);
  const stay = game.cornerCost(t.startPos, p.car.pos, speed).total;
  const to = game.simulateMove(p, game.draftDistance(t));
  const extra = game.rules.draft.countsForCorners ? to - p.car.pos : 0;
  const go = game.cornerCost(t.startPos, to, speed + extra).total;
  if (go > spare) return false;
  return go <= stay || go <= Math.max(0, spare - 3);
}

export function botDiscard(game, p) {
  return p.hand
    .filter((c) => {
      const d = game.cards[c.id];
      return d.discardable !== false && d.kind === 'throttle' && (d.value || 0) <= 1 && p.car.gear >= 2;
    })
    .map((c) => c.uid);
}
