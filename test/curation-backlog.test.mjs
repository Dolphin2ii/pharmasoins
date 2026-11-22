import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { curationBacklog, curationPriority } from '../scripts/curation-backlog.mjs';
import { spawnSync } from 'node:child_process';

const hash = value => createHash('sha256').update(value).digest('hex');
const promptVersion = hash(await fs.readFile(new URL('../prompts/aipharmagent-curator.md', import.meta.url), 'utf8'));
async function fixture(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/curation-backlog-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
async function source(inbox, slug, { invalidReceipt = false, unsupported = false, host = 'www.opq.org', reviewed = false } = {}) {
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir);
  const payload = { '@graph': unsupported ? [{ '@type': 'pharm:Other' }] : [{
    '@type': 'pharm:SourceDraft', reviewStatus: reviewed ? 'reviewed' : 'draft', needsHumanReview: !reviewed,
    sourceDocument: { '@id': `https://${host}/synthetic.pdf` },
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

test('the priority queue groups unreviewed sources by tier and emits public metadata only', async t => {
  const inbox = await fixture(t);
  const legal = await source(inbox, 'pl67-legal-claim', { host: 'www.legisquebec.gouv.qc.ca' });
  await proposal(legal);
  const clinical = await source(inbox, 'official-ines', { host: 'www.inesss.qc.ca' });
  await fs.writeFile(path.join(clinical.dir, 'publication-eligibility.json'), JSON.stringify({
    version: 1, sourceHash: clinical.sourceHash, authoritativeOriginal: true,
    permission: 'permitted', policy: 'INESSS-attribution',
    reuseScope: 'public-evidence-excerpts-and-derived-claims',
    sourceUrls: ['https://www.inesss.qc.ca/synthetic.pdf'],
    rightsEvidence: { quote: 'Synthetic rights shape, not proof.', url: 'https://www.inesss.qc.ca/synthetic.pdf' },
  }));
  await source(inbox, 'official-ramq', { host: 'www.ramq.gouv.qc.ca' });
  await source(inbox, 'official-other', { host: 'example.ca' });
  await source(inbox, 'official-reviewed', { reviewed: true });
  await fs.mkdir(path.join(inbox, 'official-no-source'));
  await fs.symlink(legal.dir, path.join(inbox, 'official-linked-directory'));
  const linkedFile = await source(inbox, 'official-linked-file');
  await fs.rename(path.join(linkedFile.dir, 'official-linked-file.jsonld'), path.join(linkedFile.dir, 'original'));
  await fs.symlink('original', path.join(linkedFile.dir, 'official-linked-file.jsonld'));
  const oversized = await source(inbox, 'official-oversized');
  await fs.writeFile(path.join(oversized.dir, 'official-oversized.jsonld'), ' '.repeat(256 * 1024 + 1));
  await source(inbox, 'aqpp-not-a-priority-prefix');
  const coveragePath = path.join(inbox, 'coverage.json');
  await fs.writeFile(coveragePath, JSON.stringify({
    topics: [{ requirements: [{ status: 'unknown' }, { status: 'unknown' }, { status: 'covered' }] }],
  }));
  const result = await curationPriority({ inbox, coveragePath });
  assert.deepEqual(result.coverageSummary, { total: 3, unknown: 2, reviewed: 1 });
  assert.deepEqual(result.counts, {
    total: 4, 'tier1-pl67-legal': 1, 'tier2-clinical-guidelines': 1, 'tier3-ramq-billing': 1, other: 1,
  });
  assert.deepEqual(result.queue.map(item => [item.slug, item.tier]), [
    ['pl67-legal-claim', 'tier1-pl67-legal'],
    ['official-ines', 'tier2-clinical-guidelines'],
    ['official-ramq', 'tier3-ramq-billing'],
    ['official-other', 'other'],
  ]);
  for (const item of result.queue) {
    assert.deepEqual(Object.keys(item).sort(), [
      'candidateCount', 'humanReviewed', 'packageReady', 'rightsRecorded', 'slug', 'sourceHost', 'tier',
    ]);
    assert.equal(item.humanReviewed, false);
  }
  assert.equal(result.queue[0].packageReady, true);
  assert.equal(result.queue[0].sourceHost, 'www.legisquebec.gouv.qc.ca');
  assert.equal(result.queue[1].rightsRecorded, true);
  // Nothing but public provenance metadata leaves the local inventory.
  assert.doesNotMatch(JSON.stringify(result), /Synthetic|sourceQuote|jsonld|https:|pdf|official-linked/i);
});

test('the --priority CLI is read-only and rejects every other argument', async t => {
  const inbox = await fixture(t);
  await source(inbox, 'official-cli', { host: 'www.opq.org' });
  const script = new URL('../scripts/curation-backlog.mjs', import.meta.url).pathname;
  const env = { ...process.env, AIPHARM_INBOX: inbox };
  const run = args => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  const ok = run(['--priority']);
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.scope, 'local-priority-review-queue');
  assert.deepEqual(parsed.queue.map(item => item.slug), ['official-cli']);
  const before = await fs.readdir(path.join(inbox, 'official-cli'));
  assert.deepEqual(await fs.readdir(path.join(inbox, 'official-cli')), before);
  for (const args of [['nope'], ['--priority', 'extra']]) {
    const bad = run(args);
    assert.equal(bad.status, 1, args.join(' '));
    assert.match(bad.stderr, /no private details emitted/);
  }
});
