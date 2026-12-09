import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODIFIERS, dayKey, hash, dailyFor, dailyBest, recordDaily,
} from '../daily.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('dayKey is the UTC date', () => {
  assert.equal(dayKey(new Date('2026-12-08T23:30:00Z')), '2026-12-08');
  assert.equal(dayKey(new Date('2026-12-08T23:30:00-05:00')), '2026-12-09');
});

test('hash is stable (FNV-1a reference values)', () => {
  assert.equal(hash(''), 0x811c9dc5);
  assert.equal(hash('a'), 0xe40c292c);
  assert.equal(hash('foobar'), 0xbf9cf968);
});

test('same day -> same modifier, deterministic', () => {
  const a = dailyFor('2026-12-08');
  const b = dailyFor('2026-12-08');
  assert.deepEqual(a, b);
  assert.equal(a.day, '2026-12-08');
  assert.ok(MODIFIERS.some((m) => m.id === a.id));
});

test('consecutive days never repeat, and all modifiers show up over a year', () => {
  const seen = new Set();
  const d = new Date('2026-01-01T00:00:00Z');
  let prev = null;
  for (let i = 0; i < 365; i += 1) {
    const cur = dailyFor(dayKey(d)).id;
    assert.notEqual(cur, prev, `repeat on ${dayKey(d)}`);
    seen.add(cur);
    prev = cur;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  assert.equal(seen.size, MODIFIERS.length);
});

test('every modifier is mild (within ±40%)', () => {
  MODIFIERS.forEach((m) => {
    Object.values(m.mods).forEach((v) => assert.ok(v >= 0.6 && v <= 1.4, m.id));
  });
});

test('daily best is per day and keeps the fastest', () => {
  const s = mem();
  assert.equal(dailyBest('2026-12-08', s), null);
  assert.deepEqual(recordDaily(80000, '2026-12-08', s), { best: 80000, prevBest: null, isBest: true });
  assert.deepEqual(recordDaily(85000, '2026-12-08', s), { best: 80000, prevBest: 80000, isBest: false });
  assert.deepEqual(recordDaily(75000.4, '2026-12-08', s), { best: 75000, prevBest: 80000, isBest: true });
  assert.equal(dailyBest('2026-12-08', s), 75000);
  assert.equal(dailyBest('2026-12-09', s), null, 'a new day starts fresh');
});
