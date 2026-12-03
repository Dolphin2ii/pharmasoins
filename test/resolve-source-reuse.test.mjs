import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolveSourceReuse, verifyResolvedRights, ReuseAcquisitionError, reuseFailureCategory, pdfMetadataIssue, originalTextChars, verifyOriginalArtifact, verifyOriginalPassages, decodeUtf8Chunks, derivePrivacyScreeningEvidence } from '../scripts/resolve-source-reuse.mjs';
import { INTAKE_PHI, phiScan } from '../scripts/curate.mjs';
import { PRIVACY_MATCHER, PRIVACY_EXCEPTION_REASON, PRIVACY_EXCEPTION_LABEL } from '../scripts/privacy-exceptions.mjs';
import { SOURCES } from '../scripts/opq-excerpts.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
async function fixture(t, url = SOURCES.delegation) {
  const inbox = await fs.mkdtemp('/tmp/opencode/source-reuse-');
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const dir = path.join(inbox, 'source'); await fs.mkdir(dir);
  const source = { '@graph': [{ sourceDocument: { '@id': url }, sourceHash: hash('original'), sourceQuote: 'Synthetic source', pageNumber: 1 }] };
  const save = async () => {
    const raw = JSON.stringify(source);
    await fs.writeFile(path.join(dir, 'source.jsonld'), raw);
    await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
  };
  await save();
  return { inbox, dir, source, save, slug: 'source' };
}
test('non-grant hosts stay blocked without acquisition; an exact INESSS notice can resolve', async t => {
  const blocked = await fixture(t, 'urn:pharmagent:asthme-boite-a-outil:doc');
  const before = await fs.readdir(blocked.dir);
  const result = await resolveSourceReuse({ ...blocked, stage: true, fetchOriginal: () => assert.fail('No compatible permission policy') });
  assert.equal(result.status, 'blocked'); assert.equal(result.shared, false);
  assert.deepEqual(await fs.readdir(blocked.dir), before);
  const url = 'https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guides_ITSS/ITSS_Syphilis_WEB_FR.pdf';
  const f = await fixture(t, url);
  const notice = 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.';
  const bytes = pdf(notice.replace('’', "'"));
  const original = Buffer.from(bytes); const index = original.indexOf(Buffer.from("d'en")); original[index + 1] = 0x92;
  f.source['@graph'][0].sourceHash = hash(original); await f.save();
  const resolved = await resolveSourceReuse({ ...f, fetchOriginal: async () => ({ url, bytes: original, originalSha256: hash(original), totalPages: 1 }), stage: true });
  assert.equal(resolved.status, 'resolved');
  assert.equal(JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json'))).policy, 'INESSS-noncommercial-attribution');
});
test('reacquisition refuses changed raw originals and metadata privacy flags without creating rights', async t => {
  const f = await fixture(t);
  for (const metadataBlocked of [false, true]) {
    await assert.rejects(resolveSourceReuse({ ...f, stage: true, fetchOriginal: async () => ({ url: SOURCES.delegation, originalSha256: hash('different'), metadataBlocked }) }), /mismatch|privacy/);
  }
  assert.deepEqual((await fs.readdir(f.dir)).sort(), ['intake.receipt.json', 'source.jsonld']);
});
test('forged local grant and altered PDF cannot establish original rights', async t => {
  const f = await fixture(t);
  const rights = { policy: 'OPQ-partial-reproduction', url: SOURCES.delegation, originalSha256: hash('original'), pageNumber: 1, quote: 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.' };
  await fs.writeFile(path.join(f.dir, 'publication-rights.txt'), rights.quote);
  await assert.rejects(verifyResolvedRights({ ...f, rights }), /ENOENT/);
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), '%PDF-forged local permission');
  await assert.rejects(verifyResolvedRights({ ...f, rights }), /hash mismatch/);
  rights.url = 'https://www.opq.org.evil.example/synthetic.pdf';
  await assert.rejects(verifyResolvedRights({ ...f, rights }), /Source-bound original/);
});
test('a line-wrapped patient name in an HTML original is a privacy refusal', async (t) => {
  const f = await fixture(t, 'https://www.opq.org/synthetic.html');
  const grant = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
  for (const phi of ['patient\nJean Tremblay', 'nom du patient\nDupont']) {
    const bytes = Buffer.from(`<html><body><p>${grant}</p><p>${phi}</p></body></html>`);
    f.source['@graph'][0].sourceHash = hash(bytes); await f.save();
    await fs.writeFile(path.join(f.dir, 'publication-original.html'), bytes);
    const rights = { policy: 'OPQ-partial-reproduction', url: 'https://www.opq.org/synthetic.html', originalSha256: hash(bytes), pageNumber: 1, quote: grant };
    await assert.rejects(verifyResolvedRights({ dir: f.dir, source: f.source, rights }), /privacy/i, phi);
  }
});

