import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adIdsFor, AD_IDS, TEST_AD_IDS,
  IOS_ADMOB_APP_ID, IOS_INTERSTITIAL_AD_ID, IOS_REWARDED_AD_ID,
} from '../adids.js';

test('android keeps the real AdMob IDs exactly', () => {
  assert.deepEqual(adIdsFor('android'), {
    appId: 'ca-app-pub-8274273901549014~1769131441',
    interstitial: 'ca-app-pub-8274273901549014/3745588362',
    rewarded: 'ca-app-pub-8274273901549014/7407103952',
  });
});

test('ios uses the real AdMob IDs exactly', () => {
  assert.equal(IOS_ADMOB_APP_ID, 'ca-app-pub-8274273901549014~9703244869');
  assert.equal(IOS_INTERSTITIAL_AD_ID, 'ca-app-pub-8274273901549014/8082895649');
  assert.equal(IOS_REWARDED_AD_ID, 'ca-app-pub-8274273901549014/2000848818');
  assert.deepEqual(adIdsFor('ios'), {
    appId: IOS_ADMOB_APP_ID,
    interstitial: IOS_INTERSTITIAL_AD_ID,
    rewarded: IOS_REWARDED_AD_ID,
  });
});

test('ios live IDs are not Google test IDs', () => {
  const i = adIdsFor('ios');
  for (const id of Object.values(i)) assert.ok(!id.startsWith('ca-app-pub-3940256099942544'), id);
});

test('platforms never share ad unit IDs', () => {
  const a = adIdsFor('android');
  const i = adIdsFor('ios');
  assert.notEqual(a.appId, i.appId);
  assert.notEqual(a.interstitial, i.interstitial);
  assert.notEqual(a.rewarded, i.rewarded);
});

test('web and unknown platforms get no ads', () => {
  assert.equal(adIdsFor('web'), null);
  assert.equal(adIdsFor(undefined), null);
  assert.equal(adIdsFor('windows'), null);
});

test('test mode swaps in each platform\'s Google test units, keeps app ID', () => {
  assert.deepEqual(adIdsFor('android', true), { appId: AD_IDS.android.appId, ...TEST_AD_IDS.android });
  assert.deepEqual(adIdsFor('ios', true), { appId: AD_IDS.ios.appId, ...TEST_AD_IDS.ios });
});

test('adIdsFor returns a copy', () => {
  const ids = adIdsFor('android');
  ids.interstitial = 'x';
  assert.equal(adIdsFor('android').interstitial, 'ca-app-pub-8274273901549014/3745588362');
});

test('Info.plist GADApplicationIdentifier matches the iOS app ID', async () => {
  const { readFile } = await import('node:fs/promises');
  const plist = await readFile(new URL('../ios/App/App/Info.plist', import.meta.url), 'utf8');
  const m = plist.match(/<key>GADApplicationIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
  assert.ok(m, 'GADApplicationIdentifier missing');
  assert.equal(m[1], AD_IDS.ios.appId);
});
