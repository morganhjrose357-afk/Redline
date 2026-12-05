// Track geometry: turns a map's control points into a smooth road and maps race
// positions (space index + lane) to x/y. Used by the game client and the map
// editor. Loop tracks ("type": "loop", the default) close back on themselves;
// sprint tracks ("type": "sprint") run from the first point to the last, with a
// straight run-up behind the start line for the grid and run-off past the finish.

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
}

const mirror = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1]];
const arcLength = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

export function isSprint(map) {
  return map?.type === 'sprint';
}

export function buildTrack(map) {
  const pts = map.path;
  const n = pts.length;
  const SEG = 28;
  const closed = !isSprint(map);
  let samples = [];
  let pre = 0; // road before the start line (sprints only)
  let postLen = 0; // road after the finish line (sprints only)
  if (closed) {
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const p3 = pts[(i + 2) % n];
      for (let j = 0; j < SEG; j++) samples.push(catmull(p0, p1, p2, p3, j / SEG));
    }
  } else {
    const main = [];
    for (let i = 0; i < n - 1; i++) {
      const p0 = i > 0 ? pts[i - 1] : mirror(pts[0], pts[1]);
      const p3 = i + 2 < n ? pts[i + 2] : mirror(pts[n - 1], pts[n - 2]);
      for (let j = 0; j < SEG; j++) main.push(catmull(p0, pts[i], pts[i + 1], p3, j / SEG));
    }
    main.push(pts[n - 1].slice());
    // Straight run-up for the starting grid and run-off past the finish.
    const space = arcLength(main) / map.spaces;
    const lanes = map.lanes || 2;
    pre = space * (Math.ceil(8 / lanes) + 1.5);
    const post = space * 3;
    postLen = post;
    const dir = (a, b) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    };
    const d0 = dir(main[1], main[0]);
    const d1 = dir(main[main.length - 2], main[main.length - 1]);
    const steps = (len) => Math.max(2, Math.ceil(len / 12));
    const before = [];
    for (let k = steps(pre); k > 0; k--) {
      const f = (k / steps(pre)) * pre;
      before.push([main[0][0] + d0[0] * f, main[0][1] + d0[1] * f]);
    }
    const after = [];
    for (let k = 1; k <= steps(post); k++) {
      const f = (k / steps(post)) * post;
      after.push([main[main.length - 1][0] + d1[0] * f, main[main.length - 1][1] + d1[1] * f]);
    }
    samples = [...before, ...main, ...after];
  }
  const m = samples.length;
  const cum = new Float64Array(m + 1);
  for (let i = 1; i <= m; i++) {
    const a = samples[i - 1];
    const b = samples[closed ? i % m : Math.min(i, m - 1)];
    cum[i] = cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  // Arc positions are measured from the start line.
  const full = closed ? cum[m] : cum[m - 1];
  const total = closed ? full : full - pre - postLen; // one lap / start line to finish line

  // Unit normals at each sample.
  const normals = samples.map((_, i) => {
    const a = samples[closed ? (i - 1 + m) % m : Math.max(0, i - 1)];
    const b = samples[closed ? (i + 1) % m : Math.min(m - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  });

  const cx = samples.reduce((s, p) => s + p[0], 0) / m;
  const cy = samples.reduce((s, p) => s + p[1], 0) / m;

  function pointAt(s) {
    if (closed) s = ((s % total) + total) % total;
    else s = Math.max(0, Math.min(full - 1e-6, s + pre));
    let lo = 0;
    let hi = m;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[closed ? (lo + 1) % m : Math.min(lo + 1, m - 1)];
    let segLen = cum[lo + 1] - cum[lo] || 1;
    if (!closed && lo >= m - 1) segLen = 1;
    const f = (s - cum[lo]) / segLen;
    const tx = (b[0] - a[0]) / segLen;
    const ty = (b[1] - a[1]) / segLen;
    return {
      x: a[0] + (b[0] - a[0]) * f,
      y: a[1] + (b[1] - a[1]) * f,
      tx,
      ty,
      nx: -ty,
      ny: tx,
      angle: (Math.atan2(ty, tx) * 180) / Math.PI,
    };
  }

  const N = map.spaces;
  const W = map.width || 46;
  const L = map.lanes || 2;

  // The racing line (lane 0) is the inside of the loop: whichever side of the
  // road the +normal points away from most of the time. A map can force it
  // with "racingLineSide": 1 or -1.
  let outward = 0;
  samples.forEach((p, i) => {
    outward += Math.sign(normals[i][0] * (p[0] - cx) + normals[i][1] * (p[1] - cy));
  });
  const inner = map.racingLineSide ?? (outward >= 0 ? -1 : 1);
  /** Lane 0 hugs the inside edge; higher lanes move outward. */
  const laneOffset = (l) => inner * ((L - 1) / 2 - l) * (W / L);

  /** +1 or -1: which normal direction points away from the middle of the track. */
  function outside(p) {
    const ax = p.x + p.nx * 10 - cx;
    const ay = p.y + p.ny * 10 - cy;
    const bx = p.x - p.nx * 10 - cx;
    const by = p.y - p.ny * 10 - cy;
    return ax * ax + ay * ay >= bx * bx + by * by ? 1 : -1;
  }

  return {
    closed,
    pre,
    post: postLen,
    total,
    samples,
    normals,
    N,
    width: W,
    lanes: L,
    laneOffset,
    inner,
    pointAt,
    outside,
    sAtBoundary: (i) => (i / N) * total,
    sAtSpace: (i) => ((i + 0.5) / N) * total,
    /** Continuous (unwrapped) arc position for an absolute race position. */
    sForPos: (pos) => ((pos + 0.5) / N) * total,
    /** Centre line as drawn (for sprints this includes the run-up and run-off). */
    road: samples,
    offsetPolyline(off) {
      return samples.map((p, i) => [p[0] + normals[i][0] * off, p[1] + normals[i][1] * off]);
    },
    carPoint(s, laneOff) {
      const p = pointAt(s);
      return { ...p, x: p.x + p.nx * laneOff, y: p.y + p.ny * laneOff };
    },
    /** Nearest arc position to (x, y) and its distance. */
    nearest(x, y) {
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i < m; i++) {
        const d = (samples[i][0] - x) ** 2 + (samples[i][1] - y) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      return { s: cum[best] - pre, dist: Math.sqrt(bd), index: best };
    },
  };
}
