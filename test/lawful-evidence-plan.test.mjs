import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lawfulEvidencePlan, selectLawfulReviewTasks } from '../scripts/curation-backlog.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const promptVersion = hash(await fs.readFile(new URL('../prompts/aipharmagent-curator.md', import.meta.url), 'utf8'));
const id = label => `official-${hash(label).slice(0, 24)}`;
const NOW = 1_800_000_000_000;
const ZERO = '0'.repeat(64);
const DISPOSITIONS = ['blocked-integrity', 'blocked-privacy', 'blocked-quarantine', 'blocked-accounting',
  'blocked-acquisition-unresolved', 'attention-proposal', 'rights-recorded-unverified', 'never-attempted',
  'retry-due', 'retry-deferred', 'unknown-attention'];
const QUOTE = 'Synthetic public evidence passage only.';

async function fixture(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/lawful-plan-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function source(inbox, slug, { host = 'www.inesss.qc.ca', quote = QUOTE, reviewed = false, invalidReceipt = false, documents = null, originalHash = hash(`original-${slug}`), originalHashes = null } = {}) {
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir, { recursive: true });
  const urls = documents ?? [host.includes('://') ? host : `https://${host}/synthetic.pdf`];
  const payload = {
    '@graph': urls.map((url, index) => ({
      '@type': 'pharm:SourceDraft', reviewStatus: reviewed ? 'reviewed' : 'draft', needsHumanReview: !reviewed,
      sourceDocument: { '@id': url }, sourceQuote: quote, pageNumber: 1,
      ...((originalHashes ? originalHashes[index] : originalHash) ? { sourceHash: originalHashes ? originalHashes[index] : originalHash } : {}),
    })),
  };
  const text = JSON.stringify(payload);
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), text);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({
    status: 'written', contextGraphId: invalidReceipt ? 'other' : 'aipharmagent', slug,
    layer: 'working-memory', shared: false, payloadHash: hash(text),
  }));
  return { dir, sourceHash: hash(text), url: urls[0], originalHash, originalHashes };
}

async function proposal(record, { version = promptVersion, candidates = 1, status = 'review-needed', needsHumanReview = true } = {}) {
  const text = JSON.stringify({
    sourceHash: record.sourceHash, promptVersion: version, status, needsHumanReview,
    result: {
      candidates: Array.from({ length: candidates }, () => ({
        claim: 'Synthetic claim', topic: 'synthetic-topic', jurisdiction: 'QC', effectiveDate: null, uncertainty: 'unknown',
        evidence: [{ segment: 0, pageNumber: 1, quote: QUOTE }],
      })),
      warnings: [],
    },
  });
  await fs.writeFile(path.join(record.dir, `curator-${hash(record.sourceHash + version)}.proposal.json`), text);
  return text;
}

async function rights(record, { sourceHash = record.sourceHash, policy = 'INESSS-attribution', permission = 'permitted', raw = null } = {}) {
  await fs.writeFile(path.join(record.dir, 'publication-eligibility.json'), raw ?? JSON.stringify({
    version: 1, sourceHash, authoritativeOriginal: true, permission, policy,
    reuseScope: 'public-evidence-excerpts-and-derived-claims',
    sourceUrls: ['https://www.inesss.qc.ca/synthetic.pdf'],
    rightsEvidence: { quote: 'Synthetic rights shape, not proof.', url: 'https://www.inesss.qc.ca/synthetic.pdf' },
  }));
}

const accountingRecord = (record, overrides = {}) => ({
  version: 1, sourceHash: record.sourceHash, originalSha256: record.originalHash,
  url: record.url, originalChars: 1, ...overrides,
});

async function publication(record, { accounting = null, asset = undefined } = {}) {
  const entity = {
    '@id': `urn:pharmagent:auto-${hash(`entity-${record.dir}`)}`, '@type': 'pharm:ClinicalCandidate',
    sourceDocument: { '@id': record.url }, sourceQuote: QUOTE, pageNumber: 1,
    reviewStatus: 'automatically-curated', needsHumanReview: true,
    publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
    reuseRightsUrl: { '@id': record.url }, reuseRightsQuote: 'Synthetic grant quote.',
    reuseRightsLocator: 'p.1', reuseAttribution: `Source: ${record.url}`,
    reusePolicy: 'INESSS-attribution', reuseOriginalSha256: record.originalHash,
  };
  const payload = asset !== undefined ? asset : { '@graph': [entity] };
  const payloadHash = hash(JSON.stringify(payload));
  const name = `automated-${payloadHash}`;
  await fs.writeFile(path.join(record.dir, `${name}.jsonld`), JSON.stringify(payload));
  await fs.writeFile(path.join(record.dir, `${name}.receipt.json`), JSON.stringify({
    contextGraphId: 'aipharmagent', sourceSlug: path.basename(record.dir), assetName: name, payloadHash,
    shared: true, sharedAt: '2026-11-03T00:00:00Z',
    publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
  }));
  if (accounting !== null) await fs.writeFile(path.join(record.dir, 'publication-accounting.json'), typeof accounting === 'string' ? accounting : JSON.stringify(accounting));
  return payloadHash;
}

async function snapshot(dir) {
  const result = {};
  for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const target = path.join(dir, entry.name);
    result[entry.name] = entry.isDirectory() ? await snapshot(target) : hash(await fs.readFile(target));
  }
  return result;
}

const bySlug = report => new Map(report.items.filter(item => item.slug).map(item => [item.slug, item]));
const flagsFor = (report, flag) => report.counts.flags[flag];
const attemptFor = (revision, overrides = {}) => ({
  revision, status: 'failed', lastAttemptAt: NOW - 1000, nextAttemptAt: NOW - 1, ...overrides,
});

