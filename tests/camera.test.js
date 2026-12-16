import test from 'node:test';
import assert from 'node:assert/strict';
import { followCamera, followAlpha, MAX_OFFSET } from '../camera.js';

const W = 390; const H = 844; // portrait iPhone, CSS px

// Fly a ship sideways at full speed for 3 s at a given frame rate and report
// how far from the centre of the screen it ends up.
function trail(fps, speed = 1800) {
  const dt = 1 / fps;
  const ship = { x: 0, y: 0 };
  let cam = { x: W / 2, y: H / 2 };
  for (let t = 0; t < 3; t += dt) {
    ship.x += speed * dt;
    cam = followCamera(cam, ship, W, H, dt);
  }
  return Math.abs(ship.x + cam.x - W / 2);
}

test('at 60 fps the ease matches the old 20% per frame', () => {
  assert.ok(Math.abs(followAlpha(1 / 60) - 0.2) < 1e-9);
});

test('a fast ship stays on a portrait screen however low the frame rate', () => {
  [60, 30, 20, 10].forEach((fps) => {
    const off = trail(fps);
    assert.ok(off <= W * MAX_OFFSET + 1e-6, `${fps} fps: ${off.toFixed(0)} px from centre`);
    assert.ok(off < W / 2 - 60, `${fps} fps: ship must stay clear of the edge`);
  });
});

test('the trail no longer depends on the frame rate', () => {
  const at60 = trail(60, 600);
  const at20 = trail(20, 600);
  assert.ok(Math.abs(at60 - at20) < 25, `${at60.toFixed(0)} vs ${at20.toFixed(0)}`);
});

test('no time passed, no move', () => {
  const cam = { x: 5, y: 7 };
  assert.deepEqual(followCamera(cam, { x: W / 2 - 5, y: H / 2 - 7 }, W, H, 0), cam);
});
