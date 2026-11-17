import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { collectBundles, parseConfigs, selectPassages } from '../scripts/hermes-collect.mjs';
import { runBundles } from '../scripts/hermes-bundles.mjs';
import { runCycle } from '../scripts/hermes-run.mjs';
import { ALLOWED_HOSTS, SEGMENT_CHARS, ingest, run as runTool } from '../scripts/intake.mjs';
import { resolveSourceReuse } from '../scripts/resolve-source-reuse.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
// The OPQ grant must be the exact sentence the resolver verifies; WinAnsi 0x92 decodes to U+2019.
const GRANT = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
const grantPdf = GRANT.replace(/\u2019/g, '\x92');
const CLINICAL = "Chez l'adulte age presentant une insuffisance renale, l'ajustement de l'anticoagulant exige une evaluation du risque hemorragique, de la clairance estimee et des interactions medicamenteuses avant toute modification du traitement en cours.";
const CLINICAL2 = "La surveillance comprend un bilan sanguin de controle, une revue des signes de saignement et une reevaluation de la posologie selon la fonction renale mesuree et non estimee; toute anomalie impose un avis medical documente avant la prochaine administration.";
// Enough original text to stay inside the publisher's one-quarter excerpt allowance.
const FILLER = Array.from({ length: 70 }, () => 'Synthetic filler for the original length.').join('\n');
const PHI = "Chez l'adulte age, la revue du dossier note Patient: Jean Tremblay a ete vu aujourd hui pour une douleur thoracique persistante et un essoufflement inhabituel.";

function sourcePdf(pages) {
  const streams = pages.map((text) => `BT /F1 10 Tf 20 700 Td ${text.split('\n').map((line, index) => `${index ? '0 -14 Td ' : ''}(${line}) Tj`).join(' ')} ET`);
  const contents = streams.map((stream) => `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  const firstContent = 3 + pages.length;
  const font = firstContent + pages.length;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
  objects.push(`<< /Type /Pages /Kids [${pages.map((_, index) => `${3 + index} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  pages.forEach((_, index) => objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${firstContent + index} 0 R >>`));
  objects.push(...contents);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  let value = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(value, 'latin1'));
    value += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const start = Buffer.byteLength(value, 'latin1');
  value += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(value, 'latin1');
}

const pdfResponse = (bytes) => new Response(bytes, { headers: { 'content-type': 'application/pdf' } });
const htmlResponse = (html) => new Response(html, { headers: { 'content-type': 'text/html' } });
const config = (...sources) => ({ version: 1, sources });

async function workspace(t) {
  const base = await fs.mkdtemp('/tmp/opencode/hermes-collect-');
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const dirs = { base, bundles: path.join(base, 'bundles'), inbox: path.join(base, 'inbox') };
  dirs.stateFile = path.join(base, 'collect', 'state.json');
  dirs.quarantineFile = path.join(base, 'collect', 'quarantine.json');
  return dirs;
}

const bundleNames = async (dir) => (await fs.readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json'));

function collect(dirs, sources, fetcher, extra = {}) {
  return collectBundles({
    configs: [config(...sources)], bundlesDir: dirs.bundles, stateFile: dirs.stateFile,
    quarantineFile: dirs.quarantineFile, fetcher, robots: async () => true, ...extra,
  });
}

test('the tracked collector scope covers every configured source without a new host', async () => {
  const official = JSON.parse(await fs.readFile(new URL('../official-sources.json', import.meta.url), 'utf8'));
  const pl67 = JSON.parse(await fs.readFile(new URL('../pl67-sources.json', import.meta.url), 'utf8'));
  const sources = parseConfigs([official, pl67]);
  assert.equal(sources.length, 21);
  assert.equal(new Set(sources.map((source) => source.id)).size, 21);
  for (const source of sources) {
    assert.ok(ALLOWED_HOSTS.has(new URL(source.seed).hostname), source.id);
    assert.ok(['direct', 'discovery'].includes(source.mode));
    assert.equal(new URL(source.seed).search, '');
  }
  // The two catalog-only PL 67 ids are covered by the tracked PL 67 configuration, not invented.
  const seeds = new Set(sources.map((source) => source.seed));
  assert.ok(seeds.has('https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/'));
  assert.ok(seeds.has('https://www.opq.org/presse/soins-et-services-pharm-encore-mieux-adaptes-aux-besoins-de-la-population/'));
});

test('invalid, unsafe or duplicate source configuration is refused before any fetch', () => {
  const seed = 'https://www.opq.org/a.pdf';
  assert.throws(() => parseConfigs([config({ id: 'ok', seed, mode: 'execute' })]), /Invalid source mode/);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed: 'http://www.opq.org/a.pdf', mode: 'direct' })]), /allowlisted/i);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed: 'https://127.0.0.1/a.pdf', mode: 'direct' })]), /allowlisted/i);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed: 'https://user@www.opq.org/a.pdf', mode: 'direct' })]), /allowlisted/i);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed: 'https://www.opq.org/a.pdf?x=1', mode: 'direct' })]), /query/);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed: 'https://evil.example/a.pdf', mode: 'direct' })]), /allowlisted/i);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed: 'https://www.opq.org/a', mode: 'discovery' })]), /patterns/);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed: 'https://www.opq.org/a', mode: 'discovery', pathPattern: '(', relevancePattern: 'x' })]), /invalid pattern/);
  assert.throws(() => parseConfigs([config({ id: 'aa', seed, mode: 'direct' }, { id: 'aa', seed: 'https://www.opq.org/b.pdf', mode: 'direct' })]), /Duplicate/);
  assert.throws(() => parseConfigs([{ version: 1, sources: Array.from({ length: 41 }, (_, index) => ({ id: `s${index}`, seed: `https://www.opq.org/${index}.pdf`, mode: 'direct' })) }]), /Invalid collector source config/);
  assert.throws(() => parseConfigs([]), /No collector sources/);
});

