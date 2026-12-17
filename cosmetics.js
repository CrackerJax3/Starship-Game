import { isOwned } from './inapppurchase.js';
import { COSMETICS_BUNDLE } from './products.js';
import { track } from './analytics.js';
import { bestMedal, atLeast, MEDAL_INFO } from './medals.js';
import { isHolidaySeason } from './season.js';

// Cosmetics change only how things look, never how they fly, so leaderboard
// times stay comparable.
//
// A variant either recolours the base sprite (`palette`: the base sprite's
// brightness is mapped from `dark` to `light`) or, once real art exists, points
// at its own image (`src`, same size and orientation as the base sprite).
// `product` is the catalog ID in products.js; free variants have none.
// `medal` variants are free and unlock on this device once the player's best
// medal (normal runs, see medals.js) reaches that tier. Never sold, and not
// part of the store bundle. `ribbon`: optional colours painted as bands across
// the hull (see paintRibbon), so a medal livery reads differently from a store one.
// `season: 'holiday'` variants are free, shown only Dec 1 to Jan 6 (season.js),
// and never sold. `stripes`: repeating bands along the hull (candy cane).
// `lights`: a string of coloured bulbs painted along the hull.

export const SLOTS = [
  { id: 'starship', name: 'Starship' },
  { id: 'booster', name: 'Booster' },
  { id: 'starlink', name: 'Payload' },
];

// Bulb colours for holiday string lights.
const LIGHTS = ['#ff3b3b', '#ffd23b', '#3bdc6e', '#3b8bff'];

export const VARIANTS = [
  { id: 'starship_default', slot: 'starship', name: 'Factory' },
  { id: 'starship_stainless', slot: 'starship', name: 'Stainless', product: 'skin_starship_stainless', palette: { dark: '#7c8288', light: '#ffffff' } },
  { id: 'starship_gold', slot: 'starship', name: 'Gold Foil', product: 'skin_starship_gold', palette: { dark: '#a87400', light: '#fff2b0' } },
  { id: 'starship_mars', slot: 'starship', name: 'Mars Red', product: 'skin_starship_mars', palette: { dark: '#8a1c0c', light: '#ffc2a8' } },
  // Deliberately not gold: a deep bronze-copper hull with a red-white-blue
  // medal-ribbon band, so it can't be mistaken for the paid Gold Foil.
  {
    id: 'starship_medal_gold', slot: 'starship', name: 'Gold Medal', medal: 'gold', palette: { dark: '#6e3a12', light: '#f4c69c' }, glow: '#ff8a3d', ribbon: ['#d0142c', '#ffffff', '#1f46c8'],
  },

  {
    id: 'starship_holiday', slot: 'starship', name: 'Candy Cane', season: 'holiday', palette: { dark: '#9aa3ad', light: '#ffffff' }, stripes: ['#d0142c'], lights: LIGHTS,
  },

  { id: 'booster_default', slot: 'booster', name: 'Factory' },
  { id: 'booster_gold', slot: 'booster', name: 'Gold Foil', product: 'skin_booster_gold', palette: { dark: '#3d2a00', light: '#ffd65c' } },
  { id: 'booster_midnight', slot: 'booster', name: 'Midnight', product: 'skin_booster_midnight', palette: { dark: '#04060c', light: '#45577d' } },
  { id: 'booster_medal_silver', slot: 'booster', name: 'Silver Medal', medal: 'silver', palette: { dark: '#4a5d75', light: '#e6f4ff' }, glow: '#a8dcff' },
  {
    id: 'booster_holiday', slot: 'booster', name: 'Evergreen', season: 'holiday', palette: { dark: '#0b3d1e', light: '#6ad694' }, lights: LIGHTS,
  },

  { id: 'starlink_default', slot: 'starlink', name: 'Standard' },
  { id: 'starlink_gold', slot: 'starlink', name: 'Gold', product: 'skin_starlink_gold', palette: { dark: '#6b4a00', light: '#ffe27a' } },
  { id: 'starlink_neon', slot: 'starlink', name: 'Neon', product: 'skin_starlink_neon', palette: { dark: '#00a0c8', light: '#b8fbff' }, glow: '#3cf2ff' },
  {
    id: 'starlink_holiday', slot: 'starlink', name: 'Ornament', season: 'holiday', palette: { dark: '#7a0a14', light: '#ff8f8f' }, glow: '#ffd23b',
  },
];

const EQUIP_KEY = 'equippedCosmetics';
// In the full-stack sprite the booster is on the left (x < 259), Starship on the right.
const FULLSTACK_SPLIT_X = 259;

export function variant(id) {
  return VARIANTS.find((v) => v.id === id) || null;
}

