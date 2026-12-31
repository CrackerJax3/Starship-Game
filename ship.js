import GameObject from './gameobject.js';
import { stickThrust } from './stick.js';

const PI_ON_180 = Math.PI / 180;

const THRUST_SPEED = 1800;
const ROTATION_SPEED = 200;
const GRAVITY_STRENGTH = 800;
const SPACE = -20000;

// Daily-challenge multipliers (see daily.js). All 1 for normal runs, so
// normal-run physics (and leaderboard times) are unchanged.
const NO_MODS = { gravity: 1, thrust: 1, drag: 1 };
let mods = NO_MODS;
export function setPhysicsMods(m) {
  mods = { ...NO_MODS, ...(m || {}) };
}

// Sideways wind (px/s²), Mars only; 0 everywhere else. Set each frame by main.js.
let windX = 0;
export function setWind(w) {
  windX = Number.isFinite(w) ? w : 0;
}

// Ship-type handling (see SHIP_TYPES in missions.js). Standard on Earth runs.
export const STANDARD_HANDLING = { thrust: 1, turn: 1, windResist: 0 };

export default class Ship extends GameObject {
  constructor(x, y, rotation, image, game) {
    super(x, y, rotation, image);
    this.gravity = true;
    this.game = game;
    this.handling = STANDARD_HANDLING;
  }

  thrust(deltaTime) {
    this.velocity.x += Math.cos(this.rotation * PI_ON_180) * THRUST_SPEED * mods.thrust * this.handling.thrust * deltaTime;
    this.velocity.y += Math.sin(this.rotation * PI_ON_180) * THRUST_SPEED * mods.thrust * this.handling.thrust * deltaTime * (this.game.input.thrustAmplification || 1);
  }

  rotate(deltaTime) {
    this.velocity.rotation += ROTATION_SPEED * this.handling.turn * deltaTime * (this.game.input.rotationAmplification || 1);
  }

  updateControl(deltaTime) {
    // if we are in control of the ship
    if (this.game.objective.controlShip === this) {
      // if the W key or the up arrow key or the space bar is pressed
      if (this.game.input.KeyW || this.game.input.ArrowUp || this.game.input.Space) {
        this.thrust(deltaTime);
      }
      // if the A key or the left arrow key is pressed (keyboard only)
      if (this.game.input.KeyA || this.game.input.ArrowLeft) {
        this.rotate(-deltaTime);
      }
      // if the D key or the right arrow key is pressed (keyboard only)
      if (this.game.input.KeyD || this.game.input.ArrowRight) {
        this.rotate(deltaTime);
      }
      // Joystick: slowly turn toward joystick angle (heavy/inertial) and thrust in that direction
      if (this.game.input.joystickAngle !== null && this.game.input.joystickAngle !== undefined) {
        const target = this.game.input.joystickAngle;
        let diff = ((target - this.rotation + 540) % 360) - 180;
        // Lerp velocity.rotation toward a capped target speed
        const JOYSTICK_MAX_ROT_SPEED = 210 * this.handling.turn; // deg/s maximum (150 felt sluggish)
        const JOYSTICK_ROT_INERTIA = 14 * this.handling.turn; // lower = more inertia
        // Turn rate grows with the gap (x4), so the nose swings to the stick
        // quickly and eases in at the end; it was 1x, which crawled the last
        // stretch and left thrust waiting.
        const JOYSTICK_TURN_GAIN = 4;
        const targetRotVel = Math.sign(diff) * Math.min(Math.abs(diff) * JOYSTICK_TURN_GAIN, JOYSTICK_MAX_ROT_SPEED);
        this.velocity.rotation += (targetRotVel - this.velocity.rotation) * JOYSTICK_ROT_INERTIA * deltaTime;
        // Thrust along the nose only, scaled by how well the nose lines up
        // with the stick and how far the stick is pushed (see stick.js)
        const power = stickThrust(diff, this.game.input.stickPush);
        if (power > 0) {
          this.velocity.x += Math.cos(this.rotation * PI_ON_180) * THRUST_SPEED * mods.thrust * this.handling.thrust * power * deltaTime;
          this.velocity.y += Math.sin(this.rotation * PI_ON_180) * THRUST_SPEED * mods.thrust * this.handling.thrust * power * deltaTime;
        }
      } else if (!this.game.input.KeyA && !this.game.input.ArrowLeft && !this.game.input.KeyD && !this.game.input.ArrowRight) {
        this.velocity.rotation = 0;
      }
      // if the Escape key is pressed
      if (this.game.input.Escape) {
        // force the player to release Escape to prevent self destruct on hold
        this.game.input.Escape = false;
        this.game.explosion(this);
        this.removeEventListener('update');
        this.game.scene.remove(this);
        // self-destruct: resumes like a crash but doesn't count as a death
        this.game.onCrash(this, { selfDestruct: true });
      }
      // if the ship hits the ground (Moon/Mars: the hull touches the surface)
      const hitGround = this.game.mission
        ? this.game.missionHitsGround(this)
        : this.y > this.game.groundLevel + 50;
      if (hitGround) {
        this.game.explosion(this);
        this.removeEventListener('update');
        this.game.scene.remove(this);
        this.game.onCrash(this);
      }
      // if the R key is pressed
      if (this.game.input.KeyR) {
        // force player to release R to prevent self destruct on hold
        this.game.input.KeyR = false;
        // full restart with a short countdown; not counted as a death
        this.game.restartRun('key_r');
      }
    }
  }

