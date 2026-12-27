// TestFlight-only builds made with VITE_TEST_ADS=1 (the "test_ads" input of the
// iOS workflow): Google's labelled test ads, an earlier Remove Ads purchase is
// ignored, and the pause menu gets buttons that play each ad on demand.
// Never submit such a build for review. Everywhere else this is false.
export const TEST_ADS_BUILD = import.meta.env?.VITE_TEST_ADS === '1';