function available(v, now) {
  return v.season !== 'holiday' || isHolidaySeason(now);
}

export function variantsFor(slot, now = new Date()) {
  return VARIANTS.filter((v) => v.slot === slot && available(v, now));
}

function defaultFor(slot) {
  return VARIANTS.find((v) => v.slot === slot && !v.product && !v.medal && !v.season);
}

function owns(v) {
  return isOwned(v.product) || isOwned(COSMETICS_BUNDLE);
}

export function isUnlocked(v, now = new Date()) {
  if (!v) return false;
  if (v.season) return available(v, now);
  if (v.medal) return atLeast(bestMedal(), v.medal);
  return !v.product || owns(v);
}

// "Silver medal" etc., for locked medal liveries.
export function medalRequirement(v) {
  return v?.medal ? `${MEDAL_INFO[v.medal].label} medal` : '';
}

// ── Equip state ──────────────────────────────────────────────────────────────
let _equipped = {};
try { _equipped = JSON.parse(localStorage.getItem(EQUIP_KEY) || '{}') || {}; } catch { _equipped = {}; }

// The variant actually in use: the saved choice if still unlocked (a refund
// quietly reverts to the default), otherwise the slot default.
export function equipped(slot) {
  const v = variant(_equipped[slot]);
  return v && v.slot === slot && isUnlocked(v) ? v : defaultFor(slot);
}

const _listeners = new Set();
export function onCosmeticsChange(cb) {
  _listeners.add(cb);
  return () => _listeners.delete(cb);
}
export function notifyCosmeticsChanged() {
  _listeners.forEach((cb) => { try { cb(); } catch (e) { console.warn(e); } });
}

export function equip(id) {
  const v = variant(id);
  if (!isUnlocked(v)) return false;
  _equipped[v.slot] = v.id;
  try { localStorage.setItem(EQUIP_KEY, JSON.stringify(_equipped)); } catch { /* ignore */ }
  track('cosmetic_equip', { item: v.id, slot: v.slot });
  notifyCosmeticsChanged();
  return true;
}

// ── Sprite building ──────────────────────────────────────────────────────────
let _base = null; // { ship, shipTop, shipBottom, starlink } Image elements
const _cache = new Map();
const _art = new Map(); // src -> Image for variants with their own art

function loaded(img) {
  return img && img.complete && img.naturalWidth > 0;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; // eslint-disable-line no-bitwise
}

// Recolour pixels of `ctx` inside [x0, x1) using the palette.
function recolour(ctx, w, h, x0, x1, palette) {
  const data = ctx.getImageData(x0, 0, x1 - x0, h);
  const px = data.data;
  const d = hexToRgb(palette.dark);
  const l = hexToRgb(palette.light);
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue; // eslint-disable-line no-continue
    const lum = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
    px[i] = d[0] + (l[0] - d[0]) * lum;
    px[i + 1] = d[1] + (l[1] - d[1]) * lum;
    px[i + 2] = d[2] + (l[2] - d[2]) * lum;
  }
  ctx.putImageData(data, x0, 0);
}

function canvasFrom(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return c;
}

function artFor(v) {
  if (!v?.src) return null;
  if (!_art.has(v.src)) {
    const img = new Image();
    img.onload = () => { _cache.clear(); notifyCosmeticsChanged(); };
    img.src = v.src;
    _art.set(v.src, img);
  }
  const img = _art.get(v.src);
  return loaded(img) ? img : null;
}

// Medal-ribbon accent: adjacent bands across the hull between x0 and x1 (the
// sprite's length runs along x, nose at x1), painted only over opaque pixels.
const RIBBON_AT = 0.6; // fraction of the length, from the tail
function paintRibbon(ctx, h, x0, x1, colours) {
  if (!colours?.length) return;
  const len = x1 - x0;
  const band = Math.max(2, Math.round(len * 0.028));
  const start = Math.round(x0 + len * RIBBON_AT);
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  colours.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(start + i * band, 0, band, h);
  });
  ctx.restore();
}

// Candy-cane bands repeating along the hull between x0 and x1.
function paintStripes(ctx, h, x0, x1, colours) {
  if (!colours?.length) return;
  const len = x1 - x0;
  const band = Math.max(2, Math.round(len * 0.045));
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  let i = 0;
  for (let x = x0 + band; x < x1 - band; x += band * 2) {
    ctx.fillStyle = colours[i % colours.length];
    ctx.fillRect(x, 0, band, h);
    i += 1;
  }
  ctx.restore();
}

