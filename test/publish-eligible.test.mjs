import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { publishEligible, publishEligibleBatch, publishedCharsForOriginal } from '../scripts/publish-eligible.mjs';
import { prepareReview } from '../scripts/prepare-review.mjs';
import { originalTextChars } from '../scripts/resolve-source-reuse.mjs';
import { acquireOwnerLock, releaseOwnerLock } from '../scripts/owner-lock.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const quote = 'Synthetic source excerpt for automated publication testing.';
const permission = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
async function fixture(t, name = 'source', existing, variant = '', graph = null) {
  const inbox = existing || await fs.mkdtemp('/tmp/opencode/publish-eligible-');
  if (!existing) t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const dir = path.join(inbox, name); await fs.mkdir(dir);
  const url = `https://www.opq.org/synthetic${variant}.pdf`;
  const pageText = `${permission}\n${quote}\n${'Synthetic context only. '.repeat(100)}${variant}`;
  const original = sourcePdf(pageText.replace(/’/g, "'"));
  await fs.writeFile(path.join(dir, 'publication-original.pdf'), original);
  const source = { '@graph': [{ '@type': 'pharm:SourceDraft', sourceDocument: { '@id': url }, sourceQuote: pageText, sourceHash: hash(original), pageNumber: 1, needsHumanReview: true, reviewStatus: 'draft' }] };
  const sourceText = JSON.stringify(source);
  await fs.writeFile(path.join(dir, `${name}.jsonld`), sourceText);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: name, payloadHash: hash(sourceText), status: 'written', layer: 'working-memory', shared: false }));
  const proposal = { sourceHash: hash(sourceText), promptVersion: hash('prompt'), status: 'review-needed', needsHumanReview: true, result: { candidates: [{ claim: 'A paraphrase that is deliberately not published.', topic: 'Synthetic', jurisdiction: 'unknown', uncertainty: 'Test only.', effectiveDate: null, evidence: [{ segment: 0, pageNumber: 1, quote }] }], warnings: ['Preserved warning.'] } };
  const proposalPath = path.join(dir, `curator-${hash(proposal.sourceHash + proposal.promptVersion)}.proposal.json`);
  await fs.writeFile(proposalPath, JSON.stringify(proposal));
  const originalChars = await originalTextChars({ dir });
  const eligibility = { version: 1, sourceHash: hash(sourceText), sourceUrls: [url], authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', policy: 'OPQ-partial-reproduction', attribution: `Ordre des pharmaciens du Québec, ${url}, page 1.`, originalChars, rightsEvidence: { url, quote: permission, locator: 'PDF page 1', pageNumber: 1, originalSha256: hash(original) } };
  await fs.writeFile(path.join(dir, 'publication-eligibility.json'), JSON.stringify(eligibility));
  await fs.writeFile(path.join(dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(sourceText), url, originalSha256: hash(original), originalChars }));
  const wm = graph?.wm ?? new Map(), swm = graph?.swm ?? new Map(), calls = [];
  let failShare = false, failAfterShare = false;
  const request = async (method, route, body) => {
    calls.push({ method, route, body }); assert.equal(body.contextGraphId, 'aipharmagent');
    if (route === '/api/query') {
      assert.ok(['shared-working-memory', 'working-memory'].includes(body.view));
      if (body.sparql.includes('publicationStatus')) {
        // Answer the whole-ledger reconciliation from actual shared state, not a subject filter.
        const shared = [...swm.values()];
        const committed = new Set(shared.filter(q => q.predicate.endsWith('publicationStatus')).map(q => q.subject));
        return { results: { bindings: shared.filter(q => committed.has(q.subject)).map(q => ({ s: q.subject, p: q.predicate, o: q.object })) } };
      }
      const selected = [...(body.view === 'shared-working-memory' ? swm : wm).values()].filter(q => body.sparql.includes(`<${q.subject}>`));
      return { results: { bindings: selected.map(q => ({ s: q.subject, p: q.predicate, o: q.object })) } };
    }
    if (route.endsWith('/wm/write')) { for (const q of body.quads) wm.set(JSON.stringify(q), q); }
    if (route.endsWith('/swm/share')) {
      assert.equal(body.skipSeal, false, 'graph-scoped assets require atomic sealed sharing');
      if (failShare) { failShare = false; throw new Error('Share transport failed'); }
      for (const [key, q] of wm) swm.set(key, q);
      if (failAfterShare) { failAfterShare = false; throw new Error('Response lost after share'); }
    }
    return {};
  };
  return { inbox, dir, source, proposal, proposalPath, eligibility, calls, wm, swm, graph: { wm, swm }, request, fail: mode => { failShare = mode === 'before'; failAfterShare = mode === 'after'; } };
}

async function fakePdfInfo(t, text, exitCode) {
  const bin = await fs.mkdtemp('/tmp/opencode/fake-pdfinfo-');
  const originalPath = process.env.PATH;
  await fs.writeFile(path.join(bin, 'pdfinfo'), `#!/bin/sh\ncat <<'PDFINFO'\n${text}PDFINFO\nexit ${exitCode}\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${originalPath}`;
  t.after(async () => { process.env.PATH = originalPath; await fs.rm(bin, { recursive: true, force: true }); });
}

test('quote-only immutable publication retains evidence/warnings/status; receipt follows exact SWM readback', async t => {
  const f = await fixture(t);
  const prepared = await prepareReview({ inbox: f.inbox, slug: 'source' });
  await fs.writeFile(prepared.payloadPath, 'editable prepared payload must not be trusted');
  const dry = await publishEligible({ ...f, slug: 'source' });
  assert.equal(dry.status, 'eligible'); assert.equal(f.calls.length, 0);
  const result = await publishEligible({ ...f, slug: 'source', dryRun: false });
  assert.equal(result.status, 'published'); assert.equal(result.shared, true);
  const payload = JSON.parse(await fs.readFile(path.join(f.dir, `${result.assetName}.jsonld`)));
  const entity = payload['@graph'][0];
  assert.equal(entity.claim, quote); assert.equal(entity.recommendation, quote);
  assert.equal(entity.reviewStatus, 'automatically-curated'); assert.equal(entity.needsHumanReview, true);
  assert.equal(entity.publicationStatus, 'automatically curated; not human verified');
  assert.equal(entity.humanVerification, 'not-human-verified');
  assert.equal(JSON.parse(entity.sourceEvidence)[0].sourceQuote, quote);
  assert.equal(entity.curatorWarnings[0], 'Preserved warning.');
  assert.equal(entity.proposalHash, hash(JSON.stringify(f.proposal)));
  assert.equal(JSON.stringify(payload).includes(f.proposal.result.candidates[0].claim), false);
  assert.ok(JSON.parse(await fs.readFile(path.join(f.dir, `${result.assetName}.receipt.json`))).sharedAt);
  const before = f.calls.length;
  const retry = await publishEligible({ ...f, slug: 'source', dryRun: false });
  assert.equal(retry.reused, true); assert.equal(f.calls.slice(before).filter(call => call.route !== '/api/query').length, 0);
});

test('no human approval needed; missing or unknown reuse policy is blocked without requests', async t => {
  const f = await fixture(t);
  await fs.unlink(path.join(f.dir, 'publication-eligibility.json'));
  assert.equal((await publishEligible({ ...f, slug: 'source' })).status, 'blocked');
  f.eligibility.policy = 'official-host';
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  assert.equal((await publishEligible({ ...f, slug: 'source' })).status, 'blocked');
  assert.equal(f.calls.length, 0);
});

test('a local rights grant cannot replace an independently verified same-hash original', async t => {
  const f = await fixture(t);
  Object.assign(f.eligibility.rightsEvidence, { originalSha256: hash('original PDF'), pageNumber: 2 });
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  await fs.writeFile(path.join(f.dir, 'publication-rights.txt'), permission);
  await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }),
    error => error.name === 'PublicationIntegrityError' && error.category === 'original-artifact-mismatch');
  assert.equal(f.calls.length, 0);
});

test('tampered receipt, invented quotation, invalid selection and symlinks fail closed', async t => {
  const f = await fixture(t);
  await assert.rejects(publishEligible({ ...f, slug: 'source', candidateIndexes: [99] }), /candidateIndexes/);
  f.proposal.result.candidates[0].evidence[0].quote = 'Invented unsupported passage';
  await fs.writeFile(f.proposalPath, JSON.stringify(f.proposal));
  await assert.rejects(publishEligible({ ...f, slug: 'source' }), /exact contiguous/);
  f.proposal.result.candidates[0].evidence[0].quote = quote;
  await fs.writeFile(f.proposalPath, JSON.stringify(f.proposal));
  const receiptPath = path.join(f.dir, 'intake.receipt.json');
  const text = await fs.readFile(receiptPath, 'utf8');
  await fs.writeFile(receiptPath, text.replace('aipharmagent', 'marketing'));
  await assert.rejects(publishEligible({ ...f, slug: 'source' }), /receipt/);
  await fs.writeFile(receiptPath, text);
  await fs.rename(receiptPath, `${receiptPath}.original`); await fs.symlink(`${receiptPath}.original`, receiptPath);
  await assert.rejects(publishEligible({ ...f, slug: 'source' }), /ELOOP/);
  assert.equal(f.calls.length, 0);
});

for (const mode of ['before', 'after']) test(`retry after ${mode}-share failure uses deterministic asset and no duplicate writes`, async t => {
  const f = await fixture(t); f.fail(mode);
  await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }), /transport|Response lost/);
  assert.equal((await fs.readdir(f.dir)).some(name => name.endsWith('.receipt.json') && name.startsWith('automated-')), false);
  const writes = f.calls.filter(call => call.route.endsWith('/wm/write')).length;
  const result = await publishEligible({ ...f, slug: 'source', dryRun: false });
  assert.equal(result.shared, true); assert.equal(result.reused, mode === 'after');
  assert.equal(f.calls.filter(call => call.route.endsWith('/wm/write')).length, writes);
  assert.equal(f.calls.filter(call => call.route === '/api/knowledge-assets').length, 1);
});

