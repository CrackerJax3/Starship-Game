// ─── Sound manager ────────────────────────────────────────────────────────────

// Audio lives in public/sounds/. Vite copies public/ to the build root, so the
// built game (web dist/ and the Android/iOS apps, webDir "dist") serves it at
// ./sounds/. If the raw repository is served instead of the build (this is
// what made the web version silent: every ./sounds/ request was a 404), the
// files are at ./public/sounds/, so fall back to that once.
const SOUND_DIRS = ['./sounds/', './public/sounds/'];

// Every sound is an <audio> element. On iPhone this is what makes sound play:
// WebKit puts a page that only uses Web Audio in the "ambient" audio category,
// which the ring/silent switch mutes, so a Web Audio engine sound (build 8's
// thrust, and everything in build 10) was silent on a phone set to silent.
// Media elements use the playback category and play on silent.
//
// iOS ignores HTMLAudioElement.volume (it is read-only there), so:
// - the thrust loop, which needs to be louder than 1.0, uses thrust-loop.wav,
//   the engine sound with 6x gain baked in. It is PCM, not MP3: an MP3 carries
//   ~40 ms of encoder silence, which a looping <audio> plays as a gap every
//   3.2 s (the choppy engine in builds 13 to 15). The WAV is three seamless
//   copies with a 20 ms crossfade at each seam, so it loops without a break;
// - the first-tap unlock uses .muted, which iOS does honour. The old unlock
//   played every effect at "volume 0", which iOS played out loud (the stray
//   Starlink beeps on the launch pad and on the first tap of pause).
const SOUNDS = {
  explosion:   { file: 'explosion.wav',    volume: 0.85 },
  starlink:    { file: 'starlink.wav',     volume: 0.35 },
  victory:     { file: 'victory.wav',      volume: 0.9 },
  worldrecord: { file: 'worldrecord.mp3',  volume: 1.0 },
  thrust:      { file: 'thrust-loop.wav',  volume: 1.0, loop: true },
};

const hasAudio = typeof Audio !== 'undefined';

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
  try { audio.volume = volume; } catch { /* read-only on iOS */ }
  return audio;
}

const _el = {};
if (hasAudio) Object.entries(SOUNDS).forEach(([key, opts]) => { _el[key] = load(opts.file, opts); });

// Which sounds the game currently wants audible. The unlock below never
// pauses or mutes one of these.
const _wanted = new Set();

function play(key) {
  const a = _el[key];
  if (!a) return;
  a.muted = false;
  const p = a.play();
  if (p && typeof p.catch === 'function') p.catch(() => { /* blocked until a tap; unlock retries */ });
}

function stop(key) {
  const a = _el[key];
  if (!a) return;
  _wanted.delete(key);
  try { a.pause(); a.currentTime = 0; } catch { /* ignore */ }
}

// ─── Unlock ───────────────────────────────────────────────────────────────────
// Browsers that need a user gesture before audio (mobile Safari on the web)
// get one muted play of each sound inside the first taps. The app itself
// allows audio without a gesture, and the muted play makes no sound there.
let _unlocked = false;
function unlock() {
  if (_unlocked) return;
  _unlocked = true;
  Object.entries(_el).forEach(([key, a]) => {
    if (_wanted.has(key)) { play(key); return; }
    a.muted = true;
    const p = a.play();
    const done = () => {
      if (_wanted.has(key)) { a.muted = false; return; }
      try { a.pause(); a.currentTime = 0; } catch { /* ignore */ }
      a.muted = false;
    };
    if (p && typeof p.then === 'function') p.then(done, () => { a.muted = false; _unlocked = false; });
    else done();
  });
}
if (typeof document !== 'undefined') {
  ['touchend', 'pointerup', 'mouseup', 'click', 'keydown'].forEach((type) => {
    document.addEventListener(type, unlock, { capture: true, passive: true });
  });
}

// ─── Playback ─────────────────────────────────────────────────────────────────
// One-shot: restart the effect from the beginning.
export function playSound(key) {
  if (!SOUNDS[key] || key === 'thrust' || !_el[key]) return;
  const a = _el[key];
  try { a.pause(); a.currentTime = 0; } catch { /* ignore */ }
  _wanted.add(key);
  a.onended = () => _wanted.delete(key);
  play(key);
}

// ─── Thrust loop ──────────────────────────────────────────────────────────────
// setThrust is called every frame with the wanted state.
//
// On iPhone, play() and pause() on a media element are slow: each one starts
// or stops the app's audio session and goes through WebKit's media process,
// and that stalled a frame every time the player cut the engine or lit it
// again (the glitch in build 27). So once a flight's engine sound has started,
// the loop keeps running and a cut only mutes it; relighting unmutes it. Only
// stopThrust (crash, pause menu, ad, menu, app in background) really pauses it.
//
// With the joystick the engine fires only while the ship points within 20° of
// the stick, so the wanted state can flicker on and off from frame to frame;
// the engine keeps sounding for THRUST_RELEASE_MS after it was last wanted.
export const THRUST_RELEASE_MS = 180;
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let _thrustPending = false;
let _thrustOffSince = null;

// Engine off, loop still running silently: relighting is just an unmute.
function idleThrust() {
  const a = _el.thrust;
  _wanted.delete('thrust');
  _thrustOffSince = null;
  if (a && !a.paused) a.muted = true;
}

// End the engine sound for real (crash, pause menu, ad, app in background).
export function stopThrust() { stopThrustNow(); }

function stopThrustNow() {
  const a = _el.thrust;
  _wanted.delete('thrust');
  _thrustOffSince = null;
  if (a && !a.paused) { try { a.pause(); } catch { /* ignore */ } }
}

export function setThrust(active, now = nowMs()) {
  const a = _el.thrust;
  if (!a) return;
  if (active) {
    _thrustOffSince = null;
    _wanted.add('thrust');
    if (a.muted) a.muted = false;
    if (a.paused && !_thrustPending) {
      _thrustPending = true;
      const p = a.play();
      const settle = () => { _thrustPending = false; if (!_wanted.has('thrust')) idleThrust(); };
      if (p && typeof p.then === 'function') p.then(settle, settle);
      else settle();
    }
  } else if (_wanted.has('thrust')) {
    if (_thrustOffSince === null) _thrustOffSince = now;
    if (now - _thrustOffSince >= THRUST_RELEASE_MS) idleThrust();
  }
}

// Stop all sounds except the one with the given key (e.g. keep explosion audible on crash)
export function stopAllExcept(key) {
  stopThrustNow();
  Object.keys(SOUNDS).forEach((k) => { if (k !== key && k !== 'thrust') stop(k); });
}

// Stop everything (e.g. on win or reset)
export function stopAllSounds() {
  stopThrustNow();
  Object.keys(SOUNDS).forEach((k) => { if (k !== 'thrust') stop(k); });
}

// Silence everything when the page/app goes to the background (home button,
// tab switch); otherwise the looping thrust can keep playing because the game
// loop, which would turn it off, stops running.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopAllSounds();
  });
}
