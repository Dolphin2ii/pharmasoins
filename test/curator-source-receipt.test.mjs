import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { reviewQueue } from '../scripts/review-queue.mjs';
import { prepareReview } from '../scripts/prepare-review.mjs';

test('missing, pending and altered-source intake receipts block model calls and preparation', async t => {
  const inbox = await fs.mkdtemp('/tmp/opencode/curator-source-receipt-');
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const slug = 'synthetic';
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir);
  const payload = { '@graph': [{ '@type': 'pharm:SourceDraft', sourceDocument: 'urn:test:synthetic', sourceQuote: 'Synthetic source only.', needsHumanReview: true, reviewStatus: 'draft' }] };
  const receipt = { status: 'written', contextGraphId: 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  const sourcePath = path.join(dir, `${slug}.jsonld`);
  await fs.writeFile(sourcePath, JSON.stringify(payload));
  let calls = 0;
  const check = async () => {
    const [result] = await reviewQueue({ inbox, slug, run: async () => { calls++; throw Error('Must not call model'); } });
    assert.equal(result.status, 'error');
    assert.equal(calls, 0);
    await assert.rejects(prepareReview({ inbox, slug }));
    assert.equal((await fs.readdir(dir)).some(name => name.endsWith('.proposal.json')), false);
    assert.deepEqual(await fs.readdir(inbox), [slug]);
  };
  await check();
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ ...receipt, status: 'pending' }));
  await check();
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify(receipt));
  for (const change of [{ sourceQuote: 'Edited source quote.' }, { sourceDocument: 'urn:test:changed' }]) {
    await fs.writeFile(sourcePath, JSON.stringify({ '@graph': [{ ...payload['@graph'][0], ...change }] }));
    await check();
  }
});
