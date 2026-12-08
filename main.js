import Scene from './scenes.js';
import GameObject from './gameobject.js';
import Ship from './ship.js';
import {
  submitScore, getTopScores, submitGhost, fetchGhost,
} from './leaderboard.js';
import {
  GhostRecorder, loadGhost, ghostPose, ghostCandidates, ghostsEnabled, setGhostsEnabled,
  saveLocalGhost, localGhost, FLAG_FULL, FLAG_TOP, FLAG_BOTTOM,
} from './ghost.js';
import {
  initAdMob, showInterstitialAd, showRewardedAd, recordWin, shouldShowInterstitial, shouldOfferRewarded,
} from './admob.js';
import { track, setAnalyticsDefaults } from './analytics.js';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { playSound, setThrust, stopAllSounds, stopAllExcept } from './sounds.js';
import { font, loadFonts } from './fonts.js';
import { rankTarget, rankLine } from './rank.js';
import {
  Fx, StarField, Clouds, drawExhaust, airDensity, renderSun, renderSky,
} from './effects.js';
import { crashReason, tiltOff, CAPTURE_HALF_PX } from './crash.js';
import {
  initPurchases, purchaseRemoveAds, isAdsRemoved, getPrice, ownedProducts, onOwnershipChange,
} from './inapppurchase.js';
import { REMOVE_ADS } from './products.js';
import { initCosmetics, sprite, onCosmeticsChange } from './cosmetics.js';
import { initHangar, openHangar } from './hangar.js';
import {
  checkCallsign, displayCallsign, aliasFor, hideCallsign,
} from './moderation.js';

// PI_ON_180 is useful for converting degrees to radians,
// which is the form of angle that computers generally use
const PI_ON_180 = Math.PI / 180;
// this is ground level, this is the point where the Starship collides and explodes
const GROUND_LEVEL = 100;
const LAUNCH_COUNTDOWN_MS = 5000; // first launch of a session (player-started)
const QUICK_COUNTDOWN_MS = 2000; // retry after a full restart (starts by itself)
const TUTORIAL_KEY = 'tutorialDone'; // first-run controls overlay finished
const RING_TIP_KEY = 'ringTipShown'; // one-time "aim for the glowing ring" tip shown
const CRASH_HOLD_MS = 900; // freeze-frame after a crash, with the reason, before resuming
const GAME_NAME = 'Starship Launch Game 2';
let deathCount = 0; // crashes this session (self-destruct and restarts don't count)

function readFlag(key) {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}
function setFlag(key) {
  try { localStorage.setItem(key, '1'); } catch { /* ignore */ }
}

const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d');
let dpr = window.devicePixelRatio || 1;
let appActive = true;    // false when app is backgrounded
let adPlaying = false;   // true while a full-screen ad is showing
let previousFrame = 0;   // last rAF timestamp — hoisted so ads can reset it

// object to store all input
const Input = {};
function overlayVisible() {
  return document.getElementById('overlay-name').style.display !== 'none'
    || document.getElementById('overlay-scoreboard').style.display !== 'none'
    || document.getElementById('overlay-pause').style.display !== 'none'
    || document.getElementById('overlay-hangar').style.display !== 'none';
}

function vibrate(pattern) {
  if (navigator.vibrate) navigator.vibrate(pattern);
}

// Which control text to show: 'touch' (on-screen stick) or 'keyboard'.
// Starts from the device type and follows whatever the player last used.
// True after a key press (hides the on-screen stick until the pointer is used).
let keyboardActive = false;
let inputMode = (window.matchMedia?.('(pointer: coarse)').matches
  || (navigator.maxTouchPoints > 0 && window.innerWidth < 768)) ? 'touch' : 'keyboard';
window.addEventListener('touchstart', () => { inputMode = 'touch'; keyboardActive = false; }, { passive: true });
window.addEventListener('mousedown', () => { keyboardActive = false; });

// keydown event listener (we only need the code property of the event object)
window.addEventListener('keydown', ({ code }) => {
  if (overlayVisible()) return;
  inputMode = 'keyboard';
  keyboardActive = true;
  Input[code] = true;
});
window.addEventListener('keyup', ({ code }) => {
  if (overlayVisible()) return;
  Input[code] = false;
});

function touchMouseReleased() {
  Input.ArrowUp = false;
  Input.MouseDown = false;
  Input.thrustAmplification = null;
  Input.joystickAngle = null;
}

// Define joystick properties
let joystickRadius; // Joystick radius
let joystickCenter = { x: 0, y: 0 }; // Center of the joystick area

function setJoystickPosition() {

   // Set joystick radius based on device type
   if (window.innerWidth < 768) { // Assuming mobile devices have a width less than 768px
    joystickCenter.x = window.innerWidth / 2; // Center horizontally
    joystickCenter.y = window.innerHeight - (window.innerHeight / 4); // Offset from the bottom by 1/4 of the screen height
  } else {
    joystickCenter.x = window.innerWidth * .75; // Center horizontally
    joystickCenter.y = window.innerHeight - (window.innerHeight / 4); // Offset from the bottom by 1/4 of the screen height
  }
}

function setJoystickRadius() {
  // Set joystick radius based on device type
  if (window.innerWidth < 768) { // Assuming mobile devices have a width less than 768px
    joystickRadius = window.innerWidth / 3 * 0.7; // 30% smaller than original
  } else {
    joystickRadius = 50; // Fixed radius for PC
  }
}

