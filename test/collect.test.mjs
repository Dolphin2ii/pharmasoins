import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { collect as collectSources, discover, fetchBounded, officialUrl, MAX_BYTES } from "../scripts/collect.mjs";
import { createHash, randomUUID } from "node:crypto";
import { ALLOWED_HOSTS } from "../scripts/intake.mjs";


async function syntheticReceipt(inbox) {
  const slug = `synthetic-${randomUUID()}`;
  const payload = { "@id": "urn:synthetic:reference", text: "Public synthetic reference" };
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), JSON.stringify(payload));
  const receipt = { slug, status: "written", contextGraphId: "aipharmagent", layer: "working-memory", shared: false, payloadHash: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
  await fs.writeFile(path.join(dir, "intake.receipt.json"), JSON.stringify(receipt));
  return receipt;
}

function collect(options) {
  const inbox = options.inbox || path.join(path.dirname(options.stateFile), "inbox");
  const mock = options.ingest;
  return collectSources({ ...options, inbox, ...(mock ? { ingest: async (...args) => {
    const receipt = await mock(...args);
    return receipt ?? syntheticReceipt(inbox);
  } } : {}) });
}

test("PIQ official hosts are accepted across collection and intake, not lookalikes", () => {
  for (const host of ["msss.gouv.qc.ca", "publications.msss.gouv.qc.ca"]) {
    const url = `https://${host}/public-reference`;
    assert.equal(new URL(officialUrl(url)).hostname, host);
    assert.equal(ALLOWED_HOSTS.has(host), true);
    assert.throws(() => officialUrl(`https://${host}.evil.test/public-reference`));
    assert.equal(ALLOWED_HOSTS.has(`${host}.evil.test`), false);
  }
});

const seed = "https://www.inesss.qc.ca/index.html";
const first = "https://www.inesss.qc.ca/guides/first.html";
const second = "https://www.inesss.qc.ca/guides/second.html";
const source = { id: "test", seed, pathPattern: "^/guides/[^/]+\\.html$", relevancePattern: "guide" };
const config = { version: 1, sources: [source] };
const html = '<a href="/guides/first.html">Guide one</a><a href="/guides/second.html">Guide two</a>';
const response = (text, type = "text/html") => new Response(text, { headers: { "content-type": type } });
async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "collect-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, "private", "state.json");
}

test("discovery accepts only relevant same-host official links and deduplicates", () => {
  const links = discover(`${html}<a href='/guides/first.html#section'>Guide again</a>
    <a href='https://example.org/guides/x.html'>Guide</a><a href='/login'>Guide</a>
    <a href='https://www.ramq.gouv.qc.ca/guides/x.html'>Guide</a>
    <a href='/guides/x.html?download=1'>Guide</a><a href='http://www.inesss.qc.ca/guides/x.html'>Guide</a>`, source);
  assert.deepEqual(links, [first, second]);
  assert.throws(() => officialUrl("https://www.inesss.qc.ca:8443/private"));
  assert.throws(() => officialUrl("https://user@www.inesss.qc.ca/private"));
  assert.throws(() => officialUrl("https://www.inesss.qc.ca.evil.test"));
});

test('INESSS index retains French CDM clinical originals without widening the host or unrelated paths', async () => {
  const catalog = JSON.parse(await fs.readFile(new URL('../official-sources.json', import.meta.url), 'utf8'));
  const guo = catalog.sources.find(source => source.id === 'inesss-guidelines');
  const paths = [
    '/fileadmin/doc/CDM/UsageOptimal/Guides-serieI/Guide_InfectionUrinaire.pdf',
    '/fileadmin/doc/CDM/UsageOptimal/Guides-serieI/Guide-Rhinosinusite-Adulte.pdf',
    '/fileadmin/doc/INESSS/Outils/Guide_test.pdf',
  ];
  // The scheduled catalog must keep the same clinical paths as the base seed.
  const config = await fs.readFile(new URL('../scripts/discovery-feedback.mjs', import.meta.url), 'utf8');
  assert.ok(config.includes(JSON.stringify(guo.pathPattern)), 'Adaptive catalog retains the same INESSS path filter');
  const anchors = paths.map(url => `<a href="${url}">Guide d’usage optimal</a>`).join('');
  const excluded = '<a href="/fileadmin/doc/CDM/Other/Guide_test.pdf">Guide</a><a href="https://evil.example/fileadmin/doc/CDM/UsageOptimal/Guides-serieI/Guide_test.pdf">Guide</a>';
  assert.deepEqual(discover(anchors + excluded, guo), paths.map(url => `https://www.inesss.qc.ca${url}`));
});

