// Redline server: serves the web client and runs rooms over WebSockets.
//   npm start            → http://localhost:3000, and opens the port on your
//                          router (UPnP) so friends can join over the internet
//   npm run local        → same, but only on this computer / home network
//   PORT=8080 npm start  → custom port

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { scanMods, buildContent, modSummary, validateMap } from './engine/mods.js';
import { Game } from './engine/game.js';
import { GameError } from './engine/util.js';
import { quickToOverrides } from './public/shared/settings-schema.js';
import { deepMerge } from './engine/util.js';
import { openPort } from './net/upnp.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const MODS_DIR = path.join(ROOT, 'mods');
const PORT = Number(process.env.PORT) || 3000;
const BOT_PLAN_DELAY = 500;
const BOT_STEP_DELAY = 900; // bots take each step of their turn in view of everyone
const COLORS = ['#e63946', '#f4a261', '#2a9d8f', '#4cc9f0', '#e9c46a', '#9b5de5', '#06d6a0', '#f15bb5', '#ffffff', '#8d99ae'];
const BOT_NAMES = ['Axel', 'Pistonia', 'Turbo Tam', 'Rev', 'Skid', 'Camber', 'Nitra', 'Gearbox Gus', 'Apex', 'Chicane'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8',
};

// ───────────────────────────── HTTP ─────────────────────────────

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/maps') {
      const mods = await scanMods(MODS_DIR);
      const maps = mods.flatMap((m) => m.maps.map((mp) => ({ ...mp, mod: m.id })));
      return send(res, 200, JSON.stringify(maps), MIME['.json']);
    }
    if (url.pathname === '/api/info') {
      return send(res, 200, JSON.stringify({ publicUrl: upnp?.url || null }), MIME['.json']);
    }
    if (url.pathname === '/api/mods') {
      const mods = await scanMods(MODS_DIR);
      return send(res, 200, JSON.stringify(mods.map(modSummary)), MIME['.json']);
    }
    if (url.pathname === '/MODDING.md' || url.pathname === '/README.md') {
      return send(res, 200, await fs.readFile(path.join(ROOT, url.pathname.slice(1))), MIME['.md']);
    }
    let file = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
    if (url.pathname === '/' || url.pathname === '') file = path.join(PUBLIC, 'index.html');
    const data = await fs.readFile(file);
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'EISDIR') return send(res, 404, 'Not found');
    console.error(e);
    send(res, 500, 'Server error');
  }
});

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(body);
}

// ───────────────────────────── rooms ─────────────────────────────

/** code → room */
const rooms = new Map();

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += letters[crypto.randomInt(letters.length)];
    if (!rooms.has(c)) return c;
  }
}

const id = () => crypto.randomBytes(6).toString('hex');
const cleanName = (s, fallback = 'Driver') => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 20) || fallback;