test('resolver rejects symlinks and inconsistent embedded original hashes', async t => {
  const f = await fixture(t);
  f.source['@graph'].push({ ...f.source['@graph'][0], sourceHash: hash('different') }); await f.save();
  await assert.rejects(resolveSourceReuse(f), /Consistent original hash/);
  const file = path.join(f.dir, 'source.jsonld'); await fs.rename(file, `${file}.old`); await fs.symlink(`${file}.old`, file);
  await assert.rejects(resolveSourceReuse(f), /ELOOP/);
});


test('only original-acquisition network failures are classified as retryable source refusals', async t => {
  const f = await fixture(t);
  const network = new TypeError('fetch failed');
  network.cause = { code: 'ECONNREFUSED' };
  await assert.rejects(resolveSourceReuse({ ...f, fetchOriginal: async () => { throw network; } }),
    error => error instanceof ReuseAcquisitionError && error.category === 'source-unavailable');
  await assert.rejects(resolveSourceReuse({ ...f, fetchOriginal: async () => { throw new Error('verification bug'); } }), /verification bug/);
  assert.equal(reuseFailureCategory(new ReuseAcquisitionError()), 'source-unavailable');
  assert.equal(reuseFailureCategory(new TypeError('fetch failed')), 'unexpected-reuse-error');
  assert.equal(reuseFailureCategory(new Error('Bounded rights conversion failed')), 'original-inspection-failed');
  assert.equal(reuseFailureCategory(new Error('Directory symlink refused')), 'state-unsafe');
  assert.equal(reuseFailureCategory(new Error('Invalid intake receipt')), 'receipt-integrity');
  assert.equal(reuseFailureCategory(new Error('Original PDF forbids copying')), 'original-copy-prohibited');
  assert.equal(reuseFailureCategory(new Error('Original PDF metadata privacy refusal')), 'privacy-screening-failed');
  assert.equal(reuseFailureCategory(new Error('Original PDF page metadata invalid')), 'original-inspection-failed');
  assert.equal(reuseFailureCategory(new Error('Original PDF copy permission unverified')), 'permission-unverified');
});

test('pdfinfo metadata separates a rights refusal, privacy signal and invalid page data from a tool failure', () => {
  const base = info => `Pages:          6\nEncrypted:      ${info}\nPage size:      595 x 842 pts\n`;
  assert.equal(pdfMetadataIssue(base('no')), null);
  assert.equal(pdfMetadataIssue(base('yes (print:yes copy:yes change:none addNotes:none)')), null);
  assert.equal(pdfMetadataIssue(base('yes (print:yes copy:no change:none addNotes:none)')), 'copy-prohibited');
  // Missing copy allowance stays unverified; an explicit copy:no is a rights refusal, never an implicit grant.
  assert.equal(pdfMetadataIssue(base('yes (print:yes change:none)')), 'copy-unverified');
  assert.equal(pdfMetadataIssue(`Pages:          0\nEncrypted:      no\n`), 'invalid');
  assert.equal(pdfMetadataIssue(`Pages:          6\n`), 'invalid');
  assert.equal(pdfMetadataIssue(`Pages:          6\nEncrypted:      no\nTitle:          Patient Tremblay\n`), 'privacy');
  // A plaintext PDF whose metadata merely contains the text "copy:no" is not an encryption refusal.
  assert.equal(pdfMetadataIssue(`Pages:          6\nEncrypted:      no\nSubject:        copy:no\n`), null);
  // Untrusted metadata cannot spoof a copy prohibition when the encrypted permission field allows copying.
  assert.equal(pdfMetadataIssue(`Pages:          6\nEncrypted:      yes (print:yes copy:yes change:none addNotes:none)\nSubject:        copy:no\n`), null);
});

function pdf(text) {
  const stream = `BT /F1 10 Tf 20 700 Td ${text.split('\n').map((line, index) => `${index ? '0 -14 Td ' : ''}(${line}) Tj`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`];
  let value = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(value, 'latin1')); value += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const start = Buffer.byteLength(value, 'latin1');
  value += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(value, 'latin1');
}
test('same-hash original grants are extracted, staged without changing source, and independently reparsed', async t => {
  const f = await fixture(t);
  const bytes = pdf('La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.'.replace('’', "'"));
  // WinAnsi apostrophe 0x92 retains the exact OPQ typographic permission.
  const original = Buffer.from(bytes); const index = original.indexOf(Buffer.from("d'en")); original[index + 1] = 0x92;
  f.source['@graph'][0].sourceHash = hash(original); await f.save();
  const before = await fs.readFile(path.join(f.dir, 'source.jsonld'));
  const fetchOriginal = async () => ({ url: SOURCES.delegation, bytes: original, originalSha256: hash(original), totalPages: 1 });
  assert.equal((await resolveSourceReuse({ ...f, fetchOriginal })).status, 'resolved');
  await assert.rejects(fs.stat(path.join(f.dir, 'publication-original.pdf')), { code: 'ENOENT' });
  assert.equal((await resolveSourceReuse({ ...f, fetchOriginal, stage: true })).status, 'resolved');
  assert.deepEqual(await fs.readFile(path.join(f.dir, 'source.jsonld')), before);
  const record = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json')));
  assert.equal(await verifyResolvedRights({ ...f, rights: record.rightsEvidence }), hash(original));
  assert.equal((await resolveSourceReuse({ ...f, stage: true, fetchOriginal: () => assert.fail('Existing record preserved') })).status, 'blocked');
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), pdf('No permission.'));
  await assert.rejects(verifyResolvedRights({ ...f, rights: record.rightsEvidence }), /hash mismatch/);
});

