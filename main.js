import Scene from './scenes.js';
import GameObject from './gameobject.js';
import Ship, { setPhysicsMods, setWind, STANDARD_HANDLING } from './ship.js';
import {
  missionById, isMissionUnlocked, selectedShipType, recordCleared, recordMissionTime, missionBest, nextMission,
  windAt, hullExtent, MISSION_SURFACE_Y, dockPoint, canDock, stepDock, dropZoneFor, crateResult,
} from './missions.js';
import {
  renderMissionBackdrop, renderMissionForeground, renderMissionObjects, shipTypeSprite,
} from './missionscene.js';
import { initMissionsMenu, openMissionsMenu } from './missionsmenu.js';
import {
  submitScore, getTopScores, submitGhost, fetchGhost, getBoard, withFlights,
} from './leaderboard.js';
import { rankSummary, compactRows } from './board.js';
import {
  medalFor, nextMedal, bestMedal, recordMedal, newlyUnlocked, MEDAL_INFO,
} from './medals.js';
import {
  dailyFor, dailyBest, recordDaily, dayKey,
} from './daily.js';
import {
  GhostRecorder, loadGhost, ghostPose, ghostCandidates, ghostsEnabled, setGhostsEnabled,
  saveLocalGhost, localGhost, FLAG_FULL, FLAG_TOP, FLAG_BOTTOM,
} from './ghost.js';
import {
  initAdMob, showInterstitialAd, showRewardedAd, recordWin, shouldShowInterstitial, shouldOfferRewarded,
  shouldShowCrashAd, recordCrashAd, recordWinAd, shouldOfferWinReward,
} from './admob.js';
import { removeAdsLabel } from './adpolicy.js';
import { safeArea } from './safearea.js';
import { track, setAnalyticsDefaults } from './analytics.js';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { followCamera } from './camera.js';
import { playSound, setThrust, stopThrust, stopAllSounds, stopAllExcept } from './sounds.js';
import { font, loadFonts } from './fonts.js';
import { rankTarget, rankLine } from './rank.js';
import {
  Fx, StarField, Clouds, drawExhaust, warmExhaust, plumeSize, airDensity, renderSun, renderSky,
} from './effects.js';
import { crashReason, tiltOff, CAPTURE_HALF_PX } from './crash.js';
import { PadFx } from './launchfx.js';
import { Plants } from './plants.js';
import { isHolidaySeason } from './season.js';
import { LaunchGate, clearHeldInput } from './launch.js';
import { stickThrust } from './stick.js';
import {
  initPurchases, purchaseRemoveAds, isAdsRemoved, getPrice, ownedProducts, onOwnershipChange,
  purchasesSupported, restorePurchases, __setDevPrice,
} from './inapppurchase.js';
import { REMOVE_ADS } from './products.js';
import {
  initCosmetics, sprite, onCosmeticsChange, VARIANTS, isUnlocked,
} from './cosmetics.js';
import { initHangar, openHangar } from './hangar.js';
import { canvasDpr, noteFrame } from './renderscale.js';
import {
  checkCallsign, displayCallsign, aliasFor, hideCallsign,
} from './moderation.js';

// PI_ON_180 is useful for converting degrees to radians,
// which is the form of angle that computers generally use
const PI_ON_180 = Math.PI / 180;
// this is ground level, this is the point where the Starship collides and explodes
const GROUND_LEVEL = 100;
// Ground under the launch mount's legs: where the plume splashes and billows.
const PAD_FLOOR_Y = GROUND_LEVEL + 215;
// Top of the launch mount, just under the engines, and its leg spacing
// (water deluge / steam, see launchfx.js).
const PAD_DECK_Y = GROUND_LEVEL + 150;
const PAD_LEG_X = 42;
const LAUNCH_COUNTDOWN_MS = 5000; // first launch of a session (player-started)
const QUICK_COUNTDOWN_MS = 2000; // retry after a full restart or a crash
const TUTORIAL_KEY = 'tutorialDone'; // first-run controls overlay finished
const RING_TIP_KEY = 'ringTipShown'; // one-time "aim for the glowing ring" tip shown
const CRASH_HOLD_MS = 900; // freeze-frame after a crash, with the reason, before resuming
const GAME_NAME = 'Starship Launch Game 2';
const WIN_SCREEN_DELAY_MS = 1400; // let the catch/landing moment play before the win screen
let deathCount = 0; // crashes this session (self-destruct and restarts don't count)

function readFlag(key) {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}
function setFlag(key) {
  try { localStorage.setItem(key, '1'); } catch { /* ignore */ }
}

const canvas = document.createElement('canvas');
canvas.setAttribute('role', 'img');
canvas.setAttribute('aria-label', 'Starship Launch Game 2 game screen');
const ctx = canvas.getContext('2d');
// Native app: hide web-only links (e.g. the Play store link). index.html's
// inline script normally sets this first; this is the fallback.
if (Capacitor.isNativePlatform()) document.documentElement.classList.add('native');
let dpr = canvasDpr();
let appActive = true;    // false when app is backgrounded
let adPlaying = false;   // true while a full-screen ad is showing
let atmosGradUnit = null; // Earth's glow, see Render
let previousFrame = 0;   // last rAF timestamp — hoisted so ads can reset it

