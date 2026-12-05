// Moves each corner line onto the sharpest point of its bend (where the kerbs are).
// Usage: node tools/fit-corners.mjs mods/core/maps/harbor-loop.json [--write]
import fs from 'node:fs';
import { buildTrack } from '../public/shared/track-geom.js';

export function bendAt(T, i) {
  const a = T.pointAt(T.sAtSpace(i - 1)).angle;
  const b = T.pointAt(T.sAtSpace(i + 1)).angle;
  return ((b - a + 540) % 360) - 180;
}

for (const file of process.argv.slice(2).filter((f) => !f.startsWith('--'))) {
  const map = JSON.parse(fs.readFileSync(file, 'utf8'));
  const T = buildTrack(map);
  const out = [];
  for (const c of map.corners) {
    let best = c.space;
    for (let i = c.space - 1; i <= c.space + 3; i++) if (Math.abs(bendAt(T, i)) > Math.abs(bendAt(T, best))) best = i;
    const s = ((best % map.spaces) + map.spaces) % map.spaces;
    out.push(`${c.space}→${s}`);
    c.space = s;
  }
  console.log(file, out.join('  '));
  if (process.argv.includes('--write')) fs.writeFileSync(file, JSON.stringify(map, null, 2) + '\n');
}
