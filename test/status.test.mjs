import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { publicStatus } from '../status.mjs';
test('status exposes aggregates only and never confuses candidates with clinical readiness', async () => {
  const root = await fs.mkdtemp('/tmp/opencode/pharm-status-');
  try {
    await fs.writeFile(path.join(root, 'coverage.json'), JSON.stringify({ topics: [{ id: 'scope', label: 'Scope' }] }));
    await fs.writeFile(path.join(root, 'official-sources.json'), JSON.stringify({ sources: [{ id: 'inesss', seed: 'https://www.inesss.qc.ca/index', secret: 'private' }] }));
    const dir = path.join(root, 'inbox', 'official-test'); await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', shared: false }));
    await fs.writeFile(path.join(dir, 'official-test.jsonld'), JSON.stringify({ '@graph': [{ sourceQuote: 'PRIVATE QUOTE' }] }));
    await fs.writeFile(path.join(dir, `curator-${'a'.repeat(64)}.proposal.json`), JSON.stringify({ status: 'review-needed', needsHumanReview: true, result: { candidates: [{ claim: 'PRIVATE CANDIDATE' }] } }));
    const result = await publicStatus({ root });
    assert.equal(result.officialDocuments, 1); assert.equal(result.candidateCount, 1);
    assert.equal(result.sharedClinicalReady, false); assert.equal(result.coverage[0].reviewedCount, 0);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|private|official-test|QUOTE/);
    await fs.mkdir(path.join(root, 'data/collector'), { recursive: true });
    await fs.writeFile(path.join(root, 'data/collector/last-run.json'), JSON.stringify({ checkedAt: '2026-10-30T00:00:00Z', errors: [{ url: 'https://www.inesss.qc.ca/index' }] }));
    assert.equal((await publicStatus({ root })).sources[0].status, 'unavailable');
    await fs.writeFile(path.join(root, 'data/collector/state.json'), JSON.stringify({ documents: { 'https://www.inesss.qc.ca/guide.pdf': { sourceId: 'inesss', checkedAt: '2026-10-29T00:00:00Z' } } }));
    const retained = (await publicStatus({ root })).sources[0];
    assert.equal(retained.status, 'ingested');
    assert.equal(retained.lastSuccessfulCheck, '2026-10-29T00:00:00.000Z');
    assert.equal(retained.lastAttemptAt, '2026-10-30T00:00:00.000Z');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('pipeline reports bounded aggregates and rejects corrupt, mismatched and private operational fields', async () => {
  const root = await fs.mkdtemp('/tmp/opencode/pharm-pipeline-');
  const write = (file, value) => fs.writeFile(path.join(root, file), JSON.stringify(value));
  try {
    await write('coverage.json', { version: 2, jurisdiction: 'QC', topics: [{ id: 'legal', label: 'Droit', requirements: [{ id: 'in-force' }] }] });
    await write('official-sources.json', { sources: [] });
    await fs.mkdir(path.join(root, 'data/discovery'), { recursive: true });
    const absent = await publicStatus({ root });
    assert.equal(absent.pipeline.status, 'unavailable');
    assert.equal(absent.reviewedCoverage.status, 'unavailable');
    const report = { version: 1, layer: 'working-memory', shared: false, clinicalApproval: false,
      coverage: { version: 2, jurisdiction: 'QC', total: 1, covered: 0, missing: 1, requirements: [{ id: 'in-force', status: 'unknown', evidenceCount: 0 }] },
      contributionSignals: [{ status: 'needs-independent-source', clinicalApproval: false, warning: 'PRIVATE patient NAME' }],
      owner: 'PRIVATE owner', proposalBacklog: ['PRIVATE-file.pdf'] };
    await write('data/discovery/report.json', report);
    await write('data/discovery/last-loop.json', { dryRun: false, finishedAt: '2026-10-29T12:00:00Z', stages: [{ ok: true }, { ok: false, error: 'PRIVATE /secret/patient.pdf' }], reviewed: 1000 });
    const result = await publicStatus({ root });
    assert.deepEqual(result.pipeline, { status: 'failed', lastCompletedAt: '2026-10-29T12:00:00.000Z', criticalStages: 1, degradedStages: 0, totalStages: 2 });
    await write('data/discovery/last-loop.json', { dryRun: false, finishedAt: '2026-10-29T12:00:00Z', stages: [{ ok: true, degraded: true }, { ok: true }] });
    assert.deepEqual((await publicStatus({ root })).pipeline, { status: 'degraded', lastCompletedAt: '2026-10-29T12:00:00.000Z', criticalStages: 0, degradedStages: 1, totalStages: 2 });
    await write('data/discovery/last-loop.json', { dryRun: false, finishedAt: '2026-10-29T12:00:00Z', stages: [{ ok: false, degraded: true }] });
    assert.deepEqual((await publicStatus({ root })).pipeline, { status: 'degraded', lastCompletedAt: '2026-10-29T12:00:00.000Z', criticalStages: 0, degradedStages: 1, totalStages: 1 });
    assert.deepEqual(result.reviewedCoverage, { status: 'reported', total: 1, unknown: 1, reviewed: 0 });
    assert.equal(result.independentSourceNeeds, 1);
    assert.equal(result.sharedClinicalReady, false);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|patient|secret|\.pdf|owner/);
    report.coverage.covered = 900;
    await write('data/discovery/report.json', report);
    assert.equal((await publicStatus({ root })).reviewedCoverage.status, 'unavailable');
    report.coverage = { ...report.coverage, covered: 1, missing: 0, requirements: [{ id: 'in-force', status: 'covered', evidenceCount: 1 }] };
    await write('data/discovery/report.json', report);
    assert.equal((await publicStatus({ root })).reviewedCoverage.reviewed, 1);
    assert.equal((await publicStatus({ root })).sharedClinicalReady, false);
    Object.assign(report.coverage, { automaticallyCuratedCount: 2, automaticallyCuratedRequirements: 1, humanReviewedCount: 1 });
    Object.assign(report.coverage.requirements[0], { automaticallyCuratedCount: 2, humanReviewedCount: 1 });
    await write('data/discovery/report.json', report);
    assert.deepEqual((await publicStatus({ root })).publicationInventory, { status: 'reported', automaticallyCuratedCount: 2,
      automaticallyCuratedRequirements: 1, humanReviewedCount: 1, humanVerification: 'not-human-verified', clinicalReady: false, remoteReadbackVerified: false });
    report.coverage.automaticallyCuratedCount = 1;
    await write('data/discovery/report.json', report);
    assert.equal((await publicStatus({ root })).publicationInventory.status, 'unavailable');
    const realistic = Array.from({ length: 485 }, (_, index) => index < 7 ? { ok: false } : index < 12 ? { ok: false, degraded: true } : { ok: true });
    await write('data/discovery/last-loop.json', { dryRun: false, finishedAt: '2026-10-29T12:00:00Z', stages: realistic });
    assert.deepEqual((await publicStatus({ root })).pipeline, { status: 'failed', lastCompletedAt: '2026-10-29T12:00:00.000Z', criticalStages: 7, degradedStages: 5, totalStages: 485 });
    const large = Array.from({ length: 3008 }, () => ({ ok: true }));
    await write('data/discovery/last-loop.json', { dryRun: false, finishedAt: '2026-10-29T12:00:00Z', stages: large });
    assert.deepEqual((await publicStatus({ root })).pipeline, { status: 'completed', lastCompletedAt: '2026-10-29T12:00:00.000Z', criticalStages: 0, degradedStages: 0, totalStages: 3008 });
    for (const value of [null, { dryRun: false, finishedAt: 'PRIVATE', stages: [] },
      { dryRun: false, finishedAt: '2026-10-29T12:00:00Z', stages: [{ ok: 'yes' }] },
      { dryRun: false, finishedAt: '2026-10-29T12:00:00Z', stages: [null] }]) {
      await write('data/discovery/last-loop.json', value);
      assert.equal((await publicStatus({ root })).pipeline.status, 'unavailable');
    }
    await fs.writeFile(path.join(root, 'data/discovery/report.json'), '{invalid');
    await fs.mkdir(path.join(root, 'data/collector'), { recursive: true });
    await write('data/collector/state.json', { documents: [null] });
    await fs.writeFile(path.join(root, 'data/collector/last-run.json'), '{invalid');
    assert.equal((await publicStatus({ root })).reviewedCoverage.status, 'unavailable');
    await fs.writeFile(path.join(root, 'data/discovery/last-loop.json'), ' '.repeat(8 * 1024 * 1024 + 1));
    assert.equal((await publicStatus({ root })).pipeline.status, 'unavailable');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('publicStatus exposes sanitized topicScrapers summary and rejects unsafe fields', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-status-topics-'));
  try {
    await fs.mkdir(path.join(root, 'data/collector'), { recursive: true });
    await fs.writeFile(path.join(root, 'official-sources.json'), JSON.stringify({ sources: [] }));
    await fs.writeFile(path.join(root, 'coverage.json'), JSON.stringify({ topics: [{ id: 'scope', label: 'Scope' }] }));
    await fs.writeFile(path.join(root, 'data/collector/topic-scrapers-state.json'), JSON.stringify({
      version: 1,
      lastRunAt: '2026-12-01T18:00:00Z',
      ok: true,
      topics: {
        'healthcanada-dpd': { status: 'ok', accessMode: 'ogl-canada-v2-api', ingested: 60, publishedCount: 60, checkedAt: '2026-12-01T18:00:00Z', note: 'PRIVATE /secret/patient.pdf' },
        'ramq-inspq-status': { status: 'blocked-403-manual-drop', accessMode: 'honest-probe-manual-drop', ingested: 0, publishedCount: 0, checkedAt: '2026-12-01T18:00:00Z' },
        'evil_BAD': { status: 'ok', accessMode: 'bad' },
      },
    }));
    const out = await publicStatus({ root });
    assert.equal(out.topicScrapers.ok, true);
    assert.equal(out.topicScrapers.topicCount, 2);
    assert.equal(out.topicScrapers.topics[0].id, 'healthcanada-dpd');
    assert.equal(out.topicScrapers.topics[1].status, 'blocked-403-manual-drop');
    assert.doesNotMatch(JSON.stringify(out), /PRIVATE|patient|secret|.pdf|evil_BAD/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
