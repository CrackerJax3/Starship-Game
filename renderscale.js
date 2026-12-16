// Backing-store scale for the game canvas. iPhones report a pixel ratio of 3,
// which makes every fill (smoke, steam, plume, sky) cost 2.25x what it does
// at 2; on a moving game the difference isn't visible, the dropped frames
// are. Capped at 2.
export const MAX_CANVAS_DPR = 2;

export function canvasDpr(ratio = (typeof window !== 'undefined' && window.devicePixelRatio) || 1) {
  return Math.min(ratio || 1, MAX_CANVAS_DPR, currentScaleCap());
}

// ─── Adaptive scale ──────────────────────────────────────────────────────────
// If the game keeps running slower than ~45 fps for a few seconds, drop the
// canvas to the next lower scale (2 -> 1.5). Slightly softer edges, ~44% fewer
// pixels to fill per frame, so the phone catches up. It only ever steps down,
// once per level, so the picture never flickers between sizes.
export const SCALE_STEPS = [2, 1.5];
export const SLOW_FRAME_MS = 22; // averaged frame time above this is "slow"
export const SLOW_FOR_MS = 2500; // ... for this long before stepping down

let level = 0;
let avg = 1000 / 60;
let slowSince = null;

export function currentScaleCap() {
  return SCALE_STEPS[level];
}

// Call once per drawn frame with the time since the previous one (ms) and
// the current time (ms). Returns true when the scale was lowered and the
// canvas should be resized.
export function noteFrame(frameMs, now) {
  if (!(frameMs > 0) || frameMs > 250) { slowSince = null; return false; } // paused, backgrounded
  avg += (frameMs - avg) * 0.05;
  if (avg <= SLOW_FRAME_MS) { slowSince = null; return false; }
  if (slowSince === null) { slowSince = now; return false; }
  if (now - slowSince < SLOW_FOR_MS || level >= SCALE_STEPS.length - 1) return false;
  level += 1;
  slowSince = null;
  avg = 1000 / 60;
  return true;
}

export function resetAdaptiveScale() {
  level = 0; avg = 1000 / 60; slowSince = null;
}
