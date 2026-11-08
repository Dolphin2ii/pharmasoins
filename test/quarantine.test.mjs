import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { collect, loadQuarantine, officialUrl, quarantineKey } from '../scripts/collect.mjs';
import { addQuarantine, releaseQuarantine } from '../scripts/quarantine.mjs';
import { acquireOwnerLock, releaseOwnerLock } from '../scripts/owner-lock.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const URL_ONE = 'https://www.inesss.qc.ca/guide.html';
const URL_TWO = 'https://www.opq.org/guide.html';

async function temporary(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/quarantine-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function entry(url, overrides = {}) {
  return { url: officialUrl(url), slug: 'official-abc', quarantineDir: 'data/quarantine/official-abc', reason: 'Reviewed quarantine', owner: 'owner', addedAt: new Date().toISOString(), ...overrides };
}

async function save(file, entries, released = []) {
  await fs.writeFile(file, JSON.stringify({ version: 1, entries: Object.fromEntries(entries.map(item => [quarantineKey(item.url), item])), released }));
}

async function syntheticReceipt(inbox) {
  const slug = `synthetic-${randomUUID()}`;
  const payload = { '@id': 'urn:synthetic:reference', text: 'Public synthetic reference' };
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), JSON.stringify(payload));
  const receipt = { slug, status: 'written', contextGraphId: 'aipharmagent', layer: 'working-memory', shared: false, payloadHash: sha(JSON.stringify(payload)) };
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify(receipt));
  return receipt;
}

function directOptions({ stateFile, inbox, quarantineFile, urls }) {
  return {
    stateFile, inbox, quarantineFile, limit: 5,
    config: { version: 1, sources: urls.map((url, index) => ({ id: `source-${index}`, seed: url, mode: 'direct' })) },
    fetcher: async url => new Response(`Public synthetic source ${url}`, { headers: { 'content-type': 'text/plain' } }),
    ingest: async () => syntheticReceipt(inbox),
  };
}

test('quarantine identity uses the existing acquisition canonicalization and malformed state fails closed', async t => {
  const dir = await temporary(t);
  const file = path.join(dir, 'quarantine.json');
  assert.equal(quarantineKey(`${URL_ONE}#section`), quarantineKey(URL_ONE));
  assert.notEqual(quarantineKey(URL_ONE), quarantineKey(`${URL_ONE}?variant=1`));
  await fs.writeFile(file, '{}');
  await assert.rejects(loadQuarantine(file), /Invalid quarantine state/);
  await fs.writeFile(file, JSON.stringify({ version: 1, entries: { nothex: entry(URL_ONE) }, released: [] }));
  await assert.rejects(loadQuarantine(file), /Invalid quarantine state/);
  await fs.writeFile(file, JSON.stringify({ version: 1, entries: { [quarantineKey(URL_ONE)]: { ...entry(URL_ONE), url: `${URL_ONE}#fragment` } }, released: [] }));
  await assert.rejects(loadQuarantine(file), /Invalid quarantine state/);
  const link = path.join(dir, 'link.json');
  await fs.writeFile(path.join(dir, 'real.json'), JSON.stringify({ version: 1, entries: {}, released: [] }));
  await fs.symlink('real.json', link);
  await assert.rejects(loadQuarantine(link), /Invalid quarantine state/);
  const oversized = path.join(dir, 'oversized.json');
  await fs.writeFile(oversized, 'x'.repeat(256 * 1024 + 1));
  await assert.rejects(loadQuarantine(oversized), /Invalid quarantine state/);
  const legacyReleased = path.join(dir, 'legacy-released.json');
  await fs.writeFile(legacyReleased, JSON.stringify({ version: 1, entries: {}, released: [{ ...entry(URL_ONE), releasedAt: new Date().toISOString() }] }));
  await assert.rejects(loadQuarantine(legacyReleased), /Invalid quarantine state/, 'released history without separate release attribution fails closed');
});

test('a quarantined direct source is never fetched or ingested while unrelated sources proceed', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const quarantineFile = path.join(dir, 'quarantine.json');
  await save(quarantineFile, [entry(URL_ONE)]);
  const calls = [];
  const options = directOptions({ stateFile, inbox, quarantineFile, urls: [URL_ONE, URL_TWO] });
  options.fetcher = async url => { calls.push(url); return new Response(`Public synthetic source ${url}`, { headers: { 'content-type': 'text/plain' } }); };
  let report = await collect(options);
  assert.deepEqual(calls, [URL_TWO]);
  assert.deepEqual(report.ingested, [URL_TWO]);
  assert.equal(report.quarantined, 1);
  assert.equal(report.status, 'completed');
  calls.length = 0;
  report = await collect(options);
  assert.deepEqual(calls, [URL_TWO], 'the quarantined URL stays skipped across a reload; the unrelated unchanged source is re-verified');
  assert.equal(report.quarantined, 1);
  assert.deepEqual(report.unchanged, [URL_TWO]);
});