test('wrapped INESSS notices preserve raw quotations and require explicit matching policy', async t => {
  const url = 'https://www.inesss.qc.ca/synthetic.pdf';
  for (const notice of [
    'Toute reproduction totale ou partielle de ce document est autorisée, à condition que la source soit mentionnée.',
    "Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d'en mentionner la source.",
    'This document may be reproduced in whole or in part for noncommercial purposes, provided the source is mentioned.',
    'Any reproduction of this document in whole or in part for non-commercial use is permitted on condition that the source is mentioned.',
    'This document may be reproduced in whole or in part for non-commercial purposes, provided the source is acknowledged.',
    'This document may be reproduced, in whole or in part, for non-commercial purposes is permitted, provided the source is cited.',
  ]) {
    const f = await fixture(t, url);
    const bytes = pdf(notice.replace('document ', 'document\n'));
    f.source['@graph'][0].sourceHash = hash(bytes); await f.save();
    const fetchOriginal = async () => ({ url, bytes, originalSha256: hash(bytes), totalPages: 1000 });
    assert.equal((await resolveSourceReuse({ ...f, fetchOriginal, stage: true })).status, 'resolved');
    const { rightsEvidence: rights } = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json')));
    assert.match(rights.quote, /document\n/);
    assert.equal(await verifyResolvedRights({ ...f, rights }), hash(bytes));
    await assert.rejects(verifyResolvedRights({ ...f, rights: { ...rights, quote: rights.quote.replace(/\s+/g, ' ') } }), /Exact original/);
    await assert.rejects(verifyResolvedRights({ ...f, rights: { ...rights, policy: undefined } }), /Source-bound/);
    await assert.rejects(verifyResolvedRights({ ...f, rights: { ...rights, policy: 'OPQ-partial-reproduction' } }), /Source-bound/);
    const other = rights.policy === 'INESSS-attribution' ? 'INESSS-noncommercial-attribution' : 'INESSS-attribution';
    await assert.rejects(verifyResolvedRights({ ...f, rights: { ...rights, policy: other } }), /Exact original/);
  }
});

test('missing and modified notices stop at real page count without staging', async t => {
  for (const text of ['No reproduction permission.', 'Toute reproduction totale ou partielle de ce document est autorisée, à condition que la source soit mentionnée et autorisation obtenue.']) {
    const f = await fixture(t, 'https://www.inesss.qc.ca/synthetic.pdf');
    const bytes = pdf(text); f.source['@graph'][0].sourceHash = hash(bytes); await f.save();
    const result = await resolveSourceReuse({ ...f, stage: true, fetchOriginal: async url => ({ url, bytes, originalSha256: hash(bytes), totalPages: 1000 }) });
    assert.equal(result.status, 'blocked');
    assert.deepEqual((await fs.readdir(f.dir)).sort(), ['intake.receipt.json', 'source.jsonld']);
  }
});

test('only exact HTTPS source hosts are acquired or independently accepted', async t => {
  for (const url of [
    'http://www.inesss.qc.ca/synthetic.pdf', 'https://www.inesss.qc.ca:443/synthetic.pdf',
    'https://user@www.inesss.qc.ca/synthetic.pdf', 'https://www.inesss.qc.ca.evil.test/synthetic.pdf',
    'https://sub.inesss.qc.ca/synthetic.pdf', 'https://sub.opq.org/synthetic.html',
    'https://www.opq.org/synthetic.pdf?download=1', 'file:///www.opq.org/synthetic.pdf',
  ]) {
    const f = await fixture(t, url);
    assert.equal((await resolveSourceReuse({ ...f, fetchOriginal: () => assert.fail('Forbidden acquisition') })).status, 'blocked');
    await assert.rejects(verifyResolvedRights({ ...f, rights: { url, policy: 'INESSS-attribution' } }), /Source-bound/);
  }
});

test('legacy OPQ policy inference still requires exact original permission', async t => {
  const f = await fixture(t);
  const bytes = pdf("La reproduction partielle de ce document est autorisée à condition d'en mentionner la source.");
  f.source['@graph'][0].sourceHash = hash(bytes); await f.save();
  await resolveSourceReuse({ ...f, stage: true, fetchOriginal: async url => ({ url, bytes, originalSha256: hash(bytes) }) });
  const { rightsEvidence: rights } = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json')));
  delete rights.policy;
  assert.equal(await verifyResolvedRights({ ...f, rights }), hash(bytes));
  await assert.rejects(verifyResolvedRights({ ...f, rights: { ...rights, quote: 'Forged permission' } }), /Exact original/);
});

