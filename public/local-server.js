// Practice mode: a stand-in for server.js that runs entirely in the browser.
// It speaks the same messages as the real server, so client.js doesn't care
// which one it is talking to. One human (you) plus bots; no network.

import { Game } from './engine/game.js';
import { combineContent, validateMap, modSummary } from './engine/content.js';
import { deepMerge, GameError } from './engine/util.js';
import { quickToOverrides } from './shared/settings-schema.js';

const COLORS = ['#e63946', '#f4a261', '#2a9d8f', '#4cc9f0', '#e9c46a', '#9b5de5', '#06d6a0', '#f15bb5'];
const BOT_NAMES = ['Axel', 'Pistonia', 'Turbo Tam', 'Rev', 'Skid', 'Camber', 'Nitra', 'Gearbox Gus'];
const loadScript = (m) => import(new URL(m.script, location.href).href);

export class LocalSocket {
  constructor() {
    this.readyState = 0;
    this.room = null;
    this.init();
  }

  async init() {
    try {
      this.mods = await (await fetch('mods-bundle.json')).json();
    } catch (e) {
      this.mods = [];
      console.error(e);
    }
    this.readyState = 1;
    this.onopen?.();
    setInterval(() => this.tick(), 250);
  }

  send(raw) {
    this.handle(JSON.parse(raw)).catch((e) => {
      if (!(e instanceof GameError)) console.error(e);
      this.emit({ t: 'error', message: e.message });
    });
  }

  close() {
    this.room = null;
  }

  emit(m) {
    setTimeout(() => this.onmessage?.({ data: JSON.stringify(m) }), 0);
  }

  // ── room state ──

  newRoom(name) {
    this.room = {
      code: 'SOLO',
      hostId: 'you',
      members: new Map([['you', { id: 'you', name, color: COLORS[0], bot: false, connected: true, spectator: false }]]),
      settings: { mapId: null, mods: [], quick: {}, advancedJson: '', customMapJson: '' },
      game: null,
      status: 'lobby',
      chat: [],
      catalog: null,
    };
    for (let i = 0; i < 3; i++) this.addBot();
  }

  addBot() {
    const r = this.room;
    if (r.members.size >= 8) throw new GameError('The grid is full (8 cars).');
    const used = new Set([...r.members.values()].map((m) => m.name));
    const usedC = new Set([...r.members.values()].map((m) => m.color));
    const id = `bot${Math.random().toString(36).slice(2, 8)}`;
    r.members.set(id, {
      id,
      name: BOT_NAMES.find((n) => !used.has(n)) || `Bot ${r.members.size + 1}`,
      color: COLORS.find((c) => !usedC.has(c)) || '#ffffff',
      bot: true,
      connected: true,
      spectator: false,
    });
  }

