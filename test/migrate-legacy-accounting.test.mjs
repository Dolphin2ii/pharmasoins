import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { applyLegacyAccounting, planLegacyAccounting } from '../scripts/migrate-legacy-accounting.mjs';
import { publishedCharsForOriginal } from '../scripts/publish-eligible.mjs';
import { originalTextChars, verifyResolvedRights } from '../scripts/resolve-source-reuse.mjs';
import { payloadHash } from '../scripts/curate.mjs';
import { triplesForEntity } from '../scripts/dkg.mjs';
import { acquireOwnerLock, releaseOwnerLock } from '../scripts/owner-lock.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const quote = 'Synthetic legacy excerpt for accounting migration.';
const permission = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
const STATUS = 'automatically curated; not human verified';

async function temporary(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/legacy-accounting-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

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

async function fakePdfInfo(t, text, exitCode) {
  const bin = await fs.mkdtemp('/tmp/opencode/fake-pdfinfo-');
  const originalPath = process.env.PATH;
  await fs.writeFile(path.join(bin, 'pdfinfo'), `#!/bin/sh\ncat <<'PDFINFO'\n${text}PDFINFO\nexit ${exitCode}\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${originalPath}`;
  t.after(async () => { process.env.PATH = originalPath; await fs.rm(bin, { recursive: true, force: true }); });
}

async function record(t, inbox, slug = 'legacy-source', variant = '') {
  const dir = path.join(inbox, slug); await fs.mkdir(dir, { recursive: true });
  const url = `https://www.opq.org/${slug}.pdf`;
  const pageText = `${permission}\n${quote}\n${'Synthetic context only. '.repeat(100)}`;
  const original = sourcePdf(pageText.replace(/’/g, "'"));
  if (variant !== 'missing-original') await fs.writeFile(path.join(dir, 'publication-original.pdf'), original);
  const source = { '@graph': [{ '@type': 'pharm:SourceDraft', sourceDocument: { '@id': url }, sourceQuote: pageText, sourceHash: sha(original), pageNumber: 1, needsHumanReview: true, reviewStatus: 'draft' }] };
  const sourceText = JSON.stringify(source);
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), sourceText);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug, payloadHash: sha(sourceText), status: 'written', layer: 'working-memory', shared: false }));
  const measured = variant === 'missing-original' ? 12345 : await originalTextChars({ dir });
  const eligibility = { version: 1, sourceHash: sha(sourceText), sourceUrls: [url], authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', policy: 'OPQ-partial-reproduction', attribution: `Ordre des pharmaciens du Québec, ${url}, page 1.`, originalChars: measured, rightsEvidence: { url, quote: permission, locator: 'PDF page 1', pageNumber: 1, originalSha256: sha(original) } };
  if (variant === 'wrong-quote') eligibility.rightsEvidence.quote = 'Different synthetic permission.';
  if (variant === 'wrong-page') eligibility.rightsEvidence.pageNumber = 2;
  if (variant === 'wrong-chars') eligibility.originalChars += 1;
  if (variant === 'wrong-chars-low') eligibility.originalChars -= 1;
  const eligibilityText = JSON.stringify(eligibility);
  if (variant === 'truncated') await fs.writeFile(path.join(dir, 'publication-eligibility.json'), 'x'.repeat(256 * 1024 + 1));
  else await fs.writeFile(path.join(dir, 'publication-eligibility.json'), eligibilityText);
  const entity = {
    '@id': `urn:pharmagent:auto-${slug}`, '@type': 'pharm:ClinicalCandidate', claim: quote, recommendation: quote, topic: 'Synthetic', jurisdiction: 'unknown', uncertainty: 'Test only.',
    sourceDocument: { '@id': url }, sourceQuote: quote, pageNumber: 1, sourceEvidence: JSON.stringify([{ sourceDocument: url, sourceQuote: quote, pageNumber: 1 }]),
    publicationStatus: STATUS, humanVerification: 'not-human-verified', needsHumanReview: true, reviewStatus: 'automatically-curated',
    reusePolicy: 'OPQ-partial-reproduction', reuseEligibilityHash: sha(eligibilityText), reuseRightsUrl: { '@id': url }, reuseRightsQuote: permission,
    reuseRightsLocator: 'PDF page 1', reuseAttribution: eligibility.attribution,
    ...(variant === 'new-style' ? { reuseOriginalSha256: sha(original), reuseOriginalChars: measured } : {}),
  };
  const payload = { '@graph': [entity] };
  const payloadId = payloadHash(payload); const asset = `automated-${payloadId}`;
  await fs.writeFile(path.join(dir, `${asset}.jsonld`), `${JSON.stringify(payload, null, 2)}\n`);
  const quads = payload['@graph'].flatMap(triplesForEntity);
  const receipt = { contextGraphId: 'aipharmagent', sourceSlug: slug, payloadHash: payloadId, assetName: asset, triples: quads.length, candidates: 1, publicationStatus: STATUS, humanVerification: 'not-human-verified', shared: true, sharedAt: new Date().toISOString() };
  if (variant === 'receipt-mismatch') receipt.payloadHash = '0'.repeat(64);
  await fs.writeFile(path.join(dir, `${asset}.receipt.json`), JSON.stringify(receipt));
  if (variant === 'existing-conflict') {
    const accounting = { version: 1, sourceHash: sha(sourceText), url, originalSha256: sha(original), originalChars: 1 };
    await fs.writeFile(path.join(dir, 'publication-accounting.json'), JSON.stringify(accounting));
  }
  if (variant === 'already-migrated') {
    const accounting = { version: 1, sourceHash: sha(sourceText), url, originalSha256: sha(original), originalChars: await originalTextChars({ dir }) };
    await fs.writeFile(path.join(dir, 'publication-accounting.json'), `${JSON.stringify(accounting, null, 2)}\n`);
  }
  const request = async (method, route, body) => {
    if (method !== 'POST' || route !== '/api/query' || body.contextGraphId !== 'aipharmagent' || body.view !== 'shared-working-memory') throw new Error('unexpected remote operation');
    if (variant === 'swm-absent') return { results: { bindings: [] } };
    const rows = quads.filter(quad => body.sparql.includes(`<${quad.subject}>`)).map(quad => ({ s: quad.subject, p: quad.predicate, o: quad.object }));
    if (variant === 'swm-mismatch') rows.push({ s: 'urn:synthetic:extra', p: 'urn:synthetic:extra', o: '"extra"' });
    return { results: { bindings: rows } };
  };
  return { dir, slug, url, sourceText, eligibility, eligibilityText, original, payload, asset, receipt, quads, request };
}