test('classifies every disposition, keeps overlapping flags and reconciles disjoint counts', async t => {
  const inbox = await fixture(t);
  await source(inbox, id('official-integrity'), { invalidReceipt: true });
  await source(inbox, id('official-phi'), { quote: 'patient: Jean Tremblay' });
  await source(inbox, id('official-hold'));
  const accounting = await source(inbox, id('official-accounting'));
  await proposal(accounting);
  await publication(accounting);
  await source(inbox, id('official-host'), { host: 'example.ca' });
  const missing = await source(inbox, id('official-missing'));
  await fs.rm(path.join(missing.dir, `curator-${hash(missing.sourceHash + promptVersion)}.proposal.json`), { force: true });
  const stale = await source(inbox, id('official-stale'));
  await proposal(stale, { version: 'old-prompt' });
  const invalid = await source(inbox, id('official-invalid'));
  await proposal(invalid, { status: 'accepted' });
  const empty = await source(inbox, id('official-empty'));
  await proposal(empty, { candidates: 0 });
  const recorded = await source(inbox, id('official-rights'));
  await proposal(recorded);
  await rights(recorded);
  const never = await source(inbox, id('official-never'));
  await proposal(never);
  const due = await source(inbox, id('official-due'));
  await proposal(due);
  const deferred = await source(inbox, id('official-deferred'));
  await proposal(deferred);
  const unknown = await source(inbox, id('official-unknown'));
  await proposal(unknown);
  await source(inbox, id('official-reviewed'), { reviewed: true });

  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: [id('official-hold')] });
  const revisions = bySlug(first);
  const attempts = {
    [id('official-due')]: attemptFor(revisions.get(id('official-due')).revision),
    [id('official-deferred')]: attemptFor(revisions.get(id('official-deferred')).revision, { status: 'refused', nextAttemptAt: NOW + 1000 }),
    [id('official-unknown')]: attemptFor(revisions.get(id('official-unknown')).revision, { status: 'mystery' }),
  };
  const before = await snapshot(inbox);
  const report = await lawfulEvidencePlan({ inbox, attempts, quarantine: [id('official-hold')], now: NOW });
  const items = bySlug(report);
  assert.deepEqual(
    Object.fromEntries([...items].map(([slug, item]) => [slug, item.disposition])),
    {
      [id('official-phi')]: 'blocked-privacy',
      [id('official-hold')]: 'blocked-quarantine',
      [id('official-accounting')]: 'blocked-accounting',
      [id('official-host')]: 'blocked-acquisition-unresolved',
      [id('official-missing')]: 'attention-proposal',
      [id('official-stale')]: 'attention-proposal',
      [id('official-invalid')]: 'attention-proposal',
      [id('official-empty')]: 'attention-proposal',
      [id('official-rights')]: 'rights-recorded-unverified',
      [id('official-never')]: 'never-attempted',
      [id('official-due')]: 'retry-due',
      [id('official-deferred')]: 'retry-deferred',
      [id('official-unknown')]: 'unknown-attention',
    },
  );
  assert.equal(items.get(id('official-missing')).reasons[0], 'missing-proposal');
  assert.equal(items.get(id('official-stale')).reasons[0], 'stale-proposal');
  assert.equal(items.get(id('official-invalid')).reasons[0], 'invalid-proposal');
  assert.equal(items.get(id('official-empty')).reasons[0], 'empty-proposal');
  assert.equal(items.get(id('official-unknown')).reasons[0], 'unknown-attempt-state');
  assert.equal(report.items.filter(item => item.slug === null && item.reasons[0] === 'receipt-invalid').length, 1);
  assert.equal(report.scan.unverifiedIdentities, 1);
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
  assert.equal(flagsFor(report, 'unknownAttemptState'), 1);
  assert.equal(items.get(id('official-rights')).rightsRecorded, true);
  assert.equal(items.get(id('official-rights')).acquisitionAuthorized, false);
  assert.equal(items.get(id('official-rights')).publicationEligible, false);
  assert.equal(report.acquisitionAuthorized, false);
  assert.equal(report.publicationEligible, false);
  assert.equal(report.selection.selected.length <= 4, true);
  assert.equal(report.selection.nextState.attemptRecorded, false);
  assert.equal(report.selection.nextState.networkRequested, false);
  assert.equal(report.selection.selected.some(task => [id('official-hold'), id('official-accounting'), id('official-host'), id('official-deferred'), id('official-unknown')].includes(task.slug)), false);
  assert.deepEqual(await snapshot(inbox), before);
});

test('a positive proposal without a rights attempt stays never-attempted and repeated plans are identical and write nothing', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, id('official-idempotent'));
  await proposal(record);
  const before = await snapshot(inbox);
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { calls++; throw new Error('network disabled in test'); };
  try {
    const first = await lawfulEvidencePlan({ inbox, now: NOW });
    const second = await lawfulEvidencePlan({ inbox, now: NOW });
    assert.deepEqual(first, second);
    const item = bySlug(first).get(id('official-idempotent'));
    assert.equal(item.disposition, 'never-attempted');
    assert.equal(item.currentPositiveProposal, true);
    assert.equal(item.rightsRecorded, false);
    assert.equal(item.selected, true);
    assert.equal(first.selection.selected[0].slug, id('official-idempotent'));
    assert.equal(first.selection.selected[0].attemptRecorded, false);
    const rotated = await lawfulEvidencePlan({ inbox, now: NOW, selectLimit: 1, reservations: first.selection.nextState });
    assert.deepEqual(rotated.selection.selected, []);
    assert.equal(bySlug(rotated).get(id('official-idempotent')).selected, false);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(await snapshot(inbox), before);
});

test('unsafe public identities and invalid source names are suppressed, while safe IDs are retained', async t => {
  const inbox = await fixture(t);
  await source(inbox, 'official-123456789');
  await source(inbox, 'official-RAMQ12345678');
  await fs.mkdir(path.join(inbox, 'official-..'));
  const safe = await source(inbox, id('official-safe'));
  await proposal(safe);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  assert.equal(report.scan.unsafeIdentities, 2);
  assert.equal(report.scan.excludedUnsafeNames, 1);
  assert.equal(report.scan.population, 4);
  assert.equal(report.counts.scanned, 3);
  assert.equal(report.items.filter(item => item.slug === null).length, 2);
  assert.equal(bySlug(report).get(id('official-safe')).disposition, 'never-attempted');
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /123456789|official-\.\./);
  assert.doesNotMatch(serialized, /unsafe-identity[^"]*[A-Za-z0-9]{9}/);
});

test('host spoof, credentials, port, fragment, query, encoding and scheme fail closed at the exact canonical host', async t => {
  const inbox = await fixture(t);
  const cases = [
    [id('official-spoof'), 'https://www.inesss.qc.ca@evil.example/x', 'unsupported-source-url'],
    [id('official-credential'), 'https://user:pass@www.inesss.qc.ca/x', 'unsupported-source-url'],
    [id('official-port'), 'https://www.inesss.qc.ca:8443/x', 'unsupported-source-url'],
    [id('official-port443'), 'https://www.inesss.qc.ca:443/x', 'unsupported-source-url'],
    [id('official-fragment'), 'https://www.inesss.qc.ca/x#fragment', 'unsupported-source-url'],
    [id('official-query'), 'https://www.inesss.qc.ca/x?download=1', 'unsupported-source-url'],
    [id('official-http'), 'http://www.inesss.qc.ca/x', 'unsupported-source-url'],
    [id('official-encoded'), 'https://www.inesss.qc.ca%2eevil.example/x', 'unsupported-source-url'],
    [id('official-backslash'), 'https://www.inesss.qc.ca\\@evil.example/x', 'unsupported-source-url'],
    [id('official-suffix'), 'https://www.inesss.qc.ca.evil.example/x', 'unsupported-host'],
    [id('official-uppercase'), 'https://WWW.INESSS.QC.CA/x', 'unsupported-host'],
  ];
  for (const [slug, url] of cases) {
    const record = await source(inbox, slug, { host: url });
    await proposal(record);
  }
  const exact = await source(inbox, id('official-exact'), { host: 'https://www.inesss.qc.ca/x' });
  await proposal(exact);
  const bare = await source(inbox, id('official-bare'), { host: 'https://www.opq.org' });
  await proposal(bare);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const [slug, , reason] of cases) {
    assert.equal(items.get(slug).disposition, 'blocked-acquisition-unresolved', slug);
    assert.equal(items.get(slug).sourceHost, null, slug);
    assert.deepEqual(items.get(slug).reasons, [reason], slug);
    assert.equal(items.get(slug).selected, false, slug);
  }
  assert.equal(items.get(id('official-exact')).disposition, 'never-attempted');
  assert.equal(items.get(id('official-exact')).sourceHost, 'www.inesss.qc.ca');
  assert.equal(items.get(id('official-bare')).sourceHost, 'www.opq.org');
  assert.doesNotMatch(JSON.stringify(report), /evil\.example|user:pass|download=1|#fragment|:8443|%2e/);
});

test('every source segment must carry one consistent source identity', async t => {
  const inbox = await fixture(t);
  const mixed = await source(inbox, id('official-mixed'), {
    documents: ['https://www.opq.org/a.pdf', 'https://www.inesss.qc.ca/b.pdf'],
  });
  await proposal(mixed);
  const foreign = await source(inbox, id('official-foreign'), {
    documents: ['https://www.opq.org/a.pdf', 'https://www.inesss.qc.ca.evil.example/b.pdf'],
  });
  await proposal(foreign);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const slug of [id('official-mixed'), id('official-foreign')]) {
    assert.equal(items.get(slug).disposition, 'blocked-acquisition-unresolved');
    assert.deepEqual(items.get(slug).reasons, ['inconsistent-source-identity']);
    assert.equal(items.get(slug).rightsEvaluable, false);
    assert.equal(items.get(slug).selected, false);
  }
});