test('HTML documents are fetched, and only substantive prose becomes a bundle', async (t) => {
  const dirs = await workspace(t);
  const article = `<html><head><title>Guide de pratique</title><style>.x{}</style></head><body>
    <nav><a href="/a">Accueil</a><a href="/b">Documentation</a></nav>
    <p>${CLINICAL}</p><p>${CLINICAL2}</p><p>${FILLER}</p><script>hidden()</script></body></html>`;
  const source = { id: 'piq', seed: 'https://msss.gouv.qc.ca/professionnels/vaccination/piq', pathPattern: '^/professionnels/vaccination/piq-[a-z-]+/$', relevancePattern: 'piq-' };
  const report = await collect(dirs, [source], async (url) => url.endsWith('piq')
    ? htmlResponse('<a href="/professionnels/vaccination/piq-vaccins/">Vaccins</a>')
    : htmlResponse(article));
  assert.equal(report.bundles, 1);
  const [name] = await bundleNames(dirs.bundles);
  const bundle = JSON.parse(await fs.readFile(path.join(dirs.bundles, name), 'utf8'));
  assert.equal(bundle.source.url, 'https://msss.gouv.qc.ca/professionnels/vaccination/piq-vaccins/');
  assert.equal(bundle.source.mediaType, 'text/html');
  assert.equal(bundle.passages.every((passage) => passage.pageNumber === 1), true);
  assert.equal(bundle.passages.some((passage) => /nav|hidden\(\)/.test(passage.quote)), false);

  // A navigation shell such as a landing page is discovery input and yields no bundle.
  const navDirs = await workspace(t);
  const nav = await collect(navDirs, [{ id: 'piq', seed: 'https://msss.gouv.qc.ca/professionnels/vaccination/piq', pathPattern: '^/professionnels/vaccination/piq-[a-z-]+/$', relevancePattern: 'piq-' }],
    async () => htmlResponse('<a href="/professionnels/vaccination/piq-vaccins/">Vaccins</a>'));
  assert.equal(nav.bundles, 0);
  assert.equal(nav.errors[0].category, 'catalogue-page');
  assert.deepEqual(await bundleNames(navDirs.bundles), []);

  const empty = await workspace(t);
  const none = await collect(empty, [{ id: 'opq-docs', seed: 'https://www.opq.org/documentation/', pathPattern: '^/guide-[a-z]+\\.pdf$', relevancePattern: 'guide' }], async () => htmlResponse('<a href="/nothing-here/">x</a>'));
  assert.equal(none.sources[0].reason, 'no-bundle-eligible-documents');
});