test('a rediscovered quarantined link is not fetched or ingested', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const quarantineFile = path.join(dir, 'quarantine.json');
  await save(quarantineFile, [entry(URL_ONE)]);
  const calls = [];
  const index = `https://www.inesss.qc.ca/index.html`;
  const unrelated = 'https://www.inesss.qc.ca/guide-two.html';
  const report = await collect({
    stateFile, inbox, quarantineFile, limit: 5,
    config: { version: 1, sources: [{ id: 'index', seed: index, pathPattern: 'guide', relevancePattern: 'guide' }] },
    fetcher: async url => {
      calls.push(url);
      if (url === index) return new Response(`<a href="${URL_ONE}">Guide</a><a href="${unrelated}">Guide two</a>`, { headers: { 'content-type': 'text/html' } });
      return new Response('Public synthetic source', { headers: { 'content-type': 'text/plain' } });
    },
    ingest: async () => syntheticReceipt(inbox),
  });
  assert.deepEqual(calls, [index, unrelated], 'only the index and the unrelated link are acquired');
  assert.deepEqual(report.ingested, [unrelated]);
  assert.equal(report.quarantined, 1);
});

test('malformed quarantine state stops collection before any fetch', async t => {
  const dir = await temporary(t);
  const stateFile = path.join(dir, 'state.json');
  const inbox = path.join(dir, 'inbox');
  const quarantineFile = path.join(dir, 'quarantine.json');
  await fs.writeFile(quarantineFile, JSON.stringify({ version: 1, entries: [], released: [] }));
  let fetched = false;
  await assert.rejects(collect({ ...directOptions({ stateFile, inbox, quarantineFile, urls: [URL_ONE] }), fetcher: async () => { fetched = true; } }), /Invalid quarantine state/);
  assert.equal(fetched, false);
});

test('explicit add verifies the exact URL/slug/receipt binding; release is audited and re-enables acquisition', async t => {
  const dir = await temporary(t);
  const inbox = path.join(dir, 'inbox');
  const quarantineFile = path.join(dir, 'quarantine.json');
  const stateFile = path.join(dir, 'state.json');
  const quarantineDir = path.join(dir, 'quarantine-folder');
  const slug = 'official-abc';
  await fs.mkdir(quarantineDir, { recursive: true });
  const source = { '@graph': [{ sourceDocument: { '@id': URL_ONE }, sourceHash: sha('source') }] };
  await fs.writeFile(path.join(quarantineDir, `${slug}.jsonld`), JSON.stringify(source));
  await fs.writeFile(path.join(quarantineDir, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: sha(JSON.stringify(source)) }));
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, documents: { [URL_ONE]: { slug } }, failures: {} }));
  await assert.rejects(addQuarantine({ file: quarantineFile, stateFile, url: URL_TWO, slug, quarantineDir, reason: 'Reviewed', owner: 'owner' }), /does not bind/);
  const added = await addQuarantine({ file: quarantineFile, stateFile, url: URL_ONE, slug, quarantineDir, reason: 'Reviewed', owner: 'owner' });
  assert.equal(added.status, 'quarantined');
  assert.equal((await loadQuarantine(quarantineFile)).entries[quarantineKey(URL_ONE)].slug, slug);
  const calls = [];
  const options = { ...directOptions({ stateFile, inbox, quarantineFile, urls: [URL_ONE] }), fetcher: async url => { calls.push(url); return new Response('Public synthetic', { headers: { 'content-type': 'text/plain' } }); } };
  await collect(options);
  assert.deepEqual(calls, []);
  const released = await releaseQuarantine({ file: quarantineFile, url: URL_ONE, reason: 'Owner release after review', owner: 'release-owner' });
  assert.equal(released.status, 'released');
  const state = await loadQuarantine(quarantineFile);
  assert.equal(Object.keys(state.entries).length, 0);
  assert.equal(state.released.length, 1);
  assert.equal(state.released[0].owner, 'owner');
  assert.equal(state.released[0].reason, 'Reviewed');
  assert.equal(state.released[0].releaseOwner, 'release-owner');
  assert.equal(state.released[0].releaseReason, 'Owner release after review');
  calls.length = 0;
  await collect(options);
  assert.deepEqual(calls, [URL_ONE]);
  const stateAfterRelease = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  delete stateAfterRelease.documents[URL_ONE];
  await fs.writeFile(stateFile, JSON.stringify(stateAfterRelease));
  const reAdded = await addQuarantine({ file: quarantineFile, stateFile, url: URL_ONE, slug, quarantineDir, reason: 'Re-reviewed', owner: 'owner' });
  assert.equal(reAdded.status, 'quarantined');
  const stateAfter = await loadQuarantine(quarantineFile);
  assert.equal(Object.keys(stateAfter.entries).length, 1);
  assert.equal(stateAfter.released.length, 1, 'release history is retained across re-quarantine');
});