test('accounting must bind the exact source, original hash and URL; absent or invalid blocks and is never selected', async t => {
  const inbox = await fixture(t);
  const original = 'b'.repeat(64);
  const absent = await source(inbox, id('official-accounting-absent'));
  await proposal(absent);
  await publication(absent);
  const bound = async (label, overrides = {}) => {
    const record = await source(inbox, id(label), { originalHash: original });
    await proposal(record);
    const payloadHash = await publication(record);
    await fs.writeFile(path.join(record.dir, 'publication-accounting.json'), JSON.stringify(accountingRecord(record, overrides)));
    return { record, payloadHash };
  };
  await bound('official-accounting-empty', { version: 2 });
  const malformed = await source(inbox, id('official-accounting-malformed'), { originalHash: original });
  await proposal(malformed);
  await publication(malformed, { accounting: '{' });
  const directory = await source(inbox, id('official-accounting-dir'), { originalHash: original });
  await proposal(directory);
  await publication(directory);
  await fs.mkdir(path.join(directory.dir, 'publication-accounting.json'));
  const dangling = await source(inbox, id('official-accounting-link'), { originalHash: original });
  await proposal(dangling);
  await publication(dangling);
  await fs.symlink('missing-target', path.join(dangling.dir, 'publication-accounting.json'));
  await bound('official-accounting-original', { originalSha256: 'c'.repeat(64) });
  await bound('official-accounting-url', { url: 'not-a-url' });
  await bound('official-accounting-chars', { originalChars: 0 });
  await bound('official-accounting-format', { originalMediaType: 'text/html' });
  await bound('official-accounting-historical', { historicalPayloadHashes: [ZERO] });
  const valid = await source(inbox, id('official-accounting-valid'), { originalHash: original });
  await proposal(valid);
  const validPayload = await publication(valid);
  await fs.writeFile(path.join(valid.dir, 'publication-accounting.json'),
    JSON.stringify(accountingRecord(valid, { historicalPayloadHashes: [validPayload] })));
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  const blocked = {
    [id('official-accounting-absent')]: 'missing-accounting',
    [id('official-accounting-empty')]: 'invalid-accounting',
    [id('official-accounting-malformed')]: 'invalid-accounting',
    [id('official-accounting-dir')]: 'invalid-accounting',
    [id('official-accounting-link')]: 'invalid-accounting',
    [id('official-accounting-original')]: 'invalid-accounting',
    [id('official-accounting-url')]: 'invalid-accounting',
    [id('official-accounting-chars')]: 'invalid-accounting',
    [id('official-accounting-format')]: 'invalid-accounting',
    [id('official-accounting-historical')]: 'invalid-accounting',
  };
  for (const [slug, reason] of Object.entries(blocked)) {
    assert.equal(items.get(slug).disposition, 'blocked-accounting', slug);
    assert.deepEqual(items.get(slug).reasons, [reason], slug);
    assert.equal(items.get(slug).selected, false, slug);
  }
  assert.equal(items.get(id('official-accounting-valid')).disposition, 'never-attempted');
  assert.equal(items.get(id('official-accounting-valid')).selected, true);
  assert.equal(flagsFor(report, 'invalidAccounting'), 9);
});

test('invalid or absent rights and null-shaped proposals are classified without aborting the report', async t => {
  const inbox = await fixture(t);
  const empty = await source(inbox, id('official-rights-empty'));
  await proposal(empty);
  await rights(empty, { raw: '{}' });
  const malformed = await source(inbox, id('official-rights-malformed'));
  await proposal(malformed);
  await rights(malformed, { raw: '{' });
  const rightsDir = await source(inbox, id('official-rights-dir'));
  await proposal(rightsDir);
  await fs.mkdir(path.join(rightsDir.dir, 'publication-eligibility.json'));
  const nullProposal = await source(inbox, id('official-null-proposal'));
  await fs.writeFile(path.join(nullProposal.dir, `curator-${hash(nullProposal.sourceHash + promptVersion)}.proposal.json`), 'null');
  const arrayProposal = await source(inbox, id('official-array-proposal'));
  await fs.writeFile(path.join(arrayProposal.dir, `curator-${hash(arrayProposal.sourceHash + promptVersion)}.proposal.json`), '[]');
  const absent = await source(inbox, id('official-rights-absent'));
  await proposal(absent);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const slug of [id('official-rights-empty'), id('official-rights-malformed'), id('official-rights-dir')]) {
    assert.equal(items.get(slug).disposition, 'blocked-integrity', slug);
    assert.deepEqual(items.get(slug).reasons, ['invalid-rights-record'], slug);
    assert.equal(items.get(slug).selected, false, slug);
  }
  for (const slug of [id('official-null-proposal'), id('official-array-proposal')]) {
    assert.equal(items.get(slug).disposition, 'attention-proposal', slug);
    assert.deepEqual(items.get(slug).reasons, ['invalid-proposal'], slug);
  }
  assert.equal(items.get(id('official-rights-absent')).disposition, 'never-attempted');
  assert.equal(report.reconciliation.equalsScanned, true);
});

