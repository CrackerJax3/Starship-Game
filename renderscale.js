// Backing-store scale for the game canvas. iPhones report a pixel ratio of 3,
// which makes every fill (smoke, steam, plume, sky) cost 2.25x what it does
// at 2; on a moving game the difference isn't visible, the dropped frames
// are. Capped at 2.
export const MAX_CANVAS_DPR = 2;

export function canvasDpr(ratio = (typeof window !== 'undefined' && window.devicePixelRatio) || 1) {
  return Math.min(ratio || 1, MAX_CANVAS_DPR, currentScaleCap());
}

// ─── Adaptive scale ──────────────────────────────────────────────────────────
// Frame times are averaged over 1.5 s windows. If two windows in a row
// average slower than ~57 fps (about one frame in twenty dropped), the
// canvas drops to the next lower scale (2 -> 1.5 -> 1.25): slightly softer
// edges, far fewer pixels to fill per frame, so the phone catches up. It only
// ever steps down, so the picture never flickers between sizes, and the level
// is remembered so the next session starts where this one settled. The first
// seconds after start (images and sounds still decoding) don't count, and a
// pause or a trip to the background starts the measuring over.
export const SCALE_STEPS = [2, 1.5, 1.25];
export const SLOW_FRAME_MS = 17.5; // a window averaging above this is "slow" (~1 frame in 20 dropped)
export const WINDOW_MS = 1500;
export const SLOW_WINDOWS = 2; // slow windows in a row before stepping down
export const WARMUP_MS = 3000; // ignore frames this soon after the first one
const STORE_KEY = 'canvasScaleLevel';

function storedLevel() {
  try {
    const v = Number(globalThis.localStorage?.getItem(STORE_KEY));
    return Number.isInteger(v) && v > 0 && v < SCALE_STEPS.length ? v : 0;
  } catch { return 0; }
}
function storeLevel(v) {
  try { globalThis.localStorage?.setItem(STORE_KEY, String(v)); } catch { /* ignore */ }
}

let level = storedLevel();
let firstFrameAt = null;
let winSum = 0;
let winCount = 0;
let slowWindows = 0;

export function currentScaleCap() {
  return SCALE_STEPS[level];
}

// Call once per drawn frame with the time since the previous one (ms) and
// the current time (ms). Returns true when the scale was lowered and the
// canvas should be resized.
export function noteFrame(frameMs, now) {
  if (firstFrameAt === null) firstFrameAt = now;
  if (now - firstFrameAt < WARMUP_MS) return false;
  if (!(frameMs > 0) || frameMs > 250) { // paused, backgrounded
    winSum = 0; winCount = 0; slowWindows = 0;
    return false;
  }
  winSum += frameMs;
  winCount += 1;
  if (winSum < WINDOW_MS) return false;
  const slow = winSum / winCount > SLOW_FRAME_MS;
  winSum = 0; winCount = 0;
  slowWindows = slow ? slowWindows + 1 : 0;
  if (slowWindows < SLOW_WINDOWS || level >= SCALE_STEPS.length - 1) return false;
  level += 1;
  storeLevel(level);
  slowWindows = 0;
  return true;
}

export function resetAdaptiveScale() {
  level = 0; firstFrameAt = null; winSum = 0; winCount = 0; slowWindows = 0;
  storeLevel(0);
}
