import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEntitlementReport,
  createFailClosedManifestTemplate,
  SOURCE_ENTITLEMENT_POLICIES,
} from '../scripts/entitlement-report.mjs';
import { validateRightsManifest } from '../scripts/rights-manifest.mjs';

function sampleLawfulPlan() {
  const mkItem = (slug, sourceHost, disposition, reasons) => ({
    slug,
    sourceHost,
    disposition,
    reasons,
    currentPositiveProposal: disposition !== 'attention-proposal',
    receiptVerified: true,
    rightsRecorded: disposition === 'rights-recorded-unverified',
    rightsEvaluable: sourceHost === 'www.inesss.qc.ca' || sourceHost === 'www.opq.org',
    needsRightsReview: disposition === 'never-attempted',
    neverAttempted: disposition === 'never-attempted',
    acquisitionAuthorized: false,
    publicationEligible: false,
    reviewOnly: true,
    selected: false,
  });

  const items = [
    mkItem('official-aaaa1111bbbb2222cccc3333', 'www.inesss.qc.ca', 'never-attempted', ['never-attempted']),
    mkItem('official-aaaa1111bbbb2222cccc4444', 'www.inesss.qc.ca', 'never-attempted', ['never-attempted']),
    mkItem('official-bbbb1111cccc2222dddd3333', 'www.opq.org', 'never-attempted', ['never-attempted']),
    mkItem('pl67-0000111122223333444455556666', null, 'blocked-acquisition-unresolved', ['unsupported-host']),
    mkItem('official-cccc1111dddd2222eeee3333', null, 'blocked-accounting', ['invalid-accounting']),
    mkItem('official-dddd1111eeee2222ffff3333', 'www.inesss.qc.ca', 'blocked-integrity', ['invalid-publication']),
    mkItem('official-eeee1111ffff2222aaaa3333', 'www.inesss.qc.ca', 'rights-recorded-unverified', ['rights-recorded-unverified']),
    mkItem('official-ffff1111aaaa2222bbbb3333', 'www.opq.org', 'attention-proposal', ['empty-proposal']),
  ];

  return {
    scope: 'local-lawful-evidence-plan',
    metadataOnly: true,
    reviewOnly: true,
    acquisitionAuthorized: false,
    publicationEligible: false,
    policyVersion: 'lawful-evidence-plan/v1',
    now: 1795456827291,
    truncated: false,
    counts: {
      scanned: items.length,
      dispositions: {
        'blocked-integrity': 1,
        'blocked-privacy': 0,
        'blocked-quarantine': 0,
        'blocked-accounting': 1,
        'blocked-acquisition-unresolved': 1,
        'attention-proposal': 1,
        'rights-recorded-unverified': 1,
        'never-attempted': 3,
        'retry-due': 0,
        'retry-deferred': 0,
        'unknown-attention': 0,
      },
    },
    reconciliation: {
      dispositionsSum: items.length,
      equalsScanned: true,
      flagsOverlap: true,
    },
    items,
  };
}

test('buildEntitlementReport reconciles disjoint tracks and strips slugs/URLs/PHI', () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('Network call forbidden in offline entitlement report');
  };
  try {
    const plan = sampleLawfulPlan();
    plan.items[0].sourceQuote = 'SECRET_RAW_QUOTE_DO_NOT_LEAK';
    plan.items[0].sourceUrl = 'https://www.inesss.qc.ca/should-not-leak';

    const report = buildEntitlementReport(plan);
    assert.equal(report.scope, 'local-entitlement-triage');
    assert.equal(report.metadataOnly, true);
    assert.equal(report.reviewOnly, true);
    assert.equal(report.acquisitionAuthorized, false);
    assert.equal(report.publicationEligible, false);
    assert.equal(report.scanned, 8);
    assert.equal(report.tracksSum, 8);
    assert.equal(report.equalsScanned, true);
    assert.equal(report.itemsComplete, true);

    assert.equal(report.tracks.track1DocumentNoticeCheck.total, 3);
    assert.deepEqual(report.tracks.track1DocumentNoticeCheck.byHost, {
      'www.inesss.qc.ca': 2,
      'www.opq.org': 1,
      other: 0,
    });
    assert.equal(report.tracks.track2WrittenAuthorizationRequired.total, 1);
    assert.equal(report.tracks.track3IntegrityOrAccountingRepair.total, 3);
    assert.equal(report.tracks.track4ProposalOrHoldReview.total, 1);

    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes('official-aaaa1111bbbb2222cccc3333'), false);
    assert.equal(serialized.includes('pl67-0000111122223333444455556666'), false);
    assert.equal(serialized.includes('SECRET_RAW_QUOTE_DO_NOT_LEAK'), false);
    assert.equal(serialized.includes('https://www.inesss.qc.ca/should-not-leak'), false);

    for (const policy of Object.values(SOURCE_ENTITLEMENT_POLICIES)) {
      assert.equal(policy.automaticGrantAllowed, false);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('buildEntitlementReport refuses malformed or unreconciled plan input', () => {
  assert.throws(() => buildEntitlementReport(null), /metadataOnly/);
  assert.throws(() => buildEntitlementReport({ scope: 'wrong', metadataOnly: true }), /metadataOnly/);
  const broken = sampleLawfulPlan();
  broken.reconciliation.equalsScanned = false;
  assert.throws(() => buildEntitlementReport(broken), /unreconciled/);
});

test('createFailClosedManifestTemplate always fails closed under validateRightsManifest', () => {
  const tpl = createFailClosedManifestTemplate();
  assert.equal(tpl.acquisitionPermitted, false);
  assert.equal(tpl.reusePermitted, false);
  assert.equal(tpl.reviewerProvenance, undefined);
  assert.deepEqual(tpl.unresolvedRestrictions, ['human-legal-review-required']);

  const validation = validateRightsManifest(tpl, { now: Date.parse('2026-11-23T12:00:00.000Z') });
  assert.equal(validation.valid, false);
  assert.equal(validation.acquisitionPermitted, false);
  assert.equal(validation.reusePermitted, false);

  const forged = validateRightsManifest(
    { ...tpl, policy: 'fair-dealing-granted', reviewerProvenance: { kind: 'human-reviewed', reviewerId: 'agent' } },
    { now: Date.parse('2026-11-23T12:00:00.000Z') },
  );
  assert.equal(forged.valid, false);
  assert.equal(forged.acquisitionPermitted, false);
});
