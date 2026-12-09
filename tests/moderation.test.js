import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkCallsign, isCallsignAllowed, aliasFor, displayCallsign, cleanCallsign, hideCallsign, isCallsignHidden,
} from '../moderation.js';

test('known joke names from the live board are rejected', () => {
  ['Ligma', 'Mike Hawk', 'Dafuq', 'mikehawk', 'MIKE_HAWK', 'Da Fuq'].forEach((n) => {
    assert.equal(isCallsignAllowed(n), false, n);
  });
});

test('ordinary names from the live board are allowed', () => {
  ['Test', 'Iguessbro', 'CrackerJax', 'Hh', 'Idk', 'Pilot'].forEach((n) => {
    assert.equal(isCallsignAllowed(n), true, n);
  });
});

test('leetspeak, spacing, stretching and look-alike letters are caught', () => {
  [
    'L1gma', 'm1ke h4wk', 'f.u.c.k', 'fuuuuck', 'sh1t', '$hit', 'a$$', 'B00BS', 'n1gg3r', 'Fück',
    'ＦＵＣＫ', 'fυck', 'fu\u200bck', 'Deez Nuts', 'Ben Dover', 'BigAss', 'ass69', 'kkk',
  ].forEach((n) => assert.equal(isCallsignAllowed(n), false, n));
});

test('innocent words containing blocked fragments are allowed (Scunthorpe problem)', () => {
  [
    'Bass', 'Glass', 'Assassin', 'Classic', 'Cockpit', 'Scunthorpe', 'Peacock', 'Hancock', 'Shiitake',
    'Therapist', 'Grape', 'Sussex', 'Analyst', 'Raccoon', 'Spicy', 'Titan', 'Cumulus', 'Bobs',
    'Pilot2024', 'Ace69', 'Torpedo', 'Thorny', 'Mitsubishi', 'Nigeria',
  ].forEach((n) => assert.equal(isCallsignAllowed(n), true, n));
});

test('checkCallsign reports a reason', () => {
  assert.deepEqual(checkCallsign('   '), { ok: false, reason: 'empty' });
  assert.deepEqual(checkCallsign('Ligma'), { ok: false, reason: 'joke' });
  assert.deepEqual(checkCallsign('shithead'), { ok: false, reason: 'blocked' });
  assert.deepEqual(checkCallsign('Rocketeer'), { ok: true });
});

test('aliases are stable, case-insensitive and look like "Pilot 1234"', () => {
  const a = aliasFor('Mike Hawk');
  assert.match(a, /^Pilot \d{4}$/);
  assert.equal(aliasFor('mike hawk'), a);
  assert.equal(aliasFor('  Mike Hawk '), a);
  assert.notEqual(aliasFor('Ligma'), aliasFor('Dafuq'));
});

test('displayCallsign replaces blocked names and keeps clean ones', () => {
  assert.equal(displayCallsign('Ligma'), aliasFor('Ligma'));
  assert.equal(displayCallsign('CrackerJax'), 'CrackerJax');
  assert.equal(displayCallsign(''), 'Pilot');
  assert.equal(displayCallsign(null), 'Pilot');
});

test('cleanCallsign strips markup, control and zero-width characters and caps length', () => {
  assert.equal(cleanCallsign('<b>Hi</b>'), 'bHi/b');
  assert.equal(cleanCallsign('a\u0000b\u200bc'), 'abc');
  assert.equal(cleanCallsign('x'.repeat(40)).length, 20);
});

test('a hidden name renders as its alias', () => {
  assert.equal(isCallsignHidden('Rocketeer'), false);
  hideCallsign('Rocketeer');
  assert.equal(isCallsignHidden('rocketeer'), true);
  assert.equal(displayCallsign('Rocketeer'), aliasFor('Rocketeer'));
});