test("bounded fetch rejects redirects, errors, unsupported and oversized bodies", async () => {
  await assert.rejects(fetchBounded(first, async (_url, options) => {
    assert.equal(options.redirect, "error");
    // The honest identity must reach the edge intact: LégisQuébec serves the ASCII
    // `Mozilla/5.0 (compatible; AI-PharmAgent/...)` form and refuses a bare or non-ASCII token.
    assert.match(options.headers["User-Agent"], /^Mozilla\/5\.0 \(compatible; AI-PharmAgent\/0\.1; \+https:\/\/aipharmagent\.com/);
    assert.match(options.headers["User-Agent"], /^[\x20-\x7e]+$/);
    assert.match(options.headers.Accept, /^text\/html/);
    return new Response("redirect", { status: 302 });
  }), /Fetch 302/);
  await assert.rejects(fetchBounded(first, async () => new Response("blocked", { status: 403 })), /403/);
  await assert.rejects(fetchBounded(first, async () => response("x", "image/png")), /Unsupported/);
  await assert.rejects(fetchBounded(first, async () => new Response("x", { headers: { "content-type": "text/html", "content-length": MAX_BYTES + 1 } })), /over 8 MB/);
  await assert.rejects(fetchBounded(first, async () => response(new Uint8Array(MAX_BYTES + 1))), /over 8 MB/);
});

test("dry-run discovers without ingesting or creating state", async (t) => {
  const stateFile = await temporary(t);
  let calls = 0;
  const report = await collect({ config, stateFile, dryRun: true, fetcher: async () => { calls++; return response(html); }, ingest: () => assert.fail("No ingestion in dry-run") });
  assert.deepEqual(report.discovered, [first, second]);
  assert.equal(calls, 1);
  await assert.rejects(fs.stat(path.dirname(stateFile)), { code: "ENOENT" });
});

test("successful ingestion alone is remembered; failure retried; updates reingested", async (t) => {
  const stateFile = await temporary(t);
  let changed = false;
  let fail = true;
  const ingestions = [];
  const options = { config, stateFile, fetcher: async (url) => response(url === seed ? html : `${url} source content with enough text ${changed ? "changed" : "original"}`),
    ingest: async (input, options) => {
      assert.equal(options.dryRun, false);
      assert.match(input.name, /^official-[a-f0-9]{24}$/);
      assert.ok(input.source.startsWith("https://www.inesss.qc.ca/"));
      ingestions.push(input.source);
      if (input.source === second && fail) throw new Error("WM unavailable");
    } };
  let report = await collect(options);
  assert.deepEqual(report.ingested, [first]);
  assert.match(report.errors[0].error, /WM unavailable/);
  let state = JSON.parse(await fs.readFile(stateFile, "utf8"));
  assert.deepEqual(Object.keys(state.documents), [first]);
  assert.equal((await fs.stat(stateFile)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.dirname(stateFile))).mode & 0o777, 0o700);
  fail = false;
  report = await collect(options);
  assert.deepEqual(report.ingested, [second]);
  assert.deepEqual(report.unchanged, [first]);
  assert.equal(ingestions.filter((url) => url === first).length, 1);
  changed = true;
  report = await collect(options);
  assert.equal(report.ingested.length, 2);
  state = JSON.parse(await fs.readFile(stateFile, "utf8"));
  assert.equal(Object.keys(state.documents).length, 2);
  assert.equal(report.shared, false);
});

