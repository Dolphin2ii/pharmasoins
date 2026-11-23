import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  ALLOWED_POLICIES,
  attemptBudgetKey,
  selectRightsWorkBatch,
  validateRightsManifest,
  writePrivateRightsManifest,
} from '../scripts/rights-manifest.mjs';
import { acquireVerifiedOriginal, resolveSourceReuse } from '../scripts/resolve-source-reuse.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const NOW = Date.parse('2026-11-23T12:00:00.000Z');
const OPQ_URL = 'https://www.opq.org/wp-content/uploads/guide-test.pdf';
const INESSS_URL = 'https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guide_test.pdf';
const PUBLIC_ID_OPQ = 'official-a1b2c3d4e5f60718293a4b5c';
const PUBLIC_ID_INESSS = 'official-0102030405060708090a0b0c';

function validManifest(overrides = {}) {
  return {
    version: 1,
    publicSourceId: PUBLIC_ID_OPQ,
    originalSha256: sha256('%PDF-1.4\nOPQ grant'),
    sourceUrl: OPQ_URL,
    grantEvidenceLocator: 'Original PDF page 1; reproduction notice',
    grantEvidenceHash: sha256('La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.'),
    licensingUrl: 'https://www.opq.org/conditions-utilisation/',
    conditionsUrl: 'https://www.opq.org/conditions-utilisation/',
    permittedAcquisitionScope: 'public-evidence-inspection',
    permittedReuseScope: 'public-evidence-excerpts-and-derived-claims',
    policy: 'OPQ-partial-reproduction',
    attribution: 'Ordre des pharmaciens du Québec.',
    noncommercialScope: false,
    reviewedAt: '2026-11-20T00:00:00.000Z',
    expiresAt: '2027-05-20T00:00:00.000Z',
    recheckAt: '2027-02-20T00:00:00.000Z',
    unresolvedRestrictions: [],
    acquisitionPermitted: true,
    reusePermitted: true,
    reviewerProvenance: { kind: 'human-reviewed', reviewerId: 'operator-1' },
    ...overrides,
  };
}

test('validates exact OPQ/INESSS manifests and refuses missing provenance, placeholders, wildcards, foreign licensing hosts, unknown keys, and PHI', () => {
  assert.ok(ALLOWED_POLICIES.has('OPQ-partial-reproduction'));
  const okOpq = validateRightsManifest(validManifest(), { now: NOW });
  assert.equal(okOpq.valid, true);
  assert.equal(okOpq.acquisitionPermitted, true);
  assert.equal(okOpq.reusePermitted, true);

  const okInesss = validateRightsManifest(validManifest({
    publicSourceId: PUBLIC_ID_INESSS,
    sourceUrl: INESSS_URL,
    policy: 'INESSS-noncommercial-attribution',
    noncommercialScope: true,
    licensingUrl: 'https://www.inesss.qc.ca/conditions/',
    conditionsUrl: 'https://www.inesss.qc.ca/conditions/',
  }), { now: NOW });
  assert.equal(okInesss.valid, true);

  // Omitted reviewerProvenance when permitted=true is refused
  const noProv = validManifest();
  delete noProv.reviewerProvenance;
  const missingProv = validateRightsManifest(noProv, { now: NOW });
  assert.equal(missingProv.valid, false);
  assert.ok(missingProv.reasons.includes('missing-reviewer-provenance'));

  // Automated/placeholder reviewer IDs refused
  for (const badReviewer of ['agent', 'auto-curator', 'ai-agent', 'llm', 'bot-1', 'TBD', 'N/A']) {
    const res = validateRightsManifest(validManifest({ reviewerProvenance: { kind: 'human-reviewed', reviewerId: badReviewer } }), { now: NOW });
    assert.equal(res.valid, false, badReviewer);
  }

  // Wildcard / root / dot-segment sourceUrl and foreign licensingUrl refused
  for (const badUrl of ['https://www.opq.org/*', 'https://www.opq.org/', 'https://www.opq.org/a/../b.pdf', 'https://127.0.0.1/a.pdf']) {
    assert.equal(validateRightsManifest(validManifest({ sourceUrl: badUrl }), { now: NOW }).valid, false, badUrl);
  }
  assert.equal(validateRightsManifest(validManifest({ licensingUrl: 'https://evil.example/terms' }), { now: NOW }).valid, false);

  // Unknown manifest keys refused
  assert.equal(validateRightsManifest(validManifest({ fairDealing: true }), { now: NOW }).valid, false);

  // Noncommercial violation
  const nonCommercialMissing = validateRightsManifest(validManifest({
    sourceUrl: INESSS_URL,
    policy: 'INESSS-noncommercial-attribution',
    licensingUrl: 'https://www.inesss.qc.ca/conditions/',
    conditionsUrl: 'https://www.inesss.qc.ca/conditions/',
    noncommercialScope: false,
  }), { now: NOW });
  assert.equal(nonCommercialMissing.valid, false);
  assert.ok(nonCommercialMissing.reasons.includes('noncommercial-obligation-violated'));

  // Automatic fair-dealing switch refused
  const fairDealing = validateRightsManifest(validManifest({ fairDealingGranted: true }), { now: NOW });
  assert.equal(fairDealing.valid, false);
  assert.ok(fairDealing.reasons.includes('forbidden-automatic-exception-or-wildcard'));

  // Expired manifest fails closed
  const expired = validateRightsManifest(validManifest({ expiresAt: '2026-11-22T00:00:00.000Z' }), { now: NOW });
  assert.equal(expired.valid, false);
  assert.ok(expired.reasons.includes('manifest-expired'));

  // Unresolved restrictions keep acquisition & reuse blocked
  const restricted = validateRightsManifest(validManifest({ unresolvedRestrictions: ['AI feeding restriction pending counsel review'] }), { now: NOW });
  assert.equal(restricted.acquisitionPermitted, false);
  assert.equal(restricted.reusePermitted, false);

  // Bill 25 PHI takes precedence even when another field is oversized
  const phiManifest = validateRightsManifest(validManifest({
    attribution: 'A'.repeat(1200),
    grantEvidenceLocator: 'patient Tremblay RAMQ ABCD12345678',
  }), { now: NOW });
  assert.equal(phiManifest.valid, false);
  assert.deepEqual(phiManifest.reasons, ['privacy-refusal']);
});

