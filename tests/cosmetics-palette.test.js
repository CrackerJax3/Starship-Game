// Gold Medal (free, earned) must not look like Gold Foil (paid). cosmetics.js
// touches the DOM/store, so read its VARIANTS table as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../cosmetics.js', import.meta.url), 'utf8');
function entry(id) {
  const i = src.indexOf(`id: '${id}'`);
  assert.ok(i >= 0, id);
  return src.slice(i, src.indexOf('}', src.indexOf('palette', i) + 8) + 200);
}
const hue = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255); // eslint-disable-line no-bitwise
  const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const d = mx - mn;
  if (!d) return 0;
  let h;
  if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const light = (e) => e.match(/light: '(#[0-9a-f]{6})'/i)[1];

test('Gold Medal livery is visibly distinct from Gold Foil', () => {
  const medal = entry('starship_medal_gold');
  const foil = entry('starship_gold');
  assert.match(medal, /name: 'Gold Medal'/);
  assert.match(medal, /ribbon: \[/); // red-white-blue accent band
  assert.doesNotMatch(foil.split('\n')[0], /ribbon/);
  assert.ok(Math.abs(hue(light(medal)) - hue(light(foil))) >= 20, 'hues too close');
});
