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

async function source(inbox, slug, { host = 'www.inesss.qc.ca', quote = QUOTE, reviewed = false, invalidReceipt = false, documents = null } = {}) {
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir, { recursive: true });
  const urls = documents ?? [host.includes('://') ? host : `https://${host}/synthetic.pdf`];
  const payload = {
    '@graph': urls.map(url => ({
      '@type': 'pharm:SourceDraft', reviewStatus: reviewed ? 'reviewed' : 'draft', needsHumanReview: !reviewed,
      sourceDocument: { '@id': url }, sourceQuote: quote, pageNumber: 1,
    })),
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

const accountingRecord = record => ({
  version: 1, sourceHash: record.sourceHash, originalSha256: 'a'.repeat(64),
  url: 'https://www.inesss.qc.ca/synthetic.pdf', originalChars: 1,
});

async function publication(record, { accounting = null } = {}) {
  const asset = { '@graph': [] };
  const payloadHash = hash(JSON.stringify(asset));
  const name = `automated-${payloadHash}`;
  await fs.writeFile(path.join(record.dir, `${name}.jsonld`), JSON.stringify(asset));
  await fs.writeFile(path.join(record.dir, `${name}.receipt.json`), JSON.stringify({
    contextGraphId: 'aipharmagent', sourceSlug: path.basename(record.dir), assetName: name, payloadHash,
    shared: true, sharedAt: '2026-11-03T00:00:00Z',
    publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
  }));
  if (accounting !== null) await fs.writeFile(path.join(record.dir, 'publication-accounting.json'), typeof accounting === 'string' ? accounting : JSON.stringify(accounting));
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
  await source(inbox, 'official-integrity', { invalidReceipt: true });
  await source(inbox, 'official-phi', { quote: 'patient: Jean Tremblay' });
  await source(inbox, 'official-hold');
  const accounting = await source(inbox, 'official-accounting');
  await proposal(accounting);
  await publication(accounting);
  await source(inbox, 'official-host', { host: 'example.ca' });
  const missing = await source(inbox, 'official-missing');
  await fs.rm(path.join(missing.dir, `curator-${hash(missing.sourceHash + promptVersion)}.proposal.json`), { force: true });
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
    'official-due': attemptFor(revisions.get('official-due').revision),
    'official-deferred': attemptFor(revisions.get('official-deferred').revision, { status: 'refused', nextAttemptAt: NOW + 1000 }),
    'official-unknown': attemptFor(revisions.get('official-unknown').revision, { status: 'mystery' }),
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
  assert.equal(flagsFor(report, 'unknownAttemptState'), 1);
  assert.equal(items.get('official-rights').rightsRecorded, true);
  assert.equal(items.get('official-rights').acquisitionAuthorized, false);
  assert.equal(items.get('official-rights').publicationEligible, false);
  assert.equal(report.acquisitionAuthorized, false);
  assert.equal(report.publicationEligible, false);
  assert.equal(report.selection.selected.length <= 4, true);
  assert.equal(report.selection.nextState.attemptRecorded, false);
  assert.equal(report.selection.nextState.networkRequested, false);
  assert.equal(report.selection.selected.some(task => ['official-hold', 'official-accounting', 'official-host', 'official-deferred', 'official-unknown'].includes(task.slug)), false);
  assert.deepEqual(await snapshot(inbox), before);
});

test('a positive proposal without a rights attempt stays never-attempted and repeated plans are identical and write nothing', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, 'official-idempotent');
  await proposal(record);
  const before = await snapshot(inbox);
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { calls++; throw new Error('network disabled in test'); };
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
    assert.equal(first.selection.selected[0].attemptRecorded, false);
    const rotated = await lawfulEvidencePlan({ inbox, now: NOW, selectLimit: 1, reservations: first.selection.nextState.selections });
    assert.deepEqual(rotated.selection.selected, []);
    assert.equal(bySlug(rotated).get('official-idempotent').selected, false);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(await snapshot(inbox), before);
});

