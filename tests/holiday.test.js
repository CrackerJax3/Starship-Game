import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isHolidaySeason } from '../season.js';
import { placePlants, HOLIDAY_ANCHORS, VARIANT_H, VARIANT_W, CLEAR_HALF_WIDTH, LAYERS } from '../plants.js';

test('holiday season runs Dec 1 to Jan 6', () => {
  assert.equal(isHolidaySeason(new Date(2026, 11, 1)), true);
  assert.equal(isHolidaySeason(new Date(2026, 11, 25)), true);
  assert.equal(isHolidaySeason(new Date(2027, 0, 6)), true);
  assert.equal(isHolidaySeason(new Date(2027, 0, 7)), false);
  assert.equal(isHolidaySeason(new Date(2026, 10, 30)), false);
  assert.equal(isHolidaySeason(new Date(2026, 6, 4)), false);
});

test('Christmas tree only appears in the holiday season and clears the tower', () => {
  const normal = placePlants();
  const holiday = placePlants(undefined, { holiday: true });
  assert.ok(!normal.some((p) => p.type === 'xmas'));
  const trees = holiday.filter((p) => p.type === 'xmas');
  assert.equal(trees.length, HOLIDAY_ANCHORS.length);
  trees.forEach((p) => {
    assert.ok(VARIANT_H.xmas[p.variant] > 0);
    const half = (VARIANT_W.xmas[p.variant] * LAYERS[p.layer].scale) / 2;
    assert.ok(Math.abs(p.x) - half >= CLEAR_HALF_WIDTH);
  });
  // the rest of the scenery is unchanged
  assert.deepEqual(holiday.filter((p) => p.type !== 'xmas'), normal);
});

test('holiday liveries are free and never sold', () => {
  const src = readFileSync(new URL('../cosmetics.js', import.meta.url), 'utf8');
  const lines = src.split('\n').filter((l) => /id: '[a-z]+_holiday'/.test(l));
  assert.equal(lines.length, 3);
  lines.forEach((l) => assert.doesNotMatch(l, /product:/));
});