test('binary digit noise in PDF streams does not count as patient data; real page identifiers still block', async t => {
  const f = await fixture(t);
  const notice = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.'.replace('’', "'");
  const bytes = pdf(notice);
  // Uncompressed object comments are exactly where the old raw-byte scan saw "494 494 494".
  const original = Buffer.concat([Buffer.from(bytes.subarray(0, 9)), Buffer.from('% 494 494 494\n'), bytes.subarray(9)]);
  const typographic = Buffer.from(original); const index = typographic.indexOf(Buffer.from("d'en")); typographic[index + 1] = 0x92;
  f.source['@graph'][0].sourceHash = hash(typographic); await f.save();
  const result = await resolveSourceReuse({ ...f, stage: true, fetchOriginal: async () => ({ url: SOURCES.delegation, bytes: typographic, originalSha256: hash(typographic) }) });
  assert.equal(result.status, 'resolved');
  assert.equal(JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json'))).originalChars > 0, true);
  const other = await fixture(t);
  const patient = pdf(`${notice.replace('’', "'")}\nPatient: Tremblay`);
  other.source['@graph'][0].sourceHash = hash(patient); await other.save();
  await assert.rejects(resolveSourceReuse({ ...other, stage: true, fetchOriginal: async () => ({ url: SOURCES.delegation, bytes: patient, originalSha256: hash(patient) }) }), /privacy/);
});


test('chunked UTF-8 decoding is deterministic at every split position', () => {
  const text = 'AéB — ‘x’ 漢字\f';
  const bytes = Buffer.from(text, 'utf8');
  assert.equal(decodeUtf8Chunks([bytes]), text);
  for (let index = 1; index < bytes.length; index++) {
    const decoded = decodeUtf8Chunks([bytes.subarray(0, index), bytes.subarray(index)]);
    assert.equal(decoded, text, `split at byte ${index}`);
    assert.equal(decoded.includes('\uFFFD'), false);
  }
  assert.equal(decodeUtf8Chunks(Array.from(bytes, (_, index) => bytes.subarray(index, index + 1))), text);
});

async function fakePdfTools(t) {
  const bin = await fs.mkdtemp('/tmp/opencode/fake-pdftools-');
  t.after(() => fs.rm(bin, { recursive: true, force: true }));
  // Emit a multi-byte character split across two pipe writes; the retired per-chunk decoder
  // would replace it with U+FFFD and change the measured length.
  await fs.writeFile(path.join(bin, 'pdftotext'), `#!/bin/sh
if [ "$1" = "-f" ]; then printf 'A\\303'; sleep 0.05; printf '\\251B'; else printf 'A\\303'; sleep 0.05; printf '\\251B\\f'; fi
`, { mode: 0o755 });
  await fs.writeFile(path.join(bin, 'pdfinfo'), `#!/bin/sh
printf 'Pages: 1\\nEncrypted: no\\n'
`, { mode: 0o755 });
  return bin;
}

test('PDF measurement is deterministic across chunk boundaries and processes; stored sizes are upper bounds', async t => {
  const bin = await fakePdfTools(t);
  const dir = await fs.mkdtemp('/tmp/opencode/chunked-original-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bytes = Buffer.from('%PDF-1.4 synthetic chunked fixture');
  await fs.writeFile(path.join(dir, 'publication-original.pdf'), bytes);
  const expected = Buffer.from('AéB\f', 'utf8').toString('utf8').length;
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => { process.env.PATH = before; });

  assert.equal(await originalTextChars({ dir }), expected);
  for (let index = 0; index < 5; index++) assert.equal(await originalTextChars({ dir }), expected);
  assert.equal(await verifyOriginalArtifact({ dir, originalSha256: hash(bytes), originalChars: expected + 2 }), expected);
  await assert.rejects(verifyOriginalArtifact({ dir, originalSha256: hash(bytes), originalChars: expected - 1 }), /size mismatch/);
  await assert.rejects(verifyOriginalArtifact({ dir, originalSha256: hash('other'), originalChars: expected }), /identity or size mismatch/);

  const rights = { url: 'https://www.opq.org/synthetic.pdf', originalSha256: hash(bytes) };
  assert.equal(await verifyOriginalPassages({ dir, rights, passages: [{ sourceDocument: rights.url, sourceQuote: 'AéB', pageNumber: 1 }] }), 1);
  await assert.rejects(verifyOriginalPassages({ dir, rights, passages: [{ sourceDocument: rights.url, sourceQuote: 'AéC', pageNumber: 1 }] }), /not supported/);

  const moduleUrl = pathToFileURL(path.resolve('scripts/resolve-source-reuse.mjs')).href;
  const code = `import { originalTextChars } from ${JSON.stringify(moduleUrl)}; console.log(await originalTextChars({ dir: ${JSON.stringify(dir)} }));`;
  const lengths = [];
  for (let index = 0; index < 5; index++) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, PATH: `${bin}:${before}` }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr.slice(0, 200));
    lengths.push(Number(child.stdout.trim()));
  }
  assert.deepEqual([...new Set(lengths)], [expected], 'cross-process measurement is identical');
});

