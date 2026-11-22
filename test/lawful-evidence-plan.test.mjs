import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lawfulEvidencePlan, selectLawfulReviewTasks } from '../scripts/curation-backlog.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const promptVersion = hash(await fs.readFile(new URL('../prompts/aipharmagent-curator.md', import.meta.url), 'utf8'));
const NOW = 1_800_000_000_000;
const DISPOSITIONS = ['blocked-integrity', 'blocked-privacy', 'blocked-quarantine', 'blocked-accounting',
  'blocked-acquisition-unresolved', 'attention-proposal', 'rights-recorded-unverified', 'never-attempted',
  'retry-due', 'retry-deferred', 'unknown-attention'];

async function fixture(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/lawful-plan-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function source(inbox, slug, { host = 'www.inesss.qc.ca', quote = 'Synthetic public evidence passage only.', reviewed = false, invalidReceipt = false } = {}) {
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir, { recursive: true });
  const payload = {
    '@graph': [{
      '@type': 'pharm:SourceDraft', reviewStatus: reviewed ? 'reviewed' : 'draft', needsHumanReview: !reviewed,
      sourceDocument: { '@id': host.includes('://') ? host : `https://${host}/synthetic.pdf` },
      sourceQuote: quote, pageNumber: 1,
    }],
  };
  const text = JSON.stringify(payload);
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), text);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({
    status: 'written', contextGraphId: invalidReceipt ? 'other' : 'aipharmagent', slug,
    layer: 'working-memory', shared: false, payloadHash: hash(text),
  }));
  return { dir, sourceHash: hash(text) };
}

async function proposal(record, { version = promptVersion, candidates = 1, status = 'review-needed', needsHumanReview = true } = {}) {
  const text = JSON.stringify({
    sourceHash: record.sourceHash, promptVersion: version, status, needsHumanReview,
    result: {
      candidates: Array.from({ length: candidates }, () => ({
        claim: 'Synthetic claim', topic: 'synthetic-topic', jurisdiction: 'QC', effectiveDate: null, uncertainty: 'unknown',
        evidence: [{ segment: 0, pageNumber: 1, quote: 'Synthetic public evidence passage only.' }],
      })),
      warnings: [],
    },
  });
  await fs.writeFile(path.join(record.dir, `curator-${hash(record.sourceHash + version)}.proposal.json`), text);
  return text;
}

async function rights(record, { sourceHash = record.sourceHash, policy = 'INESSS-attribution', permission = 'permitted' } = {}) {
  await fs.writeFile(path.join(record.dir, 'publication-eligibility.json'), JSON.stringify({
    version: 1, sourceHash, authoritativeOriginal: true, permission, policy,
    reuseScope: 'public-evidence-excerpts-and-derived-claims',
    sourceUrls: ['https://www.inesss.qc.ca/synthetic.pdf'],
    rightsEvidence: { quote: 'Synthetic rights shape, not proof.', url: 'https://www.inesss.qc.ca/synthetic.pdf' },
  }));
}

async function publication(record) {
  const asset = { '@graph': [] };
  const payloadHash = hash(JSON.stringify(asset));
  const name = `automated-${payloadHash}`;
  await fs.writeFile(path.join(record.dir, `${name}.jsonld`), JSON.stringify(asset));
  await fs.writeFile(path.join(record.dir, `${name}.receipt.json`), JSON.stringify({
    contextGraphId: 'aipharmagent', sourceSlug: path.basename(record.dir), assetName: name, payloadHash,
    shared: true, sharedAt: '2026-11-03T00:00:00Z',
    publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
  }));
}

async function snapshot(dir) {
  const result = {};
  for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const target = path.join(dir, entry.name);
    result[entry.name] = entry.isDirectory() ? await snapshot(target) : hash(await fs.readFile(target));
  }
  return result;
}

const bySlug = report => new Map(report.items.map(item => [item.slug, item]));
const flagsFor = (report, flag) => report.counts.flags[flag];

