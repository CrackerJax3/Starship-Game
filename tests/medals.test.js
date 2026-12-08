import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAR, medalFor, nextMedal, medalScore, atLeast, bestMedal, recordMedal,
} from '../medals.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('medal thresholds: gold < 1:10, silver < 1:30, bronze otherwise', () => {
  assert.equal(PAR.gold, 70000);
  assert.equal(PAR.silver, 90000);
  assert.equal(medalFor(59000), 'gold');
  assert.equal(medalFor(69999), 'gold');
  assert.equal(medalFor(70000), 'silver');
  assert.equal(medalFor(89999), 'silver');
  assert.equal(medalFor(90000), 'bronze');
  assert.equal(medalFor(600000), 'bronze');
});

test('invalid times get no medal', () => {
  assert.equal(medalFor(NaN), null);
  assert.equal(medalFor(0), null);
  assert.equal(medalFor(undefined), null);
});

test('nextMedal reports the gap to the next tier', () => {
  assert.deepEqual(nextMedal(95000), { medal: 'silver', gapMs: 5001 });
  assert.deepEqual(nextMedal(71000), { medal: 'gold', gapMs: 1001 });
  assert.equal(nextMedal(65000), null);
});

test('ordering helpers', () => {
  assert.ok(medalScore('gold') > medalScore('silver'));
  assert.ok(medalScore('silver') > medalScore('bronze'));
  assert.equal(medalScore(null), 0);
  assert.ok(atLeast('gold', 'silver'));
  assert.ok(atLeast('silver', 'silver'));
  assert.ok(!atLeast('bronze', 'silver'));
  assert.ok(!atLeast(null, 'bronze'));
  assert.ok(!atLeast('gold', null));
});

test('recordMedal keeps only the best medal', () => {
  const s = mem();
  assert.equal(bestMedal(s), null);
  assert.deepEqual(recordMedal('bronze', s), { best: 'bronze', improved: true });
  assert.deepEqual(recordMedal('silver', s), { best: 'silver', improved: true });
  assert.deepEqual(recordMedal('bronze', s), { best: 'silver', improved: false });
  assert.deepEqual(recordMedal('silver', s), { best: 'silver', improved: false });
  assert.deepEqual(recordMedal('gold', s), { best: 'gold', improved: true });
  assert.equal(bestMedal(s), 'gold');
});

test('garbage in storage is ignored', () => {
  const s = mem();
  s.setItem('bestMedal', 'platinum');
  assert.equal(bestMedal(s), null);
});

test('newlyUnlocked: only items crossed by the medal step', async () => {
  const { newlyUnlocked } = await import('../medals.js');
  const items = [{ id: 'a' }, { id: 's', medal: 'silver' }, { id: 'g', medal: 'gold' }];
  assert.deepEqual(newlyUnlocked(items, null, 'bronze').map((i) => i.id), []);
  assert.deepEqual(newlyUnlocked(items, 'bronze', 'silver').map((i) => i.id), ['s']);
  assert.deepEqual(newlyUnlocked(items, null, 'gold').map((i) => i.id), ['s', 'g']);
  assert.deepEqual(newlyUnlocked(items, 'silver', 'gold').map((i) => i.id), ['g']);
  assert.deepEqual(newlyUnlocked(items, 'gold', 'gold').map((i) => i.id), []);
});