test('partial WM retry finishes deterministic set without duplicate asset', async t => {
  const f = await fixture(t);
  const original = f.request;
  let failed = false;
  const request = async (method, route, body) => {
    if (route.endsWith('/wm/write') && !failed) {
      failed = true;
      await original(method, route, { ...body, quads: body.quads.slice(0, 2) });
      throw new Error('Partial write transport failure');
    }
    return original(method, route, body);
  };
  await assert.rejects(publishEligible({ ...f, request, slug: 'source', dryRun: false }), /Partial write/);
  assert.equal((await publishEligible({ ...f, request, slug: 'source', dryRun: false })).shared, true);
});

test('rights allow whitespace-only variation, but unknown dates/jurisdiction never become automatic facts', async t => {
  const f = await fixture(t);
  const sourcePath = path.join(f.dir, 'source.jsonld');
  const source = JSON.parse(await fs.readFile(sourcePath));
  const rawPermission = permission.replace('condition d’en', 'condition\nd’en');
  source['@graph'][0].sourceQuote = source['@graph'][0].sourceQuote.replace(permission, rawPermission);
  const original = sourcePdf(source['@graph'][0].sourceQuote.replace(/’/g, "'"));
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), original);
  source['@graph'][0].sourceHash = hash(original);
  const sourceText = JSON.stringify(source); await fs.writeFile(sourcePath, sourceText);
  const receiptPath = path.join(f.dir, 'intake.receipt.json');
  const receipt = JSON.parse(await fs.readFile(receiptPath)); receipt.payloadHash = hash(sourceText); await fs.writeFile(receiptPath, JSON.stringify(receipt));
  f.eligibility.sourceHash = hash(sourceText); f.eligibility.rightsEvidence.quote = rawPermission;
  Object.assign(f.eligibility, { originalChars: await originalTextChars({ dir: f.dir }) });
  Object.assign(f.eligibility.rightsEvidence, { originalSha256: hash(original), pageNumber: 1 });
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(sourceText), url: f.eligibility.rightsEvidence.url, originalSha256: hash(original), originalChars: f.eligibility.originalChars }));
  await fs.unlink(f.proposalPath); f.proposal.sourceHash = hash(sourceText);
  Object.assign(f.proposal.result.candidates[0], { jurisdiction: 'Québec', effectiveDate: '2026-01-01', endDate: '2026-12-01' });
  await fs.writeFile(path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`), JSON.stringify(f.proposal));
  const result = await publishEligible({ ...f, slug: 'source', dryRun: false });
  const entity = JSON.parse(await fs.readFile(path.join(f.dir, `${result.assetName}.jsonld`)))['@graph'][0];
  assert.equal(entity.jurisdiction, 'unknown'); assert.equal(entity.effectiveDate, undefined); assert.equal(entity.endDate, undefined);
});

test('remote mutation or disappeared SWM never trusts receipt; concurrent lock and batch bounded', async t => {
  const f = await fixture(t);
  const lock = path.join(f.dir, '.publication.lock');
  const held = await acquireOwnerLock(lock);
  await assert.rejects(publishEligible({ ...f, slug: 'source' }), /Publication already running/);
  await releaseOwnerLock(lock, held);
  const batch = await publishEligibleBatch({ ...f, max: 1 }); assert.equal(batch.eligible, 1);
  await publishEligible({ ...f, slug: 'source', dryRun: false });
  const first = f.swm.keys().next().value; f.swm.delete(first);
  await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }), /not exact in SWM|Committed publication receipt requires exact SWM|mismatch|missing from the local ledger/);
  f.swm.clear();
  await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }), /not exact in SWM|Committed publication receipt requires exact SWM|SWM readback is missing/);
});

async function cloneSource(f, slug) {
  const dir = path.join(f.inbox, slug);
  await fs.cp(f.dir, dir, { recursive: true, filter: file => !path.basename(file).startsWith('automated-') });
  await fs.rename(path.join(dir, 'source.jsonld'), path.join(dir, `${slug}.jsonld`));
  const receiptPath = path.join(dir, 'intake.receipt.json');
  const receipt = JSON.parse(await fs.readFile(receiptPath));
  receipt.slug = slug;
  await fs.writeFile(receiptPath, JSON.stringify(receipt));
  return dir;
}

test('batch limit one rotates failures and blocked/reused sources, prioritizes fresh work and retries', async t => {
  const f = await fixture(t);
  const bad = await cloneSource(f, 'a-broken');
  const blocked = await cloneSource(f, 'b-blocked');
  await fs.writeFile(path.join(bad, 'intake.receipt.json'), 'private synthetic patient source must never appear');
  await fs.writeFile(path.join(blocked, 'publication-eligibility.json'), JSON.stringify({ ...f.eligibility, policy: 'unknown' }));
  const run = () => publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  let clock = Date.now();
  const failed = await run();
  assert.equal(failed.failed, 1); assert.equal(failed.blocked, 0);
  assert.equal(JSON.stringify(failed).includes('private synthetic patient'), false);
  assert.equal(JSON.stringify(failed).includes('a-broken'), false);
  assert.equal((await run()).blocked, 1);
  const published = await run();
  assert.equal(published.published, 1); assert.equal(published.reused, 0);
  await fixture(t, 'z-fresh', f.inbox, '-fresh', f.graph);
  const fresh = await run();
  assert.equal(fresh.published + fresh.reused, 1); assert.equal(fresh.failed, 0);
  const cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json')));
  assert.equal(cursor.attempts['z-fresh'], cursor.sequence);
  clock += 25 * 60 * 60 * 1000;
  assert.equal((await run()).failed, 1, 'failed source is retried after later sources');
  assert.equal((await run()).blocked, 1);
  assert.equal((await run()).reused, 1, 'published source is not counted as newly published');
  assert.equal((await fs.stat(path.join(f.inbox, 'publication-cursor.json'))).mode & 0o777, 0o600);
});

test('batch dry-run leaves cursor absent or byte-identical; cursor damage and symlinks fail closed', async t => {
  const f = await fixture(t);
  const cursorPath = path.join(f.inbox, 'publication-cursor.json');
  await publishEligibleBatch({ ...f, max: 1 });
  await assert.rejects(fs.stat(cursorPath), { code: 'ENOENT' });
  assert.equal(f.calls.length, 0);
  await publishEligibleBatch({ ...f, max: 1, dryRun: false });
  const before = await fs.readFile(cursorPath, 'utf8');
  await publishEligibleBatch({ ...f, max: 1 });
  assert.equal(await fs.readFile(cursorPath, 'utf8'), before);
  const batchLock = path.join(f.inbox, '.publication-batch.lock');
  const heldBatch = await acquireOwnerLock(batchLock);
  await assert.rejects(publishEligibleBatch({ ...f }), /Publication batch already running/);
  await releaseOwnerLock(batchLock, heldBatch);
  await fs.writeFile(cursorPath, JSON.stringify({ version: 1, sequence: 1, attempts: Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`source-${i}`, 1])) }));
  await assert.rejects(publishEligibleBatch({ ...f }), /Invalid publication cursor/);
  await fs.writeFile(cursorPath, '{}');
  await assert.rejects(publishEligibleBatch({ ...f }), /Invalid publication cursor/);
  await fs.rename(cursorPath, `${cursorPath}.original`);
  await fs.symlink(`${cursorPath}.original`, cursorPath);
  await assert.rejects(publishEligibleBatch({ ...f }), /ELOOP/);
});

test('an empty current proposal is blocked as no-work, not counted as a publish failure', async t => {
  const f = await fixture(t);
  await fs.unlink(f.proposalPath);
  f.proposal.result = { candidates: [], warnings: [] };
  await fs.writeFile(f.proposalPath, JSON.stringify(f.proposal));
  const single = await publishEligible({ ...f, slug: 'source' });
  assert.equal(single.status, 'blocked'); assert.equal(single.category, 'no-candidates'); assert.equal(single.integrity, false);
  const batch = await publishEligibleBatch({ ...f, max: 1, dryRun: false });
  assert.equal(batch.failed, 0); assert.equal(batch.blocked, 1); assert.equal(batch.status, 'ok');
  assert.equal(batch.results[0].category, 'no-candidates');
  assert.equal(batch.deferred, 1, 'no-work source is deferred instead of polled every cycle');
});

test('missing legacy accounting stays private, is reported as integrity attention, and backs off', async t => {
  const f = await fixture(t);
  await fs.unlink(path.join(f.dir, 'publication-accounting.json'));
  const single = await publishEligible({ ...f, slug: 'source' });
  assert.equal(single.status, 'blocked'); assert.equal(single.integrity, true);
  assert.equal(single.category, 'publication-accounting-missing');
  assert.match(single.action, /Do not reconstruct or migrate/);
  const batch = await publishEligibleBatch({ ...f, max: 1, dryRun: false });
  assert.equal(batch.failed, 0); assert.equal(batch.blocked, 1); assert.equal(batch.integrityBlocks, 1);
  assert.equal(batch.status, 'attention-required'); assert.equal(batch.attention, 1);
  assert.equal(batch.deferred, 1);
});

test('present original inspection failures are differentiated hard failures with no remote mutation', async t => {
  const cases = [
    ['copy prohibition', 'Pages: 1\nEncrypted: yes (print:yes copy:no change:none addNotes:none)\n', 0, 'original-copy-prohibited'],
    ['invalid page metadata', 'Pages: 0\nEncrypted: no\n', 0, 'original-inspection-failed'],
    ['inspection tool failure', '', 1, 'original-inspection-failed'],
  ];
  for (const [name, info, exitCode, category] of cases) {
    const f = await fixture(t);
    await fakePdfInfo(t, info, exitCode);
    await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }),
      error => error.name === 'PublicationIntegrityError' && error.category === category, name);
    assert.equal(f.calls.length, 0, `${name}: no remote mutation`);
    const batch = await publishEligibleBatch({ ...f, max: 1, dryRun: false });
    assert.equal(batch.status, 'failed', name);
    assert.deepEqual(batch.failures.map(item => item.category), [category], name);
    const cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
    assert.equal(cursor.deferrals.source.hard, true, `${name}: persisted hard deferral`);
    assert.equal(cursor.deferrals.source.category, category, name);
    assert.equal(f.calls.length, 0, `${name}: batch must not mutate remote state`);
  }
});

test('a present tampered original is a hard artifact mismatch, not a missing-artifact attention', async t => {
  const f = await fixture(t);
  await fs.appendFile(path.join(f.dir, 'publication-original.pdf'), '\n%tampered');
  await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }),
    error => error.name === 'PublicationIntegrityError' && error.category === 'original-artifact-mismatch');
  assert.equal(f.calls.length, 0);
  const batch = await publishEligibleBatch({ ...f, max: 1, dryRun: false });
  assert.equal(batch.status, 'failed');
  assert.deepEqual(batch.failures.map(item => item.category), ['original-artifact-mismatch']);
  const cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  assert.equal(cursor.deferrals.source.hard, true);
  assert.equal(f.calls.length, 0);
});

test('deterministic integrity blocks do not monopolize the next batch', async t => {
  const f = await fixture(t);
  const bad = await fixture(t, 'a-bad', f.inbox, '-bad', f.graph);
  bad.eligibility.policy = 'INESSS-attribution';
  await fs.writeFile(path.join(bad.dir, 'publication-eligibility.json'), JSON.stringify(bad.eligibility));
  let clock = Date.now();
  const run = () => publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  const first = await run();
  assert.equal(first.integrityBlocks, 1);
  assert.equal(first.deferred, 1);
  const second = await run();
  assert.equal(second.results[0].status, 'published', 'the due source is processed while the integrity block backs off');
  assert.equal(second.deferred, 1);
  clock += 25 * 60 * 60 * 1000;
  assert.equal((await run()).integrityBlocks, 1, 'the blocked source is retried only after its backoff');
});

test('deferral counters saturate and both expected and integrity delays reach the documented cap', async t => {
  const cap = 7 * 24 * 60 * 60 * 1000;
  const nowMs = Date.now();
  const integrity = await fixture(t);
  const integrityCursor = path.join(integrity.inbox, 'publication-cursor.json');
  const accounting = await fs.readFile(path.join(integrity.dir, 'publication-accounting.json'));
  await fs.unlink(path.join(integrity.dir, 'publication-accounting.json'));
  await fs.writeFile(integrityCursor, JSON.stringify({ version: 1, sequence: 1, attempts: { source: 1 },
    deferrals: { source: { count: 100, until: nowMs - 1, category: 'publication-accounting-missing' } } }));
  const failed = await publishEligibleBatch({ ...integrity, max: 1, dryRun: false, now: () => nowMs });
  assert.equal(failed.integrityBlocks, 1);
  let cursor = JSON.parse(await fs.readFile(integrityCursor, 'utf8'));
  assert.equal(cursor.deferrals.source.count, 100);
  assert.ok(cursor.deferrals.source.until - nowMs >= cap - 5000);
  assert.ok(cursor.deferrals.source.until - nowMs <= cap + 5000);
  cursor.deferrals.source.until = nowMs - 1;
  await fs.writeFile(integrityCursor, JSON.stringify(cursor));
  assert.equal((await publishEligibleBatch({ ...integrity, max: 1, dryRun: false, now: () => nowMs })).integrityBlocks, 1);
  assert.equal(JSON.parse(await fs.readFile(integrityCursor, 'utf8')).deferrals.source.count, 100);
  await fs.writeFile(path.join(integrity.dir, 'publication-accounting.json'), accounting);
  cursor = JSON.parse(await fs.readFile(integrityCursor, 'utf8'));
  cursor.deferrals.source.until = nowMs - 1;
  await fs.writeFile(integrityCursor, JSON.stringify(cursor));
  assert.equal((await publishEligibleBatch({ ...integrity, max: 1, dryRun: false, now: () => nowMs })).published, 1);
  assert.equal(JSON.parse(await fs.readFile(integrityCursor, 'utf8')).deferrals.source, undefined, 'verified recovery clears the deferral');

  const expected = await fixture(t);
  const expectedCursor = path.join(expected.inbox, 'publication-cursor.json');
  await fs.unlink(expected.proposalPath);
  expected.proposal.result = { candidates: [], warnings: [] };
  await fs.writeFile(expected.proposalPath, JSON.stringify(expected.proposal));
  await fs.writeFile(expectedCursor, JSON.stringify({ version: 1, sequence: 1, attempts: { source: 1 },
    deferrals: { source: { count: 100, until: nowMs - 1, category: 'no-candidates' } } }));
  const blocked = await publishEligibleBatch({ ...expected, max: 1, dryRun: false, now: () => nowMs });
  assert.equal(blocked.blocked, 1);
  cursor = JSON.parse(await fs.readFile(expectedCursor, 'utf8'));
  assert.equal(cursor.deferrals.source.count, 100);
  assert.ok(cursor.deferrals.source.until - nowMs >= cap - 5000);
  assert.ok(cursor.deferrals.source.until - nowMs <= cap + 5000);
});

test('a new hard failure fails, and the carried hard deferral then stays visible without failing every cycle', async t => {
  const f = await fixture(t);
  const receiptPath = path.join(f.dir, 'intake.receipt.json');
  const receipt = await fs.readFile(receiptPath, 'utf8');
  await fs.writeFile(receiptPath, 'private synthetic marker');
  let clock = Date.now();
  const run = () => publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  const first = await run();
  assert.equal(first.failed, 1); assert.equal(first.unresolvedFailed, 1); assert.equal(first.status, 'failed');
  const deferred = await run();
  assert.equal(deferred.failed, 0); assert.equal(deferred.unresolvedFailed, 0); assert.equal(deferred.attention, 0);
  assert.equal(deferred.quarantined, 1); assert.deepEqual(deferred.quarantinedCategories, ['unexpected-publication-error']);
  assert.equal(deferred.status, 'attention-required', 'a carried hard failure is never reported healthy');
  const cli = spawnSync(process.execPath, ['scripts/publish-eligible.mjs', '--batch', '--dry-run'], {
    cwd: path.resolve('.'), env: { ...process.env, AIPHARM_INBOX: f.inbox }, encoding: 'utf8',
  });
  assert.equal(cli.status, 0); assert.equal(JSON.parse(cli.stdout).quarantined, 1);
  await fs.writeFile(receiptPath, receipt);
  const accountingPath = path.join(f.dir, 'publication-accounting.json');
  const accounting = await fs.readFile(accountingPath);
  await fs.unlink(accountingPath);
  let cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  cursor.deferrals.source.until = clock - 1;
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify(cursor));
  const softAfterHard = await run();
  assert.equal(softAfterHard.status, 'attention-required', 'a soft block cannot downgrade a known hard failure');
  assert.equal(softAfterHard.unresolvedFailed, 0); assert.equal(softAfterHard.quarantined, 1);
  cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  assert.equal(cursor.deferrals.source.hard, true);
  assert.equal(cursor.deferrals.source.category, 'unexpected-publication-error');
  await fs.writeFile(accountingPath, accounting);
  cursor.deferrals.source.until = clock - 1;
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify(cursor));
  const recovered = await run();
  assert.equal(recovered.published, 1);
  assert.equal(recovered.unresolvedFailed, 0);
  assert.equal(JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8')).deferrals.source, undefined);
});

test('older deferrals without severity are classified conservatively', async t => {
  const clock = Date.now();
  const soft = await fixture(t);
  await fs.unlink(path.join(soft.dir, 'publication-accounting.json'));
  await fs.writeFile(path.join(soft.inbox, 'publication-cursor.json'), JSON.stringify({ version: 1, sequence: 1, attempts: { source: 1 },
    deferrals: { source: { count: 1, until: clock + 60_000, category: 'publication-accounting-missing' } } }));
  const block = await publishEligibleBatch({ ...soft, max: 1, dryRun: false, now: () => clock });
  assert.equal(block.unresolvedFailed, 0); assert.equal(block.attention, 1); assert.equal(block.status, 'attention-required');
  assert.equal(JSON.parse(await fs.readFile(path.join(soft.inbox, 'publication-cursor.json'), 'utf8')).deferrals.source.hard, false);
  const softCli = spawnSync(process.execPath, ['scripts/publish-eligible.mjs', '--batch', '--dry-run'], {
    cwd: path.resolve('.'), env: { ...process.env, AIPHARM_INBOX: soft.inbox }, encoding: 'utf8',
  });
  assert.equal(softCli.status, 0);
  assert.equal(JSON.parse(softCli.stdout).unresolvedFailed, 0);
  assert.equal(JSON.parse(softCli.stdout).attention, 1);
  const hard = await fixture(t);
  await fs.writeFile(path.join(hard.inbox, 'publication-cursor.json'), JSON.stringify({ version: 1, sequence: 1, attempts: { source: 1 },
    deferrals: { source: { count: 1, until: clock + 60_000, category: 'unexpected-publication-error' } } }));
  // Never retried while its deferral is still in force, so it is quarantined attention, not a failure.
  const failed = await publishEligibleBatch({ ...hard, max: 1, dryRun: false, now: () => clock });
  assert.equal(failed.unresolvedFailed, 0); assert.equal(failed.quarantined, 1); assert.equal(failed.status, 'attention-required');
  assert.equal(JSON.parse(await fs.readFile(path.join(hard.inbox, 'publication-cursor.json'), 'utf8')).deferrals.source.hard, true);
});

test('batch CLI blocked is success, integrity failure exits one with sanitized output', async t => {
  const f = await fixture(t);
  const cli = () => spawnSync(process.execPath, ['scripts/publish-eligible.mjs', '--batch', '--max=4', '--dry-run'], {
    cwd: path.resolve('.'), env: { ...process.env, AIPHARM_INBOX: f.inbox }, encoding: 'utf8',
  });
  f.eligibility.policy = 'unknown';
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  let result = cli();
  assert.equal(result.status, 0); assert.equal(JSON.parse(result.stdout).blocked, 1);
  await fs.writeFile(path.join(f.dir, 'intake.receipt.json'), 'private synthetic patient source marker');
  result = cli();
  assert.equal(result.status, 1); assert.equal(JSON.parse(result.stdout).failed, 1);
  assert.equal((result.stdout + result.stderr).includes('private synthetic patient source marker'), false);
  assert.equal((result.stdout + result.stderr).includes(f.inbox), false);
});

test('single-source integrity block emits one sanitized category', async t => {
  const f = await fixture(t);
  await fs.unlink(path.join(f.dir, 'publication-accounting.json'));
  const result = spawnSync(process.execPath, ['scripts/publish-eligible.mjs', '--slug', 'source'], {
    cwd: path.resolve('.'), env: { ...process.env, AIPHARM_INBOX: f.inbox }, encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.status, 'blocked');
  assert.equal(payload.integrity, true);
  assert.equal(payload.category, 'publication-accounting-missing');
  assert.match(payload.action, /Do not reconstruct or migrate/);
  assert.equal((result.stdout + result.stderr).includes(f.inbox), false);
  assert.equal((result.stdout + result.stderr).includes('publication-original.pdf'), false);
});

test('INESSS noncommercial publication retains attribution and downstream restriction; wrong-host grant blocks', async t => {
  const f = await fixture(t);
  const url = 'https://www.inesss.qc.ca/synthetic.pdf';
  const notice = 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.';
  const sourceFile = path.join(f.dir, 'source.jsonld');
  const source = JSON.parse(await fs.readFile(sourceFile));
  source['@graph'][0].sourceDocument['@id'] = url;
  source['@graph'][0].sourceQuote = source['@graph'][0].sourceQuote.replace(permission, notice);
  const original = sourcePdf(source['@graph'][0].sourceQuote.replace(/’/g, "'"));
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), original);
  source['@graph'][0].sourceHash = hash(original);
  const raw = JSON.stringify(source);
  await fs.writeFile(sourceFile, raw);
  const receiptFile = path.join(f.dir, 'intake.receipt.json');
  const receipt = JSON.parse(await fs.readFile(receiptFile)); receipt.payloadHash = hash(raw);
  await fs.writeFile(receiptFile, JSON.stringify(receipt));
  f.proposal.sourceHash = hash(raw);
  await fs.unlink(f.proposalPath);
  await fs.writeFile(path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`), JSON.stringify(f.proposal));
  Object.assign(f.eligibility, { sourceHash: hash(raw), sourceUrls: [url], policy: 'INESSS-noncommercial-attribution', attribution: `INESSS. ${url}`, originalChars: await originalTextChars({ dir: f.dir }) });
  Object.assign(f.eligibility.rightsEvidence, { url, quote: notice, originalSha256: hash(original), pageNumber: 1 });
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), url, originalSha256: hash(original), originalChars: f.eligibility.originalChars }));
  const result = await publishEligible({ ...f, slug: 'source', dryRun: false });
  assert.equal(result.status, 'published');
  const entity = JSON.parse(await fs.readFile(path.join(f.dir, `${result.assetName}.jsonld`)))['@graph'][0];
  assert.equal(entity.reusePolicy, 'INESSS-noncommercial-attribution');
  assert.equal(entity.reuseAttribution, `INESSS. ${url}`);
  assert.ok(entity.curatorWarnings.some(w => w.includes('does not relicense')));
  f.eligibility.policy = 'OPQ-partial-reproduction';
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  assert.equal((await publishEligible({ ...f, slug: 'source' })).status, 'blocked');
});

