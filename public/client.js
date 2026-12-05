// Redline browser client. Talks to server.js over a WebSocket. The server is
// authoritative: this file only renders state and sends player choices.

import { renderTrack, carShape, el } from './shared/render.js';
import { SETTINGS_SCHEMA, displayDefault, objToGearList, readPath } from './shared/settings-schema.js';

const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const OFFLINE = !!window.REDLINE_OFFLINE; // practice build: no server, you vs bots
const store = {
  get() {
    try {
      return JSON.parse(localStorage.getItem('redline') || '{}');
    } catch {
      return {};
    }
  },
  set(v) {
    try {
      localStorage.setItem('redline', JSON.stringify({ ...store.get(), ...v }));
    } catch {
      /* storage unavailable */
    }
  },
};
function setUrl(code) {
  if (OFFLINE) return;
  try {
    history.replaceState(null, '', code ? `?room=${code}` : location.pathname);
  } catch {
    /* sandboxed */
  }
}
/** Two-click confirm (window.confirm is blocked in some embeds). */
function armConfirm(btn, label, action) {
  if (btn.dataset.armed) {
    delete btn.dataset.armed;
    btn.textContent = btn.dataset.label;
    return action();
  }
  btn.dataset.label = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = label;
  setTimeout(() => {
    if (btn.dataset.armed) {
      delete btn.dataset.armed;
      btn.textContent = btn.dataset.label;
    }
  }, 3000);
}

let ws;
let S = { room: null, game: null, you: null, offset: 0 };
// Local, unsent choices (survive re-renders).
const local = { gear: null, sel: [], peek: [], cool: new Set(), discard: new Set(), draft: false, roundKey: '', turnKey: '', submitting: false };

// ───────────────────────────── connection ─────────────────────────────

async function connect() {
  if (OFFLINE) {
    const { LocalSocket } = await import('./local-server.js');
    ws = new LocalSocket();
    ws.onopen = () => {};
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    return;
  }
  $('#conn').classList.remove('hidden');
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.onopen = () => {
    $('#conn').classList.add('hidden');
    const s = store.get();
    const urlCode = new URLSearchParams(location.search).get('room');
    if (urlCode && urlCode.toUpperCase() !== s.code) {
      $('#home-code').value = urlCode.toUpperCase();
      return;
    }
    if (s.code && s.token) send({ t: 'join', code: s.code, token: s.token, name: s.name });
  };
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    $('#conn').classList.remove('hidden');
    setTimeout(connect, 1500);
  };
}

function send(msg) {
  if (ws?.readyState === 1) return ws.send(JSON.stringify(msg));
  if (OFFLINE) return;
  toast(ws?.readyState === 0 ? 'Still connecting to the game server… try again in a moment.' : "Can't reach the game server. Check that the Redline window (npm start) is still open, then reload this page.");
}

function onMessage(msg) {
  if (msg.t === 'joined') {
    store.set({ code: msg.code, token: msg.token });
    setUrl(msg.code);
  } else if (msg.t === 'state') {
    S = { room: msg.room, game: msg.game, you: msg.you, offset: msg.serverNow - Date.now() };
    local.submitting = false;
    render();
  } else if (msg.t === 'error') {
    local.submitting = false;
    toast(msg.message);
    if (/Room not found/.test(msg.message)) {
      store.set({ code: null, token: null });
      setUrl(null);
      S = { room: null, game: null };
      render();
    }
  } else if (msg.t === 'kicked') {
    store.set({ code: null, token: null });
    setUrl(null);
    S = { room: null, game: null };
    toast('You were removed from the room.');
    render();
  }
}

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}

// ───────────────────────────── top-level render ─────────────────────────────

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('hidden', s.id !== id);
}

function render() {
  if (!S.room) {
    show('home');
    $('#results').classList.add('hidden');
    return;
  }
  if (S.game) {
    show('race');
    renderRace();
  } else {
    show('lobby');
    $('#results').classList.add('hidden');
    renderLobby();
  }
}

// ───────────────────────────── home ─────────────────────────────

$('#home-name').value = store.get().name || '';
if (OFFLINE) {
  document.body.classList.add('offline');
  $('#btn-create').textContent = 'Start practice (you vs bots)';
}
$('#btn-create').onclick = () => {
  const name = $('#home-name').value.trim() || 'Driver';
  store.set({ name });
  send({ t: 'create', name });
};
$('#btn-join').onclick = () => {
  const name = $('#home-name').value.trim() || 'Driver';
  const code = $('#home-code').value.trim().toUpperCase();
  if (!code) return toast('Enter a room code.');
  store.set({ name });
  const s = store.get();
  send({ t: 'join', code, name, token: s.code === code ? s.token : undefined });
};
$('#home-code').addEventListener('keydown', (e) => e.key === 'Enter' && $('#btn-join').click());
for (const b of ['#btn-howto', '#btn-howto2']) $(b).onclick = (e) => (e.preventDefault(), $('#howto').classList.remove('hidden'));
$('#howto .close').onclick = () => $('#howto').classList.add('hidden');
$('#howto').onclick = (e) => e.target.id === 'howto' && $('#howto').classList.add('hidden');

for (const f of document.querySelectorAll('[data-chat]')) {
  f.onsubmit = (e) => {
    e.preventDefault();
    const input = f.querySelector('input');
    if (input.value.trim()) send({ t: 'chat', text: input.value });
    input.value = '';
  };
}

function renderChat(box) {
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
  box.innerHTML = S.room.chat.map((m) => `<div class="msg"><b style="color:${esc(m.color)}">${esc(m.name)}</b>${esc(m.text)}</div>`).join('');
  if (atBottom) box.scrollTop = box.scrollHeight;
}

// ───────────────────────────── lobby ─────────────────────────────

const isHost = () => S.room?.hostId === S.you;
let settingsTimer;
function pushSettings() {
  if (!isHost() || S.game) return;
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(flushSettings, 350);
}
function flushSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = null;
  send({ t: 'settings', settings: collectSettings() });
}

function collectSettings() {
  const quick = {};
  for (const f of SETTINGS_SCHEMA) {
    const input = document.getElementById(`qs-${f.key}`);
    if (!input) continue;
    if (f.type === 'bool') {
      if (input.value !== '') quick[f.key] = input.value === 'true';
    } else if (input.value !== '') quick[f.key] = input.value;
  }
  return {
    mapId: $('#set-map').value,
    mods: [...document.querySelectorAll('#mod-list input:checked')].map((i) => i.value),
    quick,
    advancedJson: $('#set-advanced').value,
    customMapJson: $('#set-custommap').value,
  };
}

function buildQuickSettings() {
  const box = $('#quick-settings');
  if (box.dataset.built) return;
  box.dataset.built = '1';
  let html = '';
  let group = null;
  for (const f of SETTINGS_SCHEMA) {
    if (f.group !== group) {
      if (group) html += '</div>';
      group = f.group;
      html += `<div class="qs-group"><h3>${esc(group)}</h3>`;
    }
    let input;
    if (f.type === 'select') {
      input = `<select id="qs-${f.key}"><option value="">(default)</option>${f.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`;
    } else if (f.type === 'bool') {
      input = `<select id="qs-${f.key}"><option value="">(default)</option><option value="true">Yes</option><option value="false">No</option></select>`;
    } else {
      const t = f.type === 'number' ? `type="number" min="${f.min ?? ''}" max="${f.max ?? ''}" step="${f.step ?? 1}"` : 'type="text"';
      input = `<input id="qs-${f.key}" ${t}>`;
    }
    html += `<div class="qs-row" data-key="${f.key}"><span class="lbl">${esc(f.label)}${f.help ? `<small>${esc(f.help)}</small>` : ''}</span>${input}</div>`;
  }
  box.innerHTML = html + '</div>';
  box.addEventListener('input', pushSettings);
  box.addEventListener('change', pushSettings);
}

function setIfIdle(input, value) {
  if (document.activeElement !== input && input.value !== value) input.value = value;
}