test('quarantine-aware failure reporting suppresses only a bound missing checkpoint', async t => {
  const direct = async (failures, slug = 'official-abc') => {
    const dir = await temporary(t);
    const stateFile = path.join(dir, 'state.json');
    const inbox = path.join(dir, 'inbox');
    const quarantineFile = path.join(dir, 'quarantine.json');
    await save(quarantineFile, [entry(URL_ONE, { slug })]);
    await fs.writeFile(stateFile, JSON.stringify({ version: 1, attempts: {}, documents: { [URL_ONE]: { slug: 'official-abc' } }, failures }));
    const calls = [];
    const report = await collect({ ...directOptions({ stateFile, inbox, quarantineFile, urls: [URL_ONE] }), fetcher: async url => { calls.push(url); return new Response('Public synthetic', { headers: { 'content-type': 'text/plain' } }); } });
    return { report, calls };
  };
  const missing = await direct({ [URL_ONE]: { count: 1, until: Date.now() - 1, category: 'checkpoint-missing', failed: true } });
  assert.deepEqual(missing.calls, []);
  assert.equal(missing.report.unresolved, 0);
  assert.equal(missing.report.status, 'completed');

  const staleIntegrity = await direct({ [URL_ONE]: { count: 1, until: Date.now() - 1, category: 'receipt-integrity', failed: true } });
  assert.equal(staleIntegrity.report.unresolved, 1);
  assert.equal(staleIntegrity.report.status, 'failed', 'unrelated hard integrity stays visible for a direct quarantined seed');

  const unbound = await direct({ [URL_ONE]: { count: 1, until: Date.now() - 1, category: 'checkpoint-missing', failed: true } }, 'official-other');
  assert.equal(unbound.report.unresolved, 1);
  assert.equal(unbound.report.status, 'failed', 'a slug-binding mismatch is not suppressed');

  // Rediscovered candidates follow the same predicate.
  const rediscovered = async (failures) => {
    const dir = await temporary(t);
    const stateFile = path.join(dir, 'state.json');
    const inbox = path.join(dir, 'inbox');
    const quarantineFile = path.join(dir, 'quarantine.json');
    await save(quarantineFile, [entry(URL_ONE)]);
    await fs.writeFile(stateFile, JSON.stringify({ version: 1, attempts: {}, documents: { [URL_ONE]: { slug: 'official-abc' } }, failures }));
    const report = await collect({
      stateFile, inbox, quarantineFile, limit: 5,
      config: { version: 1, sources: [{ id: 'index', seed: 'https://www.inesss.qc.ca/index.html', pathPattern: 'guide', relevancePattern: 'guide' }] },
      fetcher: async url => url.includes('index') ? new Response(`<a href="${URL_ONE}">Guide</a>`, { headers: { 'content-type': 'text/html' } }) : new Response('unexpected', { headers: { 'content-type': 'text/plain' } }),
      ingest: async () => { throw new Error('must not ingest'); },
    });
    return report;
  };
  const rediscoveredMissing = await rediscovered({ [URL_ONE]: { count: 1, until: Date.now() - 1, category: 'checkpoint-missing', failed: true } });
  assert.equal(rediscoveredMissing.unresolved, 0);
  assert.equal(rediscoveredMissing.status, 'completed');
  const rediscoveredIntegrity = await rediscovered({ [URL_ONE]: { count: 1, until: Date.now() - 1, category: 'receipt-integrity', failed: true } });
  assert.equal(rediscoveredIntegrity.unresolved, 1);
  assert.equal(rediscoveredIntegrity.status, 'failed');

  const outOfCatalog = await direct({
    [URL_ONE]: { count: 1, until: Date.now() - 1, category: 'receipt-integrity', failed: true },
    'https://www.inesss.qc.ca/unlisted.html': { count: 1, until: Date.now() - 1, category: 'receipt-integrity', failed: true },
  });
  assert.equal(outOfCatalog.report.status, 'failed');
  assert.equal(outOfCatalog.report.unresolved, 1, 'out-of-catalog stale state is not double counted');
});

