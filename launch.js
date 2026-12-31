// Pre-launch input handling (kept DOM-free for tests).
//
// After a crash restart the player has to press thrust again to start the
// next countdown. A key or finger still held from the last run doesn't count
// until it has been let go, so a run can't start (and crash, and restart)
// by itself in a loop.

// Thrust input: W, up arrow, Space, or the stick pushed up (StickUp). The
// stick only starts the countdown this way; in flight it thrusts along the
// nose (see stickThrust in stick.js).
export function thrustHeld(input) {
  return Boolean(input.KeyW || input.ArrowUp || input.Space || input.StickUp);
}

// Anything still held from before: a thrust key or a finger/mouse on the stick.
export function controlHeld(input) {
  return thrustHeld(input) || Boolean(input.MouseDown);
}

// Drop all held flight input (keys and stick) so nothing carries into the
// next run. Physical keys stay ignored until pressed again (main.js ignores
// key auto-repeat), and the stick needs a new touch.
export function clearHeldInput(input) {
  ['KeyW', 'KeyA', 'KeyD', 'KeyR', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Space', 'Escape', 'MouseDown', 'StickUp']
    .forEach((k) => { input[k] = false; });
  input.joystickAngle = null;
  input.thrustAmplification = null;
}

// Decides when the player starts the countdown from the "press to launch" state.
export class LaunchGate {
  constructor() {
    this.waitForRelease = false;
  }

  // Ignore whatever is held now; the player must let go and press again.
  requireRelease() {
    this.waitForRelease = true;
  }

  // Call once per frame while waiting to start. True means start the countdown.
  shouldStart(input) {
    if (this.waitForRelease) {
      if (!controlHeld(input)) this.waitForRelease = false;
      return false;
    }
    return thrustHeld(input);
  }
}
