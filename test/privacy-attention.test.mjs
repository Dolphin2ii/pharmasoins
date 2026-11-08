import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { collect } from '../scripts/collect.mjs';
import { ingest, IntakePrivacyRefusal } from '../scripts/intake.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const safe = 'Public pharmacy guidance without identifying information. '.repeat(3);

async function receiptFor(inbox) {
  const slug = `synthetic-${randomUUID()}`;
  const payload = { '@id': 'urn:synthetic:reference', text: 'Public synthetic reference' };
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), JSON.stringify(payload));
  const receipt = { slug, status: 'written', contextGraphId: 'aipharmagent', layer: 'working-memory', shared: false, payloadHash: sha(JSON.stringify(payload)) };
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify(receipt));
  return receipt;
}

async function temporary(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/privacy-attention-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function collectorOptions(stateFile, inbox, ingestFn) {
  const url = 'https://www.inesss.qc.ca/guide.html';
  return {
    stateFile, inbox,
    config: { version: 1, sources: [{ id: 'official', seed: url, mode: 'direct' }] },
    fetcher: async () => new Response('Public synthetic source text'),
    ingest: ingestFn,
    limit: 1,
  };
}

test('typed pre-write intake privacy refusal leaves no inbox write', async t => {
  const inbox = await temporary(t);
  const previous = process.env.AIPHARM_INBOX;
  process.env.AIPHARM_INBOX = inbox;
  t.after(() => { if (previous === undefined) delete process.env.AIPHARM_INBOX; else process.env.AIPHARM_INBOX = previous; });
  await assert.rejects(ingest({ text: `${safe}\nPatient: Tremblay` }, {}), error => error instanceof IntakePrivacyRefusal && error.category === 'intake-privacy-block' && error.preWrite === true);
  assert.deepEqual(await fs.readdir(inbox), []);
});

test('typed pre-write privacy refusal is degraded attention with persisted soft backoff and recovery', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  let calls = 0;
  let refusal = true;
  const ingestFn = async () => {
    calls++;
    if (refusal) throw new IntakePrivacyRefusal();
    return receiptFor(inbox);
  };
  const options = collectorOptions(stateFile, inbox, ingestFn);
  let report = await collect(options);
  assert.equal(report.status, 'degraded');
  assert.equal(report.errors[0].category, 'intake-privacy-block');
  assert.equal(report.unresolved, 1);
  let state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  const url = options.config.sources[0].seed;
  assert.equal(state.failures[url].failed, false);
  assert.equal(state.failures[url].category, 'intake-privacy-block');
  assert.ok(state.failures[url].until > Date.now());
  const before = calls;
  report = await collect(options);
  assert.equal(calls, before, 'soft privacy backoff defers the retry');
  assert.equal(report.deferred, 1);
  state.failures[url].until = Date.now() - 1;
  await fs.writeFile(stateFile, JSON.stringify(state));
  refusal = false;
  report = await collect(options);
  assert.equal(report.status, 'completed');
  state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[url], undefined);
});

test('an untyped privacy-looking message stays a hard intake failure', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const options = collectorOptions(stateFile, inbox, async () => { throw new Error('Possible PHI in source; de-identify before intake'); });
  const report = await collect(options);
  assert.equal(report.status, 'failed');
  assert.equal(report.errors[0].category, 'intake-failed');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[options.config.sources[0].seed], undefined, 'untyped failures are not persisted as soft attention');
});

test('a post-write or untyped typed-shape refusal stays hard', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const options = collectorOptions(stateFile, inbox, async () => {
    await fs.mkdir(path.join(inbox, 'partial-source'), { recursive: true });
    const error = new Error('Possible PHI after partial write');
    Object.assign(error, { name: 'IntakePrivacyRefusal', category: 'intake-privacy-block', preWrite: false });
    throw error;
  });
  const report = await collect(options);
  assert.equal(report.status, 'failed');
  assert.equal(report.errors[0].category, 'intake-failed');
  assert.deepEqual(await fs.readdir(path.join(inbox, 'partial-source')), [], 'partial write is not repaired or treated as attention');
});

test('a plain Error with the old typed shape and preWrite:true is not a typed refusal', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const options = collectorOptions(stateFile, inbox, async () => {
    await fs.mkdir(path.join(inbox, 'partial-shape'), { recursive: true });
    throw Object.assign(new Error('Possible PHI with forged typed shape'), { name: 'IntakePrivacyRefusal', category: 'intake-privacy-block', preWrite: true });
  });
  const report = await collect(options);
  assert.equal(report.status, 'failed');
  assert.equal(report.errors[0].category, 'intake-failed');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[options.config.sources[0].seed], undefined, 'no soft attention is persisted for a non-instance error');
});

test('a typed privacy refusal cannot downgrade an existing hard failure', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const url = 'https://www.inesss.qc.ca/guide.html';
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, documents: {}, attempts: {},
    failures: { [url]: { count: 1, until: Date.now() - 1, category: 'receipt-integrity', failed: true } } }));
  const report = await collect(collectorOptions(stateFile, inbox, async () => { throw new IntakePrivacyRefusal(); }));
  assert.equal(report.status, 'failed');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[url].failed, true);
  assert.equal(state.failures[url].category, 'receipt-integrity');
});

test('the revised contract may soften only a prior hard privacy refusal, not unrelated integrity', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const url = 'https://www.inesss.qc.ca/guide.html';
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, documents: {}, attempts: {},
    failures: { [url]: { count: 1, until: Date.now() - 1, category: 'intake-privacy-block', failed: true } } }));
  const report = await collect(collectorOptions(stateFile, inbox, async () => { throw new IntakePrivacyRefusal(); }));
  assert.equal(report.status, 'degraded');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[url].failed, false);
  assert.equal(state.failures[url].category, 'intake-privacy-block');
});
