// Combines core + enabled mods + lobby overrides into game content.
// No Node or browser APIs here: the server and the in-browser practice mode
// both use it, each passing its own way of loading mod scripts.

import { deepMerge, isObj } from './util.js';
import { normalizeCard } from './game.js';

export function validateMap(m) {
  if (!isObj(m)) throw new Error('Map must be a JSON object.');
  const errs = [];
  m.id ||= 'custom';
  m.name ||= 'Custom Track';
  m.lanes ??= 2;
  m.type ??= 'loop';
  if (m.type === 'sprint') m.laps = 1;
  m.laps ??= 2;
  m.width ??= 46;
  m.corners ??= [];
  m.size ??= [1000, 650];
  if (!Number.isInteger(m.spaces) || m.spaces < 8) errs.push('"spaces" must be a whole number ≥ 8');
  if (m.type !== 'loop' && m.type !== 'sprint') errs.push('"type" must be "loop" or "sprint"');
  const minPts = m.type === 'sprint' ? 2 : 3;
  if (!Array.isArray(m.path) || m.path.length < minPts) errs.push(`"path" needs at least ${minPts} [x, y] points`);
  else if (m.path.some((p) => !Array.isArray(p) || p.length < 2 || p.some((n) => typeof n !== 'number'))) errs.push('"path" points must be [x, y] numbers');
  if (!Number.isInteger(m.lanes) || m.lanes < 1 || m.lanes > 4) errs.push('"lanes" must be 1–4');
  if (!Number.isInteger(m.laps) || m.laps < 1) errs.push('"laps" must be ≥ 1');
  if (!Array.isArray(m.corners)) errs.push('"corners" must be a list');
  else
    for (const c of m.corners) {
      if (!Number.isInteger(c.space) || c.space < 0 || c.space >= m.spaces) errs.push(`corner space ${c.space} is outside 0..${m.spaces - 1}`);
      if (typeof c.limit !== 'number' || c.limit < 0) errs.push(`corner at ${c.space} needs a "limit" ≥ 0`);
    }
  if (errs.length) throw new Error(`Map "${m.name}": ${errs.join('; ')}`);
  return m;
}

/**
 * Combine core + enabled mods + lobby overrides into everything a Game needs.
 * settings: { mods: [ids], mapId, customMap, overrides }
 */
export async function combineContent(allMods, settings = {}, loadScript) {
  const core = allMods.find((m) => m.id === 'core');
  if (!core) throw new Error('The "core" mod is missing.');
  const wanted = new Set(settings.mods || []);
  const enabled = [core, ...allMods.filter((m) => m.id !== 'core' && wanted.has(m.id))];

  let rules = {};
  const cards = {};
  const maps = {};
  const hooks = {};
  const effects = {};

  for (const m of enabled) {
    if (m.error) throw new Error(`Mod "${m.name}" failed to load: ${m.error}`);
    rules = deepMerge(rules, m.rules);
    for (const c of m.cards) cards[c.id] = normalizeCard({ ...c, mod: m.id });
    for (const mp of m.maps) maps[mp.id] = mp;
    if (m.script) {
      const modJs = await loadScript(m);
      const register = modJs.default || modJs.register;
      if (typeof register !== 'function') throw new Error(`Mod "${m.name}": script must export a default register(api) function.`);
      const api = {
        id: m.id,
        on: (event, fn) => (hooks[event] ||= []).push(fn),
        effect: (name, fn) => (effects[name] = fn),
        card: (def) => (cards[def.id] = normalizeCard({ ...def, mod: m.id })),
        map: (def) => (maps[def.id] = { ...def, mod: m.id }),
        rules: (patch) => {
          rules = typeof patch === 'function' ? (patch(rules) ?? rules) : deepMerge(rules, patch);
        },
      };
      try {
        await register(api);
      } catch (e) {
        throw new Error(`Mod "${m.name}" crashed while loading: ${e.message}`);
      }
    }
  }

  if (settings.overrides) rules = deepMerge(rules, settings.overrides);

  // Deck sanity: drop zero counts, check card ids exist.
  for (const [id, n] of Object.entries(rules.deck || {})) {
    if (!n) delete rules.deck[id];
    else if (!cards[id]) throw new Error(`Deck lists unknown card "${id}".`);
  }
  for (const key of ['smokeCard', 'shakenCard']) {
    if (!cards[rules[key]]) throw new Error(`rules.${key} points at unknown card "${rules[key]}".`);
  }
  if (!rules.gears || !Object.keys(rules.gears).length) throw new Error('rules.gears is empty.');
  if (!rules.gears[rules.startGear]) throw new Error(`rules.startGear ${rules.startGear} is not a defined gear.`);

  let map = settings.customMap ? { ...settings.customMap } : maps[settings.mapId] || Object.values(maps)[0];
  if (!map) throw new Error('No tracks available.');
  map = validateMap(JSON.parse(JSON.stringify(map)));

  return { rules, cards, maps, map, hooks, effects, mods: enabled.map((m) => m.id) };
}

/** Lightweight list for the lobby UI. */
export function modSummary(m) {
  return {
    id: m.id,
    name: m.name,
    description: m.description,
    version: m.version,
    author: m.author,
    error: m.error,
    scripted: !!m.script,
    cards: m.cards.length,
    maps: m.maps.map((x) => x.name),
  };
}
