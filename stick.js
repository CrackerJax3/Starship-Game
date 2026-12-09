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
