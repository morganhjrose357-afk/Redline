// Track geometry: turns a map's control points into a smooth closed loop and
// maps race positions (space index + lane) to x/y. Used by the game client and
// the map editor.

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
}

export function buildTrack(map) {
  const pts = map.path;
  const n = pts.length;
  const SEG = 28;
  const samples = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let j = 0; j < SEG; j++) samples.push(catmull(p0, p1, p2, p3, j / SEG));
  }
  const m = samples.length;
  const cum = new Float64Array(m + 1);
  for (let i = 1; i <= m; i++) {
    const a = samples[i - 1];
    const b = samples[i % m];
    cum[i] = cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cum[m];

  // Unit normals at each sample.
  const normals = samples.map((_, i) => {
    const a = samples[(i - 1 + m) % m];
    const b = samples[(i + 1) % m];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  });

  const cx = samples.reduce((s, p) => s + p[0], 0) / m;
  const cy = samples.reduce((s, p) => s + p[1], 0) / m;

  function pointAt(s) {
    s = ((s % total) + total) % total;
    let lo = 0;
    let hi = m;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[(lo + 1) % m];
    const segLen = cum[lo + 1] - cum[lo] || 1;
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
      return { s: cum[best], dist: Math.sqrt(bd), index: best };
    },
  };
}
