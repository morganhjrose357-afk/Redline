// Low-poly scenery drawn around a track: faceted grass, trees, rocks,
// grandstands on the start straight and tyre walls behind the kerbs.
// Everything is generated from the map (seeded by its id), so each track
// always looks the same. A map can turn it off with "scenery": false, or
// tune it with "scenery": { "trees": 60, "rocks": 8, "grandstand": true, "tyres": true }.

import { el } from './render-el.js';

function rng(seedText) {
  let a = 0;
  for (const ch of String(seedText)) a = (Math.imul(a, 31) + ch.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lighten (amt > 0) or darken (amt < 0) a #rrggbb colour. */
export function shade(hex, amt) {
  const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16);
  if (Number.isNaN(n)) return hex;
  const f = (v) => Math.max(0, Math.min(255, Math.round(v + (amt > 0 ? (255 - v) * amt : v * amt))));
  const r = f((n >> 16) & 255);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

const poly = (pts) => pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

/** Faceted ground: a jittered triangle mesh in slightly varied tones. */
export function drawGround(svg, map, w, h) {
  const rand = rng(`${map.id}-ground`);
  const base = map.background || '#2f6b45';
  const g = el('g', { class: 'ground' }, svg);
  const cols = 14;
  const rows = 9;
  const cw = w / cols;
  const ch = h / rows;
  const pt = [];
  for (let r = 0; r <= rows; r++) {
    pt[r] = [];
    for (let c = 0; c <= cols; c++) {
      const edge = r === 0 || c === 0 || r === rows || c === cols;
      pt[r][c] = [c * cw + (edge ? 0 : (rand() - 0.5) * cw * 0.7), r * ch + (edge ? 0 : (rand() - 0.5) * ch * 0.7)];
    }
  }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const a = pt[r][c];
      const b = pt[r][c + 1];
      const d = pt[r + 1][c];
      const e = pt[r + 1][c + 1];
      for (const tri of (r + c) % 2 ? [[a, b, e], [a, e, d]] : [[a, b, d], [b, e, d]]) {
        const fill = shade(base, (rand() - 0.5) * 0.14);
        el('polygon', { points: poly(tri), fill, stroke: fill, 'stroke-width': 0.6 }, g);
      }
    }
}

/** Faceted water for a decor rect with "shape": "water". */
export function drawWater(svg, d, seed) {
  const rand = rng(seed);
  const g = el('g', { class: 'water' }, svg);
  const base = d.fill || '#2b6ea3';
  el('rect', { x: d.x, y: d.y, width: d.width, height: d.height, fill: base }, g);
  const n = Math.max(4, Math.round(d.width / 70));
  const step = d.width / n;
  for (let i = 0; i < n; i++) {
    const x = d.x + i * step;
    const mid = d.y + d.height * (0.3 + rand() * 0.4);
    el('polygon', { points: poly([[x, d.y], [x + step, d.y], [x + step / 2, mid]]), fill: shade(base, 0.08 + rand() * 0.06) }, g);
    el('polygon', { points: poly([[x, d.y + d.height], [x + step, d.y + d.height], [x + step / 2, mid]]), fill: shade(base, -0.1 - rand() * 0.06) }, g);
  }
  // Shoreline and a couple of little boats.
  el('rect', { x: d.x, y: d.y - 4, width: d.width, height: 5, fill: '#d8c79a' }, g);
  const boats = d.boats ?? Math.round(d.width / 400);
  for (let i = 0; i < boats; i++) {
    const bx = d.x + d.width * (0.15 + rand() * 0.7);
    const by = d.y + d.height * (0.35 + rand() * 0.4);
    const s = 0.8 + rand() * 0.5;
    const b = el('g', { transform: `translate(${bx.toFixed(1)},${by.toFixed(1)}) scale(${s.toFixed(2)})` }, g);
    el('polygon', { points: '-22,0 22,0 15,9 -15,9', fill: '#f2efe6' }, b);
    el('polygon', { points: '-22,0 22,0 15,9 -15,9', fill: '#0002', transform: 'translate(0,3)' }, b);
    el('polygon', { points: '0,-26 0,-2 17,-2', fill: '#ffffff' }, b);
    el('polygon', { points: '0,-26 0,-2 -11,-2', fill: '#e9e3d3' }, b);
    el('line', { x1: 0, y1: -28, x2: 0, y2: 0, stroke: '#5a4632', 'stroke-width': 1.5 }, b);
  }
}

function tree(parent, x, y, s, rand) {
  const g = el('g', { transform: `translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${s.toFixed(2)})` }, parent);
  el('ellipse', { cx: 4, cy: 4, rx: 12, ry: 5, fill: '#0000002e' }, g);
  el('rect', { x: -2, y: -4, width: 4, height: 8, fill: '#5b4330' }, g);
  const greens = ['#2e6b3c', '#357a43', '#26593a', '#3f8448'];
  const c = greens[Math.floor(rand() * greens.length)];
  if (rand() < 0.55) {
    // Pine: two stacked triangles, lit on the left.
    for (const [top, bot, half] of [[-30, -10, 12], [-20, 0, 15]]) {
      el('polygon', { points: poly([[0, top], [-half, bot], [0, bot]]), fill: shade(c, 0.12) }, g);
      el('polygon', { points: poly([[0, top], [half, bot], [0, bot]]), fill: shade(c, -0.15) }, g);
    }
  } else {
    // Broadleaf: a faceted hexagon.
    const r = 12;
    const pts = Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3 + 0.5) * r, -12 + Math.sin((i * Math.PI) / 3 + 0.5) * r]);
    for (let i = 0; i < 6; i++) {
      el('polygon', { points: poly([[0, -12], pts[i], pts[(i + 1) % 6]]), fill: shade(c, i < 3 ? -0.12 + i * 0.02 : 0.06 + (i - 3) * 0.04) }, g);
    }
  }
}

