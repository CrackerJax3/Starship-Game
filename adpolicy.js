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
