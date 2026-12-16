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

test('sustained slow frames lower the scale one step at a time, never below 1.25', () => {
  resetAdaptiveScale();
  const a = run(33, 7); // 3 s start-up, then two 1.5 s windows
  assert.equal(a.changed, 1);
  assert.equal(canvasDpr(3), 1.5);
  const b = run(33, 3.5, a.now);
  assert.equal(b.changed, 1);
  assert.equal(canvasDpr(3), 1.25);
  assert.equal(run(33, 20, b.now).changed, 0);
  assert.equal(canvasDpr(3), 1.25);
  resetAdaptiveScale();
});

test('one dropped frame in ten, kept up, lowers the scale', () => {
  resetAdaptiveScale();
  let now = 0;
  let changed = 0;
  for (let i = 0; i < 450; i += 1) { // ~8 s: 3 s start-up, then 5 s
    const ms = i % 10 === 9 ? 33.4 : 16.7;
    now += ms;
    if (noteFrame(ms, now)) changed += 1;
  }
  assert.equal(changed, 1);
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

test('startup frames do not count, and 120 Hz phones keep the full scale', () => {
  resetAdaptiveScale();
  assert.equal(run(60, 2.9).changed, 0); // still loading
  resetAdaptiveScale();
  assert.equal(run(8.3, 20).changed, 0);
  assert.equal(canvasDpr(3), 2);
});
