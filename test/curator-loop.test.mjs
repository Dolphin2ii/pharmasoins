import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { curatorLoop, QUEUE_TIMEOUT_MS, PREPARE_TIMEOUT_MS, PUBLISH_TIMEOUT_MS } from '../scripts/curator-loop.mjs';
import { reviewQueue } from '../scripts/review-queue.mjs';
import { prepareReview } from '../scripts/prepare-review.mjs';
import { acquireLoopLock, releaseLoopLock } from '../scripts/loop-lock.mjs';

async function temporary(t) {
  const root = await fs.mkdtemp('/tmp/opencode/curator-loop-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('curator backlog extracts at most four new documents and blocks reuse-ineligible publication', async t => {
  const root = await temporary(t);
  const inbox = path.join(root, 'inbox');
  const quote = 'Synthetic public source quotation for mandatory review.';
  for (let i = 0; i < 5; i++) {
    const slug = `source-${i}`;
    await fs.mkdir(path.join(inbox, slug), { recursive: true });
    const payload = { '@graph': [{ '@type': 'pharm:SourceDraft', reviewStatus: 'draft', needsHumanReview: true, sourceDocument: 'https://www.opq.org/synthetic', sourceQuote: quote }] };
    await fs.writeFile(path.join(inbox, slug, `${slug}.jsonld`), JSON.stringify(payload));
    await fs.writeFile(path.join(inbox, slug, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }));
  }
  let modelCalls = 0;
  const calls = [];
  const report = await curatorLoop({ root, run: async (script, args, cwd, timeout) => {
    if (script === 'resolve-source-reuse.mjs') return { ok: true, data: { status: 'blocked', shared: false } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake', unprocessed: 1 } };
    calls.push(script);
    assert.equal(cwd, root);
    if (script === 'review-queue.mjs') {
      assert.deepEqual(args, ['--max=4', '--timeout-ms=120000']);
      assert.equal(timeout, QUEUE_TIMEOUT_MS);
      const data = await reviewQueue({ inbox, max: 4, run: async (_prompt, options) => {
        modelCalls++;
        assert.equal(options.timeoutMs, 120000);
        return { candidates: [{ claim: 'Synthetic candidate', topic: 'testing', jurisdiction: 'Québec', effectiveDate: null, uncertainty: 'Needs human review', evidence: [{ segment: 0, pageNumber: null, quote }] }], warnings: [] };
      } });
      return { ok: true, data };
    }
    if (script === 'publish-eligible.mjs') {
      assert.equal(timeout, 4 * PUBLISH_TIMEOUT_MS);
      assert.deepEqual(args, ['--batch', '--max=4']);
      return { ok: true, data: { published: 0, reused: 0, blocked: 4, failed: 0 } };
    }
    assert.equal(script, 'prepare-review.mjs');
    assert.equal(timeout, PREPARE_TIMEOUT_MS);
    return { ok: true, data: await prepareReview({ inbox, slug: args[1] }) };
  } });
  assert.equal(modelCalls, 4);
  assert.equal(report.newProposals, 4);
  assert.equal(report.prepared, 4);
  assert.equal(report.ok, true);
  assert.equal(report.automaticApproval, false);
  assert.equal(report.shared, false);
  assert.equal(report.blockedPublications, 4);
  assert.equal(report.automaticPublication, true);
  assert.equal(report.backlog.unprocessed, 1);
  assert.deepEqual(calls, ['review-queue.mjs', ...Array(4).fill('prepare-review.mjs'), 'publish-eligible.mjs']);
  for (const slug of (await fs.readdir(inbox)).filter(s => s.startsWith('candidate-'))) {
    const template = JSON.parse(await fs.readFile(path.join(inbox, slug, 'review.template.json'), 'utf8'));
    assert.equal(template.reviewer, '');
    for (const field of ['sourceReviewed', 'clinicalReviewed', 'privacyReviewed', 'noPhi']) assert.equal(template[field], false);
    await assert.rejects(fs.stat(path.join(inbox, slug, 'review.json')), { code: 'ENOENT' });
  }
});