function rock(parent, x, y, s, rand) {
  const g = el('g', { transform: `translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${s.toFixed(2)})` }, parent);
  const base = '#8a8a86';
  el('polygon', { points: '-12,4 -8,-6 2,-9 11,-3 12,4', fill: shade(base, -0.1) }, g);
  el('polygon', { points: '-8,-6 2,-9 1,1 -12,4', fill: shade(base, 0.15) }, g);
  el('polygon', { points: '2,-9 11,-3 1,1', fill: shade(base, 0.02 + rand() * 0.05) }, g);
}

/** Is (x, y) clear of the track by at least `gap` px? */
function clearOfTrack(T, x, y, gap) {
  const min = (T.width / 2 + gap) ** 2;
  for (let i = 0; i < T.samples.length; i += 2) {
    const p = T.samples[i];
    if ((p[0] - x) ** 2 + (p[1] - y) ** 2 < min) return false;
  }
  return true;
}

function inBoxes(boxes, x, y) {
  return boxes.some((b) => x > b.x - 14 && x < b.x + b.w + 14 && y > b.y - 30 && y < b.y + b.h + 10);
}

/** Trees and rocks scattered off the track. Drawn under the track. */
export function drawNature(svg, map, T, w, h) {
  const cfg = typeof map.scenery === 'object' ? map.scenery : {};
  const rand = rng(`${map.id}-nature`);
  const g = el('g', { class: 'nature' }, svg);
  // Keep scenery off water and text.
  const boxes = (map.decor || [])
    .filter((d) => d.shape === 'water' || d.shape === 'text' || d.shape === 'rect')
    .map((d) => (d.shape === 'text' ? { x: d.x - (String(d.text).length * (d.size || 24)) / 2, y: d.y - (d.size || 24), w: String(d.text).length * (d.size || 24), h: (d.size || 24) * 1.3 } : { x: d.x, y: d.y, w: d.width, h: d.height }));
  const items = [];
  const want = cfg.trees ?? Math.round((w * h) / 9000);
  for (let tries = 0; items.length < want && tries < want * 12; tries++) {
    // Clump trees: half the time, grow next to an existing one.
    let x;
    let y;
    if (items.length && rand() < 0.5) {
      const o = items[Math.floor(rand() * items.length)];
      x = o.x + (rand() - 0.5) * 60;
      y = o.y + (rand() - 0.5) * 40;
    } else {
      x = 15 + rand() * (w - 30);
      y = 25 + rand() * (h - 35);
    }
    if (!clearOfTrack(T, x, y, 26) || inBoxes(boxes, x, y)) continue;
    items.push({ x, y, kind: 'tree', s: 0.75 + rand() * 0.55 });
  }
  const rocks = cfg.rocks ?? 6;
  for (let i = 0, tries = 0; i < rocks && tries < 200; tries++) {
    const x = 15 + rand() * (w - 30);
    const y = 15 + rand() * (h - 30);
    if (!clearOfTrack(T, x, y, 18) || inBoxes(boxes, x, y)) continue;
    items.push({ x, y, kind: 'rock', s: 0.7 + rand() * 0.8 });
    i++;
  }
  items.sort((a, b) => a.y - b.y); // back to front
  for (const it of items) (it.kind === 'tree' ? tree : rock)(g, it.x, it.y, it.s, rand);
}

