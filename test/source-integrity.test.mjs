import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { verifySourceReceipt } from '../scripts/source-integrity.mjs';

async function fixture(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/source-integrity-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const payload = { '@graph': [{ sourceQuote: 'Synthetic source excerpt only.' }] };
  const receipt = { status: 'written', contextGraphId: 'aipharmagent', slug: 'source', layer: 'working-memory', shared: false, payloadHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  return { dir, payload, receipt, file: path.join(dir, 'intake.receipt.json') };
}

test('source integrity binds completed private intake to exact parsed payload and pharmacy scope', async t => {
  const f = await fixture(t);
  await fs.writeFile(f.file, JSON.stringify(f.receipt));
  assert.deepEqual(await verifySourceReceipt({ ...f, slug: 'source' }), f.receipt);
  for (const change of [{ status: 'pending' }, { contextGraphId: 'other' }, { slug: 'other' }, { layer: 'shared-working-memory' }, { shared: true }, { payloadHash: 'a'.repeat(64) }]) {
    await fs.writeFile(f.file, JSON.stringify({ ...f.receipt, ...change }));
    await assert.rejects(verifySourceReceipt({ ...f, slug: 'source' }), /completed private intake/);
  }
  await fs.writeFile(f.file, JSON.stringify(f.receipt));
  await assert.rejects(verifySourceReceipt({ ...f, slug: 'source', payload: { '@graph': [{ sourceQuote: 'Changed source quote.' }] } }), /completed private intake/);
});

test('missing, malformed, oversized, symlink and nonregular receipts fail closed', async t => {
  const f = await fixture(t);
  await assert.rejects(verifySourceReceipt({ ...f, slug: 'source' }), { code: 'ENOENT' });
  for (const contents of ['{', ' '.repeat(16385)]) {
    await fs.writeFile(f.file, contents);
    await assert.rejects(verifySourceReceipt({ ...f, slug: 'source' }));
  }
  const target = path.join(f.dir, 'target');
  await fs.writeFile(target, JSON.stringify(f.receipt));
  await fs.rm(f.file);
  await fs.symlink(target, f.file);
  await assert.rejects(verifySourceReceipt({ ...f, slug: 'source' }));
  await fs.rm(f.file);
  await fs.mkdir(f.file);
  await assert.rejects(verifySourceReceipt({ ...f, slug: 'source' }), /Invalid intake receipt/);
});
