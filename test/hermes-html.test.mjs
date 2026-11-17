import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { collectBundles } from '../scripts/hermes-collect.mjs';
import { runBundles, validateBundle } from '../scripts/hermes-bundles.mjs';
import { ingest } from '../scripts/intake.mjs';
import { htmlText } from '../scripts/html-text.mjs';
import { resolveSourceReuse, verifyResolvedRights, verifyOriginalPassages, formatForUrl, HTML_EXTRACTION } from '../scripts/resolve-source-reuse.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const GRANT = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
const CLINICAL = "Chez l'adulte age presentant une insuffisance renale, l'ajustement de l'anticoagulant exige une evaluation du risque hemorragique, de la clairance estimee et des interactions medicamenteuses avant toute modification du traitement en cours.";
const CLINICAL2 = "La surveillance comprend un bilan sanguin de controle, une revue des signes de saignement et une reevaluation de la posologie selon la fonction renale mesuree et non estimee; toute anomalie impose un avis medical documente avant la prochaine administration.";
const FILLER = '<p>' + Array.from({ length: 40 }, () => 'Synthetic filler for the original length, not clinical advice.').join(' ') + '</p>';

function article({ grant = true, body = '', title = 'Guide de pratique' } = {}) {
  return `<!doctype html><html><head><title>${title}</title><style>.hidden{content:"style text"}</style></head><body>
    <nav><a href="/accueil">Accueil</a><a href="/documentation">Documentation</a></nav>
    <h1>Guide de pratique</h1>
    <p>${CLINICAL}</p>
    <ul><li>${CLINICAL2}</li></ul>
    <table><tr><th>Critère</th><th>Valeur</th></tr><tr><td>Clairance</td><td>30 mL/min</td></tr></table>
    ${FILLER}
    ${grant ? `<p>${GRANT}</p>` : ''}${body}
    <script>var hiddenScript = "script text";</script></body></html>`;
}

const htmlResponse = (html) => new Response(html, { headers: { 'content-type': 'text/html' } });
const pdfResponse = (bytes) => new Response(bytes, { headers: { 'content-type': 'application/pdf' } });

function sourcePdf(text) {
  const stream = `BT /F1 10 Tf 20 700 Td ${text.split('\n').map((line, index) => `${index ? '0 -14 Td ' : ''}(${line}) Tj`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`];
  let value = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) { offsets.push(Buffer.byteLength(value, 'latin1')); value += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const start = Buffer.byteLength(value, 'latin1');
  value += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const bytes = Buffer.from(value, 'latin1');
  const at = bytes.indexOf(Buffer.from("d'en"));
  if (at >= 0) bytes[at + 1] = 0x92;
  return bytes;
}

