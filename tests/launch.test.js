import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LaunchGate, clearHeldInput, thrustHeld, controlHeld,
} from '../launch.js';
import Ship from '../ship.js';

const GROUND_LEVEL = 100; // main.js

test('thrust/held helpers', () => {
  assert.equal(thrustHeld({}), false);
  assert.equal(thrustHeld({ KeyW: true }), true);
  assert.equal(thrustHeld({ ArrowUp: true }), true);
  assert.equal(thrustHeld({ Space: true }), true);
  assert.equal(controlHeld({ MouseDown: true }), true);
  assert.equal(controlHeld({ joystickAngle: null }), false);
});

test('clearHeldInput drops keys and stick state', () => {
  const input = {
    KeyW: true, ArrowUp: true, Space: true, KeyA: true, ArrowRight: true, MouseDown: true,
    joystickAngle: -90, thrustAmplification: 0.7, x: 5, y: 6,
  };
  clearHeldInput(input);
  assert.equal(controlHeld(input), false);
  assert.equal(input.KeyA, false);
  assert.equal(input.ArrowRight, false);
  assert.equal(input.joystickAngle, null);
  assert.equal(input.thrustAmplification, null);
});

test('first press of a session starts the countdown', () => {
  const gate = new LaunchGate();
  assert.equal(gate.shouldStart({}), false);
  assert.equal(gate.shouldStart({ Space: true }), true);
});

test('input held across a restart does not start a countdown until released and pressed again', () => {
  const gate = new LaunchGate();
  gate.requireRelease();
  const held = { ArrowUp: true, MouseDown: true, joystickAngle: -90 };
  for (let i = 0; i < 600; i += 1) assert.equal(gate.shouldStart(held), false);
  // finger still on the stick but no longer pushed up: still not released
  assert.equal(gate.shouldStart({ MouseDown: true }), false);
  assert.equal(gate.shouldStart({}), false); // released
  assert.equal(gate.shouldStart({ ArrowUp: true }), true); // fresh press
});

// Minimal stand-in for the Game object that Ship talks to.
function fakeGame(input) {
  const game = {
    input,
    groundLevel: GROUND_LEVEL,
    objective: { controlShip: null },
    crashes: 0,
    explosion() {},
    scene: { remove() {} },
    onCrash() { game.crashes += 1; },
    restartRun() {},
  };
  return game;
}

// Mirrors Game.Update's pre-launch / launch flow and the crash-restart rule
// (finishCrash -> clearHeldInput -> restartRun(..., { autoLaunch: false })).
function simulate({ input, seconds, onFrame }) {
  const dt = 1 / 60;
  const game = fakeGame(input);
  const gate = new LaunchGate();
  const run = { started: false, launched: false, countdown: 0, ship: null };
  let launches = 0;
  const newShip = () => {
    const ship = new Ship(0, 0, 270, null, game);
    ship.addEventListener('update', ship.updateControl);
    game.objective.controlShip = ship;
    run.ship = ship;
  };
  newShip();
  for (let f = 0; f < seconds * 60; f += 1) {
    if (onFrame) onFrame(f, input);
    if (!run.started) {
      if (gate.shouldStart(input)) { run.started = true; run.countdown = 2; }
      continue;
    }
    if (!run.launched) {
      run.countdown -= dt;
      if (run.countdown > 0) continue; // the scene doesn't update before liftoff
      run.launched = true;
      launches += 1;
      run.ship.rotation = -91;
    }
    const before = game.crashes;
    run.ship.update(dt);
    if (game.crashes > before) {
      // crash with no checkpoint: full restart that waits for the player
      clearHeldInput(input);
      gate.requireRelease();
      run.started = false;
      run.launched = false;
      newShip();
    }
  }
  return { launches, crashes: game.crashes };
}

test('liftoff without thrust drops onto the pad and crashes (the loop trigger)', () => {
  // press during the countdown, then let go before T-0
  const { launches, crashes } = simulate({
    input: {},
    seconds: 3,
    onFrame: (f, input) => { input.ArrowUp = f === 0; },
  });
  assert.equal(launches, 1);
  assert.equal(crashes, 1);
});

test('regression: no automatic countdown/crash loop after a crash restart', () => {
  // Thrust tapped once during the first countdown, then nothing for 30 s.
  const idle = simulate({
    input: {},
    seconds: 30,
    onFrame: (f, input) => { input.ArrowUp = f === 0; },
  });
  assert.equal(idle.launches, 1);
  assert.equal(idle.crashes, 1);

  // A finger left resting on the stick (no push) for 30 s also doesn't relaunch.
  const resting = simulate({
    input: {},
    seconds: 30,
    onFrame: (f, input) => {
      input.ArrowUp = f === 0;
      if (f > 200) input.MouseDown = true;
    },
  });
  assert.equal(resting.launches, 1);
  assert.equal(resting.crashes, 1);
});

test('after a crash restart a fresh press launches again', () => {
  const { launches } = simulate({
    input: {},
    seconds: 10,
    onFrame: (f, input) => {
      if (f === 0) input.ArrowUp = true;
      if (f === 60) input.ArrowUp = false; // let go: drops at liftoff and crashes
      if (f === 300) input.ArrowUp = true; // new press after the restart
    },
  });
  assert.equal(launches, 2);
});

test('stick pushed up starts the countdown', async () => {
  const { thrustHeld: held, clearHeldInput: clear } = await import('../launch.js');
  assert.equal(held({ StickUp: true }), true);
  const input = { StickUp: true };
  clear(input);
  assert.equal(input.StickUp, false);
});
