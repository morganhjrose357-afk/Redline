// Finds the bends in a track and suggests a corner (line + speed limit) for each.
// Used by the track editor's "Auto corners" button and tools/fit-corners.mjs.

import { buildTrack } from './track-geom.js';

const wrapAngle = (a) => ((a + 540) % 360) - 180;

/** How much the road turns across space i (degrees, signed). */
export function bendAt(T, i) {
  const a = T.pointAt(T.sAtSpace(i - 1)).angle;
  const b = T.pointAt(T.sAtSpace(i + 1)).angle;
  return wrapAngle(b - a);
}

/**
 * Suggest corners for a map.
 *   minTurn:  total degrees a bend must turn to count as a corner (default 45)
 *   fast/slow: speed limits for the gentlest and the tightest bends (default 7 and 2)
 * Returns [{ space, limit }] sorted by space.
 */
export function autoCorners(map, { minTurn = 45, fast = 7, slow = 2 } = {}) {
  const T = buildTrack(map);
  const N = map.spaces;
  const loop = T.closed;
  const turn = [];
  for (let i = 0; i < N; i++) turn.push(bendAt(T, i) / 2); // per-space turning
  const BEND = 6; // degrees per space that counts as "turning"
  const sign = (v) => (Math.abs(v) < BEND ? 0 : Math.sign(v));

  // Group neighbouring turning spaces (same direction) into bends.
  const bends = [];
  let cur = null;
  const order = [];
  // On a loop, start scanning at a straight bit so no bend is split in two.
  let start = 0;
  if (loop) {
    let best = Infinity;
    for (let i = 0; i < N; i++)
      if (Math.abs(turn[i]) < best) {
        best = Math.abs(turn[i]);
        start = i;
      }
  }
  for (let k = 0; k < N; k++) order.push(loop ? (start + k) % N : k);
  for (const i of order) {
    const s = sign(turn[i]);
    if (s && cur && cur.sign === s) {
      cur.spaces.push(i);
      cur.total += turn[i];
    } else {
      if (cur) bends.push(cur);
      cur = s ? { sign: s, spaces: [i], total: turn[i] } : null;
    }
  }
  if (cur) bends.push(cur);

  const out = [];
  for (const b of bends) {
    const total = Math.abs(b.total);
    if (total < minTurn) continue;
    // Corner line at the apex (sharpest space).
    let apex = b.spaces[0];
    for (const i of b.spaces) if (Math.abs(turn[i]) > Math.abs(turn[apex])) apex = i;
    // Sharper bends (more turn per space) get lower limits; long hairpins lose a little more.
    // Tuned against the hand-made tracks: usually within 1 of what a designer picked.
    const sharp = Math.abs(turn[apex]);
    const limit = Math.max(slow, Math.min(fast, Math.round(8 - 0.13 * sharp - (total >= 150 ? 0.5 : 0))));
    if (!loop && apex === 0) continue; // a line on the start line can't be crossed
    out.push({ space: apex, limit });
  }
  return out.sort((a, b) => a.space - b.space);
}
