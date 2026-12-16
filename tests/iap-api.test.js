// The purchase plugin's when() chain only has the listeners its API lists.
// Calling one it lacks (e.g. .error) throws and silently stops the store from
// starting, which is what broke TestFlight build 7 (code init_pending).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dts = readFileSync(new URL('../node_modules/cordova-plugin-purchase/www/store.d.ts', import.meta.url), 'utf8');
const src = readFileSync(new URL('../inapppurchase.js', import.meta.url), 'utf8');

function whenMethods() {
  const start = dts.indexOf('interface When');
  const body = dts.slice(start, dts.indexOf('\n    }', start));
  return new Set([...body.matchAll(/^\s+(\w+)\(/gm)].map((m) => m[1]));
}

test('every listener chained on store.when() exists in the plugin API', () => {
  const allowed = whenMethods();
  assert.ok(allowed.has('productUpdated'), 'parsed the When interface');
  const start = src.indexOf('const when = store.when();');
  assert.ok(start > 0);
  const end = src.indexOf('store.error(', start);
  assert.ok(end > start);
  const chain = src.slice(start, end);
  const used = [...chain.matchAll(/^\s+\.(\w+)\(/gm)].map((m) => m[1]);
  assert.ok(used.length >= 3);
  used.forEach((name) => assert.ok(allowed.has(name), `when().${name} is not in the plugin API`));
});

test('store errors are registered with store.error()', () => {
  assert.match(src, /store\.error\(\(err\)/);
});
