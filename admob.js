import {
  AdMob,
  AdmobConsentStatus,
  InterstitialAdPluginEvents,
  RewardAdPluginEvents,
} from '@capacitor-community/admob';
import { Capacitor } from '@capacitor/core';
import { isAdsRemoved } from './inapppurchase.js';
import { track, setAnalyticsEnabled } from './analytics.js';
import { interstitialAllowed, rewardedGapOk, crashAdDue } from './adpolicy.js';
import { adIdsFor } from './adids.js';
import { TEST_ADS_BUILD } from './testads.js';

// ─── AdMob IDs ────────────────────────────────────────────────────────────────
// Per-platform IDs live in adids.js. Android and iOS both use their real IDs.
const PLATFORM = Capacitor.getPlatform(); // 'android' | 'ios' | 'web'

// Live ads, except in TestFlight test-ads builds (testads.js)
const USE_TEST_ADS = TEST_ADS_BUILD;

const AD_IDS = adIdsFor(PLATFORM, USE_TEST_ADS);
const INTERSTITIAL_AD_ID = AD_IDS?.interstitial;
const REWARDED_AD_ID = AD_IDS?.rewarded;

// ─── Ad frequency policy ─────────────────────────────────────────────────────
// The caps themselves live in adpolicy.js (pure, unit tested):
// win ads on the first win of each session, then every 2nd win, at least
// 3 minutes apart; crash ads on every 3rd crash of the session.
// Rewarded "remove +1s" offer: every 3rd crash when no crash ad could play,
// only if a video is already loaded, and not right after another ad.
const REWARDED_EVERY_N_DEATHS = 3;

const WIN_COUNT_KEY = 'winCount';
let winCount = 0;
try { winCount = parseInt(localStorage.getItem(WIN_COUNT_KEY), 10) || 0; } catch { /* ignore */ }
let lastFullScreenAt = 0; // timestamp of the last ad that closed
let sessionWins = 0; // wins since the app started
let sessionInterstitials = 0; // interstitials shown since the app started
let lastWinAdAt = 0; // when the last win ad closed
let lastForcedAdAt = 0; // when the last forced ad (win or crash) closed
let crashAdBaseline = 0; // session crash count at the last crash ad
const sinceForced = () => (lastForcedAdAt ? Date.now() - lastForcedAdAt : Infinity);

// ─── Preload state ───────────────────────────────────────────────────────────
let initialised = false;
let interReady = false;
let interLoading = false;
let interFails = 0;
let interTimer = null;
let rewardReady = false;
let rewardLoading = false;
let rewardFails = 0;
let rewardTimer = null;

let pendingInterstitial = null; // resolver while an interstitial is on screen
let pendingReward = null;       // resolver while a rewarded video is on screen
let rewardEarned = false;

// Retry delays grow 30s, 60s, 2m … capped at 5m so a bad connection doesn't spin.
const retryDelay = (fails) => Math.min(30000 * 2 ** Math.max(0, fails - 1), 300000);

function adsAllowed() {
  return initialised && !isAdsRemoved();
}

async function loadInterstitial() {
  if (!adsAllowed() || interReady || interLoading) return;
  interLoading = true;
  try {
    await AdMob.prepareInterstitial({
      adId: INTERSTITIAL_AD_ID,
      isTesting: USE_TEST_ADS,
    });
    interReady = true;
    interLoading = false;
    interFails = 0;
  } catch (e) {
    onInterstitialLoadFailed(e);
  }
}

function onInterstitialLoadFailed(e) {
  if (!interLoading) return; // already handled (event and rejection both report failures)
  interLoading = false;
  interReady = false;
  interFails += 1;
  track('ad_load_failed', { format: 'interstitial', code: String(e?.code ?? 'unknown') });
  if (!interTimer) {
    interTimer = setTimeout(() => { interTimer = null; loadInterstitial(); }, retryDelay(interFails));
  }
}

async function loadRewarded() {
  if (!adsAllowed() || rewardReady || rewardLoading) return;
  rewardLoading = true;
  try {
    await AdMob.prepareRewardVideoAd({
      adId: REWARDED_AD_ID,
      isTesting: USE_TEST_ADS,
    });
    rewardReady = true;
    rewardLoading = false;
    rewardFails = 0;
  } catch (e) {
    onRewardedLoadFailed(e);
  }
}