test('partial queue errors and failed preparation do not block later valid rows; unchanged rows are not re-prepared', async t => {
  const root = await temporary(t);
  const prepared = [];
  const report = await curatorLoop({ root, run: async (script, args) => {
    if (script === 'resolve-source-reuse.mjs') return { ok: true, data: { status: 'blocked', shared: false } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake', unprocessed: 2 } };
    if (script === 'review-queue.mjs') return { ok: false, data: [
      { status: 'error', error: 'PRIVATE SOURCE TEXT' },
      { status: 'review-needed', slug: 'existing', candidates: 1, idempotent: true },
      { status: 'review-needed', slug: '../invalid', candidates: 1 },
      { status: 'review-needed', slug: 'empty', candidates: 0 },
      { status: 'review-needed', slug: 'valid', candidates: 2 },
      { status: 'review-needed', slug: 'later', candidates: 1, idempotent: true },
    ] };
    if (script === 'publish-eligible.mjs') return { ok: true, data: { published: 1, reused: 1, blocked: 0, failed: 0 } };
    assert.equal(script, 'prepare-review.mjs');
    prepared.push(args[1]);
    if (args[1] === 'existing') throw new Error('PRIVATE SOURCE TEXT');
    return { ok: true, data: { idempotent: args[1] === 'later', sourceQuote: 'PRIVATE SOURCE TEXT' } };
  } });
  assert.deepEqual(prepared, ['valid']);
  assert.equal(report.ok, false);
  assert.equal(report.reviewed, 4);
  assert.equal(report.existingProposals, 2);
  assert.equal(report.newProposals, 2);
  assert.equal(report.emptyProposals, 1);
  assert.equal(report.prepared, 1);
  assert.equal(report.existingPackages, 0);
  assert.equal(report.published, 1);
  assert.equal(report.reusedPublications, 1);
  assert.equal(report.shared, true);
  assert.deepEqual(report.errors, ['extraction-failed', 'proposal-result-invalid']);
  const file = path.join(root, 'data/discovery/last-curator-loop.json');
  const saved = await fs.readFile(file, 'utf8');
  assert.deepEqual(JSON.parse(saved), report);
  assert.ok(!saved.includes('PRIVATE SOURCE TEXT'));
  assert.ok(!saved.includes('../invalid'));
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.join(root, 'data/discovery/loop.lock'))).isFile(), true);
});

test('queue throws are reported without preparing or exposing exception text; existing lock is preserved', async t => {
  const root = await temporary(t);
  const report = await curatorLoop({ root, run: async script => {
    if (script === 'resolve-source-reuse.mjs') return { ok: true, data: { status: 'blocked', shared: false } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake', unprocessed: 3 } };
    if (script === 'publish-eligible.mjs') return { ok: true, data: { published: 1, reused: 0, blocked: 0, failed: 0 } };
    assert.equal(script, 'review-queue.mjs');
    throw new Error('private exception');
  } });
  assert.equal(report.ok, false);
  assert.deepEqual(report.errors, ['queue-failed']);
  assert.equal(report.published, 1);
  assert.equal(report.shared, true);
  const lock = path.join(root, 'data/discovery/loop.lock');
  const token = await acquireLoopLock(lock);
  await assert.rejects(curatorLoop({ root, run: () => assert.fail('locked') }), /Another bounded loop/);
  await releaseLoopLock(lock, token);
  assert.equal((await fs.stat(lock)).isFile(), true);
});

test('hourly units share the ingestion lock and budget both curator correction attempts', async () => {
  const service = await fs.readFile(new URL('../deploy/aipharmagent-curator.service', import.meta.url), 'utf8');
  const timer = await fs.readFile(new URL('../deploy/aipharmagent-curator.timer', import.meta.url), 'utf8');
  const ingest = await fs.readFile(new URL('../deploy/aipharmagent-ingest.service', import.meta.url), 'utf8');
  const sharedLock = '/usr/bin/flock -n /run/lock/aipharmagent-foundation.lock';
  assert.ok(service.includes(sharedLock));
  assert.ok(ingest.includes(sharedLock));
  assert.match(service, /WorkingDirectory=\/root\/aipharmagent-cg/);
  assert.match(service, /EnvironmentFile=\/root\/aipharmagent-cg\/\.env/);
  assert.match(service, /UMask=0077/);
  assert.match(service, /Nice=10/);
  assert.match(service, /TimeoutStartSec=40min/);
  assert.equal(QUEUE_TIMEOUT_MS, 17 * 60000);
  assert.ok(QUEUE_TIMEOUT_MS > 4 * 2 * 120000);
  assert.ok(40 * 60000 > QUEUE_TIMEOUT_MS + 4 * (PREPARE_TIMEOUT_MS + 2 * PUBLISH_TIMEOUT_MS));
  assert.match(timer, /OnBootSec=1min/);
  assert.match(timer, /OnUnitInactiveSec=5min/);
  assert.match(timer, /Unit=aipharmagent-curator.service/);
  assert.doesNotMatch(timer, /Persistent=|OnCalendar=/);
});

test('transient extraction deferrals are counted; a quarantine is reported precisely, not as an invalid result', async t => {
  const root = await temporary(t);
  const report = await curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [
      { status: 'retry-deferred' },
      { status: 'quarantined' },
      { status: 'bogus' },
    ] };
    if (script === 'publish-eligible.mjs') return { ok: true, data: { published: 0, reused: 0, blocked: 0, failed: 0, integrityBlocks: 0, attention: 0 } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake' } };
    return { ok: true, data: {} };
  } });
  assert.equal(report.extractionDeferred, 1);
  assert.equal(report.extractionQuarantined, 1);
  assert.deepEqual(report.errors, ['extraction-quarantined', 'proposal-result-invalid']);
  assert.equal(report.status, 'failed');
  assert.equal(report.reviewed, 0);
});