async function workspace(t) {
  const base = await fs.mkdtemp('/tmp/opencode/hermes-html-');
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  return { base, bundles: path.join(base, 'bundles'), inbox: path.join(base, 'inbox'), stateFile: path.join(base, 'collect', 'state.json'), quarantineFile: path.join(base, 'collect', 'quarantine.json') };
}
const collect = (dirs, sources, fetcher, extra = {}) => collectBundles({
  configs: [{ version: 1, sources }], bundlesDir: dirs.bundles, stateFile: dirs.stateFile,
  quarantineFile: dirs.quarantineFile, fetcher, robots: async () => true, ...extra,
});
const bundleNames = async (dir) => (await fs.readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json'));

test('a discovered HTML page becomes a page-1 bundle of exact rendering substrings', async (t) => {
  const dirs = await workspace(t);
  const url = 'https://www.opq.org/guide-pratique';
  const html = article();
  const report = await collect(dirs, [{ id: 'opq-pages', seed: 'https://www.opq.org/documentation/', pathPattern: '^/guide-pratique$', relevancePattern: 'guide' }],
    async (target) => target.endsWith('/documentation/') ? htmlResponse('<a href="/guide-pratique">Guide</a>') : htmlResponse(html));
  assert.equal(report.status, 'completed');
  assert.equal(report.bundles, 1);
  const [name] = await bundleNames(dirs.bundles);
  const bundle = JSON.parse(await fs.readFile(path.join(dirs.bundles, name), 'utf8'));
  assert.equal(bundle.source.url, url);
  assert.equal(bundle.source.mediaType, 'text/html');
  assert.ok(bundle.passages.length >= 1 && bundle.passages.length <= 2);
  const rendered = htmlText(html);
  for (const passage of bundle.passages) {
    assert.equal(passage.pageNumber, 1);
    assert.ok(rendered.includes(passage.quote), 'quote is an exact substring of the shared rendering');
    assert.ok(passage.quote.length <= 1000, 'quote stays inside the first intake segment');
    assert.equal(/script text|style text|Accueil|Documentation/.test(passage.quote), false, 'nav and hidden blocks are not evidence');
  }
  assert.ok(bundle.passages.some((passage) => passage.quote.includes('Guide de pratique')), 'headings stay attached to their paragraph');
  assert.equal(rendered.includes('Critère\tValeur'), true, 'table relationships survive the rendering');
  assert.equal(rendered.includes(CLINICAL2), true, 'list item text survives the rendering');

  const replay = await collect(dirs, [{ id: 'opq-pages', seed: 'https://www.opq.org/documentation/', pathPattern: '^/guide-pratique$', relevancePattern: 'guide' }],
    async (target) => target.endsWith('/documentation/') ? htmlResponse('<a href="/guide-pratique">Guide</a>') : htmlResponse(html));
  assert.deepEqual([replay.bundles, replay.unchanged], [0, 1]);
});

test('a PDF bundle keeps the unchanged contract with no mediaType', async (t) => {
  const dirs = await workspace(t);
  const pdf = sourcePdf(`${GRANT}\n${CLINICAL}`);
  await collect(dirs, [{ id: 'opq-pdf', seed: 'https://www.opq.org/direct.pdf', mode: 'direct' }], async () => pdfResponse(pdf));
  const [name] = await bundleNames(dirs.bundles);
  const bundle = JSON.parse(await fs.readFile(path.join(dirs.bundles, name), 'utf8'));
  // No mediaType for PDFs; the exact original hash is now always present so staleness is detectable.
  assert.deepEqual(Object.keys(bundle.source).sort(), ['sha256', 'title', 'url']);
  assert.equal(bundle.source.mediaType, undefined);
  assert.match(bundle.source.sha256, /^[a-f0-9]{64}$/);
});

test('catalogue, challenge and empty HTML shells are refused without a bundle', async (t) => {
  const cases = [
    ['catalogue-page', `<html><body><nav>${Array.from({ length: 40 }, (_, index) => `<a href="/doc-${index}">Documentation professionnelle numero ${index} pour les pharmaciens</a>`).join('')}</nav></body></html>`],
    ['challenge-page', `<html><head><title>Just a moment...</title></head><body><p>${'Enable JavaScript and cookies to continue. '.repeat(60)}</p></body></html>`],
    ['empty-document', '<html><body><p>Page en construction.</p></body></html>'],
  ];
  for (const [category, html] of cases) {
    const dirs = await workspace(t);
    const report = await collect(dirs, [{ id: 'opq-page', seed: 'https://www.opq.org/page-html', mode: 'direct' }], async () => htmlResponse(html));
    assert.equal(report.bundles, 0, category);
    assert.equal(report.errors[0].category, category);
    assert.deepEqual(await bundleNames(dirs.bundles), []);
  }
});

test('HTML uses the same content-type, size, redirect, robots and timeout boundaries', async (t) => {
  const url = 'https://www.opq.org/bounded.html';
  const cases = [
    [{ fetch: async () => new Response('x', { headers: { 'content-type': 'image/png' } }) }, 'source-content-type'],
    [{ fetch: async () => new Response('x', { headers: { 'content-type': 'text/html', 'content-length': String(9 * 1024 * 1024) } }) }, 'source-size-limit'],
    [{ fetch: async () => new Response(null, { status: 302 }) }, 'source-http-302'],
    [{ fetch: async () => { throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }); } }, 'source-network'],
    [{ robots: async () => false }, 'robots-disallowed'],
  ];
  for (const [options, category] of cases) {
    const dirs = await workspace(t);
    const report = await collect(dirs, [{ id: 'opq-page', seed: url, mode: 'direct' }], options.fetch || (async () => htmlResponse(article())), options.robots ? { robots: options.robots } : {});
    assert.equal(report.status, 'degraded', category);
    assert.equal(report.errors[0].category, category);
    assert.equal(report.bundles, 0);
  }
});