test('classifies every disposition, keeps overlapping flags and reconciles disjoint counts', async t => {
  const inbox = await fixture(t);
  await source(inbox, 'official-integrity', { invalidReceipt: true });
  await source(inbox, 'official-phi', { quote: 'patient: Jean Tremblay' });
  await source(inbox, 'official-hold');
  const accounting = await source(inbox, 'official-accounting');
  await proposal(accounting);
  await publication(accounting);
  await source(inbox, 'official-host', { host: 'example.ca' });
  const missing = await source(inbox, 'official-missing');
  await proposal(missing, { candidates: 0 });
  await fs.rm(path.join(missing.dir, `curator-${hash(missing.sourceHash + promptVersion)}.proposal.json`));
  const stale = await source(inbox, 'official-stale');
  await proposal(stale, { version: 'old-prompt' });
  const invalid = await source(inbox, 'official-invalid');
  await proposal(invalid, { status: 'accepted' });
  const empty = await source(inbox, 'official-empty');
  await proposal(empty, { candidates: 0 });
  const recorded = await source(inbox, 'official-rights');
  await proposal(recorded);
  await rights(recorded);
  const never = await source(inbox, 'official-never');
  await proposal(never);
  const due = await source(inbox, 'official-due');
  await proposal(due);
  const deferred = await source(inbox, 'official-deferred');
  await proposal(deferred);
  const unknown = await source(inbox, 'official-unknown');
  await proposal(unknown);
  await source(inbox, 'official-reviewed', { reviewed: true });

  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: ['official-hold'] });
  const revisions = bySlug(first);
  const attempts = {
    'official-due': { revision: revisions.get('official-due').revision, status: 'failed', lastAttemptAt: 10, nextAttemptAt: NOW - 1 },
    'official-deferred': { revision: revisions.get('official-deferred').revision, status: 'refused', lastAttemptAt: 20, nextAttemptAt: NOW + 1000 },
    'official-unknown': { revision: revisions.get('official-unknown').revision, status: 'mystery', lastAttemptAt: 30 },
  };
  const before = await snapshot(inbox);
  const report = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-hold'], now: NOW });
  const items = bySlug(report);
  assert.deepEqual(
    Object.fromEntries([...items].map(([slug, item]) => [slug, item.disposition])),
    {
      'official-integrity': 'blocked-integrity',
      'official-phi': 'blocked-privacy',
      'official-hold': 'blocked-quarantine',
      'official-accounting': 'blocked-accounting',
      'official-host': 'blocked-acquisition-unresolved',
      'official-missing': 'attention-proposal',
      'official-stale': 'attention-proposal',
      'official-invalid': 'attention-proposal',
      'official-empty': 'attention-proposal',
      'official-rights': 'rights-recorded-unverified',
      'official-never': 'never-attempted',
      'official-due': 'retry-due',
      'official-deferred': 'retry-deferred',
      'official-unknown': 'unknown-attention',
    },
  );
  assert.equal(items.get('official-missing').reasons[0], 'missing-proposal');
  assert.equal(items.get('official-stale').reasons[0], 'stale-proposal');
  assert.equal(items.get('official-invalid').reasons[0], 'invalid-proposal');
  assert.equal(items.get('official-empty').reasons[0], 'empty-proposal');
  assert.equal(items.get('official-unknown').reasons[0], 'unknown-attempt-state');
  assert.equal(report.scan.excludedReviewed, 1);
  assert.equal(report.scan.examined, 15);
  assert.equal(report.counts.scanned, 14);
  assert.equal(report.reconciliation.dispositionsSum, 14);
  assert.equal(report.reconciliation.equalsScanned, true);
  assert.deepEqual(Object.keys(report.counts.dispositions), DISPOSITIONS);
  assert.ok(flagsFor(report, 'integrity') >= 1);
  assert.ok(flagsFor(report, 'quarantine') >= 1);
  assert.ok(flagsFor(report, 'missingAccounting') >= 1);
  assert.ok(flagsFor(report, 'rightsRecorded') >= 1);
  assert.ok(flagsFor(report, 'rightsEvaluable') >= 1);
  assert.equal(flagsFor(report, 'unknownAttemptState'), 1);
  assert.equal(items.get('official-rights').rightsRecorded, true);
  assert.equal(items.get('official-rights').acquisitionAuthorized, false);
  assert.equal(items.get('official-rights').publicationEligible, false);
  assert.equal(report.acquisitionAuthorized, false);
  assert.equal(report.publicationEligible, false);
  assert.equal(report.selection.selected.length <= 4, true);
  assert.equal(report.selection.selected.some(task => ['official-hold', 'official-accounting', 'official-host', 'official-deferred', 'official-unknown'].includes(task.slug)), false);
  assert.deepEqual(await snapshot(inbox), before);
});