test("document attempt limit and total fetch budget include failed requests", async (t) => {
  const stateFile = await temporary(t);
  let requests = 0;
  const options = { config, stateFile, limit: 1, maxPages: 2, fetcher: async (url) => { requests++; return url === seed ? response(html) : new Response("unavailable", { status: 503 }); }, ingest: () => assert.fail("No failed fetch ingestion") };
  const report = await collect(options);
  assert.equal(requests, 2);
  assert.equal(report.errors.length, 1);
  const state = JSON.parse(await fs.readFile(stateFile, "utf8"));
  assert.deepEqual(state.documents, {});
  assert.ok(state.attempts[first]);
});

test("PDF bytes are private temporary files, retain URL provenance, then removed", async (t) => {
  const stateFile = await temporary(t);
  let savedFile;
  const report = await collect({ config, stateFile, limit: 1, fetcher: async (url) => url === seed ? response(html) : response("%PDF fake fixture", "application/pdf"), ingest: async ({ file, source }) => {
    savedFile = file;
    assert.equal(source, first);
    assert.equal(await fs.readFile(file, "utf8"), "%PDF fake fixture");
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  } });
  assert.deepEqual(report.ingested, [first]);
  await assert.rejects(fs.stat(savedFile), { code: "ENOENT" });
});

test("a failed index is reported without blocking a working source", async (t) => {
  const stateFile = await temporary(t);
  const report = await collect({ config: { version: 1, sources: [{ ...source, seed: "https://www.ramq.gouv.qc.ca/index.html" }, source] }, stateFile, dryRun: true,
    fetcher: async (url) => url === seed ? response(html) : new Response("forbidden", { status: 403 }) });
  assert.equal(report.errors.length, 1);
  assert.deepEqual(report.discovered, [first, second]);
});

test("index failures and discoveries are checkpointed before the next fetch", async (t) => {
  const stateFile = await temporary(t);
  const reportFile = path.join(path.dirname(stateFile), "last-run.json");
  const blocked = "https://www.ramq.gouv.qc.ca/index.html";
  const report = await collect({ stateFile, config: { version: 1, sources: [{ ...source, seed: blocked }, source] },
    fetcher: async (url) => {
      const interim = JSON.parse(await fs.readFile(reportFile, "utf8"));
      assert.equal(interim.completed, false);
      assert.equal(Object.hasOwn(interim, "finishedAt"), false);
      if (url === blocked) {
        assert.deepEqual(interim.errors, []);
        return new Response("forbidden", { status: 403 });
      }
      assert.deepEqual(interim.errors, [{ url: blocked, error: `Fetch 403: ${blocked}`, category: 'source-http-403' }]);
      if (url === seed) return response(html);
      assert.deepEqual(interim.discovered, [first, second]);
      return response("synthetic official source");
    }, ingest: async () => {} });
  assert.equal(report.completed, true);
  assert.deepEqual(report.errors, [{ url: blocked, error: `Fetch 403: ${blocked}`, category: 'source-http-403' }]);
  assert.deepEqual(report.ingested, [first, second]);
  assert.deepEqual(JSON.parse(await fs.readFile(reportFile, "utf8")), report);
  assert.equal((await fs.stat(reportFile)).mode & 0o777, 0o600);
});

test("document failure is checkpointed before the second fetch without losing successful state", async (t) => {
  const stateFile = await temporary(t);
  const reportFile = path.join(path.dirname(stateFile), "last-run.json");
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  const previous = { hash: "previous-success", sourceId: "test", checkedAt: "2026-01-01T00:00:00.000Z" };
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, documents: { [first]: previous }, attempts: { [second]: "2026-02-01T00:00:00.000Z" } }));
  const report = await collect({ stateFile, config: { version: 1, sources: [
    { id: "first", seed: first, mode: "direct" }, { id: "second", seed: second, mode: "direct" },
  ] }, fetcher: async (url) => {
    if (url === first) return new Response("unavailable", { status: 503 });
    const interim = JSON.parse(await fs.readFile(reportFile, "utf8"));
    assert.equal(interim.completed, false);
    assert.equal(Object.hasOwn(interim, "finishedAt"), false);
    assert.deepEqual(interim.discovered, [first, second]);
    assert.deepEqual(interim.errors, [{ url: first, error: `Fetch 503: ${first}`, category: 'source-http-503' }]);
    assert.deepEqual(JSON.parse(await fs.readFile(stateFile, "utf8")).documents[first], previous);
    return response("synthetic official source");
  }, ingest: async () => {} });
  assert.equal(report.completed, true);
  assert.deepEqual(report.ingested, [second]);
  assert.deepEqual(JSON.parse(await fs.readFile(reportFile, "utf8")), report);
  assert.deepEqual(JSON.parse(await fs.readFile(stateFile, "utf8")).documents[first], previous);
});