test('unsafe public identities and invalid source names are suppressed, while safe IDs are retained', async t => {
  const inbox = await fixture(t);
  await source(inbox, 'official-123456789');
  await source(inbox, 'official-RAMQ12345678');
  await fs.mkdir(path.join(inbox, 'official-..'));
  const safe = await source(inbox, 'official-safe');
  await proposal(safe);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  assert.equal(report.scan.unsafeIdentities, 2);
  assert.equal(report.scan.excludedUnsafeNames, 1);
  assert.equal(report.scan.population, 4);
  assert.equal(report.counts.scanned, 3);
  assert.equal(report.items.filter(item => item.slug === null).length, 2);
  assert.equal(bySlug(report).get('official-safe').disposition, 'never-attempted');
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /123456789|official-\.\./);
  assert.doesNotMatch(serialized, /unsafe-identity[^"]*[A-Za-z0-9]{9}/);
});

test('host spoof, credentials, port, fragment, query, encoding and scheme fail closed at the exact canonical host', async t => {
  const inbox = await fixture(t);
  const cases = [
    ['official-spoof', 'https://www.inesss.qc.ca@evil.example/x', 'unsupported-source-url'],
    ['official-credential', 'https://user:pass@www.inesss.qc.ca/x', 'unsupported-source-url'],
    ['official-port', 'https://www.inesss.qc.ca:8443/x', 'unsupported-source-url'],
    ['official-port443', 'https://www.inesss.qc.ca:443/x', 'unsupported-source-url'],
    ['official-fragment', 'https://www.inesss.qc.ca/x#fragment', 'unsupported-source-url'],
    ['official-query', 'https://www.inesss.qc.ca/x?download=1', 'unsupported-source-url'],
    ['official-http', 'http://www.inesss.qc.ca/x', 'unsupported-source-url'],
    ['official-encoded', 'https://www.inesss.qc.ca%2eevil.example/x', 'unsupported-source-url'],
    ['official-backslash', 'https://www.inesss.qc.ca\\@evil.example/x', 'unsupported-source-url'],
    ['official-suffix', 'https://www.inesss.qc.ca.evil.example/x', 'unsupported-host'],
    ['official-uppercase', 'https://WWW.INESSS.QC.CA/x', 'unsupported-host'],
  ];
  for (const [slug, url] of cases) {
    const record = await source(inbox, slug, { host: url });
    await proposal(record);
  }
  const exact = await source(inbox, 'official-exact', { host: 'https://www.inesss.qc.ca/x' });
  await proposal(exact);
  const bare = await source(inbox, 'official-bare', { host: 'https://www.opq.org' });
  await proposal(bare);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const [slug, , reason] of cases) {
    assert.equal(items.get(slug).disposition, 'blocked-acquisition-unresolved', slug);
    assert.equal(items.get(slug).sourceHost, null, slug);
    assert.deepEqual(items.get(slug).reasons, [reason], slug);
    assert.equal(items.get(slug).selected, false, slug);
  }
  assert.equal(items.get('official-exact').disposition, 'never-attempted');
  assert.equal(items.get('official-exact').sourceHost, 'www.inesss.qc.ca');
  assert.equal(items.get('official-bare').sourceHost, 'www.opq.org');
  assert.doesNotMatch(JSON.stringify(report), /evil\.example|user:pass|download=1|#fragment|:8443|%2e/);
});

test('every source segment must carry one consistent source identity', async t => {
  const inbox = await fixture(t);
  const mixed = await source(inbox, 'official-mixed', {
    documents: ['https://www.opq.org/a.pdf', 'https://www.inesss.qc.ca/b.pdf'],
  });
  await proposal(mixed);
  const foreign = await source(inbox, 'official-foreign', {
    documents: ['https://www.opq.org/a.pdf', 'https://www.inesss.qc.ca.evil.example/b.pdf'],
  });
  await proposal(foreign);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const slug of ['official-mixed', 'official-foreign']) {
    assert.equal(items.get(slug).disposition, 'blocked-acquisition-unresolved');
    assert.deepEqual(items.get(slug).reasons, ['inconsistent-source-identity']);
    assert.equal(items.get(slug).rightsEvaluable, false);
    assert.equal(items.get(slug).selected, false);
  }
});

