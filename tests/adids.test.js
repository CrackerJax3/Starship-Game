import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adIdsFor, AD_IDS, TEST_AD_IDS,
  IOS_ADMOB_APP_ID, IOS_INTERSTITIAL_AD_ID, IOS_REWARDED_AD_ID,
} from '../adids.js';

const read = async (rel) => (await import('node:fs/promises')).readFile(new URL(rel, import.meta.url), 'utf8');

test('android keeps the real AdMob IDs exactly', () => {
  assert.deepEqual(adIdsFor('android'), {
    appId: 'ca-app-pub-8274273901549014~1769131441',
    interstitial: 'ca-app-pub-8274273901549014/3745588362',
    rewarded: 'ca-app-pub-8274273901549014/7407103952',
  });
});

test('ios uses the real AdMob iOS IDs', () => {
  assert.equal(IOS_ADMOB_APP_ID, 'ca-app-pub-8274273901549014~9703244869');
  assert.equal(IOS_INTERSTITIAL_AD_ID, 'ca-app-pub-8274273901549014/8082895649');
  assert.equal(IOS_REWARDED_AD_ID, 'ca-app-pub-8274273901549014/2000848818');
  assert.deepEqual(adIdsFor('ios'), {
    appId: 'ca-app-pub-8274273901549014~9703244869',
    interstitial: 'ca-app-pub-8274273901549014/8082895649',
    rewarded: 'ca-app-pub-8274273901549014/2000848818',
  });
  // No Google test publisher in the live IDs.
  for (const v of Object.values(adIdsFor('ios'))) assert.ok(!v.includes('3940256099942544'), v);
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
  const plist = await read('../ios/App/App/Info.plist');
  const m = plist.match(/<key>GADApplicationIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
  assert.ok(m, 'GADApplicationIdentifier missing');
  assert.equal(m[1], AD_IDS.ios.appId);
});

test('release builds use live ads (USE_TEST_ADS is off)', async () => {
  const src = await read('../admob.js');
  const m = src.match(/const USE_TEST_ADS = (\w+);/);
  assert.ok(m, 'USE_TEST_ADS declaration missing');
  assert.equal(m[1], 'TEST_ADS_BUILD');
  // Off unless the build sets VITE_TEST_ADS=1, which only the opt-in
  // test_ads input of the iOS workflow does.
  const { TEST_ADS_BUILD } = await import('../testads.js');
  assert.equal(TEST_ADS_BUILD, false);
  const wf = await read('../.github/workflows/ios-testflight.yml');
  assert.match(wf, /test_ads:\n\s+description: [^\n]+\n\s+type: boolean\n\s+default: false/);
  assert.equal([...wf.matchAll(/VITE_TEST_ADS/g)].length, 1);
});

test('Info.plist has the ATT prompt text and skips export compliance', async () => {
  const plist = await read('../ios/App/App/Info.plist');
  assert.match(plist, /<key>NSUserTrackingUsageDescription<\/key>\s*<string>[^<]+<\/string>/);
  assert.match(plist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
});

test('Info.plist SKAdNetworkItems matches the Google AdMob list (50 IDs)', async () => {
  const plist = await read('../ios/App/App/Info.plist');
  const block = plist.slice(plist.indexOf('<key>SKAdNetworkItems</key>'));
  const ids = [...block.slice(0, block.indexOf('</array>')).matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]);
  const expected = [
    'cstr6suwn9', '4fzdc2evr5', '2fnua5tdw4', 'ydx93a7ass', 'p78axxw29g', 'v72qych5uu', 'ludvb6z3bs',
    'cp8zw746q7', '3sh42y64q3', 'c6k4g5qg8m', 's39g8k73mm', 'wg4vff78zm', '3qy4746246', 'f38h382jlk',
    'hs6bdukanm', 'mlmmfzh3r3', 'v4nxqhlyqp', 'wzmmz9fp6w', 'su67r6k2v3', 'yclnxrl5pm', 't38b2kh725',
    '7ug5zh24hu', 'gta9lk7p23', 'vutu7akeur', 'y5ghdn5j9k', 'v9wttpbfk9', 'n38lu8286q', '47vhws6wlr',
    'kbd757ywx3', '9t245vhmpl', 'a2p9lx4jpn', '22mmun2rn5', '44jx6755aq', 'k674qkevps', '4468km3ulz',
    '2u9pt9hc89', '8s468mfl3y', 'klf5c3l5u5', 'ppxm28t8ap', 'kbmxgpxpgc', 'uw77j35x4d', '578prtvx9j',
    '4dzt52r2t5', 'tl55sbb4fm', 'c3frkrj4fj', 'e5fvkxwrpn', '8c4e2ghe7u', '3rd42ekr43', '97r2b46745',
    '3qcr597p9d',
  ].map((id) => `${id}.skadnetwork`);
  assert.deepEqual(ids, expected);
});

test('iOS marketing version is 1.0 to match the App Store Connect version', async () => {
  const pbx = await read('../ios/App/App.xcodeproj/project.pbxproj');
  const versions = [...pbx.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1]);
  assert.deepEqual(versions, ['1.0', '1.0']);
});