test("invalid state and overlapping run fail closed", async (t) => {
  const stateFile = await temporary(t);
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  const reportFile = path.join(path.dirname(stateFile), "last-run.json");
  const olderReport = JSON.stringify({ completed: true, errors: [{ url: first, error: "previous failure" }] });
  await fs.writeFile(reportFile, olderReport);
  await fs.writeFile(stateFile, "not json");
  await assert.rejects(collect({ config, stateFile }), SyntaxError);
  assert.equal(await fs.readFile(reportFile, "utf8"), olderReport);
  await fs.rm(stateFile);
  await fs.writeFile(`${stateFile}.lock`, "123\n");
  await assert.rejects(collect({ config, stateFile }), { code: "EEXIST" });
  assert.equal(await fs.readFile(`${stateFile}.lock`, "utf8"), "123\n");
  assert.equal(await fs.readFile(reportFile, "utf8"), olderReport);
});

test('failed sources rotate so a small run cap cannot starve later documents', async t => {
  const stateFile = await temporary(t);
  const seen = [];
  const options = { config, stateFile, limit: 1, fetcher: async url => url === seed ? response(html) : response('public official source text'), ingest: async input => { seen.push(input.source); if (input.source === first) throw new Error('blocked source'); } };
  const a = await collect(options);
  assert.equal(a.errors.length, 1);
  const b = await collect(options);
  assert.deepEqual(seen, [first, second]);
  assert.deepEqual(b.ingested, [second]);
  const lastRun = JSON.parse(await fs.readFile(path.join(path.dirname(stateFile), 'last-run.json'), 'utf8'));
  assert.equal(lastRun.ingested[0], second);
});

test('expected source refusals degrade, stay degraded while deferred, and recover after success', async t => {
  const stateFile = await temporary(t);
  const blocked = 'https://www.ramq.gouv.qc.ca/blocked.pdf';
  const ok = 'https://www.inesss.qc.ca/guide.html';
  const config = { version: 1, sources: [{ id: 'blocked', seed: blocked, mode: 'direct' }, { id: 'ok', seed: ok, mode: 'direct' }] };
  const calls = [];
  let blockedStatus = 403;
  const options = { config, stateFile, limit: 1,
    fetcher: async url => { calls.push(url); return url === blocked ? new Response('forbidden', { status: blockedStatus }) : response('synthetic public source text'); },
    ingest: async () => {} };
  let report = await collect(options);
  assert.equal(report.status, 'degraded');
  assert.equal(report.errors[0].category, 'source-http-403');
  assert.equal(report.unresolved, 1);
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[blocked].category, 'source-http-403');
  assert.equal(state.failures[blocked].failed, false);
  calls.length = 0;
  report = await collect(options);
  assert.deepEqual(calls, [ok], 'the deferred source is skipped so the next document is attempted');
  assert.deepEqual(report.ingested, [ok]);
  assert.ok(report.deferred >= 1);
  assert.deepEqual(report.errors, [], 'a deferred cycle does not invent a new error');
  assert.equal(report.status, 'degraded', 'unresolved backoff keeps the cycle degraded');
  assert.equal(report.unresolved, 1);
  blockedStatus = 200;
  const expired = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  expired.failures[blocked].until = Date.now() - 1;
  await fs.writeFile(stateFile, JSON.stringify(expired));
  calls.length = 0;
  report = await collect(options);
  assert.deepEqual(calls, [blocked], 'the source is retried after its backoff expires');
  assert.deepEqual(report.ingested, [blocked]);
  assert.equal(report.status, 'completed');
  assert.equal(report.unresolved, 0);
});

