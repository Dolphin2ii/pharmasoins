import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { curationBacklog } from '../scripts/curation-backlog.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const promptVersion = hash(await fs.readFile(new URL('../prompts/aipharmagent-curator.md', import.meta.url), 'utf8'));
async function fixture(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/curation-backlog-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
async function source(inbox, slug, { invalidReceipt = false, unsupported = false } = {}) {
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir);
  const payload = { '@graph': unsupported ? [{ '@type': 'pharm:Other' }] : [{
    '@type': 'pharm:SourceDraft', reviewStatus: 'draft', needsHumanReview: true,
    sourceDocument: { '@id': 'https://www.opq.org/synthetic.pdf' },
    sourceQuote: 'Synthetic public evidence passage only.', pageNumber: 1,
  }] };
  const text = JSON.stringify(payload);
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), text);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({
    status: 'written', contextGraphId: invalidReceipt ? 'other' : 'aipharmagent', slug,
    layer: 'working-memory', shared: false, payloadHash: hash(text),
  }));
  return { dir, sourceHash: hash(text) };
}
async function proposal({ dir, sourceHash }, version = promptVersion) {
  await fs.writeFile(path.join(dir, `curator-${hash(sourceHash + version)}.proposal.json`), JSON.stringify({
    sourceHash, promptVersion: version, status: 'review-needed', needsHumanReview: true,
    result: { candidates: [], warnings: [] },
  }));
}

test('local inventory counts overlapping categories without exposing private artifacts or writing', async t => {
  const inbox = await fixture(t);
  await source(inbox, 'unprocessed-secret');
  const current = await source(inbox, 'current-secret');
  await proposal(current);
  await proposal(await source(inbox, 'stale-secret'), 'old-prompt');
  await source(inbox, 'invalid-secret', { invalidReceipt: true });
  await source(inbox, 'unsupported-secret', { unsupported: true });
  const linked = await source(inbox, 'linked-secret');
  await fs.rename(path.join(linked.dir, 'linked-secret.jsonld'), path.join(linked.dir, 'original'));
  await fs.symlink('original', path.join(linked.dir, 'linked-secret.jsonld'));
  await fs.symlink(current.dir, path.join(inbox, 'directory-secret'));
  await fs.writeFile(path.join(current.dir, 'publication-eligibility.json'), JSON.stringify({
    version: 1, sourceHash: current.sourceHash, authoritativeOriginal: true,
    permission: 'permitted', policy: 'OPQ-partial-reproduction',
    reuseScope: 'public-evidence-excerpts-and-derived-claims',
    sourceUrls: ['https://www.opq.org/synthetic.pdf'],
    rightsEvidence: { quote: 'Synthetic rights shape, not proof.', url: 'https://www.opq.org/synthetic.pdf' },
  }));
  const asset = { '@graph': [] };
  const payloadHash = hash(JSON.stringify(asset));
  const assetName = `automated-${payloadHash}`;
  await fs.writeFile(path.join(current.dir, `${assetName}.jsonld`), JSON.stringify(asset));
  await fs.writeFile(path.join(current.dir, `${assetName}.receipt.json`), JSON.stringify({
    contextGraphId: 'aipharmagent', sourceSlug: 'current-secret', assetName, payloadHash,
    shared: true, sharedAt: '2026-11-03T00:00:00Z',
    publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
  }));
  const before = await fs.readdir(current.dir);
  const result = await curationBacklog({ inbox });
  assert.deepEqual(result, {
    scope: 'local-receipt-backed-intake', categoriesOverlap: true, remoteWmReconciled: false,
    sourceFolders: 6, validPrivateSources: 4, integrityBlocked: 2,
    unsupportedSourceShapes: 1, unprocessed: 3, currentProposals: 1, emptyProposals: 1,
    staleProposals: 1, invalidProposals: 0, rightsRecorded: 1, rightsUnresolved: 3,
    publicationRecorded: 1, publishedWithoutAccounting: 1, invalidPublicationRecords: 0, symlinksBlocked: 1,
  });
  assert.doesNotMatch(JSON.stringify(result), /secret|Synthetic|https:/);
  assert.deepEqual(await fs.readdir(current.dir), before);
});

test('inventory scans beyond 1000 source folders and rejects oversized and symlinked artifacts', async t => {
  const inbox = await fixture(t);
  for (let i = 0; i < 1001; i++) await fs.mkdir(path.join(inbox, `missing-${i}`));
  const valid = await source(inbox, 'last-valid');
  await proposal(valid);
  const proposalFile = path.join(valid.dir, `curator-${hash(valid.sourceHash + promptVersion)}.proposal.json`);
  await fs.rename(proposalFile, path.join(valid.dir, 'original-proposal'));
  await fs.symlink('original-proposal', proposalFile);
  const oversized = await source(inbox, 'oversized');
  await fs.writeFile(path.join(oversized.dir, 'oversized.jsonld'), ' '.repeat(256 * 1024 + 1));
  const result = await curationBacklog({ inbox });
  assert.equal(result.sourceFolders, 1003);
  assert.equal(result.validPrivateSources, 1);
  assert.equal(result.integrityBlocked, 1002);
  assert.equal(result.invalidProposals, 1);
  assert.equal(result.currentProposals, 0);
  assert.equal(result.unprocessed, 1);
  await fs.symlink(inbox, path.join(inbox, 'root-link'));
  await assert.rejects(curationBacklog({ inbox: path.join(inbox, 'root-link') }), /symlink/);
});