function requestFor(...records) {
  const quads = records.flatMap(item => item.quads);
  return async (method, route, body) => {
    if (method !== 'POST' || route !== '/api/query' || body.contextGraphId !== 'aipharmagent' || body.view !== 'shared-working-memory') throw new Error('unexpected remote operation');
    if (body.sparql.includes('publicationStatus')) {
      return { results: { bindings: quads.map(quad => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
    }
    const rows = quads.filter(quad => body.sparql.includes(`<${quad.subject}>`)).map(quad => ({ s: quad.subject, p: quad.predicate, o: quad.object }));
    return { results: { bindings: rows } };
  };
}

// An independently consistent new-style publication folder (its own URL and original PDF hash).
async function newStyleFolder(inbox, slug, suffix = '', { commit = true } = {}) {
  const dir = path.join(inbox, slug); await fs.mkdir(dir, { recursive: true });
  const url = `https://www.opq.org/${slug}.pdf`;
  const pageText = `${permission}\n${quote}\n${'Synthetic context only. '.repeat(100)}${suffix}`;
  const original = sourcePdf(pageText.replace(/’/g, "'"));
  await fs.writeFile(path.join(dir, 'publication-original.pdf'), original);
  const source = { '@graph': [{ '@type': 'pharm:SourceDraft', sourceDocument: { '@id': url }, sourceQuote: pageText, sourceHash: sha(original), pageNumber: 1, needsHumanReview: true, reviewStatus: 'draft' }] };
  const sourceText = JSON.stringify(source);
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), sourceText);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug, payloadHash: sha(sourceText), status: 'written', layer: 'working-memory', shared: false }));
  const originalChars = await originalTextChars({ dir });
  const eligibility = { version: 1, sourceHash: sha(sourceText), sourceUrls: [url], authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', policy: 'OPQ-partial-reproduction', attribution: `Ordre des pharmaciens du Québec, ${url}, page 1.`, originalChars, rightsEvidence: { url, quote: permission, locator: 'PDF page 1', pageNumber: 1, originalSha256: sha(original) } };
  await fs.writeFile(path.join(dir, 'publication-eligibility.json'), JSON.stringify(eligibility));
  await fs.writeFile(path.join(dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: sha(sourceText), url, originalSha256: sha(original), originalChars }));
  const excerpt = quote.slice(0, 24);
  const entity = {
    '@id': `urn:pharmagent:auto-${slug}`, '@type': 'pharm:ClinicalCandidate', claim: excerpt, recommendation: excerpt, topic: 'Synthetic', jurisdiction: 'unknown', uncertainty: 'Test only.',
    sourceDocument: { '@id': url }, sourceQuote: excerpt, pageNumber: 1, sourceEvidence: JSON.stringify([{ sourceDocument: url, sourceQuote: excerpt, pageNumber: 1 }]),
    publicationStatus: STATUS, humanVerification: 'not-human-verified', needsReview: true, reviewStatus: 'automatically-curated',
    reusePolicy: 'OPQ-partial-reproduction', reuseRightsUrl: { '@id': url }, reuseRightsQuote: permission,
    reuseRightsLocator: 'PDF page 1', reuseAttribution: eligibility.attribution,
    reuseOriginalSha256: sha(original), reuseOriginalChars: originalChars,
  };
  const payload = { '@graph': [entity] };
  const hash = payloadHash(payload);
  await fs.writeFile(path.join(dir, `automated-${hash}.jsonld`), `${JSON.stringify(payload, null, 2)}\n`);
  if (commit) await fs.writeFile(path.join(dir, `automated-${hash}.receipt.json`), JSON.stringify({
    contextGraphId: 'aipharmagent', sourceSlug: slug, payloadHash: hash, assetName: `automated-${hash}`,
    triples: payload['@graph'].flatMap(triplesForEntity).length, candidates: 1,
    publicationStatus: STATUS, humanVerification: 'not-human-verified', shared: true, sharedAt: new Date().toISOString(),
  }));
  return { dir, url, originalSha256: sha(original), originalChars, payload, hash, asset: `automated-${hash}`, quads: payload['@graph'].flatMap(triplesForEntity) };
}

test('dry-run accounts only independently verified current evidence and never writes', async t => {
  const inbox = await temporary(t);
  const f = await record(t, inbox);
  const plan = await planLegacyAccounting({ inbox, request: f.request });
  assert.equal(plan.scanned, 1);
  assert.equal(plan.eligible, 1);
  assert.equal(plan.blocked, 0);
  assert.equal(plan.records[0].state, 'eligible');
  await assert.rejects(fs.access(path.join(f.dir, 'publication-accounting.json')), { code: 'ENOENT' });
});

test('unverifiable legacy records stay blocked by category', async t => {
  const cases = [
    ['missing-original', 'original-artifact-missing'],
    ['wrong-quote', 'permission-unverified'],
    ['wrong-page', 'rights-page-out-of-bounds'],
    ['wrong-chars-low', 'eligibility-chars-mismatch'],
    ['receipt-mismatch', 'receipt-mismatch'],
    ['swm-absent', 'swm-absent'],
    ['swm-mismatch', 'swm-mismatch'],
    ['existing-conflict', 'accounting-conflict'],
    ['truncated', 'unexpected-migration-error'],
  ];
  for (const [variant, category] of cases) {
    const inbox = await temporary(t);
    const f = await record(t, inbox, 'legacy-source', variant);
    const plan = await planLegacyAccounting({ inbox, request: f.request });
    assert.equal(plan.eligible, 0, variant);
    assert.deepEqual(plan.blockedRecords.map(item => item.category), [category], variant);
  }
  // The retired decoder could only inflate a stored size. An inflated legacy value is eligible and
  // the plan records the deterministic measurement; the cap never uses the stored value.
  const inbox = await temporary(t);
  const inflated = await record(t, inbox, 'legacy-source', 'wrong-chars');
  const plan = await planLegacyAccounting({ inbox, request: inflated.request });
  assert.equal(plan.eligible, 1);
  assert.equal(plan.records[0].originalChars, await originalTextChars({ dir: inflated.dir }));
});

test('copy-prohibited originals remain blocked', async t => {
  const inbox = await temporary(t);
  const f = await record(t, inbox);
  await fakePdfInfo(t, 'Pages: 1\nEncrypted: yes (print:yes copy:no change:none addNotes:none)\n', 0);
  const plan = await planLegacyAccounting({ inbox, request: f.request });
  assert.equal(plan.eligible, 0);
  assert.deepEqual(plan.blockedRecords.map(item => item.category), ['original-copy-prohibited']);
});

test('apply is write-once, idempotent, leaves remote state untouched, and is manually reversible', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  const result = await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  assert.equal(result.applied, 1);
  assert.equal(result.blocked, 0);
  assert.ok(result.manifest);
  const accounting = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-accounting.json'), 'utf8'));
  assert.deepEqual(Object.keys(accounting).sort(), ['historicalPayloadHashes', 'originalChars', 'originalSha256', 'sourceHash', 'url', 'version']);
  assert.equal(accounting.originalChars, await originalTextChars({ dir: f.dir }));
  const manifest = JSON.parse(await fs.readFile(result.manifest, 'utf8'));
  assert.equal(manifest.records.length, 1);
  const again = await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  assert.equal(again.applied, 0);
  assert.equal(again.alreadyMigrated, 1);
  await fs.rm(path.join(f.dir, 'publication-accounting.json'));
  const rolledBack = await planLegacyAccounting({ inbox, request: f.request });
  assert.equal(rolledBack.eligible, 1, 'owner-directed removal of the newly created sidecar restores the pre-migration plan');
});