test('unexpected intake failure still fails the run instead of being reported as degraded', async t => {
  const stateFile = await temporary(t);
  const url = 'https://www.inesss.qc.ca/guide.html';
  const config = { version: 1, sources: [{ id: 'ok', seed: url, mode: 'direct' }] };
  const report = await collect({ config, stateFile, limit: 1, fetcher: async () => response('synthetic public source text'), ingest: async () => { throw new Error('WM unavailable'); } });
  assert.equal(report.status, 'failed');
  assert.equal(report.errors[0].category, 'intake-failed');
});

test('a successful fetch followed by an intake network failure is a hard failure, not degraded', async t => {
  const stateFile = await temporary(t);
  const url = 'https://www.inesss.qc.ca/guide.html';
  const config = { version: 1, sources: [{ id: 'ok', seed: url, mode: 'direct' }] };
  const report = await collect({ config, stateFile, limit: 1, fetcher: async () => response('synthetic public source text'),
    ingest: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(report.status, 'failed');
  assert.equal(report.errors[0].category, 'intake-failed');
  assert.equal(report.unresolved, 0, 'transport failures are not deferred as source refusals');
});

test('receipt and unsafe collector state failures stay hard failures', async t => {
  const stateFile = await temporary(t);
  const url = 'https://www.inesss.qc.ca/guide.html';
  const config = { version: 1, sources: [{ id: 'ok', seed: url, mode: 'direct' }] };
  const text = 'synthetic public source text';
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, attempts: {}, failures: {},
    documents: { [url]: { hash: createHash('sha256').update(Buffer.from(text)).digest('hex'), sourceId: 'ok', checkedAt: '2026-01-01T00:00:00Z', slug: 'missing-receipt' } } }));
  const report = await collect({ config, stateFile, limit: 1, fetcher: async () => response(text), ingest: async () => assert.fail('receipt failure must stop before ingestion') });
  assert.equal(report.status, 'failed');
  assert.equal(report.errors[0].category, 'checkpoint-missing', 'a missing checkpoint is state drift, not a receipt mismatch');
  assert.equal(report.unresolved, 1);
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, attempts: {}, failures: { [url]: { count: 101, until: Date.now(), category: 'source-http-403', failed: false } }, documents: {} }));
  await assert.rejects(collect({ config, stateFile, limit: 1, fetcher: async () => response(text) }), /Invalid collector failure state/);
});

test('a later acquisition refusal cannot downgrade a persisted receipt failure', async t => {
  const stateFile = await temporary(t);
  const inbox = path.join(path.dirname(stateFile), 'inbox');
  const url = 'https://www.inesss.qc.ca/guide.html';
  const text = 'synthetic public source text';
  const digest = createHash('sha256').update(Buffer.from(text)).digest('hex');
  const slug = 'official-checkpoint';
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, attempts: {}, failures: {},
    documents: { [url]: { hash: digest, sourceId: 'ok', checkedAt: '2026-01-01T00:00:00Z', slug } } }));
  const config = { version: 1, sources: [{ id: 'ok', seed: url, mode: 'direct' }] };
  let sourceStatus = 200;
  const options = { config, stateFile, limit: 1,
    fetcher: async () => sourceStatus === 403 ? new Response('forbidden', { status: 403 }) : response(text),
    ingest: async () => assert.fail('an unchanged checkpoint must not ingest') };
  let report = await collect(options);
  assert.equal(report.status, 'failed');
  assert.equal(report.errors[0].category, 'checkpoint-missing');
  let state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[url].failed, true);
  assert.equal(state.failures[url].category, 'checkpoint-missing');
  state.failures[url].until = Date.now() - 1;
  await fs.writeFile(stateFile, JSON.stringify(state));
  sourceStatus = 403;
  report = await collect(options);
  assert.equal(report.status, 'failed');
  state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[url].failed, true, 'acquisition refusal cannot downgrade the hard failure');
  assert.equal(state.failures[url].category, 'checkpoint-missing');
  report = await collect(options);
  assert.equal(report.status, 'failed');
  assert.equal(report.unresolved, 1);
  assert.deepEqual(report.errors, []);
  const payload = { '@id': 'urn:synthetic:checkpoint', text: 'Synthetic checkpoint payload' };
  await fs.mkdir(path.join(inbox, slug), { recursive: true });
  await fs.writeFile(path.join(inbox, slug, `${slug}.jsonld`), JSON.stringify(payload));
  await fs.writeFile(path.join(inbox, slug, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: 'aipharmagent', slug,
    layer: 'working-memory', shared: false, payloadHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }));
  state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  state.failures[url].until = Date.now() - 1;
  await fs.writeFile(stateFile, JSON.stringify(state));
  sourceStatus = 200;
  report = await collect(options);
  assert.equal(report.status, 'completed');
  assert.deepEqual(report.unchanged, [url]);
  assert.equal(JSON.parse(await fs.readFile(stateFile, 'utf8')).failures[url], undefined, 'verified checkpoint success clears the hard failure');
});

