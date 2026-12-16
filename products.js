// Every in-app product, in one place, keyed by a platform-neutral ID.
//
// `store` holds the product ID used in each store's console. Leave a platform
// null until the product exists there; it is simply not offered on that
// platform. All products here are non-consumable (bought once, restored on
// reinstall from the player's store account).
//
// Every product uses the same ID in Play Console and App Store Connect.
// Prices: remove_ads and cosmetics_bundle (Hangar Pass, $2.99) as in Play;
// each skin $0.99. See docs/IOS_RELEASE.md for the App Store Connect list.
//
// To add a product: add it here, create it in Play Console and App Store
// Connect with the same ID, then reference it from cosmetics.js if it is a skin.

export const PRODUCTS = {
  remove_ads: {
    store: { android: 'remove_ads', ios: 'remove_ads' },
  },

  // Unlocks every cosmetic below, including ones added later.
  cosmetics_bundle: {
    store: { android: 'cosmetics_bundle', ios: 'cosmetics_bundle' },
  },

  skin_starship_stainless: { store: { android: 'skin_starship_stainless', ios: 'skin_starship_stainless' } },
  skin_starship_gold: { store: { android: 'skin_starship_gold', ios: 'skin_starship_gold' } },
  skin_starship_mars: { store: { android: 'skin_starship_mars', ios: 'skin_starship_mars' } },
  skin_booster_gold: { store: { android: 'skin_booster_gold', ios: 'skin_booster_gold' } },
  skin_booster_midnight: { store: { android: 'skin_booster_midnight', ios: 'skin_booster_midnight' } },
  skin_starlink_gold: { store: { android: 'skin_starlink_gold', ios: 'skin_starlink_gold' } },
  skin_starlink_neon: { store: { android: 'skin_starlink_neon', ios: 'skin_starlink_neon' } },
};

export const REMOVE_ADS = 'remove_ads';
export const COSMETICS_BUNDLE = 'cosmetics_bundle';

// Store product ID for a catalog ID on a Capacitor platform ('android' |
// 'ios' | 'web'), or null if it is not sold there. Pure, so it is unit tested.
export function storeIdFor(id, platform) {
  return PRODUCTS[id]?.store?.[platform] || null;
}

// Reverse lookup: store product ID -> catalog ID on that platform, or null.
export function catalogIdFor(storeId, platform) {
  return Object.keys(PRODUCTS).find((id) => storeIdFor(id, platform) === storeId) || null;
}

// cordova-plugin-purchase store for a Capacitor platform: the App Store on
// iOS, Google Play on Android, none elsewhere. `Platform` is CdvPurchase.Platform.
export function purchasePlatformFor(platform, Platform) {
  if (platform === 'ios') return Platform.APPLE_APPSTORE;
  if (platform === 'android') return Platform.GOOGLE_PLAY;
  return null;
}