function newRoom() {
  const room = {
    code: makeCode(),
    hostId: null,
    members: new Map(), // id → member
    settings: { mapId: null, mods: [], quick: {}, advancedJson: '', customMapJson: '' },
    game: null,
    status: 'lobby',
    chat: [],
    catalog: null, // { mods, maps, defaults, error }
    lastActive: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function freeColor(room) {
  const used = new Set([...room.members.values()].map((m) => m.color));
  return COLORS.find((c) => !used.has(c)) || COLORS[room.members.size % COLORS.length];
}

function racers(room) {
  return [...room.members.values()].filter((m) => !m.spectator);
}

/** Parse the host's settings into buildContent() input. Throws on bad JSON. */
function contentSettings(room) {
  const s = room.settings;
  let overrides = quickToOverrides(s.quick);
  if (s.advancedJson?.trim()) {
    let adv;
    try {
      adv = JSON.parse(s.advancedJson);
    } catch (e) {
      throw new Error(`Advanced rules JSON: ${e.message}`);
    }
    overrides = deepMerge(overrides, adv);
  }
  let customMap = null;
  if (s.customMapJson?.trim()) {
    try {
      customMap = validateMap(JSON.parse(s.customMapJson));
    } catch (e) {
      throw new Error(`Custom map: ${e.message}`);
    }
  }
  return { mods: s.mods, mapId: s.mapId, overrides, customMap };
}

/** Re-scan mods and work out what the lobby should show. */
async function refreshCatalog(room) {
  const mods = await scanMods(MODS_DIR);
  room.settings.mods = room.settings.mods.filter((m) => mods.some((x) => x.id === m));
  const catalog = { mods: mods.filter((m) => m.id !== 'core').map(modSummary), maps: [], defaults: {}, error: null, core: modSummary(mods.find((m) => m.id === 'core') || { id: 'core', name: 'core', cards: [], maps: [] }) };
  try {
    const base = await buildContent(mods, { mods: room.settings.mods, mapId: room.settings.mapId });
    catalog.maps = Object.values(base.maps);
    catalog.defaults = base.rules;
    catalog.cards = base.cards;
    if (!base.maps[room.settings.mapId]) room.settings.mapId = catalog.maps[0]?.id ?? null;
    contentSettings(room); // surface JSON errors early
  } catch (e) {
    catalog.error = e.message;
  }
  room.catalog = catalog;
  room._mods = mods;
}

async function startRace(room) {
  const mods = await scanMods(MODS_DIR);
  const content = await buildContent(mods, contentSettings(room));
  const roster = racers(room).map((m) => ({ id: m.id, name: m.name, color: m.color, bot: m.bot }));
  if (!roster.length) throw new GameError('Nobody is racing.');
  if (roster.length > (content.rules.maxPlayers || 8)) throw new GameError(`Too many racers (max ${content.rules.maxPlayers}).`);
  const game = new Game({ content, roster });
  game.start();
  room.game = game;
  room.status = 'racing';
}

// ───────────────────────────── views & broadcast ─────────────────────────────

function lobbyView(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    members: [...room.members.values()].map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      bot: m.bot,
      spectator: m.spectator,
      connected: m.bot || m.connected,
    })),
    settings: room.settings,
    catalog: room.catalog,
    chat: room.chat.slice(-60),
  };
}

function broadcast(room) {
  const lobby = lobbyView(room);
  for (const m of room.members.values()) {
    if (!m.ws || m.ws.readyState !== 1) continue;
    const msg = { t: 'state', you: m.id, serverNow: Date.now(), room: lobby, game: room.game ? room.game.view(m.id) : null };
    m.ws.send(JSON.stringify(msg));
  }
}

// ───────────────────────────── message handling ─────────────────────────────

function requireHost(room, member) {
  if (room.hostId !== member.id) throw new GameError('Only the host can do that.');
}