test('a discovered PDF becomes a v2 bundle whose quotes are exact page substrings', async (t) => {
  const dirs = await workspace(t);
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}\n${CLINICAL2}`]);
  const url = 'https://www.opq.org/guide-renal.pdf';
  const report = await collect(dirs, [{ id: 'opq-docs', seed: 'https://www.opq.org/documentation/', pathPattern: '^/guide-[a-z]+\\.pdf$', relevancePattern: 'guide' }],
    async (target) => target.includes('documentation') ? htmlResponse('<a href="/guide-renal.pdf">Guide</a>') : pdfResponse(pdf));
  assert.equal(report.status, 'completed');
  assert.equal(report.bundles, 1);
  const [name] = await bundleNames(dirs.bundles);
  const bundle = JSON.parse(await fs.readFile(path.join(dirs.bundles, name), 'utf8'));
  assert.equal(bundle.schema, 'aipharmagent.hermes.bundle/2');
  assert.equal(bundle.contextGraphId, 'aipharmagent');
  assert.equal(bundle.source.url, url);
  assert.equal(bundle.source.title, 'opq-docs: guide-renal.pdf');
  assert.ok(bundle.passages.length >= 1 && bundle.passages.length <= 2);
  const file = path.join(dirs.base, 'verify.pdf');
  await fs.writeFile(file, pdf);
  const pages = (await runTool('pdftotext', ['-q', '-enc', 'UTF-8', file, '-'])).split('\f');
  pages.pop();
  for (const passage of bundle.passages) {
    const page = pages[passage.pageNumber - 1];
    assert.ok(page.includes(passage.quote), 'quote is an exact source substring');
    assert.ok(page.slice(0, SEGMENT_CHARS).includes(passage.quote), 'quote sits inside one intake segment');
    assert.equal(passage.quote.includes('reproduction partielle'), false, 'the rights notice is not evidence');
  }
  assert.equal((await fs.stat(path.join(dirs.bundles, name))).mode & 0o777, 0o600);
});

test('direct PDFs bundle while robots, redirects, size, type and network failures stay refusals', async (t) => {
  const dirs = await workspace(t);
  const url = 'https://www.opq.org/direct.pdf';
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}`]);
  const ok = await collect(dirs, [{ id: 'direct-opq', seed: url, mode: 'direct' }], async () => pdfResponse(pdf));
  assert.equal(ok.bundles, 1);

  const robotsDirs = await workspace(t);
  const robotsReport = await collectBundles({ configs: [config({ id: 'direct-opq', seed: url, mode: 'direct' })], bundlesDir: robotsDirs.bundles, stateFile: robotsDirs.stateFile, quarantineFile: robotsDirs.quarantineFile, fetcher: async () => pdfResponse(pdf), robots: async () => false });
  assert.equal(robotsReport.status, 'degraded');
  assert.equal(robotsReport.errors[0].category, 'robots-disallowed');
  assert.equal(robotsReport.bundles, 0);

  const cases = [
    [async () => new Response(null, { status: 302 }), 'source-http-302'],
    [async () => new Response('x', { headers: { 'content-type': 'image/png' } }), 'source-content-type'],
    [async () => htmlResponse('<html><body>Error page</body></html>'), 'source-content-type'],
    [async () => new Response('x', { headers: { 'content-type': 'application/pdf', 'content-length': String(9 * 1024 * 1024) } }), 'source-size-limit'],
    [async () => { throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }); }, 'source-network'],
  ];
  for (const [fetcher, category] of cases) {
    const each = await workspace(t);
    const report = await collect(each, [{ id: 'direct-opq', seed: url, mode: 'direct' }], fetcher);
    assert.equal(report.status, 'degraded', category);
    assert.equal(report.errors[0].category, category);
    assert.equal(report.bundles, 0);
  }
});

