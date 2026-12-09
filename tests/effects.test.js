import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sunAlpha, sunLayout, SUN_FADE_START_Y, SUN_GONE_Y,
} from '../effects.js';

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

test('sun layout: modest disc, right of centre, below the HUD, above the horizon', () => {
  const phone = sunLayout(360, 800, 0);
  assert.ok(phone.r >= 15 && phone.r <= 26, `radius ${phone.r}`);
  assert.ok(phone.x > 360 * 0.6 && phone.x + phone.r < 360);
  assert.ok(phone.y >= 130 && phone.y < 800 * 0.5);
  assert.equal(phone.fade, 1);
  const tablet = sunLayout(1280, 800, 0);
  assert.ok(tablet.r <= 26); // never balloons on big screens
  assert.ok(sunLayout(360, 800, -8000).y > phone.y); // sinks a little as you climb
  assert.ok(sunLayout(360, 800, -8000).y - phone.y <= 60);
  assert.equal(sunLayout(360, 800, SUN_GONE_Y).fade, 0); // fade-out in space kept
});