test('writePrivateRightsManifest isolates away from live inbox including nested/case-variant inbox paths and enforces atomic write-once', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-rights-manifest-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const inboxDir = path.join(root, 'inbox');
  const outDir = path.join(root, 'private-rights');
  await fs.mkdir(inboxDir, { recursive: true });

  const manifest = validManifest();
  await assert.rejects(
    writePrivateRightsManifest({ outputDir: inboxDir, inboxDir, manifest, now: NOW }),
    /never be written inside the live inbox/,
  );
  await assert.rejects(
    writePrivateRightsManifest({ outputDir: path.join(root, 'INBOX', 'nested'), inboxDir, manifest, now: NOW }),
    /never be written inside the live inbox/,
  );

  const first = await writePrivateRightsManifest({ outputDir: outDir, inboxDir, manifest, now: NOW });
  assert.equal(first.written, true);
  assert.equal(path.basename(first.path), `${PUBLIC_ID_OPQ}.rights-manifest.json`);

  const second = await writePrivateRightsManifest({ outputDir: outDir, inboxDir, manifest, now: NOW });
  assert.equal(second.written, false);
  assert.equal(second.idempotent, true);

  const altered = validManifest({ attribution: 'Different attribution' });
  await assert.rejects(
    writePrivateRightsManifest({ outputDir: outDir, inboxDir, manifest: altered, now: NOW }),
    /conflict/,
  );
});

test('acquireVerifiedOriginal pins manifest.originalSha256 even when expectedOriginalSha256 is omitted, handles null body, and causes ZERO network calls when blocked', async (t) => {
  const pdfBytes = Buffer.from('%PDF-1.4\nLa reproduction partielle de ce document est autorisée à condition d’en mentionner la source.');
  const expectedHash = sha256(pdfBytes);
  const manifest = validManifest({ originalSha256: expectedHash });

  let fetchCalls = 0;
  await assert.rejects(
    acquireVerifiedOriginal(OPQ_URL, {
      manifest: validManifest({ originalSha256: expectedHash, unresolvedRestrictions: ['pending'] }),
      expectedOriginalSha256: expectedHash,
      now: NOW,
      robotsImpl: () => { assert.fail('robots should not be called when manifest is blocked'); },
      fetchImpl: () => { fetchCalls++; assert.fail('fetch should not be called'); },
    }),
    /Acquisition basis unresolved/,
  );
  assert.equal(fetchCalls, 0);

  await assert.rejects(
    acquireVerifiedOriginal(OPQ_URL, {
      manifest,
      expectedOriginalSha256: expectedHash,
      now: NOW,
      robotsImpl: async () => false,
      fetchImpl: () => { fetchCalls++; assert.fail('body fetch should not run when robots denies'); },
    }),
    /Robots policy refused/,
  );
  assert.equal(fetchCalls, 0);

  // Even without expectedOriginalSha256, mismatched body vs manifest.originalSha256 is refused
  await assert.rejects(
    acquireVerifiedOriginal(OPQ_URL, {
      manifest,
      now: NOW,
      robotsImpl: async () => true,
      fetchImpl: async () => new Response(Buffer.from('%PDF-1.4\ndifferent content'), { status: 200 }),
    }),
    /mismatch/,
  );

  // Null body (204) fails cleanly with ReuseAcquisitionError
  await assert.rejects(
    acquireVerifiedOriginal(OPQ_URL, {
      manifest,
      now: NOW,
      robotsImpl: async () => true,
      fetchImpl: async () => new Response(null, { status: 204 }),
    }),
    /Original unavailable/,
  );

  const err429 = await acquireVerifiedOriginal(OPQ_URL, {
    manifest,
    expectedOriginalSha256: expectedHash,
    now: NOW,
    robotsImpl: async () => true,
    fetchImpl: async () => new Response('rate limited', { status: 429, headers: { 'retry-after': '12' } }),
  }).catch((e) => e);
  assert.equal(err429.status, 429);
  assert.equal(err429.retryAfterMs, 12000);

  const inbox = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-reuse-guard-'));
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const dir = path.join(inbox, PUBLIC_ID_OPQ);
  await fs.mkdir(dir);
  const sourcePayload = { '@graph': [{ sourceDocument: { '@id': OPQ_URL }, sourceHash: expectedHash, sourceQuote: 'Synthetic source', pageNumber: 1 }] };
  const raw = JSON.stringify(sourcePayload);
  await fs.writeFile(path.join(dir, `${PUBLIC_ID_OPQ}.jsonld`), raw);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({
    contextGraphId: 'aipharmagent',
    slug: PUBLIC_ID_OPQ,
    payloadHash: sha256(raw),
    status: 'written',
    layer: 'working-memory',
    shared: false,
  }));

  const blockedReuse = await resolveSourceReuse({
    inbox,
    slug: PUBLIC_ID_OPQ,
    requireVerifiedAcquisition: true,
    now: NOW,
    fetchOriginal: () => assert.fail('fetchOriginal must not run without verified acquisition manifest'),
  });
  assert.equal(blockedReuse.status, 'blocked');
  assert.equal(blockedReuse.shared, false);
});

