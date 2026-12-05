// Builds a static, server-free "practice mode" (you vs bots) into dist/practice.
// It can be opened from any static host. Usage: node tools/build-practice.mjs

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanMods } from '../engine/mods.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'practice');
await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(out, { recursive: true });
await fs.cp(path.join(root, 'public'), out, { recursive: true });
await fs.mkdir(path.join(out, 'engine'));
for (const f of ['game.js', 'bot.js', 'effects.js', 'util.js', 'content.js']) {
  await fs.copyFile(path.join(root, 'engine', f), path.join(out, 'engine', f));
}

// Inline every mod's cards/maps/rules into one JSON file; copy scripts beside it.
const mods = await scanMods(path.join(root, 'mods'));
const bundle = [];
for (const m of mods) {
  const entry = { id: m.id, name: m.name, description: m.description, version: m.version, author: m.author, rules: m.rules, cards: m.cards, maps: m.maps, loadOrder: m.loadOrder, error: m.error, script: null };
  if (m.script) {
    const rel = `mods/${m.id}/${path.basename(m.script)}`;
    await fs.mkdir(path.join(out, 'mods', m.id), { recursive: true });
    await fs.copyFile(m.script, path.join(out, rel));
    entry.script = rel;
  }
  bundle.push(entry);
}
await fs.writeFile(path.join(out, 'mods-bundle.json'), JSON.stringify(bundle));

// Flag the page as offline and link the modding guide as a page.
const indexFile = path.join(out, 'index.html');
let html = await fs.readFile(indexFile, 'utf8');
html = html.replace('<script type="module"', '<script>window.REDLINE_OFFLINE = true;</script>\n  <script type="module"');
html = html.replace('href="MODDING.md"', 'href="modding.html"');
await fs.writeFile(indexFile, html);
const md = await fs.readFile(path.join(root, 'MODDING.md'), 'utf8');
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
await fs.writeFile(
  path.join(out, 'modding.html'),
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Redline modding guide</title><link rel="stylesheet" href="style.css"><style>body{padding:24px}pre{white-space:pre-wrap;max-width:960px;margin:0 auto;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;color:#dfe0ea}</style></head><body><p><a href="index.html">← Back to game</a></p><pre>${esc(md)}</pre></body></html>`,
);
const files = await fs.readdir(out, { recursive: true });
console.log(`Built ${files.length} entries into ${path.relative(root, out)}`);