async function modePdfTools(t, { layout, plain }) {
  const bin = await fs.mkdtemp('/tmp/opencode/mode-pdftools-');
  t.after(() => fs.rm(bin, { recursive: true, force: true }));
  const encoded = value => Buffer.from(value, 'utf8').toString('base64');
  // -layout is the OPQ/verification extraction; default order is what intake stores and quotes.
  await fs.writeFile(path.join(bin, 'pdftotext'), `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "-layout" ]; then echo ${encoded(layout)} | base64 -d; printf '\\f'; exit 0; fi
done
echo ${encoded(plain)} | base64 -d
printf '\\f'
`, { mode: 0o755 });
  await fs.writeFile(path.join(bin, 'pdfinfo'), `#!/bin/sh
printf 'Pages: 1\\nEncrypted: no\\n'
`, { mode: 0o755 });
  return bin;
}

test('passages verify against either deterministic page extraction, still without normalization', async t => {
  const quote = 'La reproduction intégrale est autorisée avec mention de la source.';
  const plain = `Entête\n${quote}\nAnnexe B\n`;
  const layout = 'Entête\nLa reproduction intégrale est autorisée\nAnnexe B — données\n avec mention de la source.\n';
  const bin = await modePdfTools(t, { layout, plain });
  const dir = await fs.mkdtemp('/tmp/opencode/mode-original-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bytes = Buffer.from('%PDF-1.4 synthetic two-column fixture');
  await fs.writeFile(path.join(dir, 'publication-original.pdf'), bytes);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => { process.env.PATH = before; });

  const rights = { url: 'https://www.opq.org/synthetic.pdf', originalSha256: hash(bytes) };
  const passage = (sourceQuote, pageNumber = 1) => [{ sourceDocument: rights.url, sourceQuote, pageNumber }];
  assert.equal(await verifyOriginalPassages({ dir, rights, passages: passage(quote) }), 1);
  assert.equal(await originalTextChars({ dir }), layout.length + 1, 'measurement stays on the -layout extraction plus its page separator');
  // Same quote with one inserted space and one changed word must still be refused.
  await assert.rejects(verifyOriginalPassages({ dir, rights, passages: passage(quote.replace('avec mention', 'avec  mention')) }), /not supported/);
  await assert.rejects(verifyOriginalPassages({ dir, rights, passages: passage(quote.replace('autorisée', 'permise')) }), /not supported/);
  await assert.rejects(verifyOriginalPassages({ dir, rights, passages: passage(quote, 2) }), /not bound/);
});

test('a grant found only in the intake extraction is accepted; page privacy refusal is classified', async t => {
  const grant = 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.';
  const url = 'https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guides_ITSS/ITSS_Syphilis_WEB_FR.pdf';
  const layout = 'Page de droits\nToute reproduction totale ou partielle de ce document\nAnnexe C — glossaire\n à des fins non commerciales est autorisée, à condition d’en mentionner la source.\n';
  const plain = `Page de droits\n${grant}\n`;
  const bin = await modePdfTools(t, { layout, plain });
  const dir = await fs.mkdtemp('/tmp/opencode/mode-grant-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bytes = Buffer.from('%PDF-1.4 synthetic grant fixture');
  await fs.writeFile(path.join(dir, 'publication-original.pdf'), bytes);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => { process.env.PATH = before; });

  const source = { '@graph': [{ sourceDocument: { '@id': url }, sourceHash: hash(bytes), sourceQuote: 'Synthetic source', pageNumber: 1 }] };
  const rights = { url, policy: 'INESSS-noncommercial-attribution', originalSha256: hash(bytes), pageNumber: 1, quote: grant };
  assert.equal(await verifyResolvedRights({ dir, source, rights }), hash(bytes));
  // A longer excerpt containing the grant is not the exact grant sentence: refused, never trimmed.
  await assert.rejects(verifyResolvedRights({ dir, source, rights: { ...rights, quote: `Contexte. ${grant} Contexte.` } }), /Exact original permission required/);

  // A rights page that trips the privacy matcher is reported as a privacy refusal, not a permission gap.
  const privateBin = await modePdfTools(t, { layout: `${layout}Patient Exemple\n`, plain: `${plain}Patient Exemple\n` });
  process.env.PATH = `${privateBin}:${before}`;
  const error = await verifyResolvedRights({ dir, source, rights }).then(() => null, caught => caught);
  assert.equal(error?.message, 'Rights page privacy refusal');
  assert.equal(reuseFailureCategory(error), 'privacy-screening-failed');
});

