// Medals from par times. Pure logic plus a tiny localStorage wrapper so the
// best medal ever earned (normal runs only) survives restarts.
//
// Starting thresholds from game-feedback.md item 6; tune after real data.
// Times are the final time in ms, penalties included.
export const PAR = { gold: 70000, silver: 90000 };
export const MEDALS = ['gold', 'silver', 'bronze']; // best first
export const MEDAL_INFO = {
  gold: { label: 'Gold', icon: '🥇', colour: '#ffd700' },
  silver: { label: 'Silver', icon: '🥈', colour: '#d8dee6' },
  bronze: { label: 'Bronze', icon: '🥉', colour: '#e0995a' },
};
const BEST_KEY = 'bestMedal';

// Any completed landing earns at least bronze.
export function medalFor(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (ms < PAR.gold) return 'gold';
  if (ms < PAR.silver) return 'silver';
  return 'bronze';
}

// Higher is better; null/unknown is 0.
export function medalScore(medal) {
  const i = MEDALS.indexOf(medal);
  return i < 0 ? 0 : MEDALS.length - i;
}

export function atLeast(medal, required) {
  return medalScore(medal) >= medalScore(required) && medalScore(required) > 0;
}

// The next medal up and how much faster (ms) the run needed to be for it.
export function nextMedal(ms) {
  const m = medalFor(ms);
  if (m === 'bronze') return { medal: 'silver', gapMs: ms - PAR.silver + 1 };
  if (m === 'silver') return { medal: 'gold', gapMs: ms - PAR.gold + 1 };
  return null;
}

function store(storage) {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function bestMedal(storage) {
  try {
    const v = store(storage)?.getItem(BEST_KEY);
    return MEDALS.includes(v) ? v : null;
  } catch { return null; }
}

// Save the medal if it beats the stored one. Returns { best, improved }.
export function recordMedal(medal, storage) {
  const prev = bestMedal(storage);
  if (medalScore(medal) <= medalScore(prev)) return { best: prev, improved: false };
  try { store(storage)?.setItem(BEST_KEY, medal); } catch { /* ignore */ }
  return { best: medal, improved: true };
}

// Items gated by a medal ({ medal: 'silver' | 'gold', ... }) that the step
// from `prev` to `next` best medal unlocks (e.g. liveries in cosmetics.js).
export function newlyUnlocked(items, prev, next) {
  return (items || []).filter((it) => it?.medal && atLeast(next, it.medal) && !atLeast(prev, it.medal));
}
