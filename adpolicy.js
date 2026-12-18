// Pure ad / monetization rules (no DOM, no plugins) so they can be unit tested.
// admob.js, cosmetics.js and main.js feed in the live state.

// Win ads (Jackson, Dec 17): the first win of every app session gets an
// interstitial; after that every 2nd win (3rd, 5th, ...), never within 3
// minutes of the last win ad.
export const INTERSTITIAL_EVERY_N_WINS = 2;
export const INTERSTITIAL_MIN_GAP_MS = 3 * 60 * 1000;

// Crash ads (Jackson, Dec 17): an interstitial on every 3rd crash of the
// session, whether or not it added +1s, on the launch pad too.
export const CRASH_AD_EVERY_N = 3;

// Forced ads (Jackson, Dec 18): at most one forced ad (win or crash) every
// 2 minutes, so crashing on purpose doesn't bring a run of ads.
export const FORCED_AD_MIN_GAP_MS = 2 * 60 * 1000;

// Rewarded videos: never right after another full-screen ad.
export const REWARDED_MIN_GAP_MS = 60 * 1000;

// sessionWins: wins this app session (this one included);
// msSinceLastWinAd: time since the last win ad closed (Infinity if none);
// msSinceLastForcedAd: time since any forced ad (win or crash) closed.
export function interstitialAllowed({ sessionWins, msSinceLastWinAd, msSinceLastForcedAd = Infinity } = {}) {
  if (!Number.isInteger(sessionWins) || sessionWins < 1) return false;
  if (!(msSinceLastForcedAd >= FORCED_AD_MIN_GAP_MS)) return false;
  if (sessionWins === 1) return true;
  if ((sessionWins - 1) % INTERSTITIAL_EVERY_N_WINS !== 0) return false;
  return msSinceLastWinAd >= INTERSTITIAL_MIN_GAP_MS;
}

// crashesSinceAd: crashes since the last crash ad (this one included);
// msSinceLastForcedAd: time since any forced ad closed (Infinity if none).
// If the 3rd crash lands inside the 2 minute gap, the ad waits for the first
// crash after the gap.
export function crashAdDue(crashesSinceAd, msSinceLastForcedAd = Infinity) {
  return Number.isInteger(crashesSinceAd)
    && crashesSinceAd >= CRASH_AD_EVERY_N
    && msSinceLastForcedAd >= FORCED_AD_MIN_GAP_MS;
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