test('fake, mismatched and unknown rights shapes never become acquisition permission', async t => {
  const inbox = await fixture(t);
  const fake = await source(inbox, id('official-fake'));
  await proposal(fake);
  await rights(fake, { permission: 'denied' });
  const mismatch = await source(inbox, id('official-mismatch'));
  await proposal(mismatch);
  await rights(mismatch, { sourceHash: ZERO });
  const unknownPolicy = await source(inbox, id('official-unknown-policy'));
  await proposal(unknownPolicy);
  await rights(unknownPolicy, { policy: 'unknown-policy' });
  const supported = await source(inbox, id('official-supported'));
  await proposal(supported);
  await rights(supported);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const slug of [id('official-fake'), id('official-mismatch'), id('official-unknown-policy')]) {
    assert.equal(items.get(slug).rightsRecorded, false, slug);
    assert.equal(items.get(slug).disposition, 'blocked-integrity', slug);
    assert.deepEqual(items.get(slug).reasons, ['invalid-rights-record'], slug);
    assert.equal(items.get(slug).acquisitionAuthorized, false, slug);
  }
  assert.equal(items.get(id('official-supported')).rightsRecorded, true);
  assert.equal(items.get(id('official-supported')).disposition, 'rights-recorded-unverified');
  assert.equal(items.get(id('official-supported')).acquisitionAuthorized, false);
  assert.equal(items.get(id('official-supported')).publicationEligible, false);
  assert.doesNotMatch(JSON.stringify(report), /permitted|INESSS-attribution|Synthetic rights/);
});

test('fair selection is oldest first, alternates hosts, stops at the limit and never selects terminal holds', async t => {
  const inbox = await fixture(t);
  for (const [slug, host] of [
    [id('official-i-old'), 'www.inesss.qc.ca'], [id('official-i-new'), 'www.inesss.qc.ca'],
    [id('official-o-old'), 'www.opq.org'], [id('official-o-new'), 'www.opq.org'],
  ]) {
    const record = await source(inbox, slug, { host });
    await proposal(record);
  }
  const blockedQuarantine = await source(inbox, id('official-o-held'), { host: 'www.opq.org' });
  await proposal(blockedQuarantine);
  const blockedAccounting = await source(inbox, id('official-i-accounting'), { host: 'www.inesss.qc.ca' });
  await proposal(blockedAccounting);
  await publication(blockedAccounting);
  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: [id('official-o-held')] });
  const revisions = bySlug(first);
  const attempts = {
    [id('official-i-old')]: attemptFor(revisions.get(id('official-i-old')).revision, { lastAttemptAt: NOW - 300, nextAttemptAt: NOW - 1 }),
    [id('official-i-new')]: attemptFor(revisions.get(id('official-i-new')).revision, { lastAttemptAt: NOW - 100, nextAttemptAt: NOW - 1 }),
    [id('official-o-old')]: attemptFor(revisions.get(id('official-o-old')).revision, { status: 'refused', lastAttemptAt: NOW - 400, nextAttemptAt: NOW - 1 }),
    [id('official-o-new')]: attemptFor(revisions.get(id('official-o-new')).revision, { lastAttemptAt: NOW - 200, nextAttemptAt: NOW - 1 }),
    [id('official-o-held')]: attemptFor(revisions.get(id('official-o-held')).revision, { lastAttemptAt: NOW - 500, nextAttemptAt: NOW - 1 }),
    [id('official-i-accounting')]: attemptFor(revisions.get(id('official-i-accounting')).revision, { lastAttemptAt: NOW - 600, nextAttemptAt: NOW - 1 }),
  };
  const all = await lawfulEvidencePlan({ inbox, attempts, quarantine: [id('official-o-held')], now: NOW, selectLimit: 4 });
  assert.deepEqual(all.selection.selected.map(task => task.slug),
    [id('official-i-old'), id('official-o-old'), id('official-i-new'), id('official-o-new')]);
  const one = await lawfulEvidencePlan({ inbox, attempts, quarantine: [id('official-o-held')], now: NOW, selectLimit: 1 });
  assert.deepEqual(one.selection.selected.map(task => task.slug), [id('official-i-old')]);
  const items = bySlug(all);
  assert.equal(items.get(id('official-o-held')).disposition, 'blocked-quarantine');
  assert.equal(items.get(id('official-i-accounting')).disposition, 'blocked-accounting');
  assert.equal(items.get(id('official-o-held')).selected, false);
});

test('the selector returns a proposed selection state that rotates tasks without persistence and validates inputs', () => {
  const items = [
    { slug: id('official-a'), sourceHost: 'www.inesss.qc.ca', disposition: 'never-attempted', revision: 'a'.repeat(64), receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true, priorAttemptAt: 10 },
    { slug: id('official-b'), sourceHost: 'www.opq.org', disposition: 'never-attempted', revision: 'b'.repeat(64), receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true, priorAttemptAt: 20 },
    { slug: id('official-held'), sourceHost: 'www.opq.org', disposition: 'blocked-quarantine', revision: 'c'.repeat(64), receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true, priorAttemptAt: 0 },
  ];
  const first = selectLawfulReviewTasks(items, { now: NOW, limit: 1 });
  assert.deepEqual(first.selected.map(task => task.slug), [id('official-a')]);
  assert.equal(first.nextState.attemptRecorded, false);
  assert.equal(first.nextState.networkRequested, false);
  const second = selectLawfulReviewTasks(items, { now: NOW, limit: 1, reservations: first.nextState });
  assert.deepEqual(second.selected.map(task => task.slug), [id('official-b')]);
  const exhausted = selectLawfulReviewTasks(items, { now: NOW, limit: 1, reservations: second.nextState });
  assert.deepEqual(exhausted.selected, []);
  assert.deepEqual(Object.keys(second.nextState.selections).sort(), [id('official-a'), id('official-b')]);
  const changed = selectLawfulReviewTasks([{ ...items[0], revision: 'd'.repeat(64) }], { now: NOW, limit: 1, reservations: second.nextState });
  assert.deepEqual(changed.selected.map(task => task.slug), [id('official-a')]);
  const unsafe = selectLawfulReviewTasks([{ ...items[0], slug: 'official-patient-Zzsynthetic-Zzperson' }], { now: NOW, limit: 1 });
  assert.deepEqual(unsafe.selected, []);
  assert.doesNotMatch(JSON.stringify(unsafe), /patient|Zzsynthetic/);
  assert.throws(() => selectLawfulReviewTasks(items, { now: NOW, reservations: { selections: { '../x': 'a'.repeat(64) } } }), /Invalid reservation state/);
  assert.throws(() => selectLawfulReviewTasks(items, { now: NOW, reservations: { selections: { [id('official-a')]: 'x' } } }), /Invalid reservation state/);
});