  update(deltaTime) {
    this.dispatchEvent('update', deltaTime);
    this.x += this.velocity.x * deltaTime;
    this.y += this.velocity.y * deltaTime;
    this.rotation += this.velocity.rotation * deltaTime;
    this.rotation %= 360;
    while (this.rotation < 0) {
      this.rotation += 360;
    }
    while (this.rotation > 360) {
      this.rotation -= 360;
    }
    this.velocity.x -= this.velocity.x * 0.99 * mods.drag * deltaTime;
    this.velocity.y -= this.velocity.y * 0.99 * mods.drag * deltaTime;
    if (this.gravity && windX) {
      this.velocity.x += windX * (1 - (this.handling.windResist || 0)) * deltaTime;
    }
    if (this.gravity) {
      this.velocity.y += (GRAVITY_STRENGTH * mods.gravity
        * Math.abs((Math.max(this.y, SPACE) - SPACE) / Math.abs(SPACE)))
        * deltaTime;
    }
    this.velocity.rotation -= this.velocity.rotation * 0.9 * deltaTime;
  }

  land(deltaTime) {
    this.velocity.x = this.velocity.y = this.velocity.rotation = 0;
    // rotate towards 270 (upright)
    this.rotation += (270 - this.rotation) * deltaTime;
    // move towards x = 0
    this.x += -this.x * deltaTime;
  }

  // Settle onto a pad at (tx, ty), upright (Moon/Mars landings). Returns true
  // once in place.
  landAt(tx, ty, deltaTime) {
    this.velocity.x = this.velocity.y = this.velocity.rotation = 0;
    this.gravity = false;
    const k = Math.min(1, deltaTime * 4);
    this.rotation += (270 - this.rotation) * k;
    this.x += (tx - this.x) * k;
    this.y += (ty - this.y) * k;
    if (Math.abs(tx - this.x) < 1.5 && Math.abs(ty - this.y) < 1.5 && Math.abs(270 - this.rotation) < 1.5) {
      this.x = tx;
      this.y = ty;
      this.rotation = 270;
      return true;
    }
    return false;
  }

  landBottom(deltaTime) {
    this.land(deltaTime);
    // move towards original booster resting position (bottom half of full stack)
    this.y += (100 - this.y) * deltaTime;
  }

  landTop(deltaTime) {
    this.land(deltaTime);
    // move towards original Starship resting position (top half of full stack)
    this.y += (-131 - this.y) * deltaTime;
    this.gravity = false;
    // when Starship is back in place on top of the booster, trigger win
    if (Math.abs(this.x) < 1 && Math.abs(-131 - this.y) < 1 && Math.abs(270 - this.rotation) < 1) {
      this.x = 0;
      this.y = -131;
      this.rotation = 270;
      this.removeEventListener('update');
      this.game.won = true;
    }
  }
}