let lastPreviewKey = '';
function renderLobby() {
  renderLastRace();
  const r = S.room;
  const host = isHost();
  const me = r.members.find((m) => m.id === S.you);
  $('#lobby-code').textContent = r.code;

  $('#lobby-members').innerHTML = r.members
    .map(
      (m) => `<li><span class="dot" style="background:${esc(m.color)}"></span><span class="name">${esc(m.name)}${m.id === S.you ? ' (you)' : ''}</span>
      ${m.id === r.hostId ? '<span class="badge host">host</span>' : ''}${m.bot ? '<span class="badge">bot</span>' : ''}${m.spectator ? '<span class="badge">watching</span>' : ''}${!m.connected ? '<span class="badge off">offline</span>' : ''}
      ${host && m.id !== S.you ? `<button data-kick="${m.id}" title="Remove">✕</button>` : ''}</li>`,
    )
    .join('');
  for (const b of document.querySelectorAll('[data-kick]')) b.onclick = () => send({ t: 'kick', id: b.dataset.kick });

  if (me) {
    setIfIdle($('#me-name'), me.name);
    setIfIdle($('#me-color'), me.color);
    $('#me-spectate').checked = !!me.spectator;
  }
  $('#host-member-actions').classList.toggle('hidden', !host);
  $('#btn-start').disabled = !host || !!r.catalog?.error;
  const racers = r.members.filter((m) => !m.spectator).length;
  $('#start-hint').textContent = host ? `${racers} racer${racers === 1 ? '' : 's'} on the grid.` : 'Waiting for the host to start…';

  // Catalog: maps + mods
  const cat = r.catalog || { maps: [], mods: [] };
  const mapSel = $('#set-map');
  const mapOpts = cat.maps.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} — ${m.spaces} spaces, ${m.type === 'sprint' ? 'sprint' : `${m.laps} laps`}${m.mod !== 'core' ? ` (${esc(m.mod)})` : ''}</option>`).join('');
  if (mapSel.dataset.opts !== mapOpts) {
    mapSel.innerHTML = mapOpts;
    mapSel.dataset.opts = mapOpts;
  }
  mapSel.value = r.settings.mapId || '';
  mapSel.disabled = !host;

  let previewMap = cat.maps.find((m) => m.id === r.settings.mapId);
  let customNote = '';
  if (r.settings.customMapJson?.trim()) {
    try {
      previewMap = JSON.parse(r.settings.customMapJson);
      customNote = 'Using the custom track pasted below. ';
    } catch {
      /* error shown separately */
    }
  }
  const key = JSON.stringify(previewMap || null);
  if (previewMap && key !== lastPreviewKey) {
    lastPreviewKey = key;
    try {
      renderTrack($('#map-preview'), previewMap);
    } catch {
      $('#map-preview').innerHTML = '';
    }
  }
  $('#map-desc').textContent = customNote + (previewMap?.description || '');

  const modsHtml = cat.mods
    .map(
      (m) => `<label class="mod ${m.error ? 'bad' : ''}"><input type="checkbox" value="${esc(m.id)}" ${r.settings.mods.includes(m.id) ? 'checked' : ''} ${host ? '' : 'disabled'}>
      <div><div class="title">${esc(m.name)} <span class="hint">${esc(m.version)}${m.scripted ? ' · scripted' : ''}</span></div>
      <div class="desc">${esc(m.description)}</div>${m.error ? `<div class="error">${esc(m.error)}</div>` : ''}</div></label>`,
    )
    .join('') || '<p class="hint">No extra mods found in /mods.</p>';
  const ml = $('#mod-list');
  if (ml.dataset.html !== modsHtml) {
    ml.innerHTML = modsHtml;
    ml.dataset.html = modsHtml;
  }
  $('#btn-refresh').classList.toggle('hidden', !host);
  $('#catalog-error').textContent = cat.error || '';
  $('#catalog-error').classList.toggle('hidden', !cat.error);

  // Quick settings
  buildQuickSettings();
  for (const f of SETTINGS_SCHEMA) {
    const input = document.getElementById(`qs-${f.key}`);
    const v = r.settings.quick?.[f.key];
    const val = v === undefined || v === null ? '' : String(v);
    setIfIdle(input, val);
    input.disabled = !host;
    const def = displayDefault(f, cat.defaults || {});
    if (f.type === 'bool' || f.type === 'select') {
      const shown = f.type === 'bool' ? (def ? 'Yes' : 'No') : f.options.find(([o]) => o === readPath(cat.defaults || {}, f.path))?.[1] ?? def;
      input.options[0].textContent = `(default: ${shown})`;
    } else input.placeholder = def === '' ? '' : `${def}`;
    input.closest('.qs-row').classList.toggle('changed', val !== '');
  }
  setIfIdle($('#set-advanced'), r.settings.advancedJson || '');
  setIfIdle($('#set-custommap'), r.settings.customMapJson || '');
  $('#set-advanced').disabled = !host;
  $('#set-custommap').disabled = !host;
  if (!$('#effective-rules').classList.contains('hidden')) $('#effective-rules').textContent = JSON.stringify(cat.defaults, null, 2);

  renderChat($('#lobby-chat'));
}

$('#set-map').onchange = pushSettings;
$('#mod-list').onchange = pushSettings;
$('#set-advanced').oninput = pushSettings;
$('#set-custommap').oninput = pushSettings;
$('#btn-refresh').onclick = () => send({ t: 'refreshMods' });
$('#btn-addbot').onclick = () => send({ t: 'addBot' });
$('#btn-start').onclick = () => {
  if (settingsTimer) flushSettings(); // don't lose an edit made just before clicking
  send({ t: 'start' });
};
$('#btn-show-rules').onclick = () => {
  const pre = $('#effective-rules');
  pre.classList.toggle('hidden');
  pre.textContent = JSON.stringify(S.room?.catalog?.defaults || {}, null, 2) + '\n\n(Lobby overrides are applied on top of this when the race starts.)';
};
$('#btn-copy').onclick = async () => {
  // If you're playing on localhost / home Wi-Fi, invite friends with the public address.
  let origin = location.origin;
  if (!OFFLINE && /^(localhost|127\.|\[::1\]|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)) {
    try {
      const info = await (await fetch('api/info')).json();
      if (info.publicUrl) origin = info.publicUrl;
    } catch {}
  }
  const link = `${origin}${location.pathname}?room=${S.room.code}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('Invite link copied!');
  } catch {
    toast(`Invite link: ${link}`);
  }
};
$('#btn-leave').onclick = () => {
  store.set({ code: null, token: null });
  setUrl(null);
  ws.close();
  S = { room: null, game: null };
  render();
};
$('#me-name').onchange = () => {
  store.set({ name: $('#me-name').value });
  send({ t: 'profile', name: $('#me-name').value });
};
$('#me-color').onchange = () => send({ t: 'profile', color: $('#me-color').value });
$('#me-spectate').onchange = () => send({ t: 'profile', spectator: $('#me-spectate').checked });

// ───────────────────────────── race: board & cars ─────────────────────────────

let board = null; // { key, T, layers, cars: Map(pid → {g, s, off}) }

function ensureBoard(g) {
  const key = `${S.room.code}|${g.map.id}|${g.map.name}|${g.cornerLimits.join(',')}`;
  if (board?.key === key) return;
  const prevCars = board?.cars;
  const { T, layers } = renderTrack($('#board'), g.map, { limits: g.cornerLimits });
  board = { key, T, layers, cars: new Map() };
  // Keep animation positions if only the limits changed.
  if (prevCars) for (const [pid, c] of prevCars) board.cars.set(pid, { ...c, g: null });
}

function syncCars(g) {
  for (const p of g.players) {
    let c = board.cars.get(p.id);
    if (!c || !c.g) {
      const label = p.name.slice(0, 1).toUpperCase();
      const shape = carShape(board.layers.cars, p.color, label, p.id === S.you);
      c = c ? { ...c, g: shape } : { g: shape, s: board.T.sForPos(p.pos), off: board.T.laneOffset(p.lane) };
      board.cars.set(p.id, c);
    }
    c.ts = board.T.sForPos(p.pos);
    c.toff = board.T.laneOffset(p.lane);
    c.hidden = p.finished || p.retired;
    c.g.style.opacity = c.hidden ? 0 : 1;
  }
}

