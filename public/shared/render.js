// SVG track renderer shared by the game and the map editor.

import { buildTrack, untangle } from './track-geom.js';
import { el } from './render-el.js';
import { drawGround, drawWater, drawNature, drawGrandstand, drawTyres } from './scenery.js';

export { el };

const pathD = (pts, closed = true) => 'M' + pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L') + (closed ? 'Z' : '');

function drawDecor(svg, decor = [], { text = false, seed = '' } = {}) {
  for (const d of decor) {
    if ((d.shape === 'text') !== text) continue;
    if (d.shape === 'water') drawWater(svg, d, `${seed}-${d.x}-${d.y}`);
    else if (d.shape === 'rect') el('rect', { x: d.x, y: d.y, width: d.width, height: d.height, rx: d.rx || 0, fill: d.fill || '#0003' }, svg);
    else if (d.shape === 'circle') el('circle', { cx: d.cx ?? d.x, cy: d.cy ?? d.y, r: d.r || 20, fill: d.fill || '#0003' }, svg);
    else if (d.shape === 'ellipse') el('ellipse', { cx: d.cx, cy: d.cy, rx: d.rx, ry: d.ry, fill: d.fill || '#0003' }, svg);
    else if (d.shape === 'text') {
      const t = el('text', { x: d.x, y: d.y, fill: d.fill || '#fff8', 'font-size': d.size || 24, 'text-anchor': 'middle', 'font-weight': 800, 'letter-spacing': 4 }, svg);
      t.textContent = d.text || '';
    }
  }
}

/**
 * Draw a full track into an <svg>. Returns { T, layers } where T is the
 * geometry helper and layers.{marks, cars, overlay} are empty groups for
 * the caller to draw into.
 *   opts.limits     — effective corner limits (e.g. changed by weather)
 *   opts.numbers    — show space numbers
 *   opts.selectedCorner — highlight a corner index (editor)
 */