test('add re-verifies the slug binding inside the shared lock and rejects a stale binding', async t => {
  const dir = await temporary(t);
  const quarantineFile = path.join(dir, 'quarantine.json');
  const stateFile = path.join(dir, 'state.json');
  const quarantineDir = path.join(dir, 'quarantine-folder');
  const slug = 'official-old';
  await fs.mkdir(quarantineDir, { recursive: true });
  const source = { '@graph': [{ sourceDocument: { '@id': URL_ONE } }] };
  await fs.writeFile(path.join(quarantineDir, `${slug}.jsonld`), JSON.stringify(source));
  await fs.writeFile(path.join(quarantineDir, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: sha(JSON.stringify(source)) }));
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, documents: { [URL_ONE]: { slug } }, failures: {} }));
  const lockPath = `${quarantineFile}.lock`;
  const lock = await acquireOwnerLock(lockPath);
  const adding = addQuarantine({ file: quarantineFile, stateFile, url: URL_ONE, slug, quarantineDir, reason: 'Reviewed', owner: 'owner', timeoutMs: 2000 });
  await new Promise(resolve => setTimeout(resolve, 100));
  const changed = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  changed.documents[URL_ONE].slug = 'official-new';
  await fs.writeFile(stateFile, JSON.stringify(changed));
  await releaseOwnerLock(lockPath, lock);
  await assert.rejects(adding, /binds a different slug/);
  assert.equal(Object.keys((await loadQuarantine(quarantineFile)).entries).length, 0);
});

test('a concurrent add cannot commit while a collector holds the acquisition lock', async t => {
  const dir = await temporary(t);
  const inbox = path.join(dir, 'inbox');
  const stateFile = path.join(dir, 'state.json');
  const quarantineFile = path.join(dir, 'quarantine.json');
  const quarantineDir = path.join(dir, 'quarantine-folder');
  const slug = 'official-abc';
  await fs.mkdir(quarantineDir, { recursive: true });
  const source = { '@graph': [{ sourceDocument: { '@id': URL_ONE } }] };
  await fs.writeFile(path.join(quarantineDir, `${slug}.jsonld`), JSON.stringify(source));
  await fs.writeFile(path.join(quarantineDir, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: sha(JSON.stringify(source)) }));
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, documents: { [URL_ONE]: { slug } }, failures: {} }));
  let releaseFetch;
  let signalStarted;
  const gate = new Promise(resolve => { releaseFetch = resolve; });
  const started = new Promise(resolve => { signalStarted = resolve; });
  const options = { ...directOptions({ stateFile, inbox, quarantineFile, urls: [URL_ONE] }),
    fetcher: async () => { signalStarted(); await gate; return new Response('Public synthetic', { headers: { 'content-type': 'text/plain' } }); } };
  const running = collect(options);
  await started;
  await assert.rejects(addQuarantine({ file: quarantineFile, stateFile, url: URL_ONE, slug, quarantineDir, reason: 'Reviewed', owner: 'owner', timeoutMs: 150 }), /busy/);
  assert.equal(Object.keys((await loadQuarantine(quarantineFile)).entries).length, 0, 'no disposition commit while collection holds the lock');
  releaseFetch();
  await running;
  const afterRun = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  afterRun.documents[URL_ONE] = { ...(afterRun.documents[URL_ONE] || {}), slug };
  await fs.writeFile(stateFile, JSON.stringify(afterRun));
  const added = await addQuarantine({ file: quarantineFile, stateFile, url: URL_ONE, slug, quarantineDir, reason: 'Reviewed', owner: 'owner' });
  assert.equal(added.status, 'quarantined');
  const calls = [];
  await collect({ ...directOptions({ stateFile, inbox, quarantineFile, urls: [URL_ONE] }), fetcher: async url => { calls.push(url); return new Response('Public synthetic', { headers: { 'content-type': 'text/plain' } }); } });
  assert.deepEqual(calls, [], 'a collection started after the effective commit never fetches the excluded URL');
});