  contentSettings() {
    const s = this.room.settings;
    let overrides = quickToOverrides(s.quick);
    if (s.advancedJson?.trim()) {
      try {
        overrides = deepMerge(overrides, JSON.parse(s.advancedJson));
      } catch (e) {
        throw new Error(`Advanced rules JSON: ${e.message}`);
      }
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

  async refreshCatalog() {
    const r = this.room;
    const core = this.mods.find((m) => m.id === 'core');
    const catalog = { mods: this.mods.filter((m) => m.id !== 'core').map(modSummary), maps: [], defaults: {}, error: null, core: core && modSummary(core) };
    try {
      const base = await combineContent(this.mods, { mods: r.settings.mods, mapId: r.settings.mapId }, loadScript);
      catalog.maps = Object.values(base.maps);
      catalog.defaults = base.rules;
      if (!base.maps[r.settings.mapId]) r.settings.mapId = catalog.maps[0]?.id ?? null;
      this.contentSettings();
    } catch (e) {
      catalog.error = e.message;
    }
    r.catalog = catalog;
  }

  broadcast() {
    const r = this.room;
    if (!r) return;
    const room = {
      code: r.code,
      hostId: r.hostId,
      status: r.status,
      offline: true,
      members: [...r.members.values()].map(({ id, name, color, bot, spectator }) => ({ id, name, color, bot, spectator, connected: true })),
      settings: r.settings,
      catalog: r.catalog,
      chat: r.chat.slice(-60),
    };
    this.emit({ t: 'state', you: 'you', serverNow: Date.now(), room, game: r.game ? r.game.view('you') : null });
  }

  // ── messages ──

  async handle(msg) {
    if (msg.t === 'create' || msg.t === 'join') {
      this.newRoom(String(msg.name || 'Driver').slice(0, 20));
      await this.refreshCatalog();
      this.emit({ t: 'joined', code: 'SOLO', id: 'you', token: 'local' });
      return this.broadcast();
    }
    const r = this.room;
    if (!r) throw new GameError('Start a practice race first.');
    const game = r.game;
    const need = () => {
      if (!game || game.phase === 'finished') throw new GameError('No race running.');
      return game;
    };
    switch (msg.t) {
      case 'chat':
        if (String(msg.text || '').trim()) r.chat.push({ name: r.members.get('you').name, color: r.members.get('you').color, text: String(msg.text).slice(0, 300) });
        break;
      case 'profile': {
        const me = r.members.get('you');
        if (msg.name) me.name = String(msg.name).slice(0, 20);
        if (msg.color) me.color = msg.color;
        if (typeof msg.spectator === 'boolean') me.spectator = msg.spectator;
        break;
      }
      case 'settings':
        if (r.status !== 'lobby') throw new GameError('Settings are locked during a race.');
        r.settings = { ...r.settings, ...msg.settings };
        await this.refreshCatalog();
        break;
      case 'refreshMods':
        await this.refreshCatalog();
        break;
      case 'addBot':
        this.addBot();
        break;
      case 'kick':
        if (msg.id !== 'you') r.members.delete(msg.id);
        break;
      case 'start': {
        const content = await combineContent(this.mods, this.contentSettings(), loadScript);
        const roster = [...r.members.values()].filter((m) => !m.spectator).map(({ id, name, color, bot }) => ({ id, name, color, bot }));
        if (!roster.length) throw new GameError('Nobody is racing.');
        r.game = new Game({ content, roster });
        r.game.start();
        r.status = 'racing';
        break;
      }
      case 'toLobby':
        r.game = null;
        r.status = 'lobby';
        await this.refreshCatalog();
        break;
      case 'plan':
        need().submitPlan('you', msg.gear, msg.cards);
        break;
      case 'unplan':
        need().retractPlan('you');
        break;
      case 'boost':
        need().boost('you');
        break;
      case 'cool':
        need().cool('you', msg.uid);
        break;
      case 'uncool':
        need().uncool('you', msg.uid);
        break;
      case 'endStep':
        need().endStep('you', { underdog: !!msg.underdog, draft: !!msg.draft, discard: msg.discard });
        break;
      case 'autopilot': {
        const p = need().player('you');
        if (p) p.bot = !!msg.on;
        break;
      }
      default:
        throw new GameError(`Unknown message ${msg.t}`);
    }
    this.broadcast();
  }

  // Same clock as server.js: bots, timers.
  tick() {
    const game = this.room?.game;
    if (!game || (game.phase !== 'plan' && game.phase !== 'resolve')) return;
    const now = Date.now();
    let changed = game.advance(now);
    for (const { pid, kind } of game.needsInput()) {
      if (game.phase === 'finished') break;
      const p = game.player(pid);
      const since = kind === 'plan' ? game.phaseStartedAt : game.turn?.stageAt ?? game.turn?.startedAt ?? now;
      let reason = null;
      if (p.bot) {
        if (now - since < (kind === 'plan' ? 500 : 900)) continue;
        reason = '';
      } else if (game.deadline && now >= game.deadline) reason = 'out of time';
      if (reason === null) continue;
      try {
        game.autoPlay(pid, reason || undefined, { oneStep: p.bot });
      } catch (e) {
        console.error(e);
      }
      changed = true;
      if (kind === 'react') break;
    }
    if (changed) this.broadcast();
  }
}
