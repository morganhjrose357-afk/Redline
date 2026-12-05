// Headless test: runs full bot races on every track with every mod combo and
// checks the engine's invariants. Run with: npm test

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanMods, buildContent } from '../engine/mods.js';
import { Game } from '../engine/game.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const mods = await scanMods(path.join(root, 'mods'));
const broken = mods.filter((m) => m.error);
if (broken.length) throw new Error('Broken mods: ' + broken.map((m) => `${m.id}: ${m.error}`).join(', '));

const optional = mods.filter((m) => m.id !== 'core').map((m) => m.id);
const combos = [[], optional, ...optional.map((id) => [id])];
let races = 0;
let rounds = 0;
const failRules = [
  {},
  { overspeedFail: { retire: true } },
  { overspeedFail: { moveBack: 'turnStart', skipTurns: 1, payWhatYouCan: false } },
  { finish: { endWhen: 'firstFinisherRound' }, laps: 1 },
  { planning: { lockMode: 'untilFirstMove', graceSeconds: 3 } },
  { underdog: { mode: 'auto' } },
];

function check(game) {
  for (const p of game.players) {
    const inPlay = game.turn?.pid === p.id ? [...game.turn.played, ...game.turn.flipped, ...game.turn.boostCards] : [];
    const all = [...p.deck, ...p.hand, ...p.discard, ...inPlay];
    const uids = new Set(all.map((c) => c.uid));
    if (uids.size !== all.length) throw new Error(`duplicate card uid for ${p.name}`);
    const smoke = all.filter((c) => c.id === game.rules.smokeCard).length;
    if (p.engine < 0) throw new Error('negative engine');
    if (smoke + p.engine !== game.rules.engineSmoke) throw new Error(`smoke not conserved for ${p.name}: ${smoke}+${p.engine}`);
  }
  const occ = {};
  for (const p of game.onTrack()) {
    const k = `${game.wrap(p.car.pos)}:${p.car.lane}`;
    if (occ[k]) throw new Error(`two cars in ${k}`);
    occ[k] = 1;
  }
}

for (const modsOn of combos) {
  const allMaps = (await buildContent(mods, { mods: modsOn })).maps;
  for (const mapId of Object.keys(allMaps)) {
    for (const overrides of failRules) {
      for (const n of [1, 3, 6, 8]) {
        const content = await buildContent(mods, { mods: modsOn, mapId, overrides });
        const roster = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Bot ${i + 1}`, color: '#fff', bot: true }));
        const game = new Game({ content, roster, seed: races * 7919 + n });
        game.start();
        let guard = 0;
        while (game.phase !== 'finished') {
          const need = game.needsInput();
          if (!need.length && game.advance(Infinity)) continue;
          if (!need.length) throw new Error(`stuck in ${game.phase}`);
          game.autoPlay(need[0].pid, undefined, { oneStep: (guard & 1) === 0 });
          check(game);
          if (++guard > 20000) throw new Error('race did not end');
        }
        const errors = game.log.filter((l) => l.kind === 'error');
        if (errors.length) throw new Error(errors.map((e) => e.text).join('\n'));
        const places = game.players.map((p) => p.place).sort((a, b) => a - b);
        if (places.join() !== Array.from({ length: n }, (_, i) => i + 1).join()) throw new Error('bad places ' + places);
        // JSON round-trip of the view must work for the network layer.
        JSON.stringify(game.view('p0'));
        races++;
        rounds += game.round;
      }
    }
  }
}
console.log(`✔ ${races} races simulated, avg ${(rounds / races).toFixed(1)} rounds, mods: ${optional.join(', ')}`);
