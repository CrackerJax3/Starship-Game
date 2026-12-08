import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankTarget, rankLine } from '../rank.js';

const board = [
  { name: 'Ace', time: 60000 },
  { name: 'Bee', time: 65000 },
  { name: 'Cee', time: 70000 },
  { name: 'Dee', time: 75000 },
];
const fmt = (ms) => `${ms / 1000}s`;

test('player on the board: own rank and the place just ahead', () => {
  assert.deepEqual(rankTarget(board, 'cee', 70000), { rank: 3, target: { rank: 2, time: 65000 } });
  assert.equal(rankLine(rankTarget(board, 'Cee', 70000), fmt), '#3 · beat 65s for #2');
});

test('player is #1', () => {
  const info = rankTarget(board, 'Ace', 60000);
  assert.deepEqual(info, { rank: 1, target: null });
  assert.equal(rankLine(info, fmt), '#1 · World record');
});

test('player not on the board: slowest place still ahead of their best', () => {
  assert.deepEqual(rankTarget(board, 'Zed', 72000), { rank: null, target: { rank: 3, time: 70000 } });
  assert.deepEqual(rankTarget(board, 'Zed', null), { rank: null, target: { rank: 4, time: 75000 } });
  assert.equal(rankLine(rankTarget(board, '', NaN), fmt), 'Beat 75s for #4');
});

test('faster than everyone but not uploaded, or empty board: nothing to show', () => {
  assert.deepEqual(rankTarget(board, 'Zed', 50000), { rank: null, target: null });
  assert.deepEqual(rankTarget([], 'Ace', 1), { rank: null, target: null });
  assert.deepEqual(rankTarget(undefined, 'Ace', 1), { rank: null, target: null });
  assert.equal(rankLine(rankTarget([], 'Ace', 1), fmt), '');
});
