import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knobCueAngle, chevronPoints } from '../stick.js';

const close = (a, b) => Math.abs(a - b) < 1e-9;

test('knob cue points up when idle or inside the dead zone', () => {
  assert.equal(knobCueAngle(0, 0, 80), -Math.PI / 2);
  assert.equal(knobCueAngle(5, 3, 80), -Math.PI / 2);
  assert.equal(knobCueAngle(10, 10, 0), -Math.PI / 2);
  assert.equal(knobCueAngle(NaN, NaN, 80), -Math.PI / 2);
});

test('knob cue follows the push direction', () => {
  assert.ok(close(knobCueAngle(50, 0, 80), 0));
  assert.ok(close(knobCueAngle(0, -50, 80), -Math.PI / 2));
  assert.ok(close(knobCueAngle(-40, 40, 80), (3 * Math.PI) / 4));
});

test('chevron tip lies along the angle, wings symmetric', () => {
  const [a, tip, b] = chevronPoints(100, 100, -Math.PI / 2, 10);
  assert.ok(close(tip.x, 100) && close(tip.y, 95));
  assert.ok(close(a.y, b.y) && a.y > tip.y);
  assert.ok(close(a.x - 100, 100 - b.x));
});

test('stick thrust: only along the nose, fading as it points away', async () => {
  const { stickThrust } = await import('../stick.js');
  assert.equal(stickThrust(0, 1), 1);
  assert.equal(stickThrust(15, 1), 1);
  assert.ok(close(stickThrust(27.5, 1), 0.5));
  assert.equal(stickThrust(40, 1), 0);
  assert.equal(stickThrust(-90, 1), 0, 'stick up while the nose points sideways: no thrust');
  assert.equal(stickThrust(180, 1), 0);
});

test('stick thrust: a small push is a gentle burn, past 60% is full', async () => {
  const { stickThrust, MIN_POWER } = await import('../stick.js');
  assert.ok(close(stickThrust(0, 0), MIN_POWER));
  assert.ok(stickThrust(0, 0.3) > MIN_POWER && stickThrust(0, 0.3) < 1);
  assert.equal(stickThrust(0, 0.6), 1);
  assert.equal(stickThrust(0, undefined), 1);
});