function animate() {
  if (board && S.game) {
    for (const c of board.cars.values()) {
      if (!c.g || c.ts === undefined) continue;
      const ds = c.ts - c.s;
      c.s += Math.abs(ds) < 0.5 ? ds : Math.sign(ds) * Math.max(1.6, Math.abs(ds) * 0.07);
      c.off += (c.toff - c.off) * 0.15;
      const p = board.T.carPoint(c.s, c.off);
      c.g.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)}) rotate(${p.angle.toFixed(1)})`);
    }
  }
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

/** Dashed outline + label where your planned move would land. */
function drawProjection(from, speed, label) {
  const ov = board.layers.overlay;
  ov.innerHTML = '';
  if (speed == null) return;
  const T = board.T;
  const p = T.pointAt(T.sForPos(from + speed));
  const g = el('g', { transform: `translate(${p.x},${p.y}) rotate(${p.angle})` }, ov);
  el('rect', { x: -18, y: -T.width / 2 + 2, width: 36, height: T.width - 4, rx: 6, class: 'target' }, g);
  if (label) {
    const t = el('text', { x: p.x, y: p.y - T.width / 2 - 10, 'font-size': 13, 'font-weight': 800, fill: '#ffd166', 'text-anchor': 'middle', stroke: '#000', 'stroke-width': 3, 'paint-order': 'stroke' }, ov);
    t.textContent = label;
  }
}

// ───────────────────────────── race: corner math (client preview) ─────────────────────────────

function cornersCrossed(g, from, to) {
  const out = [];
  to = Math.min(to, g.laps * g.N); // corners after the finish line don't count
  if (to <= from) return out;
  g.map.corners.forEach((c, i) => {
    if (g.sprint) {
      if (from < c.space && c.space <= to) out.push({ i, boundary: c.space, limit: g.cornerLimits[i] });
      return;
    }
    let b = c.space + Math.ceil((from + 1 - c.space) / g.N) * g.N;
    for (; b <= to; b += g.N) out.push({ i, boundary: b, limit: g.cornerLimits[i] });
  });
  return out.sort((a, b) => a.boundary - b.boundary);
}

function previewCost(g, from, to, speed) {
  return cornersCrossed(g, from, to).map((c) => ({ ...c, cost: Math.ceil(Math.max(0, speed - c.limit) * g.rules.corners.smokePerExcess) }));
}

// ───────────────────────────── race: UI ─────────────────────────────

const meP = (g) => g.players.find((p) => p.id === S.you);
const byId = (g, id) => g.players.find((p) => p.id === id);

function cardHtml(g, card, cls = '', attrs = '') {
  const d = g.cards[card.id] || { name: card.id, value: '?' };
  const val = d.kind === 'smoke' ? '♨' : d.value;
  return `<div class="card kind-${d.kind} ${cls}" style="--c:${esc(d.color || '#555')}" ${attrs} title="${esc(d.name)}${d.text ? ' — ' + esc(d.text) : ''}">
    <div class="v">${esc(val)}</div><div class="n">${esc(d.name)}</div><div class="tx">${esc(d.text || '')}</div></div>`;
}

const miniCards = (g, ids) => `<span class="played-row">${ids.map((id) => cardHtml(g, { id }, 'mini')).join('')}</span>`;

function renderRace() {
  const g = S.game;
  ensureBoard(g);
  syncCars(g);
  const me = meP(g);

  // Reset local choices when the round/turn changes.
  const roundKey = `${g.round}|${g.phase}`;
  if (local.roundKey !== roundKey) {
    local.roundKey = roundKey;
    local.sel = [];
    local.peek = [];
    local.gear = me ? me.gear : null;
  }
  const turnKey = g.turn ? `${g.round}|${g.turn.pid}` : '';
  if (local.turnKey !== turnKey) {
    local.turnKey = turnKey;
    local.cool = new Set();
    local.discard = new Set();
    local.draft = false;
  }

  // Status bar
  const active = g.turn && byId(g, g.turn.pid);
  const leader = byId(g, g.standings[0]);
  $('#race-status').innerHTML =
    g.phase === 'finished'
      ? 'Race over'
      : `Round ${g.round} · ${g.phase === 'plan' ? 'Planning' : `<span style="color:${esc(active?.color)}">${esc(active?.name)}</span>'s turn`} · ${g.sprint ? 'Sprint' : `Leader lap ${leader ? leader.lap : 1}/${g.laps}`}`;
  $('#notices').innerHTML = g.notices.map((n) => `<span class="notice">${esc(n)}</span>`).join('');
  $('#autopilot').checked = !!me?.bot;
  $('#autopilot').parentElement.classList.toggle('hidden', !me || me.finished || me.retired || g.phase === 'finished');
  $('#btn-abort').classList.toggle('hidden', !isHost() || g.phase === 'finished');

  renderStandings(g);
  renderLog(g);
  renderChat($('#race-chat'));
  updateTracker(g);
  if (drag?.started) renderPending = true; // don't yank cards out from under the pointer
  else renderDock(g, me);
  renderResults(g);
}

function renderStandings(g) {
  $('#standings').innerHTML = g.standings
    .map((id, i) => {
      const p = byId(g, id);
      const flags = [];
      if (p.finished) flags.push(p.place ? `🏁 P${p.place}` : '🏁 finished');
      if (p.retired) flags.push('💥 out');
      if (g.phase === 'plan' && !p.finished && !p.retired) flags.push(p.planned ? '✔ ready' : p.skipping ? '⏸ sitting out' : '… planning');
      if (p.underdog && !p.finished) flags.push('⬆ last-place bonus');
      if (p.bot && !S.room.members.find((m) => m.id === p.id)?.bot) flags.push('🤖 autopilot');
      if (p.last?.speed != null && !p.finished) flags.push(`last: ${p.last.speed}${p.last.drafted ? ' +draft' : ''}${p.last.corners?.some((c) => c.failed) ? ' 💥' : ''}`);
      return `<div class="st ${g.turn?.pid === id ? 'active' : ''} ${id === S.you ? 'me' : ''}">
        <span class="pos">${i + 1}</span><span class="dot" style="background:${esc(p.color)}"></span>
        <span class="nm">${esc(p.name)}</span>
        <span class="meta">G<b>${p.gear}</b> · ♨<b>${p.engine}</b> · L${p.lap}/${g.laps}</span>
        <span class="flags">${flags.join(' · ')}</span></div>`;
    })
    .join('');
}

let lastLogLen = 0;
function renderLog(g) {
  const box = $('#log');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.innerHTML = g.log.map((l) => `<div class="l ${esc(l.kind)}"><span class="r">R${l.r}</span>${esc(l.text)}</div>`).join('');
  if (atBottom || g.log.length !== lastLogLen) box.scrollTop = box.scrollHeight;
  lastLogLen = g.log.length;
}

// ───────────────────────────── phase tracker ─────────────────────────────

const STEPS = [
  ['plan', 'Plan'],
  ['move', 'Move'],
  ['underdog', 'Last-place bonus'],
  ['react', 'Cool · Boost · Cards'],
  ['draft', 'Draft'],
  ['corners', 'Corner check'],
  ['discard', 'Discard'],
  ['draw', 'Draw'],
];
const STEP_MS = 320;
const tracker = { key: '', prevTurn: null, seen: 0, queue: [], timer: null };

const cardName = (g, id) => g.cards[id]?.name || id;

/**
 * One picture of the tracker. `done` = finished steps [{id, d, skipped}],
 * `active` = the step happening now, `details` = text under steps.
 */
function mkFrame(who, color, done = [], active = null, details = {}, ms = 0) {
  const byStep = Object.fromEntries(done.map((e) => [e.id, e]));
  const started = active || done.length;
  return {
    who,
    color,
    ms,
    steps: STEPS.map(([id, label]) => {
      const e = byStep[id];
      let state = '';
      if (id === 'plan' && started && active !== 'plan') state = 'done';
      else if (e) state = e.skipped ? 'skip' : 'done';
      if (id === active) state = 'active';
      return { id, label, state, d: details[id] ?? e?.d ?? '' };
    }),
  };
}

function reactDetail(g, flipped = [], boostCards = [], boostSpeed, coolText) {
  const bits = [];
  if (flipped.length) bits.push(`flipped ${flipped.map((id) => cardName(g, id)).join(', ')}`);
  if (boostCards.length || boostSpeed) bits.push(`boost +${boostSpeed}`);
  if (coolText) bits.push(coolText);
  return bits.join(' · ') || '—';
}

function cornerDetail(corners = []) {
  if (!corners.length) return 'no corners';
  return corners.map((c) => (c.failed ? '💥 spin-out' : c.cost ? `${c.cost}♨ owed` : `✓ ${c.limit}`)).join(' ');
}

function liveDetails(g, t) {
  const d = { plan: `gear ${t.gear}` };
  if (t.stage === 'underdog') d.underdog = 'take it?';
  if (t.stage === 'react') d.react = reactDetail(g, t.flipped, t.boostCards, t.boostSpeed, `cool ${t.cooled.length}/${t.cool}`);
  if (t.stage === 'draft') d.draft = `+${t.draftDistance}?`;
  if (t.stage === 'discard') d.discard = t.paid ? `paid ${t.paid}♨` : 'choose';
  for (const e of t.trail) if (e.id === 'corners') d.corners = cornerDetail(t.corners);
  return d;
}

function liveFrame(g) {
  if (g.phase === 'finished') return mkFrame('Race over');
  if (g.phase === 'plan') {
    const run = g.players.filter((p) => !p.finished && !p.retired);
    const ready = run.filter((p) => p.planned || p.skipping).length;
    const left = g.graceUntil ? Math.max(0, Math.ceil((g.graceUntil - (Date.now() + S.offset)) / 1000)) : null;
    return mkFrame(`Round ${g.round}`, null, [], 'plan', { plan: left != null ? `all ready · go in ${left}s` : `${ready}/${run.length} ready` });
  }
  const t = g.turn;
  if (!t) return mkFrame(`Round ${g.round}`);
  const p = byId(g, t.pid);
  return mkFrame(p.name, p.color, t.trail, t.stage, liveDetails(g, t));
}

/** Frames that replay steps that finished since we last looked (auto steps happen instantly). */
function replayFrames(p, trail, from, extra = {}) {
  const out = [];
  for (let k = from; k < trail.length; k++) {
    const e = trail[k];
    if (e.skipped) continue;
    const d = { plan: extra.plan, [e.id]: e.id === 'corners' && extra.corners ? cornerDetail(extra.corners) : e.d };
    out.push(mkFrame(p.name, p.color, trail.slice(0, k), e.id, d, e.id === 'corners' ? STEP_MS * 2 : STEP_MS));
  }
  return out;
}

function playTracker() {
  clearTimeout(tracker.timer);
  tracker.timer = null;
  const f = tracker.queue.shift();
  if (!f) {
    if (S.game) drawTracker(liveFrame(S.game));
    return;
  }
  drawTracker(f);
  tracker.timer = setTimeout(playTracker, f.ms);
}

function updateTracker(g) {
  const key = g.turn ? `${g.round}|${g.turn.pid}` : `${g.round}|${g.phase}`;
  const frames = [];
  if (key !== tracker.key) {
    // Finish replaying the previous turn from its summary.
    const prev = tracker.prevTurn && byId(g, tracker.prevTurn.pid);
    if (prev?.last && prev.last.round === tracker.prevTurn.round && prev.last.trail) {
      frames.push(...replayFrames(prev, prev.last.trail, tracker.seen, { plan: `gear ${prev.last.gear}`, corners: prev.last.corners }));
    }
    tracker.key = key;
    tracker.prevTurn = g.turn ? { pid: g.turn.pid, round: g.round } : null;
    tracker.seen = 0;
  }
  if (g.turn) {
    const p = byId(g, g.turn.pid);
    frames.push(...replayFrames(p, g.turn.trail, tracker.seen, { plan: `gear ${g.turn.gear}`, corners: g.turn.corners }));
    tracker.seen = g.turn.trail.length;
  }
  if (g.turn?.pid === S.you) {
    // Your own step: show it straight away.
    tracker.queue = [];
    frames.length = 0;
  }
  if (frames.length) {
    tracker.queue.push(...frames);
    if (tracker.queue.length > 14) tracker.queue.splice(0, tracker.queue.length - 14);
    if (!tracker.timer) playTracker();
  } else if (!tracker.timer) drawTracker(liveFrame(g));
}

function drawTracker(f) {
  $('#tracker').innerHTML =
    `<div class="who">${f.color ? `<span class="dot" style="background:${esc(f.color)}"></span>` : ''}${esc(f.who)}</div>` +
    f.steps.map((s) => `<div class="step ${s.state}"><div class="t">${esc(s.label)}</div><div class="d">${esc(s.d)}</div></div>`).join('');
  const tr = $('#tracker');
  const act = $('.step.active', tr);
  if (act && tr.scrollWidth > tr.clientWidth) tr.scrollLeft = act.offsetLeft - tr.clientWidth / 2 + act.offsetWidth / 2;
}

// ───────────────────────────── drag & drop ─────────────────────────────
// Cards marked data-drag="<where they are>" can be dropped on [data-drop] zones.
// `dnd` is set by the current dock view: { accepts(zone, d), drop(zone, d), why?(zone, d) }.

let dnd = null;
let drag = null;
let renderPending = false;

document.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card[data-drag]');
  if (!card || e.button !== 0) return;
  drag = { uid: Number(card.dataset.uid), from: card.dataset.drag, src: card, x: e.clientX, y: e.clientY, started: false, over: null };
  e.preventDefault();
});

document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.started = true;
    const r = drag.src.getBoundingClientRect();
    drag.dx = e.clientX - r.left;
    drag.dy = e.clientY - r.top;
    drag.ghost = drag.src.cloneNode(true);
    drag.ghost.classList.add('drag-ghost');
    drag.ghost.style.width = `${r.width}px`;
    drag.ghost.style.height = `${r.height}px`;
    document.body.appendChild(drag.ghost);
    drag.src.classList.add('dragging-src');
  }
  drag.ghost.style.left = `${e.clientX - drag.dx}px`;
  drag.ghost.style.top = `${e.clientY - drag.dy}px`;
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]') || null;
  if (target !== drag.over) {
    drag.over?.classList.remove('over');
    drag.over = target;
    if (target && canDrop(drag, target.dataset.drop)) target.classList.add('over');
  }
});

function canDrop(d, zone) {
  return !!dnd && zone !== d.from && dnd.accepts(zone, d);
}

function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  d.ghost?.remove();
  d.src.classList.remove('dragging-src');
  d.over?.classList.remove('over');
  if (!d.started) dnd?.click?.(d); // a plain click (no drag)
  else if (d.over && d.over.dataset.drop !== d.from) {
    const zone = d.over.dataset.drop;
    if (canDrop(d, zone)) dnd.drop(zone, d);
    else {
      const why = dnd?.why?.(zone, d);
      if (why) toast(why);
    }
  }
  if (renderPending) {
    renderPending = false;
    if (S.game) renderRace();
  }
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ───────────────────────────── dock pieces ─────────────────────────────

const carIcon = (color) =>
  `<svg viewBox="0 0 30 16" width="22" height="12" aria-label="your gear"><rect x="1" y="2" width="28" height="12" rx="5" fill="${esc(color)}" stroke="#111" stroke-width="1.5"/><rect x="17" y="4.5" width="6" height="7" rx="2" fill="#111b"/><rect x="1" y="0.5" width="5" height="15" rx="2" fill="#222"/></svg>`;

function renderGearbox(g, me, { selected = me.gear, pick = null } = {}) {
  const sh = g.rules.shifting;
  const gears = Object.keys(g.rules.gears).map(Number).sort((a, b) => a - b);
  $('#gearbox').innerHTML =
    gears
      .map((gr) => {
        const def = g.rules.gears[gr];
        const cost = Math.max(0, Math.abs(gr - me.gear) - sh.freeShift) * sh.smokePerExtraGear;
        const ok = Math.abs(gr - me.gear) <= sh.maxShift && cost <= me.engine;
        return `<button class="gear-row ${gr === selected ? 'sel' : ''} ${pick ? '' : 'static'}" data-gear="${gr}" ${pick && !ok ? 'disabled' : ''}
          title="${gr === me.gear ? 'Your current gear' : ''}"><span class="here">${gr === me.gear ? carIcon(me.color) : ''}</span><b>${gr}</b>
          <small>${def.cards} card${def.cards === 1 ? '' : 's'}${def.cool ? ` · cool ${def.cool}` : ''}${pick && cost ? `<br>−${cost}♨ to shift` : ''}</small></button>`;
      })
      .join('') + '<div class="gb-title">Gearbox</div>';
  if (pick) for (const b of document.querySelectorAll('#gearbox [data-gear]')) b.onclick = () => !b.disabled && pick(Number(b.dataset.gear));
}

function renderPiles(g, me, opts = {}) {
  const smokeId = g.rules.smokeCard;
  const inCards = Math.max(0, (g.rules.engineSmoke ?? me.engine) - me.engine);
  const stack = (ids) =>
    ids.length
      ? ids.map((id, i) => `<div style="position:absolute;left:${i * 3}px;top:${-i * 3}px">${cardHtml(g, { id })}</div>`).join('')
      : '<div class="empty-pile"></div>';
  const pending = (cards, from) => `<div class="pending">${cards.map((c) => cardHtml(g, c, 'mini', `data-uid="${c.uid}" data-drag="${from}"`)).join('')}</div>`;

  $('#smokepile').innerHTML = `<div class="lbl">Smoke</div>
    <div class="stack">${stack(Array(Math.min(3, me.engine)).fill(smokeId))}<span class="count">${me.engine}</span></div>
    <div class="sub">in your engine<br>${inCards} clogging your cards</div>
    ${opts.cool ? `<div class="sub"><b>${opts.cool.length}/${opts.coolCap}</b> cooled ${opts.coolCap ? '— drop Smoke here' : ''}</div>${pending(opts.cool, 'cool')}` : ''}`;

  const top = g.me.discardTop || [];
  $('#discardpile').innerHTML = `<div class="lbl">Discard</div>
    <div class="stack">${stack(top.slice(-3))}<span class="count">${g.me.discardCount}</span></div>
    <div class="sub">deck: ${g.me.deckCount} cards</div>
    ${opts.discard ? `<div class="sub">${opts.discard.length ? `<b>${opts.discard.length}</b> to discard` : 'drop cards to discard'}</div>${pending(opts.discard, 'discard')}` : ''}`;
}

function zoneHtml(head, right, cards, emptySlots = 0, extra = '') {
  return `<div class="pz-head"><span>${head}</span><span>${right}</span></div>
    <div class="slots">${cards.join('')}${'<div class="slot"></div>'.repeat(Math.max(0, emptySlots))}</div>${extra}`;
}

/** Played cards, then cards flipped by effects and by Boost, each tagged. */
function turnCards(g, t) {
  return [
    ...t.played.map((id) => cardHtml(g, { id })),
    ...(t.flipped || []).map((id) => cardHtml(g, { id }, 'tag tag-flip')),
    ...(t.boostCards || []).map((id) => cardHtml(g, { id }, 'tag tag-boost')),
  ];
}
const playedLabel = (t) => `${t.played.length} played${t.flipped?.length ? ` +${t.flipped.length} flipped` : ''}${t.boostCards?.length ? ' +boost' : ''}`;

/** What the play zone shows while someone else is moving. */
function turnZone(g) {
  const t = g.turn;
  if (!t) return zoneHtml('Play zone', '', [], 0);
  const p = byId(g, t.pid);
  return zoneHtml(`${esc(p.name)}'s cards · gear ${t.gear} · ${playedLabel(t)}`, `speed ${t.speed}`, turnCards(g, t));
}

