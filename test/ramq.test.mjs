// Shared RAMQ helpers: format, sex marker, birth date and the explicit no-guess century rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveRamq, formatRamq, normalizeRamq } from '../clinical/shared/ramq.mjs';

const NOW = new Date('2026-11-18T12:00:00Z');

test('a RAMQ number is normalized and grouped as AAAA 1234 5678', () => {
  assert.equal(normalizeRamq('abcd-1234 5678'), 'ABCD12345678');
  assert.equal(normalizeRamq('ABCD1234'), null);
  assert.equal(normalizeRamq('ABCD123456789'), null);
  assert.equal(normalizeRamq('1234ABCD5678'), null);
  assert.equal(formatRamq('abcd12345678'), 'ABCD 1234 5678');
  assert.equal(formatRamq('abcd'), 'ABCD');
});

test('the sex marker and month are derived from the MM digits', () => {
  const male = deriveRamq('ABCD 9503 1500', { now: NOW });
  assert.equal(male.ok, true);
  assert.equal(male.sex, 'male');
  assert.equal(male.month, 3);
  assert.equal(male.dob, '1995-03-15');
  assert.equal(male.ambiguous, false);

  const female = deriveRamq('ABCD 9553 1500', { now: NOW });
  assert.equal(female.ok, true);
  assert.equal(female.sex, 'female');
  assert.equal(female.month, 3);
  assert.equal(female.dob, '1995-03-15');

  const invalid = deriveRamq('ABCD 9534 1500', { now: NOW });
  assert.deepEqual(invalid, { ok: false, code: 'ramq-invalid' });
});

test('an ambiguous 19xx/20xx number is never guessed', () => {
  // 1920 (age 106) and 2020 (age 6) are both plausible for a living patient.
  const ambiguous = deriveRamq('ABCD 2001 1500', { now: NOW });
  assert.equal(ambiguous.ok, true);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.dob, null);
  assert.deepEqual(ambiguous.centuryCandidates, ['1920-01-15', '2020-01-15']);
});

test('a single plausible century is filled and an implausible one is dropped', () => {
  // 1999 is 27; 2099 is in the future.
  assert.equal(deriveRamq('ABCD 9901 1500', { now: NOW }).dob, '1999-01-15');
  // 1900 is 126 (excluded); 2000 is 26.
  const young = deriveRamq('ABCD 0001 1500', { now: NOW });
  assert.equal(young.dob, '2000-01-15');
  assert.deepEqual(young.centuryCandidates, ['2000-01-15']);
});

test('an impossible calendar date is refused rather than rolled over', () => {
  // 1900-02-29 is not a leap day, 2000-02-29 is.
  const leap = deriveRamq('ABCD 0002 2900', { now: NOW });
  assert.equal(leap.ok, true);
  assert.deepEqual(leap.centuryCandidates, ['2000-02-29']);
  // 1901-02-29 and 2001-02-29 are both invalid.
  const bad = deriveRamq('ABCD 0102 2900', { now: NOW });
  assert.equal(bad.ok, true);
  assert.deepEqual(bad.centuryCandidates, []);
  assert.equal(bad.dob, null);
});