test('both page extractions are privacy-screened before either can support a grant or passage', async t => {
  const grant = 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.';
  const url = 'https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guides_ITSS/ITSS_Syphilis_WEB_FR.pdf';
  const clean = `Page de droits\n${grant}\n`;
  const dirty = `Page de droits\n${grant}\nPatient Exemple\n`;
  const originalPath = process.env.PATH;
  t.after(() => { process.env.PATH = originalPath; });
  // A privacy hit in either deterministic rendering must refuse, whether or not the other
  // rendering carries the exact grant: no extraction order is a safe laundering path.
  for (const [layout, plain] of [[clean, dirty], [dirty, clean]]) {
    const bin = await modePdfTools(t, { layout, plain });
    const dir = await fs.mkdtemp('/tmp/opencode/mode-asymmetric-privacy-');
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const bytes = Buffer.from('%PDF-1.4 synthetic asymmetric privacy fixture');
    await fs.writeFile(path.join(dir, 'publication-original.pdf'), bytes);
    process.env.PATH = `${bin}:${originalPath}`;
    const source = { '@graph': [{ sourceDocument: { '@id': url }, sourceHash: hash(bytes), sourceQuote: 'Synthetic source', pageNumber: 1 }] };
    const rights = { url, policy: 'INESSS-noncommercial-attribution', originalSha256: hash(bytes), pageNumber: 1, quote: grant };
    const error = await verifyResolvedRights({ dir, source, rights }).then(() => null, caught => caught);
    assert.equal(error?.message, 'Rights page privacy refusal');
    assert.equal(reuseFailureCategory(error), 'privacy-screening-failed');
    // The passage path consults the same renderings, so it refuses before accepting the quote.
    await assert.rejects(verifyOriginalPassages({ dir, rights: { url, originalSha256: hash(bytes) }, passages: [{ sourceDocument: url, sourceQuote: grant, pageNumber: 1 }] }), /privacy/);
    // Grant discovery screens both renderings before it may stage an eligibility record.
    const f = await fixture(t, url);
    f.source['@graph'][0].sourceHash = hash(bytes); await f.save();
    const before = await fs.readdir(f.dir);
    await assert.rejects(resolveSourceReuse({ ...f, stage: true, fetchOriginal: async () => ({ url, bytes, originalSha256: hash(bytes) }) }), /privacy/);
    assert.deepEqual(await fs.readdir(f.dir), before);
  }
});

// --- hash-bound layout-column screening exception -------------------------------------------
const COLUMN_URL = 'https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guides_ITSS/ITSS_Syphilis_WEB_FR.pdf';
const COLUMN_GRANT = 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.';
const pad = (length) => ' '.repeat(length);

async function columnFolder(t, { layout, plain, pdfBytes = '%PDF-1.4 synthetic column fixture' }) {
  const dir = await fs.mkdtemp('/tmp/opencode/column-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const slug = path.basename(dir);
  const bytes = Buffer.from(pdfBytes);
  const source = { '@graph': [{ sourceDocument: { '@id': COLUMN_URL }, sourceHash: hash(bytes), sourceQuote: 'Synthetic source', pageNumber: 1 }] };
  const save = async () => {
    const raw = JSON.stringify(source);
    await fs.writeFile(path.join(dir, `${slug}.jsonld`), raw);
    await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: hash(raw) }));
    return raw;
  };
  const raw = await save();
  await fs.writeFile(path.join(dir, 'publication-original.pdf'), bytes);
  const rightsEvidence = { policy: 'INESSS-noncommercial-attribution', url: COLUMN_URL, quote: COLUMN_GRANT, pageNumber: 1, originalSha256: hash(bytes), locator: 'Original PDF page 1; reproduction notice' };
  await fs.writeFile(path.join(dir, 'publication-eligibility.json'), JSON.stringify({ version: 1, sourceHash: hash(raw), authoritativeOriginal: true, permission: 'permitted', policy: 'INESSS-noncommercial-attribution', sourceUrls: [COLUMN_URL], rightsEvidence, attribution: `Institut national d’excellence en santé et en services sociaux. ${COLUMN_URL}` }));
  const bin = await modePdfTools(t, { layout, plain });
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => { process.env.PATH = before; });
  return { dir, slug, bytes, source, save, rights: { ...rightsEvidence } };
}

async function rewriteEligibility(dir, mutate) {
  const file = path.join(dir, 'publication-eligibility.json');
  const eligibility = JSON.parse(await fs.readFile(file, 'utf8'));
  mutate(eligibility);
  await fs.writeFile(file, JSON.stringify(eligibility));
}

