import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { resolveOpqSource } from '../scripts/resolve-opq-source.mjs';
const hash = (value) => createHash('sha256').update(value).digest('hex');
function pdf(text) {
  const stream = `BT /F1 10 Tf 20 700 Td ${text.split('\n').map((line, index) => `${index ? '0 -14 Td ' : ''}(${line}) Tj`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`];
  let value = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(value, 'latin1')); value += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const start = Buffer.byteLength(value, 'latin1');
  value += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const bytes = Buffer.from(value, 'latin1');
  const at = bytes.indexOf(Buffer.from("d'en")); if (at >= 0) bytes[at + 1] = 0x92;
  return bytes;
}
const original = { url: 'https://www.opq.org/wp-content/uploads/2022/08/Guide_delegation_VF.pdf', originalSha256: 'a'.repeat(64), totalPages: 6, metadataBlocked: false };
test('bounded authoritative resolution preserves original pages and private intake', async () => {
  let call;
  const result = await resolveOpqSource({ id: 'delegation', pages: [5, 2], fetchOriginal: async () => original, readPage: async (_o, p) => `Synthetic authoritative page ${p} with sufficient source text.`, intake: async (input, options) => { call = { input, options }; return { shared: false }; } });
  assert.equal(result.shared, false);
  assert.equal(call.options.dryRun, true);
  const pages = call.input.text.split('\f');
  assert.equal(pages.length, 5);
  assert.match(pages[1], /Original PDF page: 2\/6/);
  assert.match(pages[4], /Original PDF page: 5\/6/);
  assert.match(pages[1], new RegExp(original.originalSha256));
});
test('resolution refuses excessive pages, private metadata and missing original pages', async () => {
  await assert.rejects(resolveOpqSource({ pages: Array(11).fill(1), fetchOriginal: () => assert.fail() }));
  await assert.rejects(resolveOpqSource({ pages: [2], fetchOriginal: async () => ({ ...original, metadataBlocked: true }) }), /privacy/);
  await assert.rejects(resolveOpqSource({ pages: [7], fetchOriginal: async () => original, readPage: async () => 'Source text' }), /page/);
});
test('staged explicit permission yields source-bound reuse record without overwriting existing decisions', async t => {
  const dir = await fs.mkdtemp('/tmp/opencode/opq-resolution-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const jsonldPath = path.join(dir, 'source.jsonld');
  const permission = 'La reproduction partielle de ce document est autorisée\nà condition d’en mentionner la source.';
  const bytes = pdf(permission.replace(/’/g, "'"));
  const localOriginal = { ...original, originalSha256: hash(bytes), bytes };
  const options = { id: 'delegation', pages: [2], stage: true, fetchOriginal: async () => localOriginal, readPage: async () => permission, intake: async () => {
    await fs.writeFile(jsonldPath, JSON.stringify({ '@graph': [{ sourceQuote: permission, pageNumber: 2 }] }));
    return { jsonldPath, status: 'written', shared: false, layer: 'working-memory' };
  } };
  await resolveOpqSource(options);
  const recordPath = path.join(dir, 'publication-eligibility.json');
  const record = JSON.parse(await fs.readFile(recordPath));
  assert.equal(record.policy, 'OPQ-partial-reproduction');
  assert.equal(record.rightsEvidence.quote, permission);
  assert.match(record.sourceHash, /^[a-f0-9]{64}$/);
  await fs.writeFile(recordPath, 'existing rights decision');
  await resolveOpqSource(options);
  assert.equal(await fs.readFile(recordPath, 'utf8'), 'existing rights decision');
});