test('accounting absent or invalid blocks and is never selected; a valid bound record does not', async t => {
  const inbox = await fixture(t);
  const absent = await source(inbox, 'official-accounting-absent');
  await proposal(absent);
  await publication(absent);
  const empty = await source(inbox, 'official-accounting-empty');
  await proposal(empty);
  await publication(empty, { accounting: '{}' });
  const malformed = await source(inbox, 'official-accounting-malformed');
  await proposal(malformed);
  await publication(malformed, { accounting: '{' });
  const directory = await source(inbox, 'official-accounting-dir');
  await proposal(directory);
  await publication(directory);
  await fs.mkdir(path.join(directory.dir, 'publication-accounting.json'));
  const dangling = await source(inbox, 'official-accounting-link');
  await proposal(dangling);
  await publication(dangling);
  await fs.symlink('missing-target', path.join(dangling.dir, 'publication-accounting.json'));
  const valid = await source(inbox, 'official-accounting-valid');
  await proposal(valid);
  await publication(valid, { accounting: accountingRecord(valid) });
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  const blocked = {
    'official-accounting-absent': 'missing-accounting',
    'official-accounting-empty': 'invalid-accounting',
    'official-accounting-malformed': 'invalid-accounting',
    'official-accounting-dir': 'invalid-accounting',
    'official-accounting-link': 'invalid-accounting',
  };
  for (const [slug, reason] of Object.entries(blocked)) {
    assert.equal(items.get(slug).disposition, 'blocked-accounting', slug);
    assert.deepEqual(items.get(slug).reasons, [reason], slug);
    assert.equal(items.get(slug).selected, false, slug);
  }
  assert.equal(items.get('official-accounting-valid').disposition, 'never-attempted');
  assert.equal(items.get('official-accounting-valid').selected, true);
  assert.equal(flagsFor(report, 'invalidAccounting'), 4);
});

test('invalid or absent rights and null-shaped proposals are classified without aborting the report', async t => {
  const inbox = await fixture(t);
  const empty = await source(inbox, 'official-rights-empty');
  await proposal(empty);
  await rights(empty, { raw: '{}' });
  const malformed = await source(inbox, 'official-rights-malformed');
  await proposal(malformed);
  await rights(malformed, { raw: '{' });
  const rightsDir = await source(inbox, 'official-rights-dir');
  await proposal(rightsDir);
  await fs.mkdir(path.join(rightsDir.dir, 'publication-eligibility.json'));
  const nullProposal = await source(inbox, 'official-null-proposal');
  await fs.writeFile(path.join(nullProposal.dir, `curator-${hash(nullProposal.sourceHash + promptVersion)}.proposal.json`), 'null');
  const arrayProposal = await source(inbox, 'official-array-proposal');
  await fs.writeFile(path.join(arrayProposal.dir, `curator-${hash(arrayProposal.sourceHash + promptVersion)}.proposal.json`), '[]');
  const absent = await source(inbox, 'official-rights-absent');
  await proposal(absent);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const slug of ['official-rights-empty', 'official-rights-malformed', 'official-rights-dir']) {
    assert.equal(items.get(slug).disposition, 'blocked-integrity', slug);
    assert.deepEqual(items.get(slug).reasons, ['invalid-rights-record'], slug);
    assert.equal(items.get(slug).selected, false, slug);
  }
  for (const slug of ['official-null-proposal', 'official-array-proposal']) {
    assert.equal(items.get(slug).disposition, 'attention-proposal', slug);
    assert.deepEqual(items.get(slug).reasons, ['invalid-proposal'], slug);
  }
  assert.equal(items.get('official-rights-absent').disposition, 'never-attempted');
  assert.equal(report.reconciliation.equalsScanned, true);
});