test('a positive proposal without a rights attempt stays never-attempted and repeated plans are identical and write nothing', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, 'official-idempotent');
  const text = await proposal(record);
  const before = await snapshot(inbox);
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (...args) => { calls.push(args[0]); throw new Error('network disabled in test'); };
  try {
    const first = await lawfulEvidencePlan({ inbox, now: NOW });
    const second = await lawfulEvidencePlan({ inbox, now: NOW });
    assert.deepEqual(first, second);
    const item = bySlug(first).get('official-idempotent');
    assert.equal(item.disposition, 'never-attempted');
    assert.equal(item.currentPositiveProposal, true);
    assert.equal(item.rightsRecorded, false);
    assert.equal(item.selected, true);
    assert.equal(first.selection.selected[0].slug, 'official-idempotent');
    assert.equal(calls.length, 0);
    assert.equal(JSON.stringify(first).includes(hash(text)), false);
    assert.doesNotMatch(JSON.stringify(first), /Synthetic|sourceQuote|jsonld|https:/);
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(await snapshot(inbox), before);
});

test('host spoof, credentials, port, fragment, query and scheme fail closed while an exact host is allowed', async t => {
  const inbox = await fixture(t);
  const cases = [
    ['official-spoof', 'https://www.inesss.qc.ca@evil.example/x', 'unsupported-source-url'],
    ['official-credential', 'https://user:pass@www.inesss.qc.ca/x', 'unsupported-source-url'],
    ['official-port', 'https://www.inesss.qc.ca:8443/x', 'unsupported-source-url'],
    ['official-fragment', 'https://www.inesss.qc.ca/x#fragment', 'unsupported-source-url'],
    ['official-query', 'https://www.inesss.qc.ca/x?download=1', 'unsupported-source-url'],
    ['official-http', 'http://www.inesss.qc.ca/x', 'unsupported-source-url'],
    ['official-suffix', 'https://www.inesss.qc.ca.evil.example/x', 'unsupported-host'],
  ];
  for (const [slug, url] of cases) {
    const record = await source(inbox, slug, { host: url });
    await proposal(record);
  }
  const exact = await source(inbox, 'official-exact', { host: 'https://WWW.INESSS.QC.CA/x' });
  await proposal(exact);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const [slug, , reason] of cases) {
    assert.equal(items.get(slug).disposition, 'blocked-acquisition-unresolved', slug);
    assert.equal(items.get(slug).sourceHost, null, slug);
    assert.deepEqual(items.get(slug).reasons, [reason], slug);
  }
  assert.equal(items.get('official-exact').disposition, 'never-attempted');
  assert.equal(items.get('official-exact').sourceHost, 'www.inesss.qc.ca');
  assert.doesNotMatch(JSON.stringify(report), /evil\.example|user:pass|download=1|#fragment|:8443/);
});