test('stale failure entries outside the catalog do not keep status degraded', async t => {
  const stateFile = await temporary(t);
  const url = 'https://www.inesss.qc.ca/guide.html';
  const config = { version: 1, sources: [{ id: 'ok', seed: url, mode: 'direct' }] };
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, attempts: {}, documents: {},
    failures: { 'https://www.ramq.gouv.qc.ca/removed.pdf': { count: 1, until: Date.now() + 60_000, category: 'source-http-403', failed: false } } }));
  const report = await collect({ config, stateFile, limit: 1, fetcher: async () => response('synthetic public source text'), ingest: async () => {} });
  assert.equal(report.status, 'completed');
  assert.equal(report.unresolved, 0);
});

test('collector retry counters saturate and delays stay capped', async t => {
  const stateFile = await temporary(t);
  const url = 'https://www.ramq.gouv.qc.ca/blocked.pdf';
  const config = { version: 1, sources: [{ id: 'blocked', seed: url, mode: 'direct' }] };
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, attempts: {}, documents: {},
    failures: { [url]: { count: 100, until: Date.now() - 1, category: 'source-http-403', failed: false } } }));
  const before = Date.now();
  // Acquisition-only case: an explicit ingest implementation marks the run as not using the Hermes
  // gate, which is what this backoff/counter assertion is about (the source never reaches ingest).
  const ingest = async () => { throw new Error('unexpected ingest'); };
  const report = await collect({ config, stateFile, limit: 1, fetcher: async () => new Response('forbidden', { status: 403 }), ingest });
  assert.equal(report.status, 'degraded');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[url].count, 100);
  const delay = state.failures[url].until - before;
  assert.ok(delay >= 7 * 24 * 60 * 60 * 1000 - 5000, 'delay reaches the documented cap');
  assert.ok(delay <= 7 * 24 * 60 * 60 * 1000 + 5000, 'delay never exceeds the documented cap');
  state.failures[url].until = Date.now() - 1;
  await fs.writeFile(stateFile, JSON.stringify(state));
  const second = await collect({ config, stateFile, limit: 1, fetcher: async () => new Response('forbidden', { status: 403 }), ingest });
  assert.equal(second.status, 'degraded');
  assert.equal(JSON.parse(await fs.readFile(stateFile, 'utf8')).failures[url].count, 100, 'counter remains valid after repeated retries');
});

test('adaptive OPQ targets stay on official HTTPS hosts and same-host discovery', () => {
  assert.equal(officialUrl('https://www.opq.org/guide/'), 'https://www.opq.org/guide/');
  assert.throws(() => officialUrl('https://www.opq.org.attacker.example/'), /allowlisted/);
  assert.throws(() => officialUrl('http://www.opq.org/'), /allowlisted/);
  const config = { seed: 'https://www.opq.org/guide/', pathPattern: '^/wp-content/uploads/.*\\.pdf$', relevancePattern: 'pharmac' };
  assert.deepEqual(discover('<a href="/wp-content/uploads/pharmacie.pdf">Guide pharmacien</a><a href="https://evil.test/pharmacie.pdf">Pharmacien</a>', config), ['https://www.opq.org/wp-content/uploads/pharmacie.pdf']);
});

