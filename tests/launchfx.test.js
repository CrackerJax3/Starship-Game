import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Pool, PadFx, WATER_CAP, STEAM_CAP, STEAM_LIFE,
} from '../launchfx.js';
import { plumeSize } from '../effects.js';

// deterministic PRNG so the tests don't flake
function seeded(seed = 1) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const pad = () => new PadFx({
  padX: 0, deckY: 250, floorY: 315, legX: 42, rand: seeded(7),
});
const run = (fx, seconds, state, dt = 1 / 60) => {
  let maxW = 0; let maxS = 0;
  for (let t = 0; t < seconds; t += dt) {
    fx.update(dt, state);
    maxW = Math.max(maxW, fx.water.n);
    maxS = Math.max(maxS, fx.steam.n);
  }
  return { maxW, maxS };
};

test('pool: never exceeds its cap and reuses the same objects', () => {
  const p = new Pool(3, () => ({}));
  const objs = new Set(p.items);
  assert.ok(p.spawn() && p.spawn() && p.spawn());
  assert.equal(p.spawn(), null);
  assert.equal(p.n, 3);
  p.kill(0);
  assert.equal(p.n, 2);
  const again = p.spawn();
  assert.ok(objs.has(again));
  assert.equal(p.items.length, 3);
  p.clear();
  assert.equal(p.n, 0);
});

test('deluge: water only during the countdown, capped, ramps in', () => {
  const fx = pad();
  run(fx, 1, { deluge: false });
  assert.equal(fx.water.n, 0);
  fx.update(1 / 60, { deluge: true });
  assert.ok(fx.water.n <= 5, 'ramps in, no instant burst');
  const { maxW } = run(fx, 6, { deluge: true });
  assert.ok(maxW > 40, `spray builds up (${maxW})`);
  assert.ok(maxW <= WATER_CAP);
  assert.equal(fx.water.items.length, WATER_CAP);
  // a long frame hitch doesn't flood the pool either
  fx.update(5, { deluge: true });
  assert.ok(fx.water.n <= WATER_CAP);
  // countdown aborted (no deluge): the water drains away
  run(fx, 2, { deluge: false });
  assert.equal(fx.water.n, 0);
  assert.equal(fx.jetLevel, 0);
});

test('ignition: water flashes to steam, capped, fades within its lifetime', () => {
  const fx = pad();
  run(fx, 3, { deluge: true });
  fx.ignite();
  assert.equal(fx.water.n, 0, 'water gone at ignition');
  assert.ok(fx.steam.n >= 20, `big steam burst (${fx.steam.n})`);
  assert.ok(fx.steam.n <= STEAM_CAP);
  fx.ignite(); // idempotent
  // plume keeps hitting the pad: more steam, still capped; deluge flag ignored after ignition
  const { maxS, maxW } = run(fx, 2, { deluge: true, billow: 1 });
  assert.ok(maxS <= STEAM_CAP);
  assert.equal(maxW, 0);
  assert.equal(fx.steam.items.length, STEAM_CAP);
  // steam rises (drifts up) and expands
  const ys = fx.steam.items.slice(0, fx.steam.n).map((p) => p.y);
  assert.ok(Math.min(...ys) < 250, 'some steam billows up above the deck');
  // the pad stops steaming after the window, and everything fades out
  run(fx, STEAM_LIFE[1] + 2, { billow: 1 });
  assert.equal(fx.steam.n, 0);
  assert.equal(fx.active, false);
});

test('billow alone (no ignition, e.g. booster landing burn) makes no launch steam', () => {
  const fx = pad();
  run(fx, 2, { billow: 1 });
  assert.equal(fx.steam.n, 0);
});

test('reset clears everything for a fresh countdown', () => {
  const fx = pad();
  run(fx, 2, { deluge: true });
  fx.ignite();
  fx.reset();
  assert.equal(fx.water.n + fx.steam.n, 0);
  assert.equal(fx.ignited, false);
  run(fx, 1, { deluge: true });
  assert.ok(fx.water.n > 0, 'deluge works again after a restart');
});

test('jets: arc up and come back down to the pad floor', () => {
  const fx = pad();
  const q = {};
  for (let j = 0; j < 4; j += 1) {
    const T = fx.jetTime(j);
    assert.ok(T > 0.3 && T < 2, `jet ${j} flight time ${T}`);
    fx.jetAt(j, T / 2, q);
    assert.ok(q.y < fx.deckY, 'apex above the deck');
    fx.jetAt(j, T, q);
    assert.ok(Math.abs(q.y - fx.floorY) < 1e-6, 'lands on the floor');
  }
});

test('plume: slim in the air, longer with thrust, shorter in vacuum, booster biggest', () => {
  const ship = { image: { width: 461, height: 78 } };
  const full = plumeSize(ship, 'full', 1, 1);
  assert.ok(full.width <= full.D * 0.85, 'about half the old 1.6 D width');
  assert.ok(full.len >= full.D * 15, 'long');
  assert.ok(plumeSize(ship, 'full', 0.4, 1).len < full.len, 'scales with thrust');
  const vac = plumeSize(ship, 'full', 1, 0);
  assert.ok(vac.len < full.len * 0.5, 'shorter in vacuum');
  assert.ok(vac.width > full.width, 'wider bell in vacuum');
  const booster = plumeSize(ship, 'booster', 1, 1);
  const top = plumeSize(ship, 'ship', 1, 1);
  assert.ok(booster.len > full.len && full.len > top.len);
});