test('publication failures carry precise sanitized categories; integrity attention is explicit', async t => {
  const root = await temporary(t);
  const report = await curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [] };
    if (script === 'publish-eligible.mjs') return { ok: false, data: { published: 0, reused: 0, blocked: 0, failed: 1, integrityBlocks: 0, attention: 1,
      failures: [{ category: 'publication-receipt-mismatch', action: 'Manual integrity review required.', slugHash: 'synthetic' }] } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake' } };
    return { ok: true, data: {} };
  } });
  assert.equal(report.ok, false);
  assert.equal(report.status, 'failed');
  assert.deepEqual(report.errors, ['publication-failed:publication-receipt-mismatch']);
  assert.equal(report.publicationFailures[0].category, 'publication-receipt-mismatch');
  assert.equal(report.publicationAttention, 1);
  assert.ok(!JSON.stringify(report).includes('synthetic source text'));
});

test('expected reuse acquisition refusals degrade; integrity and unknown reuse failures stay critical', async t => {
  const root = await temporary(t);
  const run = category => curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [{ status: 'review-needed', slug: 'synthetic', candidates: 1 }] };
    if (script === 'prepare-review.mjs') return { ok: true, data: {} };
    if (script === 'resolve-source-reuse.mjs') return { ok: false, data: { status: 'failed', category } };
    if (script === 'publish-eligible.mjs') return { ok: true, data: { published: 0, reused: 0, blocked: 0, failed: 0, integrityBlocks: 0, attention: 0, unresolvedFailed: 0 } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake' } };
    return { ok: true, data: {} };
  } });
  const acquired = await run('source-unavailable');
  assert.equal(acquired.ok, true); assert.equal(acquired.status, 'degraded');
  assert.deepEqual(acquired.errors, []); assert.equal(acquired.reuseRefusals, 1);
  assert.deepEqual(acquired.reuseRefusalCategories, ['source-unavailable']);
  const copyProhibited = await run('original-copy-prohibited');
  assert.equal(copyProhibited.ok, true); assert.equal(copyProhibited.status, 'degraded');
  assert.deepEqual(copyProhibited.errors, []);
  assert.deepEqual(copyProhibited.reuseRefusalCategories, ['original-copy-prohibited']);
  const verification = await run('original-verification-failed');
  assert.equal(verification.ok, false); assert.equal(verification.status, 'failed');
  assert.deepEqual(verification.errors, ['reuse-resolution-failed:original-verification-failed']);
  const unknown = await run('unexpected-reuse-error');
  assert.equal(unknown.ok, false); assert.equal(unknown.status, 'failed');
  assert.deepEqual(unknown.errors, ['reuse-resolution-failed:unexpected-reuse-error']);
});