test('a privacy hit or an unreadable PDF writes no bundle and stores no source text', async (t) => {
  const dirs = await workspace(t);
  const phi = await collect(dirs, [{ id: 'direct-opq', seed: 'https://www.opq.org/phi.pdf', mode: 'direct' }], async () => pdfResponse(sourcePdf([`${PHI} ${CLINICAL}`])));
  assert.equal(phi.excluded, 1);
  assert.equal(phi.bundles, 0);
  assert.equal((await fs.readFile(dirs.stateFile, 'utf8')).includes('Tremblay'), false);
  assert.deepEqual(await bundleNames(dirs.bundles), []);

  const brokenDirs = await workspace(t);
  const broken = await collect(brokenDirs, [{ id: 'direct-opq', seed: 'https://www.opq.org/broken.pdf', mode: 'direct' }], async () => pdfResponse(Buffer.from('not a pdf')));
  assert.equal(broken.status, 'failed');
  assert.equal(broken.errors[0].category, 'extract-failed');
  assert.equal(broken.bundles, 0);
  const failures = JSON.parse(await fs.readFile(brokenDirs.stateFile, 'utf8')).failures;
  assert.equal(Object.values(failures)[0].failed, true);
});

test('page limits, empty text, replay and drop-file recovery are distinguished honestly', async (t) => {
  const dirs = await workspace(t);
  const twoPages = sourcePdf(['cover', `${grantPdf}\n${CLINICAL}`]);
  const limited = await collect(dirs, [{ id: 'direct-opq', seed: 'https://www.opq.org/two.pdf', mode: 'direct' }], async () => pdfResponse(twoPages), { maxPdfPages: 1 });
  assert.equal(limited.errors[0].category, 'page-limit');
  assert.equal(limited.bundles, 0);

  const emptyDirs = await workspace(t);
  const empty = await collect(emptyDirs, [{ id: 'direct-opq', seed: 'https://www.opq.org/short.pdf', mode: 'direct' }], async () => pdfResponse(sourcePdf(['Titre court'])));
  assert.equal(empty.errors[0].category, 'no-excerpts');

  const stable = 'https://www.opq.org/stable.pdf';
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}`]);
  assert.equal((await collect(dirs, [{ id: 'direct-opq', seed: stable, mode: 'direct' }], async () => pdfResponse(pdf))).bundles, 1);
  const [name] = await bundleNames(dirs.bundles);
  const before = await fs.readFile(path.join(dirs.bundles, name), 'utf8');
  const replay = await collect(dirs, [{ id: 'direct-opq', seed: stable, mode: 'direct' }], async () => pdfResponse(pdf));
  assert.deepEqual([replay.bundles, replay.unchanged], [0, 1]);
  assert.equal(await fs.readFile(path.join(dirs.bundles, name), 'utf8'), before);
  await fs.rm(path.join(dirs.bundles, name));
  await collect(dirs, [{ id: 'direct-opq', seed: stable, mode: 'direct' }], async () => pdfResponse(pdf));
  assert.deepEqual(await bundleNames(dirs.bundles), [name]);
});

test('changed bytes of identical size and page count are a new identity, never a false reconcile', async (t) => {
  const dirs = await workspace(t);
  const seed = 'https://www.opq.org/changing.pdf';
  const before = sourcePdf([`${grantPdf}\n${CLINICAL}`]);
  const after = sourcePdf([`${grantPdf}\n${CLINICAL.replace('adulte', 'ainee ')}`]);
  assert.equal(before.length, after.length);
  await collect(dirs, [{ id: 'direct-opq', seed, mode: 'direct' }], async () => pdfResponse(before));
  const first = JSON.parse(await fs.readFile(dirs.stateFile, 'utf8')).documents[seed];
  const report = await collect(dirs, [{ id: 'direct-opq', seed, mode: 'direct' }], async () => pdfResponse(after));
  assert.equal(report.bundles, 1);
  const second = JSON.parse(await fs.readFile(dirs.stateFile, 'utf8')).documents[seed];
  assert.notEqual(second.sha256, first.sha256);
  assert.notEqual(second.bundleHash, first.bundleHash);
  assert.equal((await bundleNames(dirs.bundles)).length, 1);
});

test('a bundle names the exact original bytes, so unchanged quotes are never mistaken for an unchanged source', async (t) => {
  const dirs = await workspace(t);
  const seed = 'https://www.opq.org/hash-bound.pdf';
  const before = sourcePdf([`${grantPdf}\n${CLINICAL}\n${CLINICAL2}`]);
  assert.equal((await collect(dirs, [{ id: 'direct-opq', seed, mode: 'direct' }], async () => pdfResponse(before))).bundles, 1);
  const [name] = await bundleNames(dirs.bundles);
  const firstText = await fs.readFile(path.join(dirs.bundles, name), 'utf8');
  const first = JSON.parse(firstText);
  assert.equal(first.source.sha256, hash(before));
  // The edit lands after both selected passages, so the quotes repeat while the original changed.
  const after = sourcePdf([`${grantPdf}\n${CLINICAL}\n${CLINICAL2}\n${'Instruction modifiee pour la version suivante. '.repeat(30)}`]);
  assert.equal((await collect(dirs, [{ id: 'direct-opq', seed, mode: 'direct' }], async () => pdfResponse(after))).bundles, 1);
  const second = JSON.parse(await fs.readFile(path.join(dirs.bundles, name), 'utf8'));
  assert.equal(second.source.sha256, hash(after));
  assert.deepEqual(second.passages, first.passages, 'the excerpt text can repeat');
  assert.notEqual(await fs.readFile(path.join(dirs.bundles, name), 'utf8'), firstText, 'but the bundle identity follows the original bytes');
});

test('rate limits are honoured, counters saturate and a deferred source cannot starve another', async (t) => {
  const dirs = await workspace(t);
  const blocked = 'https://www.opq.org/blocked.pdf';
  const other = 'https://www.opq.org/other.pdf';
  const sources = [{ id: 'blocked', seed: blocked, mode: 'direct' }, { id: 'other', seed: other, mode: 'direct' }];
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}`]);
  const fetcher = async (url) => url === blocked
    ? new Response('slow down', { status: 429, headers: { 'retry-after': '10800' } })
    : pdfResponse(pdf);
  const before = Date.now();
  const first = await collect(dirs, sources, fetcher, { limit: 1 });
  assert.equal(first.status, 'degraded');
  const failure = JSON.parse(await fs.readFile(dirs.stateFile, 'utf8')).failures[blocked];
  const delay = failure.until - before;
  assert.ok(delay >= 2.5 * 60 * 60 * 1000 && delay <= 3.2 * 60 * 60 * 1000, `honours Retry-After (${delay})`);

  const second = await collect(dirs, sources, fetcher, { limit: 1 });
  assert.equal(second.bundles, 1, 'the deferred source does not consume the next run');
  assert.ok(second.deferred >= 1);
  const state = JSON.parse(await fs.readFile(dirs.stateFile, 'utf8'));
  state.failures[blocked].count = 100;
  state.failures[blocked].until = Date.now() - 1;
  await fs.writeFile(dirs.stateFile, JSON.stringify(state));
  await collect(dirs, sources, async () => new Response('slow down', { status: 429 }), { limit: 1 });
  assert.equal(JSON.parse(await fs.readFile(dirs.stateFile, 'utf8')).failures[blocked].count, 100);
});

