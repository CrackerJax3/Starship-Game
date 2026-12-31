// One-line "why you crashed" text, computed from the state at impact.
// Pure (no DOM) so it can be unit-tested. Distances: 200 world px = 1 km,
// matching the ALT readout in the HUD.

export const PX_PER_KM = 200;
// Capture window used by the landing check in main.js.
export const CAPTURE_HALF_PX = 200;
export const CAPTURE_MAX_TILT = 50; // rotation must be inside 220–320°

// Degrees between `rotation` and upright (270), 0–180.
export function tiltOff(rotation) {
  return Math.abs(((((rotation - 270) % 360) + 540) % 360) - 180);
}

// state: { selfDestruct, phase (objective.name), target: {x, y}, ship: {x, y, rotation} }
export function crashReason(state) {
  const {
    selfDestruct = false, phase = '', target = null, ship = {},
  } = state || {};
  if (selfDestruct) return 'Self-destruct';
  const tilt = Math.round(tiltOff(ship.rotation || 0));
  const zone = phase === 'landing zone';
  if ((phase === 'landing pad' || zone) && target) {
    const dx = Math.abs((ship.x || 0) - target.x);
    const missRatio = dx / CAPTURE_HALF_PX;
    const tiltRatio = tilt / CAPTURE_MAX_TILT;
    if (missRatio >= 1 && missRatio >= tiltRatio) {
      return `Missed the ${zone ? 'landing zone' : 'tower'} by ${(dx / PX_PER_KM).toFixed(1)} km`;
    }
    if (tiltRatio >= 1) return `Too tilted: ${tilt}° off`;
    return zone ? 'Came in too fast to land' : 'Came in too fast to catch';
  }
  if (phase === 'space' || phase === 'correct position' || phase === 'lunar orbit') {
    if (tilt >= CAPTURE_MAX_TILT) return `Tipped over on ascent: ${tilt}° off`;
    return 'Fell back – hold thrust to climb';
  }
  if (phase === 'outpost') return 'Hit the ground – fly low, not into it';
  return 'Hit the ground';
}