/** Grandstand with a crowd along the start straight, on the outside. */
export function drawGrandstand(svg, map, T) {
  const cfg = typeof map.scenery === 'object' ? map.scenery : {};
  if (cfg.grandstand === false) return;
  const rand = rng(`${map.id}-crowd`);
  const len = (T.total / T.N) * 6;
  // Beside the finish straight: just before the line on a loop, the last stretch on a sprint.
  const mid = T.pointAt(T.closed ? -(T.total / T.N) * 1.5 : T.total - (T.total / T.N) * 3);
  const off = T.width / 2 + 24;
  // Outside of the track, unless that would push the stand off the edge of the map.
  const [w, h] = map.size || [1000, 650];
  const fits = (sd) => {
    const x = mid.x + mid.nx * sd * (off + 40);
    const y = mid.y + mid.ny * sd * (off + 40);
    return x > 0 && y > 0 && x < w && y < h;
  };
  let side = cfg.grandstandSide ?? T.outside(mid);
  if (cfg.grandstandSide == null && !fits(side) && fits(-side)) side = -side;
  const g = el('g', { class: 'grandstand', transform: `translate(${(mid.x + mid.nx * side * off).toFixed(1)},${(mid.y + mid.ny * side * off).toFixed(1)}) rotate(${mid.angle.toFixed(1)})` }, svg);
  const dir = side; // rows step away from the track
  el('polygon', { points: poly([[-len / 2, 0], [len / 2, 0], [len / 2 - 6, dir * 34], [-len / 2 + 6, dir * 34]]), fill: '#0000003a', transform: 'translate(3,4)' }, g);
  for (let r = 0; r < 3; r++) {
    const y0 = dir * r * 11;
    el('polygon', { points: poly([[-len / 2 + r * 2, y0], [len / 2 - r * 2, y0], [len / 2 - r * 2 - 2, y0 + dir * 11], [-len / 2 + r * 2 + 2, y0 + dir * 11]]), fill: r % 2 ? '#b9bcc4' : '#d5d8de' }, g);
    for (let x = -len / 2 + 6 + r * 2; x < len / 2 - 6 - r * 2; x += 5.5) {
      if (rand() < 0.15) continue;
      const hue = ['#e63946', '#f4a261', '#2a9d8f', '#4cc9f0', '#e9c46a', '#9b5de5', '#ffffff', '#264653'][Math.floor(rand() * 8)];
      el('circle', { cx: x.toFixed(1), cy: (y0 + dir * 5.5).toFixed(1), r: 2.1, fill: hue }, g);
    }
  }
  // Roof
  el('polygon', { points: poly([[-len / 2 - 4, dir * 33], [len / 2 + 4, dir * 33], [len / 2 + 4, dir * 40], [-len / 2 - 4, dir * 40]]), fill: '#e63946' }, g);
  el('polygon', { points: poly([[-len / 2 - 4, dir * 37], [len / 2 + 4, dir * 37], [len / 2 + 4, dir * 40], [-len / 2 - 4, dir * 40]]), fill: '#a4262f' }, g);
}

/** Stacks of tyres behind each kerb. */
export function drawTyres(svg, T, kerbSpans) {
  const g = el('g', { class: 'tyres' }, svg);
  for (const k of kerbSpans) {
    const off = k.side * (T.width / 2 + 17);
    // A short wall at the apex, not the whole kerb.
    const half = Math.min((k.s1 - k.s0) / 2, (T.total / T.N) * 1.6);
    for (let s = k.apex - half; s <= k.apex + half; s += 9) {
      const p = T.pointAt(s);
      const x = p.x + p.nx * off;
      const y = p.y + p.ny * off;
      el('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 4, fill: '#1c1c1f', stroke: '#3a3a40', 'stroke-width': 1.4 }, g);
    }
  }
}
