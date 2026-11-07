import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { reconcileWm } from '../scripts/reconcile-wm.mjs';
import { triplesForEntity } from '../scripts/dkg.mjs';

const NS = 'https://aipharmagent.com/ontology#';
const id = n => `https://aipharmagent.com/ka/private-${String(n).padStart(5, '0')}`;
const entity = (n, type = 'pharm:SourceDraft') => ({ '@id': id(n), '@type': type, sourceDocument: { '@id': 'https://www.opq.org/synthetic.pdf' }, sourceQuote: ['Synthetic passage one.', 'Synthetic passage two.'], sourceHash: 'a'.repeat(64) });
async function fixture(t) {
  const dir = await fs.mkdtemp('/tmp/opencode/reconcile-wm-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const inbox = path.join(dir, 'inbox'), legacyDir = path.join(dir, 'legacy');
  await fs.mkdir(inbox);
  await fs.mkdir(legacyDir);
  return { inbox, legacyDir };
}
async function source(inbox, item, bad = false) {
  const slug = `source-${item['@id'].split('-').at(-1)}`;
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir);
  const payload = { '@graph': [item] };
  const text = JSON.stringify(payload);
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), text);
  await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify({ status: 'written', contextGraphId: bad ? 'other' : 'aipharmagent', slug, layer: 'working-memory', shared: false, payloadHash: createHash('sha256').update(text).digest('hex') }));
}
function daemon(entities, shared = [], transform = rows => rows) {
  const triples = entities.flatMap(triplesForEntity);
  const ids = [...new Set(triples.map(t => t.subject))].sort();
  const calls = [];
  const request = async (method, route, body) => {
    calls.push(body);
    assert.equal(method, 'POST');
    assert.equal(route, '/api/query');
    assert.equal(body.contextGraphId, 'aipharmagent');
    assert.ok(['working-memory', 'shared-working-memory'].includes(body.view));
    let rows;
    if (body.sparql.startsWith('SELECT DISTINCT ?s WHERE')) {
      assert.match(body.sparql, /ORDER BY STR\(\?s\) LIMIT 200$/);
      const cursor = JSON.parse(body.sparql.match(/> (".*")\)/)[1]);
      rows = (body.view === 'working-memory' ? ids : shared).filter(s => s > cursor).slice(0, 200).map(s => ({ s }));
    } else {
      assert.equal(body.view, 'working-memory');
      const subjects = [...body.sparql.matchAll(/<(https:\/\/aipharmagent\.com\/ka\/[^>]+)>/g)].map(m => m[1]);
      rows = triples.filter(t => subjects.includes(t.subject)).map(t => ({ s: t.subject, p: t.predicate, v: t.object }));
    }
    return transform({ result: { bindings: rows } }, body);
  };
  return { request, calls };
}

test('reconciles multiple pages, multivalued types/quotes, exact legacy seeds and receipt mismatches without promotion or private output', async t => {
  const dirs = await fixture(t);
  const entities = Array.from({ length: 203 }, (_, n) => entity(n));
  entities[0]['@type'] = ['pharm:SourceDraft', 'pharm:Other'];
  entities[202]['@type'] = [];
  await source(dirs.inbox, entities[0]);
  await source(dirs.inbox, { ...entities[1], sourceQuote: 'Different local text.' });
  await source(dirs.inbox, entities[2], true);
  await fs.writeFile(path.join(dirs.legacyDir, 'seeds.jsonld'), JSON.stringify({ '@graph': [entities[3], { ...entities[4], sourceHash: 'b'.repeat(64) }] }));
  const mock = daemon(entities, [id(5)]);
  const report = await reconcileWm({ ...dirs, request: mock.request });
  assert.equal(report.complete, false);
  assert.equal(report.wm.complete, true);
  assert.equal(report.remoteSubjectsAssessed, true);
  assert.equal(report.wm.subjects, 203);
  assert.equal(report.linkage.multiTyped, 1);
  assert.equal(report.linkage.missingType, 1);
  assert.deepEqual(report.byDisposition, { 'receipt-backed-intake': 1, 'receipt-mismatch': 1, 'legacy-unreconciled': 197, 'legacy-local-payload-match': 1, 'legacy-local-id-only': 1, shared: 1, 'missing-type': 1 });
  assert.equal(report.local.integrityBlocked, 1);
  assert.equal(report.correspondence.legacyExactPayloadMatches, 1);
  assert.equal(report.graphWrites, 0);
  assert.equal(report.publicationEligibilityAssessed, false);
  assert.doesNotMatch(JSON.stringify(report), /private-|Synthetic|https:|source-000/);
  assert.equal(mock.calls.filter(c => c.sparql.startsWith('SELECT DISTINCT ?s WHERE') && c.view === 'working-memory').length, 2);
});

test('invalid, oversized, unordered and out-of-page daemon responses fail closed', async t => {
  const dirs = await fixture(t);
  for (const transform of [
    () => ({ bindings: [] }),
    () => ({ result: { bindings: {} } }),
    () => ({ result: { bindings: Array.from({ length: 201 }, () => ({ s: id(0) })) } }),
    () => ({ result: { bindings: [{ s: id(1) }, { s: id(0) }] } }),
    (payload, body) => body.sparql.startsWith('SELECT DISTINCT ?s ?p') ? { result: { bindings: [{ s: id(99), p: `${NS}sourceQuote`, v: 'x' }] } } : payload,
    () => ({ result: { bindings: [{ s: 5 }] } }),
    () => ({ result: { bindings: [] }, padding: 'x'.repeat(8 * 1024 * 1024) }),
  ]) await assert.rejects(reconcileWm({ ...dirs, request: daemon([entity(0)], [], transform).request }));
});

test('scans all directories past 1000 and refuses source/seed symlinks and oversized files', async t => {
  const dirs = await fixture(t);
  for (let n = 0; n < 1001; n++) await fs.mkdir(path.join(dirs.inbox, `missing-${n}`));
  await source(dirs.inbox, entity(0));
  await fs.symlink(dirs.inbox, path.join(dirs.inbox, 'link'));
  await fs.symlink(path.join(dirs.inbox, 'source-00000/source-00000.jsonld'), path.join(dirs.legacyDir, 'linked.jsonld'));
  await fs.writeFile(path.join(dirs.legacyDir, 'oversized.jsonld'), ' '.repeat(8 * 1024 * 1024 + 1));
  const report = await reconcileWm({ ...dirs, request: daemon([entity(0)]).request });
  assert.equal(report.local.sourceFolders, 1002);
  assert.equal(report.local.validReceipts, 1);
  assert.equal(report.local.symlinksBlocked, 1);
  assert.equal(report.legacy.symlinksBlocked, 1);
  assert.equal(report.legacy.invalidFiles, 1);
  assert.equal(report.byDisposition['receipt-backed-intake'], 1);
  await assert.rejects(reconcileWm({ ...dirs, inbox: path.join(dirs.inbox, 'link') }), /symlink/);
});

test('subject safety bound explicitly returns incomplete rather than claiming all WM', async t => {
  const dirs = await fixture(t);
  const entities = Array.from({ length: 10001 }, (_, n) => ({ '@id': id(n), '@type': 'pharm:SourceExcerpt' }));
  const report = await reconcileWm({ ...dirs, request: daemon(entities).request });
  assert.equal(report.complete, false);
  assert.equal(report.wm.complete, false);
  assert.equal(report.remoteSubjectsAssessed, false);
  assert.equal(report.wm.subjects, 10000);
  assert.equal(report.byDisposition['legacy-unreconciled'], 10000);
});
