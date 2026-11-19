import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { runBundles } from '../scripts/hermes-bundles.mjs';
import { ingest } from '../scripts/intake.mjs';
import { robotsAllows, robotsPermits, ROBOTS_AGENT } from '../scripts/robots.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const permission = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
const quote = 'Synthetic Hermes excerpt supported by the exact source page.';
const filler = 'Synthetic filler for original length. '.repeat(20);

function sourcePdf(text) {
  const stream = `BT /F1 10 Tf 20 700 Td ${text.split('\n').map((line, index) => `${index ? '0 -14 Td ' : ''}(${line}) Tj`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`];
  let value = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) { offsets.push(Buffer.byteLength(value, 'latin1')); value += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const start = Buffer.byteLength(value, 'latin1');
  value += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const bytes = Buffer.from(value, 'latin1');
  const at = bytes.indexOf(Buffer.from("d'en"));
  if (at >= 0) bytes[at + 1] = 0x92;
  return bytes;
}

async function fixture(t, { text = `${permission}\n${quote}\n${filler}`, robots = async () => true, resolve = null, publish = null, ingestImpl = null } = {}) {
  const inbox = await fs.mkdtemp('/tmp/opencode/hermes-bundles-inbox-');
  const bundles = await fs.mkdtemp('/tmp/opencode/hermes-bundles-input-');
  const state = await fs.mkdtemp('/tmp/opencode/hermes-bundles-state-');
  t.after(() => Promise.all([inbox, bundles, state].map((dir) => fs.rm(dir, { recursive: true, force: true }))));
  const pdf = sourcePdf(text.replace(/\u2019/g, "'"));
  const pdfPath = path.join(inbox, 'fixture.pdf');
  await fs.writeFile(pdfPath, pdf);
  const url = 'https://www.opq.org/synthetic-hermes.pdf';
  // Each knowledge asset keeps its own private graph, so sharing one asset can never expose an
  // unrelated draft. This is what keeps the reader-isolation assertions meaningful.
  const assets = new Map();
  const wm = new Map();
  const swm = new Map();
  const calls = [];
  const nameOf = (route) => decodeURIComponent(route.split('/')[3] || '');
  const request = async (method, route, body) => {
    calls.push({ method, route, body });
    if (route === '/api/query') {
      assert.ok(['shared-working-memory', 'working-memory'].includes(body.view));
      const pool = body.view === 'shared-working-memory' ? [...swm.values()] : [...assets.values()].flatMap((bucket) => [...bucket.values()]);
      if (body.sparql.includes('publicationStatus')) {
        const committed = new Set(pool.filter((quad) => quad.predicate.endsWith('publicationStatus')).map((quad) => quad.subject));
        return { results: { bindings: pool.filter((quad) => committed.has(quad.subject)).map((quad) => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
      }
      return { results: { bindings: pool.filter((quad) => body.sparql.includes(`<${quad.subject}>`)).map((quad) => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
    }
    if (route === '/api/knowledge-assets') { assets.set(body.name, new Map()); return {}; }
    if (route.endsWith('/wm/write')) {
      const bucket = assets.get(nameOf(route)) || new Map();
      for (const quad of body.quads) bucket.set(JSON.stringify(quad), quad);
      assets.set(nameOf(route), bucket);
      for (const quad of body.quads) wm.set(JSON.stringify(quad), quad);
    }
    if (route.endsWith('/swm/share')) {
      for (const [key, quad] of assets.get(nameOf(route)) || []) swm.set(key, quad);
    }
    return {};
  };
  const realIngest = async (input, options) => ingest({ file: pdfPath, source: input.url, name: input.name }, options);
  const realResolve = async ({ inbox: box, slug, stage, fetchOriginal }) => {
    const { resolveSourceReuse } = await import('../scripts/resolve-source-reuse.mjs');
    return resolveSourceReuse({ inbox: box, slug, stage, fetchOriginal: fetchOriginal || (async (target) => ({ url: target, bytes: pdf, originalSha256: hash(pdf) })) });
  };
  return {
    inbox, bundles, state, url, request, wm, swm, assets, calls, pdf, pdfPath,
    deps: {
      dir: bundles,
      stateDir: state,
      inbox,
      request,
      robots,
      ingestImpl: ingestImpl || realIngest,
      resolve: resolve || realResolve,
      ...(publish ? { publish } : {}),
    },
  };
}

async function writeBundle(dir, name, { url, passages, title = 'Synthetic Hermes source', sha256 }) {
  await fs.writeFile(path.join(dir, name), JSON.stringify({
    schema: 'aipharmagent.hermes.bundle/2', contextGraphId: 'aipharmagent',
    source: { url, title, sha256 }, passages,
  }));
}

const swmLabel = (swm) => [...swm.values()].filter((quad) => quad.predicate === 'https://aipharmagent.com/ontology#publicationStatus').map((quad) => JSON.parse(quad.object));

test('a permitted synthetic bundle passes intake, rights and the publisher into mocked SWM with the automatic label', async (t) => {
  const f = await fixture(t);
  await writeBundle(f.bundles, 'good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  const result = await runBundles(f.deps);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.counts, { staged: 1, shared: 1, skipped: 0, excluded: 0, failed: 0 });
  assert.deepEqual(swmLabel(f.swm), ['automatically curated; not human verified']);
  const human = [...f.swm.values()].filter((quad) => quad.predicate.endsWith('#humanVerification')).map((quad) => JSON.parse(quad.object));
  assert.deepEqual(human, ['not-human-verified']);
  // The draft stays private: nothing shared may carry the intake draft type.
  assert.equal([...f.swm.values()].some((quad) => quad.object.includes('SourceDraft')), false);
  assert.equal([...f.wm.values()].some((quad) => quad.object.includes('SourceDraft')), true);
  const ledger = JSON.parse(await fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'));
  const entry = Object.values(ledger.entries)[0];
  assert.equal(entry.status, 'shared');
  assert.equal(entry.shared, 1);
  assert.equal(f.calls.some((call) => /verifiable|chain|vm\//i.test(call.route)), false);
});

test('an exact replay is skipped without duplicate share, accounting or API work', async (t) => {
  const f = await fixture(t);
  await writeBundle(f.bundles, 'good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  await runBundles(f.deps);
  const calls = f.calls.length;
  const replay = await runBundles(f.deps);
  assert.deepEqual(replay.counts, { staged: 0, shared: 0, skipped: 1, excluded: 0, failed: 0 });
  assert.equal(f.calls.length, calls);
  assert.equal([...f.swm.values()].filter((quad) => quad.predicate.endsWith('publicationStatus')).length, 1);
});

test('privacy-flagged and legacy bundles are excluded before any staging or graph write', async (t) => {
  const f = await fixture(t);
  await writeBundle(f.bundles, 'phi.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote: 'Patient: Jean Tremblay was seen today.', pageNumber: 1 }] });
  await fs.writeFile(path.join(f.bundles, 'legacy.json'), JSON.stringify({ assetName: 'legacy-asset', contextGraphId: 'aipharmagent', quads: [{ subject: 'urn:x', predicate: 'urn:p', object: '"y"' }] }));
  const result = await runBundles(f.deps);
  assert.equal(result.counts.staged, 0);
  assert.equal(result.counts.excluded, 2);
  assert.equal(f.calls.length, 0);
  const ledger = JSON.parse(await fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'));
  assert.deepEqual(Object.values(ledger.entries).map((entry) => entry.reason).sort(), ['legacy-metadata-bundle', 'privacy-excluded']);
});

test('a robots refusal blocks acquisition before intake', async (t) => {
  const f = await fixture(t, { robots: async () => false });
  await writeBundle(f.bundles, 'good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  const result = await runBundles(f.deps);
  assert.equal(result.counts.excluded, 1);
  assert.equal(result.counts.staged, 0);
  assert.equal(f.calls.length, 0);
});

test('unsupported reuse rights stay private and are never published', async (t) => {
  const f = await fixture(t, { resolve: async () => ({ status: 'blocked', shared: false, reason: 'No recognized source-specific permission for this host' }) });
  await writeBundle(f.bundles, 'good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  const result = await runBundles(f.deps);
  assert.equal(result.counts.staged, 1);
  assert.equal(result.counts.excluded, 1);
  assert.equal(result.counts.shared, 0);
  assert.equal(f.calls.filter((call) => call.route.endsWith('/swm/share')).length, 0);
});

test('a passage that is not an exact source substring stays private and counted', async (t) => {
  const f = await fixture(t);
  await writeBundle(f.bundles, 'bad-quote.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote: 'Absent synthetic sentence that never appears in the source.', pageNumber: 1 }] });
  const result = await runBundles(f.deps);
  assert.equal(result.counts.staged, 1);
  assert.equal(result.counts.excluded, 1);
  assert.equal(result.counts.shared, 0);
  assert.equal(f.calls.filter((call) => call.route.endsWith('/swm/share')).length, 0);
  const ledger = JSON.parse(await fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'));
  assert.equal(Object.values(ledger.entries)[0].reason, 'passage-not-exact');
});

test('mixed eligible and excluded bundles do not let the blocked one stall the eligible one', async (t) => {
  const f = await fixture(t);
  await writeBundle(f.bundles, 'a-good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  await writeBundle(f.bundles, 'b-blocked.json', { url: 'https://msss.gouv.qc.ca/unsupported-synthetic.pdf', sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  const result = await runBundles(f.deps);
  assert.equal(result.counts.shared, 1);
  assert.equal(result.counts.excluded, 1);
  assert.equal(result.counts.failed, 0);
  assert.deepEqual(swmLabel(f.swm), ['automatically curated; not human verified']);
  // A shared-memory reader must not be able to reach the blocked bundle at all.
  assert.equal([...f.swm.values()].some((quad) => /unsupported-synthetic/.test(quad.subject + quad.object)), false);
});

test('a lifecycle conflict fails closed: not shared, no terminal ledger entry, retried next run', async (t) => {
  const f = await fixture(t, {
    publish: async () => { throw Object.assign(new Error('receipt mismatch'), { name: 'PublicationIntegrityError', category: 'publication-receipt-mismatch' }); },
  });
  await writeBundle(f.bundles, 'good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  const first = await runBundles(f.deps);
  assert.equal(first.status, 'failed');
  assert.equal(first.counts.failed, 1);
  assert.equal(first.counts.shared, 0);
  assert.equal(f.swm.size, 0);
  await assert.rejects(fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'), (error) => error.code === 'ENOENT');
  const second = await runBundles(f.deps);
  assert.equal(second.counts.failed, 1);
});

test('changed bundle content is a new identity and never silently merges into one source', async (t) => {
  const second = 'A second synthetic sentence present on the exact source page.';
  const f = await fixture(t, { text: `${permission}\n${quote}\n${second}\n${filler}` });
  await writeBundle(f.bundles, 'good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  assert.equal((await runBundles(f.deps)).counts.shared, 1);
  await writeBundle(f.bundles, 'changed.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote: second, pageNumber: 1 }] });
  const changed = await runBundles(f.deps);
  assert.equal(changed.counts.shared, 0);
  assert.equal(changed.counts.excluded, 1);
  assert.deepEqual([...f.swm.values()].filter((quad) => quad.predicate.endsWith('publicationStatus')).length, 1);
  const ledger = JSON.parse(await fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'));
  const reasons = Object.values(ledger.entries).map((entry) => entry.status === 'excluded' ? entry.reason : entry.status).sort();
  assert.deepEqual(reasons, ['proposal-conflict', 'shared']);
});

test('no credential value or source text reaches the persisted bundle ledger', async (t) => {
  const f = await fixture(t);
  process.env.DKG_API_TOKEN = 'sk-test-value-should-never-persist';
  t.after(() => { delete process.env.DKG_API_TOKEN; });
  await writeBundle(f.bundles, 'phi.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote: 'Patient: Jean Tremblay was seen today.', pageNumber: 1 }] });
  await runBundles(f.deps);
  const ledger = await fs.readFile(path.join(f.state, 'bundles.json'), 'utf8');
  assert.equal(ledger.includes('sk-test-value-should-never-persist'), false);
  assert.equal(ledger.includes(quote), false);
  for (const dir of [f.state, f.inbox]) {
    const stack = [dir];
    while (stack.length) {
      const current = stack.pop();
      for (const entry of await fs.readdir(current, { withFileTypes: true })) {
        const file = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(file);
        else if (entry.isFile()) assert.equal((await fs.readFile(file, 'utf8')).includes('sk-test-value-should-never-persist'), false, file);
      }
    }
  }
});

test('robots rules are evaluated fail-closed with longest-match semantics', async () => {
  const rules = [
    { allow: false, path: '/private' },
    { allow: true, path: '/private/public.pdf' },
    { allow: false, path: '/*.pdf$' },
  ];
  assert.equal(robotsAllows('/private/public.pdf', rules), true);
  assert.equal(robotsAllows('/private/other.pdf', rules), false);
  assert.equal(robotsAllows('/elsewhere.pdf', rules), false);
  assert.equal(robotsAllows('/elsewhere.html', rules), true);

  const respond = (status, body = '', headers = {}) => async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name] ?? null },
    body: body ? { async *[Symbol.asyncIterator]() { yield Buffer.from(body); } } : null,
  });
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(404) }), true);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(500) }), false);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: async () => { throw new Error('network down'); } }), false);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, '<html>error</html>') }), false);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, 'User-agent: *\nDisallow: /a.pdf\n') }), false);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, 'User-agent: *\nDisallow: /other\n') }), true);
  assert.equal(await robotsPermits('http://www.opq.org/a.pdf', { fetchImpl: respond(200) }), false);
  // The group for the identity we actually send wins over the wildcard group.
  assert.equal(ROBOTS_AGENT, 'ai-pharmagent');
  // The robots request carries the same honest identity and a text Accept header as document fetches.
  let robotsRequest;
  const capture = async (_url, options) => { robotsRequest = options; return respond(200, 'User-agent: *\nAllow: /\n')(); };
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: capture }), true);
  assert.match(robotsRequest.headers['User-Agent'], /^Mozilla\/5\.0 \(compatible; AI-PharmAgent\/0\.1; /);
  assert.equal(robotsRequest.headers.Accept, 'text/plain,*/*;q=0.8');
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, 'User-agent: AI-PharmAgent\nDisallow: /\n\nUser-agent: *\nAllow: /\n') }), false);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, 'User-agent: SomeOtherBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n') }), true);
  // A plain-text error body is not a rules file and must not read as "allow everything".
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, 'Service temporarily unavailable\n') }), false);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, '# only a comment\n') }), false);
  assert.equal(await robotsPermits('https://www.opq.org/a.pdf', { fetchImpl: respond(200, '\n\n') }), true);
});

