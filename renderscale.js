// Backing-store scale for the game canvas. iPhones report a pixel ratio of 3,
// which makes every fill (smoke, steam, plume, sky) cost 2.25x what it does
// at 2; on a moving game the difference isn't visible, the dropped frames
// are. Capped at 2.
export const MAX_CANVAS_DPR = 2;

export function canvasDpr(ratio = (typeof window !== 'undefined' && window.devicePixelRatio) || 1) {
  return Math.min(ratio || 1, MAX_CANVAS_DPR);
}