function setPosition(e) {
  if (overlayVisible()) return;
  // Don't intercept events on UI buttons/inputs so they can receive clicks
  if (e.target && e.target.closest && e.target.closest('button, input, a, select')) return;
  e.preventDefault();
  
  // Update MouseDown state
  if (e.type === 'touchstart' || e.type === 'mousedown') {
    Input.MouseDown = true; // Set MouseDown to true on touchstart or mousedown
  } else if (e.type === 'touchend' || e.type === 'mouseup') {
    Input.MouseDown = false; // Set MouseDown to false on touchend or mouseup
    Input.ArrowUp = false;
    Input.thrustAmplification = 0;
    Input.joystickAngle = null;
    Input.x = joystickCenter.x;
    Input.y = joystickCenter.y;
  }

  // Update position for touchmove and mousemove only if MouseDown is true
  if (Input.MouseDown && (e.type === 'touchmove' || e.type === 'mousemove')) {
    let clientX, clientY;

    if (e.touches) { // For touch events
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else { // For mouse events
      clientX = e.clientX;
      clientY = e.clientY;
    }

    // Calculate the distance from the joystick center
    const dx = clientX - joystickCenter.x;
    const dy = clientY - joystickCenter.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // Limit the distance to the joystick radius
    if (distance > joystickRadius) {
      const angle = Math.atan2(dy, dx);
      Input.x = joystickCenter.x + Math.cos(angle) * joystickRadius;
      Input.y = joystickCenter.y + Math.sin(angle) * joystickRadius;
    } else {
      Input.x = clientX;
      Input.y = clientY;
    }

    // Update control inputs based on joystick position
    Input.ArrowUp = Input.y < joystickCenter.y;

    // Calculate the joystick angle for direct rocket pointing
    const jdx = Input.x - joystickCenter.x;
    const jdy = Input.y - joystickCenter.y;
    if (Math.sqrt(jdx * jdx + jdy * jdy) > joystickRadius * 0.1) {
      Input.joystickAngle = Math.atan2(jdy, jdx) * (180 / Math.PI);
    } else {
      Input.joystickAngle = null;
    }

    Input.thrustAmplification = ((window.innerHeight - Input.y) / (window.innerHeight - joystickCenter.y)) * 0.75; // Less sensitive
  }
}

// --- On-screen stick ---
// Hidden on menus, after a win, during the crash hold and cutscenes, and
// while the keyboard is in use. When nobody is touching it, it shrinks to a
// small faint ring (smaller still in space) so it doesn't cover the view.
let stickVis = 0; // 0 hidden .. 1 shown (eased)
let stickActive = 0; // 0 idle .. 1 being touched (eased)
let stickLastT = 0;
function joystickWanted(game) {
  if (overlayVisible() || game.won || game.crashHold) return false;
  if (keyboardActive && !Input.MouseDown) return false;
  if (game.launched && !game.objective.controlShip) return false; // cutscenes
  return true;
}
// Current drawn radius of the base (used by the flip hint too).
function stickDrawRadius(game) {
  const idle = game.ship.y < -15000 ? 0.5 : 0.62;
  return joystickRadius * (idle + (1 - idle) * stickActive);
}
function renderJoystick(game, engineFiring) {
  const now = performance.now();
  const dt = Math.min(0.1, (now - (stickLastT || now)) / 1000);
  stickLastT = now;
  const show = joystickWanted(game);
  stickVis += ((show ? 1 : 0) - stickVis) * Math.min(1, dt * 10);
  const touching = show && Input.MouseDown;
  stickActive += ((touching ? 1 : 0) - stickActive) * Math.min(1, dt * 14);
  if (stickVis < 0.02) return;
  const R = stickDrawRadius(game);
  const cx = joystickCenter.x;
  const cy = joystickCenter.y;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = stickVis * (0.6 + 0.4 * stickActive);
  // base: dark glass disc with a rim and a thrust chevron at the top
  const bg = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
  bg.addColorStop(0, 'rgba(10, 18, 34, 0.18)');
  bg.addColorStop(1, 'rgba(10, 18, 34, 0.42)');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(200, 225, 255, 0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 190, 90, 0.7)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - R * 0.14, cy - R * 0.78);
  ctx.lineTo(cx, cy - R * 0.9);
  ctx.lineTo(cx + R * 0.14, cy - R * 0.78);
  ctx.stroke();
  // thumb: offset scaled with the drawn size so it stays inside the base
  let tx = cx;
  let ty = cy;
  if (touching && Input.x !== undefined) {
    const k = R / joystickRadius;
    tx = cx + (Input.x - cx) * k;
    ty = cy + (Input.y - cy) * k;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  }
  const tr = R * 0.42;
  if (engineFiring) {
    ctx.shadowColor = 'rgba(255, 150, 40, 0.95)';
    ctx.shadowBlur = 16;
  }
  const tg = ctx.createRadialGradient(tx - tr * 0.35, ty - tr * 0.4, tr * 0.1, tx, ty, tr);
  tg.addColorStop(0, '#f6f9ff');
  tg.addColorStop(0.55, '#aebdd2');
  tg.addColorStop(1, '#5f7290');
  ctx.fillStyle = tg;
  ctx.beginPath();
  ctx.arc(tx, ty, tr, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = engineFiring ? 'rgba(255, 170, 60, 0.95)' : 'rgba(20, 30, 50, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // grip ridges
  ctx.strokeStyle = 'rgba(30, 45, 70, 0.22)';
  ctx.lineWidth = 1.5;
  [0.62, 0.36].forEach((f) => {
    ctx.beginPath();
    ctx.arc(tx, ty, tr * f, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.restore();
}

// Add event listeners for mouse and touch events
window.document.addEventListener('mousedown', setPosition);
window.document.addEventListener('mouseup', setPosition);
window.document.addEventListener('touchstart', setPosition);
window.document.addEventListener('touchend', setPosition);
window.document.addEventListener('mousemove', setPosition);
window.document.addEventListener('touchmove', setPosition);

// Ensure the canvas is full screen and set joystick position on load
window.addEventListener('load', () => {
  fillScreen();
  setJoystickRadius(); // Set the joystick radius on load
  setJoystickPosition(); // Set the joystick position on load
});

// Ensure the joystick is positioned correctly on window resize
window.addEventListener('resize', () => {
  fillScreen();
  setJoystickRadius(); // Update the joystick radius on resize
  setJoystickPosition(); // Update the joystick position on resize
});

// Function to fit the canvas to the window
function fillScreen() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  canvas.style.width = window.innerWidth + 'px';
  canvas.style.height = window.innerHeight + 'px';
}

function img(src) {
  const image = new Image();
  image.src = src;
  return image;
}

// store all the images in one Image object
const Images = {
  ship: img('./StarshipSprites/fullstack.png'),
  shipTop: img('./StarshipSprites/starship.png'),
  shipBottom: img('./StarshipSprites/booster.png'),
  starlink: img('./images/Starlink.png'),
  launchpad: img('./images/Launchpad.png'),
  tower: img('./StarshipSprites/Tower.png'),
  chopsticks: img('./StarshipSprites/Chopsticks.png'),
  ground: img('./images/Ground.png'),
  earth: img('./images/Earth1.png'),
  arrow_white: img('./images/Arrow White.png'),
  sun: img('./StarshipSprites/sun.png'),
  clouds: [
    img('./StarshipSprites/cloud1.png'),
    img('./StarshipSprites/cloud2.png'),
    img('./StarshipSprites/cloud3.png'),
    img('./StarshipSprites/3clouds.png'),
  ],
};

// Equipped cosmetics are built from these base sprites (see cosmetics.js).
initCosmetics({
  ship: Images.ship,
  shipTop: Images.shipTop,
  shipBottom: Images.shipBottom,
  starlink: Images.starlink,
});

// A name that is safe to submit: a callsign saved before moderation existed
// (or edited in storage) goes up as its neutral alias instead.
function submittableName(name) {
  return checkCallsign(name).ok ? name : aliasFor(name);
}

// Split text into lines that fit maxWidth with the current ctx.font.
function wrapText(text, maxWidth) {
  const lines = [];
  let line = '';
  text.split(' ').forEach((word) => {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  return lines;
}

// --- HUD text helpers ---
// Scale from the shorter screen side (portrait phones aren't shrunk to 0.5
// any more) and never below 1.0, so body text is >= 14 CSS px on a 360px
// phone. `min` is a hard floor in CSS px.
function hudScale() {
  return Math.max(1, Math.min(1.6, Math.min(window.innerWidth, window.innerHeight) / 700));
}
function hudPx(base, min = 14) {
  return Math.max(min, Math.round(base * hudScale()));
}
// Dark halo behind HUD text so it reads over white sky and the Earth.
function hudShadow() {
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1;
}
// Translucent dark pill behind a block of HUD text.
function drawPill(x, y, w, h, alpha = 0.45) {
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = `rgba(5, 12, 28, ${alpha})`;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.min(12, h / 2));
  else ctx.rect(x, y, w, h);
  ctx.fill();
  ctx.restore();
}
// Pop in (first 250ms), then a gentle pulse.
function alertPulse(ageMs) {
  if (ageMs < 250) return 1.25 - 0.25 * (ageMs / 250);
  return 1 + 0.05 * Math.sin(((ageMs - 250) / 1000) * Math.PI * 2 * 1.6);
}
// Height of the pill drawAlert() would draw for these lines.
// Pixel size from a canvas font string ("bold 26px 'Rajdhani', ...").
function fontPx(f) {
  const m = /(\d+(?:\.\d+)?)px/.exec(f);
  return m ? parseFloat(m[1]) : 16;
}
function alertHeight(lines) {
  return lines.map(([, f]) => Math.round(fontPx(f) * 1.3)).reduce((a, b) => a + b, 0) + 14;
}
// Centered alert: lines = [[text, font, fillStyle], ...] on one pill, scaled
// around its centre by `scale`.
function drawAlert(lines, cx, cy, scale, alpha) {
  const sizes = lines.map(([, f]) => fontPx(f));
  const lineHs = sizes.map((s) => Math.round(s * 1.3));
  const maxW = window.innerWidth - 24;
  const widths = lines.map(([text, f]) => { ctx.font = f; return Math.min(maxW, ctx.measureText(text).width); });
  const w = Math.max(...widths) + 32;
  const h = lineHs.reduce((a, b) => a + b, 0) + 14;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  drawPill(-w / 2, -h / 2, w, h, 0.55 * alpha);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let y = -h / 2 + 7;
  lines.forEach(([text, f, fill], i) => {
    ctx.font = f;
    ctx.fillStyle = fill;
    ctx.fillText(text, 0, y + lineHs[i] / 2, maxW);
    y += lineHs[i];
  });
  ctx.restore();
}

// Starlink satellite, drawn 3x with a short trail and a periodic glint.
// Used as the render method of the deploy GameObjects (`this` = satellite).
function renderStarlink(_ctx, Camera) {
  const { image } = this;
  if (!image || !image.width) return;
  const x = this.x + Camera.x;
  const y = this.y + Camera.y;
  const w = image.width * 3;
  const h = image.height * 3;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const speed = Math.hypot(this.velocity.x, this.velocity.y);
  if (speed > 1) {
    const len = Math.min(70, 20 + speed * 0.6);
    const tx = x - (this.velocity.x / speed) * len;
    const ty = y - (this.velocity.y / speed) * len;
    const g = ctx.createLinearGradient(x, y, tx, ty);
    g.addColorStop(0, 'rgba(190, 230, 255, 0.55)');
    g.addColorStop(1, 'rgba(190, 230, 255, 0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  }
  ctx.translate(x, y);
  ctx.rotate(this.rotation * PI_ON_180);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  ctx.imageSmoothingEnabled = true;
  const phase = ((performance.now() / 1300) + this.id * 0.37) % 1;
  if (phase < 0.18) {
    const a = Math.sin((phase / 0.18) * Math.PI);
    const s = 9 * a;
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.9 * a})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.3 - s, 0);
    ctx.lineTo(w * 0.3 + s, 0);
    ctx.moveTo(w * 0.3, -s);
    ctx.lineTo(w * 0.3, s);
    ctx.stroke();
  }
  ctx.restore();
}

// --- Checkpoint resume toast ---
// Not a modal: the game keeps running underneath. The optional ad button is
// small and expires on its own.
let crashToastTimer = null;
let crashToastOnExpire = null;
function hideCrashToast() {
  if (crashToastTimer) { clearTimeout(crashToastTimer); crashToastTimer = null; }
  const el = document.getElementById('crash-toast');
  if (el) el.style.display = 'none';
  crashToastOnExpire = null;
}
function showCrashToast(text, tip, offerAd, onExpire) {
  const el = document.getElementById('crash-toast');
  if (!el) return;
  hideCrashToast();
  document.getElementById('crash-toast-text').textContent = text;
  const tipEl = document.getElementById('crash-toast-tip');
  tipEl.textContent = tip;
  tipEl.style.display = tip ? 'block' : 'none';
  document.getElementById('crash-ad-btn').style.display = offerAd ? 'inline-block' : 'none';
  el.style.display = 'flex';
  crashToastOnExpire = onExpire;
  let ms = 2500;
  if (tip) ms = 4500;
  if (offerAd) ms = 6000;
  crashToastTimer = setTimeout(() => {
    const cb = crashToastOnExpire;
    hideCrashToast();
    cb?.();
  }, ms);
}

class Game {
  constructor() {
    this.groundLevel = GROUND_LEVEL;
    this.input = Input;
    this.started = false; // whether or not the game has started yet
    this.launched = false; // whether or not the Starship has launched yet
    this.launchTime = null; // the time when the Starship will launch
    this.starlinksReleased = false; // whether or not the Starlink satellites have been released
    this.won = false; // whether or not the game has been won
    this.wonAt = null; // timestamp when the game was won
    this.topScores = []; // cached top scores for mini leaderboard
    this.missionStartTime = null; // timestamp when the rocket launched
    this.missionTime = 0; // elapsed mission time in ms
    this.bestTime = parseFloat(localStorage.getItem('bestTime')) || null;
    this.checkpointInSpace = false; // checkpoint: stage separation done
    this.checkpointBoosterLanded = false; // checkpoint: booster has landed
    this.checkpointTime = 0; // missionTime (ms) when the last checkpoint was reached
    this.penaltyMs = 0; // accumulated crash penalty in ms (1000 per checkpoint resume)
    this.penaltyWaivers = isAdsRemoved() ? 3 : 0; // waivers granted to ad-free players per game
    this.checkpointTextTimer = 0; // how long to show checkpoint text (ms)
    this.checkpointText = ''; // message shown when a checkpoint is reached
    this.checkpointSub = ''; // smaller second line under it
    this.descentAlerts = { 40: false, 30: false, 20: false }; // altitude descent warnings (km)
    this.invertPromptTimer = 0; // how long to show the invert prompt (ms)
    this.confetti = []; // world-record confetti pieces
    this.recorder = new GhostRecorder(); // records this run for others to race
    this.ghost = null; // the ghost being raced (see ghost.js)
    this.ghostRequest = 0; // guards against out-of-order ghost loads
    this.splitText = ''; // "-1.20s vs NAME" shown under checkpoint text
    this.particles = []; // legacy particle list (no longer filled)
    this.fx = new Fx(); // exhaust smoke, explosions, dust (see effects.js)
    this.starField = new StarField();
    this.clouds = new Clouds(Images.clouds);
    this.crashHold = null; // { until, reason, ... } freeze-frame after a crash
    this.engineFiring = false;
    this.throttles = new Map(); // ship -> eased flame throttle 0..1
    this.starlinksDeployed = 0; // shown as "N/10 satellites deployed"
    this.deployToken = 0; // invalidates pending Starlink timers on reset
    this.hudBottom = 0; // bottom of the top HUD last frame (stars fade above it)
    this.catchFlash = null; // green ring burst where a vehicle was just caught
    this.catchCam = null; // { target, until }: camera lingers on a caught booster
    // First-run controls tutorial (null once finished). Survives restarts.
    this.tutorial = readFlag(TUTORIAL_KEY) ? null : {
      step: 1, visible: true, stepMs: 0, thrustMs: 0, turnMs: 0,
    };
    this.adOffer = null; // pending "Watch ad to remove +1s" offer
    // object to store info on the current objective
    this.objective = {
      name: 'space', // the current objectives name
      text: 'Get to orbit!', // the text displayed explaining the current objective to the user
      x: 0, // the x coordinate of the objective (if type is "location")
      y: -20000, // the y coordinate of the objective (if type is "location")
      type: 'location', // the type of objective
      controlShip: null, // which ship the player currently has control of (keyboard input)
    };
    // camera object to allow 'scrolling', the camera will follow the player
    // smoothing enables a smooth camera follow (although the screen-shake kind of nullifies this...)
    this.Camera = {
      x: 0,
      y: 0,
      smoothing: .2,
    };
    // init
    this.scene = new Scene();
    const ground = new GameObject(0, 220, 0, Images.ground);
    this.scene.add(ground);
    const launchpad = new GameObject(0, 300, 0, Images.launchpad);
    this.scene.add(launchpad);
    const tower = new GameObject(0, 40, 0, Images.tower);
    this.scene.add(tower);
    this.chopsticks = new GameObject(1, -130, 0, Images.chopsticks);
    this.scene.add(this.chopsticks);
    this.shipFull = new Ship(0, 0, 0, Images.ship, this);
    this.shipTop = new Ship(0, 0, 0, Images.shipTop, this);
    this.shipBottom = new Ship(0, 0, 0, Images.shipBottom, this);
    this.shipFull.rotation = 270; // start upright
    // create a ship variable (let not const so it's value can be changed, note objects are assigned by reference which is why this works)
    this.ship = this.shipFull;
    this.objective.controlShip = this.ship;
    this.scene.add(this.ship);
    this.ship.addEventListener('update', this.ship.updateControl);
    this.applyCosmetics();
    this.loadLeaderboard();
  }

  // Swap in the equipped skins. Purely visual; safe to call mid-flight.
  applyCosmetics() {
    this.shipFull.image = sprite('ship') || Images.ship;
    this.shipTop.image = sprite('shipTop') || Images.shipTop;
    this.shipBottom.image = sprite('shipBottom') || Images.shipBottom;
  }

  // Crash effects at the ship: flash, shockwave, fireball, debris cut from
  // its sprite, smoke column (in air) and a camera shake spike.
  explosion(ship) {
    vibrate([300]);
    stopAllExcept('explosion');
    playSound('explosion');
    this.throttles.set(ship, 0);
    this.fx.explode(ship.x, ship.y, ship.image, ship.rotation, {
      groundY: GROUND_LEVEL + 160,
      air: airDensity(ship.y),
    });
  }

  // a function to reset all variables easily (many variables are defined below but still accessible because of hoisting)
  reset() {
    this.shipFull.gravity = true;
    this.shipFull.x = 0;
    this.shipFull.velocity.x = this.shipFull.velocity.y = this.shipFull.velocity.rotation = 0; // set all velocities and x coordinate of the ship to 0
    this.shipFull.y = 0; // set the ship's y to -200 (to align with landing pad etc)
    this.shipFull.rotation = 270; // set the ship's rotation to 270 (in the unit circle 270 or 3/2 pi is upright)
    this.shipFull.removeEventListener('update');
    this.shipTop.gravity = true;
    this.shipTop.x = this.shipTop.y = this.shipTop.rotation = this.shipTop.velocity.x = this.shipTop.velocity.y = this.shipTop.velocity.rotation = 0; // set all velocities and x and y coordinates of the ship top to 0
    this.shipTop.removeEventListener('update');
    this.shipBottom.gravity = true;
    this.shipBottom.x = this.shipBottom.y = this.shipBottom.rotation = this.shipBottom.velocity.x = this.shipBottom.velocity.y = this.shipBottom.velocity.rotation = 0; // set all velocities and x and y coordinates of the ship bottom to 0
    this.shipBottom.removeEventListener('update');
    // remove the ships from the scene (doesn't have any impact if they aren't in the scene)
    this.scene.remove(this.shipFull);
    this.scene.remove(this.shipTop);
    this.scene.remove(this.shipBottom);
    // reset the global variables
    this.started = false;
    this.launched = false;
    this.launchTime = null;
    this.starlinksReleased = false;
    this.won = false;
    this.wonAt = null;
    this.missionStartTime = null;
    this.missionTime = 0;
    this.checkpointInSpace = false;
    this.checkpointBoosterLanded = false;
    this.checkpointTime = 0;
    this.penaltyMs = 0;
    this.penaltyWaivers = isAdsRemoved() ? 3 : 0;
    this.checkpointTextTimer = 0;
    this.checkpointText = '';
    this.checkpointSub = '';
    this.descentAlerts = { 40: false, 30: false, 20: false };
    this.invertPromptTimer = 0;
    this.confetti = [];
    this.recorder.reset();
    this.splitText = '';
    this.adOffer = null;
    this.crashHold = null;
    this.catchFlash = null;
    this.catchCam = null;
    this.fx.clear();
    this.starlinksDeployed = 0;
    this.deployToken += 1;
    this.throttles.clear();
    hideCrashToast();
    // reset the default objective
    this.objective.name = 'space';
    this.objective.text = 'Get to orbit!';
    this.objective.x = 0;
    this.objective.y = -20000;
    this.objective.type = 'location';
    // reset the ship being used
    this.ship = this.shipFull; // set the ship we are using is the full ship, not one of the parts
    this.objective.controlShip = this.ship;
    this.ship.addEventListener('update', this.ship.updateControl);
    this.scene.add(this.ship);
    this.loadLeaderboard();
  }

  resetToCheckpoint(noPenalty = false) {
    // Restore booster to its landed position
    this.shipBottom.gravity = false;
    this.shipBottom.x = 0;
    this.shipBottom.y = 100;
    this.shipBottom.rotation = 270;
    this.shipBottom.velocity.x = this.shipBottom.velocity.y = this.shipBottom.velocity.rotation = 0;
    this.shipBottom.removeEventListener('update');
    this.scene.remove(this.shipBottom);
    this.scene.add(this.shipBottom);
    // Respawn Starship high enough for the player to regain control
    this.shipTop.gravity = true;
    this.shipTop.x = 0;
    this.shipTop.y = -22000;
    this.shipTop.rotation = 270;
    this.shipTop.velocity.x = this.shipTop.velocity.y = this.shipTop.velocity.rotation = 0;
    this.shipTop.removeEventListener('update');
    this.ship = this.shipTop;
    this.objective.controlShip = this.ship;
    this.ship.addEventListener('update', this.ship.updateControl);
    this.scene.add(this.ship);
    // Restore objective
    this.objective.name = 'landing pad';
    this.objective.text = 'Land the Starship';
    this.objective.type = 'location';
    this.objective.x = 0;
    this.objective.y = -131;
    this.won = false;
    this.descentAlerts = { 40: false, 30: false, 20: false };
    this.invertPromptTimer = 0;
    if (!noPenalty) this.penaltyMs += 1000;
    // Reset displayed clock to checkpoint time
    this.missionStartTime = performance.now() - this.checkpointTime;
  }

  resetToSpaceCheckpoint(noPenalty = false) {
    // Remove any ships from the scene
    this.scene.remove(this.shipFull);
    this.scene.remove(this.shipTop);
    this.scene.remove(this.shipBottom);
    // Reset booster so it is in the scene and ready for landing after Starlinks deploy
    this.shipBottom.gravity = true;
    this.shipBottom.x = 4700;
    this.shipBottom.y = -26200;
    this.shipBottom.rotation = 270;
    this.shipBottom.velocity.x = 80;
    this.shipBottom.velocity.y = 80;
    this.shipBottom.velocity.rotation = 0;
    this.shipBottom.removeEventListener('update');
    this.scene.add(this.shipBottom);
    // Respawn Starship in space for Starlink deployment
    this.shipTop.gravity = true;
    this.shipTop.x = 5000;
    this.shipTop.y = -26000;
    this.shipTop.rotation = 270;
    this.shipTop.velocity.x = this.shipTop.velocity.y = this.shipTop.velocity.rotation = 0;
    this.shipTop.removeEventListener('update');
    this.ship = this.shipTop;
    this.objective.controlShip = this.ship;
    this.ship.addEventListener('update', this.ship.updateControl);
    this.scene.add(this.ship);
    // Reset Starlink deployment so it runs again from this checkpoint
    this.starlinksReleased = false;
    this.starlinksDeployed = 0;
    this.deployToken += 1;
    this.objective.name = 'Starlink satellites';
    this.objective.text = 'Deploying Starlink satellites...';
    this.objective.type = 'interact';
    // Booster checkpoint not yet reached
    this.checkpointBoosterLanded = false;
    this.won = false;
    this.descentAlerts = { 40: false, 30: false, 20: false };
    this.invertPromptTimer = 0;
    if (!noPenalty) this.penaltyMs += 1000;
    // Reset displayed clock to checkpoint time
    this.missionStartTime = performance.now() - this.checkpointTime;
  }

  // Called by ship.js when the ship crashes or self-destructs (ship already
  // removed from the scene). The explosion plays out in a short freeze-frame
  // with a one-line reason; then finishCrash() resumes from the checkpoint
  // (+1s) or restarts. Progress is never held behind an ad.
  onCrash(ship, { selfDestruct = false } = {}) {
    if (this.crashHold) return;
    this.objective.controlShip = null; // prevent engineFiring from re-triggering thrust sound this frame
    setThrust(false);
    if (!selfDestruct) deathCount += 1;
    track('run_crash', {
      death_count: deathCount,
      objective: String(this.objective.name).slice(0, 40),
      mission_ms: Math.round(this.missionTime),
      self_destruct: Number(selfDestruct),
    });
    const reason = crashReason({
      selfDestruct,
      phase: this.objective.name,
      target: { x: this.objective.x, y: this.objective.y },
      ship: { x: ship.x, y: ship.y, rotation: ship.rotation },
    });
    this.crashHold = {
      at: performance.now(),
      until: performance.now() + CRASH_HOLD_MS,
      reason,
      selfDestruct,
      inLanding: this.objective.name === 'landing pad',
      hasCheckpoint: this.checkpointBoosterLanded || this.checkpointInSpace,
    };
  }

  finishCrash() {
    const { selfDestruct, inLanding } = this.crashHold;
    this.crashHold = null;
    const { resumed, penalty } = this.doReset();
    if (!resumed) return;

    let tip = '';
    if (!selfDestruct && inLanding && !readFlag(RING_TIP_KEY)) {
      setFlag(RING_TIP_KEY);
      tip = 'Tip: aim for the glowing ring';
    }
    // Optional: waive this crash's +1s by watching a rewarded video. Only when
    // a penalty was actually added and a video is already loaded (capped in admob.js).
    const offerAd = penalty && !selfDestruct && shouldOfferRewarded(deathCount);
    this.adOffer = offerAd ? { at: performance.now() } : null;
    if (offerAd) track('ad_rewarded_offered', { death_count: deathCount });
    showCrashToast(
      penalty ? 'Resumed at checkpoint · +1s' : 'Resumed at checkpoint · penalty waived',
      tip,
      offerAd,
      () => {
        if (this.adOffer) track('ad_rewarded_declined');
        this.adOffer = null;
      },
    );
  }

  // Resolves the correct reset based on checkpoint state.
  // Automatically consumes a penalty waiver if the player has one.
  // Returns { resumed: whether a checkpoint was used, penalty: whether +1s was added }.
  doReset(noPenalty = false) {
    if (!this.checkpointBoosterLanded && !this.checkpointInSpace) {
      this.restartRun('crash');
      return { resumed: false, penalty: false };
    }
    let waived = noPenalty;
    if (!waived && this.penaltyWaivers > 0) {
      this.penaltyWaivers -= 1;
      waived = true;
    }
    if (this.checkpointBoosterLanded) {
      this.resetToCheckpoint(waived);
    } else {
      this.resetToSpaceCheckpoint(waived);
    }
    return { resumed: true, penalty: !waived };
  }

  // Full restart that skips "press to start" and launches after a short countdown.
  restartRun(source) {
    this.reset();
    this.started = true;
    this.launchTime = performance.now() + QUICK_COUNTDOWN_MS;
    track('run_restart', { source });
  }

  // "Watch ad to remove +1s": the game is frozen while the video plays and the
  // run continues straight afterwards (no menu in between).
  async watchAdToRemovePenalty() {
    if (!this.adOffer) return;
    this.adOffer = null;
    hideCrashToast();
    track('ad_rewarded_accepted');
    touchMouseReleased();
    setThrust(false);
    adPlaying = true;
    const pausedAt = performance.now();
    const adOverlay = document.getElementById('overlay-ad-loading');
    if (adOverlay) adOverlay.style.display = 'flex';
    let earned = false;
    try { earned = (await showRewardedAd()) === true; } catch { earned = false; }
    if (adOverlay) adOverlay.style.display = 'none';
    // Don't count the time spent watching the ad toward the mission clock.
    if (this.launched && this.missionStartTime !== null) this.missionStartTime += performance.now() - pausedAt;
    adPlaying = false;
    previousFrame = 0;
    if (earned && this.penaltyMs >= 1000) {
      this.penaltyMs -= 1000;
      showToast('+1s penalty removed');
    }
  }

  // Advance the first-run tutorial: 1) thrust, 2) steer, 3) land (shown when
  // the landing phase starts). Marked done after step 3 or on a win.
  updateTutorial(deltaTime, engineFiring) {
    const t = this.tutorial;
    if (!t) return;
    const ms = deltaTime * 1000;
    t.stepMs += ms;
    const next = (step, visible) => { t.step = step; t.visible = visible; t.stepMs = 0; };
    if (this.won) { this.finishTutorial(); return; }
    if (t.step === 1) {
      if (this.launched && engineFiring) t.thrustMs += ms;
      if (t.thrustMs >= 1500) next(2, true);
    } else if (t.step === 2) {
      const ja = this.input.joystickAngle;
      const keyTurn = this.input.KeyA || this.input.KeyD || this.input.ArrowLeft || this.input.ArrowRight;
      const stickTurn = ja !== null && ja !== undefined && Math.abs(((ja + 90 + 540) % 360) - 180) > 25;
      if (this.objective.controlShip && (keyTurn || stickTurn)) t.turnMs += ms;
      const ascending = this.objective.name === 'space' || this.objective.name === 'correct position';
      if ((t.turnMs >= 1500 && t.stepMs >= 4000) || t.stepMs >= 15000 || !ascending) next(3, false);
    } else if (t.step === 3) {
      if (!t.visible && this.objective.name === 'landing pad' && this.objective.controlShip) next(3, true);
      if (t.visible && t.stepMs >= 8000) this.finishTutorial();
    }
  }

  finishTutorial() {
    if (!this.tutorial) return;
    this.tutorial = null;
    setFlag(TUTORIAL_KEY);
    track('tutorial_complete');
  }

  loadLeaderboard() {
    getTopScores(10).then((scores) => {
      this.topScores = scores;
      this.loadGhost();
    });
  }

  // Pick the ghost to race: the player one place ahead (see ghostCandidates),
  // falling back to the player's own best run stored on this device.
  async loadGhost() {
    const request = ++this.ghostRequest;
    if (!ghostsEnabled()) { this.ghost = null; return; }
    const playerName = localStorage.getItem('starshipPlayerName') || '';
    let ghost = null;
    for (const entry of ghostCandidates(this.topScores, playerName)) { // eslint-disable-line no-restricted-syntax
      // Already racing this one: keep it.
      if (this.ghost?.scoreId === entry.id) { ghost = this.ghost; break; }
      // eslint-disable-next-line no-await-in-loop
      ghost = loadGhost(await fetchGhost(entry.id), 'leaderboard');
      if (request !== this.ghostRequest) return; // a newer load started
      if (ghost) { ghost.scoreId = entry.id; break; }
    }
    if (!ghost) ghost = loadGhost(localGhost(), 'self');
    if (ghost && ghost !== this.ghost) track('ghost_loaded', { source: ghost.source });
    // Don't swap ghosts mid-flight; the new one applies from the next launch.
    if (!this.launched || !this.ghost) this.ghost = ghost;
    else this.pendingGhost = ghost;
  }

  // Record a checkpoint split and compare it with the ghost's.
  recordSplit(stage) {
    this.recorder.split(stage, this.missionTime);
    const theirs = this.ghost?.splits?.[stage];
    if (!ghostsEnabled() || !Number.isFinite(theirs)) { this.splitText = ''; return; }
    const diff = (this.missionTime - theirs) / 1000;
    const who = this.ghost.source === 'self' ? 'your best' : displayCallsign(this.ghost.name);
    this.splitText = `${diff <= 0 ? '-' : '+'}${Math.abs(diff).toFixed(2)}s vs ${who}`;
    this.splitAhead = diff <= 0;
  }

  // Draw the ghost (translucent, default livery) plus a name tag, or an edge
  // marker when it is off-screen.
  renderGhost() {
    if (!this.ghost || !this.launched || !ghostsEnabled()) return;
    const pose = ghostPose(this.ghost, this.missionTime);
    if (!pose) return;
    const parts = [];
    /* eslint-disable no-bitwise */
    if (pose.flags & FLAG_FULL) parts.push([pose.full, Images.ship]);
    if (pose.flags & FLAG_TOP) parts.push([pose.top, Images.shipTop]);
    if (pose.flags & FLAG_BOTTOM) parts.push([pose.bottom, Images.shipBottom]);
    /* eslint-enable no-bitwise */
    if (!parts.length) return;
    ctx.save();
    ctx.globalAlpha = 0.35;
    parts.forEach(([p, image]) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(p.x + this.Camera.x, p.y + this.Camera.y);
      ctx.rotate(p.rotation * PI_ON_180);
      ctx.drawImage(image, -image.width / 2, -image.height / 2);
    });
    ctx.restore();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Tag the ghost part nearest the vehicle the player is flying.
    const dist = (p) => (p.x - this.ship.x) ** 2 + (p.y - this.ship.y) ** 2;
    const anchor = parts.map(([p]) => p).sort((a, b) => dist(a) - dist(b))[0];
    const label = this.ghost.source === 'self' ? 'Your best' : displayCallsign(this.ghost.name);
    const sx = anchor.x + this.Camera.x;
    const sy = anchor.y + this.Camera.y;
    const m = 28;
    ctx.font = font(15, 'bold');
    ctx.textAlign = 'center';
    if (sx >= 0 && sx <= window.innerWidth && sy >= 0 && sy <= window.innerHeight) {
      ctx.fillStyle = 'rgba(160,235,255,0.75)';
      ctx.fillText(label, sx, sy - 70);
    } else {
      const cx = Math.min(Math.max(sx, m), window.innerWidth - m);
      const cy = Math.min(Math.max(sy, m + 40), window.innerHeight - m);
      ctx.fillStyle = 'rgba(160,235,255,0.6)';
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText(label, cx, cy + (cy > window.innerHeight / 2 ? -10 : 18));
    }
  }

  Update(deltaTime) {
    const game = this;
    this.fx.update(deltaTime);
    // Crash freeze-frame: the world holds still (clock included) while the
    // explosion plays, then the normal resume/restart flow runs.
    if (this.crashHold) {
      if (performance.now() >= this.crashHold.until) this.finishCrash();
      this.updateCamera();
      return;
    }
    if (this.checkpointTextTimer > 0) {
      this.checkpointTextTimer -= deltaTime * 1000;
    }
    if (this.started) {
      if (this.launched || this.launchTime - performance.now() <= 0) {
        if (!this.launched) {
          this.launched = true;
          this.missionStartTime = performance.now();
          if (this.pendingGhost) { this.ghost = this.pendingGhost; this.pendingGhost = null; }
          track('run_start');
          // move and rotate the ship slightly
          //this.ship.x = -20;
          this.ship.rotation = -91;
          vibrate([100, 50, 100, 50, 200]);
        }
        this.scene.update(deltaTime);
      }
      if (this.objective.name === 'space') {
        if (this.ship.y < this.objective.y) {
          // update the objective
          this.objective.name = 'correct position';
          this.objective.text = 'Move into the correct position';
          this.objective.x = 5000;
          this.objective.y = -25000;
        }
      } /* if the objective is correct position */ else if (this.objective.name === 'correct position') {
        // if the Starship is less than 5km away from the location
        if (Math.sqrt((this.ship.x - this.objective.x) ** 2 + (this.ship.y - this.objective.y) ** 2) < 1000) {
          // update the objective and schedule auto-separation
          this.objective.name = 'Stage separation';
          this.objective.text = 'Stage separation in progress...';
          this.objective.type = 'interact';
          this.objective.controlShip = null;
          const game = this;
          setTimeout(() => {
            game.shipBottom.x = game.shipTop.x = game.ship.x;
            game.shipBottom.y = game.shipTop.y = game.ship.y;
            game.shipBottom.rotation = game.shipTop.rotation = game.ship.rotation;
            game.shipBottom.velocity.x = game.shipTop.velocity.x = game.shipBottom.velocity.y = game.shipTop.velocity.y = 0;
            game.shipBottom.velocity.rotation = game.shipTop.velocity.rotation = game.ship.velocity.rotation;
            game.shipTop.x += Math.cos(game.ship.rotation * PI_ON_180) * 100;
            game.shipTop.y += Math.sin(game.ship.rotation * PI_ON_180) * 100;
            game.shipTop.thrust(0.15);
            game.shipBottom.x += Math.cos(game.ship.rotation * PI_ON_180) * -100;
            game.shipBottom.y += Math.sin(game.ship.rotation * PI_ON_180) * -100;
            game.shipBottom.thrust(-0.15);
            game.ship.removeEventListener('update');
            game.scene.remove(game.ship);
            game.ship = game.shipTop;
            game.objective.controlShip = game.ship;
            game.ship.addEventListener('update', game.ship.updateControl);
            game.scene.add(game.ship);
            game.scene.add(game.shipBottom);
            game.objective.name = 'Starlink satellites';
            game.objective.text = 'Deploying Starlink satellites...';
            game.objective.type = 'interact';
            vibrate([50, 30, 50, 30, 150]);
          }, 2000);
        }
      } else if (this.objective.name === 'Starlink satellites') {
        this.ship.velocity.x = this.ship.velocity.y = 100;
        this.ship.velocity.rotation = 0;
        if (!this.starlinksReleased) {
          const token = this.deployToken;
          for (let i = 1; i <= 10; i += 1) {
            const starlink = new GameObject(0, 0, 0, sprite('starlink') || Images.starlink);
            starlink.id = i;
            starlink.render = renderStarlink;
            starlink.addEventListener('update', function update(deltaTime2) {
              this.velocity.x += Math.cos(this.rotation * PI_ON_180) * 15 * deltaTime2;
              this.velocity.y += Math.sin(this.rotation * PI_ON_180) * 15 * deltaTime2;
              if (Math.abs(game.ship.x - this.x) > window.innerWidth || Math.abs(game.ship.y - this.y) > window.innerHeight) {
                game.scene.remove(this);
                if (this.id === 10) {
                  game.objective.name = 'landing pad';
                  game.objective.text = 'Land the booster';
                  game.objective.type = 'location';
                  game.objective.x = 0;
                  game.objective.y = 100;
                  game.ship.removeEventListener('update');
                  game.ship = game.shipBottom;
                  game.objective.controlShip = game.ship;
                  game.ship.addEventListener('update', game.ship.updateControl);
                  // Checkpoint: Starlinks deployed, camera now on booster
                  game.checkpointInSpace = true;
                  track('checkpoint', { stage: 'starlink_deployed', mission_ms: Math.round(game.missionTime) });
                  game.checkpointTime = game.missionTime;
                  game.recordSplit('starlink_deployed');
                  game.checkpointText = 'Checkpoint saved!';
                  game.checkpointSub = '';
                  game.checkpointTextTimer = 3000;
                  vibrate([50, 30, 50, 30, 150]);
                }
              }
            });
            setTimeout(() => {
              if (token !== game.deployToken) return; // run was reset meanwhile
              game.starlinksDeployed = Math.max(game.starlinksDeployed, starlink.id);
              starlink.x = game.ship.x + Math.cos((game.ship.rotation) * PI_ON_180) * -5;
              starlink.y = game.ship.y + Math.sin((game.ship.rotation) * PI_ON_180) * -5;
              starlink.rotation = game.ship.rotation - 90;
              game.scene.add(starlink);
            }, starlink.id * 500);
          }
          this.starlinksReleased = true;
          vibrate([30, 20, 30, 20, 30, 20, 30, 20, 30, 20, 30]);
          playSound('starlink');
        }
      } else if (this.objective.name === 'landing pad') {
        if (this.objective.text === 'Land the booster') {
          if (Math.abs(this.ship.x - this.objective.x) < 200 && Math.abs(this.ship.y - this.objective.y) < 200 && (this.ship.rotation > 220 && this.ship.rotation < 320)) {
            this.ship.removeEventListener('update');
            this.ship.addEventListener('update', this.ship.landBottom);
            this.ship = this.shipTop;
            this.objective.controlShip = this.ship;
            this.ship.addEventListener('update', this.ship.updateControl);
            this.objective.text = 'Land the Starship';
            this.objective.x = 0;
            this.objective.y = -131;
            this.checkpointBoosterLanded = true;
            track('checkpoint', { stage: 'booster_landed', mission_ms: Math.round(this.missionTime) });
            this.checkpointTime = this.missionTime;
            this.recordSplit('booster_landed');
            this.checkpointText = 'BOOSTER CAUGHT';
            this.checkpointSub = 'Checkpoint saved';
            this.checkpointTextTimer = 3000;
            this.catchFlash = { x: this.objective.x, y: this.objective.y, at: performance.now() };
            // Linger on the catch for a moment before following the Starship
            // (it is in vacuum then, so it only drifts).
            this.catchCam = { target: this.shipBottom, until: performance.now() + 1100 };
            this.fx.dustPuff(this.shipBottom.x, this.shipBottom.y);
            this.fx.dustPuff(this.shipBottom.x, GROUND_LEVEL + 160, 10);
            this.fx.addShake(7);
            this.descentAlerts = { 40: false, 30: false, 20: false };
            this.invertPromptTimer = 0;
            vibrate([200, 100, 400]);
          }
        } else if (this.objective.text === 'Land the Starship') {
          if (Math.abs(this.ship.x - this.objective.x) < 200 && Math.abs(this.ship.y - this.objective.y) < 200 && (this.ship.rotation > 220 && this.ship.rotation < 320)) {
            this.ship.removeEventListener('update');
            this.ship.addEventListener('update', this.ship.landTop);
            this.objective.text = '';
            this.objective.controlShip = null;
            this.objective.type = 'animation';
            this.catchFlash = { x: this.objective.x, y: this.objective.y, at: performance.now() };
            this.fx.dustPuff(this.ship.x, this.ship.y);
            this.fx.addShake(7);
          }
        }
      }
      // Determine if engine is firing: keyboard OR joystick aligned within 20°
      let engineFiring = false;
      if (this.objective.controlShip) {
        if (this.input.KeyW || this.input.ArrowUp || this.input.Space) {
          engineFiring = true;
        } else if (this.input.joystickAngle !== null && this.input.joystickAngle !== undefined) {
          const jDiff = ((this.input.joystickAngle - this.ship.rotation + 540) % 360) - 180;
          if (Math.abs(jDiff) <= 20) engineFiring = true;
        }
      }
      setThrust(engineFiring);
      this.updateTutorial(deltaTime, engineFiring);
      this.engineFiring = engineFiring;
      this.updateExhaust(deltaTime, engineFiring);
      // update mission timer
      if (this.launched && !this.won) {
        this.missionTime = performance.now() - this.missionStartTime;
        this.recorder.sample(this);
      }
      // descent altitude warnings (during landing phases only)
      if (this.objective.name === 'landing pad' && this.objective.controlShip && this.ship.velocity.y > 30) {
        const altKm = Math.abs(this.ship.y) / 200;
        if (altKm <= 40 && !this.descentAlerts[40]) {
          this.descentAlerts[40] = true;
          vibrate([200, 100, 200]);
        }
        if (altKm <= 30 && !this.descentAlerts[30]) {
          this.descentAlerts[30] = true;
          vibrate([300, 100, 300]);
        }
        if (altKm <= 20 && !this.descentAlerts[20]) {
          this.descentAlerts[20] = true;
          vibrate([400, 100, 400, 100, 400]);
          this.invertPromptTimer = 6000;
        }
      }
      // tick invert prompt timer
      if (this.invertPromptTimer > 0) {
        this.invertPromptTimer -= deltaTime * 1000;
      }
      // handle win
      if (this.won) {
        if (this.wonAt === null) {
          this.wonAt = performance.now();
          vibrate([100, 50, 100, 50, 600]);
          stopAllSounds();
          playSound('victory');
          const finalTime = this.missionTime + this.penaltyMs;
          const racedGhost = this.ghost && ghostsEnabled() ? this.ghost : null;
          track('run_win', {
            final_ms: Math.round(finalTime),
            penalty_ms: Math.round(this.penaltyMs),
            death_count: deathCount,
            ghost: racedGhost ? racedGhost.source : 'none',
            ghost_beaten: racedGhost ? Number(finalTime < racedGhost.time) : 0,
          });
          const playerName = submittableName(localStorage.getItem('starshipPlayerName') || 'Anonymous');
          const isPersonalBest = this.bestTime === null || finalTime < this.bestTime;
          const recording = isPersonalBest ? this.recorder.finish(this) : null;
          if (isPersonalBest) {
            this.bestTime = finalTime;
            localStorage.setItem('bestTime', this.bestTime);
            if (recording) saveLocalGhost({ name: playerName, time: Math.round(finalTime), ...recording });
          }
          submitScore(playerName, finalTime).then((scoreId) => {
            // Upload the path so others can race it (personal bests only).
            if (recording && typeof scoreId === 'string') submitGhost(scoreId, playerName, finalTime, recording);
            getTopScores(10).then((scores) => {
              this.topScores = scores;
              const isWR = scores.length > 0
                && scores[0].name.toLowerCase() === playerName.toLowerCase()
                && Math.round(scores[0].time) === Math.round(finalTime);
              if (isWR) {
                this.confetti = spawnConfetti();
                vibrate([100, 50, 100, 50, 100, 50, 100, 50, 800]);
                playSound('worldrecord');
              }
              showScoreboard(scores, finalTime, isWR);
            });
          });
        }
      }
    } else if (this.input.KeyW || this.input.ArrowUp || this.input.Space) {
      this.started = true;
      this.launchTime = performance.now() + LAUNCH_COUNTDOWN_MS;
      this.launched = false;
    }
    for (let i = 0; i < this.particles.length; i += 1) {
      this.particles[i].update(deltaTime);
    }
    if (this.confetti.length > 0) updateConfetti(this.confetti, deltaTime);
    this.updateCamera();
  }

  updateCamera() {
    // smooth camera follow
    if (this.catchCam && (performance.now() > this.catchCam.until || this.crashHold)) this.catchCam = null;
    const focus = this.catchCam ? this.catchCam.target : this.ship;
    this.Camera.x += ((window.innerWidth / 2 - focus.x) - this.Camera.x) * this.Camera.smoothing;
    this.Camera.y += ((window.innerHeight / 2 - focus.y) - this.Camera.y) * this.Camera.smoothing;
    // camera shake (based on the ships velocity)
    if (this.started && !this.crashHold) {
      const averageVelocity = Math.floor(Math.abs(this.ship.velocity.x + this.ship.velocity.y) / 2);
      const SHAKE_CONSTANT = 0.037;
      this.Camera.x += Math.random() * averageVelocity * SHAKE_CONSTANT - (averageVelocity * SHAKE_CONSTANT) / 2;
      this.Camera.y += Math.random() * averageVelocity * SHAKE_CONSTANT - (averageVelocity * SHAKE_CONSTANT) / 2;
      if (!this.launched && this.objective.name === 'space' && (this.input.KeyW || this.input.ArrowUp || this.input.Space)) {
        this.Camera.x += Math.random() * 100 * SHAKE_CONSTANT - (100 * SHAKE_CONSTANT) / 2;
        this.Camera.y += Math.random() * 100 * SHAKE_CONSTANT - (100 * SHAKE_CONSTANT) / 2;
      }
    }
    // effect shake (crash, catch)
    const shake = this.fx.shakeOffset();
    this.Camera.x += shake.x;
    this.Camera.y += shake.y;
  }

  // Ease each vehicle's flame toward its throttle; emit exhaust smoke in the
  // lower atmosphere and a ground billow near the pad (both capped in Fx).
  updateExhaust(deltaTime, engineFiring) {
    let target = 1;
    const ja = this.input.joystickAngle;
    if (!(this.input.KeyW || this.input.ArrowUp || this.input.Space) && ja !== null && ja !== undefined
      && Number.isFinite(Input.x)) {
      // stick: more displacement, longer flame
      const d = Math.hypot(Input.x - joystickCenter.x, Input.y - joystickCenter.y) / joystickRadius;
      target = 0.55 + 0.45 * Math.min(1, d);
    } else if (this.input.ArrowUp && Number.isFinite(this.input.thrustAmplification) && Input.MouseDown) {
      target = Math.min(1, 0.6 + this.input.thrustAmplification * 0.5);
    }
    [this.shipFull, this.shipTop, this.shipBottom].forEach((sh) => {
      const want = engineFiring && sh === this.objective.controlShip ? target : 0;
      const cur = this.throttles.get(sh) || 0;
      const throttle = cur + (want - cur) * Math.min(1, deltaTime * (want > cur ? 10 : 14));
      this.throttles.set(sh, throttle);
      if (throttle < 0.3 || !this.launched) return;
      const air = airDensity(sh.y);
      const back = (sh.rotation + 180) * PI_ON_180;
      const len = sh.image.height * (2.9 - 1.5 * (1 - air)) * throttle;
      const nx = sh.x + Math.cos(back) * (sh.image.width * 0.48 + len);
      const ny = sh.y + Math.sin(back) * (sh.image.width * 0.48 + len);
      if (air > 0.25 && Math.random() < deltaTime * 40 * air * throttle) {
        this.fx.exhaustSmoke(nx, ny, back, air);
      }
      const groundY = GROUND_LEVEL + 160;
      if (ny > groundY - 400 && Math.random() < deltaTime * 30 * throttle) {
        this.fx.groundBillow(nx, groundY, Math.min(1, (ny - (groundY - 400)) / 300));
      }
    });
  }

  formatTime(ms) {
    const totalSecs = ms / 1000;
    const m = Math.floor(totalSecs / 60);
    const s = (totalSecs % 60).toFixed(2).padStart(5, '0');
    return `${m}:${s}`;
  }

  // Landing target: a pulsing ring plus four corner brackets. Blue while
  // outside the capture window, amber when the position is good but the
  // tilt isn't (with the tilt shown), green when a catch would happen now.
  renderLandingRing() {
    const cf = this.catchFlash;
    if (cf) {
      const k = (performance.now() - cf.at) / 800;
      if (k >= 1) this.catchFlash = null;
      else {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.shadowBlur = 20;
        ctx.shadowColor = 'rgba(80,255,140,1)';
        ctx.strokeStyle = `rgba(80,255,140,${1 - k})`;
        ctx.lineWidth = 6 * (1 - k) + 1;
        ctx.beginPath();
        ctx.arc(cf.x + this.Camera.x, cf.y + this.Camera.y, 90 * (1 + 0.7 * k), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (this.objective.name !== 'landing pad' || !this.objective.controlShip || this.crashHold) return;
    const x = this.objective.x + this.Camera.x;
    const y = this.objective.y + this.Camera.y;
    const r = 90;
    if (x < -r * 2 || x > window.innerWidth + r * 2 || y < -r * 2 || y > window.innerHeight + r * 2) return;
    const posOk = Math.abs(this.ship.x - this.objective.x) < CAPTURE_HALF_PX
      && Math.abs(this.ship.y - this.objective.y) < CAPTURE_HALF_PX;
    const tilt = Math.round(tiltOff(this.ship.rotation));
    const inside = posOk && this.ship.rotation > 220 && this.ship.rotation < 320;
    let rgb = '120,210,255';
    if (inside) rgb = '80,255,140';
    else if (posOk) rgb = '255,200,80';
    const now = performance.now();
    const pulse = 0.6 + 0.4 * Math.sin(now / (inside ? 120 : 250));
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.shadowBlur = 18;
    ctx.shadowColor = `rgba(${rgb},1)`;
    ctx.strokeStyle = `rgba(${rgb},${0.5 + 0.45 * pulse})`;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(x, y, r * (0.95 + 0.05 * pulse), 0, Math.PI * 2);
    ctx.stroke();
    // corner brackets: close in and turn slowly while locked
    const b = r * (inside ? 1.18 : 1.4 + 0.06 * Math.sin(now / 300));
    const arm = r * 0.32;
    ctx.translate(x, y);
    ctx.rotate(inside ? (now / 2000) % (Math.PI * 2) : 0);
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo(-b, -b + arm);
      ctx.lineTo(-b, -b);
      ctx.lineTo(-b + arm, -b);
      ctx.stroke();
      ctx.rotate(Math.PI / 2);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.shadowBlur = 0;
    if (posOk) {
      hudShadow();
      ctx.font = font(hudPx(16), 'bold');
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgb(${rgb})`;
      ctx.fillText(inside ? 'IN WINDOW' : `Tilt ${tilt}° – straighten up`, x, y + r * 1.4 + hudPx(16) + 8);
    }
    ctx.restore();
  }

  flipArrowRadius() {
    return Math.max(this.ship.image.width, this.ship.image.height) / 2 + 24;
  }

  // Curved arrow around (cx, cy) from the nose direction to straight up,
  // showing which way to turn. Returns the arc's top y (for layout).
  renderFlipArrow(cx, cy, r, alpha) {
    const toUpright = ((270 - this.ship.rotation + 540) % 360) - 180;
    const start = this.ship.rotation * PI_ON_180;
    const end = -Math.PI / 2;
    const clockwise = toUpright > 0;
    const dir = clockwise ? 1 : -1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = `rgba(255, 200, 80, ${alpha})`;
    ctx.fillStyle = `rgba(255, 200, 80, ${alpha})`;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, end, !clockwise);
    ctx.stroke();
    // arrow head at the end of the arc, pointing along it
    const hx = cx + Math.cos(end) * r;
    const hy = cy + Math.sin(end) * r;
    const tangent = end + dir * (Math.PI / 2);
    const s = 16;
    ctx.beginPath();
    ctx.moveTo(hx + Math.cos(tangent) * s, hy + Math.sin(tangent) * s);
    ctx.lineTo(hx + Math.cos(tangent + 2.4) * s, hy + Math.sin(tangent + 2.4) * s);
    ctx.lineTo(hx + Math.cos(tangent - 2.4) * s, hy + Math.sin(tangent - 2.4) * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // First-run tutorial card ("1/3 Hold the stick up to thrust" ...).
  renderTutorial() {
    const t = this.tutorial;
    if (!t || !t.visible || !this.started || this.won) return;
    // Give way to the resume toast and the invert prompt; they matter more right then.
    if (crashToastTimer || this.invertPromptTimer > 0 || this.checkpointTextTimer > 0) return;
    const touch = inputMode === 'touch';
    const steps = {
      1: [touch ? 'Hold the stick up to thrust' : 'Hold W, ↑ or Space to thrust',
        'Thrust pushes the way the nose points'],
      2: [touch ? 'Point the stick where you want the nose to go' : 'Turn the nose with A / D or ← / →',
        touch ? 'The engine fires once the nose lines up' : 'Follow the arrow at the top'],
      3: ['Land on the tower, upright',
        touch ? 'Point the stick up and ease onto the glowing ring' : 'Nose up, then ease onto the glowing ring'],
    };
    const [title, sub] = steps[t.step];
    const fade = Math.min(1, t.stepMs / 300);
    const maxW = Math.min(window.innerWidth - 32, 460);
    const titleFont = font(hudPx(22, 20), 'bold');
    const subFont = font(hudPx(17, 16));
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = titleFont;
    const titleLines = wrapText(title, maxW - 24);
    ctx.font = subFont;
    const subLines = wrapText(sub, maxW - 24);
    const lineH = Math.round(hudPx(22, 20) * 1.2);
    const h = 30 + (titleLines.length + subLines.length) * lineH;
    const cx = window.innerWidth / 2;
    const top = Math.round(window.innerHeight * 0.34) - h / 2;
    ctx.globalAlpha = fade;
    ctx.fillStyle = 'rgba(5, 12, 28, 0.72)';
    ctx.strokeStyle = 'rgba(120, 200, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(cx - maxW / 2, top, maxW, h, 12);
    else ctx.rect(cx - maxW / 2, top, maxW, h);
    ctx.fill();
    ctx.stroke();
    ctx.font = font(15, 'bold');
    ctx.fillStyle = 'rgba(120, 200, 255, 0.9)';
    ctx.textAlign = 'left';
    ctx.fillText(`${t.step}/3`, cx - maxW / 2 + 10, top + 14);
    ctx.textAlign = 'center';
    let y = top + 15 + lineH / 2;
    ctx.font = titleFont;
    ctx.fillStyle = '#ffffff';
    titleLines.forEach((line) => { ctx.fillText(line, cx, y); y += lineH; });
    ctx.font = subFont;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    subLines.forEach((line) => { ctx.fillText(line, cx, y); y += lineH; });
    ctx.restore();
  }

  // Animated thumb on the on-screen stick: before launch and for the first
  // 5s of the thrust and steer steps (touch only, first run only).
  renderJoystickHint() {
    const t = this.tutorial;
    if (!t || inputMode !== 'touch' || Input.MouseDown || this.won) return;
    const preStart = !this.started;
    if (!preStart && (!t.visible || t.step > 2 || t.stepMs > 5000)) return;
    const phase = (performance.now() % 1600) / 1600;
    const reach = joystickRadius * 0.75;
    let angle = -Math.PI / 2;
    let dist = reach;
    if (preStart || t.step === 1) dist = reach * Math.min(1, phase * 1.6); // slide up and hold
    else angle += Math.sin(phase * Math.PI * 2) * 1.1; // sweep left and right
    const x = joystickCenter.x + Math.cos(angle) * dist;
    const y = joystickCenter.y + Math.sin(angle) * dist;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = 'rgba(120, 200, 255, 0.35)';
    ctx.strokeStyle = 'rgba(160, 225, 255, 0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, joystickRadius * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // render
  Render() {
    // reset the canvas transform matrix (undo any transformations/rotations)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const now = performance.now();
    const view = this.catchCam ? this.catchCam.target : this.ship; // what the camera is on
    // Background: gradient sky, sun, far clouds {
    renderSky(ctx, window.innerWidth, window.innerHeight, view.y);
    let scale;
    renderSun(ctx, Images.sun, window.innerWidth, window.innerHeight, view.y);
    this.clouds.render(ctx, this.Camera, window.innerWidth, window.innerHeight, view.y, false);
    // }
    // Ground {
    // if the camera can see the ground
    if (this.Camera.y + window.innerWidth > this.Camera.y + GROUND_LEVEL + 150) {
      // draw the ground
      // (a darker green line)
      ctx.strokeStyle = 'rgb(10,142,47)';
      // make the line thicker
      ctx.lineWidth = 8;
      // draw the line
      ctx.beginPath();
      ctx.moveTo(0, this.Camera.y + GROUND_LEVEL + 168);
      ctx.lineTo(window.innerWidth, this.Camera.y + GROUND_LEVEL + 168);
      ctx.closePath();
      // display the line
      ctx.stroke();
      // (a lighter green rectangle from ground level to the bottom of the screen)
      ctx.fillStyle = 'rgb(11,176,58)';
      ctx.fillRect(0, this.Camera.y + GROUND_LEVEL + 168, window.innerWidth, window.innerHeight - this.Camera.y + GROUND_LEVEL + 150);
    }
    // }
    // Stars: soft, twinkling, faded out under the top HUD {
    const starAlpha = Math.max(0, Math.min(1, (-view.y - 15000) / 3000));
    this.starField.render(ctx, this.Camera, window.innerWidth, window.innerHeight, starAlpha, this.hudBottom, now);
    // }
    // Earth {
    // if the ship is less than 25km from space
    if (view.y < -15000) {
      scale = 2 - Math.min(-(view.y + 15000) / 7500, 2);
      // Earth1.png is 602px vs the original 1000px — scale up to match visual size
      const earthDrawScale = scale * (1000 / 602);
      const yOffset = Math.max((view.y + 15000) / 100, -200);
      const earthW = window.innerWidth * earthDrawScale;
      const earthX = window.innerWidth / 2 - earthW / 2;
      const earthY = window.innerHeight + yOffset;
      const earthCX = window.innerWidth / 2;
      const earthCY = earthY + earthW / 2;
      const earthR = earthW / 2;
      // Atmosphere glow — fades in as the ship enters space
      const atmosAlpha = Math.min(scale / 1.2, 1);
      const atmosOuter = earthR * 1.28;
      const atmosGrad = ctx.createRadialGradient(earthCX, earthCY, earthR * 0.88, earthCX, earthCY, atmosOuter);
      atmosGrad.addColorStop(0, `rgba(100, 180, 255, ${0.55 * atmosAlpha})`);
      atmosGrad.addColorStop(0.45, `rgba(60, 140, 255, ${0.22 * atmosAlpha})`);
      atmosGrad.addColorStop(1, `rgba(20, 80, 200, 0)`);
      ctx.fillStyle = atmosGrad;
      ctx.beginPath();
      ctx.arc(earthCX, earthCY, atmosOuter, 0, Math.PI * 2);
      ctx.fill();
      // Earth
      ctx.drawImage(Images.earth, earthX, earthY, earthW, earthW);
    }
    // }
    // Ghost (drawn first so the player's own ship is on top) {
    this.renderGhost();
    // }
    // Landing target ring (behind the ships) {
    this.renderLandingRing();
    // }
    // Scene {
    this.scene.render(ctx, this.Camera);
    // }
    // Exhaust flames (additive, on top of the hulls), then smoke/debris/fire {
    [this.shipFull, this.shipTop, this.shipBottom].forEach((sh) => {
      const throttle = this.throttles.get(sh) || 0;
      if (throttle > 0.03) drawExhaust(ctx, this.Camera, sh, throttle, airDensity(sh.y), now);
    });
    this.fx.render(ctx, this.Camera, window.innerWidth, window.innerHeight);
    // near clouds pass in front of the vehicle (speed cue)
    this.clouds.render(ctx, this.Camera, window.innerWidth, window.innerHeight, this.ship.y, true);
    // }
    // UI {
    // Sizes come from the shorter screen side (see hudPx) so a portrait phone
    // gets the same readable text as a desktop. Every HUD string gets a dark
    // shadow, the blocks get a translucent pill, so text reads over the white
    // sky and over the Earth.
    const W = window.innerWidth;
    const H = window.innerHeight;
    const narrow = W < 600; // phones: stack the top HUD instead of side by side
    const bodyPx = hudPx(16);
    const smallPx = hudPx(15);
    const timerPx = hudPx(24, 20);
    const alertPx = hudPx(26, 24);
    const bigPx = hudPx(30, 24);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hudShadow();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    let bigText = '';
    if (this.started) {
      if (!this.launched) bigText = `Launch in T${((performance.now() - this.launchTime) / 1000).toFixed(2)}`;
      else if (this.won) bigText = `Mission Success! ${this.formatTime(this.missionTime + this.penaltyMs)}`;
    } else {
      bigText = inputMode === 'touch' ? 'Push the stick up to launch' : 'Press Space or ↑ to launch';
    }

    // timer, best time and rank (top center) — always visible
    const timeCx = Math.floor(W / 2);
    const timeStr = this.formatTime(this.missionTime);
    const timerY = Math.round(timerPx * 1.25);
    ctx.fillStyle = '#ffffff';
    ctx.font = font(timerPx, 'bold');
    if (this.penaltyMs > 0) {
      const penaltyStr = `+${Math.round(this.penaltyMs / 1000)}s`;
      ctx.textAlign = 'left';
      const timeWidth = ctx.measureText(timeStr).width;
      ctx.font = font(smallPx, 'bold');
      const penaltyWidth = ctx.measureText(penaltyStr).width;
      const gap = 6;
      const groupX = timeCx - (timeWidth + gap + penaltyWidth) / 2;
      ctx.font = font(timerPx, 'bold');
      ctx.fillText(timeStr, groupX, timerY);
      ctx.font = font(smallPx, 'bold');
      ctx.fillStyle = '#ff6b6b';
      ctx.fillText(penaltyStr, groupX + timeWidth + gap, timerY);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(timeStr, timeCx, timerY);
    }
    let centerY = timerY + Math.round(smallPx * 1.35);
    ctx.font = font(smallPx);
    ctx.textAlign = 'center';
    ctx.fillStyle = this.won && this.bestTime !== null && this.missionTime === this.bestTime ? '#ffd700' : 'rgba(255,255,255,0.85)';
    ctx.fillText(this.bestTime !== null ? `Best ${this.formatTime(this.bestTime)}` : 'Best --:--.--', timeCx, centerY);
    // Own rank + the next place to beat (the full Top 10 lives in the menus,
    // not over the flight).
    const rankStr = rankLine(
      rankTarget(this.topScores, localStorage.getItem('starshipPlayerName') || '', this.bestTime),
      (ms) => this.formatTime(ms),
    );
    if (rankStr) {
      centerY += Math.round(smallPx * 1.3);
      ctx.fillStyle = 'rgba(255,215,0,0.95)';
      ctx.fillText(rankStr, timeCx, centerY);
    }
    if (isAdsRemoved() && (this.checkpointInSpace || this.checkpointBoosterLanded)) {
      centerY += Math.round(smallPx * 1.3);
      ctx.font = font(hudPx(14));
      ctx.fillStyle = this.penaltyWaivers > 0 ? 'rgba(120,235,120,0.95)' : 'rgba(255,255,255,0.6)';
      ctx.fillText(
        this.penaltyWaivers > 0 ? `${this.penaltyWaivers} penalty waiver${this.penaltyWaivers !== 1 ? 's' : ''} left` : 'No waivers left',
        timeCx, centerY,
      );
    }

    // objective + telemetry (top left, two lines). On phones this sits under
    // the centre column so the two never overlap.
    const rot = ((Math.round(this.ship.rotation) % 360) + 360) % 360;
    const telemetry = `ALT ${Math.abs(this.ship.y / 200).toFixed(1)} km · ROT ${rot}°`;
    const lineH = Math.round(bodyPx * 1.35);
    const blockTop = narrow ? centerY + Math.round(bodyPx * 0.9) : Math.round(bodyPx * 0.6);
    const blockLines = this.objective.text ? [this.objective.text, telemetry] : [telemetry];
    ctx.textAlign = 'left';
    ctx.font = font(bodyPx, 'bold');
    const blockW = Math.max(...blockLines.map((l) => ctx.measureText(l).width));
    drawPill(4, blockTop, blockW + 16, lineH * blockLines.length + 8);
    blockLines.forEach((line, i) => {
      ctx.font = font(bodyPx, i === 0 && this.objective.text ? 'bold' : '');
      ctx.fillStyle = i === 0 && this.objective.text ? '#ffffff' : 'rgba(225,240,255,0.95)';
      ctx.fillText(line, 12, blockTop + 4 + lineH * (i + 1) - Math.round(lineH * 0.28));
    });
    let hudBottom = Math.max(centerY, blockTop + lineH * blockLines.length + 8);

    // countdown / launch prompt / mission success, below the top HUD
    if (bigText) {
      ctx.font = font(bigPx, 'bold');
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      const bigY = Math.max(Math.floor(H / 4), hudBottom + Math.round(bigPx * 1.3));
      wrapText(bigText, W - 32).forEach((line, i) => ctx.fillText(line, Math.floor(W / 2), bigY + i * bigPx * 1.15));
    }

    // arrow pointing to the objective (from launch on; before that it only
    // crowds the countdown)
    if (this.objective.type === 'location' && this.launched) {
      const arrowY = narrow ? hudBottom + 40 : Math.max(hudPx(110), hudBottom + 40);
      ctx.translate(W / 2, arrowY);
      ctx.rotate(Math.atan2(this.objective.y - this.ship.y, this.objective.x - this.ship.x) + Math.PI / 2);
      ctx.drawImage(Images.arrow_white, -Images.arrow_white.width / 2, -Images.arrow_white.height / 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = font(bodyPx, 'bold');
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${(Math.sqrt((this.ship.x - this.objective.x) ** 2 + (this.ship.y - this.objective.y) ** 2) / 200).toFixed(2)} km to ${this.objective.name}`, W / 2, arrowY + 34 + bodyPx);
      hudBottom = arrowY + 40 + bodyPx;
    }

    // Centered alerts (checkpoint, invert): big, on a pill, with a pulse.
    // They sit between the top HUD and the ship, which is at screen centre.
    this.hudBottom = hudBottom;
    let alertY = Math.max(H * 0.3, hudBottom + alertPx * 1.9);
    if (this.crashHold) {
      // Freeze-frame reason, fading in after the flash.
      const a = Math.min(1, (now - this.crashHold.at - 120) / 200);
      if (a > 0) {
        drawAlert([
          [this.crashHold.reason, font(alertPx, 'bold'), `rgba(255, 120, 100, ${a})`],
          [this.crashHold.hasCheckpoint ? 'Back to checkpoint…' : 'Restarting…', font(bodyPx, 'bold'), `rgba(255, 255, 255, ${0.8 * a})`],
        ], W / 2, alertY, 1, a);
      }
    }
    if (this.checkpointTextTimer > 0 && !this.crashHold) {
      const a = Math.min(this.checkpointTextTimer / 500, 1);
      const age = 3000 - this.checkpointTextTimer;
      const banner = this.checkpointText === 'BOOSTER CAUGHT';
      const lines = [[this.checkpointText || 'Checkpoint saved!',
        font(banner ? hudPx(34, 28) : alertPx, 'bold'),
        banner ? `rgba(255, 215, 90, ${a})` : `rgba(0, 255, 136, ${a})`]];
      if (this.checkpointSub) lines.push([this.checkpointSub, font(bodyPx + 2, 'bold'), `rgba(0, 255, 136, ${a})`]);
      if (this.splitText) {
        lines.push([this.splitText, font(bodyPx + 2, 'bold'),
          this.splitAhead ? `rgba(120, 255, 160, ${a})` : `rgba(255, 150, 130, ${a})`]);
      }
      drawAlert(lines, W / 2, alertY, alertPulse(age), a);
    }
    // Starlink deploy counter
    if (this.objective.name === 'Starlink satellites' && this.starlinksDeployed > 0 && !this.crashHold) {
      const deployed = [[`${this.starlinksDeployed}/10 satellites deployed`, font(alertPx, 'bold'), '#bfe6ff']];
      drawAlert(deployed, W / 2, alertY, 1, 1);
    }
    if (this.invertPromptTimer > 0 && !this.crashHold) {
      const alpha = Math.min(this.invertPromptTimer / 500, 1);
      const age = 6000 - this.invertPromptTimer;
      // Which way to turn to get upright (rotation grows clockwise on screen).
      const toUpright = ((270 - this.ship.rotation + 540) % 360) - 180;
      let hint = 'Upright – hold it there';
      const lines = [
        ['INVERT FOR LANDING', font(alertPx, 'bold'), `rgba(255, 90, 90, ${alpha})`],
        [hint, font(bodyPx + 2, 'bold'), `rgba(255, 205, 90, ${alpha})`],
      ];
      if (Math.abs(toUpright) > 12) {
        const touch = inputMode === 'touch' && joystickWanted(this);
        if (touch) hint = 'Point the stick up';
        else hint = toUpright > 0 ? 'Turn right (D / →)' : 'Turn left (A / ←)';
        lines[1][0] = hint;
        if (touch) {
          // Arrow around the stick: from where the nose points to straight up.
          this.renderFlipArrow(joystickCenter.x, joystickCenter.y, stickDrawRadius(this) + 14, alpha);
        } else {
          // Arrow around the ship; keep the alert pill clear of it.
          const cx = this.ship.x + this.Camera.x;
          const cy = this.ship.y + this.Camera.y;
          const r = this.flipArrowRadius();
          this.renderFlipArrow(cx, cy, r, alpha);
          const h = alertHeight(lines);
          const arcTop = cy - r - 20;
          if (alertY + h / 2 > arcTop) {
            const above = arcTop - h / 2;
            const below = cy + r + 20 + h / 2;
            if (above - h / 2 >= hudBottom) alertY = above;
            else if (below + h / 2 <= H - 8) alertY = below;
          }
        }
      }
      drawAlert(lines, W / 2, alertY, alertPulse(age), alpha);
    }
    ctx.restore();
    // }
    // First-run tutorial
    this.renderTutorial();
    // Render the joystick
    renderJoystick(this, this.engineFiring && !!this.objective.controlShip);
    this.renderJoystickHint();
    // Crash flash (screen-space, on top)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.fx.renderFlash(ctx, window.innerWidth, window.innerHeight);
    // World-record confetti (screen-space, on top of everything)
    if (this.confetti.length > 0) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderConfetti(this.confetti);
    }
  }
}

// --- Confetti ---
const CONFETTI_COLORS = ['#ffd700','#ff4e50','#00e5ff','#69ff47','#ff6fd8','#ffffff'];
function spawnConfetti() {
  const pieces = [];
  for (let i = 0; i < 160; i++) {
    pieces.push({
      x: Math.random() * window.innerWidth,
      y: -10 - Math.random() * 200,
      vx: (Math.random() - 0.5) * 180,
      vy: 120 + Math.random() * 220,
      rotation: Math.random() * 360,
      vr: (Math.random() - 0.5) * 400,
      w: 7 + Math.random() * 7,
      h: 4 + Math.random() * 4,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      alpha: 1,
    });
  }
  return pieces;
}

function updateConfetti(pieces, deltaTime) {
  for (let i = pieces.length - 1; i >= 0; i--) {
    const p = pieces[i];
    p.x += p.vx * deltaTime;
    p.y += p.vy * deltaTime;
    p.rotation += p.vr * deltaTime;
    p.vy += 60 * deltaTime; // gentle gravity
    if (p.y > window.innerHeight + 20) p.alpha -= deltaTime * 2;
    if (p.alpha <= 0) pieces.splice(i, 1);
  }
}

function renderConfetti(pieces) {
  for (const p of pieces) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation * Math.PI / 180);
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

// --- Share ---
const GAME_URL = 'https://play.google.com/store/apps/details?id=com.crackerjax3.starshiplander&pcampaignid=web_share';

async function shareGame() {
  track('share_click');
  const name = displayCallsign(localStorage.getItem('starshipPlayerName') || 'Anonymous');
  const bestMs = parseFloat(localStorage.getItem('bestTime'));
  const rank = window._shareRank || null;

  let text = `🚀 I'm ${name} and I landed the Starship in ${GAME_NAME}`;
  if (bestMs) text += ` in ${formatTime(bestMs)}`;
  if (rank) text += ` — ranked #${rank} on the global leaderboard`;
  text += `! I bet you can't beat me!`;

  try {
    // Native Android/iOS share sheet via Capacitor
    await Share.share({
      title: GAME_NAME,
      text,
      url: GAME_URL,
      dialogTitle: 'Share with friends',
    });
  } catch {
    // Fallback: Web Share API (some browsers)
    if (navigator.share) {
      navigator.share({ title: GAME_NAME, text, url: GAME_URL }).catch(() => {});
    } else {
      // Last resort: copy to clipboard + toast
      navigator.clipboard?.writeText(`${text}\n${GAME_URL}`).catch(() => {});
      showToast('Link copied!');
    }
  }
}

function showToast(msg, ms = 2500) {
  const t = document.createElement('div');
  t.textContent = msg;
  t.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.75);color:#fff;padding:10px 20px;border-radius:20px;font-family:var(--font-ui);font-size:16px;z-index:99;pointer-events:none;max-width:80%;text-align:center';
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// --- Scoreboard helpers ---
function formatTime(ms) {
  const totalSecs = ms / 1000;
  const m = Math.floor(totalSecs / 60);
  const s = (totalSecs % 60).toFixed(2).padStart(5, '0');
  return `${m}:${s}`;
}

// Build a leaderboard row with textContent so player names can never inject HTML.
// Names go through moderation; tapping someone else's name offers to hide it
// on this device (shows as their "Pilot ####" alias from then on).
function fillScoreRow(tr, rank, entry, playerName = '') {
  const shown = displayCallsign(entry.name);
  [rank, shown, formatTime(entry.time), entry.flights ?? 1].forEach((value, col) => {
    const td = document.createElement('td');
    td.textContent = String(value);
    const isMe = entry.name.toLowerCase() === String(playerName).toLowerCase();
    if (col === 1 && !isMe && shown !== aliasFor(entry.name)) {
      td.title = 'Tap to hide this name';
      td.style.cursor = 'pointer';
      td.addEventListener('click', () => {
        // eslint-disable-next-line no-alert
        if (!window.confirm(`Hide the callsign "${shown}" on this device? It will show as ${aliasFor(entry.name)}.`)) return;
        hideCallsign(entry.name);
        track('callsign_hidden');
        td.textContent = aliasFor(entry.name);
        td.title = '';
        td.style.cursor = '';
      }, { once: true });
    }
    tr.appendChild(td);
  });
}

function showScoreboard(scores, myTime, isWorldRecord) {
  // Store rank for share button
  const rankIdx = scores.findIndex(s => Math.round(s.time) === Math.round(myTime));
  window._shareRank = rankIdx >= 0 ? rankIdx + 1 : null;

  const body = document.getElementById('scoreboard-body');
  const status = document.getElementById('scoreboard-status');
  const wrBanner = document.getElementById('wr-banner');
  wrBanner.style.display = isWorldRecord ? 'block' : 'none';
  body.innerHTML = '';
  if (scores.length === 0) {
    status.textContent = 'No scores yet — Firebase not configured or you\'re the first!';
  } else {
    status.textContent = '';
    scores.forEach((entry, i) => {
      const tr = document.createElement('tr');
      if (Math.round(entry.time) === Math.round(myTime)) tr.classList.add('highlight');
      fillScoreRow(tr, i + 1, entry, localStorage.getItem('starshipPlayerName') || '');
      body.appendChild(tr);
    });
  }
  document.getElementById('overlay-scoreboard').style.display = 'flex';
}

function hideScoreboard() {
  document.getElementById('overlay-scoreboard').style.display = 'none';
}

// --- Name entry setup ---
window.addEventListener('load', () => {
  const nameOverlay = document.getElementById('overlay-name');
  const nameInput = document.getElementById('player-name-input');
  const playBtn = document.getElementById('play-btn');
  const closeBtn = document.getElementById('close-scoreboard-btn');

  const nameError = document.getElementById('name-error');
  const showNameError = (msg) => {
    nameError.textContent = msg;
    nameError.style.display = msg ? 'block' : 'none';
  };
  nameInput.addEventListener('input', () => showNameError(''));

  function confirmName() {
    const name = nameInput.value.trim() || 'Pilot';
    const verdict = checkCallsign(name);
    if (!verdict.ok) {
      track('name_rejected', { reason: verdict.reason });
      showNameError('That callsign isn\'t allowed. Please pick another one.');
      nameInput.focus();
      return;
    }
    showNameError('');
    localStorage.setItem('starshipPlayerName', name);
    track('name_set');
    nameOverlay.style.display = 'none';
  }

  playBtn.addEventListener('click', confirmName);
  nameInput.addEventListener('keydown', (e) => { if (e.code === 'Enter') confirmName(); });

  // Play Again wired up in the game load listener below

  const saved = localStorage.getItem('starshipPlayerName');
  if (saved && checkCallsign(saved).ok) {
    nameOverlay.style.display = 'none';
  } else {
    // First visit, or a callsign saved before moderation that is no longer allowed.
    if (saved) showNameError('Your callsign isn\'t allowed any more. Please pick a new one.');
    nameInput.focus();
  }
});

// --- Burger / pause menu setup ---
window.addEventListener('load', () => {
  const pauseOverlay = document.getElementById('overlay-pause');
  const burgerBtn = document.getElementById('burger-btn');
  const resumeBtn = document.getElementById('pause-resume-btn');
  const restartBtn = document.getElementById('pause-restart-btn');
  const usernameBtn = document.getElementById('pause-username-btn');
  const noAdsBtn = document.getElementById('pause-noads-btn');
  const hangarBtn = document.getElementById('pause-hangar-btn');

  function updateNoAdsBtn() {
    if (isAdsRemoved()) {
      noAdsBtn.textContent = 'No Ads ✓';
      noAdsBtn.disabled = true;
      noAdsBtn.style.opacity = '0.5';
    } else {
      noAdsBtn.textContent = `No Ads ${getPrice(REMOVE_ADS) || ''}`.trim();
      noAdsBtn.disabled = false;
      noAdsBtn.style.opacity = '';
    }
  }
  updateNoAdsBtn();

  async function openPauseMenu() {
    track('leaderboard_open');
    const status = document.getElementById('pause-scoreboard-status');
    const body = document.getElementById('pause-scoreboard-body');
    status.textContent = 'Loading scores…';
    body.innerHTML = '';
    pauseOverlay.style.display = 'flex';
    const scores = await getTopScores(10);
    const playerName = localStorage.getItem('starshipPlayerName') || '';
    if (scores.length === 0) {
      status.textContent = 'No scores yet — be the first!';
    } else {
      status.textContent = '';
      scores.forEach((entry, i) => {
        const tr = document.createElement('tr');
        if (entry.name === playerName) {
          tr.classList.add('highlight');
          window._shareRank = i + 1; // store rank for share button
        }
        fillScoreRow(tr, i + 1, entry, playerName);
        body.appendChild(tr);
      });
    }
  }

  function togglePauseMenu() {
    if (pauseOverlay.style.display === 'none' || pauseOverlay.style.display === '') {
      openPauseMenu();
    } else {
      pauseOverlay.style.display = 'none';
    }
  }
  burgerBtn.addEventListener('click', togglePauseMenu);
  burgerBtn.addEventListener('touchend', (e) => {
    e.stopPropagation();
    e.preventDefault();
    togglePauseMenu();
  });

  resumeBtn.addEventListener('click', () => {
    pauseOverlay.style.display = 'none';
  });

  // restart wired after game is created — see below
  window._pauseRestartBtn = restartBtn;

  usernameBtn.addEventListener('click', () => {
    pauseOverlay.style.display = 'none';
    const nameInput = document.getElementById('player-name-input');
    nameInput.value = localStorage.getItem('starshipPlayerName') || '';
    const nameError = document.getElementById('name-error');
    nameError.textContent = '';
    nameError.style.display = 'none';
    document.getElementById('overlay-name').style.display = 'flex';
    nameInput.focus();
  });

  noAdsBtn.addEventListener('click', async () => {
    if (isAdsRemoved()) return;
    noAdsBtn.disabled = true;
    noAdsBtn.textContent = 'Loading…';
    const message = await purchaseRemoveAds();
    if (message) showToast(message, 5000);
    // Button state updates via initPurchases onStatusChange callback on success;
    // restore it on failure so the user can try again.
    updateNoAdsBtn();
  });

  initHangar({
    showToast,
    onClose: () => openPauseMenu(), // back to the menu it was opened from
  });
  hangarBtn.addEventListener('click', () => {
    pauseOverlay.style.display = 'none';
    openHangar('pause_menu');
  });

  const updateAnalyticsDefaults = () => setAnalyticsDefaults({
    ads_removed: isAdsRemoved() ? 1 : 0,
    purchases_owned: ownedProducts().length,
  });
  // Init IAP — also silently restores any existing purchase from the store account
  initPurchases(() => {
    updateNoAdsBtn();
    updateAnalyticsDefaults();
  });
  updateAnalyticsDefaults();
  track('game_open');
});

// Initialise AdMob banner (no-op in browser)
initAdMob();

// start game on load
window.addEventListener('load', () => {
  // fit the canvas to the window
  function fillScreen() {
    dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    canvas.style.width = window.innerWidth + 'px';
    canvas.style.height = window.innerHeight + 'px';
  }
  // apply
  fillScreen();
  // re-apply every time the window is resized
  window.addEventListener('resize', fillScreen);

  // add the canvas to the DOM
  document.body.append(canvas);

  const game = new Game();
  // dev-only test hook (screenshots); stripped from production builds
  if (import.meta.env?.DEV) { window.__game = game; window.__input = Input; } // eslint-disable-line no-underscore-dangle
  // Re-skin when the player equips something, or when ownership changes (a
  // refund reverts to the default skin).
  onCosmeticsChange(() => game.applyCosmetics());
  onOwnershipChange(() => game.applyCosmetics());

  // Play Again button — show interstitial after every win (skipped for ad-free users)
  document.getElementById('close-scoreboard-btn').addEventListener('click', async () => {
    hideScoreboard();
    recordWin();
    // Interstitials are capped (first win free, then every 2nd win, minimum gap)
    // and come from a preloaded ad, so there is no waiting spinner.
    if (shouldShowInterstitial()) {
      adPlaying = true;
      await showInterstitialAd().catch(() => {});
      adPlaying = false;
    }
    previousFrame = 0;
    game.restartRun('play_again');
  });

  // Optional rewarded ad after a checkpoint resume
  document.getElementById('crash-ad-btn').addEventListener('click', () => game.watchAdToRemovePenalty());

  // Share buttons
  document.getElementById('scoreboard-share-btn').addEventListener('click', shareGame);
  document.getElementById('pause-share-btn').addEventListener('click', shareGame);

  // Ghost on/off (pause menu)
  const ghostBtn = document.getElementById('pause-ghost-btn');
  const updateGhostBtn = () => { ghostBtn.textContent = `Ghost: ${ghostsEnabled() ? 'On' : 'Off'}`; };
  updateGhostBtn();
  ghostBtn.addEventListener('click', () => {
    const on = !ghostsEnabled();
    setGhostsEnabled(on);
    track('ghost_toggle', { on: Number(on) });
    updateGhostBtn();
    if (on) game.loadGhost();
    else { game.ghost = null; game.pendingGhost = null; game.splitText = ''; }
  });

  // Burger menu restart button
  if (window._pauseRestartBtn) {
    window._pauseRestartBtn.addEventListener('click', () => {
      document.getElementById('overlay-pause').style.display = 'none';
      game.restartRun('pause_menu');
    });
  }
  // Pause/resume game loop when app is backgrounded/foregrounded (native only)
  if (Capacitor.isNativePlatform()) {
    App.addListener('appStateChange', ({ isActive }) => {
      appActive = isActive;
      if (isActive) previousFrame = 0; // reset so deltaTime doesn't spike on resume
      else stopAllSounds(); // the loop stops, so nothing else would end the thrust loop
    });
  }

  // performance control/measurement
  const MAX_FRAME = 100; // ensures that physics don't break on slow devices or when tabs are switched
  // game loop. Wait (briefly, see loadFonts) for the bundled font first so
  // the canvas HUD never draws its first frames in a fallback face.
  const startLoop = () => window.requestAnimationFrame((function main(currentFrame) {
    if (appActive && !adPlaying) {
      if (!overlayVisible()) {
        // update (pass in `deltaTime`: the time in seconds since the last frame, restricted by an upper bound of 100ms)
        game.Update(Math.min(currentFrame - previousFrame, MAX_FRAME) / 1000);
      }
      // render
      game.Render();
      // always advance previousFrame so deltaTime doesn't spike after resuming from pause
      previousFrame = currentFrame;
    }
    // indirect recursion
    window.requestAnimationFrame(main);
  }));
  loadFonts().then(startLoop);
});

// Ensure the joystick is positioned correctly on window resize
window.addEventListener('resize', () => {
  fillScreen();
  setJoystickPosition();
});
