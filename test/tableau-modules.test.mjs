import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TORONTO,
  PROGRESS_STEPS,
  parsePendingClaim,
  claimHashSuffix,
  aiCanadaFailureMessage,
} from '../site/tableau-constants.js';
import {
  addIsoDays,
  addIsoMonths,
  weekStartMonday,
  monthGridInfo,
  formatStatsDuration,
} from '../site/tableau-schedule-utils.js';
import {
  TABLEAU_DON_COPY,
  validateTableauDonateAmount,
  isTrustedTableauStripeUrl,
} from '../site/tableau-donate-modal.js';

test('tableau-constants: claim parsing, hash suffix, and AI failure formatting', () => {
  assert.equal(TORONTO, 'America/Toronto');
  assert.equal(PROGRESS_STEPS.length, 5);
  const validHex = 'a'.repeat(64);
  assert.equal(parsePendingClaim({ hash: `#r=${validHex}` }, null), validHex);
  assert.equal(parsePendingClaim({ hash: '#q=PSQ1:abc' }, null), 'PSQ1:abc');
  assert.equal(parsePendingClaim({ hash: '#r=invalid' }, null), '');
  assert.equal(claimHashSuffix(validHex), `#r=${validHex}`);
  assert.equal(claimHashSuffix('PSQ1:a+b'), '#q=PSQ1%3Aa%2Bb');
  assert.ok(aiCanadaFailureMessage(503, {}).includes('CQL Canada'));
  assert.equal(aiCanadaFailureMessage(200, {}), '');
});

test('tableau-schedule-utils: ISO date math, Monday week anchor, month grid, and duration formatting', () => {
  assert.equal(addIsoDays('2026-12-28', 4), '2027-01-01');
  assert.equal(addIsoMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(weekStartMonday('2026-12-30'), '2026-12-28');
  const grid = monthGridInfo(2026, 11);
  assert.equal(grid.cells.length % 7, 0);
  assert.ok(grid.cells.some((c) => c.dayIso === '2026-12-28' && c.inMonth));
  assert.equal(formatStatsDuration(-1), '—');
  assert.equal(formatStatsDuration(900000), '15 min');
});

test('tableau-donate-modal: amount validation, Stripe URL guard, and bilingual copy', () => {
  assert.equal(validateTableauDonateAmount('25,50'), 25.5);
  assert.equal(validateTableauDonateAmount(0.5), null);
  assert.equal(validateTableauDonateAmount(10001), null);
  assert.equal(isTrustedTableauStripeUrl('https://checkout.stripe.com/c/pay/cs_test_1'), true);
  assert.equal(isTrustedTableauStripeUrl('https://evil.example/pay'), false);
  assert.equal(TABLEAU_DON_COPY.fr.presetLabel(10), '10 $');
  assert.equal(TABLEAU_DON_COPY.en.presetLabel(10), '$10');
});
