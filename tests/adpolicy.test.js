import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  interstitialAllowed, rewardedGapOk, removeAdsLabel,
  INTERSTITIAL_MIN_GAP_MS, REWARDED_MIN_GAP_MS,
} from '../adpolicy.js';

const LONG = INTERSTITIAL_MIN_GAP_MS + 1;
const ok = (o) => interstitialAllowed({
  winCount: 2,
  sessionWins: 1,
  sessionInterstitials: 0,
  msSinceLastAd: LONG,
  ...o,
});

test('interstitial: never on the first win, then every 2nd win', () => {
  assert.equal(ok({ winCount: 1 }), false);
  assert.equal(ok({ winCount: 2 }), true);
  assert.equal(ok({ winCount: 3 }), false);
  assert.equal(ok({ winCount: 4 }), true);
  assert.equal(ok({ winCount: 0 }), false);
});

test('interstitial: 3 minute gap since the last full-screen ad', () => {
  assert.equal(ok({ msSinceLastAd: INTERSTITIAL_MIN_GAP_MS - 1 }), false);
  assert.equal(ok({ msSinceLastAd: INTERSTITIAL_MIN_GAP_MS }), true);
});

test('interstitial: max one per session before the 3rd session win', () => {
  assert.equal(ok({ sessionWins: 1, sessionInterstitials: 0 }), true);
  assert.equal(ok({ winCount: 4, sessionWins: 2, sessionInterstitials: 1 }), false);
  // from the 3rd win of the session the normal caps apply again
  assert.equal(ok({ winCount: 6, sessionWins: 3, sessionInterstitials: 1 }), true);
  assert.equal(ok({
    winCount: 6, sessionWins: 3, sessionInterstitials: 1, msSinceLastAd: 1000,
  }), false);
});

test('interstitial: bad input never allows an ad', () => {
  assert.equal(interstitialAllowed({}), false);
  assert.equal(ok({ msSinceLastAd: NaN }), false);
});

test('rewarded gap', () => {
  assert.equal(rewardedGapOk(REWARDED_MIN_GAP_MS - 1), false);
  assert.equal(rewardedGapOk(REWARDED_MIN_GAP_MS), true);
});

test('remove-ads label uses the store price verbatim, or none', () => {
  assert.equal(removeAdsLabel('MX$39.00'), 'Remove ads – MX$39.00');
  assert.equal(removeAdsLabel('1,99 €', ' · '), 'Remove ads · 1,99 €');
  assert.equal(removeAdsLabel(null), 'Remove ads');
  assert.equal(removeAdsLabel(''), 'Remove ads');
  assert.equal(removeAdsLabel('  '), 'Remove ads');
  assert.doesNotMatch(removeAdsLabel(undefined), /\$/);
});