test('changed source or proposal revision invalidates only the matching attempt and keeps holds', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, id('official-revision'));
  await proposal(record);
  const held = await source(inbox, id('official-revision-held'));
  await proposal(held);
  const reviewedHeld = await source(inbox, id('official-reviewed-held'), { reviewed: true });
  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: [id('official-revision-held'), id('official-reviewed-held')] });
  const revisions = bySlug(first);
  const attempts = {
    [id('official-revision')]: attemptFor(revisions.get(id('official-revision')).revision, { lastAttemptAt: NOW - 100, nextAttemptAt: NOW + 5000 }),
    [id('official-revision-held')]: attemptFor(revisions.get(id('official-revision-held')).revision, { lastAttemptAt: NOW - 100, nextAttemptAt: NOW + 5000 }),
  };
  const deferred = await lawfulEvidencePlan({ inbox, attempts, quarantine: [id('official-revision-held'), id('official-reviewed-held')], now: NOW });
  assert.equal(bySlug(deferred).get(id('official-revision')).disposition, 'retry-deferred');
  assert.equal(bySlug(deferred).get(id('official-reviewed-held')).disposition, 'blocked-quarantine');
  await proposal(record, { candidates: 2 });
  await proposal(held, { candidates: 2 });
  const changed = await lawfulEvidencePlan({ inbox, attempts, quarantine: [id('official-revision-held'), id('official-reviewed-held')], now: NOW });
  const item = bySlug(changed).get(id('official-revision'));
  assert.equal(item.disposition, 'never-attempted');
  assert.equal(item.flags.staleAttempt, true);
  assert.equal(bySlug(changed).get(id('official-revision-held')).disposition, 'blocked-quarantine');
  assert.equal(bySlug(changed).get(id('official-revision-held')).selected, false);
  assert.equal(bySlug(changed).get(id('official-reviewed-held')).disposition, 'blocked-quarantine');
  assert.equal(changed.scan.excludedReviewed, 0);
});

test('a recorded rights shape does not override a valid future backoff', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, id('official-rights-backoff'));
  await proposal(record);
  await rights(record);
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const revision = bySlug(first).get(id('official-rights-backoff')).revision;
  const attempts = { [id('official-rights-backoff')]: attemptFor(revision, { status: 'refused', lastAttemptAt: NOW - 100, nextAttemptAt: NOW + 5000 }) };
  const report = await lawfulEvidencePlan({ inbox, attempts, now: NOW });
  const item = bySlug(report).get(id('official-rights-backoff'));
  assert.equal(item.rightsRecorded, true);
  assert.equal(item.disposition, 'retry-deferred');
  assert.equal(item.selected, false);
});

test('malformed supplied attempt state becomes unknown-attention and never echoes caller data', async t => {
  const inbox = await fixture(t);
  for (const slug of [id('official-attempt-null'), id('official-attempt-array'), id('official-attempt-string'),
    id('official-attempt-badrev'), id('official-attempt-badtime'), id('official-attempt-range')]) {
    const record = await source(inbox, slug);
    await proposal(record);
  }
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const revisions = bySlug(first);
  const attempts = {
    [id('official-attempt-null')]: null,
    [id('official-attempt-array')]: [],
    [id('official-attempt-string')]: 'failed',
    [id('official-attempt-badrev')]: { ...attemptFor('x') },
    [id('official-attempt-badtime')]: attemptFor(revisions.get(id('official-attempt-badtime')).revision, { lastAttemptAt: -1 }),
    [id('official-attempt-range')]: attemptFor(revisions.get(id('official-attempt-range')).revision, { nextAttemptAt: NOW + 32 * 24 * 60 * 60 * 1000 }),
  };
  const report = await lawfulEvidencePlan({ inbox, attempts, now: NOW });
  const items = bySlug(report);
  for (const slug of Object.keys(attempts)) {
    assert.equal(items.get(slug).disposition, 'unknown-attention', slug);
    assert.deepEqual(items.get(slug).reasons, ['unknown-attempt-state'], slug);
    assert.equal(items.get(slug).selected, false, slug);
  }
  assert.doesNotMatch(JSON.stringify(report), /SENTINEL|unknown-attempt-state[^"]*failed/);
  await assert.rejects(lawfulEvidencePlan({ inbox, attempts: { '../escape': { revision: ZERO } }, now: NOW }), /Invalid attempt state/);
  await assert.rejects(lawfulEvidencePlan({ inbox, quarantine: ['../escape'], now: NOW }), /validated public IDs/);
});

test('bounded traversal stops at the root and per-folder artifact budgets', async t => {
  const inbox = await fixture(t);
  for (let index = 0; index < 10050; index++) {
    await fs.writeFile(path.join(inbox, `junk-${String(index).padStart(5, '0')}`), '');
  }
  const overflowReport = await lawfulEvidencePlan({ inbox, now: NOW });
  assert.equal(overflowReport.scan.rootVisits, 10000);
  assert.equal(overflowReport.scan.rootVisitLimit, 10000);
  assert.equal(overflowReport.scan.rootTruncated, true);
  assert.equal(overflowReport.scan.complete, false);
  assert.equal(overflowReport.scan.truncated, true);
  assert.equal(overflowReport.scan.ordering, 'bounded-filesystem-encounter');
  assert.equal(overflowReport.scan.globalOrderGuaranteed, false);
  assert.ok(Buffer.byteLength(JSON.stringify(overflowReport), 'utf8') <= 256 * 1024);

  const folder = await fixture(t);
  const record = await source(folder, id('official-artifact-overflow'));
  await proposal(record);
  for (let index = 0; index < 501; index++) await fs.writeFile(path.join(record.dir, `junk-${String(index).padStart(4, '0')}`), '');
  const artifactReport = await lawfulEvidencePlan({ inbox: folder, now: NOW });
  const artifactItem = bySlug(artifactReport).get(id('official-artifact-overflow'));
  assert.equal(artifactItem.disposition, 'blocked-integrity');
  assert.deepEqual(artifactItem.reasons, ['artifact-overflow']);
  assert.equal(artifactItem.selected, false);
  assert.ok(artifactReport.scan.artifactVisits <= 501);

  const proposals = await fixture(t);
  const proposalRecord = await source(proposals, id('official-proposal-overflow'));
  for (let index = 0; index < 33; index++) {
    await fs.writeFile(path.join(proposalRecord.dir, `curator-${hash(`proposal-${index}`)}.proposal.json`), '{}');
  }
  const proposalReport = await lawfulEvidencePlan({ inbox: proposals, now: NOW });
  const proposalItem = bySlug(proposalReport).get(id('official-proposal-overflow'));
  assert.equal(proposalItem.disposition, 'blocked-integrity');
  assert.deepEqual(proposalItem.reasons, ['proposal-overflow']);
  assert.equal(proposalItem.selected, false);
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
  assert.equal(first.scan.complete, false);
  assert.equal(first.scan.omitted, 5);
  assert.equal(first.counts.scanned, 1000);
  assert.equal(first.reconciliation.dispositionsSum, 1000);
  assert.equal(first.counts.dispositions['blocked-integrity'], 1000);
  assert.ok(first.items.length < 1000);
  assert.ok(Buffer.byteLength(JSON.stringify(first), 'utf8') <= 256 * 1024);
  await assert.rejects(lawfulEvidencePlan({ inbox, now: NOW, scanLimit: 1001 }), /scanLimit/);
  await assert.rejects(lawfulEvidencePlan({ inbox, now: NOW, selectLimit: 5 }), /selectLimit/);
  await assert.rejects(lawfulEvidencePlan({ inbox, now: -1 }), /now/);
});

test('reports contain no source text, URLs, paths, sentinels or raw errors and read only the inbox and prompt', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, id('official-sentinel'), { quote: 'SENTINEL-SOURCE-TEXT patient: Jean Tremblay' });
  await proposal(record);
  await rights(record, { raw: JSON.stringify({
    version: 1, sourceHash: record.sourceHash, authoritativeOriginal: true, permission: 'permitted',
    policy: 'INESSS-attribution', reuseScope: 'public-evidence-excerpts-and-derived-claims',
    sourceUrls: ['https://sentinel.example/SENTINEL-URL'],
    rightsEvidence: { quote: 'SENTINEL-RIGHTS-QUOTE', url: 'https://sentinel.example/SENTINEL-GRANT' },
  }) });
  const other = await source(inbox, id('official-error'));
  await proposal(other);
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const attempts = { [id('official-error')]: attemptFor(bySlug(first).get(id('official-error')).revision, { error: 'SENTINEL-ERROR-DETAIL' }) };
  const touched = [];
  const realOpen = fs.open, realOpendir = fs.opendir, realLstat = fs.lstat;
  fs.open = async (file, ...rest) => { touched.push(String(file)); return realOpen.call(fs, file, ...rest); };
  fs.opendir = async (file, ...rest) => { touched.push(String(file)); return realOpendir.call(fs, file, ...rest); };
  fs.lstat = async (file, ...rest) => { touched.push(String(file)); return realLstat.call(fs, file, ...rest); };
  let report;
  try { report = await lawfulEvidencePlan({ inbox, attempts, now: NOW }); }
  finally { fs.open = realOpen; fs.opendir = realOpendir; fs.lstat = realLstat; }
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /SENTINEL|sentinel\.example|patient|Jean|sourceQuote|jsonld|publication-eligibility/);
  assert.doesNotMatch(serialized, /https:\/\//);
  assert.equal(report.items.every(item => item.slug === null || item.slug.startsWith('official-')), true);
  for (const file of touched) {
    const absolute = path.resolve(file);
    assert.ok(absolute === '/' || inbox.startsWith(`${absolute}${path.sep}`) || absolute.startsWith('/proc/self/fd/')
      || absolute.endsWith(path.join('prompts/aipharmagent-curator.md')), file);
    assert.doesNotMatch(absolute, /\.hermes|\/run\/lock|\.env|\.dkg|\/root\/\.config/);
  }
});

