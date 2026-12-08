// Pure ad / monetization rules (no DOM, no plugins) so they can be unit tested.
// admob.js, cosmetics.js and main.js feed in the live state.

// Interstitials (caps from the monetization branch): never on a player's first
// win, then every 2nd win, never within 3 minutes of another full-screen ad.
export const INTERSTITIAL_EVERY_N_WINS = 2;
export const INTERSTITIAL_MIN_GAP_MS = 3 * 60 * 1000;
// Bundle 6: until the player has 3 wins in this session, at most one
// interstitial per session (a short session never sees two).
export const SESSION_WINS_BEFORE_MORE = 3;
export const SESSION_EARLY_MAX = 1;

// Rewarded videos: never right after another full-screen ad.
export const REWARDED_MIN_GAP_MS = 60 * 1000;

// winCount: lifetime wins (this one included); sessionWins: wins this app
// session (this one included); sessionInterstitials: interstitials already
// shown this session; msSinceLastAd: time since the last full-screen ad closed.
export function interstitialAllowed({
  winCount, sessionWins, sessionInterstitials, msSinceLastAd,
}) {
  if (!(winCount >= INTERSTITIAL_EVERY_N_WINS)) return false;
  if (winCount % INTERSTITIAL_EVERY_N_WINS !== 0) return false;
  if (!(msSinceLastAd >= INTERSTITIAL_MIN_GAP_MS)) return false;
  if (sessionWins < SESSION_WINS_BEFORE_MORE && sessionInterstitials >= SESSION_EARLY_MAX) return false;
  return true;
}

export function rewardedGapOk(msSinceLastAd) {
  return msSinceLastAd >= REWARDED_MIN_GAP_MS;
}

// Label for the remove-ads offer. The price is the store's localized string
// (e.g. "MX$39.00", "1,99 €"); never hard-code one. Unknown price -> no price.
export function removeAdsLabel(price, sep = ' – ') {
  const p = typeof price === 'string' ? price.trim() : '';
  return p ? `Remove ads${sep}${p}` : 'Remove ads';
}

// ── Rewarded livery of the day ──────────────────────────────────────────────
// One store livery per UTC day can be unlocked for the rest of that day by
// watching a rewarded video. Same pick for everyone on a given day.

// FNV-1a, kept local so this module has no imports.
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i); // eslint-disable-line no-bitwise
    h = Math.imul(h, 0x01000193) >>> 0; // eslint-disable-line no-bitwise
  }
  return h >>> 0; // eslint-disable-line no-bitwise
}

// Store liveries (those with a `product`) in a stable order; medal liveries are
// earned, never offered for an ad.
export function liveryOfTheDay(variants, day) {
  const pool = (variants || []).filter((v) => v && v.product);
  if (!pool.length || !day) return null;
  return pool[hash(`livery:${day}`) % pool.length];
}

// trial: { id, day } as stored, or null.
export function trialActive(trial, id, day) {
  return Boolean(trial && trial.id === id && trial.day === day);
}

// Offer only when the livery isn't already unlocked (bought or trialled), a
// video is loaded, and the rewarded gap is respected.
export function shouldOfferLivery({
  livery, unlocked, rewardReady, msSinceLastAd, adsRemoved,
}) {
  return Boolean(livery) && !unlocked && Boolean(rewardReady) && !adsRemoved
    && rewardedGapOk(msSinceLastAd);
}
