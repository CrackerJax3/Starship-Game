// ─── Sound manager ────────────────────────────────────────────────────────────

// Audio lives in public/sounds/. Vite copies public/ to the build root, so the
// built game (web dist/ and the Android app, webDir "dist") serves it at
// ./sounds/. If the raw repository is served instead of the build (this is
// what made the web version silent: every ./sounds/ request was a 404), the
// files are at ./public/sounds/, so fall back to that once.
const SOUND_DIRS = ['./sounds/', './public/sounds/'];

function load(file, { loop = false, volume = 1 } = {}) {
  const audio = new Audio(SOUND_DIRS[0] + file);
  let dir = 0;
  audio.addEventListener('error', () => {
    if (dir + 1 >= SOUND_DIRS.length) return;
    dir += 1;
    audio.src = SOUND_DIRS[dir] + file;
    audio.load();
  });
  audio.preload = 'auto';
  audio.loop = loop;
  audio.volume = volume;
  return audio;
}

const SFX = {
  explosion:   load('explosion.wav',    { volume: 0.85 }),
  starlink:    load('starlink.wav',     { volume: 0.35 }),
  victory:     load('victory.wav',      { volume: 0.9  }),
  worldrecord: load('worldrecord.mp3',  { volume: 1.0  }),
};

// ─── Thrust — Web Audio API so gain can exceed 1.0 ────────────────────────────
let _audioCtx = null;
let _thrustSource = null;
let _thrustGain = null;
let _thrustBuffer = null;
const THRUST_GAIN = 6.0;

function _getAudioCtx() {
  if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return _audioCtx;
}

// Try each sound directory in turn; resolves with the first 200 response.
function fetchSound(file, dirs = SOUND_DIRS) {
  if (!dirs.length) return Promise.reject(new Error(`sound not found: ${file}`));
  return fetch(dirs[0] + file)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .catch(() => fetchSound(file, dirs.slice(1)));
}

fetchSound('thrust.mp3')
  .then(buf => _getAudioCtx().decodeAudioData(buf))
  .then(decoded => { _thrustBuffer = decoded; })
  .catch(e => console.warn('Thrust audio unavailable:', e));

// ─── Audio unlock (mobile requires a user gesture before any sound plays) ─────
let _unlocked = false;
function _unlock() {
  if (_unlocked) return;
  _unlocked = true;
  // Resume Web Audio context (suspended by default on mobile until gesture)
  const ctx = _getAudioCtx();
  if (ctx.state === 'suspended') ctx.resume();
  // Prime HTML Audio elements
  Object.values(SFX).forEach(s => {
    const vol = s.volume;
    s.volume = 0;
    const p = s.play();
    if (p) p.then(() => { s.pause(); s.currentTime = 0; s.volume = vol; }).catch(() => { s.volume = vol; });
  });
}
document.addEventListener('touchstart', _unlock, { once: true, passive: true });
document.addEventListener('mousedown',  _unlock, { once: true });

// One-shot: rewind and play
export function playSound(key) {
  const s = SFX[key];
  if (!s) return;
  s.currentTime = 0;
  s.play().catch(() => {});
}

// Looping thrust — Web Audio loop with gain > 1.0
let _thrusting = false;

export function setThrust(active) {
  if (active === _thrusting) return;
  _thrusting = active;
  if (active) {
    if (!_thrustBuffer) return;
    const ctx = _getAudioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    _thrustGain = ctx.createGain();
    _thrustGain.gain.value = THRUST_GAIN;
    _thrustGain.connect(ctx.destination);
    _thrustSource = ctx.createBufferSource();
    _thrustSource.buffer = _thrustBuffer;
    _thrustSource.loop = true;
    _thrustSource.connect(_thrustGain);
    _thrustSource.start(0);
  } else {
    if (_thrustSource) {
      try { _thrustSource.stop(); } catch {}
      _thrustSource.disconnect();
      _thrustSource = null;
    }
    if (_thrustGain) {
      _thrustGain.disconnect();
      _thrustGain = null;
    }
  }
}

// Stop all sounds except the one with the given key (e.g. keep explosion audible on crash)
export function stopAllExcept(key) {
  setThrust(false);
  Object.entries(SFX).forEach(([k, s]) => {
    if (k !== key) { s.pause(); s.currentTime = 0; }
  });
}

// Stop everything (e.g. on win or reset)
export function stopAllSounds() {
  setThrust(false);
  Object.values(SFX).forEach(s => { s.pause(); s.currentTime = 0; });
}

// Silence everything when the page/app goes to the background (Android home
// button, tab switch); otherwise the looping thrust can keep playing because
// the game loop, which would turn it off, stops running.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') stopAllSounds();
});