function onRewardedLoadFailed(e) {
  if (!rewardLoading) return; // already handled
  rewardLoading = false;
  rewardReady = false;
  rewardFails += 1;
  track('ad_load_failed', { format: 'rewarded', code: String(e?.code ?? 'unknown') });
  if (!rewardTimer) {
    rewardTimer = setTimeout(() => { rewardTimer = null; loadRewarded(); }, retryDelay(rewardFails));
  }
}

function finishInterstitial(shown) {
  const resolve = pendingInterstitial;
  pendingInterstitial = null;
  if (shown) {
    lastFullScreenAt = Date.now();
    sessionInterstitials += 1;
  }
  resolve?.(shown);
  setTimeout(loadInterstitial, 1000); // get the next one ready
}

function finishRewarded() {
  const resolve = pendingReward;
  pendingReward = null;
  const earned = rewardEarned;
  rewardEarned = false;
  lastFullScreenAt = Date.now();
  track(earned ? 'ad_rewarded_earned' : 'ad_rewarded_dismissed');
  resolve?.(earned);
  setTimeout(loadRewarded, 1000);
}

// Listeners are registered once (not per ad), so nothing leaks over a long session.
function registerListeners() {
  AdMob.addListener(InterstitialAdPluginEvents.Dismissed, () => finishInterstitial(true));
  AdMob.addListener(InterstitialAdPluginEvents.FailedToShow, () => finishInterstitial(false));
  AdMob.addListener(InterstitialAdPluginEvents.FailedToLoad, onInterstitialLoadFailed);

  AdMob.addListener(RewardAdPluginEvents.Rewarded, () => { rewardEarned = true; });
  AdMob.addListener(RewardAdPluginEvents.Dismissed, finishRewarded);
  AdMob.addListener(RewardAdPluginEvents.FailedToShow, () => {
    rewardEarned = false;
    const resolve = pendingReward;
    pendingReward = null;
    resolve?.(false);
    setTimeout(loadRewarded, 1000);
  });
  AdMob.addListener(RewardAdPluginEvents.FailedToLoad, onRewardedLoadFailed);
}

// ─── App Tracking Transparency (iOS only) ────────────────────────────────────
// Asked once, before AdMob initialises, so the very first ad request already
// knows whether the IDFA may be used. The prompt only appears while the app is
// active, so wait until the page is visible. A refusal is fine: ads still run,
// just not personalised. NSUserTrackingUsageDescription is in Info.plist.
function whenVisible() {
  if (document.visibilityState === 'visible') return Promise.resolve();
  return new Promise((resolve) => {
    const on = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', on);
      resolve();
    };
    document.addEventListener('visibilitychange', on);
  });
}

async function requestTrackingIfNeeded() {
  if (PLATFORM !== 'ios') return;
  try {
    const { status } = await AdMob.trackingAuthorizationStatus();
    if (status === 'notDetermined') {
      await whenVisible();
      await AdMob.requestTrackingAuthorization();
    }
    const after = await AdMob.trackingAuthorizationStatus();
    track('att_status', { status: String(after?.status ?? 'unknown') });
  } catch (e) {
    console.warn('ATT request failed (non-fatal):', e);
  }
}

// ─── Initialise ──────────────────────────────────────────────────────────────
export async function initAdMob() {
  if (!Capacitor.isNativePlatform() || !AD_IDS) return;

  await requestTrackingIfNeeded();

  try {
    await AdMob.initialize({
      requestTrackingAuthorization: false,
      initializeForTesting: USE_TEST_ADS,
    });
  } catch (e) {
    console.warn('AdMob initialize failed:', e);
    return;
  }

  // GDPR / UMP consent (required for EEA & Play Store compliance).
  // IMPORTANT: You must also create a GDPR message in the AdMob console:
  //   AdMob → Privacy & messaging → GDPR → Create message
  // Without that step the consent form will never appear for EEA users.
  let consentOk = true;
  try {
    const { status, isConsentFormAvailable } = await AdMob.requestConsentInfo({});
    const needsConsent = status === AdmobConsentStatus.REQUIRED
      || status === AdmobConsentStatus.UNKNOWN;
    if (isConsentFormAvailable && needsConsent) {
      await AdMob.showConsentForm();
      const after = await AdMob.requestConsentInfo({});
      consentOk = after.status === AdmobConsentStatus.OBTAINED
        || after.status === AdmobConsentStatus.NOT_REQUIRED;
    }
  } catch (e) {
    console.warn('AdMob consent error (non-fatal):', e);
  }
  // Only collect analytics once consent is settled.
  setAnalyticsEnabled(consentOk);

  initialised = true;
  registerListeners();
  // Preload both formats now so they're ready the moment they're needed.
  loadInterstitial();
  loadRewarded();
}

