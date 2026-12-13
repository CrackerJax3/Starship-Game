// Re-renders public/og-image.jpg's source frame from docs/og-card.html
// (1200x630, uses the bundled Rajdhani font). Run: node docs/og-render.mjs
// then convert docs/og-card.png to JPEG (e.g. PIL, quality 88) as public/og-image.jpg.
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';

const html = new URL('./og-card.html', import.meta.url).href;
const out = fileURLToPath(new URL('./og-card.png', import.meta.url));
const b = await chromium.launch({ args: ['--no-sandbox', '--allow-file-access-from-files'] });
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.goto(html);
await p.evaluate(() => document.fonts.ready);
await p.screenshot({ path: out });
await b.close();
