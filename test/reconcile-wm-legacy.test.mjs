import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { reconcileWm } from '../scripts/reconcile-wm.mjs';
import { triplesForEntity } from '../scripts/dkg.mjs';

test('raw legacy URNs and references match separately from rewritten stage identities without claiming receipts', async t => {
  const dir = await fs.mkdtemp('/tmp/opencode/reconcile-legacy-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const inbox = path.join(dir, 'inbox'), legacyDir = path.join(dir, 'legacy');
  await fs.mkdir(inbox);
  await fs.mkdir(legacyDir);
  const entity = { '@id': 'urn:pharmagent:synthetic:doc', '@type': 'pharm:ClinicalDocument', sourceDocument: { '@id': 'urn:pharmagent:synthetic:original' }, sourceQuote: ['Synthetic first.', 'Synthetic second.'] };
  await fs.writeFile(path.join(legacyDir, 'synthetic.jsonld'), JSON.stringify({ '@graph': [entity] }));
  const raw = triplesForEntity(entity).map(triple => ({ ...triple, subject: entity['@id'], object: triple.object.replace('https://aipharmagent.com/ka/', 'urn:pharmagent:') }));
  const rewritten = triplesForEntity(entity);
  const all = [...raw, ...rewritten];
  const request = async (method, route, body) => {
    assert.equal(route, '/api/query');
    assert.equal(method, 'POST');
    if (body.view === 'shared-working-memory') return { result: { bindings: [] } };
    if (body.sparql.startsWith('SELECT DISTINCT ?s WHERE')) return { result: { bindings: [...new Set(all.map(t => t.subject))].sort().map(s => ({ s: { type: 'uri', value: s } })) } };
    return { result: { bindings: all.map(triple => ({ s: triple.subject, p: triple.predicate, v: triple.object })) } };
  };
  const result = await reconcileWm({ inbox, legacyDir, request });
  assert.equal(result.complete, true);
  assert.equal(result.local.validReceipts, 0);
  assert.deepEqual(result.byDisposition, { 'legacy-local-payload-match': 2 });
  assert.equal(result.correspondence.legacyExactPayloadMatches, 2);
  assert.doesNotMatch(JSON.stringify(result), /synthetic|Synthetic|urn:/);
});