test('corrupt state, interrupted temp files and an overlapping run fail closed', async (t) => {
  const dirs = await workspace(t);
  const url = 'https://www.opq.org/state.pdf';
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}`]);
  await fs.mkdir(path.dirname(dirs.stateFile), { recursive: true });
  await fs.mkdir(dirs.bundles, { recursive: true });
  await fs.writeFile(path.join(dirs.bundles, '.hermes-interrupted.json.tmp'), '{"partial":');
  await fs.writeFile(dirs.stateFile, 'not json');
  await assert.rejects(collect(dirs, [{ id: 'direct-opq', seed: url, mode: 'direct' }], async () => pdfResponse(pdf)), /Invalid collector state/);
  assert.equal(await fs.readFile(dirs.stateFile, 'utf8'), 'not json');
  await fs.rm(dirs.stateFile);
  assert.equal((await collect(dirs, [{ id: 'direct-opq', seed: url, mode: 'direct' }], async () => pdfResponse(pdf))).bundles, 1);
  assert.equal((await fs.readdir(dirs.bundles)).includes('.hermes-interrupted.json.tmp'), true, 'leftovers are ignored, not consumed');

  const { acquireOwnerLock, releaseOwnerLock } = await import('../scripts/owner-lock.mjs');
  const lockFile = path.join(path.dirname(dirs.stateFile), 'collect.lock');
  const lock = await acquireOwnerLock(lockFile);
  t.after(() => releaseOwnerLock(lockFile, lock));
  await assert.rejects(collect(dirs, [{ id: 'direct-opq', seed: url, mode: 'direct' }], async () => pdfResponse(pdf)), /already running/);
});

test('dry-run discovers and reports without writing bundles or state', async (t) => {
  const dirs = await workspace(t);
  const calls = [];
  const report = await collect(dirs, [{ id: 'opq-docs', seed: 'https://www.opq.org/documentation/', pathPattern: '^/guide-[a-z]+\\.pdf$', relevancePattern: 'guide' }],
    async (url) => { calls.push(url); return htmlResponse('<a href="/guide-renal.pdf">Guide</a>'); }, { dryRun: true });
  assert.deepEqual(calls, ['https://www.opq.org/documentation/'], 'dry-run does not fetch documents');
  assert.equal(report.discovered, 1);
  assert.equal(report.bundles, 0);
  await assert.rejects(fs.stat(dirs.stateFile), { code: 'ENOENT' });
  await assert.rejects(fs.stat(dirs.bundles), { code: 'ENOENT' });
});

test('the collector itself stages nothing and the guarded adapter shares only with verified rights', async (t) => {
  const dirs = await workspace(t);
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}\n${CLINICAL2}\n${FILLER}`]);
  const pdfPath = path.join(dirs.base, 'fixture.pdf');
  await fs.writeFile(pdfPath, pdf);
  const { calls, deps } = await graphFixture(dirs, pdf, pdfPath);

  const collected = await collect(dirs, [{ id: 'direct-opq', seed: 'https://www.opq.org/guided-cycle.pdf', mode: 'direct' }], async () => pdfResponse(pdf));
  assert.equal(collected.bundles, 1);
  assert.equal(calls.length, 0, 'the collector makes no graph call');

  const result = await runBundles(deps);
  assert.deepEqual(result.counts, { staged: 1, shared: 2, skipped: 0, excluded: 0, failed: 0 });
  const label = [...deps.swm.values()].filter((quad) => quad.predicate === 'https://aipharmagent.com/ontology#publicationStatus').map((quad) => JSON.parse(quad.object));
  assert.equal(label.length, 2, 'one immutable asset per exact excerpt');
  assert.equal(label.every((value) => value === 'automatically curated; not human verified'), true);
  assert.equal(calls.some((call) => /verifiable|chain|vm\//i.test(call.route)), false);
});

