// Missions and ship types: pure data plus progress kept on this device.
// No DOM, so it can be unit-tested (tests/missions.test.js).
//
// Earth is the normal run (global leaderboard). Moon and Mars are extra
// missions that unlock by play; their times stay on this device, like the
// daily challenge, so the global board stays comparable.

// World layout shared by the mission scenes (world px, 200 px = 1 km).
export const MISSION_SURFACE_Y = 240; // top of the ground / landing pad deck
export const PAD_HALF_WIDTH = 190; // drawn pad half width

export const MISSIONS = [
  {
    id: 'earth',
    name: 'Earth Orbit',
    short: 'Earth',
    icon: '🌍',
    desc: 'Launch, deploy Starlink, catch the booster, land the ship.',
    unlockAfter: null,
  },
  {
    id: 'moon',
    name: 'Moon Landing',
    short: 'Moon',
    icon: '🌙',
    desc: 'Land at the lunar south pole, then lift off back to orbit.',
    lockedHint: 'Land on Earth once to unlock',
    unlockAfter: 'earth',
    // physics multipliers (see ship.js setPhysicsMods)
    gravity: 0.3,
    drag: 0.35,
    air: 0, // no atmosphere: vacuum plume, no smoke
    wind: 0,
    start: {
      x: -3200, y: -9000, rotation: 300, vx: 320, vy: 0,
    },
    padX: 2600,
    // After touchdown: climb to this point to finish.
    ascent: { dx: 4200, y: -11000 },
    touchdown: 'TOUCHDOWN ON THE MOON',
    landText: 'Land at the south pole base',
    ascentText: 'Lift off back to lunar orbit',
    ascentName: 'lunar orbit',
    zoneName: 'landing zone',
  },
  {
    id: 'mars',
    name: 'Mars Landing',
    short: 'Mars',
    icon: '🔴',
    desc: 'Fly through a dust storm and land at Jezero base. Watch the wind.',
    lockedHint: 'Land on the Moon to unlock',
    unlockAfter: 'moon',
    gravity: 0.55,
    drag: 0.7,
    air: 0.35, // thin air
    wind: 190, // peak gust, px/s² sideways
    start: {
      x: 4200, y: -15000, rotation: 200, vx: -520, vy: 120,
    },
    padX: -2400,
    ascent: null, // one-way trip
    touchdown: 'TOUCHDOWN ON MARS',
    landText: 'Land at Jezero base',
    zoneName: 'landing zone',
  },
];

// Handling multipliers apply to the Starship only, and only in Moon/Mars
// missions (the Earth run always flies the standard ship, so leaderboard
// times stay fair). `len`/`wid` scale the sprite; `band` paints a stripe.
export const SHIP_TYPES = [
  {
    id: 'starship',
    name: 'Starship',
    desc: 'Balanced. The one you know.',
    thrust: 1,
    turn: 1,
    len: 1,
    wid: 1,
    unlockAfter: null,
  },
  {
    id: 'scout',
    name: 'Scout',
    desc: 'Short and nimble: turns fast, lighter engines.',
    thrust: 0.85,
    turn: 1.55,
    len: 0.8,
    wid: 0.85,
    band: '#3fa9ff',
    tint: 'rgba(80, 170, 255, 0.16)',
    unlockAfter: 'moon',
    lockedHint: 'Land on the Moon to unlock',
  },
  {
    id: 'heavy',
    name: 'Heavy Lifter',
    desc: 'Big engines, slow to turn. Shrugs off the wind.',
    thrust: 1.3,
    turn: 0.6,
    len: 1.15,
    wid: 1.3,
    band: '#ff9a3c',
    tint: 'rgba(255, 150, 60, 0.14)',
    windResist: 0.5,
    unlockAfter: 'mars',
    lockedHint: 'Land on Mars to unlock',
  },
];

const CLEARED_KEY = 'missionsCleared'; // ["earth", "moon", ...]
const BEST_KEY = 'missionBest'; // { moon: ms, mars: ms }
const SHIP_KEY = 'shipType';