test('hidden or visible PHI excludes HTML and stores no source text', async (t) => {
  const hidden = article({ body: '<script>Patient: Jean Tremblay was seen today.</script>' });
  const visible = article({ body: '<p>Patient: Jean Tremblay was seen today for a follow-up.</p>' });
  for (const html of [hidden, visible]) {
    const dirs = await workspace(t);
    const report = await collect(dirs, [{ id: 'opq-page', seed: 'https://www.opq.org/phi-page', mode: 'direct' }], async () => htmlResponse(html));
    assert.equal(report.bundles, 0);
    assert.equal(report.excluded, 1);
    assert.deepEqual(await bundleNames(dirs.bundles), []);
    assert.equal((await fs.readFile(dirs.stateFile, 'utf8')).includes('Tremblay'), false);
    assert.equal(JSON.stringify(report).includes('Tremblay'), false);
  }
});

test('the bundle contract refuses mismatched media types, HTML page numbers and unknown formats', () => {
  const passage = { quote: CLINICAL, pageNumber: 1 };
  const sha = 'a'.repeat(64);
  const base = (source, passages = [passage]) => ({ schema: 'aipharmagent.hermes.bundle/2', contextGraphId: 'aipharmagent', source: { sha256: sha, ...source }, passages });
  const htmlUrl = 'https://www.opq.org/guide';
  assert.equal(validateBundle(base({ url: htmlUrl, title: 'Guide', mediaType: 'text/html' })), null);
  assert.equal(validateBundle(base({ url: 'https://www.opq.org/guide.pdf', title: 'PDF' })), null);
  assert.equal(validateBundle(base({ url: htmlUrl, title: 'Guide' })), 'invalid-bundle');
  assert.equal(validateBundle(base({ url: 'https://www.opq.org/guide.pdf', title: 'PDF', mediaType: 'text/html' })), 'invalid-bundle');
  assert.equal(validateBundle(base({ url: htmlUrl, title: 'Guide', mediaType: 'application/xhtml+xml' })), 'invalid-bundle');
  assert.equal(validateBundle(base({ url: htmlUrl, title: 'Guide', mediaType: 'text/html' }, [{ quote: CLINICAL, pageNumber: 2 }])), 'invalid-bundle');
  assert.equal(validateBundle(base({ url: 'https://evil.example/guide', title: 'Guide', mediaType: 'text/html' })), 'invalid-bundle');
  // The bundle must name the exact original bytes it quoted.
  assert.equal(validateBundle({ schema: 'aipharmagent.hermes.bundle/2', contextGraphId: 'aipharmagent', source: { url: 'https://www.opq.org/guide.pdf', title: 'PDF' }, passages: [passage] }), 'invalid-bundle');
});

async function reuseFixture(t, { html, url = 'https://www.opq.org/guide-pratique' } = {}) {
  const inbox = await fs.mkdtemp('/tmp/opencode/hermes-html-reuse-');
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const dir = path.join(inbox, 'source');
  await fs.mkdir(dir);
  const bytes = Buffer.from(html ?? article());
  const source = { '@graph': [{ sourceDocument: { '@id': url }, sourceHash: hash(bytes), sourceQuote: 'Synthetic source', pageNumber: 1 }] };
  const save = async () => {
    const raw = JSON.stringify(source);
    await fs.writeFile(path.join(dir, 'source.jsonld'), raw);
    await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ contextGraphId: 'aipharmagent', slug: 'source', payloadHash: hash(raw), status: 'written', layer: 'working-memory', shared: false }));
  };
  await save();
  return { inbox, dir, source, save, slug: 'source', url, bytes };
}

