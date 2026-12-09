import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sunAlpha, SUN_FADE_START_Y, SUN_GONE_Y } from '../effects.js';

test('sun: full near the ground, fades with altitude, gone in space', () => {
  assert.equal(sunAlpha(0), 1);
  assert.equal(sunAlpha(SUN_FADE_START_Y), 1);
  const mid = sunAlpha((SUN_FADE_START_Y + SUN_GONE_Y) / 2);
  assert.ok(mid > 0 && mid < 1);
  assert.ok(sunAlpha(-10000) > sunAlpha(-13000));
  assert.equal(sunAlpha(SUN_GONE_Y), 0);
  assert.equal(sunAlpha(-25000), 0);
  assert.equal(sunAlpha(NaN), 1);
});
