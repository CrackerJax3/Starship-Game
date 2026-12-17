// Holiday season: Dec 1 through Jan 6, in the player's own time zone. Holiday
// liveries and the Christmas tree by the pad only exist in that window.
export function isHolidaySeason(now = new Date()) {
  const m = now.getMonth();
  const d = now.getDate();
  return m === 11 || (m === 0 && d <= 6);
}
