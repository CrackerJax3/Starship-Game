import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasDpr, MAX_CANVAS_DPR } from '../renderscale.js';

test('canvas scale is capped at 2 (iPhone reports 3)', () => {
  assert.equal(MAX_CANVAS_DPR, 2);
  assert.equal(canvasDpr(3), 2);
  assert.equal(canvasDpr(2), 2);
  assert.equal(canvasDpr(1.5), 1.5);
  assert.equal(canvasDpr(1), 1);
  assert.equal(canvasDpr(0), 1);
});

import { noteFrame, resetAdaptiveScale, SCALE_STEPS } from '../renderscale.js';

function run(frameMs, seconds, start = 0) {
  let changed = 0;
  let now = start;
  for (let t = 0; t < seconds * 1000; t += frameMs) { now += frameMs; if (noteFrame(frameMs, now)) changed += 1; }
  return { changed, now };
}

test('a phone holding 60 fps keeps the full scale', () => {
  resetAdaptiveScale();
  assert.equal(run(16.7, 20).changed, 0);
  assert.equal(canvasDpr(3), 2);
});

test('sustained slow frames lower the scale once, and only to 1.5', () => {
  resetAdaptiveScale();
  const a = run(33, 10);
  assert.equal(a.changed, 1);
  assert.equal(canvasDpr(3), SCALE_STEPS[1]);
  assert.equal(run(33, 20, a.now).changed, 0);
  assert.equal(canvasDpr(3), 1.5);
  resetAdaptiveScale();
});

test('a short hitch or a pause does not lower the scale', () => {
  resetAdaptiveScale();
  let now = 0;
  for (let i = 0; i < 600; i += 1) { now += 16.7; noteFrame(16.7, now); }
  now += 2000; noteFrame(2000, now); // came back from the background
  for (let i = 0; i < 30; i += 1) { now += 40; noteFrame(40, now); } // ~1 s hitch
  for (let i = 0; i < 300; i += 1) { now += 16.7; noteFrame(16.7, now); }
  assert.equal(canvasDpr(3), 2);
});