test('carried hard publication failures stay failed; soft integrity deferrals keep deferred attention', async t => {
  const root = await temporary(t);
  const run = publication => curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [] };
    if (script === 'publish-eligible.mjs') return { ok: publication.ok, data: publication.data };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake' } };
    return { ok: true, data: {} };
  } });
  const hard = await run({ ok: false, data: { published: 0, reused: 0, blocked: 0, failed: 0, unresolvedFailed: 1,
    unresolvedFailureCategories: ['unexpected-publication-error'], integrityBlocks: 0, attention: 0 } });
  assert.equal(hard.ok, false); assert.equal(hard.status, 'failed');
  assert.deepEqual(hard.errors, ['publication-unresolved-failed:unexpected-publication-error']);
  assert.equal(hard.unresolvedPublications, 1);
  assert.equal(hard.errors.includes('publication-backlog-failed'), false);
  const soft = await run({ ok: true, data: { published: 0, reused: 0, blocked: 0, failed: 0, unresolvedFailed: 0,
    unresolvedFailureCategories: [], integrityBlocks: 0, attention: 1, deferred: 1 } });
  assert.equal(soft.ok, true); assert.equal(soft.status, 'deferred-attention');
  assert.equal(soft.publicationAttention, 1);
});

test('a cycle that hits legacy integrity attention is not healthy; deferred-only attention stays visible', async t => {
  const root = await temporary(t);
  const run = data => curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [] };
    if (script === 'publish-eligible.mjs') return { ok: true, data };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake', publishedWithoutAccounting: 1 } };
    return { ok: true, data: {} };
  } });
  const hit = await run({ published: 0, reused: 0, blocked: 1, integrityBlocks: 1, failed: 0, attention: 1, deferred: 0 });
  assert.equal(hit.ok, false);
  assert.equal(hit.status, 'attention-required');
  assert.equal(hit.blockedIntegrity, 1);
  assert.equal(hit.publicationAttention, 1);
  const deferred = await run({ published: 0, reused: 0, blocked: 0, integrityBlocks: 0, failed: 0, attention: 1, deferred: 1 });
  assert.equal(deferred.ok, true);
  assert.equal(deferred.status, 'deferred-attention');
  assert.equal(deferred.publicationAttention, 1);
});

test('backlog inventory failure stays visible without discarding successful publication accounting', async t => {
  const root = await temporary(t);
  const report = await curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [] };
    if (script === 'publish-eligible.mjs') return { ok: true, data: { published: 1, reused: 0, blocked: 0, failed: 0 } };
    return { ok: false };
  } });
  assert.equal(report.published, 1);
  assert.equal(report.ok, false);
  assert.deepEqual(report.errors, ['backlog-inventory-failed']);
});

test('an already-quarantined hard publication deferral no longer fails the loop every cycle', async t => {
  const root = await temporary(t);
  const report = await curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [] };
    if (script === 'publish-eligible.mjs') return { ok: true, data: {
      published: 0, reused: 0, blocked: 0, failed: 0, integrityBlocks: 0, attention: 0,
      unresolvedFailed: 0, unresolvedFailureCategories: [], quarantined: 1,
      quarantinedCategories: ['privacy-screening-failed'], deferred: 1,
    } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake' } };
    return { ok: true, data: {} };
  } });
  assert.equal(report.ok, true);
  assert.equal(report.status, 'deferred-attention');
  assert.deepEqual(report.errors, []);
  assert.equal(report.quarantinedPublications, 1);
  assert.deepEqual(report.quarantinedCategories, ['privacy-screening-failed']);
  // A hard failure that is actually retried and fails again is still a loud error.
  const again = await curatorLoop({ root, run: async script => {
    if (script === 'review-queue.mjs') return { ok: true, data: [] };
    if (script === 'publish-eligible.mjs') return { ok: false, data: {
      published: 0, reused: 0, blocked: 0, failed: 1, integrityBlocks: 0, attention: 0,
      unresolvedFailed: 1, unresolvedFailureCategories: ['privacy-screening-failed'], quarantined: 0,
      quarantinedCategories: [], deferred: 1,
    } };
    if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake' } };
    return { ok: true, data: {} };
  } });
  assert.equal(again.ok, false);
  assert.deepEqual(again.errors, ['publication-unresolved-failed:privacy-screening-failed']);
});

