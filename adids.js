// AdMob IDs per platform, in one pure module (no Capacitor import) so the
// selection can be unit tested. admob.js picks the set for the running platform.
// The ad frequency rules (adpolicy.js) are the same on every platform.

// ─── Android: real AdMob IDs (live in Play) ──────────────────────────────────
export const ANDROID_ADMOB_APP_ID = 'ca-app-pub-8274273901549014~1769131441';
export const ANDROID_INTERSTITIAL_AD_ID = 'ca-app-pub-8274273901549014/3745588362';
export const ANDROID_REWARDED_AD_ID = 'ca-app-pub-8274273901549014/7407103952';

// ─── iOS: PLACEHOLDER IDs ────────────────────────────────────────────────────
// TODO: replace once Jackson creates the iOS app in AdMob (AdMob → Apps → Add
// app → iOS), then create an interstitial and a rewarded ad unit for it. These
// are Google's official iOS *test* IDs: they only ever serve test ads and earn
// nothing. The app ID must also be replaced in ios/App/App/Info.plist
// (GADApplicationIdentifier). See docs/IOS_RELEASE.md.
export const IOS_ADMOB_APP_ID_PLACEHOLDER = 'ca-app-pub-3940256099942544~1458002511';
export const IOS_INTERSTITIAL_AD_ID_PLACEHOLDER = 'ca-app-pub-3940256099942544/4411468910';
export const IOS_REWARDED_AD_ID_PLACEHOLDER = 'ca-app-pub-3940256099942544/1712485313';

// Google's official test ad units, used when USE_TEST_ADS is on in admob.js.
export const TEST_AD_IDS = {
  android: {
    interstitial: 'ca-app-pub-3940256099942544/1033173712',
    rewarded: 'ca-app-pub-3940256099942544/5224354917',
  },
  ios: {
    interstitial: 'ca-app-pub-3940256099942544/4411468910',
    rewarded: 'ca-app-pub-3940256099942544/1712485313',
  },
};

export const AD_IDS = {
  android: {
    appId: ANDROID_ADMOB_APP_ID,
    interstitial: ANDROID_INTERSTITIAL_AD_ID,
    rewarded: ANDROID_REWARDED_AD_ID,
  },
  ios: {
    appId: IOS_ADMOB_APP_ID_PLACEHOLDER,
    interstitial: IOS_INTERSTITIAL_AD_ID_PLACEHOLDER,
    rewarded: IOS_REWARDED_AD_ID_PLACEHOLDER,
  },
};

// Ad unit IDs for a Capacitor platform ('android' | 'ios'); null where ads
// don't run (web or anything unknown).
export function adIdsFor(platform, useTestAds = false) {
  const live = AD_IDS[platform];
  if (!live) return null;
  return useTestAds ? { ...live, ...TEST_AD_IDS[platform] } : { ...live };
}
