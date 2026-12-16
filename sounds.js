// ─── Sound manager ────────────────────────────────────────────────────────────

// Audio lives in public/sounds/. Vite copies public/ to the build root, so the
// built game (web dist/ and the Android app, webDir "dist") serves it at
// ./sounds/. If the raw repository is served instead of the build (this is
// what made the web version silent: every ./sounds/ request was a 404), the
// files are at ./public/sounds/, so fall back to that once.
const SOUND_DIRS = ['./sounds/', './public/sounds/'];

// Every sound plays through one Web Audio context. On iOS this matters:
// - HTMLAudioElement.volume is read-only there, so the old "play at volume 0
//   to unlock" trick played every effect out loud (the stray Starlink beeps on
//   the launch pad and on the first tap of the pause button);
// - Web Audio and <audio> follow different silent-switch rules, which is why
//   the thrust loop was silent while the beeps still played.
// One context, one unlock path and one audio-session setting fixes both.
const SOUNDS = {
  explosion:   { file: 'explosion.wav',   volume: 0.85 },
  starlink:    { file: 'starlink.wav',    volume: 0.35 },
  victory:     { file: 'victory.wav',     volume: 0.9 },
  worldrecord: { file: 'worldrecord.mp3', volume: 1.0 },
  thrust:      { file: 'thrust.mp3',      volume: 6.0 }, // gain > 1 is why sound uses Web Audio
};

// Play game audio even when the ring/silent switch is on silent (iOS 17+ and
// Safari 16.4+). Without it iOS mutes Web Audio on silent.
try {
  if (typeof navigator !== 'undefined' && navigator.audioSession) navigator.audioSession.type = 'playback';
} catch { /* not supported */ }

const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);

let _ctx = null;
function ctx() {
  if (!_ctx && AudioCtx) {
    _ctx = new AudioCtx();
    _ctx.onstatechange = () => {
      // When iOS interrupts audio (ad, purchase sheet, call), drop the thrust
      // loop so it restarts cleanly, not twice, once audio runs again.
      if (!running()) { stopKey('thrust'); _thrustSource = null; }
      syncThrust();
    };
  }
  return _ctx;
}
const running = () => Boolean(_ctx && _ctx.state === 'running');

// Try each sound directory in turn; resolves with the first 200 response.
function fetchSound(file, dirs = SOUND_DIRS) {
  if (!dirs.length) return Promise.reject(new Error(`sound not found: ${file}`));
  return fetch(dirs[0] + file)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .catch(() => fetchSound(file, dirs.slice(1)));
}

// decodeAudioData in both its promise and callback forms (older WebKit).
function decode(c, data) {
  return new Promise((resolve, reject) => {
    const p = c.decodeAudioData(data, resolve, reject);
    if (p && typeof p.then === 'function') p.then(resolve, reject);
  });
}

const _buffers = {};
const _ready = AudioCtx
  ? Promise.all(Object.entries(SOUNDS).map(([key, { file }]) => fetchSound(file)
    .then((data) => decode(ctx(), data))
    .then((buf) => { _buffers[key] = buf; if (key === 'thrust') syncThrust(); })
    .catch((e) => console.warn(`Sound unavailable: ${file}`, e))))
  : Promise.resolve();

// ─── Unlock ───────────────────────────────────────────────────────────────────
// Mobile browsers start audio suspended until a user gesture. iOS only counts
// touchend/click (not touchstart), and it can suspend ("interrupt") audio again
// after an ad, the purchase sheet or the app going to the background, so this
// runs on every gesture while audio is not running. It plays nothing audible.
function unlock() {
  const c = ctx();
  if (!c || c.state === 'running') return;
  try {
    const p = c.resume();
    if (p && typeof p.catch === 'function') p.catch(() => {});
    // A one-sample silent buffer started inside the gesture completes the
    // unlock on older iOS versions.
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination);
    src.start(0);
  } catch { /* ignore */ }
}
if (typeof document !== 'undefined') {
  ['touchend', 'pointerup', 'mouseup', 'click', 'keydown'].forEach((type) => {
    document.addEventListener(type, unlock, { capture: true, passive: true });
  });
}

// ─── Playback ─────────────────────────────────────────────────────────────────
const _playing = new Map(); // key -> Set of active sources

function startSource(key, { loop = false } = {}) {
  const c = _ctx;
  const buf = _buffers[key];
  if (!c || !buf || !running()) return null;
  const gain = c.createGain();
  gain.gain.value = SOUNDS[key].volume;
  gain.connect(c.destination);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.loop = loop;
  src.connect(gain);
  const set = _playing.get(key) || new Set();
  _playing.set(key, set);
  set.add(src);
  src.onended = () => {
    set.delete(src);
    try { src.disconnect(); gain.disconnect(); } catch { /* ignore */ }
  };
  src.start(0);
  return src;
}

function stopKey(key) {
  const set = _playing.get(key);
  if (!set) return;
  set.forEach((src) => {
    try { src.stop(); } catch { /* already stopped */ }
  });
  set.clear();
}

// One-shot: restart the effect from the beginning.
export function playSound(key) {
  if (!SOUNDS[key] || key === 'thrust') return;
  stopKey(key);
  startSource(key);
}

// ─── Thrust loop ──────────────────────────────────────────────────────────────
// setThrust is called every frame with the wanted state. The loop starts as
// soon as it is wanted AND audio is unlocked AND the sound has loaded, so a
// slow load or a late unlock no longer leaves the engine silent.
let _wantThrust = false;
let _thrustSource = null;

function syncThrust() {
  if (_wantThrust && !_thrustSource) {
    _thrustSource = startSource('thrust', { loop: true });
  } else if (!_wantThrust && _thrustSource) {
    stopKey('thrust');
    _thrustSource = null;
  }
}

export function setThrust(active) {
  _wantThrust = Boolean(active);
  syncThrust();
}

// Stop all sounds except the one with the given key (e.g. keep explosion audible on crash)
export function stopAllExcept(key) {
  setThrust(false);
  Object.keys(SOUNDS).forEach((k) => { if (k !== key) stopKey(k); });
}

// Stop everything (e.g. on win or reset)
export function stopAllSounds() {
  setThrust(false);
  Object.keys(SOUNDS).forEach(stopKey);
}

// Silence everything when the page/app goes to the background (home button,
// tab switch); otherwise the looping thrust can keep playing because the game
// loop, which would turn it off, stops running.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopAllSounds();
  });
}

// For tests.
export const __soundsReady = () => _ready;
