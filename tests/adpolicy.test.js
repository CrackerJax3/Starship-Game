import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  interstitialAllowed, crashAdDue, rewardedGapOk, removeAdsLabel,
  INTERSTITIAL_MIN_GAP_MS, REWARDED_MIN_GAP_MS, FORCED_AD_MIN_GAP_MS,
} from '../adpolicy.js';

const LONG = INTERSTITIAL_MIN_GAP_MS + 1;
const ok = (o) => interstitialAllowed({ sessionWins: 1, msSinceLastWinAd: Infinity, ...o });

test('win ad: always on the first win of a session', () => {
  assert.equal(ok({ sessionWins: 1 }), true);
  assert.equal(ok({ sessionWins: 1, msSinceLastWinAd: 0 }), true);
});

test('win ad: then every 2nd win (3rd, 5th, ...)', () => {
  assert.equal(ok({ sessionWins: 2, msSinceLastWinAd: LONG }), false);
  assert.equal(ok({ sessionWins: 3, msSinceLastWinAd: LONG }), true);
  assert.equal(ok({ sessionWins: 4, msSinceLastWinAd: LONG }), false);
  assert.equal(ok({ sessionWins: 5, msSinceLastWinAd: LONG }), true);
});

test('win ad: 3 minute gap after the first one', () => {
  assert.equal(ok({ sessionWins: 3, msSinceLastWinAd: INTERSTITIAL_MIN_GAP_MS - 1 }), false);
  assert.equal(ok({ sessionWins: 3, msSinceLastWinAd: INTERSTITIAL_MIN_GAP_MS }), true);
});

test('win ad: bad input never allows an ad', () => {
  assert.equal(interstitialAllowed({}), false);
  assert.equal(interstitialAllowed(), false);
  assert.equal(ok({ sessionWins: 0 }), false);
  assert.equal(ok({ sessionWins: 3, msSinceLastWinAd: NaN }), false);
});

test('crash ad: on the 3rd crash since the last crash ad', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => crashAdDue(n)), [false, false, false, true, true]);
  assert.equal(crashAdDue(undefined), false);
  assert.equal(crashAdDue(NaN), false);
});

test('crash ad: never within 2 minutes of a forced ad', () => {
  assert.equal(crashAdDue(3, FORCED_AD_MIN_GAP_MS - 1), false);
  assert.equal(crashAdDue(5, FORCED_AD_MIN_GAP_MS - 1), false);
  assert.equal(crashAdDue(3, FORCED_AD_MIN_GAP_MS), true);
  assert.equal(crashAdDue(3, NaN), false);
});

test('win ad: never within 2 minutes of a crash ad, first win included', () => {
  assert.equal(ok({ sessionWins: 1, msSinceLastForcedAd: FORCED_AD_MIN_GAP_MS - 1 }), false);
  assert.equal(ok({ sessionWins: 1, msSinceLastForcedAd: FORCED_AD_MIN_GAP_MS }), true);
  assert.equal(ok({ sessionWins: 3, msSinceLastWinAd: LONG, msSinceLastForcedAd: 0 }), false);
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