test('an unresolved-rights PDF is bundled but never shared', async (t) => {
  const dirs = await workspace(t);
  const url = 'https://www.publicationsduquebec.gouv.qc.ca/law.pdf';
  const pdf = sourcePdf([[CLINICAL, CLINICAL2].join('\n')]);
  const pdfPath = path.join(dirs.base, 'fixture.pdf');
  await fs.writeFile(pdfPath, pdf);
  const { calls, deps } = await graphFixture(dirs, pdf, pdfPath);
  assert.equal((await collect(dirs, [{ id: 'editeur', seed: url, mode: 'direct' }], async () => pdfResponse(pdf))).bundles, 1);
  const result = await runBundles(deps);
  assert.equal(result.counts.shared, 0);
  assert.equal(result.counts.excluded, 1);
  assert.equal(calls.filter((call) => call.route.endsWith('/swm/share')).length, 0);
  assert.equal(deps.swm.size, 0);
});

test('runner, collector and adapter report exact counts for success, zero-new and partial failure', async (t) => {
  const dirs = await workspace(t);
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}\n${CLINICAL2}\n${FILLER}`]);
  const pdfPath = path.join(dirs.base, 'fixture.pdf');
  await fs.writeFile(pdfPath, pdf);
  const { deps } = await graphFixture(dirs, pdf, pdfPath);
  const env = { ...process.env, AIPHARM_HERMES_STATE: path.join(dirs.base, 'state'), AIPHARM_HERMES_BUNDLES: dirs.bundles };
  const source = { id: 'direct-opq', seed: 'https://www.opq.org/guided-cycle.pdf', mode: 'direct' };
  const run = (fetcher, status) => runCycle({
    env,
    collector: async () => {
      const report = status ? { status, discovered: 0 } : await collect(dirs, [source], fetcher);
      return { status, detail: 'collector', exitCode: 0, output: JSON.stringify(report) };
    },
    publication: () => runBundles(deps),
  });

  const success = await run(async () => pdfResponse(pdf));
  assert.equal(success.summary.outcome, 'success');
  assert.equal(success.summary.exitCode, 0);
  assert.deepEqual(success.summary.counts, { discovered: 1, staged: 1, shared: 2, skipped: 0, excluded: 0, failed: 0 });

  const replay = await run(async () => pdfResponse(pdf));
  assert.equal(replay.summary.outcome, 'zero-new');
  assert.deepEqual(replay.summary.counts, { discovered: 0, staged: 0, shared: 0, skipped: 1, excluded: 0, failed: 0 });

  const total = await run(null, 'failed');
  assert.equal(total.summary.outcome, 'failed');
  assert.equal(total.summary.exitCode, 2);
});

test('a collector failure with publication progress is degraded, not a false success or total loss', async (t) => {
  const dirs = await workspace(t);
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}\n${CLINICAL2}\n${FILLER}`]);
  const pdfPath = path.join(dirs.base, 'fixture.pdf');
  await fs.writeFile(pdfPath, pdf);
  const { deps } = await graphFixture(dirs, pdf, pdfPath);
  const env = { ...process.env, AIPHARM_HERMES_STATE: path.join(dirs.base, 'state'), AIPHARM_HERMES_BUNDLES: dirs.bundles };
  // The collector fails on one source but a valid bundle is already queued and publishes.
  assert.equal((await collect(dirs, [{ id: 'direct-opq', seed: 'https://www.opq.org/queued.pdf', mode: 'direct' }], async () => pdfResponse(pdf))).bundles, 1);
  const result = await runCycle({
    env,
    collector: async () => ({ status: 'failed', detail: 'collector exited 1', exitCode: 1, output: '{"discovered":0}' }),
    publication: () => runBundles(deps),
  });
  assert.equal(result.summary.outcome, 'degraded');
  assert.equal(result.summary.exitCode, 1);
  assert.equal(result.summary.counts.shared, 2);
  assert.equal(result.summary.counts.discovered, 0);
});

