// Finds the bends in a track and suggests a corner (line + speed limit) for each.
// Used by the track editor's "Auto corners" button and tools/fit-corners.mjs.
//
// How it works: measure how much the road's heading changes across every space,
// group neighbouring spaces that turn the same way into bends, put the corner
// line where the bend is sharpest, and set the limit from how sharp that is.
// Long hairpins (150° or more) get two corners, one on the way in and one on
// the way out. The limit formula was fitted to 25 hand-set corners (the
// built-in tracks plus a player-made sprint, weighted towards the latter): it
// lands within 1 of the hand-set limit for 23 of them.

import { buildTrack } from './track-geom.js';

const wrapAngle = (a) => ((a + 540) % 360) - 180;

/** How much the road turns across space i (degrees, signed). */
export function turnAt(T, i) {
  return wrapAngle(T.pointAt(T.sAtBoundary(i + 1)).angle - T.pointAt(T.sAtBoundary(i)).angle);
}

/** Heading change over the 3 spaces around i (kept for older tools). */
export function bendAt(T, i) {
  return turnAt(T, i - 1) + turnAt(T, i) + turnAt(T, i + 1);
}

/** Suggested limit from the sharpest 3-space turn of a bend (degrees). */
export function limitFor(peak3, { fast = 7, slow = 1 } = {}) {
  return Math.max(slow, Math.min(fast, Math.round(12.87 - 2.17 * Math.log(Math.max(1, peak3)))));
}

/**
 * Suggest corners for a map. Options:
 *   minTurn   total degrees a bend must turn to get a corner (default 60)
 *   split     bends turning at least this much get an entry and an exit corner (default 150)
 *   fast/slow highest and lowest limits it will suggest (default 7 and 1)
 * Returns [{ space, limit }] sorted by space.
 */
export function autoCorners(map, { minTurn = 60, split = 150, fast = 7, slow = 1 } = {}) {
  const T = buildTrack(map);
  const N = map.spaces;
  const loop = T.closed;
  const turn = Array.from({ length: N }, (_, i) => turnAt(T, i));
  const at = (i) => (loop ? turn[((i % N) + N) % N] : turn[i] ?? 0);
  const three = (i) => at(i - 1) + at(i) + at(i + 1);
  const TURNING = 4; // degrees per space that count as part of a bend

  // On a loop, start scanning on the straightest space so no bend is cut in two.
  let start = 0;
  if (loop) for (let i = 1; i < N; i++) if (Math.abs(turn[i]) < Math.abs(turn[start])) start = i;

  const bends = [];
  let cur = null;
  for (let k = 0; k < N; k++) {
    const i = loop ? start + k : k; // unwrapped index on loops
    const t = at(i);
    const s = Math.abs(t) > TURNING ? Math.sign(t) : 0;
    if (s && cur && cur.sign === s) {
      cur.last = i;
      cur.total += t;
    } else {
      if (cur) bends.push(cur);
      cur = s ? { sign: s, first: i, last: i, total: t } : null;
    }
  }
  if (cur) bends.push(cur);

  // Sharpest point of part of a bend: the space with the biggest 3-space turn.
  const apex = (a, b) => {
    let best = a;
    for (let i = a; i <= b; i++) if (Math.abs(three(i)) > Math.abs(three(best))) best = i;
    return best;
  };
  const out = [];
  const add = (i) => {
    // The line goes on the boundary just before the sharpest space.
    let space = i;
    if (loop) space = ((space % N) + N) % N;
    else if (space < 1 || space > N - 1) return;
    if (out.some((c) => c.space === space)) return;
    out.push({ space, limit: limitFor(Math.abs(three(i)), { fast, slow }) });
  };
  for (const b of bends) {
    if (Math.abs(b.total) < minTurn) continue;
    const len = b.last - b.first + 1;
    if (Math.abs(b.total) >= split && len >= 5) {
      // Long hairpin: one corner on the way in, one on the way out.
      const third = Math.max(1, Math.floor(len / 3));
      add(apex(b.first, b.first + third - 1));
      add(apex(b.last - third + 1, b.last));
    } else add(apex(b.first, b.last));
  }
  return out.sort((a, b) => a.space - b.space);
}