// object to store all input
const Input = {};
// Looked up once: this runs several times a frame and on every touch move.
const OVERLAY_IDS = ['overlay-name', 'overlay-scoreboard', 'overlay-pause', 'overlay-hangar', 'overlay-preads', 'overlay-missions', 'overlay-start'];
let overlayEls = null;
function overlayVisible() {
  if (!overlayEls || overlayEls.some((el) => !el)) overlayEls = OVERLAY_IDS.map((id) => document.getElementById(id));
  return overlayEls.some((el) => el && el.style.display !== 'none');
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
window.addEventListener('keydown', ({ code, repeat }) => {
  if (overlayVisible()) return;
  // Auto-repeat doesn't count as a press: a key cleared on a crash/restart
  // (see clearHeldInput) stays off until it is let go and pressed again.
  if (repeat) return;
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
  Input.StickUp = false;
  Input.stickPush = 0;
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
    Input.StickUp = false;
    Input.stickPush = 0;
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

    // Stick pushed up: starts the countdown (launch.js). In flight the stick
    // never fires thrust on its own: the ship turns toward it and thrusts
    // along its nose (stickThrust in stick.js), so pushing up while the nose
    // points elsewhere no longer shoves the ship sideways.
    Input.StickUp = Input.y < joystickCenter.y;
    Input.stickPush = Math.min(1, distance / joystickRadius);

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
let stickLastT = 0;
function joystickWanted(game) {
  if (overlayVisible() || game.won || game.crashHold) return false;
  if (keyboardActive && !Input.MouseDown) return false;
  if (game.launched && !game.objective.controlShip) return false; // cutscenes
  return true;
}
// Current drawn radius of the base (used by the flip hint too).
// One fixed size: the stick no longer grows and shrinks as you touch it
// (that constant resizing read as bobbing and cost redraws).
function stickDrawRadius() {
  return joystickRadius * 0.62;
}
// Plain stick: one ring and one knob, no glow, halo, arrows or easing, so
// it stays still on screen and costs almost nothing to draw.
function renderJoystick(game) {
  const now = performance.now();
  const dt = Math.min(0.1, (now - (stickLastT || now)) / 1000);
  stickLastT = now;
  const show = joystickWanted(game);
  stickVis += ((show ? 1 : 0) - stickVis) * Math.min(1, dt * 10);
  const touching = show && Input.MouseDown;
  if (stickVis < 0.02) return;
  const R = stickDrawRadius();
  const cx = joystickCenter.x;
  const cy = joystickCenter.y;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = stickVis * 0.8;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8, 14, 26, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
  ctx.lineWidth = 2;
  ctx.stroke();
  let tx = cx;
  let ty = cy;
  if (touching && Input.x !== undefined) {
    const k = R / joystickRadius;
    tx = cx + (Input.x - cx) * k;
    ty = cy + (Input.y - cy) * k;
  }
  ctx.beginPath();
  ctx.arc(tx, ty, R * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.stroke();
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
  dpr = canvasDpr();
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
  ground: img('./images/Ground-bare.png'), // tufts stripped; plants.js draws the vegetation
  earth: img('./images/Earth1.png'),
  arrow_white: img('./images/Arrow White.png'),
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
// Dark edge under HUD text so it reads over white sky and the Earth. A hard
// 1.5 px drop shadow, not a blurred one: the HUD draws a dozen strings every
// frame, and a blurred canvas shadow re-blurs each glyph every frame, which
// costs iPhone frames for the whole flight. The text already sits on dark
// pills, so the hard edge reads just as well.
function hudShadow() {
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1.5;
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
// Pop in (first 250ms), then hold still.
function alertPulse(ageMs) {
  if (ageMs < 250) return 1.25 - 0.25 * (ageMs / 250);
  return 1;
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
// Every Nth crash the toast also offers Remove ads (unless a rewarded video is
// offered on that crash, or the player already owns it).
const CRASH_NOADS_EVERY_N = 3;
let crashToastTimer = null;
let crashToastOnExpire = null;
function hideCrashToast() {
  if (crashToastTimer) { clearTimeout(crashToastTimer); crashToastTimer = null; }
  const el = document.getElementById('crash-toast');
  if (el) el.style.display = 'none';
  crashToastOnExpire = null;
}
function showCrashToast(text, tip, offerAd, onExpire, offerNoAds = false) {
  const el = document.getElementById('crash-toast');
  if (!el) return;
  hideCrashToast();
  document.getElementById('crash-toast-text').textContent = text;
  const tipEl = document.getElementById('crash-toast-tip');
  tipEl.textContent = tip;
  tipEl.style.display = tip ? 'block' : 'none';
  document.getElementById('crash-ad-btn').style.display = offerAd ? 'inline-block' : 'none';
  const noAdsBtn = document.getElementById('crash-noads-btn');
  const showNoAds = offerNoAds && !offerAd && purchasesSupported() && !isAdsRemoved();
  if (showNoAds) {
    noAdsBtn.textContent = removeAdsLabel(getPrice(REMOVE_ADS), ' · ');
    track('remove_ads_offer_shown', { placement: 'crash', price_known: Number(Boolean(getPrice(REMOVE_ADS))) });
  }
  noAdsBtn.style.display = showNoAds ? 'inline-block' : 'none';
  el.style.display = 'flex';
  crashToastOnExpire = onExpire;
  let ms = 2500;
  if (tip) ms = 4500;
  if (offerAd || showNoAds) ms = 6000;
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
    this.launchGate = new LaunchGate(); // a crash restart waits for a fresh thrust press
    this.quickRelaunch = false; // next player-started countdown is the short retry one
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
    warmExhaust(); // flame sprites built now, not mid-flight
    // water deluge in the countdown, steam at ignition (see launchfx.js)
    this.padFx = new PadFx({
      padX: 0, deckY: PAD_DECK_Y, floorY: PAD_FLOOR_Y, legX: PAD_LEG_X,
    });
    this.padBillow = 0;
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
    // Daily challenge ({ day, id, name, desc, mods } from daily.js) or null for
    // normal runs. Survives restarts; changed only via setDaily().
    this.daily = null;
    // Moon/Mars mission (from missions.js) or null for the Earth run. Survives
    // restarts; changed only via setMission(). Mission runs never go to the
    // global board.
    this.mission = null;
    this.shipType = null; // ship type flown in the current mission
    this.missionLanded = false; // touched down on the pad in this mission run
    this.missionPhase = null; // 'refuel' | 'drop' | 'land'
    this.missionCheckpoint = null; // { x, y } where a crash after the activity resumes
    this.tanker = null; // Moon: { x, y, vx }
    this.dockProgress = 0; // Moon: fuel transfer 0..1
    this.zones = []; // Mars: [{ x, state: 'pending'|'falling'|'delivered'|'missed' }]
    this.crates = []; // Mars: falling supply crates
    this.missionWind = 0; // current Mars gust, px/s²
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
    // coastal vegetation on the ground strip (behind the pad, tower and ship)
    this.plants = new Plants({
      dpr: () => dpr,
      keepOut: () => ({ x: joystickCenter.x, y: joystickCenter.y, r: joystickRadius * 1.3 + 8 }),
      holiday: isHolidaySeason(),
    });
    this.scene.add(this.plants);
    const launchpad = new GameObject(0, 300, 0, Images.launchpad);
    this.scene.add(launchpad);
    const tower = new GameObject(0, 40, 0, Images.tower);
    this.scene.add(tower);
    this.chopsticks = new GameObject(1, -130, 0, Images.chopsticks);
    this.scene.add(this.chopsticks);
    // Earth's set pieces, hidden during Moon/Mars missions
    this.earthFixtures = [ground, this.plants, launchpad, tower, this.chopsticks];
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
    if (this.mission) this.shipTop.image = shipTypeSprite(this.shipTop.image, this.shipType);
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
      groundY: this.mission ? MISSION_SURFACE_Y : GROUND_LEVEL + 160,
      air: this.airAt(ship.y),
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
    this.padFx.reset();
    this.padBillow = 0;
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
    this.missionLanded = false;
    this.missionPhase = null;
    this.missionCheckpoint = null;
    this.tanker = null;
    this.dockProgress = 0;
    this.zones = [];
    this.crates = [];
    this.missionWind = 0;
    setWind(0);
    this.shipTop.handling = STANDARD_HANDLING;
    if (this.mission) this.setupMission();
    else this.applyCosmetics();
    this.earthFixtures.forEach((o) => { o.offstage = Boolean(this.mission); });
    this.loadLeaderboard();
  }

  // Start menu backdrop: the launch site (or a mission's ship) centred
  // between the title and the menu sheet.
  frameForMenu() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const focus = this.mission ? { x: this.ship.x, y: this.ship.y } : { x: 0, y: 0 };
    this.catchCam = null;
    this.Camera.x = W / 2 - focus.x;
    this.Camera.y = H * 0.4 - focus.y;
  }

  // Air density for plumes and smoke: Earth's by altitude, a mission's own.
  airAt(y) {
    return this.mission ? this.mission.air : airDensity(y);
  }

  // Moon/Mars: the Starship alone, coming in from above the landing zone.
  setupMission() {
    const m = this.mission;
    this.shipType = selectedShipType();
    this.scene.remove(this.shipFull);
    this.shipFull.removeEventListener('update');
    const sh = this.shipTop;
    sh.handling = {
      thrust: this.shipType.thrust, turn: this.shipType.turn, windResist: this.shipType.windResist || 0,
    };
    this.applyCosmetics();
    sh.gravity = true;
    sh.x = m.start.x;
    sh.y = m.start.y;
    sh.rotation = m.start.rotation;
    sh.velocity.x = m.start.vx;
    sh.velocity.y = m.start.vy;
    sh.velocity.rotation = 0;
    sh.removeEventListener('update');
    this.ship = sh;
    this.objective.controlShip = sh;
    sh.addEventListener('update', sh.updateControl);
    this.scene.add(sh);
    if (m.activity === 'refuel') {
      this.missionPhase = 'refuel';
      this.tanker = { ...m.tanker };
      sh.gravity = false; // in orbit with the tanker: free fall, no pull
      this.objective.name = m.activityName;
      this.objective.text = m.activityText;
      this.objective.type = 'location';
      const p = dockPoint(m, this.tanker);
      this.objective.x = p.x;
      this.objective.y = p.y;
    } else if (m.activity === 'drop') {
      this.missionPhase = 'drop';
      this.zones = m.zones.map((x) => ({ x, state: 'pending' }));
      this.updateDropObjective();
    } else {
      this.missionPhase = 'land';
      this.setLandingObjective();
    }
    // start the camera on the ship, not on the Earth pad
    this.Camera.x = window.innerWidth / 2 - sh.x;
    this.Camera.y = window.innerHeight / 2 - sh.y;
  }

  setLandingObjective() {
    const m = this.mission;
    this.objective.name = m.zoneName;
    this.objective.text = m.landText;
    this.objective.type = 'location';
    this.objective.x = m.padX;
    // ship centre when standing upright on the pad deck
    this.objective.y = MISSION_SURFACE_Y - this.halfLen(this.shipTop);
  }

  // Half the ship's length (its sprite points along x). Falls back to the
  // standard sprite's size while the image is still loading.
  halfLen(ship) {
    const t = this.mission ? this.shipType : null;
    return (ship.image.width || 199 * (t ? t.len : 1)) / 2;
  }

  // ship.js asks this each frame during a mission: has the hull touched the ground?
  missionHitsGround(ship) {
    if (!ship.gravity) return false; // resting on the pad before lift-off
    const t = this.shipType;
    const halfWid = (ship.image.height || 75 * (t ? t.wid : 1)) / 2;
    return ship.y + hullExtent(ship.rotation, this.halfLen(ship), halfWid) > MISSION_SURFACE_Y + 6;
  }

  // Touched down on the Moon/Mars pad (the settle animation has finished).
  onMissionTouchdown() {
    const m = this.mission;
    this.missionLanded = true;
    this.fx.dustPuff(this.ship.x, MISSION_SURFACE_Y - 4, 12);
    this.fx.addShake(5);
    vibrate([200, 100, 400]);
    track('checkpoint', { stage: `${m.id}_touchdown`, mission_ms: Math.round(this.missionTime) });
    this.checkpointText = m.touchdown;
    this.checkpointSub = '';
    this.splitText = '';
    this.checkpointTextTimer = 3000;
    this.won = true;
  }

  // The activity is done: save a checkpoint and head for the landing pad.
  finishMissionActivity(title, sub) {
    const m = this.mission;
    this.missionPhase = 'land';
    // resume high enough to have time to line up (drops happen near the ground)
    this.missionCheckpoint = { x: this.ship.x, y: Math.min(this.ship.y, MISSION_SURFACE_Y - 2600), phase: 'land' };
    this.checkpointTime = this.missionTime;
    this.shipTop.gravity = true;
    this.setLandingObjective();
    this.checkpointText = title;
    this.checkpointSub = sub;
    this.splitText = '';
    this.checkpointTextTimer = 3000;
    vibrate([50, 30, 50, 30, 150]);
    track('checkpoint', { stage: `${m.id}_${m.activity}`, mission_ms: Math.round(this.missionTime) });
  }

  // Mars: point at the nearest outpost still waiting for a crate.
  updateDropObjective() {
    const m = this.mission;
    const left = this.zones.filter((z) => z.state === 'pending');
    const done = this.zones.filter((z) => z.state === 'delivered').length;
    this.objective.name = m.activityName;
    this.objective.text = `Drop supplies on the outposts (${done}/${this.zones.length})`;
    this.objective.type = left.length ? 'location' : 'interact';
    if (left.length) {
      const near = left.reduce((a, b) => (Math.abs(b.x - this.ship.x) < Math.abs(a.x - this.ship.x) ? b : a));
      this.objective.x = near.x;
      this.objective.y = MISSION_SURFACE_Y - this.halfLen(this.ship) - m.dropAlt * 0.5;
    }
  }

  // Crash after a checkpoint (a crate dropped, or the activity done): resume there (+1s).
  resetToMissionCheckpoint(noPenalty = false) {
    const sh = this.shipTop;
    const cp = this.missionCheckpoint;
    this.scene.remove(sh);
    sh.removeEventListener('update');
    sh.x = cp.x;
    sh.y = cp.y;
    sh.rotation = 270;
    sh.velocity.x = sh.velocity.y = sh.velocity.rotation = 0;
    sh.gravity = true;
    this.scene.add(sh);
    this.ship = sh;
    this.objective.controlShip = sh;
    sh.addEventListener('update', sh.updateControl);
    this.missionPhase = cp.phase || 'land';
    // a crate still in the air is dropped again on the next pass
    this.crates = [];
    this.zones.forEach((z) => { if (z.state === 'falling') z.state = 'pending'; });
    if (this.missionPhase === 'drop') this.updateDropObjective();
    else this.setLandingObjective();
    this.won = false;
    this.descentAlerts = { 40: false, 30: false, 20: false };
    this.invertPromptTimer = 0;
    if (!noPenalty) this.penaltyMs += 1000;
    this.missionStartTime = performance.now() - this.checkpointTime;
  }

  // Enter a mission ('moon', 'mars') or go back to the Earth run ('earth' or
  // null). Starts a fresh run either way.
  setMission(id) {
    const m = id && id !== 'earth' ? missionById(id) : null;
    this.mission = m;
    this.setDailyMods(null);
    if (m) setPhysicsMods({ gravity: m.gravity, drag: m.drag });
    this.ghostRequest += 1;
    this.ghost = null;
    this.pendingGhost = null;
    this.splitText = '';
    track(m ? 'mission_start' : 'mission_leave', m ? { mission: m.id, ship: selectedShipType().id } : {});
    this.restartRun(m ? `mission_${m.id}` : 'leave_mission');
    if (m) showToast(`${m.name} · ${selectedShipType().name} · local best only`, 3500);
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
    stopThrust();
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
      inLanding: this.objective.name === 'landing pad' || this.objective.name === 'landing zone',
      hasCheckpoint: this.checkpointBoosterLanded || this.checkpointInSpace || Boolean(this.mission && this.missionCheckpoint),
    };
  }

  async playCrashAd() {
    let played = false;
    track('ad_crash_due', { death_count: deathCount });
    // eslint-disable-next-line no-use-before-define -- hoisted function, called long after load
    const choice = await showPreAdScreen(null);
    if (choice === 'continue' && !isAdsRemoved()) {
      adPlaying = true;
      played = (await showInterstitialAd().catch(() => false)) === true;
      adPlaying = false;
      if (played) recordCrashAd(deathCount);
    }
    previousFrame = 0;
    if (this.crashHold) {
      this.crashHold.adPlayed = played || choice === 'purchased';
      this.finishCrash();
    }
  }

  finishCrash() {
    const { selfDestruct, inLanding, adPlayed } = this.crashHold;
    this.crashHold = null;
    // Nothing held through the crash carries into the resumed/restarted run.
    clearHeldInput(this.input);
    const { resumed, penalty } = this.doReset();
    if (!resumed) return;

    let tip = '';
    if (!selfDestruct && inLanding && !readFlag(RING_TIP_KEY)) {
      setFlag(RING_TIP_KEY);
      tip = 'Tip: aim for the glowing ring';
    }
    // Optional: waive this crash's +1s by watching a rewarded video. Only when
    // a penalty was actually added and a video is already loaded (capped in admob.js).
    const offerAd = penalty && !selfDestruct && !adPlayed && shouldOfferRewarded(deathCount);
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
      !adPlayed && deathCount > 0 && deathCount % CRASH_NOADS_EVERY_N === 0,
    );
  }

  // Resolves the correct reset based on checkpoint state.
  // Automatically consumes a penalty waiver if the player has one.
  // Returns { resumed: whether a checkpoint was used, penalty: whether +1s was added }.
  doReset(noPenalty = false) {
    if (this.mission && this.missionCheckpoint) {
      let waivedM = noPenalty;
      if (!waivedM && this.penaltyWaivers > 0) {
        this.penaltyWaivers -= 1;
        waivedM = true;
      }
      this.resetToMissionCheckpoint(waivedM);
      return { resumed: true, penalty: !waivedM };
    }
    if (!this.checkpointBoosterLanded && !this.checkpointInSpace) {
      // Back on the pad, waiting for the player. Auto-launching here looped
      // forever: liftoff with no thrust drops the ship onto the pad -> crash
      // -> restart -> countdown -> liftoff -> crash ...
      this.restartRun('crash', { autoLaunch: false });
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

  // Full restart. Player-chosen restarts (R, menus, fly again) skip "press to
  // start" and launch after a short countdown; a crash restart (autoLaunch
  // false) waits on the pad for a fresh thrust press, then uses the short
  // countdown. Held input is cleared either way.
  restartRun(source, { autoLaunch = true } = {}) {
    // A daily run that rolls past midnight UTC picks up the new day's modifier.
    if (this.daily && this.daily.day !== dayKey()) this.setDailyMods(dailyFor());
    this.reset();
    clearHeldInput(this.input);
    this.launchGate.requireRelease();
    this.quickRelaunch = true;
    if (autoLaunch) {
      this.started = true;
      this.launchTime = performance.now() + QUICK_COUNTDOWN_MS;
    }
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
    stopThrust();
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

  setDailyMods(daily) {
    this.daily = daily;
    setPhysicsMods(daily ? daily.mods : null);
  }

  // Enter/leave the daily challenge; starts a fresh run either way. Daily runs
  // use modified physics, so they never race (or record) leaderboard ghosts
  // and never submit to the global board (see handleWin).
  setDaily(on) {
    this.mission = null; // the daily is an Earth run
    this.setDailyMods(on ? dailyFor() : null);
    this.ghostRequest += 1; // drop any ghost load still in flight
    this.ghost = null;
    this.pendingGhost = null;
    this.splitText = '';
    track(on ? 'daily_start' : 'daily_leave', on ? { modifier: this.daily.id } : {});
    this.restartRun(on ? 'daily' : 'leave_daily'); // reset() reloads the ghost for normal runs
    if (on) showToast(`Daily challenge: ${this.daily.name} · local best only`, 3500);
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
    if (!ghostsEnabled() || this.daily || this.mission) { this.ghost = null; return; }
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
    this.padFx.update(deltaTime, { deluge: this.started && !this.launched, billow: this.padBillow });
    // Crash freeze-frame: the world holds still (clock included) while the
    // explosion plays, then the normal resume/restart flow runs.
    if (this.crashHold) {
      if (performance.now() >= this.crashHold.until && !this.crashHold.ad) {
        // Every 3rd crash plays an ad (after the Ad break screen) before the
        // resume or restart. The clock is reset by the resume, so ad time never counts.
        if (!this.crashHold.adChecked) {
          this.crashHold.adChecked = true;
          if (!this.crashHold.selfDestruct && shouldShowCrashAd(deathCount) && !isAdsRemoved()) {
            this.crashHold.ad = true;
            this.playCrashAd();
          } else {
            this.finishCrash();
          }
        } else {
          this.finishCrash();
        }
      }
      this.updateCamera(deltaTime);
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
          if (!this.mission) {
            this.padFx.ignite(); // the deluge water flashes to steam
            // move and rotate the ship slightly
            //this.ship.x = -20;
            this.ship.rotation = -91;
          }
          vibrate([100, 50, 100, 50, 200]);
        }
        this.scene.update(deltaTime);
      }
      if (this.mission) {
        this.updateMission(deltaTime);
      } else if (this.objective.name === 'space') {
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
          const sepToken = this.deployToken;
          setTimeout(() => {
            // The run was restarted (pause menu) during the 2 s wait: this
            // separation belongs to the old run. Running it would split the
            // fresh vehicle on the pad and hand control to a part of it.
            if (sepToken !== game.deployToken) return;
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
              // A satellite left over from a restarted run: drop it. Left in
              // place, the last one (id 10) leaving the screen switched
              // control to the booster, which the restart had taken out of
              // the scene, so the vehicle vanished and the camera followed
              // nothing.
              if (token !== game.deployToken) { game.scene.remove(this); return; }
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
          if (stickThrust(jDiff, this.input.stickPush) > 0.05) engineFiring = true;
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
      if ((this.objective.name === 'landing pad' || this.objective.name === 'landing zone') && this.objective.controlShip && this.ship.velocity.y > 30) {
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
        if (this.wonAt === null) this.handleWin();
      }
    } else if (this.launchGate.shouldStart(this.input)) {
      // a fresh press (input held from the last run must be let go first)
      this.started = true;
      this.launchTime = performance.now() + (this.quickRelaunch ? QUICK_COUNTDOWN_MS : LAUNCH_COUNTDOWN_MS);
      this.launched = false;
    }
    for (let i = 0; i < this.particles.length; i += 1) {
      this.particles[i].update(deltaTime);
    }
    if (this.confetti.length > 0) updateConfetti(this.confetti, deltaTime);
    this.updateCamera(deltaTime);
  }

  // Moon/Mars objectives: the activity (refuel / supply drop), then land.
  updateMission(deltaTime) {
    const m = this.mission;
    // Mars wind (only while flying)
    this.missionWind = this.launched ? windAt(m, this.missionTime / 1000) : 0;
    setWind(this.missionWind);
    const sh = this.ship;
    const dt = this.launched ? deltaTime : 0;
    if (this.tanker) this.tanker.x += this.tanker.vx * dt; // keeps cruising after the refuel
    if (this.missionPhase === 'refuel') {
      const t = this.tanker;
      const p = dockPoint(m, t);
      this.objective.x = p.x;
      this.objective.y = p.y;
      const flying = this.objective.controlShip === sh;
      const dock = canDock(m, t, {
        x: sh.x, y: sh.y, vx: sh.velocity.x, vy: sh.velocity.y,
      });
      this.docked = flying && dock.ok;
      this.dockProgress = stepDock(this.dockProgress, this.docked, dt, m);
      if (this.docked && Math.random() < dt * 8) vibrate([15]);
      if (this.dockProgress >= 1) this.finishMissionActivity('REFUELED', 'Checkpoint saved · now deliver it');
    } else if (this.missionPhase === 'drop') {
      this.updateCrates(dt);
      if (this.objective.controlShip === sh) {
        const alt = MISSION_SURFACE_Y - sh.y - this.halfLen(sh);
        const i = dropZoneFor(m, this.zones, sh.x, alt);
        if (i >= 0) {
          const z = this.zones[i];
          z.state = 'falling';
          // a crash from here on resumes above this outpost (+1s)
          this.missionCheckpoint = { x: z.x, y: MISSION_SURFACE_Y - 2600, phase: 'drop' };
          this.checkpointTime = this.missionTime;
          this.crates.push({
            x: sh.x, y: sh.y + 10, vx: sh.velocity.x * 0.6, vy: Math.max(0, sh.velocity.y) * 0.5, zone: z, spin: 0,
          });
          vibrate([40]);
        }
      }
      this.updateDropObjective();
      if (this.zones.every((z) => z.state === 'delivered' || z.state === 'missed') && !this.crates.length) {
        const got = this.zones.filter((z) => z.state === 'delivered').length;
        this.finishMissionActivity(`${got}/${this.zones.length} SUPPLIES DELIVERED`, 'Checkpoint saved · now land at base');
      }
    } else if (this.missionPhase === 'land' && this.objective.name === m.zoneName && this.objective.controlShip === sh) {
      this.objective.y = MISSION_SURFACE_Y - this.halfLen(sh); // sprite may have loaded since
      if (Math.abs(sh.x - this.objective.x) < CAPTURE_HALF_PX && Math.abs(sh.y - this.objective.y) < CAPTURE_HALF_PX
        && sh.rotation > 220 && sh.rotation < 320) {
        const game = this;
        const tx = this.objective.x;
        const ty = this.objective.y;
        sh.removeEventListener('update');
        sh.addEventListener('update', function settle(sdt) {
          if (this.landAt(tx, ty, sdt)) {
            this.removeEventListener('update');
            game.onMissionTouchdown();
          }
        });
        this.objective.controlShip = null;
        this.objective.text = '';
        this.objective.type = 'animation';
        this.catchFlash = { x: tx, y: ty, at: performance.now() };
        this.fx.dustPuff(sh.x, MISSION_SURFACE_Y - 4);
        this.descentAlerts = { 40: false, 30: false, 20: false };
        this.invertPromptTimer = 0;
      }
    }
  }

  // Mars supply crates: fall, drift with the wind, land in or out of the zone.
  updateCrates(dt) {
    const m = this.mission;
    const g = 800 * m.gravity;
    this.crates = this.crates.filter((c) => {
      c.vy += g * dt;
      c.vx += this.missionWind * 0.7 * dt;
      c.vx -= c.vx * 0.5 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.spin += c.vx * 0.002;
      if (c.y < MISSION_SURFACE_Y - 14) return true;
      const result = crateResult(m, c.zone.x, c.x);
      c.zone.state = result;
      this.fx.dustPuff(c.x, MISSION_SURFACE_Y - 4, 6);
      if (result === 'delivered') {
        this.checkpointText = 'SUPPLIES DELIVERED';
        this.checkpointSub = '';
        vibrate([60, 40, 120]);
      } else {
        this.penaltyMs += m.missPenaltyMs;
        this.checkpointText = `CRATE MISSED · +${m.missPenaltyMs / 1000}s`;
        this.checkpointSub = 'The wind carries it, so drop a little upwind';
        vibrate([200]);
      }
      this.splitText = '';
      this.checkpointTextTimer = 2200;
      track('mission_crate', { result });
      return false;
    });
  }

  // A landing: save local bests and medal, submit normal runs to the global
  // board (daily runs stay on this device), then show the win screen once the
  // landing moment has played.
  handleWin() {
    this.wonAt = performance.now();
    const { wonAt } = this;
    vibrate([100, 50, 100, 50, 600]);
    stopAllSounds();
    playSound('victory');
    const baseTime = this.missionTime + this.penaltyMs;
    const racedGhost = this.ghost && ghostsEnabled() ? this.ghost : null;
    track('run_win', {
      final_ms: Math.round(baseTime),
      penalty_ms: Math.round(this.penaltyMs),
      death_count: deathCount,
      ghost: racedGhost ? racedGhost.source : 'none',
      ghost_beaten: racedGhost ? Number(baseTime < racedGhost.time) : 0,
      daily: this.daily ? this.daily.id : 'none',
      mission: this.mission ? this.mission.id : 'earth',
      ship: this.mission ? this.shipType.id : 'starship',
    });
    // Taken now, before anything else moves; only kept for a personal best.
    const recording = this.daily || this.mission ? null : this.recorder.finish(this);

    // No forced ad after this win and a video is loaded: offer to take 1s off
    // before the time is saved or sent to the leaderboard (scores can't be
    // edited once sent).
    if (!shouldOfferWinReward()) {
      this.completeWin(baseTime, recording, WIN_SCREEN_DELAY_MS);
      return;
    }
    setTimeout(async () => {
      if (this.wonAt !== wonAt) return;
      track('ad_win_reward_offered');
      // eslint-disable-next-line no-use-before-define -- hoisted function, called long after load
      const earned = await offerWinReward(baseTime);
      if (this.wonAt !== wonAt) return;
      this.completeWin(earned ? Math.max(0, baseTime - 1000) : baseTime, recording, 0);
    }, WIN_SCREEN_DELAY_MS);
  }

  // Saves local bests and medal, submits normal runs to the global board
  // (daily runs stay on this device) and shows the win screen after `delay`.
  completeWin(finalTime, fullRecording, delay) {
    const { wonAt } = this;
    const playerName = submittableName(localStorage.getItem('starshipPlayerName') || 'Anonymous');
    const medal = medalFor(finalTime);
    const result = {
      time: finalTime, medal, daily: this.daily, playerName, unlocked: [],
      mission: this.mission, shipType: this.mission ? this.shipType : null,
    };
    // Landing a mission (Earth included, daily or not) can unlock the next
    // mission and new ship types.
    const gained = recordCleared(this.mission ? this.mission.id : 'earth');
    result.newMissions = gained.missions;
    result.newShips = gained.ships;
    gained.missions.forEach((m) => track('mission_unlocked', { mission: m.id }));
    gained.ships.forEach((t) => track('ship_unlocked', { ship: t.id }));
    // Shown after a beat, unless the player restarted in the meantime.
    const shown = new Promise((resolve) => {
      setTimeout(() => {
        if (this.wonAt !== wonAt) return;
        showWinScreen(result);
        resolve();
      }, delay);
    });

    if (this.mission) {
      const b = recordMissionTime(this.mission.id, finalTime);
      Object.assign(result, { prevBest: b.prevBest, isBest: b.isBest });
      track('mission_win', { mission: this.mission.id, ship: this.shipType.id, final_ms: Math.round(finalTime), is_best: Number(b.isBest) });
      return;
    }

    if (this.daily) {
      const d = recordDaily(finalTime, this.daily.day);
      Object.assign(result, { prevBest: d.prevBest, isBest: d.isBest });
      track('daily_win', { modifier: this.daily.id, final_ms: Math.round(finalTime), is_best: Number(d.isBest) });
      return;
    }

    result.prevBest = this.bestTime;
    result.isBest = this.bestTime === null || finalTime < this.bestTime;
    const recording = result.isBest ? fullRecording : null;
    if (result.isBest) {
      this.bestTime = finalTime;
      localStorage.setItem('bestTime', this.bestTime);
      if (recording) saveLocalGhost({ name: playerName, time: Math.round(finalTime), ...recording });
    }
    const prevMedal = bestMedal();
    if (recordMedal(medal).improved) {
      track('medal_earned', { medal });
      result.unlocked = newlyUnlocked(VARIANTS, prevMedal, medal);
      result.unlocked.forEach((v) => track('livery_unlocked', { item: v.id, medal: v.medal }));
    }

    submitScore(playerName, finalTime).then(async (scoreId) => {
      // Upload the path so others can race it (personal bests only).
      if (recording && typeof scoreId === 'string') submitGhost(scoreId, playerName, finalTime, recording);
      const scores = await getTopScores(10);
      this.topScores = scores;
      const isWR = scores.length > 0
        && scores[0].name.toLowerCase() === playerName.toLowerCase()
        && Math.round(scores[0].time) === Math.round(finalTime);
      if (isWR && this.wonAt === wonAt) {
        this.confetti = spawnConfetti();
        vibrate([100, 50, 100, 50, 100, 50, 100, 50, 800]);
        playSound('worldrecord');
      }
      await shown;
      winBoardReady(isWR);
    });
  }

  updateCamera(deltaTime) {
    // smooth camera follow, the same at any frame rate, never losing the
    // vehicle off the screen (see camera.js)
    if (this.catchCam && (performance.now() > this.catchCam.until || this.crashHold)) this.catchCam = null;
    let focus = this.catchCam ? this.catchCam.target : this.ship;
    if (this.mission && !this.catchCam) {
      // low over Moon/Mars ground: look a bit ahead, down at the surface
      const alt = MISSION_SURFACE_Y - focus.y;
      const lift = Math.max(0, Math.min(1, (1600 - alt) / 1200)) * window.innerHeight * 0.12;
      if (lift > 0) focus = { x: focus.x, y: focus.y + lift, velocity: focus.velocity };
    }
    const next = followCamera(this.Camera, focus, window.innerWidth, window.innerHeight, deltaTime, this.Camera.smoothing);
    this.Camera.x = next.x;
    this.Camera.y = next.y;
    // camera shake (based on the ships velocity)
    if (this.started && !this.crashHold) {
      const averageVelocity = Math.floor(Math.abs(this.ship.velocity.x + this.ship.velocity.y) / 2);
      const SHAKE_CONSTANT = 0.037;
      this.Camera.x += Math.random() * averageVelocity * SHAKE_CONSTANT - (averageVelocity * SHAKE_CONSTANT) / 2;
      this.Camera.y += Math.random() * averageVelocity * SHAKE_CONSTANT - (averageVelocity * SHAKE_CONSTANT) / 2;
      if (!this.launched && this.objective.name === 'space' && (this.input.KeyW || this.input.ArrowUp || this.input.Space || this.input.StickUp)) {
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
    this.padBillow = 0;
    let target = 1; // keyboard: full thrust
    const ja = this.input.joystickAngle;
    if (!(this.input.KeyW || this.input.Space) && Input.MouseDown && ja !== null && ja !== undefined
      && Number.isFinite(Input.x)) {
      // stick: flame follows the actual thrust (push and nose alignment)
      const jd = ((ja - this.ship.rotation + 540) % 360) - 180;
      target = Math.max(0.3, stickThrust(jd, Input.stickPush));
    }
    [this.shipFull, this.shipTop, this.shipBottom].forEach((sh) => {
      const want = engineFiring && sh === this.objective.controlShip ? target : 0;
      const cur = this.throttles.get(sh) || 0;
      const throttle = cur + (want - cur) * Math.min(1, deltaTime * (want > cur ? 10 : 14));
      this.throttles.set(sh, throttle);
      if (throttle < 0.3 || !this.launched) return;
      const air = this.airAt(sh.y);
      const back = (sh.rotation + 180) * PI_ON_180;
      const kind = this.plumeKind(sh);
      const { len, D } = plumeSize(sh, kind, throttle, air);
      // billowing smoke along the tail of the plume, only low in the atmosphere
      const low = Math.max(0, Math.min(1, (air - 0.55) / 0.35));
      if (low > 0 && Math.random() < deltaTime * 20 * low * throttle) {
        const at = sh.image.width * 0.48 + len * (0.35 + Math.random() * 0.65);
        this.fx.exhaustSmoke(sh.x + Math.cos(back) * at, sh.y + Math.sin(back) * at, back, low, D / 40);
      }
      const ny = sh.y + Math.sin(back) * (sh.image.width * 0.48 + len);
      const groundY = PAD_FLOOR_Y;
      if (!this.mission && ny > groundY - 400) {
        // plume tail near the pad: feed the steam cloud (capped in PadFx)
        this.padBillow = Math.max(this.padBillow, throttle * Math.min(1, (ny - (groundY - 400)) / 300));
      }
    });
  }

  // Plume style per vehicle (see PLUME_KIND in effects.js).
  plumeKind(sh) {
    if (sh === this.shipBottom) return 'booster';
    if (sh === this.shipTop) return 'ship';
    return 'full';
  }

  formatTime(ms) {
    const totalSecs = ms / 1000;
    const m = Math.floor(totalSecs / 60);
    const s = (totalSecs % 60).toFixed(2).padStart(5, '0');
    return `${m}:${s}`;
  }

  // Landing target: one steady ring. White while you line up, green when a
  // catch would happen now. No pulse, glow or moving brackets: those redrew
  // big soft strokes every frame right when the landing needs smooth frames.
  renderLandingRing() {
    const cf = this.catchFlash;
    if (cf) {
      const k = (performance.now() - cf.at) / 800;
      if (k >= 1) this.catchFlash = null;
      else {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.beginPath();
        ctx.arc(cf.x + this.Camera.x, cf.y + this.Camera.y, 90 * (1 + 0.7 * k), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(80,255,140,${1 - k})`;
        ctx.lineWidth = 6 * (1 - k) + 1;
        ctx.stroke();
        ctx.restore();
      }
    }
    if ((this.objective.name !== 'landing pad' && this.objective.name !== 'landing zone') || !this.objective.controlShip || this.crashHold) return;
    const x = this.objective.x + this.Camera.x;
    const y = this.objective.y + this.Camera.y;
    const r = 90;
    if (x < -r * 2 || x > window.innerWidth + r * 2 || y < -r * 2 || y > window.innerHeight + r * 2) return;
    const posOk = Math.abs(this.ship.x - this.objective.x) < CAPTURE_HALF_PX
      && Math.abs(this.ship.y - this.objective.y) < CAPTURE_HALF_PX;
    const tilt = Math.round(tiltOff(this.ship.rotation));
    const inside = posOk && this.ship.rotation > 220 && this.ship.rotation < 320;
    const color = inside ? 'rgb(80,255,140)' : 'rgba(255,255,255,0.85)';
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.stroke();
    if (posOk) {
      hudShadow();
      ctx.font = font(hudPx(16), 'bold');
      ctx.textAlign = 'center';
      ctx.fillStyle = color;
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
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, end, !clockwise);
    // dark edge under the arc (a blurred shadow costs a frame on iPhone)
    ctx.strokeStyle = `rgba(0, 0, 0, ${0.45 * alpha})`;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 200, 80, ${alpha})`;
    ctx.lineWidth = 6;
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
  // Earth: gradient sky, sun, far clouds, the green ground, stars and the Earth.
  renderEarthBackdrop(view, now) {
    renderSky(ctx, window.innerWidth, window.innerHeight, view.y);
    let scale;
    renderSun(ctx, window.innerWidth, window.innerHeight, view.y);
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
      // one unit-radius gradient, made once and scaled into place (a new
      // gradient every frame is slow in Safari's canvas)
      if (!atmosGradUnit) {
        atmosGradUnit = ctx.createRadialGradient(0, 0, 0.88, 0, 0, 1.28);
        atmosGradUnit.addColorStop(0, 'rgba(100, 180, 255, 0.55)');
        atmosGradUnit.addColorStop(0.45, 'rgba(60, 140, 255, 0.22)');
        atmosGradUnit.addColorStop(1, 'rgba(20, 80, 200, 0)');
      }
      ctx.save();
      ctx.translate(earthCX, earthCY);
      ctx.scale(earthR, earthR);
      ctx.globalAlpha = atmosAlpha;
      ctx.fillStyle = atmosGradUnit;
      ctx.beginPath();
      ctx.arc(0, 0, atmosOuter / earthR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // Earth
      ctx.drawImage(Images.earth, earthX, earthY, earthW, earthW);
    }
    // }
  }

  // Timer, objective, telemetry, arrow and centred alerts.
  renderHud(now) {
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
    // Keep the top HUD below the notch / Dynamic Island and clear of the
    // side insets in landscape.
    const safe = safeArea();
    const safeTop = safe.top;
    const safeLeft = safe.left;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hudShadow();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    let bigText = '';
    if (this.started) {
      if (!this.launched) bigText = `${this.mission ? 'Descent' : 'Launch'} in T${((performance.now() - this.launchTime) / 1000).toFixed(2)}`;
      else if (this.won) bigText = `Mission Success! ${this.formatTime(this.missionTime + this.penaltyMs)}`;
    } else {
      const go = this.mission ? `start the ${this.mission.short} descent` : 'launch';
      bigText = inputMode === 'touch' ? `Push the stick up to ${go}` : `Press Space or ↑ to ${go}`;
    }

    // timer, best time and rank (top center) — always visible
    const timeCx = Math.floor(W / 2);
    const timeStr = this.formatTime(this.missionTime);
    const timerY = safeTop + Math.round(timerPx * 1.25);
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
    if (this.mission) {
      // Mission: its own local best and a label instead of the global rank line.
      const mBest = missionBest(this.mission.id);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(`${this.mission.short} best ${mBest !== null ? this.formatTime(mBest) : '--:--.--'}`, timeCx, centerY);
      centerY += Math.round(smallPx * 1.3);
      ctx.font = font(smallPx, 'bold');
      ctx.fillStyle = this.mission.id === 'mars' ? '#ffb38a' : '#d8dcff';
      ctx.fillText(`${this.mission.name.toUpperCase()} · ${this.shipType.name}`, timeCx, centerY);
    } else if (this.daily) {
      // Daily: its own local best and a label instead of the global rank line.
      const dBest = dailyBest(this.daily.day);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(dBest !== null ? `Daily best ${this.formatTime(dBest)}` : 'Daily best --:--.--', timeCx, centerY);
      centerY += Math.round(smallPx * 1.3);
      ctx.font = font(smallPx, 'bold');
      ctx.fillStyle = '#7fe3ff';
      ctx.fillText(`DAILY · ${this.daily.name} (${this.daily.desc})`, timeCx, centerY);
    } else {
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
    let telemetry = `ALT ${Math.abs(this.ship.y / 200).toFixed(1)} km · ROT ${rot}°`;
    if (this.mission) {
      const alt = Math.max(0, MISSION_SURFACE_Y - this.ship.y - this.halfLen(this.ship)) / 200;
      telemetry = `ALT ${alt.toFixed(1)} km · ROT ${rot}°`;
      if (this.mission.wind) {
        const w = Math.round(this.missionWind / 10);
        telemetry += ` · WIND ${w < 0 ? '←' : '→'} ${Math.abs(w)}`;
      }
    }
    const lineH = Math.round(bodyPx * 1.35);
    const blockTop = narrow ? centerY + Math.round(bodyPx * 0.9) : safeTop + Math.round(bodyPx * 0.6);
    const blockLines = this.objective.text ? [this.objective.text, telemetry] : [telemetry];
    ctx.textAlign = 'left';
    ctx.font = font(bodyPx, 'bold');
    const blockW = Math.max(...blockLines.map((l) => ctx.measureText(l).width));
    drawPill(4 + safeLeft, blockTop, blockW + 16, lineH * blockLines.length + 8);
    blockLines.forEach((line, i) => {
      ctx.font = font(bodyPx, i === 0 && this.objective.text ? 'bold' : '');
      ctx.fillStyle = i === 0 && this.objective.text ? '#ffffff' : 'rgba(225,240,255,0.95)';
      ctx.fillText(line, 12 + safeLeft, blockTop + 4 + lineH * (i + 1) - Math.round(lineH * 0.28));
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
    // While the crash toast is up, move these alerts below it so the two
    // don't overlap (the toast sits at a fixed spot near the top).
    const toastEl = document.getElementById('crash-toast');
    if (toastEl && toastEl.style.display !== 'none') {
      alertY = Math.max(alertY, toastEl.getBoundingClientRect().bottom + alertPx * 1.6);
    }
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
      const banner = this.checkpointText === 'BOOSTER CAUGHT' || this.checkpointText.startsWith('TOUCHDOWN')
        || /REFUELED|DELIVERED/.test(this.checkpointText);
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
    // Moon fuel transfer
    if (this.mission && this.missionPhase === 'refuel' && this.dockProgress > 0 && !this.crashHold) {
      const pct = Math.floor(this.dockProgress * 100);
      // below the ship: the tanker is above it
      drawAlert([
        [`FUEL TRANSFER ${pct}%`, font(alertPx, 'bold'), this.docked ? '#7dffb0' : '#ffcf7a'],
        [this.docked ? 'Hold steady…' : 'Drifted off – match the tanker', font(bodyPx + 2, 'bold'), 'rgba(255,255,255,0.85)'],
      ], W / 2, Math.max(alertY, H * 0.74), 1, 1);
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
          this.renderFlipArrow(joystickCenter.x, joystickCenter.y, stickDrawRadius() + 14, alpha);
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
  }

  Render() {
    // reset the canvas transform matrix (undo any transformations/rotations)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const now = performance.now();
    const view = this.catchCam ? this.catchCam.target : this.ship; // what the camera is on
    if (this.mission) {
      // Moon/Mars: their own sky, ground and landing pad
      renderMissionBackdrop(ctx, {
        mission: this.mission,
        Camera: this.Camera,
        W: window.innerWidth,
        H: window.innerHeight,
        viewY: view.y,
        now,
        starField: this.starField,
        hudBottom: this.hudBottom,
        earthImg: Images.earth,
      });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else {
      this.renderEarthBackdrop(view, now);
    }
    // Ghost (drawn first so the player's own ship is on top) {
    this.renderGhost();
    // }
    // Moon tanker / Mars outposts and crates (behind the player's ship) {
    if (this.mission) {
      renderMissionObjects(ctx, {
        mission: this.mission,
        Camera: this.Camera,
        W: window.innerWidth,
        H: window.innerHeight,
        now,
        tanker: this.missionPhase === 'refuel' || this.tanker ? this.tanker : null,
        dock: this.missionPhase === 'refuel' ? { progress: this.dockProgress, docked: this.docked } : null,
        zones: this.zones,
        baseShip: sprite('shipTop') || Images.shipTop,
      });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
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
      if (throttle > 0.03) drawExhaust(ctx, this.Camera, sh, throttle, this.airAt(sh.y), now, this.plumeKind(sh), this.mission ? MISSION_SURFACE_Y : PAD_FLOOR_Y);
    });
    if (!this.mission) this.padFx.render(ctx, this.Camera, window.innerWidth, window.innerHeight);
    this.fx.render(ctx, this.Camera, window.innerWidth, window.innerHeight);
    if (this.mission) {
      // Mars dust storm in front of the ship
      renderMissionForeground(ctx, {
        mission: this.mission, Camera: this.Camera, W: window.innerWidth, H: window.innerHeight, wind: this.missionWind, now, crates: this.crates,
      });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else {
      // near clouds pass in front of the vehicle (speed cue)
      this.clouds.render(ctx, this.Camera, window.innerWidth, window.innerHeight, this.ship.y, true);
    }
    // }
    // UI (hidden behind the start menu, which has its own title) {
    if (!startMenuOpen()) this.renderHud(now);
    // }
    // First-run tutorial
    if (!startMenuOpen()) this.renderTutorial();
    // Render the joystick
    renderJoystick(this);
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
  t.className = 'game-toast';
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

// Players report offensive leaderboard names by email (App Store guideline 1.2).
const REPORT_EMAIL = 'subotix.llc@gmail.com';
function openReportEmail(name) {
  const subject = encodeURIComponent('Report a leaderboard name');
  const body = encodeURIComponent(`Callsign: ${name}\nReason: `);
  const a = document.createElement('a');
  a.href = `mailto:${REPORT_EMAIL}?subject=${subject}&body=${body}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// Build a leaderboard row with textContent so player names can never inject HTML.
// Names go through moderation; tapping someone else's name offers to hide it
// on this device (shows as their "Pilot ####" alias from then on).
// A small flag icon (inline SVG, so it looks the same on every device).
const FLAG_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 1.5v13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M3.8 2.2h8.7l-2.2 3.3 2.2 3.3H3.8z" fill="currentColor"/></svg>';

function fillScoreRow(tr, rank, entry, playerName = '') {
  const shown = displayCallsign(entry.name);
  const isMe = entry.name.toLowerCase() === String(playerName).toLowerCase();
  let nameCell = null;
  [rank, shown, formatTime(entry.time), entry.flights ?? 1].forEach((value, col) => {
    const td = document.createElement('td');
    td.textContent = String(value);
    if (col === 1) nameCell = td;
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
  // Report flag at the end of every other player's row (App Store guideline 1.2).
  const flagCell = document.createElement('td');
  flagCell.className = 'report-cell';
  if (!isMe) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'report-flag';
    btn.title = 'Report this name';
    btn.setAttribute('aria-label', `Report ${shown}`);
    btn.innerHTML = FLAG_SVG;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      // eslint-disable-next-line no-alert
      if (!window.confirm(`Report "${shown}" as offensive? It will be hidden on this device, and an email to ${REPORT_EMAIL} opens so you can send the report.`)) return;
      hideCallsign(entry.name);
      if (nameCell) {
        nameCell.textContent = aliasFor(entry.name);
        nameCell.title = '';
        nameCell.style.cursor = '';
      }
      btn.classList.add('reported');
      btn.disabled = true;
      track('callsign_reported');
      openReportEmail(entry.name);
    });
    flagCell.appendChild(btn);
  }
  tr.appendChild(flagCell);
}

let activeGame = null; // the Game, once created (menus are wired before it exists)

// --- Leaderboard views (pause menu + win screen) ---
const PERIOD_TABS = [['today', 'Today'], ['week', 'Week'], ['all', 'All-time']];
let boardPeriod = 'all'; // last tab picked, shared by both views
let boardRequest = 0; // newest board render wins

function savedName() {
  return localStorage.getItem('starshipPlayerName') || '';
}

function sameName(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function renderBoardTabs(container, onPick) {
  container.replaceChildren(...PERIOD_TABS.map(([period, label]) => {
    const b = document.createElement('button');
    b.className = `board-tab${period === boardPeriod ? ' active' : ''}`;
    b.textContent = label;
    b.addEventListener('click', () => {
      if (period === boardPeriod) return;
      boardPeriod = period;
      track('board_tab', { period });
      renderBoardTabs(container, onPick);
      onPick(period);
    });
    return b;
  }));
}

// Fill a leaderboard table for `boardPeriod`: the top rows plus the player's
// own row (with neighbours) even when they're outside the top. Returns the
// fetched board, or null if a newer render replaced this one.
async function renderBoard(bodyId, statusId, top) {
  boardRequest += 1;
  const request = boardRequest;
  const period = boardPeriod;
  const body = document.getElementById(bodyId);
  const status = document.getElementById(statusId);
  status.textContent = 'Loading scores…';
  body.replaceChildren();
  const board = await getBoard(period);
  const playerName = savedName();
  const me = submittableName(playerName);
  const idx = board.rows.findIndex((r) => sameName(r.name, me));
  const shown = compactRows(board.rows, idx, top, 1);
  const flights = await withFlights(shown.filter((r) => !r.gap).map((r) => r.entry));
  if (request !== boardRequest) return null;
  if (!board.rows.length) {
    status.textContent = {
      today: 'No landings today yet — be the first!',
      week: 'No landings this week yet — be the first!',
    }[period] || 'No scores yet — be the first!';
    return board;
  }
  status.textContent = '';
  let f = 0;
  shown.forEach((r) => {
    const tr = document.createElement('tr');
    if (r.gap) {
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'board-gap';
      td.textContent = '···';
      tr.appendChild(td);
    } else {
      if (sameName(r.entry.name, me)) tr.classList.add('highlight');
      fillScoreRow(tr, r.rank, flights[f], playerName);
      f += 1;
    }
    body.appendChild(tr);
  });
  if (period === 'all' && idx >= 0) window._shareRank = idx + 1; // share text
  return board;
}

// --- Win screen ---
let winResult = null; // the result handed to showWinScreen (see Game.handleWin)

function $(id) { return document.getElementById(id); }

// --- Bundle 6: in-context monetization ---------------------------------------
let devForceOffers = false; // dev-only (see window.__monet); never set in production

// Store offers on the win screen: "Remove ads · <price>" for players who still
// have ads, and a Hangar button while any paid livery is still locked. Only in
// the app (the stores sell them); prices are the store's localized strings.
function lockedPaidVariants() {
  return VARIANTS.filter((v) => v.product && !isUnlocked(v));
}

function updateWinShop() {
  const btn = $('win-shop-btn');
  if (!btn) return;
  const force = import.meta.env?.DEV && devForceOffers;
  const locked = lockedPaidVariants();
  if (!(force || purchasesSupported()) || !locked.length) { btn.style.display = 'none'; return; }
  const price = locked.map((v) => getPrice(v.product)).find(Boolean);
  btn.textContent = price ? `Hangar · liveries from ${price}` : 'Hangar · new liveries';
  if (btn.style.display === 'none') track('hangar_offer_shown', { placement: 'win', price_known: Number(Boolean(price)) });
  btn.style.display = '';
}

function updateWinNoAds() {
  updateWinShop();
  const link = $('win-noads-btn');
  if (!link) return;
  const force = import.meta.env?.DEV && devForceOffers;
  const show = force || purchasesSupported();
  if (!show || isAdsRemoved()) { link.style.display = 'none'; return; }
  if (!link.disabled) link.textContent = removeAdsLabel(getPrice(REMOVE_ADS), ' · ');
  if (link.style.display === 'none') track('remove_ads_offer_shown', { placement: 'win', price_known: Number(Boolean(getPrice(REMOVE_ADS))) });
  link.style.display = '';
}

async function buyRemoveAdsFromWin() {
  const link = $('win-noads-btn');
  if (link.disabled || isAdsRemoved()) return;
  track('remove_ads_offer_click', { placement: 'win' });
  link.disabled = true;
  link.textContent = 'Opening store…';
  const message = await purchaseRemoveAds().catch(() => 'Something went wrong with the purchase. Please try again.');
  link.disabled = false;
  if (message) showToast(message, 4000);
  if (isAdsRemoved()) showToast('Ads removed. Thank you!', 3000);
  updateWinNoAds();
}

// Waits up to `ms` for remove-ads ownership (the store confirms a purchase a
// moment after the order call returns).
function waitForAdsRemoved(ms) {
  return new Promise((resolve) => {
    if (isAdsRemoved()) { resolve(true); return; }
    let off = null;
    const timer = setTimeout(() => { off?.(); resolve(isAdsRemoved()); }, ms);
    off = onOwnershipChange(() => {
      if (!isAdsRemoved()) return;
      clearTimeout(timer);
      off();
      resolve(true);
    });
  });
}

// Optional win reward: watch a rewarded video to take 1 second off this run.
// Resolves true only if the video was watched to the end.
function offerWinReward(baseTime) {
  return new Promise((resolve) => {
    const ov = $('overlay-winad');
    const watch = $('winad-watch-btn');
    const skip = $('winad-skip-btn');
    $('winad-text').textContent = `Watch a short video and your time becomes ${formatTime(baseTime - 1000)} instead of ${formatTime(baseTime)}, on the leaderboard too.`;
    touchMouseReleased();
    stopThrust();
    let done = false;
    const armedAt = performance.now() + 500; // ignore taps carried over from flying
    const finish = (earned) => {
      if (done) return;
      done = true;
      watch.onclick = null;
      skip.onclick = null;
      ov.style.display = 'none';
      resolve(earned);
    };
    skip.onclick = () => {
      if (performance.now() < armedAt) return;
      track('ad_win_reward_declined');
      finish(false);
    };
    watch.onclick = async () => {
      if (performance.now() < armedAt) return;
      watch.onclick = null;
      skip.onclick = null;
      ov.style.display = 'none';
      adPlaying = true;
      let earned = false;
      try { earned = (await showRewardedAd()) === true; } catch { earned = false; }
      adPlaying = false;
      previousFrame = 0;
      track(earned ? 'ad_win_reward_earned' : 'ad_win_reward_missed');
      if (earned) showToast('1 second taken off', 2500);
      finish(earned);
    };
    ov.style.display = 'flex';
  });
}

// Pre-ad screen, shown right before an interstitial. Resolves 'purchased'
// (skip the ad; ads are now off for good via the ownership flag) or
// 'continue' (play the interstitial). No close button, no countdown; taps in
// the first moment are ignored so a double tap on the win screen can't land.
const PREADS_ARM_MS = 500;
function showPreAdScreen(prevRect) {
  return new Promise((resolve) => {
    const ov = $('overlay-preads');
    const buy = $('preads-buy-btn');
    const cont = $('preads-continue-btn');
    const msg = $('preads-msg');
    const priceKnown = () => Number(Boolean(getPrice(REMOVE_ADS)));
    let busy = false;
    let done = false;
    let offOwnership = null;
    const label = () => { if (!busy) buy.textContent = removeAdsLabel(getPrice(REMOVE_ADS)); };

    const finish = (choice) => {
      if (done) return;
      done = true;
      offOwnership?.();
      buy.onclick = null;
      cont.onclick = null;
      ov.style.display = 'none';
      resolve(choice);
    };
    const purchased = () => {
      if (done) return;
      track('preads_purchase', { price_known: priceKnown() });
      showToast('Ads removed. Thank you!', 3000);
      finish('purchased');
    };
    // Price can arrive late; a purchase can also complete from elsewhere.
    offOwnership = onOwnershipChange(() => {
      if (isAdsRemoved()) purchased();
      else label();
    });

    busy = false;
    buy.disabled = false;
    cont.disabled = false;
    msg.textContent = '';
    label();
    touchMouseReleased();
    stopThrust();

    // Put the buttons on the half of the screen away from the tap that got
    // us here, then make sure neither button covers that spot.
    const h = window.innerHeight;
    const prevMid = prevRect ? prevRect.top + prevRect.height / 2 : h;
    const setPos = (top) => {
      ov.classList.toggle('at-top', top);
      ov.classList.toggle('at-bottom', !top);
    };
    setPos(prevMid > h / 2);
    ov.style.display = 'flex';
    const hits = (el) => {
      if (!prevRect) return false;
      const r = el.getBoundingClientRect();
      return r.left < prevRect.right && r.right > prevRect.left && r.top < prevRect.bottom && r.bottom > prevRect.top;
    };
    if (hits(buy) || hits(cont)) setPos(!ov.classList.contains('at-top'));
    const armedAt = performance.now() + PREADS_ARM_MS;
    track('preads_offer_shown', { price_known: priceKnown() });

    buy.onclick = async () => {
      if (busy || done || performance.now() < armedAt) return;
      busy = true;
      buy.disabled = true;
      cont.disabled = true;
      msg.textContent = '';
      buy.textContent = 'Opening store…';
      let message = null;
      try { message = await purchaseRemoveAds(); } catch { message = 'Something went wrong with the purchase. Please try again.'; }
      if (!message && !isAdsRemoved()) await waitForAdsRemoved(4000);
      if (done) return;
      if (isAdsRemoved()) { purchased(); return; }
      busy = false;
      buy.disabled = false;
      cont.disabled = false;
      label();
      track('preads_purchase_failed', { reason: message ? 'error' : 'cancelled', price_known: priceKnown() });
      msg.textContent = message || 'Purchase not completed.';
    };
    cont.onclick = () => {
      if (busy || done || performance.now() < armedAt) return;
      track('preads_continue', { price_known: priceKnown() });
      finish('continue');
    };
  });
}

function signedSeconds(ms) {
  return `${ms < 0 ? '−' : '+'}${(Math.abs(ms) / 1000).toFixed(2)}s`;
}

// One line comparing the run with the player's previous best.
function deltaLine(r) {
  if (r.prevBest === null || r.prevBest === undefined) {
    if (r.mission) return { text: `First ${r.mission.short} landing!`, best: true };
    return { text: r.daily ? 'First daily landing today!' : 'First landing · new best!', best: true };
  }
  if (r.isBest) return { text: `New best! ${signedSeconds(r.time - r.prevBest)}`, best: true };
  return { text: `${signedSeconds(r.time - r.prevBest)} vs best ${formatTime(r.prevBest)}`, best: false };
}

// Rank + gap to the next place for the current tab, then the table.
async function refreshWinBoard() {
  const r = winResult;
  if (!r || r.daily || r.mission) return;
  const board = await renderBoard('scoreboard-body', 'scoreboard-status', 5);
  if (!board || winResult !== r) return;
  const sum = rankSummary(board.rows, r.playerName, r.time);
  const where = { today: 'today', week: 'this week', all: 'all-time' }[boardPeriod];
  const rankEl = $('win-rank');
  const gapEl = $('win-gap');
  if (!sum.rank) {
    rankEl.textContent = 'Rank unavailable';
    gapEl.textContent = 'Offline? Your time is saved on this device.';
  } else if (board.truncated && !sum.onBoard && sum.rank > board.rows.length) {
    rankEl.textContent = `Outside the top ${board.rows.length} ${where}`;
    gapEl.textContent = '';
  } else {
    rankEl.textContent = `#${sum.rank} of ${sum.total} ${where}`;
    gapEl.textContent = sum.ahead
      ? `${(sum.ahead.gapMs / 1000).toFixed(2)}s behind #${sum.ahead.rank} ${displayCallsign(sum.ahead.name)}`
      : 'Top of the board!';
  }
}

function showWinScreen(r) {
  winResult = r;
  window._shareRank = null;
  $('wr-banner').style.display = 'none';
  if (r.mission) $('win-mode').textContent = `${r.mission.name} · ${r.shipType.name}`;
  else $('win-mode').textContent = r.daily ? `Daily challenge · ${r.daily.name} (${r.daily.desc})` : 'Booster and ship caught';
  $('win-mode').classList.toggle('daily', Boolean(r.daily || r.mission));
  $('win-time').textContent = formatTime(r.time);
  const delta = deltaLine(r);
  $('win-delta').textContent = delta.text;
  $('win-delta').classList.toggle('best', delta.best);

  const info = MEDAL_INFO[r.medal];
  const medalEl = $('win-medal');
  medalEl.replaceChildren();
  const icon = document.createElement('span');
  icon.className = 'win-medal-icon';
  icon.textContent = r.mission ? '' : info.icon;
  const label = document.createElement('span');
  label.textContent = r.mission ? 'Landed' : info.label;
  label.style.color = r.mission ? '#ffffff' : info.colour;
  medalEl.append(icon, label);
  // Next medal up, and whether it still unlocks a livery.
  const next = r.mission ? null : nextMedal(r.time);
  let nextText = '';
  if (next) {
    const livery = !r.daily && VARIANTS.some((v) => v.medal === next.medal && !isUnlocked(v));
    nextText = `${(next.gapMs / 1000).toFixed(2)}s faster for ${MEDAL_INFO[next.medal].label}${livery ? ' · unlocks a livery' : ''}`;
  }
  $('win-next').textContent = nextText;

  const liveryBtn = $('win-livery-btn');
  if (r.unlocked.length) {
    liveryBtn.textContent = `New livery unlocked: ${r.unlocked.map((v) => v.name).join(', ')} · equip in Hangar`;
    liveryBtn.style.display = '';
  } else {
    liveryBtn.style.display = 'none';
  }
  // New missions and ship types this landing unlocked
  const gains = [
    ...(r.newMissions || []).map((m) => m.name),
    ...(r.newShips || []).map((t) => `${t.name} ship`),
  ];
  const unlockEl = $('win-unlock');
  if (unlockEl) {
    unlockEl.textContent = gains.length ? `Unlocked: ${gains.join(' · ')}` : '';
    unlockEl.style.display = gains.length ? '' : 'none';
  }
  const missionBtn = $('win-mission-btn');
  const nextM = nextMission(r.mission ? r.mission.id : 'earth');
  if (missionBtn) {
    missionBtn.style.display = nextM ? '' : 'none';
    if (nextM) missionBtn.textContent = nextM.id === 'earth' ? 'Back to Earth' : `Next: ${nextM.name}`;
    missionBtn.dataset.mission = nextM ? nextM.id : '';
  }

  updateWinNoAds();

  $('win-daily-btn').textContent = r.daily ? 'Normal run' : 'Daily';
  $('win-board').style.display = r.daily || r.mission ? 'none' : '';
  if (r.mission) {
    $('win-rank').textContent = `${r.mission.short} best ${formatTime(r.isBest ? r.time : r.prevBest)}`;
    $('win-gap').textContent = 'Mission times stay on this device, not on the global board.';
  } else if (r.daily) {
    $('win-rank').textContent = `Daily best ${formatTime(r.isBest ? r.time : r.prevBest)}`;
    $('win-gap').textContent = 'Daily runs stay on this device — not on the global board.';
  } else {
    $('win-rank').textContent = 'Rank …';
    $('win-gap').textContent = '';
    $('scoreboard-status').textContent = 'Submitting…';
    $('scoreboard-body').replaceChildren();
    renderBoardTabs($('win-tabs'), () => refreshWinBoard());
  }
  $('overlay-scoreboard').style.display = 'flex';
}

// Called once the score is submitted (normal runs).
function winBoardReady(isWorldRecord) {
  if (!winResult) return; // already left the win screen
  $('wr-banner').style.display = isWorldRecord ? 'block' : 'none';
  refreshWinBoard();
}

function hideScoreboard() {
  $('overlay-scoreboard').style.display = 'none';
}

// --- Start menu ---
// What the game opens on. The live pad shows through the middle; Launch is
// the Earth run, the cards start Moon / Mars / the daily, the tools open the
// leaderboard, ship picker, Hangar and How to play.
let menuReturn = 'pause'; // where the Missions menu / Hangar go back to
let nameReturnToStart = false; // the callsign screen goes back to the start menu

function startMenuOpen() {
  const el = document.getElementById('overlay-start');
  if (el && el.style.display !== 'none') return true;
  // The callsign screen on its way to the start menu shows the same backdrop.
  const nm = document.getElementById('overlay-name');
  return Boolean(nameReturnToStart && nm && nm.style.display !== 'none');
}

function refreshStartMenu() {
  $('start-pilot-name').textContent = displayCallsign(savedName() || 'Pilot');
  const best = parseFloat(localStorage.getItem('bestTime'));
  $('start-launch-sub').textContent = best > 0
    ? `Earth orbit · your best ${formatTime(best)}`
    : 'Earth orbit · global leaderboard';
  const current = activeGame?.mission?.id || (activeGame?.daily ? 'daily' : 'earth');
  ['moon', 'mars'].forEach((id) => {
    const m = missionById(id);
    const btn = $(`start-${id}-btn`);
    const unlocked = isMissionUnlocked(id);
    btn.classList.toggle('locked', !unlocked);
    btn.classList.toggle('current', current === id);
    const b = missionBest(id);
    const kind = id === 'moon' ? 'Fuel run' : 'Supply drop';
    let sub = kind;
    if (!unlocked) sub = id === 'moon' ? 'Land on Earth to unlock' : 'Finish the Moon to unlock';
    else if (b !== null) sub = `${kind} · ${formatTime(b)}`;
    $(`start-${id}-sub`).textContent = sub;
    btn.setAttribute('aria-label', unlocked ? m.name : `${m.name}, locked. ${m.lockedHint}`);
  });
  const d = dailyFor();
  $('start-daily-day').textContent = String(Number(d.day.slice(8, 10)));
  const db = dailyBest(d.day);
  $('start-daily-sub').textContent = db !== null ? `${d.name} · ${formatTime(db)}` : d.name;
  $('start-daily-btn').classList.toggle('current', current === 'daily');
}

function showStartMenu() {
  $('start-main').style.display = '';
  $('start-board').style.display = 'none';
  refreshStartMenu();
  $('overlay-start').style.display = 'flex';
  document.body.classList.add('start-open');
  track('start_menu_open');
}

function hideStartMenu() {
  $('overlay-start').style.display = 'none';
  document.body.classList.remove('start-open');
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
  // Continue stays off until there is a callsign: no silent "Pilot" default.
  const syncPlay = () => { playBtn.disabled = !nameInput.value.trim(); };
  nameInput.addEventListener('input', () => { showNameError(''); syncPlay(); });

  function confirmName() {
    const name = nameInput.value.trim();
    if (!name) {
      showNameError('Pick a callsign to continue.');
      nameInput.focus();
      return;
    }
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
    if (nameReturnToStart) {
      nameReturnToStart = false;
      showStartMenu();
    }
  }

  playBtn.addEventListener('click', confirmName);
  nameInput.addEventListener('keydown', (e) => { if (e.code === 'Enter') confirmName(); });

  // Play Again wired up in the game load listener below

  // Every open starts on the callsign screen, then the start menu. A
  // returning player finds their callsign filled in (one tap on Continue);
  // a new player gets an empty, focused field.
  const saved = localStorage.getItem('starshipPlayerName');
  const prompt = document.getElementById('name-prompt');
  nameReturnToStart = true;
  if (saved && checkCallsign(saved).ok) {
    nameInput.value = saved;
    if (prompt) prompt.textContent = 'Welcome back. Keep your callsign or change it.';
  } else {
    nameInput.value = '';
    // A callsign saved before moderation that is no longer allowed.
    if (saved) showNameError('Your callsign isn\'t allowed any more. Please pick a new one.');
    nameInput.focus();
  }
  syncPlay();
  nameOverlay.style.display = 'flex';
});

// --- Burger / pause menu setup ---
window.addEventListener('load', () => {
  const pauseOverlay = document.getElementById('overlay-pause');
  const burgerBtn = document.getElementById('burger-btn');
  const resumeBtn = document.getElementById('pause-resume-btn');
  const restartBtn = document.getElementById('pause-restart-btn');
  const usernameBtn = document.getElementById('pause-username-btn');
  const noAdsBtn = document.getElementById('pause-noads-btn');
  const restoreBtn = document.getElementById('pause-restore-btn');
  const hangarBtn = document.getElementById('pause-hangar-btn');
  const dailyBtn = document.getElementById('pause-daily-btn');
  const missionsBtn = document.getElementById('pause-missions-btn');
  missionsBtn.addEventListener('click', () => {
    pauseOverlay.style.display = 'none';
    openMissionsMenu();
  });
  initMissionsMenu({
    current: () => activeGame?.mission?.id || 'earth',
    formatTime,
    baseShip: () => sprite('shipTop') || Images.shipTop,
    onPick: (id) => {
      if (!activeGame) return;
      menuReturn = 'pause';
      if ((activeGame.mission?.id || 'earth') === id && !activeGame.daily) activeGame.restartRun('mission_menu');
      else activeGame.setMission(id);
    },
    // a new ship mid-mission: restart that mission with it
    onClose: (shipChanged) => {
      if (menuReturn === 'start') {
        menuReturn = 'pause';
        showStartMenu();
      } else if (shipChanged && activeGame?.mission) activeGame.restartRun('ship_change');
      else openPauseMenu();
    },
  });

  // Daily challenge entry: names today's modifier and the local best.
  function updateDailyBtn() {
    const m = activeGame?.mission;
    missionsBtn.textContent = m ? `${m.name} · change` : 'Missions & ships';
    if (activeGame?.daily) {
      dailyBtn.textContent = 'Leave daily challenge';
      return;
    }
    const d = dailyFor();
    const best = dailyBest(d.day);
    dailyBtn.textContent = `Daily challenge: ${d.name}${best !== null ? ` · ${formatTime(best)}` : ''}`;
  }
  dailyBtn.addEventListener('click', () => {
    if (!activeGame) return;
    pauseOverlay.style.display = 'none';
    activeGame.setDaily(!activeGame.daily);
  });

  function updateNoAdsBtn() {
    if (isAdsRemoved()) {
      noAdsBtn.textContent = 'Ads removed ✓';
      noAdsBtn.disabled = true;
      noAdsBtn.style.opacity = '0.5';
    } else {
      noAdsBtn.textContent = removeAdsLabel(getPrice(REMOVE_ADS), ' · ');
      noAdsBtn.disabled = false;
      noAdsBtn.style.opacity = '';
    }
  }
  updateNoAdsBtn();

  const pauseBoard = () => renderBoard('pause-scoreboard-body', 'pause-scoreboard-status', 10);

  function openPauseMenu() {
    track('leaderboard_open');
    updateDailyBtn();
    renderBoardTabs(document.getElementById('pause-tabs'), pauseBoard);
    pauseOverlay.style.display = 'flex';
    pauseBoard();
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
  document.getElementById('pause-close-x').addEventListener('click', () => {
    pauseOverlay.style.display = 'none';
  });

  // restart wired after game is created — see below
  window._pauseRestartBtn = restartBtn;

  usernameBtn.addEventListener('click', () => {
    pauseOverlay.style.display = 'none';
    const nameInput = document.getElementById('player-name-input');
    nameInput.value = localStorage.getItem('starshipPlayerName') || '';
    nameInput.dispatchEvent(new Event('input'));
    const nameError = document.getElementById('name-error');
    nameError.textContent = '';
    nameError.style.display = 'none';
    nameReturnToStart = false;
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

  // "Restore purchases" (the App Store requires one wherever purchases are
  // sold). Only in the app; the web build has nothing to restore.
  if (purchasesSupported()) {
    restoreBtn.style.display = '';
    restoreBtn.addEventListener('click', async () => {
      if (restoreBtn.disabled) return;
      restoreBtn.disabled = true;
      restoreBtn.textContent = 'Restoring…';
      const message = await restorePurchases().catch(() => 'Something went wrong with the purchase. Please try again.');
      restoreBtn.disabled = false;
      restoreBtn.textContent = 'Restore purchases';
      if (message) showToast(message, 4000);
      updateNoAdsBtn();
    });
  }

  initHangar({
    showToast,
    // back to the screen it was opened from
    onClose: (from) => {
      if (from === 'win') document.getElementById('overlay-scoreboard').style.display = 'flex';
      else if (from === 'start') showStartMenu();
      else openPauseMenu();
    },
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
    updateWinNoAds();
    updateAnalyticsDefaults();
  });
  updateAnalyticsDefaults();
  track('game_open');
});

// Initialise AdMob (interstitial + rewarded; no banner). No-op in the browser.
initAdMob();

// start game on load
window.addEventListener('load', () => {
  // fit the canvas to the window
  function fillScreen() {
    dpr = canvasDpr();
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
  activeGame = game;
  // dev-only test hook (screenshots); stripped from production builds
  if (import.meta.env?.DEV) { window.__game = game; window.__input = Input; } // eslint-disable-line no-underscore-dangle
  if (import.meta.env?.DEV) {
    // Screenshot hooks for Bundle 6: stub a localized price, open the pre-ad
    // screen, and force the win-screen remove-ads link on the web.
    window.__monet = { // eslint-disable-line no-underscore-dangle
      setPrice: (price) => __setDevPrice(REMOVE_ADS, price),
      preAd: (rect = null) => showPreAdScreen(rect),
      forceOffers: (on = true) => { devForceOffers = on; updateWinNoAds(); },
    };
  }
  // Re-skin when the player equips something, or when ownership changes (a
  // refund reverts to the default skin).
  onCosmeticsChange(() => game.applyCosmetics());
  onOwnershipChange(() => game.applyCosmetics());

  // Leaving the win screen to fly (Fly again / daily switch): counts the win
  // for the ad caps and may show an interstitial (skipped for ad-free users).
  // `from` is the tapped button, so the pre-ad screen keeps its buttons away
  // from that spot.
  let leaving = false;
  async function leaveWinScreen(next, from) {
    if (leaving) return;
    leaving = true;
    const fromRect = from?.getBoundingClientRect?.() || null;
    hideScoreboard();
    winResult = null;
    recordWin();
    // Interstitials are capped (adpolicy.js) and come from a preloaded ad, so
    // there is no waiting spinner. The pre-ad screen appears only when one
    // would actually play now, which also rules out the web and buyers.
    if (shouldShowInterstitial() && !isAdsRemoved()) {
      const choice = await showPreAdScreen(fromRect);
      if (choice === 'continue' && !isAdsRemoved()) {
        adPlaying = true;
        const shown = await showInterstitialAd().catch(() => false);
        adPlaying = false;
        if (shown) recordWinAd();
      }
    }
    leaving = false;
    previousFrame = 0;
    next();
  }
  // Fly again: quick restart in the same mode (normal or daily).
  document.getElementById('close-scoreboard-btn').addEventListener('click', (e) => {
    leaveWinScreen(() => game.restartRun('play_again'), e.currentTarget);
  });
  // Start menu buttons
  const toMenu = (source) => {
    game.restartRun(source, { autoLaunch: false }); // back on the pad, waiting
    showStartMenu();
  };
  document.getElementById('start-launch-btn').addEventListener('click', () => {
    hideStartMenu();
    track('start_menu_launch', { mode: 'earth' });
    if (game.mission || game.daily) game.setMission('earth');
    else game.restartRun('start_menu');
  });
  ['moon', 'mars'].forEach((id) => {
    document.getElementById(`start-${id}-btn`).addEventListener('click', () => {
      if (!isMissionUnlocked(id)) { showToast(missionById(id).lockedHint, 2500); return; }
      hideStartMenu();
      track('start_menu_launch', { mode: id });
      if (game.mission?.id === id) game.restartRun('start_menu');
      else game.setMission(id);
    });
  });
  document.getElementById('start-daily-btn').addEventListener('click', () => {
    hideStartMenu();
    track('start_menu_launch', { mode: 'daily' });
    if (game.daily) game.restartRun('start_menu');
    else game.setDaily(true);
  });
  const startBoard = () => renderBoard('start-board-body', 'start-board-status', 10);
  document.getElementById('start-board-btn').addEventListener('click', () => {
    document.getElementById('start-main').style.display = 'none';
    document.getElementById('start-board').style.display = '';
    renderBoardTabs(document.getElementById('start-tabs'), startBoard);
    startBoard();
    track('leaderboard_open', { from: 'start' });
  });
  document.getElementById('start-board-back').addEventListener('click', () => {
    document.getElementById('start-board').style.display = 'none';
    document.getElementById('start-main').style.display = '';
  });
  document.getElementById('start-ships-btn').addEventListener('click', () => {
    hideStartMenu();
    menuReturn = 'start';
    openMissionsMenu();
  });
  document.getElementById('start-hangar-btn').addEventListener('click', () => {
    hideStartMenu();
    openHangar('start');
  });
  document.getElementById('start-pilot-btn').addEventListener('click', () => {
    hideStartMenu();
    nameReturnToStart = true;
    const nameInput = document.getElementById('player-name-input');
    nameInput.value = localStorage.getItem('starshipPlayerName') || '';
    nameInput.dispatchEvent(new Event('input'));
    document.getElementById('name-error').style.display = 'none';
    document.getElementById('overlay-name').style.display = 'flex';
    nameInput.focus();
  });
  document.getElementById('pause-menu-btn').addEventListener('click', () => {
    document.getElementById('overlay-pause').style.display = 'none';
    toMenu('main_menu');
  });
  document.getElementById('win-menu-btn').addEventListener('click', (e) => {
    leaveWinScreen(() => toMenu('win_menu'), e.currentTarget);
  });

  // Next mission (Moon after Earth, Mars after the Moon, then back to Earth).
  document.getElementById('win-mission-btn').addEventListener('click', (e) => {
    const id = e.currentTarget.dataset.mission;
    if (!id) return;
    leaveWinScreen(() => game.setMission(id), e.currentTarget);
  });
  // Switch between the daily challenge and normal runs.
  document.getElementById('win-daily-btn').addEventListener('click', (e) => {
    leaveWinScreen(() => game.setDaily(!game.daily), e.currentTarget);
  });
  // Optional in-context remove-ads link on the win screen.
  document.getElementById('win-noads-btn').addEventListener('click', buyRemoveAdsFromWin);
  // Hangar offer on the win screen. Back returns here.
  document.getElementById('win-shop-btn').addEventListener('click', () => {
    track('hangar_offer_click', { placement: 'win' });
    hideScoreboard();
    openHangar('win', lockedPaidVariants()[0] || null);
  });
  // Remove-ads offer on the checkpoint toast after a crash.
  document.getElementById('crash-noads-btn').addEventListener('click', async () => {
    const btn = document.getElementById('crash-noads-btn');
    if (btn.disabled || isAdsRemoved()) return;
    track('remove_ads_offer_click', { placement: 'crash' });
    hideCrashToast();
    const message = await purchaseRemoveAds().catch(() => 'Something went wrong with the purchase. Please try again.');
    if (message) showToast(message, 4000);
    if (isAdsRemoved()) showToast('Ads removed. Thank you!', 3000);
  });
  // A livery just unlocked by a medal: open the Hangar on it. Back returns here.
  document.getElementById('win-livery-btn').addEventListener('click', () => {
    hideScoreboard();
    openHangar('win', winResult?.unlocked?.[0] || null);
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
      if (overlayVisible()) {
        stopThrust(); // a menu opened mid-burn: the loop below stops, so end the engine sound here
        // The world is paused behind menus, but the start menu frames the
        // launch site (the camera would otherwise stay wherever it was, at
        // first load the top-left corner, so the pad sat off to the side).
        if (startMenuOpen()) game.frameForMenu();
      } else {
        // update (pass in `deltaTime`: the time in seconds since the last frame, restricted by an upper bound of 100ms)
        game.Update(Math.min(currentFrame - previousFrame, MAX_FRAME) / 1000);
        // a phone that can't keep up gets a lighter canvas (see renderscale.js)
        if (previousFrame > 0 && noteFrame(currentFrame - previousFrame, currentFrame)) fillScreen();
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
