import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  interstitialAllowed, rewardedGapOk, removeAdsLabel, liveryOfTheDay, trialActive, shouldOfferLivery,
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

const VARIANTS = [
  { id: 'a_default', slot: 'a' },
  { id: 'a_gold', slot: 'a', product: 'skin_a_gold' },
  { id: 'a_medal', slot: 'a', medal: 'gold' },
  { id: 'b_neon', slot: 'b', product: 'skin_b_neon' },
];

test('livery of the day: deterministic, store liveries only', () => {
  const d = liveryOfTheDay(VARIANTS, '2026-12-08');
  assert.ok(d.product);
  assert.equal(liveryOfTheDay(VARIANTS, '2026-12-08'), d);
  const seen = new Set();
  for (let i = 1; i <= 28; i += 1) seen.add(liveryOfTheDay(VARIANTS, `2026-02-${String(i).padStart(2, '0')}`).id);
  assert.ok(!seen.has('a_medal') && !seen.has('a_default'));
  assert.equal(seen.size, 2); // both store liveries come up over a month
  assert.equal(liveryOfTheDay([], '2026-12-08'), null);
  assert.equal(liveryOfTheDay(VARIANTS, ''), null);
});

test('livery trial lasts only for its day', () => {
  const t = { id: 'a_gold', day: '2026-12-08' };
  assert.equal(trialActive(t, 'a_gold', '2026-12-08'), true);
  assert.equal(trialActive(t, 'a_gold', '2026-12-09'), false);
  assert.equal(trialActive(t, 'b_neon', '2026-12-08'), false);
  assert.equal(trialActive(null, 'a_gold', '2026-12-08'), false);
});

test('livery offer needs a loaded video, the gap, and a locked livery', () => {
  const base = {
    livery: VARIANTS[1], unlocked: false, rewardReady: true, msSinceLastAd: REWARDED_MIN_GAP_MS, adsRemoved: false,
  };
  assert.equal(shouldOfferLivery(base), true);
  assert.equal(shouldOfferLivery({ ...base, unlocked: true }), false);
  assert.equal(shouldOfferLivery({ ...base, rewardReady: false }), false);
  assert.equal(shouldOfferLivery({ ...base, msSinceLastAd: 10 }), false);
  assert.equal(shouldOfferLivery({ ...base, adsRemoved: true }), false);
  assert.equal(shouldOfferLivery({ ...base, livery: null }), false);
});
