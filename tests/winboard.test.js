import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('win screen leaderboard sits in its own scroll box, buttons outside it', () => {
  const win = html.slice(html.indexOf('id="overlay-scoreboard"'));
  const scroll = win.indexOf('class="win-board-scroll"');
  assert.ok(scroll > 0, 'scroll wrapper exists');
  assert.ok(win.indexOf('id="scoreboard-table"') > scroll, 'table is inside the scroll box');
  assert.ok(win.indexOf('id="close-scoreboard-btn"') > win.indexOf('</tbody>'), 'Fly again is below the board');
  assert.match(html, /\.win-board-scroll\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(html, /#overlay-scoreboard \.win-box \{[^}]*overflow: hidden/);
});