test('finished bundles do not consume the batch budget and cannot starve newer ones', async (t) => {
  const f = await fixture(t);
  // Five bundles, none of them processed yet; a batch of one can only look at the first.
  for (const name of ['a.json', 'b.json', 'c.json', 'd.json', 'e.json']) {
    await writeBundle(f.bundles, name, { url: `https://www.opq.org/synthetic-${name}.pdf`, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  }
  const first = await runBundles({ ...f.deps, max: 1 });
  assert.equal(first.counts.staged + first.counts.excluded + first.counts.failed, 1);
  // Mark the first four as finished work, as a real ledger would after they were processed.
  const ledger = JSON.parse(await fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'));
  const names = (await fs.readdir(f.bundles)).filter((name) => name.endsWith('.json')).sort().slice(0, 4);
  for (const name of names) {
    ledger.entries[hash(await fs.readFile(path.join(f.bundles, name)))] = { status: 'excluded', at: new Date().toISOString(), reason: 'legacy-metadata-bundle' };
  }
  await fs.writeFile(path.join(f.state, 'bundles.json'), `${JSON.stringify(ledger, null, 2)}\n`);
  // The fifth bundle must still be attempted instead of re-skipping the same four forever.
  const second = await runBundles({ ...f.deps, max: 1 });
  assert.equal(second.counts.skipped, 4);
  assert.equal(second.counts.staged, 1, 'the fifth bundle is attempted, not skipped');
});

test('a source that changed after collection is refused instead of publishing a stale excerpt', async (t) => {
  const f = await fixture(t);
  // The bundle claims bytes that no longer match what intake refetches.
  await writeBundle(f.bundles, 'stale.json', { url: f.url, sha256: hash('different original bytes'), passages: [{ quote, pageNumber: 1 }] });
  const result = await runBundles(f.deps);
  assert.equal(result.counts.shared, 0);
  assert.equal(result.counts.excluded, 1);
  assert.equal(f.calls.filter((call) => call.route.endsWith('/swm/share')).length, 0);
  const ledger = JSON.parse(await fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'));
  assert.equal(Object.values(ledger.entries)[0].reason, 'source-changed');
});

test('a transient intake failure stays retryable and is never recorded as a permanent exclusion', async (t) => {
  let attempts = 0;
  const f = await fixture(t, {
    ingestImpl: async () => { attempts += 1; throw Object.assign(new Error('Synthetic graph outage'), { code: 'ECONNRESET' }); },
  });
  await writeBundle(f.bundles, 'good.json', { url: f.url, sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  const first = await runBundles(f.deps);
  assert.equal(first.status, 'failed');
  assert.equal(first.counts.failed, 1);
  assert.equal(first.counts.excluded, 0);
  await assert.rejects(fs.readFile(path.join(f.state, 'bundles.json'), 'utf8'), (error) => error.code === 'ENOENT');
  const second = await runBundles(f.deps);
  assert.equal(second.counts.failed, 1);
  assert.equal(attempts, 2, 'an unchanged bundle is retried');
});

test('a transient reuse failure is retried while a rights refusal remains terminal', async (t) => {
  const transient = await fixture(t, {
    resolve: async () => { throw Object.assign(new Error('Original could not be acquired'), { name: 'ReuseAcquisitionError', category: 'source-unavailable' }); },
  });
  await writeBundle(transient.bundles, 'good.json', { url: transient.url, sha256: hash(transient.pdf), passages: [{ quote, pageNumber: 1 }] });
  const first = await runBundles(transient.deps);
  assert.equal(first.counts.failed, 1);
  assert.equal(first.counts.excluded, 0);
  assert.equal((await runBundles(transient.deps)).counts.failed, 1);

  const denied = await fixture(t, {
    resolve: async () => { throw Object.assign(new Error('Exact original permission required'), { category: 'permission-unverified' }); },
  });
  await writeBundle(denied.bundles, 'good.json', { url: denied.url, sha256: hash(denied.pdf), passages: [{ quote, pageNumber: 1 }] });
  const blocked = await runBundles(denied.deps);
  assert.equal(blocked.counts.excluded, 1);
  assert.equal(blocked.counts.failed, 0);
  const replay = await runBundles(denied.deps);
  assert.equal(replay.counts.skipped, 1, 'a rights refusal is not retried forever');
});

test('partial publication keeps confirmed shares and leaves the unfinished passages retryable', async (t) => {
  const second = 'A second synthetic sentence present on the exact source page.';
  const f = await fixture(t, { text: `${permission}\n${quote}\n${second}\n${filler}` });
  let call = 0;
  const f2 = { ...f, deps: { ...f.deps, publish: async () => {
    call += 1;
    if (call === 1) return { status: 'published', shared: true };
    throw Object.assign(new Error('receipt mismatch'), { name: 'PublicationIntegrityError', category: 'publication-receipt-mismatch' });
  } } };
  await writeBundle(f2.bundles, 'good.json', { url: f2.url, sha256: hash(f2.pdf), passages: [{ quote, pageNumber: 1 }, { quote: second, pageNumber: 1 }] });
  const result = await runBundles(f2.deps);
  assert.equal(result.counts.shared, 1, 'the confirmed share is not discarded');
  assert.equal(result.counts.failed, 1);
  await assert.rejects(fs.readFile(path.join(f2.state, 'bundles.json'), 'utf8'), (error) => error.code === 'ENOENT');
  // With one passage blocked after one shared, the bundle finishes: the block is counted, not hidden.
  const blocked = { ...f, deps: { ...f.deps, publish: async ({ candidateIndexes }) => candidateIndexes[0] === 0
    ? { status: 'published', shared: true }
    : { status: 'blocked', shared: false, category: 'publication-budget-exhausted' } } };
  await writeBundle(blocked.bundles, 'good.json', { url: blocked.url, sha256: hash(blocked.pdf), passages: [{ quote, pageNumber: 1 }, { quote: second, pageNumber: 1 }] });
  const mixed = await runBundles(blocked.deps);
  assert.equal(mixed.counts.shared, 1);
  assert.equal(mixed.counts.excluded, 1);
  const ledger = JSON.parse(await fs.readFile(path.join(blocked.state, 'bundles.json'), 'utf8'));
  assert.equal(Object.values(ledger.entries)[0].excluded, 1);
});

test('bundle URL, schema and size bounds refuse before any staging', async (t) => {
  const f = await fixture(t);
  await writeBundle(f.bundles, 'a-evil.json', { url: 'https://evil.example/synthetic.pdf', sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  await writeBundle(f.bundles, 'b-http.json', { url: 'http://www.opq.org/synthetic.pdf', sha256: hash(f.pdf), passages: [{ quote, pageNumber: 1 }] });
  await fs.writeFile(path.join(f.bundles, 'c-schema.json'), JSON.stringify({ schema: 'other/1', contextGraphId: 'aipharmagent', source: { url: f.url, title: 'Synthetic', sha256: hash(f.pdf) }, passages: [{ quote, pageNumber: 1 }] }));
  await fs.writeFile(path.join(f.bundles, 'd-oversize.json'), JSON.stringify({ schema: 'aipharmagent.hermes.bundle/2', contextGraphId: 'aipharmagent', source: { url: f.url, title: 'Synthetic', sha256: hash(f.pdf) }, passages: [{ quote, pageNumber: 1 }], pad: 'x'.repeat(300 * 1024) }));
  const result = await runBundles(f.deps);
  assert.equal(result.counts.staged, 0);
  assert.equal(result.counts.excluded, 4);
  assert.equal(f.calls.length, 0);
});
