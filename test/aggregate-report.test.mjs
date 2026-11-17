import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeBatches } from '../scripts/aggregate-report.mjs';

function batch(overrides = {}) {
  return {
    schema: 'aipharmagent.analytics.aggregate',
    version: 1,
    batchId: 'batch-alpha-1',
    revision: 1,
    supersedes: null,
    pharmacyId: 'pharmacie-a',
    period: { from: '2026-11-01T04:00:00.000Z', to: '2026-11-02T05:00:00.000Z', timeZone: 'America/Toronto' },
    generatedAt: '2026-11-02T12:00:00.000Z',
    counters: { consultationsSubmitted: 10, callbacksBooked: 6, consultationsCompleted: 5 },
    suppressedSmallCells: { cells: 2, rule: 'minimum-cell-5' },
    excluded: [
      'patient-or-case-identifiers', 'free-text', 'clinical-descriptions', 'exact-appointment-times',
      'raw-event-stream', 'hashed-identifiers',
    ],
    contract: { ref: 'contract-1', approvedAt: '2026-10-01', retentionDays: 30, minimumCell: 5, minimumTotal: 20 },
    ...overrides,
  };
}

test('the owner report merges batches once and applies a superseding correction', () => {
  const first = batch();
  const second = batch({
    batchId: 'batch-beta-1', pharmacyId: 'pharmacie-b', counters: { consultationsSubmitted: 7, callbacksBooked: 6 },
  });
  const correction = batch({
    batchId: 'batch-alpha-2', revision: 2, supersedes: 'batch-alpha-1:1',
    counters: { consultationsSubmitted: 12, callbacksBooked: 8, consultationsCompleted: 6 },
  });
  const report = mergeBatches([first, second, first, correction]);
  assert.equal(report.totals.consultationsSubmitted, 19);
  assert.equal(report.totals.callbacksBooked, 14);
  assert.equal(report.totals.consultationsCompleted, 6);
  assert.equal(report.batches.total, 3);
  assert.equal(report.batches.superseded, 1);
  assert.deepEqual(report.pharmacies, ['pharmacie-a', 'pharmacie-b']);
  assert.equal(report.perPharmacy['pharmacie-b'].consultationsSubmitted, 7);
  assert.equal(report.suppressedSmallCells.cells, 4);
  assert.equal(JSON.stringify(report).includes('consultationId'), false);
});

test('conflicting identities, mixed authorizations and small cells fail closed', () => {
  assert.throws(() => mergeBatches([batch(), batch({ counters: { consultationsSubmitted: 11 } })]), /batch-identity-conflict/);
  assert.throws(() => mergeBatches([
    batch(),
    batch({ batchId: 'batch-other', contract: { ref: 'contract-2' } }),
  ]), /mixed-authorization-refused/);
  assert.throws(() => mergeBatches([batch({ counters: { consultationsSubmitted: 2 } })]), /batch-small-cell-refused/);
  assert.throws(() => mergeBatches([batch({ counters: { patientId: 10 } })]), /batch-field-refused/);
  assert.throws(() => mergeBatches([batch({ excluded: ['free-text'] })]), /batch-exclusions-refused/);
  assert.throws(() => mergeBatches([batch({ contract: { ref: '' } })]), /batch-authorization-refused/);
  assert.throws(() => mergeBatches([]), /no-batches/);
});
