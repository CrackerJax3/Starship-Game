import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MISSIONS, SHIP_TYPES, missionById, isMissionUnlocked, isShipUnlocked, recordCleared, clearedMissions,
  missionBest, recordMissionTime, selectedShipType, selectShipType, nextMission, windAt, hullExtent,
  dockPoint, canDock, stepDock, dropZoneFor, crateResult,
} from '../missions.js';
import { crashReason } from '../crash.js';

const mem = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('a new player has only Earth and the standard ship', () => {
  const s = mem();
  assert.equal(isMissionUnlocked('earth', s), true);
  assert.equal(isMissionUnlocked('moon', s), false);
  assert.equal(isMissionUnlocked('mars', s), false);
  assert.equal(isShipUnlocked('starship', s), true);
  assert.equal(isShipUnlocked('scout', s), false);
  assert.equal(isShipUnlocked('heavy', s), false);
  assert.equal(selectedShipType(s).id, 'starship');
});

test('an Earth best time from before the update unlocks the Moon', () => {
  const s = mem({ bestTime: '83120' });
  assert.ok(clearedMissions(s).has('earth'));
  assert.equal(isMissionUnlocked('moon', s), true);
});

test('landing unlocks the next mission and ships in order', () => {
  const s = mem();
  let g = recordCleared('earth', s);
  assert.deepEqual(g.missions.map((m) => m.id), ['moon']);
  assert.deepEqual(g.ships, []);
  g = recordCleared('moon', s);
  assert.deepEqual(g.missions.map((m) => m.id), ['mars']);
  assert.deepEqual(g.ships.map((t) => t.id), ['scout']);
  g = recordCleared('mars', s);
  assert.deepEqual(g.missions, []);
  assert.deepEqual(g.ships.map((t) => t.id), ['heavy']);
  // landing again unlocks nothing new
  g = recordCleared('moon', s);
  assert.deepEqual(g, { missions: [], ships: [] });
});

test('ship choice is kept, and a locked ship cannot be picked', () => {
  const s = mem();
  assert.equal(selectShipType('scout', s), false);
  assert.equal(selectedShipType(s).id, 'starship');
  recordCleared('earth', s);
  recordCleared('moon', s);
  assert.equal(selectShipType('scout', s), true);
  assert.equal(selectedShipType(s).id, 'scout');
});

test('mission bests are per mission and only improve', () => {
  const s = mem();
  assert.equal(missionBest('moon', s), null);
  assert.deepEqual(recordMissionTime('moon', 50000.4, s), { best: 50000, prevBest: null, isBest: true });
  assert.deepEqual(recordMissionTime('moon', 60000, s), { best: 50000, prevBest: 50000, isBest: false });
  assert.equal(recordMissionTime('moon', 42000, s).isBest, true);
  assert.equal(missionBest('moon', s), 42000);
  assert.equal(missionBest('mars', s), null);
});

test('next mission follows the unlock chain, then back to Earth', () => {
  const s = mem();
  assert.equal(nextMission('earth', s), null); // Moon still locked
  recordCleared('earth', s);
  assert.equal(nextMission('earth', s).id, 'moon');
  recordCleared('moon', s);
  assert.equal(nextMission('moon', s).id, 'mars');
  assert.equal(nextMission('mars', s).id, 'earth');
});

test('every mission and ship has what the game reads', () => {
  MISSIONS.filter((m) => m.id !== 'earth').forEach((m) => {
    ['gravity', 'drag', 'air', 'padX'].forEach((k) => assert.ok(Number.isFinite(m[k]), `${m.id}.${k}`));
    assert.ok(m.start && Number.isFinite(m.start.y) && m.start.y < -3000, `${m.id} starts high`);
    assert.ok(m.zoneName && m.landText && m.touchdown && m.activityName);
    assert.ok(['refuel', 'drop'].includes(m.activity), `${m.id} has a new activity`);
    if (m.activity === 'refuel') ['dockOffsetY', 'dockRadius', 'dockMaxSpeed', 'dockSeconds'].forEach((k) => assert.ok(m[k] > 0, k));
    if (m.activity === 'drop') assert.ok(m.zones.length >= 3 && m.zoneHalf > 0 && m.dropAlt > 0);
  });
  SHIP_TYPES.forEach((t) => {
    ['thrust', 'turn', 'len', 'wid'].forEach((k) => assert.ok(t[k] > 0, `${t.id}.${k}`));
  });
  assert.equal(missionById('nope'), null);
});