test('bounded backlog catch-up evaluates pending official INESSS/OPQ proposals and records backoff on expected refusals', async t => {
  const root = await temporary(t);
  const inbox = path.join(root, 'inbox');
  const quote = 'Exact quotation from official INESSS guideline.';
  const makeOfficial = async (slug, url) => {
    const dir = path.join(inbox, slug);
    await fs.mkdir(dir, { recursive: true });
    const payload = { '@graph': [{ '@type': 'pharm:SourceDraft', reviewStatus: 'draft', needsHumanReview: true, sourceDocument: { '@id': url }, sourceQuote: quote }] };
    const sourceText = JSON.stringify(payload);
    const sourceHash = createHash('sha256').update(sourceText).digest('hex');
    const promptVersion = 'b'.repeat(64);
    const propName = `curator-${createHash('sha256').update(sourceHash + promptVersion).digest('hex')}.proposal.json`;
    await fs.writeFile(path.join(dir, `${slug}.jsonld`), sourceText);
    await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: sourceHash }));
    await fs.writeFile(path.join(dir, propName), JSON.stringify({
      status: 'review-needed', needsHumanReview: true, sourceHash, promptVersion,
      result: { candidates: [{ claim: quote, topic: 'testing', jurisdiction: 'unknown', effectiveDate: null, uncertainty: 'Unverified', evidence: [{ segment: 0, pageNumber: 1, quote }] }], warnings: [] },
    }));
  };
  await makeOfficial('official-aaa', 'https://www.inesss.qc.ca/doc1.pdf');
  await makeOfficial('official-bbb', 'https://www.opq.org/doc2.pdf');
  await makeOfficial('official-ccc', 'https://www.inesss.qc.ca/doc3.pdf');
  await makeOfficial('official-html', 'https://www.opq.org/page/');

  const reused = [];
  const report = await curatorLoop({
    root,
    reuseMax: 4,
    run: async (script, args) => {
      if (script === 'review-queue.mjs') return { ok: true, data: [{ slug: 'official-aaa', status: 'review-needed', candidates: 1, idempotent: true }] };
      if (script === 'prepare-review.mjs') return { ok: true, data: { idempotent: true } };
      if (script === 'resolve-source-reuse.mjs') {
        reused.push(args[0]);
        if (args[0] === 'official-aaa') return { ok: true, data: { status: 'resolved' } };
        if (args[0] === 'official-ccc') return { ok: true, data: { status: 'blocked', shared: false } };
        return { ok: false, data: { status: 'failed', category: 'permission-unverified' } };
      }
      if (script === 'publish-eligible.mjs') return { ok: true, data: { published: 1, reused: 0, blocked: 0, failed: 0 } };
      if (script === 'curation-backlog.mjs') return { ok: true, data: { scope: 'local-receipt-backed-intake' } };
      return { ok: true, data: {} };
    },
  });

  // HTML backlog URLs are skipped; all matching PDFs are processed.
  assert.deepEqual(reused, ['official-aaa', 'official-bbb', 'official-ccc']);
  assert.equal(report.ok, true);
  assert.equal(report.status, 'degraded');
  assert.equal(report.resolvedReuse, 1);
  assert.equal(report.reuseRefusals, 1);
  assert.deepEqual(report.reuseRefusalCategories, ['permission-unverified']);
  assert.equal(report.published, 1);
  const attemptBbb = JSON.parse(await fs.readFile(path.join(inbox, 'official-bbb', 'reuse.attempt.json'), 'utf8'));
  assert.equal(attemptBbb.category, 'permission-unverified');
  assert.equal(attemptBbb.attempts, 1);
  assert.ok(attemptBbb.nextAttemptAt > Date.now());
  const attemptCcc = JSON.parse(await fs.readFile(path.join(inbox, 'official-ccc', 'reuse.attempt.json'), 'utf8'));
  assert.equal(attemptCcc.status, 'blocked');
  assert.equal(attemptCcc.category, 'no-exact-grant');
  assert.equal(attemptCcc.attempts, 1);
  assert.ok(attemptCcc.nextAttemptAt > Date.now() + 6 * 24 * 60 * 60 * 1000);
});
