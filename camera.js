// Camera follow. The camera eases toward centring the followed vehicle.
//
// It used to move a fixed 20% of the gap per frame. At 60 fps that trails a
// fast ship by ~120 px, but the trail grows as the frame rate drops (240 px
// at 30 fps, 480 px at 15 fps), so on a phone that was lagging, or in Low
// Power Mode, a fast Starship slid off the edge of a portrait screen and
// seemed to vanish. Now the ease is the same per second at any frame rate,
// and the vehicle is never allowed further from the centre than MAX_OFFSET
// of the screen, so it always stays in view.
export const FOLLOW_PER_FRAME_60 = 0.2;
export const MAX_OFFSET = 0.3; // of the screen's width / height, from the centre

export function followAlpha(dt, perFrame60 = FOLLOW_PER_FRAME_60) {
  if (!(dt > 0)) return 0;
  return 1 - (1 - perFrame60) ** (dt * 60);
}

// cam: { x, y } (world-to-screen offset: screenX = worldX + cam.x).
// Returns the new { x, y } with the target eased toward the centre and kept
// within MAX_OFFSET of it.
export function followCamera(cam, target, W, H, dt, perFrame60 = FOLLOW_PER_FRAME_60) {
  const a = followAlpha(dt, perFrame60);
  let x = cam.x + ((W / 2 - target.x) - cam.x) * a;
  let y = cam.y + ((H / 2 - target.y) - cam.y) * a;
  const maxX = W * MAX_OFFSET;
  const maxY = H * MAX_OFFSET;
  const offX = target.x + x - W / 2; // target's distance from the centre on screen
  const offY = target.y + y - H / 2;
  if (offX > maxX) x -= offX - maxX;
  else if (offX < -maxX) x -= offX + maxX;
  if (offY > maxY) y -= offY - maxY;
  else if (offY < -maxY) y -= offY + maxY;
  return { x, y };
}
