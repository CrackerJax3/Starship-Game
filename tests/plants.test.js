import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  placePlants, surfaceY, isSand, clearsPad, plantScreenX, plantsTopY, visiblePlants, keepOutMask, mulberry32,
  LAYERS, VARIANT_H, VARIANT_W, ANCHORS, PLANT_SEED, STRIP_MIN_X, STRIP_MAX_X, CLEAR_HALF_WIDTH,
} from '../plants.js';

const halfW = (p) => (VARIANT_W[p.type][p.variant] * LAYERS[p.layer].scale) / 2;
// camera resting on a ship at (shipX, shipY), as Game.updateCamera settles
const view = (plants, W, H, shipX = 0, shipY = 0) => visiblePlants(plants, W / 2 - shipX, H / 2 - shipY, W, H);

test('plants: rng and placement are deterministic per seed', () => {
  const a = mulberry32(7);
  const b = mulberry32(7);
  for (let i = 0; i < 5; i += 1) assert.equal(a(), b());
  assert.deepEqual(placePlants(), placePlants(PLANT_SEED));
  assert.notDeepEqual(placePlants(1), placePlants(2));
});

test('plants: ground profile follows Ground-bare.png (dune left, grass right)', () => {
  assert.ok(surfaceY(-700) < 60, 'dune crest is high');
  assert.ok(surfaceY(0) > 115 && surfaceY(0) < 135, 'horizon behind the pad');
  assert.ok(isSand(-700) && !isSand(0));
  assert.equal(surfaceY(-10000), surfaceY(-1900)); // clamped outside the table
});

test('plants: every plant stays on the strip and clear of the tower/stick column', () => {
  [PLANT_SEED, 1, 99, 12345].forEach((seed) => {
    const plants = placePlants(seed);
    assert.ok(plants.length >= 40 && plants.length <= 90, `${plants.length} plants`);
    plants.forEach((p) => {
      assert.ok(p.x >= STRIP_MIN_X && p.x <= STRIP_MAX_X + 1, `x ${p.x}`);
      assert.ok(Math.abs(p.x) - halfW(p) >= CLEAR_HALF_WIDTH, `${p.type} at ${p.x} too close to the tower`);
      assert.ok(VARIANT_H[p.type][p.variant] > 0);
      if (p.layer === 2) assert.ok(clearsPad(p.x, p.y, halfW(p)), `near plant on the pad at ${p.x},${p.y}`);
      if (p.layer === 0) assert.ok(!isSand(p.x), 'far layer is hidden behind the dune');
      if (p.layer === 2) assert.notEqual(p.type, 'palm', 'no tall palms in the near layer');
      // standing on (not floating above) the ground
      if (p.layer < 2) assert.ok(p.y >= surfaceY(p.x) - 1, `${p.type} floats at ${p.x}`);
    });
  });
});

test('plants: sorted back to front (far -> near, then by depth)', () => {
  const plants = placePlants();
  for (let i = 1; i < plants.length; i += 1) {
    const a = plants[i - 1];
    const b = plants[i];
    assert.ok(a.layer < b.layer || (a.layer === b.layer && a.y <= b.y));
  }
});

test('plants: about 20-30 on screen, none once the camera is high', () => {
  const plants = placePlants();
  const desk = view(plants, 1366, 768).length;
  assert.ok(desk >= 18 && desk <= 32, `desktop ${desk}`);
  for (let x = -1500; x <= 1500; x += 250) assert.ok(view(plants, 1366, 768, x).length <= 32);
  const phone = view(plants, 360, 800);
  assert.ok(phone.length >= 4, `phone ${phone.length}`);
  assert.ok(phone.some((p) => p.type === 'palm'), 'a palm on the phone view');
  assert.equal(view(plants, 360, 800, 0, -1500).length, 0);
  assert.equal(view(plants, 1366, 768, 0, -2000).length, 0);
  assert.ok(plantsTopY(plants) < surfaceY(0) && plantsTopY(plants) > -100);
});

test('plants: all types and their 3 variants are used', () => {
  const used = new Set(placePlants().map((p) => `${p.type}${p.variant}`));
  Object.keys(VARIANT_H).filter((type) => type !== 'xmas').forEach((type) => { // xmas: holiday-only, one variant
    assert.equal(VARIANT_H[type].length, 3);
    assert.equal(VARIANT_W[type].length, 3);
    for (let v = 0; v < 3; v += 1) assert.ok(used.has(`${type}${v}`), `${type}${v} unused`);
  });
  assert.ok(ANCHORS.every((a) => a.variant < 3));
});

test('plants: parallax - mid locked to the world, far slower, near faster', () => {
  const W = 400;
  const at = (layer, camX) => plantScreenX({ layer, x: 300 }, camX, W);
  assert.equal(at(1, W / 2), W / 2 + 300); // ship at x 0: every layer at its spot
  assert.equal(at(0, W / 2), at(2, W / 2));
  const pan = -200; // camera follows the ship 200 px to the right
  const moved = (layer) => at(layer, W / 2 + pan) - at(layer, W / 2);
  assert.equal(moved(1), pan);
  assert.ok(Math.abs(moved(0)) < Math.abs(moved(1)));
  assert.ok(Math.abs(moved(2)) > Math.abs(moved(1)));
});

test('plants: the desktop stick hides the plants under it, phones lose none', () => {
  const plants = placePlants();
  const W = 1366;
  const H = 768;
  const zone = { x: W * 0.75, y: H * 0.75, r: 50 * 1.3 + 8 };
  const hidden = keepOutMask(plants, W, H, zone);
  const shown = view(plants, W, H).filter((p) => !hidden[plants.indexOf(p)]);
  shown.forEach((p) => {
    const sx = W / 2 + p.x;
    const top = H / 2 + p.y - VARIANT_H[p.type][p.variant] * LAYERS[p.layer].scale;
    const nx = Math.max(sx - halfW(p), Math.min(zone.x, sx + halfW(p)));
    const ny = Math.max(top, Math.min(zone.y, H / 2 + p.y));
    assert.ok(Math.hypot(nx - zone.x, ny - zone.y) >= zone.r);
  });
  assert.ok(shown.length >= 18);
  const phone = keepOutMask(plants, 360, 800, { x: 180, y: 600, r: 84 * 1.3 + 8 });
  assert.equal(phone.filter(Boolean).length, 0);
  assert.equal(keepOutMask(plants, W, H, null).filter(Boolean).length, 0);
});
