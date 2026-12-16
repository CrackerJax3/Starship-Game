import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRODUCTS, REMOVE_ADS, COSMETICS_BUNDLE, storeIdFor, catalogIdFor, purchasePlatformFor,
} from '../products.js';

const EXPECTED = [
  'remove_ads',
  'cosmetics_bundle',
  'skin_starship_stainless',
  'skin_starship_gold',
  'skin_starship_mars',
  'skin_booster_gold',
  'skin_booster_midnight',
  'skin_starlink_gold',
  'skin_starlink_neon',
];

test('catalog has exactly the 9 products', () => {
  assert.deepEqual(Object.keys(PRODUCTS).sort(), [...EXPECTED].sort());
  assert.equal(REMOVE_ADS, 'remove_ads');
  assert.equal(COSMETICS_BUNDLE, 'cosmetics_bundle');
});

test('android and ios use the same store ID for every product', () => {
  EXPECTED.forEach((id) => {
    assert.equal(storeIdFor(id, 'android'), id, `android ${id}`);
    assert.equal(storeIdFor(id, 'ios'), id, `ios ${id}`);
  });
});

test('nothing is sold on web or unknown platforms / products', () => {
  EXPECTED.forEach((id) => assert.equal(storeIdFor(id, 'web'), null));
  assert.equal(storeIdFor('nope', 'ios'), null);
  assert.equal(storeIdFor(undefined, 'android'), null);
});

test('reverse lookup round-trips on both platforms', () => {
  ['android', 'ios'].forEach((platform) => {
    EXPECTED.forEach((id) => assert.equal(catalogIdFor(storeIdFor(id, platform), platform), id));
    assert.equal(catalogIdFor('unknown_sku', platform), null);
  });
  assert.equal(catalogIdFor('remove_ads', 'web'), null);
});

test('purchase platform: App Store on iOS, Google Play on Android', () => {
  const Platform = { APPLE_APPSTORE: 'ios-appstore', GOOGLE_PLAY: 'android-playstore' };
  assert.equal(purchasePlatformFor('ios', Platform), 'ios-appstore');
  assert.equal(purchasePlatformFor('android', Platform), 'android-playstore');
  assert.equal(purchasePlatformFor('web', Platform), null);
});