function turnSummary(g) {
  const t = g.turn;
  if (!t) return '';
  const p = byId(g, t.pid);
  const extra = [];
  if (t.bonusMove) extra.push(`+${t.bonusMove} last-place bonus`);
  if (t.boostSpeed) extra.push(`+${t.boostSpeed} boost`);
  return `<span class="big" style="color:${esc(p.color)}">${esc(p.name)}</span><span class="msg">is moving</span><span class="big">speed ${t.speed}</span><span class="msg">${extra.join(', ')}</span>`;
}

function renderDock(g, me) {
  board.layers.overlay.innerHTML = '';
  dnd = null;
  const action = $('#action');
  const hand = $('#hand');
  const zone = $('#playzone');
  zone.className = '';
  zone.style.removeProperty('--pc');
  // Someone else's turn: their cards, in their colour, kept apart from your hand.
  const watching = g.turn && g.turn.pid !== S.you && g.phase === 'resolve';
  if (watching) {
    zone.className = 'theirs';
    zone.style.setProperty('--pc', byId(g, g.turn.pid).color);
  }
  const showSide = (on) => {
    $('#gearbox').classList.toggle('hidden', !on);
    $('#piles').classList.toggle('hidden', !on);
  };

  if (!me || g.phase === 'finished' || me.finished || me.retired) {
    showSide(false);
    action.innerHTML = !me
      ? `<span class="msg">You're spectating.</span>`
      : g.phase === 'finished'
        ? '<span class="msg">Race finished.</span>'
        : `<span class="big">${me.finished ? `🏁 You finished${me.place ? ` P${me.place}` : ''}!` : '💥 You are out of the race.'}</span>`;
    zone.innerHTML = turnZone(g);
    hand.innerHTML = '';
    return;
  }
  showSide(true);
  const myHand = g.me.hand;

  if (g.phase === 'plan' && g.me.plan?.skip) {
    renderGearbox(g, me);
    renderPiles(g, me);
    action.innerHTML = '<span class="big">⏸ You sit this round out.</span>';
    zone.innerHTML = zoneHtml('Sitting out', '', [], 0);
    hand.innerHTML = myHand.map((c) => cardHtml(g, c, 'disabled')).join('');
    return;
  }
  if (g.phase === 'plan') return renderPlan(g, me, myHand);
  if (g.turn?.pid === S.you) return renderTurn(g, me, myHand);

  renderGearbox(g, me);
  renderPiles(g, me);
  action.innerHTML = turnSummary(g) || '<span class="msg">Waiting…</span>';
  zone.innerHTML = turnZone(g);
  hand.innerHTML = myHand.map((c) => cardHtml(g, c)).join('');
}