test('wind: none on the Moon, bounded gusts on Mars', () => {
  assert.equal(windAt(missionById('moon'), 12), 0);
  const mars = missionById('mars');
  let max = 0;
  for (let t = 0; t < 120; t += 0.1) max = Math.max(max, Math.abs(windAt(mars, t)));
  assert.ok(max > mars.wind * 0.5 && max <= mars.wind + 1e-9);
});

test('hull extent: length when upright, width when flat', () => {
  assert.ok(Math.abs(hullExtent(270, 100, 37) - 100) < 1e-9);
  assert.ok(Math.abs(hullExtent(0, 100, 37) - 37) < 1e-9);
  assert.ok(hullExtent(315, 100, 37) > 37 && hullExtent(315, 100, 37) < 137);
});

test('crash reasons name the landing zone on Moon/Mars', () => {
  const target = { x: 2600, y: 140 };
  assert.equal(crashReason({ phase: 'landing zone', target, ship: { x: 2600 + 600, y: 140, rotation: 270 } }), 'Missed the landing zone by 3.0 km');
  assert.equal(crashReason({ phase: 'landing zone', target, ship: { x: 2600, y: 140, rotation: 270 } }), 'Came in too fast to land');
  assert.equal(crashReason({ phase: 'landing pad', target, ship: { x: 2600, y: 140, rotation: 270 } }), 'Came in too fast to catch');
});

test('Moon refuel: dock close to the tanker and match its speed', () => {
  const m = missionById('moon');
  const tanker = { x: 100, y: -6000, vx: 55 };
  const p = dockPoint(m, tanker);
  assert.deepEqual(p, { x: 100, y: -6000 + m.dockOffsetY });
  assert.equal(canDock(m, tanker, { x: p.x + 20, y: p.y, vx: 60, vy: 0 }).ok, true);
  assert.equal(canDock(m, tanker, { x: p.x + 20, y: p.y, vx: 400, vy: 0 }).ok, false, 'too fast');
  assert.equal(canDock(m, tanker, { x: p.x + 300, y: p.y, vx: 55, vy: 0 }).ok, false, 'too far');
  let prog = 0;
  for (let i = 0; i < 60; i += 1) prog = stepDock(prog, true, 1 / 60, m);
  assert.ok(Math.abs(prog - 1 / m.dockSeconds) < 1e-9);
  assert.ok(stepDock(prog, false, 0.1, m) < prog, 'drains when you drift off');
  assert.equal(stepDock(0.99, true, 1, m), 1);
});

test('Mars drop: low over a pending outpost drops; crate must land in the zone', () => {
  const m = missionById('mars');
  const zones = m.zones.map((x) => ({ x, state: 'pending' }));
  assert.equal(dropZoneFor(m, zones, m.zones[1] + 50, m.dropAlt - 10), 1);
  assert.equal(dropZoneFor(m, zones, m.zones[1] + 50, m.dropAlt + 10), -1, 'too high');
  assert.equal(dropZoneFor(m, zones, m.zones[1] + m.dropHalf + 5, 100), -1, 'not over it');
  zones[1].state = 'falling';
  assert.equal(dropZoneFor(m, zones, m.zones[1], 100), -1, 'one crate per outpost');
  assert.equal(crateResult(m, 0, m.zoneHalf - 1), 'delivered');
  assert.equal(crateResult(m, 0, -(m.zoneHalf + 1)), 'missed');
});