test('symlinked roots, ancestors, folders and files, FIFO, oversize and unsafe slugs fail closed', async t => {
  const root = await fixture(t);
  const inbox = path.join(root, 'inbox');
  await fs.mkdir(inbox);
  const outside = path.join(root, 'outside');
  await source(outside, 'official-target');
  await fs.symlink(path.join(outside, 'official-target'), path.join(inbox, 'official-folder-link'));
  const linked = await source(inbox, 'official-file-link');
  await fs.rename(path.join(linked.dir, 'official-file-link.jsonld'), path.join(linked.dir, 'original'));
  await fs.symlink('original', path.join(linked.dir, 'official-file-link.jsonld'));
  const oversized = await source(inbox, 'official-oversized');
  await fs.writeFile(path.join(oversized.dir, 'official-oversized.jsonld'), ' '.repeat(256 * 1024 + 1));
  await fs.mkdir(path.join(inbox, 'official-..'));
  const fifo = path.join(inbox, 'official-fifo');
  await fs.mkdir(fifo);
  const made = spawnSync('mkfifo', [path.join(fifo, 'official-fifo.jsonld')]);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  assert.equal(items.get('official-folder-link').disposition, 'blocked-integrity');
  assert.deepEqual(items.get('official-folder-link').reasons, ['folder-symlink']);
  assert.equal(items.get('official-file-link').disposition, 'blocked-integrity');
  assert.deepEqual(items.get('official-file-link').reasons, ['source-invalid']);
  assert.equal(items.get('official-oversized').disposition, 'blocked-integrity');
  assert.equal(report.scan.excludedUnsafeNames, 1);
  assert.equal(items.has('official-..'), false);
  if (made.status === 0) {
    assert.equal(items.get('official-fifo').disposition, 'blocked-integrity');
    assert.deepEqual(items.get('official-fifo').reasons, ['source-invalid']);
  }
  await fs.symlink(inbox, path.join(root, 'root-link'));
  await assert.rejects(lawfulEvidencePlan({ inbox: path.join(root, 'root-link'), now: NOW }), /symlink/);
  await fs.symlink(root, path.join(root, 'ancestor'));
  await assert.rejects(lawfulEvidencePlan({ inbox: path.join(root, 'ancestor', 'inbox'), now: NOW }), /symlink/);
});

test('fake, mismatched and unknown rights shapes never become acquisition permission', async t => {
  const inbox = await fixture(t);
  const fake = await source(inbox, 'official-fake');
  await proposal(fake);
  await rights(fake, { permission: 'denied' });
  const mismatch = await source(inbox, 'official-mismatch');
  await proposal(mismatch);
  await rights(mismatch, { sourceHash: '0'.repeat(64) });
  const unknownPolicy = await source(inbox, 'official-unknown-policy');
  await proposal(unknownPolicy);
  await rights(unknownPolicy, { policy: 'unknown-policy' });
  const emptyRights = await source(inbox, 'official-empty-rights');
  await proposal(emptyRights);
  await fs.writeFile(path.join(emptyRights.dir, 'publication-eligibility.json'), '{}');
  const supported = await source(inbox, 'official-supported');
  await proposal(supported);
  await rights(supported);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const slug of ['official-fake', 'official-mismatch', 'official-unknown-policy', 'official-empty-rights']) {
    assert.equal(items.get(slug).rightsRecorded, false, slug);
    assert.equal(items.get(slug).disposition, 'never-attempted', slug);
    assert.equal(items.get(slug).acquisitionAuthorized, false, slug);
  }
  assert.equal(items.get('official-supported').rightsRecorded, true);
  assert.equal(items.get('official-supported').disposition, 'rights-recorded-unverified');
  assert.equal(items.get('official-supported').acquisitionAuthorized, false);
  assert.equal(items.get('official-supported').publicationEligible, false);
  assert.doesNotMatch(JSON.stringify(report), /permitted|INESSS-attribution|Synthetic rights/);
});