test('selectRightsWorkBatch preserves holds across policyVersion changes, excludes running/corrupt priors, and rejects duplicates', () => {
  const h1 = sha256('s1');
  const p1 = sha256('p1');
  const heldId = 'official-000000000000000000000007';
  const runningId = 'official-000000000000000000000008';
  const corruptTotalId = 'official-000000000000000000000009';
  const oldKey = attemptBudgetKey({ publicSourceId: heldId, sourceHash: h1, proposalHash: p1, policyVersion: 'rights-manifest/v1' });
  const runKey = attemptBudgetKey({ publicSourceId: runningId, sourceHash: h1, proposalHash: p1, policyVersion: 'rights-manifest/v2' });

  const candidates = [
    { publicSourceId: 'official-000000000000000000000001', sourceHost: 'www.inesss.qc.ca', sourceHash: h1, proposalHash: p1 },
    { publicSourceId: 'official-000000000000000000000002', sourceHost: 'www.inesss.qc.ca', sourceHash: h1, proposalHash: p1 },
    { publicSourceId: 'official-000000000000000000000003', sourceHost: 'www.opq.org', sourceHash: h1, proposalHash: p1 },
    { publicSourceId: 'official-000000000000000000000004', sourceHost: 'www.opq.org', sourceHash: h1, proposalHash: p1 },
    { publicSourceId: 'official-000000000000000000000005', sourceHost: 'www.opq.org', sourceHash: h1, proposalHash: p1, missingAccounting: true },
    { publicSourceId: 'official-000000000000000000000006', sourceHost: 'www.inesss.qc.ca', sourceHash: h1, proposalHash: p1, maxTotalAttempts: 3 },
    { publicSourceId: heldId, sourceHost: 'www.inesss.qc.ca', sourceHash: h1, proposalHash: p1 },
    { publicSourceId: runningId, sourceHost: 'www.opq.org', sourceHash: h1, proposalHash: p1 },
    { publicSourceId: corruptTotalId, sourceHost: 'www.inesss.qc.ca', sourceHash: h1, proposalHash: p1 },
  ];
  const batch = selectRightsWorkBatch({
    candidates,
    attemptState: {
      sourceTotals: { 'official-000000000000000000000006': 3, [corruptTotalId]: -5 },
      entries: {
        [oldKey]: { publicSourceId: heldId, status: 'privacy-blocked', lastAttemptAt: NOW - 1000 },
        [runKey]: { publicSourceId: runningId, status: 'running', lastAttemptAt: NOW - 1000 },
      },
    },
    policyVersion: 'rights-manifest/v2',
    now: NOW,
    limit: 4,
  });
  assert.equal(batch.selected.length, 4);
  assert.deepEqual(
    batch.selected.map((s) => s.sourceHost),
    ['www.inesss.qc.ca', 'www.opq.org', 'www.inesss.qc.ca', 'www.opq.org'],
  );
  assert.ok(batch.excluded.some((e) => e.publicSourceId === heldId && e.reason === 'privacy-blocked'));
  assert.ok(batch.excluded.some((e) => e.publicSourceId === runningId && e.reason === 'running-deferred'));
  assert.ok(batch.excluded.some((e) => e.publicSourceId === corruptTotalId && e.reason === 'unknown-attempt-state'));

  assert.throws(
    () => selectRightsWorkBatch({
      candidates: [
        { publicSourceId: PUBLIC_ID_OPQ, sourceHost: 'www.opq.org', sourceHash: h1, proposalHash: p1 },
        { publicSourceId: PUBLIC_ID_OPQ, sourceHost: 'www.opq.org', sourceHash: h1, proposalHash: p1 },
      ],
      now: NOW,
    }),
    /Duplicate candidate/,
  );
});