test('generated public identity forms are preserved, including long hex/digit and part forms, while arbitrary names are suppressed', async t => {
  const inbox = await fixture(t);
  const forms = [
    `official-${hash('collector').slice(0, 24)}`,
    `official-${'a'.repeat(14)}-${'1'.repeat(64)}`,
    `official-${'b'.repeat(14)}-${'c'.repeat(64)}-part1of2`,
    `pl67-${'d'.repeat(14)}-${'e'.repeat(64)}`,
  ];
  for (const form of forms) await source(inbox, form);
  const unsafe = 'official-patient-Zzsynthetic-Zzperson';
  await source(inbox, unsafe);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  for (const form of forms) assert.equal(bySlug(report).get(form)?.disposition, 'attention-proposal', form);
  assert.equal(report.items.filter(item => item.slug === null).length, 1);
  assert.doesNotMatch(JSON.stringify(report), /patient|Zzsynthetic/);
  const valid = selectLawfulReviewTasks([{
    slug: forms[1], sourceHost: 'www.inesss.qc.ca', disposition: 'never-attempted',
    revision: hash('valid'), receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true, priorAttemptAt: 0,
  }], { now: NOW, limit: 1 });
  assert.deepEqual(valid.selected.map(task => task.slug), [forms[1]]);
  const rejected = selectLawfulReviewTasks([{
    slug: unsafe, sourceHost: 'www.inesss.qc.ca', disposition: 'never-attempted',
    revision: hash('unsafe'), receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true, priorAttemptAt: 0,
  }], { now: NOW, limit: 1 });
  assert.deepEqual(rejected.selected, []);
  assert.doesNotMatch(JSON.stringify(rejected), /patient|Zzsynthetic/);
});

test('selector rotation replays 260 and 1000 tasks at limits 1 and 4, then accepts one empty call', () => {
  const make = count => Array.from({ length: count }, (_, index) => ({
    slug: `official-${'r'.repeat(14)}-${hash(`revision-${index}`)}`,
    sourceHost: index % 2 ? 'www.opq.org' : 'www.inesss.qc.ca',
    disposition: 'never-attempted', revision: hash(`revision-${index}`),
    receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true, priorAttemptAt: index,
  }));
  for (const [count, limit] of [[260, 1], [260, 4], [1000, 1], [1000, 4]]) {
    const items = make(count);
    let state = {};
    const seen = new Set();
    for (let call = 0; call < count + 2; call++) {
      const result = selectLawfulReviewTasks(items, { now: NOW, limit, reservations: state });
      if (!result.selected.length) {
        assert.equal(seen.size, count, `${count}/${limit}`);
        assert.equal(result.nextState.attemptRecorded, false);
        assert.equal(result.nextState.networkRequested, false);
        const repeated = selectLawfulReviewTasks(items, { now: NOW, limit, reservations: result.nextState });
        assert.deepEqual(repeated.selected, []);
        assert.ok(Buffer.byteLength(JSON.stringify(repeated.nextState), 'utf8') < 256 * 1024);
        break;
      }
      for (const task of result.selected) {
        assert.equal(seen.has(task.slug), false, `${count}/${limit} duplicate`);
        seen.add(task.slug);
      }
      state = result.nextState;
    }
    assert.equal(seen.size, count, `${count}/${limit} exhausted`);
  }
});