test('fair selection is oldest first, alternates hosts, stops at the limit and never selects terminal holds', async t => {
  const inbox = await fixture(t);
  const records = {};
  for (const [slug, host] of [
    ['official-i-old', 'www.inesss.qc.ca'], ['official-i-new', 'www.inesss.qc.ca'],
    ['official-o-old', 'www.opq.org'], ['official-o-new', 'www.opq.org'],
  ]) {
    records[slug] = await source(inbox, slug, { host });
    await proposal(records[slug]);
  }
  const blockedQuarantine = await source(inbox, 'official-o-held', { host: 'www.opq.org' });
  await proposal(blockedQuarantine);
  const blockedAccounting = await source(inbox, 'official-i-accounting', { host: 'www.inesss.qc.ca' });
  await proposal(blockedAccounting);
  await publication(blockedAccounting);
  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: ['official-o-held'] });
  const revisions = bySlug(first);
  const attempts = {
    'official-i-old': { revision: revisions.get('official-i-old').revision, status: 'failed', lastAttemptAt: 100, nextAttemptAt: NOW - 1 },
    'official-i-new': { revision: revisions.get('official-i-new').revision, status: 'failed', lastAttemptAt: 300, nextAttemptAt: NOW - 1 },
    'official-o-old': { revision: revisions.get('official-o-old').revision, status: 'refused', lastAttemptAt: 50, nextAttemptAt: NOW - 1 },
    'official-o-new': { revision: revisions.get('official-o-new').revision, status: 'failed', lastAttemptAt: 200, nextAttemptAt: NOW - 1 },
    'official-o-held': { revision: revisions.get('official-o-held').revision, status: 'failed', lastAttemptAt: 1, nextAttemptAt: NOW - 1 },
    'official-i-accounting': { revision: revisions.get('official-i-accounting').revision, status: 'failed', lastAttemptAt: 0, nextAttemptAt: NOW - 1 },
  };
  const all = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-o-held'], now: NOW, selectLimit: 4 });
  assert.deepEqual(all.selection.selected.map(task => task.slug),
    ['official-o-old', 'official-i-old', 'official-o-new', 'official-i-new']);
  assert.equal(all.selection.selected.every(task => task.notBefore === NOW), true);
  const one = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-o-held'], now: NOW, selectLimit: 1 });
  assert.deepEqual(one.selection.selected.map(task => task.slug), ['official-o-old']);
  const tasks = [
    { slug: 'official-b', sourceHost: 'www.opq.org', disposition: 'never-attempted', revision: 'rb', rightsEvaluable: true, priorAttemptAt: 20 },
    { slug: 'official-a', sourceHost: 'www.inesss.qc.ca', disposition: 'never-attempted', revision: 'ra', rightsEvaluable: true, priorAttemptAt: 10 },
    { slug: 'official-held', sourceHost: 'www.opq.org', disposition: 'blocked-quarantine', revision: 'rh', rightsEvaluable: true, priorAttemptAt: 0 },
  ];
  assert.deepEqual(selectLawfulReviewTasks(tasks, { now: NOW, limit: 2 }).map(task => task.slug), ['official-a', 'official-b']);
  assert.deepEqual(selectLawfulReviewTasks(tasks, { now: NOW, limit: 2 }), selectLawfulReviewTasks(tasks, { now: NOW, limit: 2 }));
  assert.deepEqual(selectLawfulReviewTasks([
    { slug: 'official-z', sourceHost: 'www.opq.org', disposition: 'never-attempted', revision: 'rz', rightsEvaluable: true },
    { slug: 'official-a', sourceHost: 'www.inesss.qc.ca', disposition: 'never-attempted', revision: 'ra', rightsEvaluable: true, priorAttemptAt: 10 },
  ], { now: NOW, limit: 1 }).map(task => task.slug), ['official-z']);
  const items = bySlug(all);
  assert.equal(items.get('official-o-held').disposition, 'blocked-quarantine');
  assert.equal(items.get('official-i-accounting').disposition, 'blocked-accounting');
  assert.equal(items.get('official-o-held').selected, false);
});

test('changed source or proposal revision invalidates only the matching attempt and keeps holds', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, 'official-revision');
  await proposal(record);
  const held = await source(inbox, 'official-revision-held');
  await proposal(held);
  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: ['official-revision-held'] });
  const revisions = bySlug(first);
  const attempts = {
    'official-revision': { revision: revisions.get('official-revision').revision, status: 'failed', lastAttemptAt: 10, nextAttemptAt: NOW + 5000 },
    'official-revision-held': { revision: revisions.get('official-revision-held').revision, status: 'failed', lastAttemptAt: 10, nextAttemptAt: NOW + 5000 },
  };
  const deferred = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-revision-held'], now: NOW });
  assert.equal(bySlug(deferred).get('official-revision').disposition, 'retry-deferred');
  await proposal(record, { candidates: 2 });
  await proposal(held, { candidates: 2 });
  const changed = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-revision-held'], now: NOW });
  const item = bySlug(changed).get('official-revision');
  assert.equal(item.disposition, 'never-attempted');
  assert.equal(item.flags.staleAttempt, true);
  assert.equal(bySlug(changed).get('official-revision-held').disposition, 'blocked-quarantine');
  assert.equal(bySlug(changed).get('official-revision-held').flags.staleAttempt, true);
});

