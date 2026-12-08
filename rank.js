// In-flight leaderboard summary: the player's own rank plus the next time to
// beat, instead of drawing the whole Top 10 over the game.
//
// scores: leaderboard rows sorted fastest first ({ name, time } in ms), one
//         row per player (as getTopScores returns them).
// playerName: the saved callsign (matched case-insensitively).
// bestTime: the player's personal best in ms, or null/NaN if none.
//
// Returns { rank, target } where rank is the 1-based board position or null
// if the player isn't on the board, and target is { rank, time } for the
// place just ahead of them (null when they're #1 or the board is empty).
export function rankTarget(scores, playerName, bestTime) {
  const rows = Array.isArray(scores) ? scores : [];
  if (!rows.length) return { rank: null, target: null };
  const me = String(playerName || '').toLowerCase();
  const idx = me ? rows.findIndex((e) => String(e.name).toLowerCase() === me) : -1;
  if (idx >= 0) {
    return {
      rank: idx + 1,
      target: idx > 0 ? { rank: idx, time: rows[idx - 1].time } : null,
    };
  }
  // Not on the board: aim for the slowest place that is still ahead of the
  // player's own best (or the last place if they have no time yet).
  const best = Number.isFinite(bestTime) ? bestTime : Infinity;
  const ahead = rows.filter((e) => e.time < best).length;
  if (ahead === 0) return { rank: null, target: null };
  return { rank: null, target: { rank: ahead, time: rows[ahead - 1].time } };
}

// One short HUD line for the above, e.g. "#5 · beat 1:20.10 for #4".
export function rankLine(info, formatTime) {
  if (!info) return '';
  const { rank, target } = info;
  if (rank === 1) return '#1 · World record';
  if (rank && target) return `#${rank} · beat ${formatTime(target.time)} for #${target.rank}`;
  if (target) return `Beat ${formatTime(target.time)} for #${target.rank}`;
  return '';
}
