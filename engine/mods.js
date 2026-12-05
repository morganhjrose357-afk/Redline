// Mod loader. Every folder in /mods with a mod.json is a mod. The "core" mod
// is the base game and always loads first. Content is re-read from disk each
// time a lobby refreshes or a race starts, so you can edit mods without
// restarting the server.

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { combineContent, validateMap, modSummary } from './content.js';

export { validateMap, modSummary };

async function readJson(file) {
  const text = await fs.readFile(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${path.basename(file)}: ${e.message}`);
  }
}

/** A list entry can be an inline object, "file.json", or "folder/" (all .json inside). */
async function loadList(dir, list) {
  if (!list) return [];
  if (!Array.isArray(list)) list = [list];
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') {
      out.push(item);
      continue;
    }
    const full = path.join(dir, item);
    if (item.endsWith('/')) {
      const files = (await fs.readdir(full)).filter((f) => f.endsWith('.json')).sort();
      for (const f of files) out.push(await readJson(path.join(full, f)));
    } else {
      const data = await readJson(full);
      Array.isArray(data) ? out.push(...data) : out.push(data);
    }
  }
  return out.flat();
}

export async function scanMods(modsDir) {
  const entries = await fs.readdir(modsDir, { withFileTypes: true });
  const mods = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('_')) continue;
    const dir = path.join(modsDir, e.name);
    let manifest;
    try {
      manifest = await readJson(path.join(dir, 'mod.json'));
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      mods.push({ id: e.name, name: e.name, error: err.message, cards: [], maps: [], rules: {} });
      continue;
    }
    const m = {
      id: manifest.id || e.name,
      name: manifest.name || e.name,
      description: manifest.description || '',
      version: manifest.version || '',
      author: manifest.author || '',
      dir,
      rules: manifest.rules || {},
      cards: [],
      maps: [],
      script: manifest.script ? path.join(dir, manifest.script) : null,
      loadOrder: manifest.loadOrder ?? 100,
      error: null,
    };
    try {
      m.cards = await loadList(dir, manifest.cards);
      m.maps = await loadList(dir, manifest.maps);
      for (const mp of m.maps) mp.mod = m.id;
    } catch (err) {
      m.error = err.message;
    }
    mods.push(m);
  }
  return mods.sort((a, b) => (a.id === 'core' ? -1 : b.id === 'core' ? 1 : a.loadOrder - b.loadOrder || a.id.localeCompare(b.id)));
}

/** Node loader: re-import a mod script whenever its file changes. */
async function loadScriptFromDisk(m) {
  const stat = await fs.stat(m.script);
  return import(`${pathToFileURL(m.script).href}?v=${stat.mtimeMs}`);
}

export function buildContent(allMods, settings = {}) {
  return combineContent(allMods, settings, loadScriptFromDisk);
}