test('fake, mismatched and unknown rights shapes never become acquisition permission', async t => {
  const inbox = await fixture(t);
  const fake = await source(inbox, 'official-fake');
  await proposal(fake);
  await rights(fake, { permission: 'denied' });
  const mismatch = await source(inbox, 'official-mismatch');
  await proposal(mismatch);
  await rights(mismatch, { sourceHash: ZERO });
  const unknownPolicy = await source(inbox, 'official-unknown-policy');
  await proposal(unknownPolicy);
  await rights(unknownPolicy, { policy: 'unknown-policy' });
  const supported = await source(inbox, 'official-supported');
  await proposal(supported);
  await rights(supported);
  const report = await lawfulEvidencePlan({ inbox, now: NOW });
  const items = bySlug(report);
  for (const slug of ['official-fake', 'official-mismatch', 'official-unknown-policy']) {
    assert.equal(items.get(slug).rightsRecorded, false, slug);
    assert.equal(items.get(slug).disposition, 'blocked-integrity', slug);
    assert.deepEqual(items.get(slug).reasons, ['invalid-rights-record'], slug);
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
  for (const [slug, host] of [
    ['official-i-old', 'www.inesss.qc.ca'], ['official-i-new', 'www.inesss.qc.ca'],
    ['official-o-old', 'www.opq.org'], ['official-o-new', 'www.opq.org'],
  ]) {
    const record = await source(inbox, slug, { host });
    await proposal(record);
  }
  const blockedQuarantine = await source(inbox, 'official-o-held', { host: 'www.opq.org' });
  await proposal(blockedQuarantine);
  const blockedAccounting = await source(inbox, 'official-i-accounting', { host: 'www.inesss.qc.ca' });
  await proposal(blockedAccounting);
  await publication(blockedAccounting);
  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: ['official-o-held'] });
  const revisions = bySlug(first);
  const attempts = {
    'official-i-old': attemptFor(revisions.get('official-i-old').revision, { lastAttemptAt: NOW - 300, nextAttemptAt: NOW - 1 }),
    'official-i-new': attemptFor(revisions.get('official-i-new').revision, { lastAttemptAt: NOW - 100, nextAttemptAt: NOW - 1 }),
    'official-o-old': attemptFor(revisions.get('official-o-old').revision, { status: 'refused', lastAttemptAt: NOW - 400, nextAttemptAt: NOW - 1 }),
    'official-o-new': attemptFor(revisions.get('official-o-new').revision, { lastAttemptAt: NOW - 200, nextAttemptAt: NOW - 1 }),
    'official-o-held': attemptFor(revisions.get('official-o-held').revision, { lastAttemptAt: NOW - 500, nextAttemptAt: NOW - 1 }),
    'official-i-accounting': attemptFor(revisions.get('official-i-accounting').revision, { lastAttemptAt: NOW - 600, nextAttemptAt: NOW - 1 }),
  };
  const all = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-o-held'], now: NOW, selectLimit: 4 });
  assert.deepEqual(all.selection.selected.map(task => task.slug),
    ['official-o-old', 'official-i-old', 'official-o-new', 'official-i-new']);
  const one = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-o-held'], now: NOW, selectLimit: 1 });
  assert.deepEqual(one.selection.selected.map(task => task.slug), ['official-o-old']);
  const items = bySlug(all);
  assert.equal(items.get('official-o-held').disposition, 'blocked-quarantine');
  assert.equal(items.get('official-i-accounting').disposition, 'blocked-accounting');
  assert.equal(items.get('official-o-held').selected, false);
});

