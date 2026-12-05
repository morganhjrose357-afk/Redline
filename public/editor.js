// Track editor: draw a loop, place corners, export JSON for a mod or the lobby.

import { renderTrack, el } from './shared/render.js';
import { autoCorners } from './shared/auto-corners.js';

const $ = (s) => document.querySelector(s);
const svg = $('#ed-svg');

const BLANK = {
  id: 'my-track',
  name: 'My Track',
  description: '',
  spaces: 50,
  lanes: 2,
  laps: 2,
  width: 46,
  size: [1000, 650],
  background: '#2f6b45',
  path: [[500, 110], [820, 140], [880, 330], [780, 520], [500, 560], [220, 520], [120, 330], [200, 140]],
  corners: [{ space: 8, limit: 5 }, { space: 30, limit: 4 }],
};

let map = null;
try {
  map = JSON.parse(localStorage.getItem('redline-editor') || 'null');
} catch {
  /* storage unavailable */
}
map ||= structuredClone(BLANK);
let mode = 'path';
let selCorner = null;
let T = null;
let drag = null;

function save() {
  try {
    localStorage.setItem('redline-editor', JSON.stringify(map));
  } catch {
    /* storage unavailable */
  }
}

function svgPoint(evt) {
  const pt = svg.createSVGPoint();
  pt.x = evt.clientX;
  pt.y = evt.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  return [Math.round(p.x), Math.round(p.y)];
}

function draw() {
  try {
    ({ T } = renderTrack(svg, map, { numbers: $('#ed-numbers').checked, selectedCorner: selCorner }));
    $('#ed-err').classList.add('hidden');
  } catch (e) {
    $('#ed-err').textContent = e.message;
    $('#ed-err').classList.remove('hidden');
    return;
  }
  if (mode === 'path') {
    const sprint = map.type === 'sprint';
    map.path.forEach((p, i) => {
      const end = sprint && i === map.path.length - 1;
      const g = el('g', { class: 'pt', 'data-i': i, transform: `translate(${p[0]},${p[1]})` }, svg);
      el('circle', { r: i === 0 || end ? 11 : 9, style: i === 0 ? 'fill:#fff' : end ? 'fill:#111;stroke:#fff' : '' }, g);
      const t = el('text', { 'text-anchor': 'middle', y: 3.5 }, g);
      t.textContent = end ? '🏁' : i;
    });
  }
  syncForm();
}

function syncForm() {
  const set = (id, v) => document.activeElement !== $(id) && ($(id).value = v ?? '');
  set('#f-type', map.type || 'loop');
  $('#f-laps').disabled = map.type === 'sprint';
  set('#f-id', map.id);
  set('#f-name', map.name);
  set('#f-spaces', map.spaces);
  set('#f-laps', map.laps);
  set('#f-lanes', map.lanes);
  set('#f-width', map.width);
  set('#f-bg', map.background);
  set('#f-desc', map.description);
  const list = $('#ed-corners');
  list.innerHTML = map.corners
    .map(
      (c, i) => `<div class="corner-row ${i === selCorner ? 'sel' : ''}" data-i="${i}">
      <input type="number" data-f="space" value="${c.space}" min="0" max="${map.spaces - 1}">
      <input type="number" data-f="limit" value="${c.limit}" min="0" max="20">
      <select data-f="side"><option value="">auto</option><option value="1" ${c.side === 1 ? 'selected' : ''}>left</option><option value="-1" ${c.side === -1 ? 'selected' : ''}>right</option></select>
      <button data-del="${i}" class="ghost">✕</button></div>`,
    )
    .join('');
  if (document.activeElement !== $('#ed-json')) $('#ed-json').value = JSON.stringify(map, null, 2);
}

// ── form → map ──
$('#f-type').addEventListener('change', () => {
  map.type = $('#f-type').value;
  if (map.type === 'sprint') map.laps = 1;
  else if (map.laps < 2) map.laps = 2;
  save();
  draw();
});
$('#ed-auto').onclick = () => {
  try {
    map.corners = autoCorners(map);
    selCorner = null;
    save();
    draw();
  } catch (e) {
    $('#ed-err').textContent = e.message;
    $('#ed-err').classList.remove('hidden');
  }
};

for (const [id, key, num] of [
  ['#f-id', 'id'],
  ['#f-name', 'name'],
  ['#f-spaces', 'spaces', true],
  ['#f-laps', 'laps', true],
  ['#f-lanes', 'lanes', true],
  ['#f-width', 'width', true],
  ['#f-bg', 'background'],
  ['#f-desc', 'description'],
]) {
  $(id).addEventListener('input', () => {
    const v = $(id).value;
    if (num) {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return;
      if (key === 'spaces') {
        // Keep corners in proportion when the space count changes.
        const old = map.spaces;
        map.corners.forEach((c) => (c.space = Math.min(n - 1, Math.round((c.space / old) * n))));
      }
      map[key] = Math.round(n);
    } else map[key] = v;
    save();
    draw();
  });
}

$('#ed-corners').addEventListener('input', (e) => {
  const row = e.target.closest('[data-i]');
  if (!row) return;
  const c = map.corners[Number(row.dataset.i)];
  const f = e.target.dataset.f;
  if (f === 'side') c.side = e.target.value === '' ? undefined : Number(e.target.value);
  else if (e.target.value !== '') c[f] = Math.max(0, Math.min(f === 'space' ? map.spaces - 1 : 99, Math.round(Number(e.target.value))));
  if (c.side === undefined) delete c.side;
  map.corners.sort((a, b) => a.space - b.space);
  save();
  draw();
});
$('#ed-corners').addEventListener('click', (e) => {
  if (e.target.dataset.del !== undefined) {
    map.corners.splice(Number(e.target.dataset.del), 1);
    selCorner = null;
    save();
    draw();
  } else {
    const row = e.target.closest('[data-i]');
    if (row && e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') {
      selCorner = Number(row.dataset.i);
      draw();
    }
  }
});