test('an already-migrated sidecar with a larger historical stored size stays idempotent and is not rewritten', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  const accountingPath = path.join(f.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  accounting.originalChars += 2;
  const tampered = `${JSON.stringify(accounting, null, 2)}\n`;
  await fs.writeFile(accountingPath, tampered);
  const plan = await planLegacyAccounting({ inbox, request: f.request });
  assert.equal(plan.alreadyMigrated, 1);
  assert.equal(plan.blocked, 0);
  const again = await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  assert.equal(again.applied, 0);
  assert.equal(await fs.readFile(accountingPath, 'utf8'), tampered, 'existing sidecar is never rewritten');
  const measured = await originalTextChars({ dir: f.dir });
  const budget = await publishedCharsForOriginal(inbox, { url: f.url, originalSha256: f.eligibility.rightsEvidence.originalSha256 },
    { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, f.request);
  assert.equal(budget.limit, Math.floor(measured / 4), 'cap uses the deterministic measurement');
  accounting.originalChars -= 3; // below the measurement
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  const lowered = await planLegacyAccounting({ inbox, request: f.request });
  assert.equal(lowered.alreadyMigrated, 0);
  assert.deepEqual(lowered.blockedRecords.map(item => item.category), ['accounting-conflict']);
});

test('applied legacy accounting is accepted by the actual budget reader only while independent provenance verifies', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  const originalSha256 = f.eligibility.rightsEvidence.originalSha256;
  const current = { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' };
  const budget = () => publishedCharsForOriginal(inbox, { url: f.url, originalSha256 }, current, f.request);
  const measured = await publishedCharsForOriginal(inbox, { url: f.url, originalSha256 }, current, f.request);
  assert.equal(measured.used, quote.length);
  assert.equal(measured.limit, Math.floor((await originalTextChars({ dir: f.dir })) / 4));

  const eligibilityPath = path.join(f.dir, 'publication-eligibility.json');
  const originalEligibility = await fs.readFile(eligibilityPath, 'utf8');
  await fs.writeFile(eligibilityPath, `${originalEligibility} `);
  await assert.rejects(budget(), /Legacy publication provenance mismatch|Legacy publication eligibility/);
  await fs.writeFile(eligibilityPath, originalEligibility);

  const accountingPath = path.join(f.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  const base = await budget();
  accounting.originalChars += 1;
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  const inflated = await budget();
  assert.equal(inflated.used, base.used, 'inflated stored size adds no spend');
  assert.equal(inflated.limit, base.limit, 'inflated stored size adds no cap');
  accounting.originalChars -= 2; // now below the deterministic measurement
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  await assert.rejects(budget(), /Original artifact size mismatch|accounting/);
  await fs.writeFile(accountingPath, `${JSON.stringify({ ...accounting, originalChars: accounting.originalChars + 1 }, null, 2)}\n`);

  const residual = path.join(inbox, 'legacy-residual');
  await fs.mkdir(residual);
  await fs.writeFile(path.join(residual, 'publication-original.pdf'), '%PDF-1.4\n');
  await assert.rejects(budget(), /Immutable publication accounting missing/);
});

test('the legacy budget reader rejects a payload passage that no longer verifies', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  const oldAsset = `automated-${payloadHash(f.payload)}`;
  const changed = JSON.parse(await fs.readFile(path.join(f.dir, `${oldAsset}.jsonld`), 'utf8'));
  const passage = 'Synthetic passage that is not on the original page.';
  changed['@graph'][0].sourceQuote = passage;
  changed['@graph'][0].sourceEvidence = JSON.stringify([{ sourceDocument: f.url, sourceQuote: passage, pageNumber: 1 }]);
  const newHash = payloadHash(changed);
  const newAsset = `automated-${newHash}`;
  await fs.writeFile(path.join(f.dir, `${newAsset}.jsonld`), `${JSON.stringify(changed, null, 2)}\n`);
  const receipt = JSON.parse(await fs.readFile(path.join(f.dir, `${oldAsset}.receipt.json`), 'utf8'));
  await fs.writeFile(path.join(f.dir, `${newAsset}.receipt.json`), JSON.stringify({ ...receipt, payloadHash: newHash, assetName: newAsset }));
  await fs.rm(path.join(f.dir, `${oldAsset}.jsonld`));
  await fs.rm(path.join(f.dir, `${oldAsset}.receipt.json`));
  const accountingPath = path.join(f.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  accounting.historicalPayloadHashes = [newHash];
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  const changedQuads = changed['@graph'].flatMap(triplesForEntity);
  const changedRequest = async (method, route, body) => {
    if (method !== 'POST' || route !== '/api/query' || body.view !== 'shared-working-memory') throw new Error('unexpected remote operation');
    const rows = changedQuads.filter(quad => body.sparql.includes(`<${quad.subject}>`)).map(quad => ({ s: quad.subject, p: quad.predicate, o: quad.object }));
    return { results: { bindings: rows } };
  };
  await assert.rejects(publishedCharsForOriginal(inbox, { url: f.url, originalSha256: f.eligibility.rightsEvidence.originalSha256 },
    { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, changedRequest), /Legacy publication passage no longer verifies/);
});

test('the legacy budget reader requires the exact committed receipt', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  const asset = `automated-${payloadHash(f.payload)}`;
  await fs.rm(path.join(f.dir, `${asset}.receipt.json`));
  await assert.rejects(publishedCharsForOriginal(inbox, { url: f.url, originalSha256: f.eligibility.rightsEvidence.originalSha256 },
    { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, f.request), /Legacy publication receipt missing|Committed publication receipt/);
});

test('a rewritten exact-quote payload with adjusted local receipt cannot consume spend without exact SWM identity', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  const oldAsset = `automated-${payloadHash(f.payload)}`;
  const changed = JSON.parse(await fs.readFile(path.join(f.dir, `${oldAsset}.jsonld`), 'utf8'));
  const replacement = quote.slice(0, 24);
  changed['@graph'][0].sourceQuote = replacement;
  changed['@graph'][0].sourceEvidence = JSON.stringify([{ sourceDocument: f.url, sourceQuote: replacement, pageNumber: 1 }]);
  const newHash = payloadHash(changed);
  const newAsset = `automated-${newHash}`;
  await fs.writeFile(path.join(f.dir, `${newAsset}.jsonld`), `${JSON.stringify(changed, null, 2)}\n`);
  const receipt = JSON.parse(await fs.readFile(path.join(f.dir, `${oldAsset}.receipt.json`), 'utf8'));
  await fs.writeFile(path.join(f.dir, `${newAsset}.receipt.json`), JSON.stringify({ ...receipt, payloadHash: newHash, assetName: newAsset }));
  await fs.rm(path.join(f.dir, `${oldAsset}.jsonld`));
  await fs.rm(path.join(f.dir, `${oldAsset}.receipt.json`));
  const args = { url: f.url, originalSha256: f.eligibility.rightsEvidence.originalSha256 };
  const current = { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' };
  await assert.rejects(publishedCharsForOriginal(inbox, args, current, f.request), /not exact in SWM|Legacy publication payload binding missing|Historical payload binding does not match local payloads/);
  const accountingPath = path.join(f.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  accounting.historicalPayloadHashes = [newHash];
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  await assert.rejects(publishedCharsForOriginal(inbox, args, current, f.request), /Historical publication payload is not exact in SWM|Legacy publication payload is not exact in SWM/);
});

test('a fabricated new-style rewrite with edited or deleted payload binding still cannot bypass exact SWM', async t => {
  for (const mode of ['edit-binding', 'delete-binding', 'delete-binding-and-receipt']) {
    const inbox = await temporary(t);
    const backup = await temporary(t);
    const f = await record(t, inbox);
    await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
    const oldAsset = `automated-${payloadHash(f.payload)}`;
    const changed = JSON.parse(await fs.readFile(path.join(f.dir, `${oldAsset}.jsonld`), 'utf8'));
    const replacement = quote.slice(0, 24);
    Object.assign(changed['@graph'][0], {
      sourceQuote: replacement,
      sourceEvidence: JSON.stringify([{ sourceDocument: f.url, sourceQuote: replacement, pageNumber: 1 }]),
      reuseOriginalSha256: f.eligibility.rightsEvidence.originalSha256,
      reuseOriginalChars: f.eligibility.originalChars,
    });
    const newHash = payloadHash(changed);
    const newAsset = `automated-${newHash}`;
    await fs.writeFile(path.join(f.dir, `${newAsset}.jsonld`), `${JSON.stringify(changed, null, 2)}\n`);
    const receipt = JSON.parse(await fs.readFile(path.join(f.dir, `${oldAsset}.receipt.json`), 'utf8'));
    await fs.writeFile(path.join(f.dir, `${newAsset}.receipt.json`), JSON.stringify({ ...receipt, payloadHash: newHash, assetName: newAsset }));
    await fs.rm(path.join(f.dir, `${oldAsset}.jsonld`));
    await fs.rm(path.join(f.dir, `${oldAsset}.receipt.json`));
    const accountingPath = path.join(f.dir, 'publication-accounting.json');
    const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
    if (mode === 'edit-binding') accounting.historicalPayloadHashes = [newHash];
    else delete accounting.historicalPayloadHashes;
    await fs.writeFile(accountingPath, JSON.stringify(accounting));
    if (mode === 'delete-binding-and-receipt') await fs.rm(path.join(f.dir, `${newAsset}.receipt.json`));
    await assert.rejects(publishedCharsForOriginal(inbox, { url: f.url, originalSha256: f.eligibility.rightsEvidence.originalSha256 },
      { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, f.request), /Historical publication payload is not exact in SWM/, mode);
  }
});

test('genuine new-style committed assets pass; a pending crash payload is counted without requiring SWM', async t => {
  const inbox = await temporary(t);
  const f = await record(t, inbox, 'legacy-source', 'new-style');
  const accounting = { version: 1, sourceHash: sha(f.sourceText), url: f.url, originalSha256: sha(f.original), originalChars: f.eligibility.originalChars };
  await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify(accounting));
  const args = { url: f.url, originalSha256: sha(f.original) };
  const current = { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' };
  const committed = await publishedCharsForOriginal(inbox, args, current, f.request);
  assert.equal(committed.used, quote.length);
  const asset = `automated-${payloadHash(f.payload)}`;
  await fs.rm(path.join(f.dir, `${asset}.receipt.json`));
  const absent = async (method, route, body) => {
    if (method !== 'POST' || route !== '/api/query' || body.view !== 'shared-working-memory') throw new Error('unexpected remote operation');
    return { results: { bindings: [] } };
  };
  const pending = await publishedCharsForOriginal(inbox, args, current, absent);
  assert.equal(pending.used, quote.length, 'a never-committed pending payload remains conservatively counted');
});

test('a fully renamed never-shared subject cannot hide the old committed remote 50-character payload', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  const oldQuads = f.payload['@graph'].flatMap(triplesForEntity);
  const oldAsset = `automated-${payloadHash(f.payload)}`;
  const oldSubject = oldQuads[0].subject;
  const changed = JSON.parse(JSON.stringify(f.payload));
  const replacement = quote.slice(0, 24);
  Object.assign(changed['@graph'][0], {
    '@id': 'urn:pharmagent:auto-renamed-never-shared',
    sourceQuote: replacement,
    sourceEvidence: JSON.stringify([{ sourceDocument: f.url, sourceQuote: replacement, pageNumber: 1 }]),
    reuseOriginalSha256: f.eligibility.rightsEvidence.originalSha256,
    reuseOriginalChars: f.eligibility.originalChars,
  });
  const newHash = payloadHash(changed);
  const newAsset = `automated-${newHash}`;
  // Deliberately no receipt for the never-shared replacement: a receipt would force exact SWM anyway.
  await fs.writeFile(path.join(f.dir, `${newAsset}.jsonld`), `${JSON.stringify(changed, null, 2)}\n`);
  await fs.rm(path.join(f.dir, `${oldAsset}.jsonld`));
  await fs.rm(path.join(f.dir, `${oldAsset}.receipt.json`));
  const accountingPath = path.join(f.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  delete accounting.historicalPayloadHashes;
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  const newSubject = changed['@graph'][0]['@id'].replace('urn:pharmagent:', 'https://aipharmagent.com/ka/');
  const request = async (method, route, body) => {
    if (method !== 'POST' || route !== '/api/query' || body.view !== 'shared-working-memory') throw new Error('unexpected remote operation');
    if (body.sparql.includes(`<${newSubject}>`)) return { results: { bindings: [] } };
    if (body.sparql.includes('publicationStatus')) {
      return { results: { bindings: oldQuads.map(quad => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
    }
    return { results: { bindings: [] } };
  };
  await assert.rejects(publishedCharsForOriginal(inbox, { url: f.url, originalSha256: f.eligibility.rightsEvidence.originalSha256 },
    { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, request),
  /Historical committed publication identity is missing from the local ledger/);
  assert.notEqual(oldSubject, newSubject);
});

test('edited URL/source-hash aliases plus deleted payload and receipt cannot hide the remote original', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot: backup });
  const oldAsset = `automated-${payloadHash(f.payload)}`;
  const oldQuads = f.payload['@graph'].flatMap(triplesForEntity);
  const newUrl = 'https://www.opq.org/rewritten-alias.pdf';
  const replacement = quote.slice(0, 24);
  // Rewrite every local alias consistently: source text, source hash, URL and payload fields all agree.
  const source = JSON.parse(f.sourceText);
  source['@graph'][0].sourceDocument['@id'] = newUrl;
  const sourceText = JSON.stringify(source);
  await fs.writeFile(path.join(f.dir, 'legacy-source.jsonld'), sourceText);
  const changed = JSON.parse(JSON.stringify(f.payload));
  Object.assign(changed['@graph'][0], {
    '@id': 'urn:pharmagent:auto-rewritten-alias',
    sourceDocument: { '@id': newUrl },
    sourceQuote: replacement,
    sourceEvidence: JSON.stringify([{ sourceDocument: newUrl, sourceQuote: replacement, pageNumber: 1 }]),
    reuseRightsUrl: { '@id': newUrl },
    reuseOriginalSha256: f.eligibility.rightsEvidence.originalSha256,
    reuseOriginalChars: f.eligibility.originalChars,
  });
  const newAsset = `automated-${payloadHash(changed)}`;
  await fs.writeFile(path.join(f.dir, `${newAsset}.jsonld`), `${JSON.stringify(changed, null, 2)}\n`);
  const accountingPath = path.join(f.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  Object.assign(accounting, { url: newUrl, sourceHash: sha(sourceText) });
  delete accounting.historicalPayloadHashes;
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  const eligibility = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json'), 'utf8'));
  Object.assign(eligibility, { sourceHash: sha(sourceText), sourceUrls: [newUrl], attribution: `Ordre des pharmaciens du Québec, ${newUrl}, page 1.` });
  eligibility.rightsEvidence.url = newUrl;
  await fs.writeFile(path.join(f.dir, 'publication-eligibility.json'), JSON.stringify(eligibility));
  await fs.rm(path.join(f.dir, `${oldAsset}.jsonld`));
  await fs.rm(path.join(f.dir, `${oldAsset}.receipt.json`));
  const request = async (method, route, body) => {
    if (method !== 'POST' || route !== '/api/query' || body.view !== 'shared-working-memory') throw new Error('unexpected remote operation');
    if (body.sparql.includes('publicationStatus')) {
      return { results: { bindings: oldQuads.map(quad => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
    }
    return { results: { bindings: [] } };
  };
  await assert.rejects(publishedCharsForOriginal(inbox, { url: newUrl, originalSha256: f.eligibility.rightsEvidence.originalSha256 },
    { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, request),
  /Historical committed publication identity is missing from the local ledger/);
});

test('relocating a committed payload into another URL/hash component cannot refund the original', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const one = await record(t, inbox, 'one');
  const other = await newStyleFolder(inbox, 'other', '-other');
  await applyLegacyAccounting({ inbox, request: requestFor(one, other), backupRoot: backup });
  const asset = `automated-${payloadHash(one.payload)}`;
  await fs.rename(path.join(one.dir, `${asset}.jsonld`), path.join(other.dir, `${asset}.jsonld`));
  await fs.rename(path.join(one.dir, `${asset}.receipt.json`), path.join(other.dir, `${asset}.receipt.json`));
  const accountingPath = path.join(one.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  delete accounting.historicalPayloadHashes;
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  const args = { url: one.url, originalSha256: sha(one.original) };
  const none = { currentDir: path.join(inbox, 'none'), currentAsset: 'none', currentHash: 'none' };
  await assert.rejects(publishedCharsForOriginal(inbox, args, none, requestFor(one, other)),
    /Committed publication payload is bound to a different verified original/);

  // The same payload placed under a folder with the same verified identity is still counted in the
  // original component (50 characters, never 0), so relocation cannot buy back budget.
  const kept = await temporary(t);
  const keptInbox = path.join(kept, 'inbox'); await fs.mkdir(keptInbox);
  const backup2 = path.join(kept, 'backup'); await fs.mkdir(backup2);
  const copy = await record(t, keptInbox, 'one');
  const copyAsset = `automated-${payloadHash(copy.payload)}`;
  await applyLegacyAccounting({ inbox: keptInbox, request: requestFor(copy), backupRoot: backup2 });
  const twin = path.join(keptInbox, 'one-copy');
  await fs.mkdir(twin);
  for (const name of await fs.readdir(copy.dir)) await fs.copyFile(path.join(copy.dir, name), path.join(twin, name));
  await fs.rename(path.join(twin, 'one.jsonld'), path.join(twin, 'one-copy.jsonld'));
  await fs.rm(copy.dir, { recursive: true, force: true });
  assert.ok((await fs.readdir(twin)).includes(`${copyAsset}.jsonld`));
  const measured = await publishedCharsForOriginal(keptInbox, { url: copy.url, originalSha256: sha(copy.original) }, none, requestFor(copy));
  assert.equal(measured.used, quote.length);
});

test('a migrated folder may add verified new-style or pending payloads without rewriting the binding', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const f = await record(t, inbox);
  await applyLegacyAccounting({ inbox, request: requestFor(f), backupRoot: backup });
  const accounting = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-accounting.json'), 'utf8'));
  assert.deepEqual(accounting.historicalPayloadHashes, [payloadHash(f.payload)]);
  const excerpt = quote.slice(0, 24);
  const extra = { '@graph': [{
    '@id': 'urn:pharmagent:auto-additional', '@type': 'pharm:ClinicalCandidate', claim: excerpt, recommendation: excerpt,
    topic: 'Synthetic', jurisdiction: 'unknown', uncertainty: 'Test only.',
    sourceDocument: { '@id': f.url }, sourceQuote: excerpt, pageNumber: 1,
    sourceEvidence: JSON.stringify([{ sourceDocument: f.url, sourceQuote: excerpt, pageNumber: 1 }]),
    publicationStatus: STATUS, humanVerification: 'not-human-verified', needsReview: true, reviewStatus: 'automatically-curated',
    reusePolicy: 'OPQ-partial-reproduction', reuseRightsUrl: { '@id': f.url }, reuseRightsQuote: permission,
    reuseRightsLocator: 'PDF page 1', reuseAttribution: f.eligibility.attribution,
    reuseOriginalSha256: f.eligibility.rightsEvidence.originalSha256, reuseOriginalChars: f.eligibility.originalChars,
  }] };
  const extraHash = payloadHash(extra);
  const extraAsset = `automated-${extraHash}.jsonld`;
  await fs.writeFile(path.join(f.dir, extraAsset), `${JSON.stringify(extra, null, 2)}\n`);
  const args = { url: f.url, originalSha256: sha(f.original) };
  const current = { currentDir: f.dir, currentAsset: extraAsset, currentHash: extraHash };
  const none = { currentDir: path.join(inbox, 'none'), currentAsset: 'none', currentHash: 'none' };
  const pending = await publishedCharsForOriginal(inbox, args, current, requestFor(f));
  assert.equal(pending.used, quote.length);
  const counted = await publishedCharsForOriginal(inbox, args, none, requestFor(f));
  assert.equal(counted.used, quote.length + excerpt.length);
  await fs.writeFile(path.join(f.dir, `automated-${extraHash}.receipt.json`), JSON.stringify({
    contextGraphId: 'aipharmagent', sourceSlug: 'legacy-source', payloadHash: extraHash, assetName: `automated-${extraHash}`,
    triples: extra['@graph'].flatMap(triplesForEntity).length, candidates: 1,
    publicationStatus: STATUS, humanVerification: 'not-human-verified', shared: true, sharedAt: new Date().toISOString(),
  }));
  const remote = requestFor({ quads: [...f.quads, ...extra['@graph'].flatMap(triplesForEntity)] });
  assert.equal((await publishedCharsForOriginal(inbox, args, none, remote)).used, quote.length + excerpt.length);
  await fs.rm(path.join(f.dir, `automated-${extraHash}.receipt.json`));
  assert.equal((await publishedCharsForOriginal(inbox, args, none, requestFor(f))).used, quote.length + excerpt.length);
  const other = await newStyleFolder(inbox, 'other', '-other');
  const unrelated = await publishedCharsForOriginal(inbox, { url: other.url, originalSha256: other.originalSha256 }, none,
    requestFor({ quads: [...f.quads, ...extra['@graph'].flatMap(triplesForEntity), ...other.quads] }));
  assert.equal(unrelated.used, excerpt.length);
});

test('a mutated legacy original cannot split a shared original/hash component or refund the other URL', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const legacy = await record(t, inbox, 'legacy');
  const other = await newStyleFolder(inbox, 'other', '');
  assert.equal(sha(legacy.original), other.originalSha256, 'both URLs share one verified original');
  await applyLegacyAccounting({ inbox, request: requestFor(legacy, other), backupRoot: backup });
  const args = { url: other.url, originalSha256: other.originalSha256 };
  const none = { currentDir: path.join(inbox, 'none'), currentAsset: 'none', currentHash: 'none' };
  const combined = await publishedCharsForOriginal(inbox, args, none, requestFor(legacy, other));
  assert.equal(combined.used, quote.length + quote.slice(0, 24).length);
  assert.ok(combined.used + 40 > combined.limit, 'a further 40-character excerpt is already over budget');

  // Append a newline to the legacy original and rewrite source+accounting hash consistently, leaving
  // eligibility, payload, receipt, historical binding and SWM untouched. The accounting key moves, but
  // the all-record validation must still reject before component selection or ledger acceptance.
  const bytes = await fs.readFile(path.join(legacy.dir, 'publication-original.pdf'));
  const mutated = Buffer.concat([bytes, Buffer.from('\n')]);
  await fs.writeFile(path.join(legacy.dir, 'publication-original.pdf'), mutated);
  const mutatedHash = sha(mutated);
  const source = JSON.parse(legacy.sourceText);
  source['@graph'][0].sourceHash = mutatedHash;
  const sourceText = JSON.stringify(source);
  await fs.writeFile(path.join(legacy.dir, 'legacy.jsonld'), sourceText);
  const accountingPath = path.join(legacy.dir, 'publication-accounting.json');
  const accounting = JSON.parse(await fs.readFile(accountingPath, 'utf8'));
  Object.assign(accounting, { sourceHash: sha(sourceText), originalSha256: mutatedHash, originalChars: await originalTextChars({ dir: legacy.dir }) });
  await fs.writeFile(accountingPath, JSON.stringify(accounting));
  const routes = [];
  const guarded = async (method, route, body) => { routes.push(route); return requestFor(legacy, other)(method, route, body); };
  await assert.rejects(publishedCharsForOriginal(inbox, args, none, guarded),
    /Legacy publication eligibility binding mismatch|Committed publication payload is bound to a different verified original/);
  assert.ok(routes.length > 0 && routes.every((route) => route === '/api/query'), 'rejection performs no remote create/write');
});

test('a partial migration resumes without overwriting the existing sidecar', async t => {
  const inbox = await temporary(t);
  const backup = await temporary(t);
  const a = await record(t, inbox, 'legacy-a');
  const b = await record(t, inbox, 'legacy-b');
  const request = requestFor(a, b);
  const first = await applyLegacyAccounting({ inbox, request, backupRoot: backup });
  assert.equal(first.applied, 2);
  // Simulate a crash after the first sidecar: the second record must resume without touching the first.
  await fs.rm(path.join(b.dir, 'publication-accounting.json'));
  const second = await applyLegacyAccounting({ inbox, request, backupRoot: backup });
  assert.equal(second.applied, 1);
  assert.equal(second.alreadyMigrated, 1);
  assert.ok((await fs.readFile(path.join(a.dir, 'publication-accounting.json'), 'utf8')).length > 0);
  assert.ok((await fs.readFile(path.join(b.dir, 'publication-accounting.json'), 'utf8')).length > 0);
});

test('apply refuses while a publication worker holds the transaction lock', async t => {
  const inbox = await temporary(t);
  const f = await record(t, inbox);
  const lock = await acquireOwnerLock(path.join(inbox, '.publication-batch.lock'));
  try {
    await assert.rejects(applyLegacyAccounting({ inbox, request: f.request, backupRoot: await temporary(t) }), /stop workers/);
  } finally { await releaseOwnerLock(path.join(inbox, '.publication-batch.lock'), lock); }
  await assert.rejects(fs.access(path.join(f.dir, 'publication-accounting.json')), { code: 'ENOENT' });
});

test('apply re-verifies inputs under the transaction lock and aborts after a source change', async t => {
  const inbox = await temporary(t);
  const f = await record(t, inbox);
  let changed = false;
  const request = async (...args) => {
    if (!changed) { changed = true; await fs.writeFile(path.join(f.dir, 'legacy-source.jsonld'), `${f.sourceText} `); }
    return f.request(...args);
  };
  await assert.rejects(applyLegacyAccounting({ inbox, request, backupRoot: await temporary(t) }), error => error.name === 'LegacyBlocked' || /eligibility-source-mismatch/.test(error.message));
  await assert.rejects(fs.access(path.join(f.dir, 'publication-accounting.json')), { code: 'ENOENT' });
});

test('a timed-out/truncated record does not block a valid sibling', async t => {
  const inbox = await temporary(t);
  const good = await record(t, inbox, 'legacy-good');
  const bad = await record(t, inbox, 'legacy-bad', 'missing-original');
  const plan = await planLegacyAccounting({ inbox, request: good.request });
  assert.equal(plan.eligible, 1);
  assert.equal(plan.blocked, 1);
  assert.notEqual(bad.slug, good.slug);
});

async function legacyOpqFolder(t, inbox, slug = 'legacy-opq', variant = '') {
  const dir = path.join(inbox, slug); await fs.mkdir(dir, { recursive: true });
  const url = `https://www.opq.org/${slug}.pdf`;
  let pageText = `${permission}\n${quote}\n${'Synthetic context only. '.repeat(100)}`;
  if (variant === 'privacy') pageText = `Patient Exemple\n${pageText}`;
  const original = sourcePdf(pageText.replace(/’/g, "'"));
  const originalSha = sha(original);
  const excerptDir = await fs.mkdtemp('/tmp/opencode/opq-excerpts-');
  t.after(() => fs.rm(excerptDir, { recursive: true, force: true }));
  const excerptName = `delegation-${originalSha.slice(0, 12)}.pdf`;
  await fs.writeFile(path.join(excerptDir, excerptName), original, { mode: 0o600 });
  if (variant === 'no-excerpt') await fs.rm(path.join(excerptDir, excerptName));
  if (variant === 'duplicate-excerpt') await fs.writeFile(path.join(excerptDir, 'prescription-copy.pdf'), original, { mode: 0o600 });
  if (variant === 'symlink-excerpt') await fs.symlink(path.join(excerptDir, excerptName), path.join(excerptDir, 'alias.pdf'));
  if (variant === 'oversize-excerpt') {
    await fs.writeFile(path.join(excerptDir, 'oversize.pdf'), '');
    await fs.truncate(path.join(excerptDir, 'oversize.pdf'), 8 * 1024 * 1024 + 1);
  }
  const embeddedLine = variant === 'missing-embed' ? '' : `Original PDF SHA256: ${originalSha}\n`;
  const pageLine = variant === 'page-out-of-bounds' ? 'Original PDF page: 2/2' : variant === 'page-mismatch' ? 'Original PDF page: 1/1' : 'Original PDF page: 1/1';
  const segmentPage = variant === 'page-out-of-bounds' || variant === 'page-mismatch' ? 2 : 1;
  const base = { '@type': 'pharm:SourceDraft', sourceDocument: { '@id': url }, sourceQuote: `${embeddedLine}${pageLine}\n--- Original page text ---\n${pageText}`, sourceHash: 'a'.repeat(64), pageNumber: segmentPage, needsHumanReview: true, reviewStatus: 'draft' };
  const graph = [base];
  if (variant === 'two-embeds') graph.push({ ...base, sourceQuote: base.sourceQuote.replace(originalSha, 'b'.repeat(64)) });
  if (variant === 'mixed-source-hash') graph.push({ ...base, sourceHash: 'b'.repeat(64) });
  if (variant === 'mixed-graph') graph.push({ ...base, sourceDocument: { '@id': `${url}?other` } });
  if (variant === 'duplicate-hash-same-segment') base.sourceQuote = `${base.sourceQuote.replace(embeddedLine, `${embeddedLine}${embeddedLine}`)}`;
  if (variant === 'conflict-hash-same-segment') base.sourceQuote = `${base.sourceQuote.replace(embeddedLine, `${embeddedLine}Original PDF SHA256: ${'b'.repeat(64)}\n`)}`;
  if (variant === 'missing-declaration-second') graph.push({ ...base, sourceQuote: base.sourceQuote.replace(embeddedLine, '') });
  if (variant === 'malformed-declaration-second') graph.push({ ...base, sourceQuote: base.sourceQuote.replace(embeddedLine, 'Original PDF SHA256: not-a-hash\n') });
  const source = { '@graph': graph };
  const sourceText = JSON.stringify(source);
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), sourceText);
  const receiptBody = { contextGraphId: 'aipharmagent', slug, payloadHash: sha(sourceText), status: 'written', layer: 'working-memory', shared: false };
  if (variant === 'receipt') receiptBody.payloadHash = '0'.repeat(64);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify(receiptBody));
  const locator = 'Original OPQ PDF page 1; reproduction notice';
  const storedQuote = variant === 'wrong-quote' ? 'Different synthetic permission.' : permission;
  const eligibility = { version: 1, sourceHash: variant === 'stale-eligibility' ? 'b'.repeat(64) : sha(sourceText), sourceUrls: [url], authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', policy: 'OPQ-partial-reproduction', attribution: `Ordre des pharmaciens du Québec. ${url}`, rightsEvidence: { segment: 0, quote: storedQuote, url, locator } };
  if (variant === 'present-invalid-hash') { eligibility.rightsEvidence.originalSha256 = 'not-a-hash'; eligibility.rightsEvidence.pageNumber = 1; }
  if (variant === 'present-invalid-page') { eligibility.rightsEvidence.originalSha256 = originalSha; eligibility.rightsEvidence.pageNumber = 0; }
  if (variant === 'present-wrong-hash') { eligibility.rightsEvidence.originalSha256 = 'b'.repeat(64); eligibility.rightsEvidence.pageNumber = 1; }
  const eligibilityText = JSON.stringify(eligibility);
  await fs.writeFile(path.join(dir, 'publication-eligibility.json'), eligibilityText);
  const entity = { '@id': `urn:pharmagent:auto-${slug}`, '@type': 'pharm:ClinicalCandidate', claim: quote, recommendation: quote, topic: 'Synthetic', jurisdiction: 'unknown', uncertainty: 'Test only.',
    sourceDocument: { '@id': url }, sourceQuote: quote, pageNumber: 1, sourceEvidence: JSON.stringify([{ sourceDocument: url, sourceQuote: quote, pageNumber: 1 }]),
    publicationStatus: STATUS, humanVerification: 'not-human-verified', needsHumanReview: true, reviewStatus: 'automatically-curated',
    reusePolicy: 'OPQ-partial-reproduction', reuseEligibilityHash: sha(eligibilityText), reuseRightsUrl: { '@id': url }, reuseRightsQuote: storedQuote,
    reuseRightsLocator: locator, reuseAttribution: eligibility.attribution };
  const payload = { '@graph': [entity] };
  const payloadId = payloadHash(payload); const asset = `automated-${payloadId}`;
  await fs.writeFile(path.join(dir, `${asset}.jsonld`), `${JSON.stringify(payload, null, 2)}\n`);
  const quads = payload['@graph'].flatMap(triplesForEntity);
  await fs.writeFile(path.join(dir, `${asset}.receipt.json`), JSON.stringify({ contextGraphId: 'aipharmagent', sourceSlug: slug, payloadHash: payloadId, assetName: asset, triples: quads.length, candidates: 1, publicationStatus: STATUS, humanVerification: 'not-human-verified', shared: true, sharedAt: new Date().toISOString() }));
  if (variant === 'artifact-different') await fs.writeFile(path.join(dir, 'publication-original.pdf'), sourcePdf('Different synthetic artifact.'));
  if (variant === 'present-wrong-hash') await fs.writeFile(path.join(dir, 'publication-original.pdf'), original, { mode: 0o600 });
  if (variant === 'accounting-no-artifact') await fs.writeFile(path.join(dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: sha(sourceText), url, originalSha256: originalSha, originalChars: 1, historicalPayloadHashes: [payloadId] }));
  const request = async (method, route, body) => {
    if (method !== 'POST' || route !== '/api/query' || body.contextGraphId !== 'aipharmagent' || body.view !== 'shared-working-memory') throw new Error('unexpected remote operation');
    const rows = quads.filter(quad => body.sparql.includes(`<${quad.subject}>`)).map(quad => ({ s: quad.subject, p: quad.predicate, o: quad.object }));
    if (variant === 'swm') rows.push({ s: 'urn:synthetic:extra', p: 'urn:synthetic:extra', o: '"extra"' });
    return { results: { bindings: rows } };
  };
  return { dir, slug, url, sourceText, eligibility, eligibilityText, original, originalSha, excerptDir, excerptName, payload, payloadId, asset, request };
}

async function snapshotFiles(dir) {
  const result = {};
  for (const name of (await fs.readdir(dir)).sort()) {
    const stat = await fs.lstat(path.join(dir, name));
    result[name] = { mode: stat.mode & 0o777, sha256: sha(await fs.readFile(path.join(dir, name))) };
  }
  return result;
}

test('legacy OPQ hash/page derivation stays read-only until apply, then writes exactly two files', async t => {
  const inbox = await temporary(t);
  const f = await legacyOpqFolder(t, inbox);
  const before = await snapshotFiles(f.dir);
  const plan = await planLegacyAccounting({ inbox, request: f.request, excerptDir: f.excerptDir });
  assert.equal(plan.eligible, 1);
  assert.equal(plan.alreadyMigrated, 0);
  assert.equal(plan.blocked, 0);
  assert.equal(plan.records[0].derived, true);
  assert.deepEqual(await snapshotFiles(f.dir), before, 'dry run writes nothing');

  const backupRoot = await temporary(t);
  const applied = await applyLegacyAccounting({ inbox, request: f.request, backupRoot, excerptDir: f.excerptDir });
  assert.equal(applied.applied, 1);
  assert.equal(applied.appliedArtifacts, 1);
  assert.equal(applied.blocked, 0);
  const after = await snapshotFiles(f.dir);
  assert.deepEqual(Object.keys(after).filter(name => !before[name]).sort(), ['publication-accounting.json', 'publication-original.pdf']);
  for (const name of Object.keys(before)) assert.deepEqual(after[name], before[name], `unchanged ${name}`);
  assert.equal(after['publication-original.pdf'].mode, 0o600);
  assert.equal(after['publication-accounting.json'].mode, 0o600);
  assert.deepEqual(await fs.readFile(path.join(f.dir, 'publication-original.pdf')), f.original);
  const accounting = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-accounting.json'), 'utf8'));
  assert.deepEqual(accounting, { version: 1, sourceHash: sha(f.sourceText), url: f.url, originalSha256: f.originalSha, originalChars: applied.records[0].originalChars, historicalPayloadHashes: [f.payloadId] });
  // The source, eligibility, payload and receipt are byte-identical: reuseEligibilityHash is unchanged.
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json'), 'utf8')), f.eligibility);

  const manifest = JSON.parse(await fs.readFile(applied.manifest, 'utf8'));
  assert.equal((await fs.stat(applied.manifest)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.dirname(applied.manifest))).mode & 0o777, 0o700);
  assert.equal(manifest.records.length, 1);
  const entry = manifest.records[0];
  assert.deepEqual(entry.willCreate, { artifact: true, accounting: true });
  assert.equal(entry.artifactSource.endsWith(f.excerptName), true);
  assert.deepEqual(entry.preWriteFiles.map(file => file.name).sort(), Object.keys(before).sort());
  for (const file of entry.preWriteFiles) assert.equal(after[file.name].sha256, file.sha256, `preWrite hash ${file.name}`);

  const idempotent = await planLegacyAccounting({ inbox, request: f.request, excerptDir: f.excerptDir });
  assert.equal(idempotent.eligible, 0);
  assert.equal(idempotent.alreadyMigrated, 1);
  assert.equal(idempotent.blocked, 0);
  const rerun = await applyLegacyAccounting({ inbox, request: f.request, backupRoot, excerptDir: f.excerptDir });
  assert.equal(rerun.applied, 0);
  assert.equal(rerun.manifest, null);
  assert.deepEqual(await snapshotFiles(f.dir), after);

  // The real budget reader accepts the derived folder and counts its committed payload.
  const budget = await publishedCharsForOriginal(inbox, { url: f.url, originalSha256: f.originalSha },
    { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, f.request);
  assert.equal(budget.used, quote.length);
  assert.ok(budget.limit >= quote.length);

  // Rollback limited to the manifest-created files restores the pre-apply folder exactly.
  for (const name of ['publication-original.pdf', 'publication-accounting.json']) await fs.rm(path.join(f.dir, name));
  assert.deepEqual(await snapshotFiles(f.dir), before);
});

test('a residual unaccounted published folder still fails the budget gate after derived applies', async t => {
  const inbox = await temporary(t);
  const f = await legacyOpqFolder(t, inbox);
  const backupRoot = await temporary(t);
  await applyLegacyAccounting({ inbox, request: f.request, backupRoot, excerptDir: f.excerptDir });
  await record(t, inbox, 'residual');
  await assert.rejects(publishedCharsForOriginal(inbox, { url: f.url, originalSha256: f.originalSha },
    { currentDir: path.join(inbox, 'not-this-source'), currentAsset: 'none', currentHash: 'none' }, f.request),
  /Immutable publication accounting missing/);
});

test('legacy OPQ derivation rejects conflicting or ambiguous provenance without writing', async t => {
  const cases = [
    ['missing-embed', 'original-hash-ambiguous'],
    ['two-embeds', 'original-hash-ambiguous'],
    ['duplicate-hash-same-segment', 'original-hash-ambiguous'],
    ['conflict-hash-same-segment', 'original-hash-ambiguous'],
    ['missing-declaration-second', 'original-hash-ambiguous'],
    ['malformed-declaration-second', 'original-hash-ambiguous'],
    ['mixed-source-hash', 'eligibility-source-mismatch'],
    ['mixed-graph', 'eligibility-source-mismatch'],
    ['present-invalid-hash', 'original-unverified'],
    ['present-invalid-page', 'original-unverified'],
    ['present-wrong-hash', 'original-hash-mismatch'],
    ['stale-eligibility', 'eligibility-source-mismatch'],
    ['page-mismatch', 'original-page-invalid'],
    ['page-out-of-bounds', 'rights-page-out-of-bounds'],
    ['wrong-quote', 'permission-unverified'],
    ['privacy', 'privacy-screening-failed'],
    ['receipt', 'unexpected-migration-error'],
    ['swm', 'swm-mismatch'],
    ['artifact-different', 'original-artifact-mismatch'],
    ['accounting-no-artifact', 'original-artifact-missing'],
    ['no-excerpt', 'original-artifact-missing'],
    ['duplicate-excerpt', 'original-hash-ambiguous'],
    ['symlink-excerpt', 'state-unsafe'],
    ['oversize-excerpt', 'original-invalid'],
  ];
  for (const [variant, category] of cases) {
    const inbox = await temporary(t);
    const f = await legacyOpqFolder(t, inbox, 'legacy-opq', variant);
    const before = await snapshotFiles(f.dir);
    const plan = await planLegacyAccounting({ inbox, request: f.request, excerptDir: f.excerptDir });
    assert.equal(plan.eligible, 0, variant);
    assert.equal(plan.blocked, 1, variant);
    assert.equal(plan.blockedRecords[0].category, category, variant);
    assert.deepEqual(await snapshotFiles(f.dir), before, `${variant} dry run`);
    if (variant === 'artifact-different' || variant === 'accounting-no-artifact') {
      const backupRoot = await temporary(t);
      const applied = await applyLegacyAccounting({ inbox, request: f.request, backupRoot, excerptDir: f.excerptDir });
      assert.equal(applied.applied, 0, variant);
      assert.equal(applied.manifest, null, variant);
      assert.deepEqual(await snapshotFiles(f.dir), before, `${variant} apply`);
    }
  }
});

test('a partial derived apply resumes, never overwrites, and never treats a missing original as success', async t => {
  const inbox = await temporary(t);
  const f = await legacyOpqFolder(t, inbox);
  const backupRoot = await temporary(t);
  const plan = await planLegacyAccounting({ inbox, request: f.request, excerptDir: f.excerptDir });
  assert.equal(plan.eligible, 1);
  // Simulate a crash after the artifact copy but before accounting.
  await fs.copyFile(path.join(f.excerptDir, f.excerptName), path.join(f.dir, 'publication-original.pdf'));
  await fs.chmod(path.join(f.dir, 'publication-original.pdf'), 0o600);
  const resumed = await applyLegacyAccounting({ inbox, request: f.request, backupRoot, excerptDir: f.excerptDir });
  assert.equal(resumed.applied, 1);
  assert.equal(resumed.appliedArtifacts, 0);
  const manifest = JSON.parse(await fs.readFile(resumed.manifest, 'utf8'));
  assert.deepEqual(manifest.records[0].willCreate, { artifact: false, accounting: true });

  // A different artifact is never overwritten.
  const other = await temporary(t);
  const g = await legacyOpqFolder(t, other);
  await fs.writeFile(path.join(g.dir, 'publication-original.pdf'), sourcePdf('Different synthetic artifact.'));
  const blocked = await planLegacyAccounting({ inbox: other, request: g.request, excerptDir: g.excerptDir });
  assert.equal(blocked.eligible, 0);
  assert.equal(blocked.blockedRecords[0].category, 'original-artifact-mismatch');

  // The excerpt disappearing before apply aborts with no write at all.
  const third = await temporary(t);
  const h = await legacyOpqFolder(t, third);
  assert.equal((await planLegacyAccounting({ inbox: third, request: h.request, excerptDir: h.excerptDir })).eligible, 1);
  await fs.rm(path.join(h.excerptDir, h.excerptName));
  const aborted = await applyLegacyAccounting({ inbox: third, request: h.request, backupRoot: await temporary(t), excerptDir: h.excerptDir });
  assert.equal(aborted.applied, 0);
  assert.equal(aborted.manifest, null);
  await assert.rejects(fs.access(path.join(h.dir, 'publication-original.pdf')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(h.dir, 'publication-accounting.json')), { code: 'ENOENT' });
});

test('conflicting or duplicate embedded declarations cannot be bypassed by a matching accounting value', async t => {
  for (const variant of ['conflict-hash-same-segment', 'duplicate-hash-same-segment']) {
    const inbox = await temporary(t);
    const f = await legacyOpqFolder(t, inbox, 'legacy-opq', variant);
    const first = f.sourceText.match(/Original PDF SHA256: ([a-f0-9]{64})/)[1];
    await fs.copyFile(path.join(f.excerptDir, f.excerptName), path.join(f.dir, 'publication-original.pdf'));
    await fs.writeFile(path.join(f.dir, 'publication-accounting.json'), JSON.stringify({ version: 1, sourceHash: sha(f.sourceText), url: f.url, originalSha256: first, originalChars: 1, historicalPayloadHashes: [f.payloadId] }));
    await assert.rejects(publishedCharsForOriginal(inbox, { url: f.url, originalSha256: first },
      { currentDir: path.join(inbox, 'x'), currentAsset: 'none', currentHash: 'none' }, f.request),
    /Immutable publication accounting original mismatch/, variant);
  }
});

test('duplicate, conflicting, malformed or partially declared embedded hashes are refused downstream', async t => {
  const dir = await temporary(t);
  const bytes = sourcePdf('Synthetic embedded declaration fixture.');
  await fs.writeFile(path.join(dir, 'publication-original.pdf'), bytes);
  const url = 'https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guides_ITSS/ITSS_Syphilis_WEB_FR.pdf';
  const grant = 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.';
  const hashLine = `Original PDF SHA256: ${sha(bytes)}\n`;
  const page = `${hashLine}Original PDF page: 1/1\n${grant}\n`;
  const segment = quote => ({ sourceDocument: { '@id': url }, sourceQuote: quote, sourceHash: 'a'.repeat(64), pageNumber: 1 });
  const rights = { url, policy: 'INESSS-noncommercial-attribution', originalSha256: sha(bytes), pageNumber: 1, quote: grant };
  const graphs = [
    [segment(`${page}${hashLine}`)],
    [segment(`${page}Original PDF SHA256: ${'b'.repeat(64)}\n`)],
    [segment(`${page}Original PDF SHA256: not-a-hash\n`)],
    [segment(`${page}  Original PDF SHA256: ${'b'.repeat(64)}\n`)],
    [segment(page), segment(`Original PDF page: 1/1\n${grant}\n`)],
  ];
  for (const graph of graphs) {
    await assert.rejects(verifyResolvedRights({ dir, source: { '@graph': graph }, rights }), /Consistent original hash/);
  }
});