function sourcePdf(text) {
  const stream = `BT /F1 10 Tf 20 700 Td ${text.split('\n').map((line, index) => `${index ? '0 -14 Td ' : ''}(${line}) Tj`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`];
  let value = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(value, 'latin1')); value += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const start = Buffer.byteLength(value, 'latin1');
  value += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const bytes = Buffer.from(value, 'latin1');
  const at = bytes.indexOf(Buffer.from("d'en"));
  if (at >= 0) bytes[at + 1] = 0x92;
  return bytes;
}

test('the current source directory counts its other committed payloads except exact replay', async t => {
  const f = await fixture(t);
  const second = 'Second synthetic source excerpt for the same original budget.';
  f.source['@graph'][0].sourceQuote = `${permission}\n${quote}\n${second}\n${'Synthetic filler for original length. '.repeat(2)}`;
  const original = sourcePdf(f.source['@graph'][0].sourceQuote.replace(/’/g, "'"));
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), original);
  f.source['@graph'][0].sourceHash = hash(original);
  const raw = JSON.stringify(f.source);
  await fs.writeFile(path.join(f.dir, 'source.jsonld'), raw);
  await fs.writeFile(path.join(f.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
  f.proposal.sourceHash = hash(raw);
  f.proposal.result.candidates.push({ ...f.proposal.result.candidates[0], evidence: [{ segment: 0, pageNumber: 1, quote: second }] });
  await fs.unlink(f.proposalPath);
  const proposalPath = path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`);
  await fs.writeFile(proposalPath, JSON.stringify(f.proposal));
  f.eligibility.sourceHash = hash(raw);
  Object.assign(f.eligibility, { originalChars: await originalTextChars({ dir: f.dir }) });
  Object.assign(f.eligibility.rightsEvidence, { originalSha256: hash(original), pageNumber: 1 });
  delete f.eligibility.rightsEvidence.segment;
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), url: 'https://www.opq.org/synthetic.pdf', originalSha256: hash(original), originalChars: f.eligibility.originalChars }));
  await prepareReview({ inbox: f.inbox, slug: 'source' });
  assert.equal((await publishEligible({ ...f, slug: 'source', dryRun: false })).status, 'published');
  const eligibilityPath = path.join(f.dir, 'publication-eligibility.json');
  const eligibilityText = await fs.readFile(eligibilityPath, 'utf8');
  delete f.eligibility.originalChars;
  await fs.writeFile(eligibilityPath, JSON.stringify(f.eligibility));
  assert.equal((await publishEligible({ ...f, slug: 'source', dryRun: false, candidateIndexes: [1] })).status, 'blocked');
  await fs.writeFile(eligibilityPath, eligibilityText);
  assert.equal((await publishEligible({ ...f, slug: 'source', dryRun: false })).status, 'reused');
});

test('a legacy grant cannot bypass binding when the source embeds an original hash', async t => {
  const f = await fixture(t);
  const original = sourcePdf(`${permission.replace('’', "'")}\n${quote}\n${'Synthetic filler for original length. '.repeat(7)}`);
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), original);
  const rewrite = async (candidateQuote) => {
    f.source['@graph'][0].sourceQuote = `${permission}\n${candidateQuote}\n\nOriginal PDF SHA256: ${hash(original)}`;
    f.source['@graph'][0].sourceHash = hash(original);
    f.source['@graph'][0].pageNumber = 1;
    const raw = JSON.stringify(f.source);
    await fs.writeFile(path.join(f.dir, 'source.jsonld'), raw);
    await fs.writeFile(path.join(f.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
    f.proposal.sourceHash = hash(raw);
    f.proposal.result.candidates[0].evidence[0] = { segment: 0, pageNumber: 1, quote: candidateQuote };
    await fs.unlink(f.proposalPath).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    f.proposalPath = path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`);
    await fs.writeFile(f.proposalPath, JSON.stringify(f.proposal));
    Object.assign(f.eligibility, { sourceHash: hash(raw) });
    delete f.eligibility.originalChars;
    delete f.eligibility.rightsEvidence.originalSha256;
    f.eligibility.rightsEvidence.pageNumber = 1;
    f.eligibility.originalChars = await originalTextChars({ dir: f.dir });
    await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
    await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), url: f.eligibility.rightsEvidence.url, originalSha256: hash(original), originalChars: f.eligibility.originalChars }));
    await prepareReview({ inbox: f.inbox, slug: 'source' });
  };
  await rewrite(quote);
  assert.equal((await publishEligible({ ...f, slug: 'source' })).status, 'eligible');
  await rewrite('Wrapper-only fabricated sentence not present in the original PDF.');
  await assert.rejects(publishEligible({ ...f, slug: 'source' }), /not supported by the independently extracted original page/);
});

