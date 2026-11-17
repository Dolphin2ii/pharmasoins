import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startGuard, decide, normalizeQuads, unquote, RECORD_PREFIX } from '../scripts/hermes-guard.mjs';

const GRAPH = 'aipharmagent';
const KA = 'hermes-unvalidated-0123456789abcdef';
const SHA = 'a'.repeat(64);
const SUBJECT = `${RECORD_PREFIX}${SHA.slice(0, 16)}`;
const predicate = (name) => `${RECORD_PREFIX}${name}`;
const quads = (passages = []) => ([
  { subject: SUBJECT, predicate: predicate('sourceSha256'), object: SHA },
  { subject: SUBJECT, predicate: predicate('mediaType'), object: 'application/pdf' },
  { subject: SUBJECT, predicate: predicate('pageCount'), object: '3' },
  ...passages.map(([page, quote]) => ({ subject: SUBJECT, predicate: predicate('excerpt'), object: `${page}|${quote}` })),
]);

async function upstream(t) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: Buffer.concat(parts).toString('utf8') });
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.method === 'GET' && req.url.includes('/wm/quads')) res.end(JSON.stringify({ quads: [{ subject: SUBJECT, predicate: predicate('excerpt'), object: '"1|x"' }] }));
    else res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}`, calls };
}

async function guardFor(t) {
  const real = await upstream(t);
  const guard = await startGuard({ upstream: real.url, token: 'real-daemon-token', kaName: KA, subject: SUBJECT });
  t.after(() => guard.close());
  return { guard, real };
}

const post = (guard, path, body, token = guard.token) => fetch(`${guard.url}${path}`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

test('the guard refuses an unknown bearer before any upstream contact', async (t) => {
  const { guard, real } = await guardFor(t);
  const response = await post(guard, '/api/knowledge-assets', { contextGraphId: GRAPH, name: KA, quads: quads() }, 'not-the-token');
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, 'unauthorized');
  assert.equal(real.calls.length, 0);
});

test('create is forwarded only as pinned graph/name/quads with share and finalize forced off', async (t) => {
  const { guard, real } = await guardFor(t);
  const response = await post(guard, '/api/knowledge-assets', { contextGraphId: GRAPH, name: KA, quads: quads([[1, 'exact source text here']]) });
  assert.equal(response.status, 200);
  assert.equal(real.calls.length, 1);
  const forwarded = JSON.parse(real.calls[0].body);
  assert.deepEqual(Object.keys(forwarded).sort(), ['alsoShareSwm', 'contextGraphId', 'finalize', 'name', 'quads']);
  assert.equal(forwarded.alsoShareSwm, false);
  assert.equal(forwarded.finalize, false);
  assert.equal(forwarded.contextGraphId, GRAPH);
  assert.equal(forwarded.name, KA);
  assert.equal(real.calls[0].auth, 'Bearer real-daemon-token');
});

test('publication, sealing, sharing and unknown create options never reach the daemon', async (t) => {
  const { guard, real } = await guardFor(t);
  const attempts = [
    { contextGraphId: GRAPH, name: KA, quads: quads(), alsoShareSwm: true },
    { contextGraphId: GRAPH, name: KA, quads: quads(), alsoPublishVm: true },
    { contextGraphId: GRAPH, name: KA, quads: quads(), alsoPublishVm: { network: 'mainnet-gnosis' } },
    { contextGraphId: GRAPH, name: KA, quads: quads(), finalize: true },
    { contextGraphId: GRAPH, name: KA, quads: quads(), publish: true },
    { contextGraphId: GRAPH, name: KA, quads: quads(), also_share_swm: true },
    { contextGraphId: GRAPH, name: KA, quads: quads(), subGraphName: 'other' },
    { contextGraphId: 'agent-context', name: KA, quads: quads() },
    { contextGraphId: GRAPH, name: 'official-validated-draft', quads: quads() },
  ];
  for (const body of attempts) {
    const response = await post(guard, '/api/knowledge-assets', body);
    assert.equal(response.status, 403, JSON.stringify(body));
  }
  assert.equal(real.calls.length, 0);
});

test('quads are rebuilt from subject/predicate/object only and pinned to one subject', async (t) => {
  const { guard, real } = await guardFor(t);
  const bad = [
    { contextGraphId: GRAPH, name: KA, quads: [...quads(), { subject: 'urn:attacker:claim', predicate: predicate('excerpt'), object: '1|injected' }] },
    { contextGraphId: GRAPH, name: KA, quads: [{ subject: SUBJECT, predicate: 'urn:attacker:other', object: 'x' }] },
    { contextGraphId: GRAPH, name: KA, quads: [{ subject: SUBJECT, predicate: predicate('excerpt'), object: '1|dup' }, { subject: SUBJECT, predicate: predicate('excerpt'), object: '1|dup' }] },
    { contextGraphId: GRAPH, name: KA, quads: [{ subject: SUBJECT, predicate: predicate('excerpt'), object: '1|x', graph: 'urn:other' }] },
    { contextGraphId: GRAPH, name: KA, quads: 'not-an-array' },
  ];
  for (const body of bad) assert.equal((await post(guard, '/api/knowledge-assets', body)).status, 403, JSON.stringify(body));
  assert.equal(real.calls.length, 0);
});

test('write is pinned to the same asset, graph and record shape', async (t) => {
  const { guard, real } = await guardFor(t);
  for (const name of ['hermes-unvalidated-other', 'official-abc', 'memory']) {
    const response = await post(guard, `/api/knowledge-assets/${name}/wm/write`, { contextGraphId: GRAPH, quads: quads() });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'name-mismatch');
  }
  const write = await post(guard, `/api/knowledge-assets/${KA}/wm/write`, { contextGraphId: GRAPH, quads: quads([[2, 'another exact passage']]), alsoShareSwm: true });
  assert.equal((await write.json()).code, 'unexpected-field:alsoShareSwm');
  const ok = await post(guard, `/api/knowledge-assets/${KA}/wm/write`, { contextGraphId: GRAPH, quads: quads([[2, 'another exact passage']]) });
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(JSON.parse(real.calls[0].body)).sort(), ['contextGraphId', 'quads']);
  const wrongGraphRead = await fetch(`${guard.url}/api/knowledge-assets/${KA}/wm/quads?contextGraphId=agent-context`, { headers: { authorization: `Bearer ${guard.token}` } });
  assert.equal(wrongGraphRead.status, 403);
  const read = await fetch(`${guard.url}/api/knowledge-assets/${KA}/wm/quads?contextGraphId=${GRAPH}`, { headers: { authorization: `Bearer ${guard.token}` } });
  assert.equal(read.status, 200);
});

test('no SPARQL route exists and only the canonical read query is forwarded', async (t) => {
  const { guard, real } = await guardFor(t);
  for (const body of [
    { contextGraphId: GRAPH, sparql: 'SELECT * WHERE { ?s ?p ?o } LIMIT 1' },
    { contextGraphId: GRAPH, sparql: 'INSERT DATA { <urn:a> <urn:b> <urn:c> }' },
  ]) {
    assert.equal((await post(guard, '/api/query', body)).status, 403);
  }
  // Query-parameter hardening on the readback route: no alternate lane, no duplicates, no unknown keys.
  const read = async (search) => {
    const response = await fetch(`${guard.url}/api/knowledge-assets/${KA}/wm/quads${search}`, { headers: { authorization: `Bearer ${guard.token}` } });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  for (const search of [
    `?contextGraphId=${GRAPH}&agentAddress=0x${'0'.repeat(40)}`,
    `?contextGraphId=${GRAPH}&subGraphName=other`,
    `?contextGraphId=${GRAPH}&contextGraphId=${GRAPH}`,
    `?contextGraphId=${GRAPH}&view=swm`,
    // eslint-disable-next-line no-template-curly-in-string
    `?contextGraphId=${GRAPH}&model=x`,
    `?contextGraph=${GRAPH}`,
    '?contextGraphId=agent-context',
  ]) {
    const result = await read(search);
    assert.equal(result.status, 403, search);
  }
  assert.equal(real.calls.length, 0);
  const ok = await read(`?contextGraphId=${GRAPH}`);
  assert.equal(ok.status, 200);
  assert.equal(real.calls.length, 1);
  assert.equal(real.calls[0].url, `/api/knowledge-assets/${KA}/wm/quads?contextGraphId=${GRAPH}`);
});

test('create and write upstream paths are rebuilt from the pinned name, not taken from the request', async (t) => {
  const { guard, real } = await guardFor(t);
  const create = await post(guard, '/api/knowledge-assets', { contextGraphId: GRAPH, name: KA, quads: quads([[1, 'exact source text here']]) });
  assert.equal(create.status, 200);
  const encoded = await post(guard, `/api/knowledge-assets/${encodeURIComponent(KA)}/wm/write`, { contextGraphId: GRAPH, quads: quads([[2, 'another exact passage']]) });
  assert.equal(encoded.status, 200);
  assert.deepEqual(real.calls.map((call) => call.url), [
    '/api/knowledge-assets',
    `/api/knowledge-assets/${encodeURIComponent(KA)}/wm/write`,
  ]);
});

test('share, publish, import, turn mirror, admin and encoded paths cannot reach a different route', () => {
  const pinned = { kaName: KA, subject: SUBJECT, graphId: GRAPH };
  const refusal = (input) => {
    const decision = decide(input, pinned);
    assert.ok(!['create', 'write', 'read', 'query'].includes(decision.code), JSON.stringify(input));
  };
  for (const pathname of [
    `/api/knowledge-assets/${KA}/swm/share`,
    `/api/knowledge-assets/${KA}/vm/publish`,
    `/api/knowledge-assets/${KA}/wm/finalize`,
    `/api/knowledge-assets/${KA}/wm/import-file`,
    '/api/hermes-channel/persist-turn',
    '/api/openclaw-channel/persist-turn',
    '/api/context-graph/create',
    `/api/knowledge-assets/${KA}%2Fwm%2Fshare`,
    '/api/knowledge-assets/..%2f' + KA,
  ]) refusal({ method: 'POST', pathname, search: '', body: {} });
  assert.equal(decide({ method: 'GET', pathname: `/api/knowledge-assets/${KA}`, search: `?contextGraphId=${GRAPH}`, body: undefined }, pinned).code, 'read');
});

test('normalizeQuads and unquote follow the record contract', () => {
  assert.equal(normalizeQuads([{ subject: SUBJECT, predicate: predicate('excerpt'), object: '1|x' }], { subject: SUBJECT }).quads.length, 1);
  assert.equal(normalizeQuads([{ subject: SUBJECT, predicate: predicate('excerpt'), object: '1|x' }], { subject: 'urn:other' }).error, 'subject-mismatch');
  assert.equal(normalizeQuads([{ subject: SUBJECT, predicate: 'urn:x', object: 'y' }], { subject: SUBJECT }).error, 'predicate-mismatch');
  assert.equal(unquote('"1|le texte \\"exact\\" ici"'), '1|le texte "exact" ici');
  assert.equal(unquote('"a\\\\b"'), 'a\\b');
  assert.equal(unquote('urn:aipharmagent:hermes:x'), 'urn:aipharmagent:hermes:x');
});