test('pinned folder identity prevents synthetic leaf substitution from reading outside the inbox', async t => {
  const triggers = ['source', 'receipt', 'proposal', 'accounting', 'rights', 'artifacts'];
  for (const trigger of triggers) {
    const root = await fixture(t);
    const inbox = path.join(root, 'inbox');
    const outside = path.join(root, 'outside');
    await fs.mkdir(inbox);
    await fs.mkdir(outside);
    const slug = id(`official-race-${trigger}`);
    const inside = await source(inbox, slug, { originalHash: 'f'.repeat(64) });
    await proposal(inside);
    await rights(inside);
    await publication(inside, { accounting: accountingRecord(inside) });
    const outsideRecord = await source(outside, slug);
    await proposal(outsideRecord);
    let outsideOpened = false, swapped = false;
    const realOpen = fs.open, realOpendir = fs.opendir, realRename = fs.rename, realSymlink = fs.symlink;
    const swap = async () => {
      swapped = true;
      await realRename(path.join(inbox, slug), path.join(root, `moved-${trigger}`));
      await realSymlink(path.join(outside, slug), path.join(inbox, slug));
    };
    let opendirCalls = 0;
    try {
      fs.open = async (file, ...rest) => {
        const target = String(file);
        if (target.includes(outside)) outsideOpened = true;
        const suffix = trigger === 'source' ? `${slug}.jsonld` : trigger === 'receipt' ? 'intake.receipt.json'
          : trigger === 'proposal' ? '.proposal.json' : trigger === 'accounting' ? 'publication-accounting.json'
            : trigger === 'rights' ? 'publication-eligibility.json' : null;
        if (suffix && !swapped && target.startsWith('/proc/self/fd/') && target.endsWith(suffix)) await swap();
        return realOpen.call(fs, file, ...rest);
      };
      fs.opendir = async (file, ...rest) => {
        const target = String(file);
        opendirCalls++;
        if (trigger === 'artifacts' && !swapped && target.startsWith('/proc/self/fd/') && opendirCalls === 2) await swap();
        return realOpendir.call(fs, file, ...rest);
      };
      const report = await lawfulEvidencePlan({ inbox, now: NOW });
      assert.equal(outsideOpened, false, trigger);
      assert.equal(swapped, true, trigger);
      assert.equal(bySlug(report).get(slug)?.disposition, 'rights-recorded-unverified', trigger);
    } finally {
      fs.open = realOpen;
      fs.opendir = realOpendir;
    }
  }
});

test('pinned ancestor identity survives replacement of an ancestor with a symlink', async t => {
  const root = await fixture(t);
  const parent = path.join(root, 'parent');
  const inbox = path.join(parent, 'inbox');
  const outsideParent = path.join(root, 'outside-parent');
  await fs.mkdir(inbox, { recursive: true });
  await fs.mkdir(path.join(outsideParent, 'inbox'), { recursive: true });
  const slug = id('official-ancestor-race');
  await proposal(await source(inbox, slug));
  await proposal(await source(path.join(outsideParent, 'inbox'), slug, { invalidReceipt: true }));
  let outsideOpened = false, swapped = false;
  const realOpen = fs.open, realRename = fs.rename, realSymlink = fs.symlink;
  try {
    fs.open = async (file, ...rest) => {
      const target = String(file);
      if (target.includes(outsideParent)) outsideOpened = true;
      if (!swapped && target.startsWith('/proc/self/fd/') && target.endsWith('/inbox')) {
        swapped = true;
        await realRename(parent, path.join(root, 'parent-moved'));
        await realSymlink(outsideParent, parent);
      }
      return realOpen.call(fs, file, ...rest);
    };
    const report = await lawfulEvidencePlan({ inbox, now: NOW });
    assert.equal(swapped, true);
    assert.equal(outsideOpened, false);
    assert.equal(bySlug(report).get(slug)?.disposition, 'never-attempted');
  } finally { fs.open = realOpen; }
});


test('the --lawful-plan CLI is read-only and rejects every other argument', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, id('official-cli'));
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
  assert.deepEqual(parsed.selection.selected.map(task => task.slug), [id('official-cli')]);
  assert.deepEqual(await snapshot(inbox), before);
  for (const args of [['nope'], ['--lawful-plan', 'extra'], ['--lawful-plan=1']]) {
    const bad = run(args);
    assert.equal(bad.status, 1, args.join(' '));
    assert.match(bad.stderr, /no private details emitted/);
    assert.doesNotMatch(bad.stderr, /official-cli|Synthetic/);
  }
});

test('generated-format folders need source and receipt provenance before an identity is emitted', async t => {
  const inbox = await fixture(t);
  const empty = `official-zzperson-${hash('empty-folder')}`;
  await fs.mkdir(path.join(inbox, empty));
  const corrupt = await source(inbox, id('official-corrupt'));
  await fs.writeFile(path.join(corrupt.dir, `${id('official-corrupt')}.jsonld`), 'not json');
  const valid = await source(inbox, id('official-valid-provenance'));
  await proposal(valid);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, new RegExp(empty));
  assert.doesNotMatch(serialized, /zzperson/);
  assert.equal(bySlug(report).get(id('official-valid-provenance')).disposition, 'never-attempted');
  assert.equal(report.items.filter(item => item.slug === null && item.reasons[0] === 'source-invalid').length, 2);
  assert.equal(report.scan.unverifiedIdentities, 2);
  const base = {
    slug: id('official-selector-proof'), sourceHost: 'www.inesss.qc.ca', disposition: 'never-attempted',
    revision: hash('selector-proof'), priorAttemptAt: 0,
  };
  assert.deepEqual(selectLawfulReviewTasks([base], { now: NOW, limit: 1 }).selected, []);
  assert.deepEqual(selectLawfulReviewTasks([{ ...base, receiptVerified: true, currentPositiveProposal: false, rightsEvaluable: true }], { now: NOW, limit: 1 }).selected, []);
  assert.deepEqual(selectLawfulReviewTasks([{ ...base, receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true }], { now: NOW, limit: 1 }).selected.map(task => task.slug), [base.slug]);
});

