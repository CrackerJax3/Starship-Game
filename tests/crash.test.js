import test from 'node:test';
import assert from 'node:assert/strict';
import { crashReason, tiltOff } from '../crash.js';

test('tiltOff measures distance from upright (270°)', () => {
  assert.equal(tiltOff(270), 0);
  assert.equal(tiltOff(232), 38);
  assert.equal(tiltOff(308), 38);
  assert.equal(tiltOff(90), 180);
  assert.equal(tiltOff(0), 90);
  assert.equal(tiltOff(-90), 0);
});

test('landing: missed the tower reports km off', () => {
  const r = crashReason({ phase: 'landing pad', target: { x: 0, y: 100 }, ship: { x: 280, y: 160, rotation: 270 } });
  assert.equal(r, 'Missed the tower by 1.4 km');
});

test('landing: on target but tilted reports degrees', () => {
  const r = crashReason({ phase: 'landing pad', target: { x: 0, y: 100 }, ship: { x: 40, y: 160, rotation: 182 } });
  assert.equal(r, 'Too tilted: 88° off');
});

test('landing: the bigger miss wins', () => {
  // 1.1x the window sideways but 1.8x the tilt limit -> tilt
  const r = crashReason({ phase: 'landing pad', target: { x: 0, y: -131 }, ship: { x: -220, y: 160, rotation: 0 } });
  assert.equal(r, 'Too tilted: 90° off');
});

test('landing: in window but still crashed', () => {
  const r = crashReason({ phase: 'landing pad', target: { x: 0, y: 100 }, ship: { x: 10, y: 160, rotation: 265 } });
  assert.equal(r, 'Came in too fast to catch');
});

test('ascent and self-destruct', () => {
  assert.equal(crashReason({ phase: 'space', ship: { rotation: 200 } }), 'Tipped over on ascent: 70° off');
  assert.equal(crashReason({ phase: 'space', ship: { rotation: 265 } }), 'Fell back – hold thrust to climb');
  assert.equal(crashReason({ selfDestruct: true, phase: 'landing pad' }), 'Self-destruct');
  assert.equal(crashReason({}), 'Hit the ground');
});