test('no credential value or selected quote reaches persisted state', async (t) => {
  const dirs = await workspace(t);
  process.env.DKG_API_TOKEN = 'sk-test-value-should-never-persist';
  t.after(() => { delete process.env.DKG_API_TOKEN; });
  const pdf = sourcePdf([`${grantPdf}\n${CLINICAL}`]);
  const report = await collect(dirs, [{ id: 'direct-opq', seed: 'https://www.opq.org/secret.pdf', mode: 'direct' }], async () => pdfResponse(pdf));
  const state = await fs.readFile(dirs.stateFile, 'utf8');
  assert.equal(state.includes('sk-test-value-should-never-persist'), false);
  assert.equal(state.includes(CLINICAL.slice(0, 40)), false);
  assert.equal(JSON.stringify(report).includes(CLINICAL.slice(0, 40)), false);
  assert.equal((await bundleNames(dirs.bundles)).length, 1, 'the bundle is the only place the exact quote is stored');
});

test('selectPassages keeps quotes inside one intake segment and skips thin cover pages', () => {
  const body = [CLINICAL, CLINICAL2].join('\n');
  const pages = ['Titre', body];
  const passages = selectPassages(pages, 2);
  assert.equal(passages.length, 2);
  for (const passage of passages) {
    assert.equal(passage.pageNumber, 2);
    assert.ok(pages[1].includes(passage.quote));
    assert.ok(pages[1].slice(0, SEGMENT_CHARS).includes(passage.quote));
    assert.ok(passage.quote.length <= 1000);
  }
  const overlong = `${'x'.repeat(1200)}\n${body}`;
  assert.equal(selectPassages([overlong], 2).length, 2);
  assert.deepEqual(selectPassages([], 2), []);
});

async function graphFixture(dirs, pdf, pdfPath) {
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
  const deps = {
    dir: dirs.bundles,
    stateDir: path.join(dirs.base, 'state'),
    inbox: dirs.inbox,
    request,
    robots: async () => true,
    ingestImpl: async (input, options) => ingest({ file: pdfPath, source: input.url, name: input.name }, options),
    resolve: ({ inbox, slug, stage, fetchOriginal }) => resolveSourceReuse({ inbox, slug, stage, fetchOriginal: fetchOriginal || (async (target) => ({ url: target, bytes: pdf, originalSha256: hash(pdf) })) }),
    swm,
    wm,
  };
  return { calls, deps };
}