async function handle(ws, msg) {
  const ctx = ws.ctx;

  if (msg.t === 'create') {
    const room = newRoom();
    const m = addMember(room, cleanName(msg.name), ws);
    room.hostId = m.id;
    await refreshCatalog(room);
    return joined(ws, room, m);
  }

  if (msg.t === 'join') {
    const room = rooms.get(String(msg.code || '').toUpperCase().trim());
    if (!room) throw new GameError('Room not found. Check the code?');
    const existing = msg.token && [...room.members.values()].find((m) => m.token === msg.token);
    if (existing) {
      if (existing.ws && existing.ws !== ws) existing.ws.close();
      existing.ws = ws;
      existing.connected = true;
      if (msg.name && room.status === 'lobby') existing.name = cleanName(msg.name, existing.name);
      return joined(ws, room, existing);
    }
    const m = addMember(room, cleanName(msg.name), ws);
    if (room.status !== 'lobby') m.spectator = true;
    if (!room.hostId) room.hostId = m.id;
    return joined(ws, room, m);
  }

  if (!ctx) throw new GameError('Join a room first.');
  const room = rooms.get(ctx.code);
  const member = room?.members.get(ctx.memberId);
  if (!room || !member) throw new GameError('Room is gone.');
  room.lastActive = Date.now();
  const game = room.game;

  switch (msg.t) {
    case 'chat': {
      const text = String(msg.text || '').trim().slice(0, 300);
      if (text) room.chat.push({ name: member.name, color: member.color, text, ts: Date.now() });
      if (room.chat.length > 200) room.chat.shift();
      break;
    }
    case 'profile': {
      if (msg.name) member.name = cleanName(msg.name, member.name);
      if (msg.color && /^#[0-9a-f]{6}$/i.test(msg.color)) member.color = msg.color;
      if (room.status === 'lobby' && typeof msg.spectator === 'boolean') member.spectator = msg.spectator;
      break;
    }
    case 'settings': {
      requireHost(room, member);
      if (room.status !== 'lobby') throw new GameError('Settings are locked during a race.');
      const s = msg.settings || {};
      room.settings = {
        mapId: typeof s.mapId === 'string' ? s.mapId : room.settings.mapId,
        mods: Array.isArray(s.mods) ? s.mods.map(String) : room.settings.mods,
        quick: s.quick && typeof s.quick === 'object' ? s.quick : room.settings.quick,
        advancedJson: typeof s.advancedJson === 'string' ? s.advancedJson.slice(0, 50000) : room.settings.advancedJson,
        customMapJson: typeof s.customMapJson === 'string' ? s.customMapJson.slice(0, 200000) : room.settings.customMapJson,
      };
      await refreshCatalog(room);
      break;
    }
    case 'refreshMods':
      requireHost(room, member);
      await refreshCatalog(room);
      break;
    case 'addBot': {
      requireHost(room, member);
      if (room.status !== 'lobby') throw new GameError('Add bots in the lobby.');
      const used = new Set([...room.members.values()].map((m) => m.name));
      const name = BOT_NAMES.find((n) => !used.has(n)) || `Bot ${room.members.size + 1}`;
      const bot = { id: id(), token: null, name, color: freeColor(room), bot: true, ws: null, connected: true, spectator: false };
      room.members.set(bot.id, bot);
      break;
    }
    case 'kick': {
      requireHost(room, member);
      const target = room.members.get(msg.id);
      if (!target || target.id === member.id) break;
      if (game && game.phase !== 'finished' && game.player(target.id)) {
        game.player(target.id).bot = true; // keep their car, hand it to the AI
        game.player(target.id).name += ' (AI)';
      }
      target.ws?.send(JSON.stringify({ t: 'kicked' }));
      target.ws?.close();
      room.members.delete(target.id);
      break;
    }
    case 'start':
      requireHost(room, member);
      if (room.status !== 'lobby' && game?.phase !== 'finished') throw new GameError('A race is already running.');
      await startRace(room);
      break;
    case 'toLobby':
      requireHost(room, member);
      room.game = null;
      room.status = 'lobby';
      for (const m of room.members.values()) if (m.spectator && !m.optOut) m.spectator = false;
      await refreshCatalog(room);
      break;
    case 'plan':
      need(game).submitPlan(member.id, msg.gear, msg.cards);
      break;
    case 'unplan':
      need(game).retractPlan(member.id);
      break;
    case 'boost':
      need(game).boost(member.id);
      break;
    case 'cool':
      need(game).cool(member.id, msg.uid);
      break;
    case 'uncool':
      need(game).uncool(member.id, msg.uid);
      break;
    case 'endStep':
      need(game).endStep(member.id, { underdog: !!msg.underdog, draft: !!msg.draft, discard: msg.discard });
      break;
    case 'autopilot': {
      const p = need(game).player(member.id);
      if (p) p.bot = !!msg.on;
      break;
    }
    default:
      throw new GameError(`Unknown message ${msg.t}`);
  }
  broadcast(room);
}

function need(game) {
  if (!game || game.phase === 'finished') throw new GameError('No race running.');
  return game;
}

function addMember(room, name, ws) {
  const m = { id: id(), token: crypto.randomBytes(16).toString('hex'), name, color: freeColor(room), bot: false, ws, connected: true, spectator: false };
  room.members.set(m.id, m);
  return m;
}

function joined(ws, room, m) {
  ws.ctx = { code: room.code, memberId: m.id };
  ws.send(JSON.stringify({ t: 'joined', code: room.code, id: m.id, token: m.token }));
  broadcast(room);
}

// ───────────────────────────── sockets ─────────────────────────────

const wss = new WebSocketServer({ server, maxPayload: 512 * 1024 });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    try {
      await handle(ws, msg);
    } catch (e) {
      if (!(e instanceof GameError)) console.error(e);
      ws.send(JSON.stringify({ t: 'error', message: e.message }));
    }
  });
  ws.on('close', () => {
    const room = ws.ctx && rooms.get(ws.ctx.code);
    const m = room?.members.get(ws.ctx.memberId);
    if (m && m.ws === ws) {
      m.connected = false;
      m.disconnectedAt = Date.now();
      m.ws = null;
      if (room.status === 'lobby' && room.hostId === m.id) {
        // Hand the lobby to someone who is still here.
        const next = [...room.members.values()].find((x) => !x.bot && x.connected);
        if (next) room.hostId = next.id;
      }
      broadcast(room);
    }
  });
});