test('direct legal sources are fetched as evidence with original URL, not treated as HTML indexes', async t => {
  const stateFile = await temporary(t);
  const url = 'https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-10';
  const calls = [];
  const config = { version: 1, sources: [{ id: 'pharmacy-act', seed: url, mode: 'direct' }] };
  const report = await collect({ config, stateFile, maxPages: 1, limit: 1, fetcher: async fetched => { assert.equal(fetched, url); return response('<h1>Loi sur la pharmacie</h1><p>Texte de référence synthétique.</p>'); }, ingest: async input => { calls.push(input); } });
  assert.deepEqual(report.ingested, [url]);
  assert.equal(report.pagesFetched, 1);
  assert.equal(calls[0].source, url);
  assert.match(calls[0].text, /Loi sur la pharmacie/);
  assert.equal(report.shared, false);
});

test('unsupported source modes fail before fetching', async t => {
  const stateFile = await temporary(t);
  await assert.rejects(collect({ stateFile, config: { version: 1, sources: [{ id: 'unsafe', seed, mode: 'execute' }] }, fetcher: () => assert.fail('no fetch') }), /Invalid source mode/);
});

test('unchanged collection verifies completed local receipt and never repairs corrupt checkpoints', async t => {
  for (const damage of ['payload', 'draft', 'receipt', 'receipt-hash', 'receipt-link', 'draft-link', 'directory-link']) {
    const stateFile = await temporary(t);
    const inbox = path.join(path.dirname(stateFile), 'inbox');
    let calls = 0;
    const options = { stateFile, inbox, config: { version: 1, sources: [{ id: 'test', seed: first, mode: 'direct' }] }, fetcher: async () => response('Public synthetic reference'), ingest: async () => { calls++; } };
    assert.deepEqual((await collect(options)).ingested, [first]);
    const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    const { slug } = state.documents[first];
    assert.deepEqual((await collect(options)).unchanged, [first]);
    const beforeDamage = JSON.parse(await fs.readFile(stateFile, 'utf8')).documents[first];
    const dir = path.join(inbox, slug);
    const draft = path.join(dir, `${slug}.jsonld`);
    const receipt = path.join(dir, 'intake.receipt.json');
    if (damage === 'payload') await fs.writeFile(draft, JSON.stringify({ changed: true }));
    else if (damage === 'draft') await fs.rm(draft);
    else if (damage === 'receipt') await fs.rm(receipt);
    else if (damage === 'receipt-hash') {
      const value = JSON.parse(await fs.readFile(receipt, 'utf8'));
      value.status = 'pending';
      await fs.writeFile(receipt, JSON.stringify(value));
    } else if (damage === 'directory-link') {
      await fs.rename(dir, `${dir}-outside`);
      await fs.symlink(`${dir}-outside`, dir);
    } else {
      const file = damage === 'receipt-link' ? receipt : draft;
      await fs.rename(file, `${file}.outside`);
      await fs.symlink(`${file}.outside`, file);
    }
    const report = await collect(options);
    assert.equal(report.errors.length, 1, damage);
    // Missing artifacts are state drift; present-but-unverifiable payloads/receipts stay receipt integrity.
    assert.equal(report.errors[0].category, ['draft', 'receipt'].includes(damage) ? 'checkpoint-missing' : 'receipt-integrity', damage);
    assert.deepEqual(report.unchanged, []);
    assert.deepEqual(report.ingested, []);
    assert.equal(calls, 1);
    assert.deepEqual(JSON.parse(await fs.readFile(stateFile, 'utf8')).documents[first], beforeDamage);
    if (damage === 'draft') await assert.rejects(fs.stat(draft), { code: 'ENOENT' });
  }
});