function store(storage) {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

function readJson(key, fallback, storage) {
  try {
    const v = JSON.parse(store(storage)?.getItem(key) || 'null');
    return v ?? fallback;
  } catch { return fallback; }
}

function writeJson(key, value, storage) {
  try { store(storage)?.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

export function missionById(id) {
  return MISSIONS.find((m) => m.id === id) || null;
}

export function shipTypeById(id) {
  return SHIP_TYPES.find((s) => s.id === id) || SHIP_TYPES[0];
}

// Missions landed at least once. A player with an Earth best time from before
// this update counts as having cleared Earth.
export function clearedMissions(storage) {
  const list = readJson(CLEARED_KEY, [], storage);
  const set = new Set(Array.isArray(list) ? list : []);
  const s = store(storage);
  if (s && parseFloat(s.getItem('bestTime')) > 0) set.add('earth');
  return set;
}

export function isCleared(id, storage) {
  return clearedMissions(storage).has(id);
}

function unlockedBy(item, cleared) {
  return !item.unlockAfter || cleared.has(item.unlockAfter);
}

export function isMissionUnlocked(id, storage) {
  const m = missionById(id);
  return Boolean(m) && unlockedBy(m, clearedMissions(storage));
}

export function isShipUnlocked(id, storage) {
  const s = SHIP_TYPES.find((t) => t.id === id);
  return Boolean(s) && unlockedBy(s, clearedMissions(storage));
}

// Record a landing. Returns what it newly unlocked:
// { missions: [mission...], ships: [shipType...] }.
export function recordCleared(id, storage) {
  const before = clearedMissions(storage);
  const after = new Set(before);
  after.add(id);
  writeJson(CLEARED_KEY, [...after], storage);
  return {
    missions: MISSIONS.filter((m) => !unlockedBy(m, before) && unlockedBy(m, after)),
    ships: SHIP_TYPES.filter((s) => !unlockedBy(s, before) && unlockedBy(s, after)),
  };
}

export function missionBest(id, storage) {
  const v = readJson(BEST_KEY, {}, storage)?.[id];
  return Number.isFinite(v) ? v : null;
}

// Save a mission finish. Returns { best, prevBest, isBest }.
export function recordMissionTime(id, timeMs, storage) {
  const all = readJson(BEST_KEY, {}, storage) || {};
  const prevBest = Number.isFinite(all[id]) ? all[id] : null;
  const isBest = prevBest === null || timeMs < prevBest;
  if (isBest) {
    all[id] = Math.round(timeMs);
    writeJson(BEST_KEY, all, storage);
  }
  return { best: isBest ? Math.round(timeMs) : prevBest, prevBest, isBest };
}

// The ship the player picked, falling back to the standard one if locked.
export function selectedShipType(storage) {
  const id = store(storage)?.getItem(SHIP_KEY);
  return isShipUnlocked(id, storage) ? shipTypeById(id) : SHIP_TYPES[0];
}

export function selectShipType(id, storage) {
  if (!isShipUnlocked(id, storage)) return false;
  try { store(storage)?.setItem(SHIP_KEY, id); } catch { /* ignore */ }
  return true;
}

// The mission to suggest after landing `id`: the next unlocked one, else Earth.
export function nextMission(id, storage) {
  const i = MISSIONS.findIndex((m) => m.id === id);
  const next = MISSIONS[i + 1];
  if (next && isMissionUnlocked(next.id, storage)) return next;
  return id === 'earth' ? null : MISSIONS[0];
}

// Sideways wind for a mission at time t (seconds): slow swell plus gusts.
export function windAt(mission, t) {
  if (!mission || !mission.wind) return 0;
  return mission.wind * (0.65 * Math.sin(t * 0.33) + 0.35 * Math.sin(t * 1.27 + 1.3));
}

// How far below its centre a ship reaches at a given rotation (degrees),
// for a sprite of half length `halfLen` and half width `halfWid`.
export function hullExtent(rotation, halfLen, halfWid) {
  const r = (rotation * Math.PI) / 180;
  return Math.abs(Math.sin(r)) * halfLen + Math.abs(Math.cos(r)) * halfWid;
}