// ── PLAN ──

function needFor(g, hand, gear) {
  const eligible = hand.filter((c) => g.cards[c.id].playable !== 'never').length;
  return Math.min(g.rules.gears[gear]?.cards ?? 0, eligible);
}

/** Auto-lock when the zone is full (unless the host wants a Confirm click). */
function maybeSubmit() {
  const g = S.game;
  if (!g || g.phase !== 'plan' || g.me?.plan || local.submitting) return;
  const mode = g.rules.planning?.lockMode || 'instant';
  if (mode === 'confirm') return;
  if (local.sel.length === needFor(g, g.me.hand, local.gear)) {
    local.submitting = true;
    send({ t: 'plan', gear: local.gear, cards: local.sel });
  }
}

function renderPlan(g, me, myHand) {
  const plan = g.me.plan;
  const locked = !!plan;
  const canChange = !locked || g.canRetract;
  const mode = g.rules.planning?.lockMode || 'instant';
  if (locked) {
    local.gear = plan.gear;
    local.sel = plan.uids.slice();
  }
  if (!g.rules.gears[local.gear]) local.gear = me.gear;
  const need = needFor(g, myHand, local.gear);
  local.sel = local.sel.filter((u) => myHand.some((c) => c.uid === u)).slice(0, need);
  const cardOf = (uid) => myHand.find((c) => c.uid === uid);
  const defOf = (uid) => g.cards[cardOf(uid).id];

  const normal = myHand.filter((c) => g.cards[c.id].playable === 'always').length;
  const forcedAllowed = Math.max(0, need - normal);
  const forcedSel = local.sel.filter((u) => defOf(u).playable === 'forced').length;
  // Clicked (not dragged) hand cards: preview only, never played.
  local.peek = (local.peek || []).filter((u) => !local.sel.includes(u) && myHand.some((c) => c.uid === u));
  const counted = [...local.sel, ...local.peek];

  // Projection on the board.
  let speed = 0;
  let unknown = false;
  let cornerMod = 0;
  for (const u of counted) {
    const d = defOf(u);
    speed += d.value || 0;
    for (const e of d.effects || []) {
      if (e.type === 'speed') speed += e.amount ?? 0;
      else if (e.type === 'cornerSpeed') cornerMod += e.amount ?? 0;
      else if (!['cool', 'smoke', 'draftBonus', 'draw'].includes(e.type)) unknown = true;
    }
  }
  if (me.underdog) speed += g.rules.underdog.bonusMove;
  const costs = previewCost(g, me.pos, me.pos + speed, speed + cornerMod).filter((c) => c.cost > 0);
  const totalCost = costs.reduce((s, c) => s + c.cost, 0);
  const shift = Math.max(0, Math.abs(local.gear - me.gear) - g.rules.shifting.freeShift) * g.rules.shifting.smokePerExtraGear;
  let proj = `<span class="proj">Speed <b>${speed}${unknown ? '+?' : ''}</b>`;
  if (costs.length) proj += ` · corners: ${costs.map((c) => `<span class="cost">limit ${c.limit} → −${c.cost}♨</span>`).join(' ')}`;
  if (totalCost + shift > me.engine) proj += ` · <span class="warn">SPIN-OUT RISK (engine ${me.engine})</span>`;
  else if (counted.length) proj += ` · engine ${me.engine} → ${me.engine - totalCost - shift}`;
  if (local.peek.length) proj += ` <span class="chip peek">preview +${local.peek.length} card${local.peek.length === 1 ? '' : 's'} · click again to clear</span>`;
  proj += '</span>';
  const next = cornersCrossed(g, me.pos, me.pos + g.N)[0];
  const waiting = g.players.filter((p) => !p.finished && !p.retired && !p.planned && !p.skipping).map((p) => p.name);
  let status;
  if (!locked) status = `<span class="msg">Drag ${need} card${need === 1 ? '' : 's'} into the play zone</span>`;
  else if (g.graceUntil) status = `<span class="big">Everyone's ready</span><span class="msg">— last chance to change</span>`;
  else status = `<span class="big">Locked in</span><span class="msg">waiting for ${esc(waiting.join(', ') || '…')}</span>`;
  $('#action').innerHTML = `${status} ${proj}
    ${next ? `<span class="chip">next corner: ${next.boundary - me.pos - 1} spaces, limit ${next.limit}</span>` : ''}
    ${me.underdog ? '<span class="chip on">⬆ Last-place bonus</span>' : ''}`;
  drawProjection(me.pos, counted.length ? speed : null, counted.length ? `${local.peek.length ? 'preview ' : ''}${speed}${unknown ? '+?' : ''}` : '');

  renderGearbox(g, me, {
    selected: local.gear,
    pick: canChange
      ? (gr) => {
          if (gr === local.gear) return;
          if (locked) send({ t: 'unplan' });
          local.gear = gr;
          maybeSubmit();
          renderRace();
        }
      : null,
  });
  renderPiles(g, me);

  // Play zone (green).
  const zone = $('#playzone');
  zone.className = locked ? 'locked' : '';
  const full = local.sel.length === need;
  const head = locked ? (g.canRetract ? `Locked · gear ${local.gear} · drag out to change` : `Locked in · gear ${local.gear}`) : `Play zone · gear ${local.gear}`;
  const confirm = !locked && mode === 'confirm' && full ? '<button id="btn-confirm" class="primary">Confirm</button>' : '';
  zone.innerHTML = zoneHtml(
    head,
    `${local.sel.length}/${need}`,
    local.sel.map((u) => cardHtml(g, cardOf(u), 'sel', canChange ? `data-uid="${u}" data-drag="play"` : '')),
    need - local.sel.length,
    confirm,
  );
  if ($('#btn-confirm')) $('#btn-confirm').onclick = () => send({ t: 'plan', gear: local.gear, cards: local.sel });

  // Hand.
  $('#hand').innerHTML = myHand
    .filter((c) => !local.sel.includes(c.uid))
    .map((c) => {
      const d = g.cards[c.id];
      const blocked = !canChange || d.playable === 'never' || (d.playable === 'forced' && forcedSel >= forcedAllowed);
      const cls = [blocked ? 'disabled' : '', local.peek.includes(c.uid) ? 'peek' : ''].join(' ');
      return cardHtml(g, c, cls, `data-uid="${c.uid}" data-drag="hand" title="Click to preview · drag to play"`);
    })
    .join('');

  dnd = {
    accepts(zoneName, d) {
      if (!canChange) return false;
      if (zoneName === 'play' && d.from === 'hand') {
        const def = defOf(d.uid);
        if (def.playable === 'never') return false;
        if (def.playable === 'forced' && forcedSel >= forcedAllowed) return false;
        return local.sel.length < need;
      }
      return zoneName === 'hand' && d.from === 'play';
    },
    why(zoneName, d) {
      if (!canChange) return 'Your cards are locked in.';
      if (zoneName !== 'play') return '';
      const def = defOf(d.uid);
      if (def.playable === 'never') return `${def.name} can't be played.`;
      if (def.playable === 'forced') return `${def.name} can only be played when you have nothing else.`;
      if (local.sel.length >= need) return `Gear ${local.gear} plays ${need} card${need === 1 ? '' : 's'}. Shift up to play more.`;
      return '';
    },
    click(d) {
      if (d.from !== 'hand') return;
      local.peek = local.peek.includes(d.uid) ? local.peek.filter((u) => u !== d.uid) : [...local.peek, d.uid];
      renderRace();
    },
    drop(zoneName, d) {
      if (zoneName === 'play') {
        local.peek = local.peek.filter((u) => u !== d.uid);
        local.sel.push(d.uid);
        maybeSubmit();
      } else {
        if (locked) send({ t: 'unplan' });
        local.sel = local.sel.filter((u) => u !== d.uid);
      }
      renderRace();
    },
  };
}