export function renderTrack(svg, map, opts = {}) {
  svg.innerHTML = '';
  const T = buildTrack(map);
  const [w, h] = map.size || [1000, 650];
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  el('rect', { x: 0, y: 0, width: w, height: h, fill: map.background || '#2f6b45' }, svg);
  const scenery = map.scenery !== false;
  if (scenery) drawGround(svg, map, w, h);
  drawDecor(svg, map.decor, { seed: map.id });
  if (scenery) drawNature(svg, map, T, w, h);
  drawDecor(svg, map.decor, { text: true });
  if (scenery) drawGrandstand(svg, map, T);

  const W = T.width;
  const C = T.closed;
  const center = pathD(T.road, C);
  const cap = C ? {} : { 'stroke-linecap': 'butt' };
  el('path', { d: center, fill: 'none', stroke: '#0000004d', 'stroke-width': W + 22, 'stroke-linejoin': 'round', transform: 'translate(3,5)', ...cap }, svg);
  el('path', { d: center, fill: 'none', stroke: '#ecebe4', 'stroke-width': W + 8, 'stroke-linejoin': 'round', ...cap }, svg);
  el('path', { d: center, fill: 'none', stroke: '#2a2b30', 'stroke-width': W + 4, 'stroke-linejoin': 'round', ...cap }, svg);
  el('path', { d: center, fill: 'none', stroke: '#45464e', 'stroke-width': W, 'stroke-linejoin': 'round', ...cap }, svg);
  // Racing line: a bold edge on the inside lane. When two cars share a
  // space, the one on this side is ahead.
  el('path', { d: pathD(T.offsetPolyline(T.inner * (W / 2 + 4)), C), fill: 'none', stroke: '#ffffff', 'stroke-width': 9, 'stroke-linejoin': 'round', class: 'racing-line' }, svg);

  // Kerbs: a thin red-and-white strip on the outside of every bend, covering
  // the stretch of road that actually curves around the corner line.
  const kerbs = el('g', { class: 'kerbs' }, svg);
  const spaceLen = T.total / T.N;
  const bend = (i) => {
    const a = T.pointAt(T.sAtSpace(i - 1)).angle;
    const b = T.pointAt(T.sAtSpace(i + 1)).angle;
    return ((b - a + 540) % 360) - 180;
  };
  const kerbSpans = [];
  for (const c of map.corners || []) {
    const sign = Math.sign(bend(c.space) || bend(c.space - 1) || 1);
    let first = c.space;
    let last = c.space;
    while (first > c.space - 4 && Math.sign(bend(first - 1)) === sign && Math.abs(bend(first - 1)) > 9) first--;
    while (last < c.space + 4 && Math.sign(bend(last + 1)) === sign && Math.abs(bend(last + 1)) > 9) last++;
    const s0 = T.sAtBoundary(first) - spaceLen * 0.5;
    const s1 = T.sAtBoundary(last + 1) + spaceLen * 0.5;
    // Angles grow clockwise on screen; turning toward +normal means a positive bend.
    const side = c.kerbSide ?? (sign > 0 ? -1 : 1);
    kerbSpans.push({ s0, s1, side, apex: T.sAtBoundary(c.space) });
    const off = side * (W / 2 + 3);
    const raw = [];
    for (let sv = s0; sv <= s1; sv += 4) {
      const p = T.pointAt(sv);
      raw.push([p.x + p.nx * off, p.y + p.ny * off]);
    }
    const d = 'M' + untangle(raw).map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('L');
    el('path', { d, fill: 'none', stroke: '#ffffff', 'stroke-width': 5, 'stroke-linecap': 'butt' }, kerbs);
    el('path', { d, fill: 'none', stroke: '#e63946', 'stroke-width': 5, 'stroke-dasharray': '7 7', 'stroke-linecap': 'butt' }, kerbs);
  }
  if (scenery && (typeof map.scenery !== 'object' || map.scenery.tyres !== false)) drawTyres(svg, T, kerbSpans);

  for (let k = 1; k < T.lanes; k++) {
    const off = -W / 2 + (k * W) / T.lanes;
    el('path', { d: pathD(T.offsetPolyline(off), C), fill: 'none', stroke: '#ffffff55', 'stroke-width': 1.5, 'stroke-dasharray': '7 9' }, svg);
  }

  const spaces = el('g', { class: 'spaces' }, svg);
  for (let i = 0; i < T.N; i++) {
    const p = T.pointAt(T.sAtBoundary(i));
    el('line', { x1: p.x - (p.nx * W) / 2, y1: p.y - (p.ny * W) / 2, x2: p.x + (p.nx * W) / 2, y2: p.y + (p.ny * W) / 2, stroke: '#ffffff26', 'stroke-width': 1 }, spaces);
    if (opts.numbers) {
      const c = T.pointAt(T.sAtSpace(i));
      const t = el('text', { x: c.x, y: c.y + 3, 'font-size': 9, fill: '#ffffffaa', 'text-anchor': 'middle' }, spaces);
      t.textContent = i;
    }
  }

  // Start / finish. A loop shares one chequered line; a sprint has a white
  // start line and a chequered finish line at the far end.
  const chequers = (s) => {
    const p = T.pointAt(s);
    const cells = 6;
    const sz = W / cells;
    const g = el('g', { transform: `translate(${p.x},${p.y}) rotate(${p.angle})` }, svg);
    for (let r = 0; r < 2; r++)
      for (let c = 0; c < cells; c++)
        el('rect', { x: (r - 1) * sz, y: -W / 2 + c * sz, width: sz, height: sz, fill: (r + c) % 2 ? '#111' : '#f4f4f4' }, g);
  };
  if (C) chequers(0);
  else {
    const p = T.pointAt(0);
    const g = el('g', { transform: `translate(${p.x},${p.y}) rotate(${p.angle})` }, svg);
    el('rect', { x: -3, y: -W / 2, width: 6, height: W, fill: '#f4f4f4' }, g);
    const t = el('text', { x: -10, y: 0, 'font-size': 10, 'font-weight': 800, fill: '#fff', 'text-anchor': 'middle', transform: 'rotate(-90 -10 0)' }, g);
    t.textContent = 'START';
    chequers(T.total);
  }

  // Corners: red line across the track + speed-limit badge on the outside.
  const corners = el('g', { class: 'corners' }, svg);
  (map.corners || []).forEach((c, i) => {
    const p = T.pointAt(T.sAtBoundary(c.space));
    const side = c.side ?? T.outside(p);
    el('line', { x1: p.x - (p.nx * W) / 2, y1: p.y - (p.ny * W) / 2, x2: p.x + (p.nx * W) / 2, y2: p.y + (p.ny * W) / 2, stroke: '#ff3b3b', 'stroke-width': 4 }, corners);
    const bx = p.x + p.nx * side * (W / 2 + 24);
    const by = p.y + p.ny * side * (W / 2 + 24);
    const limit = opts.limits?.[i] ?? c.limit;
    const changed = limit !== c.limit;
    const sel = opts.selectedCorner === i;
    const g = el('g', { class: 'corner-badge', 'data-corner': i }, corners);
    el('circle', { cx: bx, cy: by, r: sel ? 19 : 16, fill: changed ? '#d7ecff' : '#fff', stroke: sel ? '#ffd166' : changed ? '#1d6fd1' : '#d62828', 'stroke-width': sel ? 5 : 4 }, g);
    const t = el('text', { x: bx, y: by + 6, 'font-size': 18, 'font-weight': 800, 'text-anchor': 'middle', fill: changed ? '#1d6fd1' : '#1b1b1b' }, g);
    t.textContent = limit;
  });

  const marks = el('g', { class: 'marks' }, svg);
  const cars = el('g', { class: 'cars' }, svg);
  const overlay = el('g', { class: 'overlay' }, svg);
  return { T, layers: { spaces, corners, marks, cars, overlay } };
}

/** A little top-down race car, pointing along +x. */
export function carShape(parent, color, label, isMe) {
  const g = el('g', { class: 'car' }, parent);
  el('rect', { x: -15, y: -8, width: 30, height: 16, rx: 6, fill: '#0008', transform: 'translate(2,3)' }, g);
  el('rect', { x: -15, y: -8, width: 30, height: 16, rx: 6, fill: color, stroke: isMe ? '#fff' : '#111', 'stroke-width': isMe ? 2.5 : 1.5 }, g);
  el('rect', { x: 2, y: -5, width: 7, height: 10, rx: 2, fill: '#1b1b1bcc' }, g);
  el('rect', { x: -15, y: -10, width: 6, height: 20, rx: 2, fill: '#222' }, g);
  const t = el('text', { x: -4, y: 4, 'font-size': 10, 'font-weight': 800, 'text-anchor': 'middle', fill: '#111' }, g);
  t.textContent = label;
  return g;
}