test('an HTML original stages its own artifact only with the exact existing grant', async (t) => {
  const f = await reuseFixture(t);
  const resolved = await resolveSourceReuse({ inbox: f.inbox, slug: f.slug, stage: true, fetchOriginal: async () => ({ url: f.url, bytes: f.bytes, originalSha256: hash(f.bytes) }) });
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.pageNumber, 1);
  await assert.rejects(fs.stat(path.join(f.dir, 'publication-original.pdf')), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(path.join(f.dir, 'publication-original.html')), f.bytes);
  const record = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-eligibility.json'), 'utf8'));
  assert.equal(record.originalMediaType, 'text/html');
  assert.equal(record.originalExtraction, HTML_EXTRACTION);
  assert.equal(record.rightsEvidence.pageNumber, 1);
  assert.match(record.rightsEvidence.locator, /HTML/);
  const accounting = JSON.parse(await fs.readFile(path.join(f.dir, 'publication-accounting.json'), 'utf8'));
  assert.equal(accounting.originalMediaType, 'text/html');
  assert.equal(accounting.originalChars, htmlText(f.bytes.toString('utf8')).length);
  assert.equal(await verifyResolvedRights({ dir: f.dir, source: f.source, rights: record.rightsEvidence }), hash(f.bytes));

  const rendered = htmlText(f.bytes.toString('utf8'));
  const quote = CLINICAL;
  assert.ok(rendered.includes(quote));
  assert.equal(await verifyOriginalPassages({ dir: f.dir, rights: { url: f.url, originalSha256: hash(f.bytes) }, passages: [{ sourceDocument: f.url, sourceQuote: quote, pageNumber: 1 }] }), 1);
  await assert.rejects(verifyOriginalPassages({ dir: f.dir, rights: { url: f.url, originalSha256: hash(f.bytes) }, passages: [{ sourceDocument: f.url, sourceQuote: `${quote} extra`, pageNumber: 1 }] }), /not supported/);
  await assert.rejects(verifyOriginalPassages({ dir: f.dir, rights: { url: f.url, originalSha256: hash(f.bytes) }, passages: [{ sourceDocument: f.url, sourceQuote: quote, pageNumber: 2 }] }), /not bound/);
  // Tampered raw HTML cannot keep the recorded identity.
  await fs.writeFile(path.join(f.dir, 'publication-original.html'), f.bytes.toString('utf8').replace('Guide de pratique', 'Guide falsifie'));
  await assert.rejects(verifyResolvedRights({ dir: f.dir, source: f.source, rights: record.rightsEvidence }), /hash mismatch/);
});

test('HTML without the exact grant stays blocked and stages nothing', async (t) => {
  const f = await reuseFixture(t, { html: article({ grant: false }) });
  const before = (await fs.readdir(f.dir)).sort();
  const blocked = await resolveSourceReuse({ inbox: f.inbox, slug: f.slug, stage: true, fetchOriginal: async () => ({ url: f.url, bytes: f.bytes, originalSha256: hash(f.bytes) }) });
  assert.equal(blocked.status, 'blocked');
  assert.deepEqual((await fs.readdir(f.dir)).sort(), before);
  // A forged local rights file is not the original: only the hash-bound artifact can grant.
  await fs.writeFile(path.join(f.dir, 'publication-rights.txt'), GRANT);
  await assert.rejects(verifyResolvedRights({ dir: f.dir, source: f.source, rights: { url: f.url, policy: 'OPQ-partial-reproduction', originalSha256: hash(f.bytes), pageNumber: 1, quote: GRANT } }), /ENOENT/);
});

test('format detection is by pathname and HTML originals cannot be PDFs', () => {
  assert.equal(formatForUrl('https://www.opq.org/a.pdf'), 'pdf');
  assert.equal(formatForUrl('https://www.opq.org/a.PDF'), 'pdf');
  assert.equal(formatForUrl('https://www.opq.org/a.html'), 'html');
  assert.equal(formatForUrl('https://www.opq.org/document'), 'html');
});