test('the selector returns a proposed selection state that rotates tasks without persistence and validates inputs', () => {
  const items = [
    { slug: 'official-a', sourceHost: 'www.inesss.qc.ca', disposition: 'never-attempted', revision: 'a'.repeat(64), rightsEvaluable: true, priorAttemptAt: 10 },
    { slug: 'official-b', sourceHost: 'www.opq.org', disposition: 'never-attempted', revision: 'b'.repeat(64), rightsEvaluable: true, priorAttemptAt: 20 },
    { slug: 'official-held', sourceHost: 'www.opq.org', disposition: 'blocked-quarantine', revision: 'c'.repeat(64), rightsEvaluable: true, priorAttemptAt: 0 },
  ];
  const first = selectLawfulReviewTasks(items, { now: NOW, limit: 1 });
  assert.deepEqual(first.selected.map(task => task.slug), ['official-a']);
  assert.equal(first.nextState.attemptRecorded, false);
  assert.equal(first.nextState.networkRequested, false);
  const second = selectLawfulReviewTasks(items, { now: NOW, limit: 1, reservations: first.nextState.selections });
  assert.deepEqual(second.selected.map(task => task.slug), ['official-b']);
  const exhausted = selectLawfulReviewTasks(items, { now: NOW, limit: 1, reservations: second.nextState.selections });
  assert.deepEqual(exhausted.selected, []);
  assert.deepEqual(Object.keys(second.nextState.selections).sort(), ['official-a', 'official-b']);
  const changed = selectLawfulReviewTasks([{ ...items[0], revision: 'd'.repeat(64) }], { now: NOW, limit: 1, reservations: second.nextState.selections });
  assert.deepEqual(changed.selected.map(task => task.slug), ['official-a']);
  const unsafe = selectLawfulReviewTasks([{ ...items[0], slug: 'official-123456789' }], { now: NOW, limit: 1 });
  assert.deepEqual(unsafe.selected, []);
  assert.doesNotMatch(JSON.stringify(unsafe), /123456789/);
  assert.throws(() => selectLawfulReviewTasks(items, { now: NOW, reservations: { '../x': { revision: 'a'.repeat(64), proposedAt: 1 } } }), /Invalid reservation state/);
  assert.throws(() => selectLawfulReviewTasks(items, { now: NOW, reservations: { 'official-a': { revision: 'x', proposedAt: 1 } } }), /Invalid reservation state/);
});

test('changed source or proposal revision invalidates only the matching attempt and keeps holds', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, 'official-revision');
  await proposal(record);
  const held = await source(inbox, 'official-revision-held');
  await proposal(held);
  const reviewedHeld = await source(inbox, 'official-reviewed-held', { reviewed: true });
  const first = await lawfulEvidencePlan({ inbox, now: NOW, quarantine: ['official-revision-held', 'official-reviewed-held'] });
  const revisions = bySlug(first);
  const attempts = {
    'official-revision': attemptFor(revisions.get('official-revision').revision, { lastAttemptAt: NOW - 100, nextAttemptAt: NOW + 5000 }),
    'official-revision-held': attemptFor(revisions.get('official-revision-held').revision, { lastAttemptAt: NOW - 100, nextAttemptAt: NOW + 5000 }),
  };
  const deferred = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-revision-held', 'official-reviewed-held'], now: NOW });
  assert.equal(bySlug(deferred).get('official-revision').disposition, 'retry-deferred');
  assert.equal(bySlug(deferred).get('official-reviewed-held').disposition, 'blocked-quarantine');
  await proposal(record, { candidates: 2 });
  await proposal(held, { candidates: 2 });
  const changed = await lawfulEvidencePlan({ inbox, attempts, quarantine: ['official-revision-held', 'official-reviewed-held'], now: NOW });
  const item = bySlug(changed).get('official-revision');
  assert.equal(item.disposition, 'never-attempted');
  assert.equal(item.flags.staleAttempt, true);
  assert.equal(bySlug(changed).get('official-revision-held').disposition, 'blocked-quarantine');
  assert.equal(bySlug(changed).get('official-revision-held').selected, false);
  assert.equal(bySlug(changed).get('official-reviewed-held').disposition, 'blocked-quarantine');
  assert.equal(changed.scan.excludedReviewed, 0);
});