// ── canvas interaction ──
svg.addEventListener('pointerdown', (e) => {
  const ptEl = e.target.closest('.pt');
  if (mode === 'path') {
    if (ptEl && e.button === 0) {
      drag = Number(ptEl.dataset.i);
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0 || ptEl) return;
    // Insert into the segment closest to the click.
    const [x, y] = svgPoint(e);
    const P = map.path;
    const open = map.type === 'sprint';
    let best = 0;
    let bd = Infinity;
    P.forEach((a, i) => {
      if (open && i === P.length - 1) return; // no segment from the finish back to the start
      const d = distToSeg(x, y, a, P[(i + 1) % P.length]);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    // Sprint: clicking beyond an end extends the road there.
    const beyond = (end, prev) => (x - end[0]) * (end[0] - prev[0]) + (y - end[1]) * (end[1] - prev[1]) > 0;
    if (open && best === 0 && beyond(P[0], P[1])) P.unshift([x, y]);
    else if (open && best === P.length - 2 && beyond(P[P.length - 1], P[P.length - 2])) P.push([x, y]);
    else P.splice(best + 1, 0, [x, y]);
    save();
    draw();
  } else {
    const badge = e.target.closest('[data-corner]');
    if (badge) {
      selCorner = Number(badge.dataset.corner);
      return draw();
    }
    const [x, y] = svgPoint(e);
    const near = T.nearest(x, y);
    if (near.dist > T.width) return;
    let space = Math.round((near.s / T.total) * map.spaces);
    space = map.type === 'sprint' ? Math.max(1, Math.min(map.spaces - 1, space)) : space % map.spaces;
    const existing = map.corners.findIndex((c) => c.space === space);
    if (existing >= 0) selCorner = existing;
    else {
      map.corners.push({ space, limit: 4 });
      map.corners.sort((a, b) => a.space - b.space);
      selCorner = map.corners.findIndex((c) => c.space === space);
    }
    save();
    draw();
  }
});
svg.addEventListener('pointermove', (e) => {
  if (drag === null) return;
  map.path[drag] = svgPoint(e);
  draw();
});
svg.addEventListener('pointerup', () => {
  if (drag !== null) save();
  drag = null;
});
svg.addEventListener('contextmenu', (e) => {
  const ptEl = e.target.closest('.pt');
  if (!ptEl) return;
  e.preventDefault();
  if (map.path.length <= (map.type === 'sprint' ? 2 : 3)) return;
  map.path.splice(Number(ptEl.dataset.i), 1);
  save();
  draw();
});

function distToSeg(x, y, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}

// ── toolbar ──
for (const b of document.querySelectorAll('[data-mode]')) {
  b.onclick = () => {
    mode = b.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('sel', x === b));
    draw();
  };
}
$('#ed-numbers').onchange = draw;
$('#ed-new').onclick = () => {
  const b = $('#ed-new');
  if (!b.dataset.armed) {
    b.dataset.armed = '1';
    b.textContent = 'Click again to clear';
    setTimeout(() => {
      delete b.dataset.armed;
      b.textContent = 'New';
    }, 3000);
    return;
  }
  delete b.dataset.armed;
  b.textContent = 'New';
  map = structuredClone(BLANK);
  selCorner = null;
  save();
  draw();
};
$('#ed-apply').onclick = () => {
  try {
    const m = JSON.parse($('#ed-json').value);
    if (!Array.isArray(m.path) || m.path.length < (m.type === 'sprint' ? 2 : 3)) throw new Error('"path" needs more points');
    map = { ...structuredClone(BLANK), ...m };
    selCorner = null;
    save();
    draw();
  } catch (e) {
    $('#ed-err').textContent = e.message;
    $('#ed-err').classList.remove('hidden');
  }
};
$('#ed-copy').onclick = async () => {
  const text = JSON.stringify(map, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    $('#ed-copy').textContent = 'Copied!';
    setTimeout(() => ($('#ed-copy').textContent = 'Copy'), 1200);
  } catch {
    $('#ed-json').select();
  }
};
$('#ed-download').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(map, null, 2)], { type: 'application/json' }));
  a.download = `${map.id || 'track'}.json`;
  a.click();
};

// Live server: api/maps. Practice build: the bundled mods file.
fetch('api/maps')
  .then((r) => (r.ok ? r.json() : Promise.reject()))
  .catch(() =>
    fetch('mods-bundle.json')
      .then((r) => r.json())
      .then((mods) => mods.flatMap((m) => m.maps.map((mp) => ({ ...mp, mod: m.id })))),
  )
  .then((maps) => {
    const sel = $('#ed-load');
    sel.innerHTML += maps.map((m, i) => `<option value="${i}">${m.name} (${m.mod})</option>`).join('');
    sel.onchange = () => {
      if (sel.value === '') return;
      const m = structuredClone(maps[Number(sel.value)]);
      delete m.mod;
      map = { ...structuredClone(BLANK), ...m, id: `${m.id}-copy`, name: `${m.name} (copy)` };
      selCorner = null;
      sel.value = '';
      save();
      draw();
    };
  })
  .catch(() => {});

draw();