// A string of bulbs swagged along the hull between x0 and x1, painted only
// over opaque pixels so they sit on the vehicle.
function paintLights(ctx, h, x0, x1, colours) {
  if (!colours?.length) return;
  const len = x1 - x0;
  const step = Math.max(6, len * 0.06);
  const r = Math.max(1.1, h * 0.055);
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  let i = 0;
  for (let x = x0 + step / 2; x < x1 - step / 3; x += step) {
    const y = h * (0.5 + 0.22 * Math.sin((i * Math.PI) / 2));
    ctx.fillStyle = colours[i % colours.length];
    ctx.shadowColor = colours[i % colours.length];
    ctx.shadowBlur = r * 2.5;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    i += 1;
  }
  ctx.restore();
}

function decorate(ctx, h, x0, x1, v) {
  if (!v) return;
  paintStripes(ctx, h, x0, x1, v.stripes);
  paintRibbon(ctx, h, x0, x1, v.ribbon);
  paintLights(ctx, h, x0, x1, v.lights);
}

// Apply a variant to a single sprite. Returns the base image when nothing to do.
function skin(base, v) {
  if (!v || (!v.palette && !v.src) || !loaded(base)) return base;
  const art = artFor(v);
  if (art) return art;
  if (!v.palette) return base;
  try {
    const c = canvasFrom(base);
    recolour(c.getContext('2d'), c.width, c.height, 0, c.width, v.palette);
    decorate(c.getContext('2d'), c.height, 0, c.width, v);
    return v.glow ? withGlow(c, v.glow) : c;
  } catch (e) {
    console.warn('Cosmetic recolour failed:', e); // e.g. tainted canvas
    return base;
  }
}

// Bake a soft glow into a padded canvas. GameObject draws images centred, so
// padding evenly on all sides keeps the sprite in the same place.
function withGlow(src, colour) {
  const pad = 6;
  const c = document.createElement('canvas');
  c.width = src.width + pad * 2;
  c.height = src.height + pad * 2;
  const ctx = c.getContext('2d');
  ctx.shadowColor = colour;
  ctx.shadowBlur = pad;
  ctx.drawImage(src, pad, pad);
  ctx.shadowBlur = 0;
  ctx.drawImage(src, pad, pad);
  return c;
}

// The stacked vehicle uses the booster variant on its left part and the
// Starship variant on its right part, so the two halves always match.
function skinFullStack(base, shipV, boosterV) {
  if (!loaded(base) || (!shipV?.palette && !boosterV?.palette)) return base;
  try {
    const c = canvasFrom(base);
    const ctx = c.getContext('2d');
    if (boosterV?.palette) recolour(ctx, c.width, c.height, 0, FULLSTACK_SPLIT_X, boosterV.palette);
    if (shipV?.palette) recolour(ctx, c.width, c.height, FULLSTACK_SPLIT_X, c.width, shipV.palette);
    decorate(ctx, c.height, 0, FULLSTACK_SPLIT_X, boosterV);
    decorate(ctx, c.height, FULLSTACK_SPLIT_X, c.width, shipV);
    return c;
  } catch (e) {
    console.warn('Cosmetic recolour failed:', e);
    return base;
  }
}

function cached(key, build) {
  if (!_cache.has(key)) {
    const result = build();
    // Don't cache a fallback to an unloaded base; try again next time.
    if (result instanceof HTMLImageElement && !loaded(result)) return result;
    _cache.set(key, result);
  }
  return _cache.get(key);
}

// Register the base sprites. Rebuilds once each finishes loading.
export function initCosmetics(baseImages) {
  _base = baseImages;
  Object.values(baseImages).forEach((img) => {
    if (!loaded(img)) img.addEventListener('load', () => { _cache.clear(); notifyCosmeticsChanged(); }, { once: true });
  });
}

// Sprite for one of the game's vehicle parts, given explicit variants (used by
// the hangar preview) or the equipped ones.
export function sprite(part, choice = {}) {
  if (!_base) return null;
  const shipV = choice.starship || equipped('starship');
  const boosterV = choice.booster || equipped('booster');
  const starlinkV = choice.starlink || equipped('starlink');
  switch (part) {
    case 'ship':
      return cached(`ship:${shipV.id}:${boosterV.id}`, () => skinFullStack(_base.ship, shipV, boosterV));
    case 'shipTop':
      return cached(`top:${shipV.id}`, () => skin(_base.shipTop, shipV));
    case 'shipBottom':
      return cached(`bottom:${boosterV.id}`, () => skin(_base.shipBottom, boosterV));
    case 'starlink':
      return cached(`starlink:${starlinkV.id}`, () => skin(_base.starlink, starlinkV));
    default:
      return null;
  }
}