test('undeclared accounting requires one uniform valid embedded original hash across every segment', async t => {
  const inbox = await fixture(t);
  const uniformHash = 'a'.repeat(64);
  const mixedHash = 'b'.repeat(64);
  const uniform = await source(inbox, id('official-original-uniform'), { documents: ['https://www.opq.org/x.pdf', 'https://www.opq.org/x.pdf'], originalHash: uniformHash, originalHashes: [uniformHash, uniformHash] });
  await proposal(uniform);
  await publication(uniform, { accounting: accountingRecord({ ...uniform, originalHash: uniformHash }) });
  const mixed = await source(inbox, id('official-original-mixed'), { documents: ['https://www.opq.org/x.pdf', 'https://www.opq.org/x.pdf'], originalHash: uniformHash, originalHashes: [uniformHash, mixedHash] });
  await proposal(mixed);
  await publication(mixed, { accounting: accountingRecord({ ...mixed, originalHash: uniformHash }) });
  const missing = await source(inbox, id('official-original-missing'), { documents: ['https://www.opq.org/x.pdf', 'https://www.opq.org/x.pdf'], originalHash: uniformHash, originalHashes: [uniformHash, null] });
  await proposal(missing);
  await publication(missing, { accounting: accountingRecord({ ...missing, originalHash: uniformHash }) });
  const declaredHash = 'c'.repeat(64);
  const declared = await source(inbox, id('official-original-declared'), { quote: `Original PDF SHA256: ${declaredHash}`, originalHash: uniformHash });
  await fs.writeFile(path.join(declared.dir, 'publication-accounting.json'), JSON.stringify(accountingRecord({ ...declared, originalHash: declaredHash })));
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  assert.equal(bySlug(report).get(id('official-original-uniform')).disposition, 'never-attempted');
  assert.equal(bySlug(report).get(id('official-original-uniform')).selected, true);
  for (const slug of [id('official-original-mixed'), id('official-original-missing')]) {
    assert.equal(bySlug(report).get(slug).disposition, 'blocked-accounting', slug);
    assert.deepEqual(bySlug(report).get(slug).reasons, ['invalid-accounting'], slug);
    assert.equal(bySlug(report).get(slug).selected, false, slug);
  }
  assert.equal(bySlug(report).get(id('official-original-declared')).disposition, 'attention-proposal');
  assert.equal(bySlug(report).get(id('official-original-declared')).flags.invalidAccounting, false);
});

test('strict A1 publication facts reject null, empty and malformed entity graphs even with matching digests', async t => {
  const inbox = await fixture(t);
  const cases = [
    ['official-publication-null', null],
    ['official-publication-object', {}],
    ['official-publication-empty', { '@graph': [] }],
    ['official-publication-entity', { '@graph': [{}] }],
    ['official-publication-source', { '@graph': [{ sourceDocument: { '@id': 'https://evil.example/x' } }] }],
    ['official-publication-blank-attr', { '@graph': [{
      '@id': 'urn:pharmagent:auto-blank', '@type': 'pharm:ClinicalCandidate',
      sourceDocument: { '@id': 'https://www.inesss.qc.ca/synthetic.pdf' },
      sourceQuote: 'Synthetic grant quote.', pageNumber: 1,
      reviewStatus: 'automatically-curated', needsHumanReview: true,
      publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
      reuseRightsUrl: { '@id': 'https://www.inesss.qc.ca/synthetic.pdf' },
      reuseRightsQuote: 'Synthetic grant quote.', reuseRightsLocator: 'p.1', reuseAttribution: '   ',
      reusePolicy: 'INESSS-attribution', reuseOriginalSha256: hash(`original-${id('official-publication-blank-attr')}`),
    }] }],
    ['official-publication-wrong-type', { '@graph': [{
      '@id': 'urn:pharmagent:auto-wrong-type', '@type': 'pharm:SourceDraft',
      sourceDocument: { '@id': 'https://www.inesss.qc.ca/synthetic.pdf' },
      sourceQuote: 'Synthetic grant quote.', pageNumber: 1,
      reviewStatus: 'automatically-curated', needsHumanReview: true,
      publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
      reuseRightsUrl: { '@id': 'https://www.inesss.qc.ca/synthetic.pdf' },
      reuseRightsQuote: 'Synthetic grant quote.', reuseRightsLocator: 'p.1', reuseAttribution: 'INESSS',
      reusePolicy: 'INESSS-attribution', reuseOriginalSha256: hash(`original-${id('official-publication-wrong-type')}`),
    }] }],
  ];
  for (const [label, asset] of cases) {
    const record = await source(inbox, id(label));
    await proposal(record);
    const payloadHash = await publication(record, { asset });
    await fs.writeFile(path.join(record.dir, 'publication-accounting.json'),
      JSON.stringify(accountingRecord(record, { historicalPayloadHashes: [payloadHash] })));
  }
  const valid = await source(inbox, id('official-publication-valid'));
  await proposal(valid);
  const validPayload = await publication(valid);
  await fs.writeFile(path.join(valid.dir, 'publication-accounting.json'),
    JSON.stringify(accountingRecord(valid, { historicalPayloadHashes: [validPayload] })));
  const before = await snapshot(inbox);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  for (const [label] of cases) {
    const item = bySlug(report).get(id(label));
    assert.ok(['blocked-accounting', 'blocked-integrity'].includes(item.disposition), label);
    assert.equal(item.selected, false, label);
  }
  assert.equal(bySlug(report).get(id('official-publication-valid')).disposition, 'never-attempted');
  assert.equal(bySlug(report).get(id('official-publication-valid')).selected, true);
  assert.doesNotMatch(JSON.stringify(report), /Synthetic grant quote|sourceQuote|sourceDocument/);
  assert.deepEqual(await snapshot(inbox), before);
});

test('selector rejects over-bound or duplicate review items before returning unusable state', () => {
  const item = index => ({
    slug: `official-${'z'.repeat(14)}-${hash(`bound-${index}`)}`,
    sourceHost: index % 2 ? 'www.opq.org' : 'www.inesss.qc.ca',
    disposition: 'never-attempted', revision: hash(`bound-revision-${index}`),
    receiptVerified: true, currentPositiveProposal: true, rightsEvaluable: true, priorAttemptAt: index,
  });
  const thousand = Array.from({ length: 1000 }, (_, index) => item(index));
  const state = {
    selections: Object.fromEntries(thousand.map(record => [record.slug, record.revision])),
    rotation: { next: 'www.inesss.qc.ca' },
  };
  assert.throws(() => selectLawfulReviewTasks([...thousand, item(1000), item(1001), item(1002), item(1003)],
    { now: NOW, limit: 4, reservations: state }), /Too many review items/);
  assert.throws(() => selectLawfulReviewTasks([...thousand, item(1000)], { now: NOW, limit: 1 }), /Too many review items/);
  assert.throws(() => selectLawfulReviewTasks([thousand[0], thousand[0]], { now: NOW, limit: 1 }), /Duplicate review item identity/);
  const exhausted = selectLawfulReviewTasks(thousand, { now: NOW, limit: 1, reservations: state });
  assert.deepEqual(exhausted.selected, []);
  assert.equal(Object.keys(exhausted.nextState.selections).length, 1000);
});