test('layout-column geometry is evidence only and never authorizes screening', async t => {
  const layout = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}RÉVISION\n`;
  const plain = `Page de droits\n${COLUMN_GRANT}\nDécision patient du guide\nRévision de la notice\n`;
  const f = await columnFolder(t, { layout, plain });
  // The shared matcher is unchanged; only the screening decision is narrowly bound.
  assert.equal(INTAKE_PHI.test(layout), true);
  const scan = phiScan(layout);
  assert.equal(scan.identifiers, 0);
  assert.equal(scan.names.length, 1);
  assert.equal(scan.names[0].separatorIsPad, true);
  const record = await derivePrivacyScreeningEvidence({ dir: f.dir });
  assert.deepEqual(Object.keys(record).sort(), ['authorized', 'label', 'matchFingerprint', 'matchLength', 'matchStart', 'matcher', 'originalSha256', 'pageNumber', 'pageTextSha256', 'reason', 'rendering', 'status']);
  assert.equal(record.status, 'evidence-only');
  assert.equal(record.authorized, false);
  assert.equal(record.rendering, 'layout');
  assert.equal(record.reason, PRIVACY_EXCEPTION_REASON);
  assert.equal(record.label, 'automatically curated; not human verified');
  assert.equal(record.originalSha256, hash(f.bytes));

  // A bare geometry record is not clearance, whether passed as a file-like option or not.
  await assert.rejects(verifyResolvedRights({ dir: f.dir, source: f.source, rights: f.rights }), /privacy/);
  await assert.rejects(verifyResolvedRights({ dir: f.dir, source: f.source, rights: f.rights, exceptions: [record] }), /privacy/);
  const passages = [{ sourceDocument: COLUMN_URL, sourceQuote: 'Décision patient du guide', pageNumber: 1 }];
  await assert.rejects(verifyOriginalPassages({ dir: f.dir, rights: { url: COLUMN_URL, originalSha256: hash(f.bytes) }, passages }), /privacy/);
  await assert.rejects(verifyOriginalPassages({ dir: f.dir, rights: { url: COLUMN_URL, originalSha256: hash(f.bytes) }, passages, exceptions: [record] }), /privacy/);

  // A surname-shaped adjacent-column token gains no authorization from geometry either.
  const surnameLayout = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}Tremblay\n`;
  const surnamePlain = `Page de droits\n${COLUMN_GRANT}\nDécision patient du guide\nTremblay, Québec\n`;
  const surname = await columnFolder(t, { layout: surnameLayout, plain: surnamePlain });
  assert.equal(INTAKE_PHI.test(surnameLayout), true);
  assert.equal(phiScan(surnameLayout).names[0].separatorIsPad, true);
  const surnameRecord = await derivePrivacyScreeningEvidence({ dir: surname.dir });
  assert.equal(surnameRecord.status, 'evidence-only');
  assert.equal(surnameRecord.authorized, false);
  await assert.rejects(verifyResolvedRights({ dir: surname.dir, source: surname.source, rights: surname.rights, exceptions: [surnameRecord] }), /privacy/);

  // A fresh grant-discovery folder refuses and stages no eligibility record.
  const fresh = await fixture(t, COLUMN_URL);
  fresh.source['@graph'][0].sourceHash = hash(f.bytes); await fresh.save();
  const before = await fs.readdir(fresh.dir);
  await assert.rejects(resolveSourceReuse({ ...fresh, stage: true, fetchOriginal: async () => ({ url: COLUMN_URL, bytes: f.bytes, originalSha256: hash(f.bytes) }) }), /privacy/);
  assert.deepEqual(await fs.readdir(fresh.dir), before);

  // A changed original file never yields evidence.
  await fs.writeFile(path.join(f.dir, 'publication-original.pdf'), Buffer.from('%PDF-1.4 tampered'));
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: f.dir }), /hash mismatch/);
});

test('newline, CRLF and tab separators are not layout column pads', async t => {
  const plain = `Page de droits\n${COLUMN_GRANT}\nDécision patient du guide\nRévision de la notice\n`;
  for (const separator of ['\n', '\r\n', ' \n', '  \r\n', '\t', ' \t ']) {
    const layout = `Page de droits\n${COLUMN_GRANT}\nDécision patient${separator}RÉVISION\n`;
    const scan = phiScan(layout);
    assert.equal(scan.names.length, 1, JSON.stringify(separator));
    assert.equal(scan.names[0].separatorIsPad, false, JSON.stringify(separator));
    const f = await columnFolder(t, { layout, plain });
    await assert.rejects(derivePrivacyScreeningEvidence({ dir: f.dir }), /column pad/, JSON.stringify(separator));
  }
  // Two or more literal same-line spaces remain geometry evidence, never authorization.
  const sameLine = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(2)}RÉVISION\n`;
  assert.equal(phiScan(sameLine).names[0].separatorIsPad, true);
});

test('the reading-order rendering is never excused, so a real adjacency cannot launder', async t => {
  const layout = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}Révision\n`;
  const plain = `Page de droits\n${COLUMN_GRANT}\nDécision patient Révision\n`;
  const f = await columnFolder(t, { layout, plain });
  assert.equal(phiScan(layout).names[0].separatorIsPad, true);
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: f.dir }), /Reading-order/);
  await assert.rejects(verifyResolvedRights({ dir: f.dir, source: f.source, rights: f.rights }), /privacy/);
});