function graphDeps(dirs, files) {
  const assets = new Map();
  const wm = new Map();
  const swm = new Map();
  const calls = [];
  const nameOf = (route) => decodeURIComponent(route.split('/')[3] || '');
  const request = async (method, route, body) => {
    calls.push({ method, route, body });
    if (route === '/api/query') {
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
    if (route.endsWith('/swm/share')) for (const [key, quad] of assets.get(nameOf(route)) || []) swm.set(key, quad);
    return {};
  };
  const paths = new Map();
  const deps = {
    dir: dirs.bundles,
    stateDir: path.join(dirs.base, 'state'),
    inbox: dirs.inbox,
    request,
    robots: async () => true,
    ingestImpl: async (input, options) => ingest({ file: paths.get(input.url), source: input.url, name: input.name }, options),
    resolve: ({ inbox, slug, stage, fetchOriginal }) => resolveSourceReuse({ inbox, slug, stage, fetchOriginal: fetchOriginal || (async (url) => ({ url, bytes: files.get(url), originalSha256: hash(files.get(url)) })) }),
    swm,
    wm,
  };
  return { deps, paths, calls, swm };
}
const labels = (swm) => [...swm.values()].filter((quad) => quad.predicate === 'https://aipharmagent.com/ontology#publicationStatus').map((quad) => JSON.parse(quad.object));

test('an eligible HTML bundle publishes exact excerpts into mocked SWM with the automatic label', async (t) => {
  const dirs = await workspace(t);
  const url = 'https://www.opq.org/guide-pratique';
  const html = article();
  const files = new Map([[url, Buffer.from(html)]]);
  const { deps, paths, calls, swm } = graphDeps(dirs, files);
  const file = path.join(dirs.base, 'fixture.html');
  await fs.writeFile(file, html);
  paths.set(url, file);

  const collected = await collect(dirs, [{ id: 'opq-page', seed: url, mode: 'direct' }], async () => htmlResponse(html));
  assert.equal(collected.bundles, 1);
  assert.equal(calls.length, 0, 'the collector makes no graph call');

  const result = await runBundles(deps);
  assert.equal(result.status, 'ok');
  assert.equal(result.counts.staged, 1);
  assert.ok(result.counts.shared >= 1);
  assert.equal(result.counts.excluded, 0);
  assert.ok(labels(swm).length >= 1);
  assert.equal(labels(swm).every((value) => value === 'automatically curated; not human verified'), true);
  const human = [...swm.values()].filter((quad) => quad.predicate.endsWith('#humanVerification')).map((quad) => JSON.parse(quad.object));
  assert.equal(human.every((value) => value === 'not-human-verified'), true);
  assert.equal(calls.some((call) => /verifiable|chain|vm\//i.test(call.route)), false);
});

test('an unsupported HTML rights host is bundled but never visible to a shared-memory reader', async (t) => {
  const dirs = await workspace(t);
  const url = 'https://msss.gouv.qc.ca/professionnels/vaccination/piq-vaccins/';
  const html = article({ grant: false });
  const files = new Map([[url, Buffer.from(html)]]);
  const { deps, paths, swm } = graphDeps(dirs, files);
  const file = path.join(dirs.base, 'fixture.html');
  await fs.writeFile(file, html);
  paths.set(url, file);

  assert.equal((await collect(dirs, [{ id: 'piq', seed: url, mode: 'direct' }], async () => htmlResponse(html))).bundles, 1);
  const result = await runBundles(deps);
  assert.equal(result.counts.shared, 0);
  assert.equal(result.counts.excluded, 1);
  assert.equal(swm.size, 0);
});

test('a forged HTML/PDF media type on the stored rights record is a hard block, not a downgrade', async (t) => {
  const dirs = await workspace(t);
  const url = 'https://www.opq.org/guide-pratique';
  const html = article();
  const files = new Map([[url, Buffer.from(html)]]);
  const { deps, paths, swm } = graphDeps(dirs, files);
  const file = path.join(dirs.base, 'fixture.html');
  await fs.writeFile(file, html);
  paths.set(url, file);
  assert.equal((await collect(dirs, [{ id: 'opq-page', seed: url, mode: 'direct' }], async () => htmlResponse(html))).bundles, 1);
  assert.ok((await runBundles(deps)).counts.shared >= 1);
  const before = labels(swm).length;

  const slug = (await fs.readdir(dirs.inbox)).find((name) => !name.startsWith('.'));
  const eligibility = JSON.parse(await fs.readFile(path.join(dirs.inbox, slug, 'publication-eligibility.json'), 'utf8'));
  eligibility.originalMediaType = 'application/pdf';
  await fs.writeFile(path.join(dirs.inbox, slug, 'publication-eligibility.json'), `${JSON.stringify(eligibility, null, 2)}\n`);

  // A fresh ledger re-processes the same bundle through the real publisher, which must refuse.
  const fresh = await fs.mkdtemp('/tmp/opencode/hermes-html-fresh-');
  t.after(() => fs.rm(fresh, { recursive: true, force: true }));
  const result = await runBundles({ ...deps, stateDir: fresh });
  assert.equal(result.counts.shared, 0);
  assert.ok(result.counts.excluded >= 1);
  assert.equal(labels(swm).length, before);
  const ledger = JSON.parse(await fs.readFile(path.join(fresh, 'bundles.json'), 'utf8'));
  assert.equal(Object.values(ledger.entries)[0].reason, 'eligibility-record-integrity');
});