// ─── Policy helpers (used by main.js) ────────────────────────────────────────
// Call once per completed run.
export function recordWin() {
  winCount += 1;
  sessionWins += 1;
  try { localStorage.setItem(WIN_COUNT_KEY, String(winCount)); } catch { /* ignore */ }
}

// True only when a win ad would actually play right now: native app,
// not ad-free, an ad preloaded, and the win rules met. The pre-ad screen
// (main.js) is shown only when this is true.
export function shouldShowInterstitial() {
  return adsAllowed()
    && interReady
    && interstitialAllowed({
      sessionWins,
      msSinceLastWinAd: lastWinAdAt ? Date.now() - lastWinAdAt : Infinity,
      msSinceLastForcedAd: sinceForced(),
    });
}

// Call when a win ad has closed, so the 3 minute win gap and the 2 minute
// forced-ad gap start.
export function recordWinAd() {
  lastWinAdAt = Date.now();
  lastForcedAdAt = lastWinAdAt;
}

// After a win with no forced ad coming, offer an optional rewarded video
// that takes 1 second off that run (Jackson, Dec 17). Call before
// recordWin(): it looks ahead at the win that is about to be recorded.
export function shouldOfferWinReward() {
  if (!adsAllowed() || !rewardReady || !rewardedGapOk(Date.now() - lastFullScreenAt)) return false;
  const forcedAdNext = interReady && interstitialAllowed({
    sessionWins: sessionWins + 1,
    msSinceLastWinAd: lastWinAdAt ? Date.now() - lastWinAdAt : Infinity,
    msSinceLastForcedAd: sinceForced(),
  });
  return !forcedAdNext;
}

// True when this crash (crashCount this session) should get an interstitial
// and one is loaded.
export function shouldShowCrashAd(crashCount) {
  return adsAllowed() && interReady && crashAdDue(crashCount - crashAdBaseline, sinceForced());
}

// Call when a crash ad has closed: the crash count starts over and the
// 2 minute forced-ad gap starts.
export function recordCrashAd(crashCount) {
  crashAdBaseline = crashCount;
  lastForcedAdAt = Date.now();
}

// Ads can run in this app session at all (native, initialised, not ad-free).
export function adsActive() {
  return adsAllowed();
}

export function interstitialsThisSession() {
  return sessionInterstitials;
}

// A rewarded video is loaded and the rewarded gap is respected.
export function rewardedAvailable() {
  return adsAllowed() && rewardReady && rewardedGapOk(Date.now() - lastFullScreenAt);
}

export function msSinceLastAd() {
  return Date.now() - lastFullScreenAt;
}

// True only if a video is loaded and it's a good moment to offer it.
export function shouldOfferRewarded(deathCount) {
  return adsAllowed()
    && rewardReady
    && deathCount > 0
    && deathCount % REWARDED_EVERY_N_DEATHS === 0
    && rewardedGapOk(Date.now() - lastFullScreenAt);
}

// ─── Rewarded ad ─────────────────────────────────────────────────────────────
// Resolves true if the player earned the reward, false otherwise.
// Never makes the player wait: if no video is loaded it resolves false at once.
export function showRewardedAd() {
  if (!Capacitor.isNativePlatform() || !adsAllowed() || !rewardReady) {
    return Promise.resolve(false);
  }
  rewardReady = false;
  return new Promise((resolve) => {
    pendingReward = resolve;
    rewardEarned = false;
    AdMob.showRewardVideoAd().catch(() => {
      pendingReward = null;
      resolve(false);
      setTimeout(loadRewarded, 1000);
    });
  });
}

// ─── Interstitial ad ─────────────────────────────────────────────────────────
// Resolves true if an ad was shown and closed, false if it was skipped.
// Never makes the player wait: if no ad is loaded it resolves false at once.
export function showInterstitialAd() {
  if (!Capacitor.isNativePlatform() || !adsAllowed()) return Promise.resolve(false);
  if (!interReady) {
    track('ad_interstitial_skipped', { reason: 'not_ready' });
    loadInterstitial();
    return Promise.resolve(false);
  }
  interReady = false;
  return new Promise((resolve) => {
    pendingInterstitial = resolve;
    track('ad_interstitial_shown');
    AdMob.showInterstitial().catch(() => finishInterstitial(false));
  });
}
