// SEO / discoverability checks on the static files (no build needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(root + p, 'utf8');
const CANONICAL = 'https://crackerjax3.github.io/Starship-Game/';
const DISCLAIMER = 'Unofficial fan game. Not affiliated with SpaceX.';

const index = read('index.html');
const howTo = read('how-to-play/index.html');

function jsonLd(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length > 0, 'has a JSON-LD block');
  return blocks.map((m) => JSON.parse(m[1]));
}
function meta(html, attr, name) {
  const re = new RegExp(`<meta ${attr}="${name.replace(/[:.]/g, '\\$&')}" content="([^"]*)"`);
  return html.match(re)?.[1];
}
const decode = (s) => s.replace(/&amp;/g, '&');

// Width/height from a PNG IHDR or a JPEG SOFn marker.
function imageSize(buf) {
  if (buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  assert.equal(buf.readUInt16BE(0), 0xffd8, 'PNG or JPEG');
  let i = 2;
  while (i < buf.length) {
    const marker = buf.readUInt16BE(i);
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker)) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  throw new Error('no SOF marker');
}

test('index.html: title, description, canonical, robots, viewport', () => {
  const title = decode(index.match(/<title>([^<]*)<\/title>/)[1]);
  assert.ok(title.length > 10 && title.length <= 60, `title length ${title.length}`);
  assert.match(title, /Starship Launch Game 2/);
  const desc = meta(index, 'name', 'description');
  assert.ok(desc && desc.length >= 70 && desc.length <= 155, `description length ${desc?.length}`);
  assert.ok(index.includes(`<link rel="canonical" href="${CANONICAL}">`));
  assert.match(meta(index, 'name', 'robots'), /index,follow/);
  const vp = meta(index, 'name', 'viewport');
  assert.ok(!/user-scalable=no|maximum-scale/.test(vp), 'zoom allowed');
  assert.equal(meta(index, 'property', 'og:url'), CANONICAL);
  assert.equal(meta(index, 'name', 'twitter:card'), 'summary_large_image');
});

test('index.html: JSON-LD graph (VideoGame, WebSite, Person), no fake ratings', () => {
  const [ld] = jsonLd(index);
  const types = ld['@graph'].map((n) => n['@type']);
  assert.deepEqual(types.sort(), ['Person', 'VideoGame', 'WebSite']);
  const game = ld['@graph'].find((n) => n['@type'] === 'VideoGame');
  assert.equal(game.url, CANONICAL);
  assert.equal(game.isAccessibleForFree, true);
  assert.equal(game.offers.price, '0');
  assert.equal(game.author.name, 'Jackson Yuen');
  assert.equal(game.potentialAction['@type'], 'PlayAction');
  assert.ok(!/aggregateRating|"review"/.test(index), 'no ratings/reviews');
});

test('og:image exists in public/ at 1200x630 and under 300 KB', () => {
  for (const html of [index, howTo]) {
    const url = meta(html, 'property', 'og:image');
    assert.ok(url.startsWith(CANONICAL), url);
    const file = `public/${url.slice(CANONICAL.length)}`;
    assert.ok(existsSync(root + file), file);
    const buf = readFileSync(root + file);
    assert.deepEqual(imageSize(buf), { w: 1200, h: 630 });
    assert.ok(buf.length < 300 * 1024, `${buf.length} bytes`);
    assert.equal(meta(html, 'property', 'og:image:width'), '1200');
    assert.equal(meta(html, 'property', 'og:image:height'), '630');
  }
});

test('disclaimer is on the game and the how-to-play page', () => {
  assert.ok(index.includes(DISCLAIMER));
  assert.ok(howTo.includes(DISCLAIMER));
});

test('main page keeps a single h1; how-to-play has one h1 and a Play link', () => {
  assert.equal((index.match(/<h1[\s>]/g) || []).length, 1);
  assert.equal((howTo.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(howTo, /<h1>How to play Starship Launch Game 2<\/h1>/);
  assert.match(howTo, /<a class="play" href="\.\.\/">/);
});

test('how-to-play: meta, canonical and JSON-LD parse', () => {
  const title = decode(howTo.match(/<title>([^<]*)<\/title>/)[1]);
  assert.ok(title.length <= 60, `title length ${title.length}`);
  const desc = meta(howTo, 'name', 'description');
  assert.ok(desc && desc.length <= 155, `description length ${desc?.length}`);
  assert.ok(howTo.includes(`<link rel="canonical" href="${CANONICAL}how-to-play/">`));
  const [ld] = jsonLd(howTo);
  const types = ld['@graph'].map((n) => n['@type']);
  assert.ok(types.includes('BreadcrumbList') && types.includes('WebPage'));
});

test('Play store links are web-only (hidden in the native app)', () => {
  for (const html of [index, howTo]) {
    const links = [...html.matchAll(/<a [^>]*href="https:\/\/play\.google\.com[^"]*"[^>]*>/g)].map((m) => m[0]);
    links.filter((a) => a.includes('target="_blank"')).forEach((a) => assert.match(a, /rel="noopener"/));
  }
  // every Play link in the start overlay carries the web-only class
  const overlay = index.slice(index.indexOf('id="overlay-name"'), index.indexOf('id="overlay-scoreboard"'));
  const playLinks = [...overlay.matchAll(/<a [^>]*play\.google\.com[^>]*>/g)];
  assert.ok(playLinks.length > 0);
  playLinks.forEach((m) => assert.match(m[0], /class="web-only"/));
  assert.match(index, /html\.native \.web-only\s*\{\s*display:\s*none/);
});

test('sitemap lists the game and how-to-play URLs', () => {
  const xml = read('public/sitemap.xml');
  assert.ok(xml.includes(`<loc>${CANONICAL}</loc>`));
  assert.ok(xml.includes(`<loc>${CANONICAL}how-to-play/</loc>`));
  assert.ok(!existsSync(`${root}public/robots.txt`), 'no robots.txt (ignored on project sites)');
});

test('manifest and icons exist with the right sizes', () => {
  const m = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(m.start_url, './');
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const icon of m.icons) {
    const buf = readFileSync(`${root}public/${icon.src}`);
    const { w, h } = imageSize(buf);
    assert.equal(`${w}x${h}`, icon.sizes, icon.src);
  }
  for (const f of ['favicon.ico', 'favicon-32.png', 'apple-touch-icon.png']) {
    assert.ok(existsSync(`${root}public/${f}`), f);
  }
  assert.deepEqual(imageSize(readFileSync(`${root}public/apple-touch-icon.png`)), { w: 180, h: 180 });
  // linked from the page with root-relative paths that Vite turns relative
  ['/favicon.ico', '/favicon-32.png', '/apple-touch-icon.png', '/manifest.webmanifest']
    .forEach((p) => assert.ok(index.includes(`href="${p}"`), p));
});