test('a recorded rights shape does not override a valid future backoff', async t => {
  const inbox = await fixture(t);
  const record = await source(inbox, 'official-rights-backoff');
  await proposal(record);
  await rights(record);
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const revision = bySlug(first).get('official-rights-backoff').revision;
  const attempts = { 'official-rights-backoff': attemptFor(revision, { status: 'refused', lastAttemptAt: NOW - 100, nextAttemptAt: NOW + 5000 }) };
  const report = await lawfulEvidencePlan({ inbox, attempts, now: NOW });
  const item = bySlug(report).get('official-rights-backoff');
  assert.equal(item.rightsRecorded, true);
  assert.equal(item.disposition, 'retry-deferred');
  assert.equal(item.selected, false);
});

test('malformed supplied attempt state becomes unknown-attention and never echoes caller data', async t => {
  const inbox = await fixture(t);
  for (const slug of ['official-attempt-null', 'official-attempt-array', 'official-attempt-string',
    'official-attempt-badrev', 'official-attempt-badtime', 'official-attempt-range']) {
    const record = await source(inbox, slug);
    await proposal(record);
  }
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const revisions = bySlug(first);
  const attempts = {
    'official-attempt-null': null,
    'official-attempt-array': [],
    'official-attempt-string': 'failed',
    'official-attempt-badrev': { ...attemptFor('x') },
    'official-attempt-badtime': attemptFor(revisions.get('official-attempt-badtime').revision, { lastAttemptAt: -1 }),
    'official-attempt-range': attemptFor(revisions.get('official-attempt-range').revision, { nextAttemptAt: NOW + 32 * 24 * 60 * 60 * 1000 }),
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
  const record = await source(folder, 'official-artifact-overflow');
  await proposal(record);
  for (let index = 0; index < 501; index++) await fs.writeFile(path.join(record.dir, `junk-${String(index).padStart(4, '0')}`), '');
  const artifactReport = await lawfulEvidencePlan({ inbox: folder, now: NOW });
  const artifactItem = bySlug(artifactReport).get('official-artifact-overflow');
  assert.equal(artifactItem.disposition, 'blocked-integrity');
  assert.deepEqual(artifactItem.reasons, ['artifact-overflow']);
  assert.equal(artifactItem.selected, false);
  assert.ok(artifactReport.scan.artifactVisits <= 501);

  const proposals = await fixture(t);
  const proposalRecord = await source(proposals, 'official-proposal-overflow');
  for (let index = 0; index < 33; index++) {
    await fs.writeFile(path.join(proposalRecord.dir, `curator-${hash(`proposal-${index}`)}.proposal.json`), '{}');
  }
  const proposalReport = await lawfulEvidencePlan({ inbox: proposals, now: NOW });
  const proposalItem = bySlug(proposalReport).get('official-proposal-overflow');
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
  const record = await source(inbox, 'official-sentinel', { quote: 'SENTINEL-SOURCE-TEXT patient: Jean Tremblay' });
  await proposal(record);
  await rights(record, { raw: JSON.stringify({
    version: 1, sourceHash: record.sourceHash, authoritativeOriginal: true, permission: 'permitted',
    policy: 'INESSS-attribution', reuseScope: 'public-evidence-excerpts-and-derived-claims',
    sourceUrls: ['https://sentinel.example/SENTINEL-URL'],
    rightsEvidence: { quote: 'SENTINEL-RIGHTS-QUOTE', url: 'https://sentinel.example/SENTINEL-GRANT' },
  }) });
  const other = await source(inbox, 'official-error');
  await proposal(other);
  const first = await lawfulEvidencePlan({ inbox, now: NOW });
  const attempts = { 'official-error': attemptFor(bySlug(first).get('official-error').revision, { error: 'SENTINEL-ERROR-DETAIL' }) };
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
    assert.ok(absolute.startsWith(inbox) || inbox.startsWith(`${absolute}${path.sep}`)
      || absolute.endsWith(path.join('prompts/aipharmagent-curator.md')), file);
    assert.doesNotMatch(absolute, /\.hermes|\/run\/lock|\.env|\.dkg|\/root\/\.config/);
  }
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
