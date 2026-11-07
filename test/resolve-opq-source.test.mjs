import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveOpqSource } from '../scripts/resolve-opq-source.mjs';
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
  const options = { id: 'delegation', pages: [2], stage: true, fetchOriginal: async () => original, readPage: async () => permission, intake: async () => {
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