test('a single-space layout match, a second name or any identifier is not excusable', async t => {
  const single = `Page de droits\n${COLUMN_GRANT}\nDécision patient Révision\n`;
  const plain = `Page de droits\n${COLUMN_GRANT}\nDécision patient du guide\nRévision de la notice\n`;
  const f = await columnFolder(t, { layout: single, plain });
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: f.dir }), /column pad/);
  assert.equal(phiScan(single).names[0].separatorIsPad, false);

  const padded = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}RÉVISION\n`;
  const second = `${padded}Patient Exemple\n`;
  const g = await columnFolder(t, { layout: second, plain });
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: g.dir }), /Exactly one/);
  assert.equal(phiScan(second).names.length, 2);

  const identifier = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}Révision\nRAMQ 123456789\n`;
  const h = await columnFolder(t, { layout: identifier, plain });
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: h.dir }), /Identifier/);
  assert.equal(phiScan(identifier).identifiers, 1);
});

test('evidence derivation rejects a contradictory source hash or an unverified grant', async t => {
  const layout = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}RÉVISION\n`;
  const plain = `Page de droits\n${COLUMN_GRANT}\nDécision patient du guide\nRévision de la notice\n`;

  // Contradictory source graph hash: artifact and eligibility agree, the receipt-bound source does not.
  const a = await columnFolder(t, { layout, plain });
  a.source['@graph'][0].sourceHash = hash('different');
  const rawA = await a.save();
  await rewriteEligibility(a.dir, (eligibility) => { eligibility.sourceHash = hash(rawA); });
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: a.dir }), /Original rights hash mismatch/);

  // A contradictory embedded declaration is rejected the same way.
  const b = await columnFolder(t, { layout, plain });
  b.source['@graph'][0].sourceQuote = `Original PDF SHA256: ${'a'.repeat(64)}`;
  const rawB = await b.save();
  await rewriteEligibility(b.dir, (eligibility) => { eligibility.sourceHash = hash(rawB); });
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: b.dir }), /Original rights hash mismatch/);

  // The stored grant must be exact; geometry cannot substitute for it.
  const c = await columnFolder(t, { layout, plain });
  await rewriteEligibility(c.dir, (eligibility) => { eligibility.rightsEvidence.quote = 'Forged permission.'; });
  await assert.rejects(derivePrivacyScreeningEvidence({ dir: c.dir }), /Exact original permission required/);
});

test('a changed extraction with unchanged PDF bytes cannot change the privacy outcome', async t => {
  const layout = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}Révision\n`;
  const plain = `Page de droits\n${COLUMN_GRANT}\nDécision patient du guide\nRévision de la notice\n`;
  const f = await columnFolder(t, { layout, plain });
  const record = await derivePrivacyScreeningEvidence({ dir: f.dir });
  const current = process.env.PATH;
  const drifted = await modePdfTools(t, { layout: `${layout} `, plain });
  process.env.PATH = `${drifted}:${current}`;
  await assert.rejects(verifyResolvedRights({ dir: f.dir, source: f.source, rights: f.rights, exceptions: [record] }), /privacy/);
});

test('privacy-screening derive prints hash-only evidence; apply refuses and creates nothing', async t => {
  const layout = `Page de droits\n${COLUMN_GRANT}\nDécision patient${pad(34)}RÉVISION\n`;
  const plain = `Page de droits\n${COLUMN_GRANT}\nDécision patient du guide\nRévision de la notice\n`;
  const f = await columnFolder(t, { layout, plain });
  const derived = spawnSync(process.execPath, ['scripts/privacy-screening.mjs', 'derive', f.slug], {
    cwd: process.cwd(), env: { ...process.env, AIPHARM_INBOX: path.dirname(f.dir) }, encoding: 'utf8',
  });
  assert.equal(derived.status, 0, derived.stderr.slice(0, 200));
  const evidence = JSON.parse(derived.stdout);
  assert.equal(evidence.status, 'evidence-only');
  assert.equal(evidence.authorized, false);
  assert.equal(evidence.originalSha256, hash(f.bytes));
  assert.equal(derived.stdout.includes('RÉVISION'), false);
  assert.equal(derived.stdout.includes(COLUMN_GRANT), false);

  const inbox = await fs.mkdtemp('/tmp/opencode/privacy-apply-');
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  await fs.mkdir(path.join(inbox, 'source'));
  await fs.writeFile(path.join(inbox, 'source', 'sentinel'), 'unchanged');
  const target = path.resolve('data/privacy-screening-exceptions.json');
  const before = await fs.stat(target).catch(() => null);
  const applied = spawnSync(process.execPath, ['scripts/privacy-screening.mjs', 'apply', 'source'], {
    cwd: process.cwd(), env: { ...process.env, AIPHARM_INBOX: inbox }, encoding: 'utf8',
  });
  assert.equal(applied.status, 1);
  assert.match(`${applied.stdout}${applied.stderr}`, /adjudication is unavailable/i);
  assert.deepEqual(await fs.readdir(path.join(inbox, 'source')), ['sentinel']);
  assert.equal(await fs.readFile(path.join(inbox, 'source', 'sentinel'), 'utf8'), 'unchanged');
  const after = await fs.stat(target).catch(() => null);
  assert.equal(after?.mtimeMs, before?.mtimeMs);
  assert.equal(after?.size, before?.size);
});
