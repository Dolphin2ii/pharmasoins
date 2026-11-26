import test from 'node:test';
import assert from 'node:assert/strict';
import { localDayBounds, localMeasures, buildAggregate, aggregateIdentity } from '../connector/analytics.mjs';
import { ConsultationStore } from '../clinical/consultation/store.mjs';

const ACCOUNT = '00000000-0000-4000-8000-000000000000';

function fixture() {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy('pharmacie-a', 'Pharmacie A');
  store.ensurePharmacy('pharmacie-b', 'Pharmacie B');
  store.insertSystemAccount({
    id: ACCOUNT, emailNormalized: 'synthetic+analytics@invalid.local',
    passwordHash: 'disabled:synthetic', locale: 'fr', createdAt: '2026-01-01T00:00:00.000Z',
    disabledAt: '2026-01-01T00:00:00.000Z',
  });
  return store;
}

function addConsultation(store, { id, pharmacy = 'pharmacie-a', status = 'submitted', submittedAt, completedAt = null, clinicalMeta = null }) {
  store.db.prepare(`INSERT INTO consultations
    (id, account_id, pharmacy_id, status, locale, revision, public_answers, private_answers, clinical_meta_json, created_at, updated_at, submitted_at, completed_at, kind, form_version)
    VALUES (?, ?, ?, ?, 'fr', 1, '{}', '{}', ?, ?, ?, ?, ?, 'consultation', 'consultation-v1')`)
    .run(id, ACCOUNT, pharmacy, status, clinicalMeta === null ? null : JSON.stringify(clinicalMeta), submittedAt, submittedAt, submittedAt, completedAt);
}

test('local day bounds follow the Montreal DST transitions exactly', () => {
  const spring = localDayBounds('2026-03-08', 'America/Toronto');
  assert.equal(spring.from, '2026-03-08T05:00:00.000Z');
  assert.equal(spring.to, '2026-03-09T04:00:00.000Z');
  assert.equal(Date.parse(spring.to) - Date.parse(spring.from), 23 * 60 * 60 * 1000);
  const fall = localDayBounds('2026-11-01', 'America/Toronto');
  assert.equal(fall.from, '2026-11-01T04:00:00.000Z');
  assert.equal(fall.to, '2026-11-02T05:00:00.000Z');
  assert.equal(Date.parse(fall.to) - Date.parse(fall.from), 25 * 60 * 60 * 1000);
  assert.throws(() => localDayBounds('2026-02-30', 'America/Toronto'));
});

test('local measures count workflow events for one pharmacy and state absent evidence', () => {
  const store = fixture();
  try {
    addConsultation(store, { id: 'c1', submittedAt: '2026-03-08T15:00:00.000Z' });
    addConsultation(store, { id: 'c2', submittedAt: '2026-03-08T16:00:00.000Z', status: 'completed', completedAt: '2026-03-08T18:00:00.000Z' });
    addConsultation(store, { id: 'c3', pharmacy: 'pharmacie-b', submittedAt: '2026-03-08T16:00:00.000Z' });
    const bounds = localDayBounds('2026-03-08', 'America/Toronto');
    const measures = localMeasures({
      store, pharmacyId: 'pharmacie-a', from: bounds.from, to: bounds.to,
    });
    assert.equal(measures.ok, true);
    assert.equal(measures.measures.consultationsSubmitted.count, 2);
    assert.equal(measures.measures.consultationsCompleted.count, 1);
    assert.equal(measures.measures.attended.state, 'not-recorded');
    assert.equal(measures.measures.billed.state, 'not-recorded');
    assert.equal(measures.measures.paid.state, 'not-recorded');
    assert.equal(measures.measures.estimatedTimeSaved.state, 'not-calculated');
  } finally {
    store.close();
  }
});

test('a global aggregate is refused until explicitly authorized and suppresses small cells', () => {
  const store = fixture();
  try {
    for (let index = 0; index < 25; index += 1) {
      addConsultation(store, {
        id: `bulk-${index}`, submittedAt: `2026-03-08T${String(10 + (index % 8)).padStart(2, '0')}:${String(index).padStart(2, '0')}:00.000Z`,
        clinicalMeta: index === 0
          ? { pl67: {
            activityRationale: 'MARKER-RATIONALE-FICTIF',
            authorityBasis: 'MARKER-AUTHORITY-FICTIF',
            unresolvedQuestions: [{ id: 'q-1', text: 'MARKER-QUESTION-FICTIVE', by: 'pharm', at: '2026-03-08T10:00:00.000Z' }],
          } }
          : null,
      });
    }
    addConsultation(store, { id: 'small-1', status: 'completed', submittedAt: '2026-03-08T12:00:00.000Z', completedAt: '2026-03-08T13:00:00.000Z' });
    const bounds = localDayBounds('2026-03-08', 'America/Toronto');
    const base = {
      store, pharmacyId: 'pharmacie-a', from: bounds.from, to: bounds.to,
      batchId: 'batch-2026-03-08', revision: 1,
    };
    assert.equal(buildAggregate({ ...base, authorization: null }).code, 'analytics-unauthorized');
    assert.equal(buildAggregate({ ...base, authorization: { approved: true, contractRef: '' } }).code, 'analytics-unauthorized');
    const allowed = buildAggregate({
      ...base, authorization: { approved: true, contractRef: 'contract-synthetic-1', approvedAt: '2026-03-01', retentionDays: 30 },
    });
    assert.equal(allowed.ok, true, JSON.stringify(allowed));
    const batch = allowed.batch;
    assert.equal(batch.counters.consultationsSubmitted, 26);
    // The single completed case is below the cell minimum: summed, not labelled per service.
    assert.equal(batch.counters.consultationsCompleted, undefined);
    assert.equal(batch.suppressedSmallCells.cells, 1);
    const text = JSON.stringify(batch);
    assert.equal(text.includes('c1'), false);
    assert.equal(text.includes('pharmacie-b'), false);
    assert.equal(text.includes('2026-03-08T15:00'), false);
    assert.equal(text.includes('Motif'), false);
    // The aggregate export download serializes this same batch object. Worksheet free text and
    // clinical markers stay out of it.
    for (const marker of ['MARKER-RATIONALE-FICTIF', 'MARKER-AUTHORITY-FICTIF', 'MARKER-QUESTION-FICTIVE']) {
      assert.equal(text.includes(marker), false, `aggregate export ${marker}`);
    }
    assert.equal(aggregateIdentity(batch), 'batch-2026-03-08:1');
    // A period with too little activity is refused rather than published.
    assert.equal(buildAggregate({
      ...base, batchId: 'batch-empty', from: '2026-03-09T05:00:00.000Z', to: '2026-03-09T06:00:00.000Z',
      authorization: { approved: true, contractRef: 'contract-synthetic-1' },
    }).code, 'analytics-low-count');
  } finally {
    store.close();
  }
});