test('segment-only legacy rights carry the normalized verified page through retry', async t => {
  const f = await fixture(t);
  delete f.eligibility.rightsEvidence.originalSha256;
  delete f.eligibility.rightsEvidence.pageNumber;
  f.eligibility.rightsEvidence.segment = 0;
  f.eligibility.originalChars = await originalTextChars({ dir: f.dir });
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: f.eligibility.sourceHash, url: f.eligibility.rightsEvidence.url, originalSha256: f.source['@graph'][0].sourceHash, originalChars: f.eligibility.originalChars }));
  assert.equal((await publishEligible({ ...f, slug: 'source', dryRun: false })).status, 'published');
  assert.equal((await publishEligible({ ...f, slug: 'source', dryRun: false })).status, 'reused');
});

test('legacy grants without a matching original artifact or page stay private', async t => {
  const missing = await fixture(t);
  await fs.unlink(path.join(missing.dir, 'publication-original.pdf'));
  delete missing.eligibility.rightsEvidence.originalSha256;
  delete missing.eligibility.originalChars;
  await fs.writeFile(path.join(missing.dir, 'publication-eligibility.json'), JSON.stringify(missing.eligibility));
  const missingSingle = await publishEligible({ ...missing, slug: 'source' });
  assert.equal(missingSingle.status, 'blocked');
  assert.equal(missingSingle.integrity, true);
  assert.equal(missingSingle.category, 'original-artifact-missing');
  const missingBatch = await publishEligibleBatch({ ...missing, max: 1, dryRun: false });
  assert.equal(missingBatch.status, 'attention-required');
  assert.equal(missingBatch.attention, 1);
  const missingCursor = JSON.parse(await fs.readFile(path.join(missing.inbox, 'publication-cursor.json'), 'utf8'));
  assert.equal(missingCursor.deferrals.source.hard, false, 'a genuinely missing legacy artifact keeps the prescribed soft attention');
  assert.equal(missingCursor.deferrals.source.category, 'original-artifact-missing');

  const wrongPage = await fixture(t);
  delete wrongPage.eligibility.rightsEvidence.originalSha256;
  delete wrongPage.eligibility.originalChars;
  wrongPage.source['@graph'][0].pageNumber = 999;
  wrongPage.proposal.result.candidates[0].evidence[0].pageNumber = 999;
  wrongPage.eligibility.rightsEvidence.pageNumber = 999;
  const raw = JSON.stringify(wrongPage.source);
  await fs.writeFile(path.join(wrongPage.dir, 'source.jsonld'), raw);
  await fs.writeFile(path.join(wrongPage.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
  wrongPage.proposal.sourceHash = hash(raw);
  await fs.unlink(wrongPage.proposalPath);
  await fs.writeFile(path.join(wrongPage.dir, `curator-${hash(wrongPage.proposal.sourceHash + wrongPage.proposal.promptVersion)}.proposal.json`), JSON.stringify(wrongPage.proposal));
  wrongPage.eligibility.sourceHash = hash(raw);
  await fs.writeFile(path.join(wrongPage.dir, 'publication-eligibility.json'), JSON.stringify(wrongPage.eligibility));
  await prepareReview({ inbox: wrongPage.inbox, slug: 'source' });
  await assert.rejects(publishEligible({ ...wrongPage, slug: 'source' }),
    error => error.name === 'PublicationIntegrityError' && error.category === 'original-artifact-mismatch');
});

test('original-backed publication binds every quote/page to independently extracted text', async t => {
  const f = await fixture(t);
  const original = sourcePdf(`${permission.replace('’', "'")}\n${quote}\n${'Synthetic filler for original length. '.repeat(7)}`);
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), original);
  const originalChars = await originalTextChars({ dir: f.dir });
  const rewrite = async (candidateQuote, extra = '') => {
    f.source['@graph'][0].sourceQuote = `${permission}\n${candidateQuote}\n${extra}\nOriginal PDF SHA256: ${hash(original)}`;
    f.source['@graph'][0].pageNumber = 1;
    const raw = JSON.stringify(f.source);
    await fs.writeFile(path.join(f.dir, 'source.jsonld'), raw);
    await fs.writeFile(path.join(f.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
    f.proposal.sourceHash = hash(raw);
    f.proposal.result.candidates[0].evidence[0] = { segment: 0, pageNumber: 1, quote: candidateQuote };
    await fs.unlink(f.proposalPath).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    f.proposalPath = path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`);
    await fs.writeFile(f.proposalPath, JSON.stringify(f.proposal));
    Object.assign(f.eligibility, { sourceHash: hash(raw), originalChars });
    Object.assign(f.eligibility.rightsEvidence, { originalSha256: hash(original), pageNumber: 1, locator: 'Original PDF page 1; reproduction notice' });
    delete f.eligibility.rightsEvidence.segment;
    await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
    await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), url: f.eligibility.rightsEvidence.url, originalSha256: hash(original), originalChars }));
    await prepareReview({ inbox: f.inbox, slug: 'source' });
  };
  await rewrite(quote);
  assert.equal((await publishEligible({ ...f, slug: 'source' })).status, 'eligible');
  const fabricated = 'Wrapper-only fabricated sentence not present in the original PDF.';
  await rewrite(fabricated, `${'Synthetic filler for original length. '.repeat(7)}`);
  await assert.rejects(publishEligible({ ...f, slug: 'source' }), /not supported by the independently extracted original page/);
});

async function sameUrlBudgetFixtures(t) {
  const f = await fixture(t, 'one');
  const g = await fixture(t, 'two', f.inbox, '', f.graph);
  const setup = async (item, variant, pad = 7) => {
    const original = sourcePdf(`${permission.replace('’', "'")}\n${quote}\n${'Synthetic filler for original length. '.repeat(pad)}${variant}`);
      await fs.writeFile(path.join(item.dir, 'publication-original.pdf'), original);
    item.source['@graph'][0].pageNumber = 1;
    item.proposal.result.candidates[0].evidence[0].pageNumber = 1;
    item.source['@graph'][0].sourceQuote = `${permission}\n${quote}\n${'Synthetic filler for original length. '.repeat(pad)}${variant}\nOriginal PDF SHA256: ${hash(original)}`;
    const raw = JSON.stringify(item.source);
    await fs.writeFile(path.join(item.dir, `${path.basename(item.dir)}.jsonld`), raw);
    await fs.writeFile(path.join(item.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: path.basename(item.dir), payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
    item.proposal.sourceHash = hash(raw);
    await fs.unlink(item.proposalPath);
    await fs.writeFile(path.join(item.dir, `curator-${hash(item.proposal.sourceHash + item.proposal.promptVersion)}.proposal.json`), JSON.stringify(item.proposal));
    const originalChars = await originalTextChars({ dir: item.dir });
    Object.assign(item.eligibility, { sourceHash: hash(raw), originalChars });
    Object.assign(item.eligibility.rightsEvidence, { originalSha256: hash(original), pageNumber: 1, locator: 'Original PDF page 1; reproduction notice' });
    delete item.eligibility.rightsEvidence.segment;
    await fs.writeFile(path.join(item.dir, 'publication-eligibility.json'), JSON.stringify(item.eligibility));
    await fs.writeFile(path.join(item.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), url: item.eligibility.rightsEvidence.url, originalSha256: hash(original), originalChars }));
    await prepareReview({ inbox: f.inbox, slug: path.basename(item.dir) });
  };
  await setup(f, '', 3);
  await setup(g, 'Variant bytes for a second original hash.', 20);
  return { f, g };
}

async function transitiveBudgetFixtures(t) {
  const a = await fixture(t, 'one');
  const bridge = await fixture(t, 'two', a.inbox, '', a.graph);
  const c = await fixture(t, 'three', a.inbox, '', a.graph);
  const q1 = 'First endpoint excerpt for the transitive alias budget.';
  const q2 = 'Second endpoint excerpt for the transitive alias budget.';
  const configure = async (item, url, quoteText, originalText) => {
    const original = sourcePdf(originalText.replace(/’/g, "'"));
    await fs.writeFile(path.join(item.dir, 'publication-original.pdf'), original);
    item.source['@graph'][0].sourceDocument['@id'] = url;
    item.source['@graph'][0].sourceQuote = `${originalText}\nOriginal PDF SHA256: ${hash(original)}`;
    item.source['@graph'][0].sourceHash = hash(original);
    item.source['@graph'][0].pageNumber = 1;
    item.proposal.result.candidates[0].evidence[0] = { segment: 0, pageNumber: 1, quote: quoteText };
    const raw = JSON.stringify(item.source);
    await fs.writeFile(path.join(item.dir, `${path.basename(item.dir)}.jsonld`), raw);
    await fs.writeFile(path.join(item.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: path.basename(item.dir), payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
    item.proposal.sourceHash = hash(raw);
    await fs.unlink(item.proposalPath);
    await fs.writeFile(path.join(item.dir, `curator-${hash(item.proposal.sourceHash + item.proposal.promptVersion)}.proposal.json`), JSON.stringify(item.proposal));
    const originalChars = await originalTextChars({ dir: item.dir });
    Object.assign(item.eligibility, { sourceHash: hash(raw), sourceUrls: [url], originalChars, attribution: `Ordre des pharmaciens du Québec, ${url}` });
    Object.assign(item.eligibility.rightsEvidence, { url, quote: permission, originalSha256: hash(original), pageNumber: 1, locator: 'Original PDF page 1; reproduction notice' });
    delete item.eligibility.rightsEvidence.segment;
    await fs.writeFile(path.join(item.dir, 'publication-eligibility.json'), JSON.stringify(item.eligibility));
    await fs.writeFile(path.join(item.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), url, originalSha256: hash(original), originalChars }));
    await prepareReview({ inbox: a.inbox, slug: path.basename(item.dir) });
  };
  const u1 = 'https://www.opq.org/endpoint-one.pdf';
  const u2 = 'https://www.opq.org/endpoint-two.pdf';
  const p1 = `${permission}\n${q1}\n${'Synthetic filler for original length. '.repeat(4)}`;
  const p2 = `${permission}\n${q2}\n${'Synthetic filler for original length. '.repeat(4)}`;
  await configure(a, u1, q1, p1);
  await configure(bridge, u2, q1, p1);
  await configure(c, u2, q2, p2);
  return { a, bridge, c };
}

test('transitive hash/URL aliases share one bounded budget component sequentially', async t => {
  const { a, bridge, c } = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...a, slug: 'one', dryRun: false })).status, 'published');
  assert.equal((await publishEligible({ ...a, slug: 'one', dryRun: false })).status, 'reused');
  const altered = { ...a.eligibility, sourceHash: '0'.repeat(64), sourceUrls: ['https://www.opq.org/erased.pdf'] };
  altered.rightsEvidence = { ...a.eligibility.rightsEvidence, url: 'https://www.opq.org/erased.pdf' };
  await fs.writeFile(path.join(a.dir, 'publication-eligibility.json'), JSON.stringify(altered));
  await fs.unlink(path.join(bridge.dir, 'publication-eligibility.json'));
  assert.equal((await publishEligible({ ...c, slug: 'three', dryRun: false })).status, 'blocked');
});

test('historical accounting rejects tampered assets and missing immutable records', async t => {
  const damaged = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...damaged.a, slug: 'one', dryRun: false })).status, 'published');
  const assetName = (await fs.readdir(damaged.a.dir)).find((name) => /^automated-.*\.jsonld$/.test(name));
  const asset = JSON.parse(await fs.readFile(path.join(damaged.a.dir, assetName)));
  asset['@graph'][0].reuseOriginalChars += 1;
  await fs.writeFile(path.join(damaged.a.dir, assetName), JSON.stringify(asset));
  await assert.rejects(publishEligible({ ...damaged.c, slug: 'three', dryRun: false }), /Committed publication receipt does not match its payload|Historical publication (payload hash|accounting binding) mismatch/);

  const missing = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...missing.a, slug: 'one', dryRun: false })).status, 'published');
  await fs.unlink(path.join(missing.a.dir, 'publication-accounting.json'));
  const before = missing.c.calls.length;
  const blocked = await publishEligible({ ...missing.c, slug: 'three', dryRun: false });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.integrity, true);
  assert.equal(blocked.category, 'publication-accounting-missing');
  assert.equal(missing.c.calls.slice(before).filter(({ route }) => route !== '/api/query').length, 0, 'no remote mutation');
});

test('transitive hash/URL aliases share one bounded budget component in parallel', async t => {
  const { a, c } = await transitiveBudgetFixtures(t);
  const outcomes = await Promise.allSettled([
    publishEligible({ ...a, slug: 'one', dryRun: false }),
    publishEligible({ ...c, slug: 'three', dryRun: false }),
  ]);
  const statuses = outcomes.map((outcome) => outcome.status === 'fulfilled' ? outcome.value.status : 'rejected');
  assert.equal(statuses.filter((status) => status === 'published').length, 1);
  assert.equal(statuses.filter((status) => status === 'blocked').length, 1);
});

test('same URL with different original hashes serializes the shared URL budget', async t => {
  const { f, g } = await sameUrlBudgetFixtures(t);
  for (const item of [f, g]) {
    delete item.eligibility.originalChars;
    await fs.writeFile(path.join(item.dir, 'publication-eligibility.json'), JSON.stringify(item.eligibility));
  }
  const outcomes = await Promise.allSettled([
    publishEligible({ ...f, slug: 'one', dryRun: false }),
    publishEligible({ ...g, slug: 'two', dryRun: false }),
  ]);
  const statuses = outcomes.map((outcome) => outcome.status === 'fulfilled' ? outcome.value.status : 'rejected');
  assert.equal(statuses.filter((status) => status === 'published').length, 1);
  assert.equal(statuses.filter((status) => status === 'blocked').length, 1);
  const published = outcomes.find((outcome) => outcome.status === 'fulfilled' && outcome.value.status === 'published').value;
  const tiny = path.join(f.inbox, 'tiny-alias');
  await fs.mkdir(tiny);
  const tinyOriginal = sourcePdf('Synthetic tiny alias original.');
  await fs.writeFile(path.join(tiny, 'publication-original.pdf'), tinyOriginal);
  const tinySource = JSON.stringify({ '@graph': [{ sourceDocument: { '@id': 'https://www.opq.org/synthetic.pdf' }, sourceHash: hash(tinyOriginal) }] });
  await fs.writeFile(path.join(tiny, 'tiny-alias.jsonld'), tinySource);
  await fs.writeFile(path.join(tiny, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(tinySource), url: 'https://www.opq.org/synthetic.pdf', originalSha256: hash(tinyOriginal), originalChars: await originalTextChars({ dir: tiny }) }));
  assert.equal((await publishEligible({ ...(published.sourceSlug === 'one' ? f : g), slug: published.sourceSlug, dryRun: false })).status, 'reused');
});

test('a prospective filename alone cannot authorize replay or budget exemption', async t => {
  const { f } = await sameUrlBudgetFixtures(t);
  const first = await publishEligible({ ...f, slug: 'one', dryRun: false });
  assert.equal(first.status, 'published');
  const poison = path.join(f.inbox, 'poison-alias');
  await fs.mkdir(poison);
  const original = sourcePdf('Poison alias original.');
  await fs.writeFile(path.join(poison, 'publication-original.pdf'), original);
  const source = JSON.stringify({ '@graph': [{ sourceDocument: { '@id': 'https://www.opq.org/synthetic.pdf' }, sourceHash: hash(original) }] });
  await fs.writeFile(path.join(poison, 'poison-alias.jsonld'), source);
  await fs.writeFile(path.join(poison, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(source), url: 'https://www.opq.org/synthetic.pdf', originalSha256: hash(original), originalChars: await originalTextChars({ dir: poison }) }));
  await fs.writeFile(path.join(poison, `${first.assetName}.jsonld`), '{}');
  await assert.rejects(publishEligible({ ...f, slug: 'one', dryRun: false }), /Historical publication payload (hash|is empty)/);
});

test('deleting accounting plus eligibility cannot erase a published or unpublished component budget', async t => {
  const published = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...published.a, slug: 'one', dryRun: false })).status, 'published');
  for (const name of ['publication-accounting.json', 'publication-eligibility.json']) await fs.unlink(path.join(published.a.dir, name));
  const blockedPublished = await publishEligible({ ...published.c, slug: 'three', dryRun: false });
  assert.equal(blockedPublished.status, 'blocked');
  assert.equal(blockedPublished.integrity, true);
  assert.equal(blockedPublished.category, 'publication-accounting-missing');

  const unpublished = await transitiveBudgetFixtures(t);
  for (const name of ['publication-accounting.json', 'publication-eligibility.json']) await fs.unlink(path.join(unpublished.bridge.dir, name));
  const blockedUnpublished = await publishEligible({ ...unpublished.c, slug: 'three', dryRun: false });
  assert.equal(blockedUnpublished.status, 'blocked');
  assert.equal(blockedUnpublished.integrity, true);
  assert.equal(blockedUnpublished.category, 'publication-accounting-missing');
});

test('a historical stored size that is an upper bound still binds new payloads and never raises the cap', async t => {
  const { c } = await transitiveBudgetFixtures(t);
  const accountingPath = path.join(c.dir, 'publication-accounting.json');
  const eligibilityPath = path.join(c.dir, 'publication-eligibility.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath));
  const eligibility = JSON.parse(await fs.readFile(eligibilityPath));
  accounting.originalChars += 2;
  eligibility.originalChars += 2;
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  await fs.writeFile(eligibilityPath, JSON.stringify(eligibility));
  const published = await publishEligible({ ...c, slug: 'three', dryRun: false });
  assert.equal(published.status, 'published');
  const asset = JSON.parse(await fs.readFile(path.join(c.dir, `${published.assetName}.jsonld`)));
  assert.equal(asset['@graph'][0].reuseOriginalChars, accounting.originalChars, 'payload binds the immutable accounting value');
  assert.equal((await publishEligible({ ...c, slug: 'three', dryRun: false })).status, 'reused');
});

test('present accounting identity, size or schema mismatch is hard while a genuine missing sidecar is attention', async t => {
  const run = (inbox, args) => spawnSync(process.execPath, ['scripts/publish-eligible.mjs', ...args], {
    cwd: path.resolve('.'), env: { ...process.env, AIPHARM_INBOX: inbox }, encoding: 'utf8',
  });
  for (const [name, mutate] of [
    ['sourceHash', (accounting) => { accounting.sourceHash = '0'.repeat(64); }],
    ['size', (accounting) => { accounting.originalChars -= 1; }],
    ['schema', (accounting) => { delete accounting.url; }],
  ]) {
    const f = await fixture(t);
    const accountingPath = path.join(f.dir, 'publication-accounting.json');
    const accounting = JSON.parse(await fs.readFile(accountingPath));
    mutate(accounting);
    await fs.writeFile(accountingPath, JSON.stringify(accounting));
    const single = run(f.inbox, ['--slug', 'source']);
    assert.equal(single.status, 1, name);
    const payload = JSON.parse(single.stdout);
    assert.equal(payload.status, 'failed', name);
    assert.equal(payload.category, 'publication-accounting-mismatch', name);
    const batch = run(f.inbox, ['--batch', '--max=1']);
    assert.equal(batch.status, 1, name);
    const cursorPath = path.join(f.inbox, 'publication-cursor.json');
    let cursor = JSON.parse(await fs.readFile(cursorPath));
    assert.equal(cursor.deferrals.source.hard, true, name);
    assert.equal(cursor.deferrals.source.category, 'publication-accounting-mismatch', name);
    // A later genuine-missing soft block cannot downgrade the persisted hard deferral.
    await fs.unlink(accountingPath);
    cursor.deferrals.source.until = Date.now() - 1;
    await fs.writeFile(cursorPath, JSON.stringify(cursor));
    const retry = run(f.inbox, ['--batch', '--max=1']);
    // The hard evidence is retained and reported, but a later soft block no longer fails every cycle.
    assert.equal(retry.status, 0, `${name} retention`);
    assert.equal(JSON.parse(retry.stdout).quarantined, 1, `${name} retention`);
    cursor = JSON.parse(await fs.readFile(cursorPath));
    assert.equal(cursor.deferrals.source.hard, true, `${name} retention`);
    assert.equal(cursor.deferrals.source.category, 'publication-accounting-mismatch', `${name} retention`);
  }
  // A present eligibility size below the deterministic measurement is also hard.
  const f = await fixture(t);
  const eligibilityPath = path.join(f.dir, 'publication-eligibility.json');
  const eligibility = JSON.parse(await fs.readFile(eligibilityPath));
  eligibility.originalChars -= 1;
  await fs.writeFile(eligibilityPath, JSON.stringify(eligibility));
  const single = run(f.inbox, ['--slug', 'source']);
  assert.equal(single.status, 1);
  assert.equal(JSON.parse(single.stdout).category, 'publication-accounting-mismatch');
});

test('the known residual accounting block is attention while a present mismatch stays critical', async t => {
  const { a } = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...a, slug: 'one', dryRun: false })).status, 'published');
  await fs.unlink(path.join(a.dir, 'publication-accounting.json'));
  const cli = (inbox, slug) => spawnSync(process.execPath, ['scripts/publish-eligible.mjs', '--slug', slug], {
    cwd: path.resolve('.'), env: { ...process.env, AIPHARM_INBOX: inbox }, encoding: 'utf8',
  });
  let result = cli(a.inbox, 'three');
  assert.equal(result.status, 0);
  const attention = JSON.parse(result.stdout);
  assert.equal(attention.status, 'blocked');
  assert.equal(attention.integrity, true);
  assert.equal(attention.category, 'publication-accounting-missing');

  // A present but mismatched accounting on another record is still a hard failure, not attention.
  const broken = await transitiveBudgetFixtures(t);
  const accountingPath = path.join(broken.a.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath));
  accounting.sourceHash = '0'.repeat(64);
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  result = cli(broken.a.inbox, 'three');
  assert.equal(result.status, 1);
  const hard = JSON.parse(result.stdout);
  assert.equal(hard.status, 'failed');
  assert.equal(hard.category, 'publication-accounting-mismatch');
});

test('an edited historical size cannot buy excerpt space; the original artifact is re-measured', async t => {
  const { a, c } = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...a, slug: 'one', dryRun: false })).status, 'published');
  const tiny = await fixture(t, 'tiny', a.inbox, '-tiny', a.graph);
  const original = sourcePdf(`${permission.replace('’', "'")}\n${quote}\nSynthetic tiny filler.`);
  await fs.writeFile(path.join(tiny.dir, 'publication-original.pdf'), original);
  tiny.source['@graph'][0].sourceDocument['@id'] = 'https://www.opq.org/endpoint-two.pdf';
  tiny.source['@graph'][0].sourceQuote = `${permission}\n${quote}\nSynthetic tiny filler.\nOriginal PDF SHA256: ${hash(original)}`;
  tiny.source['@graph'][0].sourceHash = hash(original);
  const raw = JSON.stringify(tiny.source);
  await fs.writeFile(path.join(tiny.dir, 'tiny.jsonld'), raw);
  await fs.writeFile(path.join(tiny.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'tiny', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
  const accountingPath = path.join(tiny.dir, 'publication-accounting.json');
  await fs.writeFile(accountingPath, JSON.stringify({ version: 1, sourceHash: hash(raw), url: 'https://www.opq.org/endpoint-two.pdf', originalSha256: hash(original), originalChars: 1000 }));
  const measuredChars = await originalTextChars({ dir: tiny.dir });
  assert.ok(measuredChars < 1000, 'fixture claim is inflated');
  const args = { url: 'https://www.opq.org/endpoint-two.pdf', originalSha256: hash(original) };
  const none = { currentDir: path.join(a.inbox, 'none'), currentAsset: 'none', currentHash: 'none' };
  const budget = await publishedCharsForOriginal(a.inbox, args, none, c.request);
  assert.equal(budget.used, 55, 'existing component spend still counts');
  assert.equal(budget.limit, Math.floor(measuredChars / 4), 'the stored claim buys no excerpt cap');
  await fs.writeFile(accountingPath, JSON.stringify({ version: 1, sourceHash: hash(raw), url: 'https://www.opq.org/endpoint-two.pdf', originalSha256: hash(original), originalChars: measuredChars - 1 }));
  await assert.rejects(publishedCharsForOriginal(a.inbox, args, none, c.request), /Original artifact size mismatch/);
});

test('ordinary never-resolved intake is skipped by the budget scan', async t => {
  const f = await fixture(t);
  const plain = path.join(f.inbox, 'plain-intake');
  await fs.mkdir(plain);
  const raw = JSON.stringify({ '@graph': [{ sourceDocument: { '@id': 'https://www.opq.org/plain.pdf' }, sourceQuote: 'Plain intake that was never resolved.', sourceHash: hash('plain') }] });
  await fs.writeFile(path.join(plain, 'plain-intake.jsonld'), raw);
  await fs.writeFile(path.join(plain, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'plain-intake', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
  assert.equal((await publishEligible({ ...f, slug: 'source', dryRun: false })).status, 'published');
});

test('a committed receipt without its exact payload cannot refund budget; pending payloads stay spent', async t => {
  const missing = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...missing.a, slug: 'one', dryRun: false })).status, 'published');
  const assetName = (await fs.readdir(missing.a.dir)).find((name) => /^automated-.*\.jsonld$/.test(name));
  await fs.unlink(path.join(missing.a.dir, assetName));
  await assert.rejects(publishEligible({ ...missing.c, slug: 'three', dryRun: false }), /Committed publication receipt without its exact payload/);

  const mismatched = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...mismatched.a, slug: 'one', dryRun: false })).status, 'published');
  const tampered = (await fs.readdir(mismatched.a.dir)).find((name) => /^automated-.*\.jsonld$/.test(name));
  await fs.writeFile(path.join(mismatched.a.dir, tampered), '{}');
  await assert.rejects(publishEligible({ ...mismatched.c, slug: 'three', dryRun: false }), /Committed publication receipt does not match its payload/);

  const pending = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...pending.a, slug: 'one', dryRun: false })).status, 'published');
  const receiptName = (await fs.readdir(pending.a.dir)).find((name) => /^automated-.*\.receipt\.json$/.test(name));
  await fs.unlink(path.join(pending.a.dir, receiptName));
  assert.equal((await publishEligible({ ...pending.c, slug: 'three', dryRun: false })).status, 'blocked');
});

test('a crash before the local receipt remains safely retryable and replays without new spend', async t => {
  const { a } = await transitiveBudgetFixtures(t);
  assert.equal((await publishEligible({ ...a, slug: 'one', dryRun: false })).status, 'published');
  const receiptName = (await fs.readdir(a.dir)).find((name) => /^automated-.*\.receipt\.json$/.test(name));
  await fs.unlink(path.join(a.dir, receiptName));
  assert.equal((await publishEligible({ ...a, slug: 'one', dryRun: false })).status, 'reused');
  assert.ok((await fs.readdir(a.dir)).includes(receiptName));
});

test('an over-budget remote-only exemption cannot downgrade into new remote writes', async t => {
  const prepare = async () => {
    const { a } = await transitiveBudgetFixtures(t);
    assert.equal((await publishEligible({ ...a, slug: 'one', dryRun: false })).status, 'published');
    const receiptName = (await fs.readdir(a.dir)).find((name) => /^automated-.*\.receipt\.json$/.test(name));
    await fs.unlink(path.join(a.dir, receiptName));
    const tiny = path.join(a.inbox, 'tiny');
    await fs.mkdir(tiny);
    const tinyOriginal = sourcePdf('Tiny verified alias original.');
    await fs.writeFile(path.join(tiny, 'publication-original.pdf'), tinyOriginal);
    const tinySource = JSON.stringify({ '@graph': [{ sourceDocument: { '@id': 'https://www.opq.org/endpoint-one.pdf' }, sourceHash: hash(tinyOriginal) }] });
    await fs.writeFile(path.join(tiny, 'tiny.jsonld'), tinySource);
    await fs.writeFile(path.join(tiny, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(tinySource), url: 'https://www.opq.org/endpoint-one.pdf', originalSha256: hash(tinyOriginal), originalChars: await originalTextChars({ dir: tiny }) }));
    return a;
  };
  const mutations = calls => calls.filter(({ route }) => route === '/api/knowledge-assets' || route.endsWith('/wm/write') || route.endsWith('/swm/share')).length;

  const stable = await prepare();
  assert.equal((await publishEligible({ ...stable, slug: 'one', dryRun: false })).status, 'reused');

  for (const mode of ['absent', 'mismatch']) {
    const a = await prepare();
    let armed = false, reads = 0;
    const request = async (method, route, body) => {
      const response = await a.request(method, route, body);
      // Identity-reconciliation queries precede the payload readbacks; arm the loss after the
      // remote-only exemption read (payload readback 2) so the final readback must see it.
      if (armed && route === '/api/query' && body.view === 'shared-working-memory'
        && body.sparql.startsWith('SELECT DISTINCT ?s ?p ?o') && !body.sparql.includes('publicationStatus') && ++reads === 2) {
        if (mode === 'absent') { a.swm.clear(); a.wm.clear(); } else {
          const [key, quad] = a.swm.entries().next().value;
          const changed = { ...quad, object: 'urn:pharmagent:changed' };
          a.swm.delete(key); a.swm.set(JSON.stringify(changed), changed);
        }
      }
      return response;
    };
    const before = a.calls.length;
    armed = true;
    await assert.rejects(publishEligible({ ...a, slug: 'one', dryRun: false, request }),
      mode === 'absent' ? /Over-budget replay requires exact existing SWM/ : /Remote publication payload mismatch/);
    assert.equal(mutations(a.calls.slice(before)), 0);
  }
});

test('separate processes serialize the same-URL original budget', async t => {
  const { f, g } = await sameUrlBudgetFixtures(t);
  const worker = path.resolve(import.meta.dirname, 'helpers/publish-worker.mjs');
  const run = (slug) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker], { env: { ...process.env, AIPHARM_TEST_INBOX: f.inbox, AIPHARM_TEST_SLUG: slug } });
    let out = '', err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', () => {
      try { resolve(JSON.parse(out.trim())); } catch { reject(new Error(err || 'worker produced no result')); }
    });
  });
  const results = await Promise.all([run('one'), run('two')]);
  const statuses = results.map((result) => result.status);
  assert.equal(statuses.filter((status) => status === 'published').length, 1, JSON.stringify(results));
  assert.equal(statuses.filter((status) => status === 'blocked').length, 1, JSON.stringify(results));
});

test('quarter-of-original budget accumulates across versions of the same original', async t => {
  const f = await fixture(t, 'one');
  const g = await fixture(t, 'two', f.inbox, '', f.graph);
  const bytes = sourcePdf(`${permission.replace('’', "'")}\n${quote}\n${'Synthetic filler for original length. '.repeat(7)}`);
  const original = Buffer.from(bytes);
  for (const item of [f, g]) await fs.writeFile(path.join(item.dir, 'publication-original.pdf'), original);
  const originalChars = await originalTextChars({ dir: f.dir });
  for (const [item, url] of [[f, 'https://www.opq.org/synthetic.pdf'], [g, 'https://www.opq.org/synthetic-alt.pdf']]) {
    item.source['@graph'][0].sourceDocument['@id'] = url;
    item.source['@graph'][0].pageNumber = 1;
    item.proposal.result.candidates[0].evidence[0].pageNumber = 1;
    item.eligibility.sourceUrls = [url];
    item.eligibility.rightsEvidence.url = url;
    item.source['@graph'][0].sourceQuote = `${item.source['@graph'][0].sourceQuote}\nOriginal PDF SHA256: ${hash(original)}`;
    const raw = JSON.stringify(item.source);
    await fs.writeFile(path.join(item.dir, `${path.basename(item.dir)}.jsonld`), raw);
    await fs.writeFile(path.join(item.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: path.basename(item.dir), payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
    item.eligibility.sourceHash = hash(raw);
    item.proposal.sourceHash = hash(raw);
    await fs.unlink(item.proposalPath);
    await fs.writeFile(path.join(item.dir, `curator-${hash(item.proposal.sourceHash + item.proposal.promptVersion)}.proposal.json`), JSON.stringify(item.proposal));
    item.eligibility.originalChars = originalChars;
    Object.assign(item.eligibility.rightsEvidence, { originalSha256: hash(original), pageNumber: 1, locator: 'Original PDF page 1; reproduction notice' });
    await fs.writeFile(path.join(item.dir, 'publication-eligibility.json'), JSON.stringify(item.eligibility));
    await fs.writeFile(path.join(item.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), url, originalSha256: hash(original), originalChars }));
  }
  for (const item of [f, g]) await prepareReview({ inbox: f.inbox, slug: path.basename(item.dir) });
  const outcomes = await Promise.allSettled([
    publishEligible({ ...f, slug: 'one', dryRun: false }),
    publishEligible({ ...g, slug: 'two', dryRun: false }),
  ]);
  const statuses = outcomes.map((outcome) => outcome.status === 'fulfilled' ? outcome.value.status : 'rejected');
  assert.equal(statuses.filter((status) => status === 'published').length, 1);
  assert.equal(statuses.filter((status) => status === 'blocked').length, 1);
  const published = outcomes.find((outcome) => outcome.status === 'fulfilled' && outcome.value.status === 'published').value;
  const publishedFile = path.join(published.sourceSlug === 'one' ? f.dir : g.dir, `${published.assetName}.jsonld`);
  const passages = JSON.parse(await fs.readFile(publishedFile))['@graph'].flatMap((entity) => JSON.parse(entity.sourceEvidence));
  assert.ok(passages.reduce((sum, passage) => sum + passage.sourceQuote.length, 0) <= Math.floor(originalChars / 4));
  f.eligibility.originalChars = originalChars + 1;
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  assert.equal((await publishEligible({ ...f, slug: 'one' })).status, 'blocked');
});

test('older ordinary-block deferrals are non-hard, retry when due, and clear on recovery', async t => {
  const clock = Date.now();
  const f = await fixture(t);
  const originalProposal = JSON.parse(await fs.readFile(f.proposalPath, 'utf8'));
  await fs.unlink(f.proposalPath);
  f.proposal.result = { candidates: [], warnings: [] };
  await fs.writeFile(f.proposalPath, JSON.stringify(f.proposal));
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify({ version: 1, sequence: 1, attempts: { source: 1 },
    deferrals: { source: { count: 1, until: clock + 60_000, category: 'no-candidates' } } }));
  const deferred = await publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  assert.equal(deferred.unresolvedFailed, 0); assert.equal(deferred.attention, 0); assert.equal(deferred.status, 'ok');
  let cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  assert.equal(cursor.deferrals.source.hard, false);
  const cli = spawnSync(process.execPath, ['scripts/publish-eligible.mjs', '--batch', '--dry-run'], {
    cwd: path.resolve('.'), env: { ...process.env, AIPHARM_INBOX: f.inbox }, encoding: 'utf8',
  });
  assert.equal(cli.status, 0); assert.equal(JSON.parse(cli.stdout).unresolvedFailed, 0);
  cursor.deferrals.source.until = clock - 1;
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify(cursor));
  const retried = await publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  assert.equal(retried.blocked, 1); assert.equal(retried.unresolvedFailed, 0);
  assert.equal(JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8')).deferrals.source.hard, false);
  await fs.writeFile(f.proposalPath, JSON.stringify(originalProposal));
  cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  cursor.deferrals.source.until = clock - 1;
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify(cursor));
  const recovered = await publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  assert.equal(recovered.published, 1);
  assert.equal(JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8')).deferrals.source, undefined);
});

test('older unknown-policy deferrals are non-hard and recover after the policy is fixed', async t => {
  const clock = Date.now();
  const f = await fixture(t);
  f.eligibility.policy = 'unknown';
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify({ version: 1, sequence: 1, attempts: { source: 1 },
    deferrals: { source: { count: 1, until: clock + 60_000, category: 'unknown-policy' } } }));
  const deferred = await publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  assert.equal(deferred.unresolvedFailed, 0); assert.equal(deferred.attention, 0); assert.equal(deferred.status, 'ok');
  assert.equal(JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8')).deferrals.source.hard, false);
  const cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  cursor.deferrals.source.until = clock - 1;
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify(cursor));
  const retried = await publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  assert.equal(retried.blocked, 1); assert.equal(retried.unresolvedFailed, 0);
  f.eligibility.policy = 'OPQ-partial-reproduction';
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  const next = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  next.deferrals.source.until = clock - 1;
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify(next));
  assert.equal((await publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock })).published, 1);
});

test('an explicit hard deferral stays hard even when the next attempt is an ordinary block', async t => {
  const clock = Date.now();
  const f = await fixture(t);
  await fs.unlink(f.proposalPath);
  f.proposal.result = { candidates: [], warnings: [] };
  await fs.writeFile(f.proposalPath, JSON.stringify(f.proposal));
  await fs.writeFile(path.join(f.inbox, 'publication-cursor.json'), JSON.stringify({ version: 1, sequence: 1, attempts: { source: 1 },
    deferrals: { source: { count: 1, until: clock - 1, category: 'no-candidates', hard: true } } }));
  const result = await publishEligibleBatch({ ...f, max: 1, dryRun: false, now: () => clock });
  assert.equal(result.status, 'attention-required');
  assert.equal(result.unresolvedFailed, 0);
  assert.equal(result.quarantined, 1);
  assert.equal(result.attention, 0);
  const cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json'), 'utf8'));
  assert.equal(cursor.deferrals.source.hard, true);
  assert.equal(cursor.deferrals.source.category, 'no-candidates');
});

test('a line-wrapped patient name in the verified original refuses publication', async (t) => {
  for (const phi of ['patient\nJean Tremblay', 'nom du patient\nDupont']) {
    const f = await fixture(t);
    const pageText = `${permission}\n${quote}\n${phi}`;
    const original = sourcePdf(pageText.replace(/’/g, "'"));
    await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), original);
    f.source['@graph'][0].sourceQuote = pageText;
    f.source['@graph'][0].sourceHash = hash(original);
    const raw = JSON.stringify(f.source);
    await fs.writeFile(path.join(f.dir, 'source.jsonld'), raw);
    await fs.writeFile(path.join(f.dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
    await fs.unlink(f.proposalPath);
    f.proposal.sourceHash = hash(raw);
    const proposalPath = path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`);
    await fs.writeFile(proposalPath, JSON.stringify(f.proposal));
    f.eligibility.sourceHash = hash(raw);
    Object.assign(f.eligibility, { originalChars: await originalTextChars({ dir: f.dir }) });
    Object.assign(f.eligibility.rightsEvidence, { originalSha256: hash(original), pageNumber: 1 });
    await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
    await assert.rejects(publishEligible({ inbox: f.inbox, slug: 'source', dryRun: true, request: f.request }), (error) => error.category === 'privacy-screening-failed', phi);
  }
});
