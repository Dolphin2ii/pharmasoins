import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { publishEligible, publishEligibleBatch } from '../scripts/publish-eligible.mjs';
import { prepareReview } from '../scripts/prepare-review.mjs';
import { originalTextChars } from '../scripts/resolve-source-reuse.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const quote = 'Synthetic source excerpt for automated publication testing.';
const permission = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
async function fixture(t, name = 'source', existing) {
  const inbox = existing || await fs.mkdtemp('/tmp/opencode/publish-eligible-');
  if (!existing) t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const dir = path.join(inbox, name); await fs.mkdir(dir);
  const url = 'https://www.opq.org/synthetic.pdf';
  const source = { '@graph': [{ '@type': 'pharm:SourceDraft', sourceDocument: { '@id': url }, sourceQuote: `${permission}\n${quote}\n${'Synthetic context only. '.repeat(100)}`, sourceHash: hash('original PDF'), pageNumber: 2, needsHumanReview: true, reviewStatus: 'draft' }] };
  const sourceText = JSON.stringify(source);
  await fs.writeFile(path.join(dir, 'source.jsonld'), sourceText);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(sourceText), status: 'written', layer: 'working-memory', shared: false }));
  const proposal = { sourceHash: hash(sourceText), promptVersion: hash('prompt'), status: 'review-needed', needsHumanReview: true, result: { candidates: [{ claim: 'A paraphrase that is deliberately not published.', topic: 'Synthetic', jurisdiction: 'unknown', uncertainty: 'Test only.', effectiveDate: null, evidence: [{ segment: 0, pageNumber: 2, quote }] }], warnings: ['Preserved warning.'] } };
  const proposalPath = path.join(dir, `curator-${hash(proposal.sourceHash + proposal.promptVersion)}.proposal.json`);
  await fs.writeFile(proposalPath, JSON.stringify(proposal));
  const eligibility = { version: 1, sourceHash: hash(sourceText), sourceUrls: [url], authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', policy: 'OPQ-partial-reproduction', attribution: `Ordre des pharmaciens du Québec, ${url}, page 2.`, rightsEvidence: { url, quote: permission, locator: 'PDF page 2', segment: 0 } };
  await fs.writeFile(path.join(dir, 'publication-eligibility.json'), JSON.stringify(eligibility));
  const wm = new Map(), swm = new Map(), calls = [];
  let failShare = false, failAfterShare = false;
  const request = async (method, route, body) => {
    calls.push({ method, route, body }); assert.equal(body.contextGraphId, 'aipharmagent');
    if (route === '/api/query') {
      assert.ok(['shared-working-memory', 'working-memory'].includes(body.view));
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
  return { inbox, dir, source, proposal, proposalPath, eligibility, calls, wm, swm, request, fail: mode => { failShare = mode === 'before'; failAfterShare = mode === 'after'; } };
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
  const result = await publishEligible({ ...f, slug: 'source', dryRun: false });
  assert.equal(result.status, 'blocked'); assert.equal(f.calls.length, 0);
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
  const sourceText = JSON.stringify(source); await fs.writeFile(sourcePath, sourceText);
  const receiptPath = path.join(f.dir, 'intake.receipt.json');
  const receipt = JSON.parse(await fs.readFile(receiptPath)); receipt.payloadHash = hash(sourceText); await fs.writeFile(receiptPath, JSON.stringify(receipt));
  f.eligibility.sourceHash = hash(sourceText); f.eligibility.rightsEvidence.quote = rawPermission;
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  await fs.unlink(f.proposalPath); f.proposal.sourceHash = hash(sourceText);
  Object.assign(f.proposal.result.candidates[0], { jurisdiction: 'Québec', effectiveDate: '2026-01-01', endDate: '2026-12-01' });
  await fs.writeFile(path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`), JSON.stringify(f.proposal));
  const result = await publishEligible({ ...f, slug: 'source', dryRun: false });
  const entity = JSON.parse(await fs.readFile(path.join(f.dir, `${result.assetName}.jsonld`)))['@graph'][0];
  assert.equal(entity.jurisdiction, 'unknown'); assert.equal(entity.effectiveDate, undefined); assert.equal(entity.endDate, undefined);
});

test('remote mutation or disappeared SWM never trusts receipt; concurrent lock and batch bounded', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, '.publication.lock'), '');
  await assert.rejects(publishEligible({ ...f, slug: 'source' }), /EEXIST/);
  await fs.unlink(path.join(f.dir, '.publication.lock'));
  const batch = await publishEligibleBatch({ ...f, max: 1 }); assert.equal(batch.eligible, 1);
  await publishEligible({ ...f, slug: 'source', dryRun: false });
  const first = f.swm.keys().next().value; f.swm.delete(first);
  await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }), /mismatch/);
  f.swm.clear();
  await assert.rejects(publishEligible({ ...f, slug: 'source', dryRun: false }), /SWM readback is missing/);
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
  const run = () => publishEligibleBatch({ ...f, max: 1, dryRun: false });
  const failed = await run();
  assert.equal(failed.failed, 1); assert.equal(failed.blocked, 0);
  assert.equal(JSON.stringify(failed).includes('private synthetic patient'), false);
  assert.equal(JSON.stringify(failed).includes('a-broken'), false);
  assert.equal((await run()).blocked, 1);
  const published = await run();
  assert.equal(published.published, 1); assert.equal(published.reused, 0);
  await cloneSource(f, 'z-fresh');
  const fresh = await run();
  assert.equal(fresh.published + fresh.reused, 1); assert.equal(fresh.failed, 0);
  const cursor = JSON.parse(await fs.readFile(path.join(f.inbox, 'publication-cursor.json')));
  assert.equal(cursor.attempts['z-fresh'], cursor.sequence);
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
  await fs.writeFile(path.join(f.inbox, '.publication-batch.lock'), '');
  await assert.rejects(publishEligibleBatch({ ...f }), /EEXIST/);
  await fs.unlink(path.join(f.inbox, '.publication-batch.lock'));
  await fs.writeFile(cursorPath, JSON.stringify({ version: 1, sequence: 1, attempts: Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`source-${i}`, 1])) }));
  await assert.rejects(publishEligibleBatch({ ...f }), /Invalid publication cursor/);
  await fs.writeFile(cursorPath, '{}');
  await assert.rejects(publishEligibleBatch({ ...f }), /Invalid publication cursor/);
  await fs.rename(cursorPath, `${cursorPath}.original`);
  await fs.symlink(`${cursorPath}.original`, cursorPath);
  await assert.rejects(publishEligibleBatch({ ...f }), /ELOOP/);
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

test('INESSS noncommercial publication retains attribution and downstream restriction; wrong-host grant blocks', async t => {
  const f = await fixture(t);
  const url = 'https://www.inesss.qc.ca/synthetic.pdf';
  const notice = 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.';
  const sourceFile = path.join(f.dir, 'source.jsonld');
  const source = JSON.parse(await fs.readFile(sourceFile));
  source['@graph'][0].sourceDocument['@id'] = url;
  source['@graph'][0].sourceQuote = source['@graph'][0].sourceQuote.replace(permission, notice);
  const raw = JSON.stringify(source);
  await fs.writeFile(sourceFile, raw);
  const receiptFile = path.join(f.dir, 'intake.receipt.json');
  const receipt = JSON.parse(await fs.readFile(receiptFile)); receipt.payloadHash = hash(raw);
  await fs.writeFile(receiptFile, JSON.stringify(receipt));
  f.proposal.sourceHash = hash(raw);
  await fs.unlink(f.proposalPath);
  await fs.writeFile(path.join(f.dir, `curator-${hash(f.proposal.sourceHash + f.proposal.promptVersion)}.proposal.json`), JSON.stringify(f.proposal));
  Object.assign(f.eligibility, { sourceHash: hash(raw), sourceUrls: [url], policy: 'INESSS-noncommercial-attribution', attribution: `INESSS. ${url}` });
  Object.assign(f.eligibility.rightsEvidence, { url, quote: notice });
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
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
  return Buffer.from(value, 'latin1');
}

test('quarter-of-original budget accumulates across versions of the same original', async t => {
  const f = await fixture(t, 'one');
  const g = await fixture(t, 'two', f.inbox);
  const bytes = sourcePdf(`${permission.replace('’', "'")}\n${'Synthetic filler for original length. '.repeat(7)}`);
  const original = Buffer.from(bytes); const at = original.indexOf(Buffer.from("d'en")); original[at + 1] = 0x92;
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), original);
  const originalChars = await originalTextChars({ dir: f.dir });
  for (const item of [f, g]) {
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
  }
  for (const item of [f, g]) await prepareReview({ inbox: f.inbox, slug: path.basename(item.dir) });
  assert.equal((await publishEligible({ ...f, slug: 'one', dryRun: false })).status, 'published');
  assert.equal((await publishEligible({ ...g, slug: 'two', dryRun: false })).status, 'blocked');
  f.eligibility.originalChars = originalChars + 1;
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(f.eligibility));
  assert.equal((await publishEligible({ ...f, slug: 'one' })).status, 'blocked');
});