test('scan, report and selection bounds are deterministic and explicitly truncated', async t => {
  const inbox = await fixture(t);
  for (let index = 0; index < 1005; index++) {
    await fs.mkdir(path.join(inbox, `official-${String(index).padStart(4, '0')}-${'x'.repeat(145)}`));
  }
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const second = await lawfulEvidencePlan({ inbox, now: NOW });
  assert.deepEqual(first, second);
  assert.equal(first.scan.population, 1005);
  assert.equal(first.scan.examined, 1000);
  assert.equal(first.scan.truncated, true);
  assert.equal(first.scan.omitted, 5);
  assert.equal(first.counts.scanned, 1000);
  assert.equal(first.reconciliation.dispositionsSum, 1000);
  assert.equal(first.counts.dispositions['blocked-integrity'], 1000);
  assert.equal(first.truncated, true);
  assert.ok(first.omitted >= 5);
  assert.ok(first.items.length < 1000);
  assert.ok(Buffer.byteLength(JSON.stringify(first), 'utf8') <= 256 * 1024);
  await assert.rejects(lawfulEvidencePlan({ inbox, now: NOW, scanLimit: 1001 }), /scanLimit/);
  await assert.rejects(lawfulEvidencePlan({ inbox, now: NOW, selectLimit: 5 }), /selectLimit/);
  await assert.rejects(lawfulEvidencePlan({ inbox, now: -1 }), /now/);
  await assert.rejects(lawfulEvidencePlan({ inbox, now: NOW, quarantine: ['../escape'] }), /quarantine/);
  assert.deepEqual(selectLawfulReviewTasks([], { now: NOW }), []);
});

test('reports contain no source text, URLs, file paths, sentinels or raw errors', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, 'official-sentinel', { quote: 'SENTINEL-SOURCE-TEXT patient: Jean Tremblay' });
  await proposal(record);
  await fs.writeFile(path.join(record.dir, 'publication-eligibility.json'), JSON.stringify({
    version: 1, sourceHash: record.sourceHash, authoritativeOriginal: true, permission: 'permitted',
    policy: 'INESSS-attribution', reuseScope: 'public-evidence-excerpts-and-derived-claims',
    sourceUrls: ['https://sentinel.example/SENTINEL-URL'],
    rightsEvidence: { quote: 'SENTINEL-RIGHTS-QUOTE', url: 'https://sentinel.example/SENTINEL-GRANT' },
  }));
  const other = await source(inbox, 'official-error');
  await proposal(other);
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const attempts = {
    'official-error': { revision: bySlug(first).get('official-error').revision, status: 'failed', lastAttemptAt: 1, nextAttemptAt: NOW - 1, error: 'SENTINEL-ERROR-DETAIL' },
  };
  const report = await lawfulEvidencePlan({ inbox, attempts, now: NOW });
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /SENTINEL|sentinel\.example|patient|Jean|sourceQuote|jsonld|publication-eligibility/);
  assert.doesNotMatch(serialized, /https:\/\//);
  assert.equal(report.items.every(item => item.slug.startsWith('official-')), true);
});

test('the --lawful-plan CLI is read-only and rejects every other argument', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, 'official-cli');
  await proposal(record);
  const script = new URL('../scripts/curation-backlog.mjs', import.meta.url).pathname;
  const env = { ...process.env, AIPHARM_INBOX: inbox };
  const run = args => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  const before = await snapshot(inbox);
  const ok = run(['--lawful-plan']);
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.scope, 'local-lawful-evidence-plan');
  assert.equal(parsed.reviewOnly, true);
  assert.equal(parsed.acquisitionAuthorized, false);
  assert.deepEqual(parsed.selection.selected.map(task => task.slug), ['official-cli']);
  assert.deepEqual(await snapshot(inbox), before);
  for (const args of [['nope'], ['--lawful-plan', 'extra'], ['--lawful-plan=1']]) {
    const bad = run(args);
    assert.equal(bad.status, 1, args.join(' '));
    assert.match(bad.stderr, /no private details emitted/);
    assert.doesNotMatch(bad.stderr, /official-cli|Synthetic/);
  }
});