// Keep-alive pings so proxies don't drop idle sockets.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);

// ───────────────────────────── game clock ─────────────────────────────
// Drives bots, turn timers and disconnected players.

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const game = room.game;
    if (!game || (game.phase !== 'plan' && game.phase !== 'resolve')) continue;
    const grace = (game.rules.timers.disconnectGrace ?? 20) * 1000;
    let changed = game.advance(now);
    for (const { pid, kind } of game.needsInput()) {
      if (game.phase === 'finished') break;
      const m = room.members.get(pid);
      const p = game.player(pid);
      const since = kind === 'plan' ? game.phaseStartedAt : game.turn?.stageAt ?? game.turn?.startedAt ?? now;
      let reason = null;
      if (p.bot) {
        if (now - since < (kind === 'plan' ? BOT_PLAN_DELAY : BOT_STEP_DELAY)) continue;
        reason = '';
      } else if (game.deadline && now >= game.deadline) reason = 'out of time';
      else if (!m || (!m.connected && now - Math.max(m.disconnectedAt || 0, since) > grace)) reason = 'disconnected';
      if (reason === null) continue;
      try {
        game.autoPlay(pid, reason || undefined, { oneStep: p.bot });
      } catch (e) {
        console.error('autoplay failed', e);
      }
      changed = true;
      if (kind === 'react') break; // one turn at a time so people can watch
    }
    if (changed) broadcast(room);
  }
  // Clean up abandoned rooms after 2 hours of silence.
  for (const [code, room] of rooms) {
    const anyone = [...room.members.values()].some((m) => m.connected && !m.bot);
    if (!anyone && now - room.lastActive > 2 * 3600 * 1000) rooms.delete(code);
  }
}, 250);

const UPNP = !process.argv.includes('--no-upnp') && process.env.REDLINE_UPNP !== '0';
let upnp = null;

server.listen(PORT, async () => {
  console.log(`🏁 Redline running at http://localhost:${PORT}`);
  if (!UPNP) {
    console.log('   Online play is off (local mode). Friends on your home Wi-Fi can still join.');
    return;
  }
  console.log('   Asking your router to open the game to the internet…');
  const r = await openPort(PORT, { description: `Redline ${PORT}`, log: (m) => console.log(`   ${m}`) });
  if (r.ok) {
    upnp = r;
    console.log('');
    console.log('   ✅ Friends can join at:');
    console.log(`      ${r.url}`);
    console.log('');
    console.log('   Send them that link. Keep this window open while you play.');
    console.log('   Press Ctrl+C to stop the game and close the port again.');
    if (process.platform === 'win32') console.log('   (If friends cannot connect, allow Node.js through Windows Firewall: see README.)');
  } else {
    console.log(`   ⚠ Could not open the game to the internet: ${r.reason}`);
    console.log(`     ${r.hint}`);
    console.log('     The game still works on this computer and your home Wi-Fi.');
  }
});

// Close the router port again when the server stops (Ctrl+C or closing the window).
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  if (upnp) {
    console.log('Closing the port on your router…');
    await Promise.race([upnp.close(), new Promise((r) => setTimeout(r, 2500))]);
  }
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, shutdown);
