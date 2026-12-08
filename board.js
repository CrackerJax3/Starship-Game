// Pure leaderboard shaping, shared by leaderboard.js and the win screen.

export const PERIODS = ['today', 'week', 'all'];

// Start of the period in epoch ms. "today" is the player's local midnight,
// "week" is a rolling 7 days; "all" has no cutoff (0).
export function periodStart(period, now = new Date()) {
  if (period === 'today') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  if (period === 'week') return now.getTime() - 7 * 24 * 3600 * 1000;
  return 0;
}

// Rows -> one row per player (case-insensitive), their fastest, fastest first.
// Rows: { name, time, createdAt? }. `since` drops rows older than the cutoff
// (rows without createdAt only count for all-time).
export function bestPerPlayer(rows, since = 0) {
  const best = new Map();
  (rows || []).forEach((r) => {
    if (!r || !r.name || !Number.isFinite(r.time)) return;
    if (since > 0 && !(Number.isFinite(r.createdAt) && r.createdAt >= since)) return;
    const key = r.name.toLowerCase();
    const cur = best.get(key);
    if (!cur || r.time < cur.time) best.set(key, r);
  });
  return Array.from(best.values()).sort((a, b) => a.time - b.time);
}

// Where the player stands on a sorted, de-duplicated board.
// If the player's row isn't there (offline, submit failed, daily...), the run
// time is placed hypothetically. Returns
// { rank, total, ahead: { rank, name, time, gapMs } | null, onBoard }.
export function rankSummary(rows, playerName, myTime) {
  const list = Array.isArray(rows) ? rows : [];
  const me = String(playerName || '').toLowerCase();
  let idx = me ? list.findIndex((r) => r.name.toLowerCase() === me) : -1;
  const onBoard = idx >= 0;
  if (!onBoard) {
    if (!Number.isFinite(myTime)) return { rank: null, total: list.length, ahead: null, onBoard };
    idx = list.filter((r) => r.time < myTime).length;
  }
  const myBest = onBoard ? list[idx].time : myTime;
  const total = onBoard ? list.length : list.length + 1;
  const prev = idx > 0 ? list[idx - 1] : null;
  return {
    rank: idx + 1,
    total,
    onBoard,
    ahead: prev ? { rank: idx, name: prev.name, time: prev.time, gapMs: myBest - prev.time } : null,
  };
}

// Compact table: the top `top` rows plus `radius` rows either side of the
// player. Returns [{ rank, entry } | { gap: true }] in order.
export function compactRows(rows, playerIdx, top = 3, radius = 1) {
  const list = Array.isArray(rows) ? rows : [];
  const keep = new Set();
  for (let i = 0; i < Math.min(top, list.length); i += 1) keep.add(i);
  if (playerIdx >= 0) {
    for (let i = playerIdx - radius; i <= playerIdx + radius; i += 1) {
      if (i >= 0 && i < list.length) keep.add(i);
    }
  }
  const out = [];
  let last = -1;
  Array.from(keep).sort((a, b) => a - b).forEach((i) => {
    if (i > last + 1) out.push({ gap: true });
    out.push({ rank: i + 1, entry: list[i] });
    last = i;
  });
  return out;
}