// ── REACT ──
const STEP_HELP = {
  underdog: 'You are in last place: take the bonus, or turn it off if it would push you too fast into a corner.',
  react: 'Boost, cool Smoke and use cards, in any order.',
  draft: 'A car is right ahead: slipstream behind it for free spaces.',
  discard: 'Smoke for this turn has been paid. Drag cards you don\'t want onto the discard pile.',
};

function cornerText(c) {
  if (!c?.each?.length) return 'no corners';
  return c.each.map((x) => `<span class="${x.cost ? 'cost' : ''}">limit ${x.limit}${x.cost ? ` → ${x.cost}♨` : ' ✓'}</span>`).join(' ');
}

/** Your own turn, one step at a time. */
function renderTurn(g, me, myHand) {
  const t = g.turn;
  const r = g.rules;
  const st = t.stage;
  const pv = t.preview || {};
  if (local.stepKey !== `${local.turnKey}|${st}`) {
    local.stepKey = `${local.turnKey}|${st}`;
    local.bonus = true;
    local.draft = !!t.canDraft;
    local.discard = new Set();
  }
  for (const u of [...local.discard]) if (!myHand.some((c) => c.uid === u)) local.discard.delete(u);

  const parts = [`${t.cardSpeed} cards`];
  if (t.bonusMove) parts.push(`+${t.bonusMove} last-place`);
  if (t.boostSpeed) parts.push(`+${t.boostSpeed} boost`);
  let speed = t.speed;
  let corners = pv.stay;
  let choice = '';
  let proj = null;
  if (st === 'underdog') {
    if (local.bonus) {
      speed += r.underdog.bonusMove;
      corners = pv.bonus || pv.stay;
      proj = [pv.bonusTo - me.pos, `+${r.underdog.bonusMove}`];
    }
    choice = `<button id="btn-bonus" class="chip toggle ${local.bonus ? 'on' : ''}">${local.bonus ? '✔ Bonus on' : 'Bonus off'} · +${r.underdog.bonusMove} speed, +${r.underdog.bonusCool} cool</button>`;
  } else if (st === 'react') {
    const canBoost = r.boost.enabled && t.boosts < r.boost.maxPerTurn && t.available >= r.boost.smokeCost;
    choice = `<button id="btn-boost" ${canBoost ? '' : 'disabled'} title="Pay ${r.boost.smokeCost} Smoke now, flip until a Throttle and add it">🔥 Boost (${r.boost.smokeCost}♨ now)</button>
      <span class="chip">cool ${t.cooled.length}/${t.cool}${t.cool ? ' · drag Smoke to the grey pile' : ''}</span>`;
  } else if (st === 'draft') {
    if (local.draft) {
      corners = pv.draft || pv.stay;
      proj = [pv.draftTo - me.pos, `draft +${pv.draftTo - me.pos}`];
    }
    choice = `<button id="btn-draft" class="chip toggle ${local.draft ? 'on' : ''}">${local.draft ? '✔ Drafting' : 'No draft'} · +${t.draftDistance}</button>`;
  } else if (st === 'discard') {
    corners = null;
    choice = `<span class="chip">${t.paid ? `paid ${t.paid}♨ Smoke` : 'no Smoke to pay'}</span>`;
  }
  const owe = corners ? corners.total + (t.owed || 0) : t.owed || 0;
  const bad = corners && corners.total > t.available;
  const cornerBit =
    st === 'discard'
      ? ''
      : `<span class="proj">Corners: ${cornerText(corners)} ${bad ? '<span class="warn">— you will SPIN OUT</span>' : owe ? `· ${owe}♨ to pay at discard (engine ${me.engine})` : ''}</span>`;
  $('#action').innerHTML = `
    <span class="big step-name">${esc(STEPS.find(([id]) => id === st)?.[1] || st)}</span>
    <span class="proj">Speed <b>${speed}</b> (${parts.join(', ')}${st === 'underdog' && local.bonus ? ` +${r.underdog.bonusMove} last-place` : ''})</span>
    ${choice}
    ${cornerBit}
    <span class="msg hint">${esc(STEP_HELP[st] || '')}</span>
    <button id="btn-end" class="primary">End step ›</button>`;

  drawProjection(me.pos, proj ? proj[0] : null, proj ? proj[1] : '');
  if ($('#btn-bonus')) $('#btn-bonus').onclick = () => ((local.bonus = !local.bonus), renderRace());
  if ($('#btn-draft')) $('#btn-draft').onclick = () => ((local.draft = !local.draft), renderRace());
  if ($('#btn-boost')) $('#btn-boost').onclick = () => send({ t: 'boost' });
  $('#btn-end').onclick = () => send({ t: 'endStep', underdog: local.bonus, draft: local.draft, discard: [...local.discard] });

  renderGearbox(g, me);
  const cardOf = (uid) => myHand.find((c) => c.uid === uid);
  renderPiles(g, me, {
    cool: st === 'react' ? t.cooled : null,
    coolCap: t.cool,
    discard: st === 'discard' ? [...local.discard].map(cardOf) : null,
  });

  $('#playzone').innerHTML =
    st === 'discard'
      ? zoneHtml(`Your cards · gear ${t.gear}`, `speed ${speed}`, [], 0, `<div class="pz-note">Played cards are now on your discard pile.</div>`)
      : zoneHtml(`Your cards · gear ${t.gear} · ${playedLabel(t)}`, `speed ${speed}`, turnCards(g, t));

  $('#hand').innerHTML = myHand
    .filter((c) => !local.discard.has(c.uid))
    .map((c) => cardHtml(g, c, '', `data-uid="${c.uid}" data-drag="hand"`))
    .join('');

  dnd = {
    accepts(zoneName, d) {
      if (d.from === 'cool') return zoneName === 'hand' && st === 'react';
      if (d.from === 'discard') return zoneName === 'hand';
      const def = g.cards[cardOf(d.uid)?.id];
      if (!def) return false;
      if (zoneName === 'cool') return st === 'react' && !!def.coolable && t.cooled.length < t.cool;
      if (zoneName === 'discard') return st === 'discard' && def.discardable !== false;
      return false;
    },
    why(zoneName, d) {
      const def = g.cards[cardOf(d.uid)?.id];
      if (!def) return '';
      if (zoneName === 'cool') {
        if (st !== 'react') return 'Cooling happens in the Cool · Boost · Cards step.';
        if (!def.coolable) return 'Only Smoke cards can be cooled.';
        return t.cool ? `You can only cool ${t.cool} this turn.` : 'No cooling in this gear. Lower gears cool more.';
      }
      if (zoneName === 'discard') {
        if (st !== 'discard') return 'Discarding happens in the Discard step.';
        return def.coolable ? `${def.name} can't be discarded. Cool it instead.` : `${def.name} can't be discarded.`;
      }
      return '';
    },
    drop(zoneName, d) {
      if (zoneName === 'cool') return send({ t: 'cool', uid: d.uid });
      if (d.from === 'cool') return send({ t: 'uncool', uid: d.uid });
      local.discard.delete(d.uid);
      if (zoneName === 'discard') local.discard.add(d.uid);
      renderRace();
    },
  };
}

