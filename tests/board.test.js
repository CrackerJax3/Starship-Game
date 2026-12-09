import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  periodStart, bestPerPlayer, rankSummary, compactRows,
} from '../board.js';

const DAY = 24 * 3600 * 1000;
const now = new Date('2026-12-08T15:00:00');
const rows = [
  { name: 'Ace', time: 62000, createdAt: now - 30 * DAY },
  { name: 'ace', time: 61000, createdAt: now - 10 * DAY },
  { name: 'Bee', time: 65000, createdAt: now - 2 * DAY },
  { name: 'Cee', time: 70000, createdAt: now - 1000 },
  { name: 'Dee', time: 75000 }, // old doc without createdAt
  { name: 'Eve', time: 80000, createdAt: now - 3 * DAY },
];

test('periodStart', () => {
  assert.equal(periodStart('all', now), 0);
  assert.equal(periodStart('week', now), now.getTime() - 7 * DAY);
  const t = new Date(periodStart('today', now));
  assert.equal(t.getHours(), 0);
  assert.equal(t.getDate(), now.getDate());
});

test('bestPerPlayer de-duplicates case-insensitively and sorts', () => {
  const all = bestPerPlayer(rows);
  assert.deepEqual(all.map((r) => [r.name, r.time]), [
    ['ace', 61000], ['Bee', 65000], ['Cee', 70000], ['Dee', 75000], ['Eve', 80000]]);
});

test('bestPerPlayer filters by period; rows without createdAt only count all-time', () => {
  assert.deepEqual(bestPerPlayer(rows, periodStart('week', now)).map((r) => r.name), ['Bee', 'Cee', 'Eve']);
  assert.deepEqual(bestPerPlayer(rows, periodStart('today', now)).map((r) => r.name), ['Cee']);
});

test('rankSummary: player on the board', () => {
  const b = bestPerPlayer(rows);
  assert.deepEqual(rankSummary(b, 'CEE', 71000), {
    rank: 3, total: 5, onBoard: true, ahead: { rank: 2, name: 'Bee', time: 65000, gapMs: 5000 },
  });
  assert.equal(rankSummary(b, 'Ace', 61000).ahead, null);
  assert.equal(rankSummary(b, 'Ace', 61000).rank, 1);
});

test('rankSummary: player missing -> hypothetical placement', () => {
  const b = bestPerPlayer(rows);
  assert.deepEqual(rankSummary(b, 'New', 72000), {
    rank: 4, total: 6, onBoard: false, ahead: { rank: 3, name: 'Cee', time: 70000, gapMs: 2000 },
  });
  assert.equal(rankSummary([], 'New', 72000).rank, 1);
  assert.equal(rankSummary(b, 'New', NaN).rank, null);
});

test('compactRows: top 3 plus neighbours with gap markers', () => {
  const b = Array.from({ length: 10 }, (_, i) => ({ name: `P${i + 1}`, time: 60000 + i }));
  const out = compactRows(b, 6);
  assert.deepEqual(out.map((r) => (r.gap ? '…' : r.rank)), [1, 2, 3, '…', 6, 7, 8]);
  assert.deepEqual(compactRows(b, 3).map((r) => (r.gap ? '…' : r.rank)), [1, 2, 3, 4, 5]);
  assert.deepEqual(compactRows(b, -1).map((r) => r.rank), [1, 2, 3]);
  assert.deepEqual(compactRows(b, 9).map((r) => (r.gap ? '…' : r.rank)), [1, 2, 3, '…', 9, 10]);
});