test('legacy collector hash-only state passes guarded intake before becoming unchanged', async t => {
  const stateFile = await temporary(t);
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  const bytes = 'Public synthetic legacy source';
  const previous = { hash: createHash('sha256').update(bytes).digest('hex'), sourceId: 'test', checkedAt: '2026-01-01' };
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, documents: { [first]: previous } }));
  let calls = 0;
  const options = { stateFile, config: { version: 1, sources: [{ id: 'test', seed: first, mode: 'direct' }] }, fetcher: async () => response(bytes), ingest: async () => { calls++; throw new Error('Guarded intake rejected draft'); } };
  assert.equal((await collect(options)).errors.length, 1);
  assert.deepEqual(JSON.parse(await fs.readFile(stateFile, 'utf8')).documents[first], previous);
  options.ingest = async () => { calls++; };
  assert.deepEqual((await collect(options)).ingested, [first]);
  const migrated = JSON.parse(await fs.readFile(stateFile, 'utf8')).documents[first];
  assert.equal(migrated.hash, previous.hash);
  assert.equal(typeof migrated.slug, 'string');
  assert.deepEqual((await collect(options)).unchanged, [first]);
  assert.equal(calls, 2);
});

test('catalogs rotate fairly so one large source cannot spend the whole document budget', async (t) => {
  const stateFile = await temporary(t);
  const big = [0, 1, 2, 3].map((i) => `https://www.inesss.qc.ca/big/${i}.html`);
  const small = [0, 1].map((i) => `https://www.inesss.qc.ca/small/${i}.html`);
  const index = (prefix, count) => Array.from({ length: count }, (_, i) => `<a href="/${prefix}/${i}.html">${prefix} guide ${i}</a>`).join('');
  const config = { version: 1, sources: [
    { id: 'big', seed: 'https://www.inesss.qc.ca/big/index.html', pathPattern: '^/big/[0-9]+\\.html$', relevancePattern: 'big' },
    { id: 'small', seed: 'https://www.inesss.qc.ca/small/index.html', pathPattern: '^/small/[0-9]+\\.html$', relevancePattern: 'small' },
  ] };
  const fetched = [];
  const report = await collect({ config, stateFile, limit: 3, fetcher: async (url) => {
    if (url.endsWith('/big/index.html')) return response(index('big', 4));
    if (url.endsWith('/small/index.html')) return response(index('small', 2));
    fetched.push(url);
    return response('Public synthetic source text');
  }, ingest: async () => {} });
  // Depth-first catalog order would take big 0, 1, 2 and never reach the smaller catalog this cycle.
  assert.deepEqual(fetched, [big[0], small[0], big[1]]);
  assert.deepEqual(report.ingested, fetched);
  assert.equal(report.deferred, 3, 'the three unattempted documents are deferred, not dropped');
  assert.equal(report.unresolvedFailed, 0);
});

test('a stage-deadline deferral pauses the source without a persisted source failure', async (t) => {
  const stateFile = await temporary(t);
  const { HermesGateRefusal } = await import('../scripts/hermes-ingest.mjs');
  const report = await collect({ stateFile, config: { version: 1, sources: [{ id: 'official', seed: first, mode: 'direct' }] }, fetcher: async () => response('Public synthetic source text'), ingest: async () => { throw new HermesGateRefusal('cycle deadline reached; conversion deferred', 'hermes-stage-deadline'); } });
  assert.equal(report.status, 'degraded');
  assert.equal(report.errors[0].category, 'hermes-stage-deadline');
  assert.equal(report.errors[0].url, first);
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  assert.equal(state.failures[first], undefined, 'a deadline pause never penalizes the source');
});

test('a stage-deadline deferral stops fetching later due documents and counts them deferred', async (t) => {
  const stateFile = await temporary(t);
  const { HermesGateRefusal } = await import('../scripts/hermes-ingest.mjs');
  const fetched = [];
  const report = await collect({ stateFile, config, fetcher: async (url) => {
    fetched.push(url);
    if (url === seed) return response(html);
    return response('Public synthetic source text');
  }, ingest: async () => { throw new HermesGateRefusal('cycle deadline reached; conversion deferred', 'hermes-stage-deadline'); } });
  assert.deepEqual(fetched, [seed, first], 'the second due document is never fetched');
  assert.equal(report.errors.length, 1);
  assert.equal(report.errors[0].category, 'hermes-stage-deadline');
  assert.equal(report.deferred, 2, 'both due documents are deferred');
  assert.equal(report.hermes.deferred, 2);
});
