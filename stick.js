// Pure helpers for the on-screen stick's look (kept DOM-free for tests).

// Angle (radians, canvas convention: 0 = right, -PI/2 = up) for the small
// direction chevron on the knob. Points where the knob is pushed; when it's
// near the centre (idle or a tiny deflection) it points up, the thrust cue.
export function knobCueAngle(dx, dy, R, deadZone = 0.12) {
  if (!(R > 0) || !(Math.hypot(dx, dy) >= R * deadZone)) return -Math.PI / 2;
  return Math.atan2(dy, dx);
}

// Points of a small open chevron (">" shape rotated to `angle`) centred on
// (x, y), `size` px from tip to the back corners.
export function chevronPoints(x, y, angle, size) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const tip = { x: x + c * size * 0.5, y: y + s * size * 0.5 };
  const back = (side) => ({
    x: x - c * size * 0.5 - s * size * 0.55 * side,
    y: y - s * size * 0.5 + c * size * 0.55 * side,
  });
  return [back(-1), tip, back(1)];
}

// How much thrust the stick gives (0..1). The ship turns toward the stick and
// thrusts only along its nose, so thrust depends on how well the nose lines
// up with the stick (`diffDeg`, degrees between them): full within 15°,
// fading out by 40°, none beyond. A small push gives a gentle burn, a push
// past 60% of the stick gives full thrust (`push`, 0..1 of the stick radius).
export const ALIGN_FULL_DEG = 15;
export const ALIGN_ZERO_DEG = 40;
export const FULL_PUSH = 0.6;
export const MIN_POWER = 0.35;

export function stickThrust(diffDeg, push = 1) {
  const d = Math.abs(diffDeg);
  if (!Number.isFinite(d) || d >= ALIGN_ZERO_DEG) return 0;
  const align = d <= ALIGN_FULL_DEG ? 1 : 1 - (d - ALIGN_FULL_DEG) / (ALIGN_ZERO_DEG - ALIGN_FULL_DEG);
  const p = Number.isFinite(push) ? Math.max(0, Math.min(1, push)) : 1;
  const power = p >= FULL_PUSH ? 1 : MIN_POWER + (1 - MIN_POWER) * (p / FULL_PUSH);
  return align * power;
}
