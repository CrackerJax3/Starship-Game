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