$('#btn-chat').onclick = () => $('#race .side').scrollIntoView({ behavior: 'smooth', block: 'start' });
$('#autopilot').onchange = (e) => send({ t: 'autopilot', on: e.target.checked });
$('#btn-abort').onclick = (e) => armConfirm(e.currentTarget, 'Click again to end', () => send({ t: 'toLobby' }));

// ── LAST RACE REVIEW (home page) ──
const REVIEW_KEY = 'redline-last-race';

/** Save the finished race so the home page can show it. */
function saveLastRace(g) {
  if (!g.history) return;
  const players = g.standings.map((id) => {
    const p = byId(g, id);
    return { id, name: p.name, color: p.color, place: p.place, retired: p.retired, classified: p.classified, lap: p.lap, stats: p.stats };
  });
  const data = { room: S.room?.code, at: Date.now(), track: g.map.name, sprint: !!g.sprint, laps: g.laps, finishPos: g.laps * g.N, rounds: g.round, you: S.you, players, history: g.history };
  try {
    localStorage.setItem(REVIEW_KEY, JSON.stringify(data));
  } catch {
    /* storage unavailable */
  }
}

function loadLastRace() {
  try {
    return JSON.parse(localStorage.getItem(REVIEW_KEY) || 'null');
  } catch {
    return null;
  }
}

/** Race position of every player at the end of each round. */
function positionsByRound(r) {
  const out = [];
  const last = {};
  const finishedAt = {};
  for (const p of r.players) last[p.id] = -1e6;
  for (let round = 1; round <= r.rounds; round++) {
    for (const h of r.history) {
      if (h.round !== round) continue;
      last[h.pid] = h.pos;
      if (h.pos >= r.finishPos && finishedAt[h.pid] == null) finishedAt[h.pid] = round;
    }
    const order = r.players
      .filter((p) => last[p.id] > -1e6)
      .slice()
      .sort((a, b) => {
        const fa = finishedAt[a.id] != null;
        const fb = finishedAt[b.id] != null;
        if (fa && fb) return a.place - b.place;
        if (fa !== fb) return fa ? -1 : 1;
        return last[b.id] - last[a.id];
      });
    const row = {};
    order.forEach((p, i) => (row[p.id] = i + 1));
    out.push(row);
  }
  return out;
}

