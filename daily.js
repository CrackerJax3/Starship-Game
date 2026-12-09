// Daily challenge: one physics modifier per UTC day, the same for everyone.
// Daily runs never go to the global board; the daily best is kept on this
// device only.

// Multipliers applied in ship.js (see setPhysicsMods). Kept mild so every
// daily stays winnable with the normal controls.
export const MODIFIERS = [
  { id: 'low_gravity', name: 'Low gravity', desc: 'Gravity −20%', mods: { gravity: 0.8 } },
  { id: 'heavy_gravity', name: 'Heavy gravity', desc: 'Gravity +20%', mods: { gravity: 1.2 } },
  { id: 'hot_engines', name: 'Hot engines', desc: 'Thrust +15%', mods: { thrust: 1.15 } },
  { id: 'weak_engines', name: 'Weak engines', desc: 'Thrust −12%', mods: { thrust: 0.88 } },
  { id: 'thick_air', name: 'Thick air', desc: 'Drag +40%', mods: { drag: 1.4 } },
  { id: 'thin_air', name: 'Thin air', desc: 'Drag −30%', mods: { drag: 0.7 } },
];

const BEST_KEY = 'dailyBest'; // { day, time }

// "YYYY-MM-DD" in UTC so the whole world shares one daily.
export function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

// FNV-1a 32-bit: small, stable across JS engines.
export function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i); // eslint-disable-line no-bitwise
    h = Math.imul(h, 0x01000193) >>> 0; // eslint-disable-line no-bitwise
  }
  return h >>> 0; // eslint-disable-line no-bitwise
}

// Small seeded PRNG (mulberry32) so a seed always gives the same sequence.
function rng(seed) {
  let a = seed >>> 0; // eslint-disable-line no-bitwise
  return () => {
    /* eslint-disable no-bitwise */
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    /* eslint-enable no-bitwise */
  };
}

// Shuffled order of modifier indexes for one block of N days.
function rawBlock(block) {
  const order = MODIFIERS.map((_, i) => i);
  const rand = rng(hash(`starship-daily:${block}`));
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// Days are grouped in blocks of MODIFIERS.length, each a shuffle of all
// modifiers, so every modifier comes up once per block. If a block would start
// with the previous block's last modifier, its first two swap (a block's last
// day is never touched by this, so nothing chains).
function blockOrder(block) {
  const order = rawBlock(block);
  const prev = rawBlock(block - 1);
  if (order[0] === prev[prev.length - 1]) [order[0], order[1]] = [order[1], order[0]];
  return order;
}

// The modifier for a "YYYY-MM-DD" day; consecutive days never repeat.
export function dailyFor(day = dayKey()) {
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000);
  const len = MODIFIERS.length;
  const block = Math.floor(n / len);
  const i = blockOrder(block)[n - block * len];
  return { day, ...MODIFIERS[i] };
}

function store(storage) {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

// Today's local best in ms, or null (an older day's best doesn't count).
export function dailyBest(day = dayKey(), storage) {
  try {
    const v = JSON.parse(store(storage)?.getItem(BEST_KEY) || 'null');
    return v && v.day === day && Number.isFinite(v.time) ? v.time : null;
  } catch { return null; }
}

// Save a daily finish. Returns { best, prevBest, isBest }.
export function recordDaily(timeMs, day = dayKey(), storage) {
  const prevBest = dailyBest(day, storage);
  const isBest = prevBest === null || timeMs < prevBest;
  if (isBest) {
    try { store(storage)?.setItem(BEST_KEY, JSON.stringify({ day, time: Math.round(timeMs) })); } catch { /* ignore */ }
  }
  return { best: isBest ? Math.round(timeMs) : prevBest, prevBest, isBest };
}
