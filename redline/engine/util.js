// Small shared helpers for the game engine.

export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** Recursively merge `over` into a copy of `base`. Arrays and primitives replace. */
export function deepMerge(base, over) {
  if (over === undefined) return clone(base);
  if (!isObj(over)) return clone(over);
  const out = isObj(base) ? clone(base) : {};
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : clone(v);
  }
  return out;
}

/** Read a dotted path like "overspeedFail.moveBack" from an object. */
export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Write a dotted path into an object, creating parents as needed. */
export function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (!isObj(o[k])) o[k] = {};
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
  return obj;
}

export const mod = (a, n) => ((a % n) + n) % n;

/** Small, fast seeded PRNG (mulberry32). Returns floats in [0, 1). */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class GameError extends Error {}