function renderLastRace() {
  const box = $('#last-race');
  const r = loadLastRace();
  // Only this room's previous race.
  if (!r?.history?.length || !S.room || r.room !== S.room.code) {
    box.dataset.key = '';
    return box.classList.add('hidden');
  }
  const key = `${r.room}|${r.at}|${window.innerWidth < 600}`;
  if (box.dataset.key === key && !box.classList.contains('hidden')) return; // keep it (and the open details) as is
  box.dataset.key = key;
  box.classList.remove('hidden');
  const when = new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const result = (p) => (p.retired ? 'Out' : p.classified ? `Running (lap ${p.lap})` : 'Finished');
  const pos = positionsByRound(r);
  const n = r.players.length;
  const small = window.innerWidth < 600; // phones: a narrower chart keeps the text readable
  const W = small ? 400 : 760;
  const H = 46 + n * (small ? 30 : 28);
  const L = 34;
  const R = small ? 78 : 110;
  const T = 12;
  const B = 26;
  const x = (round) => L + ((round - 1) / Math.max(1, r.rounds - 1)) * (W - L - R);
  const y = (place) => T + ((place - 1) / Math.max(1, n - 1)) * (H - T - B);
  let svg = '';
  for (let k = 1; k <= n; k++) svg += `<line x1="${L}" x2="${W - R}" y1="${y(k)}" y2="${y(k)}" stroke="#ffffff12"/><text x="${L - 8}" y="${y(k) + 4}" text-anchor="end" fill="#8b8fa3" font-size="11">P${k}</text>`;
  const step = Math.max(1, Math.ceil(r.rounds / 12));
  for (let rd = 1; rd <= r.rounds; rd += step) svg += `<text x="${x(rd)}" y="${H - 6}" text-anchor="middle" fill="#8b8fa3" font-size="11">${rd}</text>`;
  for (const p of r.players) {
    const pts = pos.map((row, i) => (row[p.id] ? [x(i + 1), y(row[p.id])] : null)).filter(Boolean);
    if (!pts.length) continue;
    svg += `<polyline points="${pts.map((q) => q.join(',')).join(' ')}" fill="none" stroke="${esc(p.color)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const end = pts[pts.length - 1];
    svg += `<circle cx="${end[0]}" cy="${end[1]}" r="4" fill="${esc(p.color)}" stroke="#1d1f27" stroke-width="2"/>`;
    svg += `<text x="${end[0] + 10}" y="${end[1] + 4}" fill="#e8e9ef" font-size="12">${esc(p.name)}</text>`;
  }
  svg += `<line class="xh" x1="0" x2="0" y1="${T - 6}" y2="${H - B + 6}" stroke="#ffffff55" stroke-width="1" visibility="hidden"/>`;

  const icons = (h) => [h.bonus ? '⬆' : '', h.boosted ? '🔥' : '', h.drafted ? '⇢' : '', h.spun ? '💥' : ''].join('');
  const byRound = {};
  for (const h of r.history) (byRound[h.round] ||= {})[h.pid] = h;
  const roundsRows = Array.from({ length: r.rounds }, (_, i) => i + 1)
    .map((rd) => `<tr><td class="num">${rd}</td>${r.players.map((p) => {
      const h = byRound[rd]?.[p.id];
      return `<td>${h ? `G${h.gear} · ${h.speed}${h.smoke ? ` · ${h.smoke}♨` : ''} ${icons(h)}` : '<span class="hint">—</span>'}</td>`;
    }).join('')}</tr>`)
    .join('');

  box.innerHTML = `
    <h2>Last race</h2>
    <div class="sub">${esc(r.track)} · ${r.sprint ? 'sprint' : `${r.laps} lap${r.laps > 1 ? 's' : ''}`} · ${r.rounds} rounds · ${esc(when)}</div>
    <div class="rounds-wrap stats"><table>
      <tr><th>#</th><th>Driver</th><th>Result</th><th class="num">Spin-outs</th><th class="num">Smoke paid</th><th class="num">Boosts</th><th class="num">Drafts</th></tr>
      ${r.players.map((p) => `<tr><td>${p.place ?? ''}</td><td><span class="dot" style="background:${esc(p.color)}"></span> ${esc(p.name)}${p.id === r.you ? ' <span class="hint">(you)</span>' : ''}</td><td>${result(p)}</td><td class="num">${p.stats.spinouts}</td><td class="num">${p.stats.smokePaid}</td><td class="num">${p.stats.boosts}</td><td class="num">${p.stats.drafts}</td></tr>`).join('')}
    </table></div>
    <div class="chart-wrap">
      <div class="chart-title">Position after each round</div>
      <div class="legend">${r.players.map((p) => `<span><i style="background:${esc(p.color)}"></i>${esc(p.name)}</span>`).join('')}</div>
      <svg class="pos-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Race position of each driver after every round">${svg}</svg>
      <div class="tip hidden"></div>
    </div>
    <details>
      <summary>Round by round</summary>
      <div class="rounds-wrap"><table>
        <tr><th>Round</th>${r.players.map((p) => `<th><span class="dot" style="background:${esc(p.color)}"></span> ${esc(p.name)}</th>`).join('')}</tr>
        ${roundsRows}
      </table></div>
      <div class="key">G = gear · number = speed · ♨ = Smoke paid · ⬆ last-place bonus · 🔥 boost · ⇢ draft · 💥 spin-out</div>
    </details>`;

  // Hover: crosshair + everyone's position that round.
  const chart = $('svg.pos-chart', box);
  const tip = $('.tip', box);
  const xh = $('.xh', chart);
  chart.onpointermove = (e) => {
    const pt = chart.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(chart.getScreenCTM().inverse());
    const rd = Math.max(1, Math.min(r.rounds, Math.round(((p.x - L) / (W - L - R)) * (r.rounds - 1) + 1)));
    xh.setAttribute('x1', x(rd));
    xh.setAttribute('x2', x(rd));
    xh.setAttribute('visibility', 'visible');
    const row = pos[rd - 1];
    const list = r.players.filter((q) => row[q.id]).sort((a, b) => row[a.id] - row[b.id]);
    tip.innerHTML = `<b>Round ${rd}</b>${list.map((q) => {
      const h = byRound[rd]?.[q.id];
      return `<div><span><span class="dot" style="background:${esc(q.color)}"></span> P${row[q.id]} ${esc(q.name)}</span><span class="hint">${h ? `speed ${h.speed} ${icons(h)}` : ''}</span></div>`;
    }).join('')}`;
    tip.classList.remove('hidden');
    const wrap = box.querySelector('.chart-wrap').getBoundingClientRect();
    const left = e.clientX - wrap.left + 14;
    tip.style.left = `${Math.min(left, wrap.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${e.clientY - wrap.top + 12}px`;
  };
  chart.onpointerleave = () => {
    tip.classList.add('hidden');
    xh.setAttribute('visibility', 'hidden');
  };
}
// ── RESULTS ──
let savedRaceKey = '';
function renderResults(g) {
  const modal = $('#results');
  if (g.phase !== 'finished') return modal.classList.add('hidden');
  const raceKey = `${S.room?.code}|${g.round}|${g.history?.length}|${g.log.at(-1)?.text}`;
  if (raceKey !== savedRaceKey) {
    savedRaceKey = raceKey;
    saveLastRace(g);
  }
  modal.classList.remove('hidden');
  $('#results-table').innerHTML =
    '<tr><th>#</th><th>Driver</th><th>Result</th><th>Spin-outs</th><th>Smoke paid</th><th>Boosts</th><th>Drafts</th></tr>' +
    g.standings
      .map((id) => {
        const p = byId(g, id);
        const res = p.retired ? 'Out' : p.classified ? `Running (lap ${p.lap})` : 'Finished';
        return `<tr><td>${p.place}</td><td><span class="dot" style="background:${esc(p.color)}"></span> ${esc(p.name)}</td><td>${res}</td><td>${p.stats.spinouts}</td><td>${p.stats.smokePaid}</td><td>${p.stats.boosts}</td><td>${p.stats.drafts}</td></tr>`;
      })
      .join('');
  $('#results-actions').innerHTML = isHost()
    ? '<button id="btn-rematch" class="primary">Rematch</button><button id="btn-lobby">Back to lobby</button>'
    : '<span class="hint">Waiting for the host…</span><button id="btn-close-results" class="ghost">View track</button>';
  if ($('#btn-rematch')) $('#btn-rematch').onclick = () => send({ t: 'start' });
  if ($('#btn-lobby')) $('#btn-lobby').onclick = () => send({ t: 'toLobby' });
  if ($('#btn-close-results')) $('#btn-close-results').onclick = () => modal.classList.add('hidden');
}

// ── timer ──
setInterval(() => {
  const g = S.game;
  if (g?.graceUntil && !tracker.timer) drawTracker(liveFrame(g));
  const box = $('#timer');
  if (!g?.deadline || g.phase === 'finished') return box.classList.add('hidden');
  const total = (g.phase === 'plan' ? g.rules.timers?.plan : g.rules.timers?.react) || 0;
  const left = Math.max(0, g.deadline - (Date.now() + S.offset));
  box.classList.remove('hidden');
  box.classList.toggle('low', left < 10000);
  const span = Math.max(total * 1000, left, 1);
  $('.timer-fill', box).style.transform = `scaleX(${left / span})`;
  $('span', box).textContent = `${Math.ceil(left / 1000)}s`;
}, 200);

connect();
