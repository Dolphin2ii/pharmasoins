import test from 'node:test';
import assert from 'node:assert/strict';
import { completeOnce, parseCuratorJson, stripFences } from '../scripts/curator-backend-hermes.mjs';
import { runCurator, assertCuratorDeployment, CURATOR_BACKEND } from '../scripts/review-queue.mjs';

const ok = (content) => async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

test('hermes backend is the default and needs no installed agent copy', async () => {
  assert.equal(CURATOR_BACKEND, 'hermes');
  await assertCuratorDeployment({ backend: 'hermes' });
});

test('completeOnce posts the versioned prompt as system and the envelope as user, with no tool channel', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, body: JSON.parse(init.body), headers: init.headers };
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"candidates":[],"warnings":["x"]}' } }] }), { status: 200 });
  };
  const content = await completeOnce({ prompt: 'SYSTEM', payload: '{"task":"t"}', fetchImpl });
  assert.equal(content, '{"candidates":[],"warnings":["x"]}');
  assert.match(seen.url, /\/v1\/chat\/completions$/);
  assert.equal(seen.body.messages[0].role, 'system');
  assert.equal(seen.body.messages[0].content, 'SYSTEM');
  assert.equal(seen.body.messages[1].content, '{"task":"t"}');
  assert.equal(seen.body.temperature, 0);
  assert.equal(seen.body.stream, false);
  assert.equal(seen.body.tools, undefined);
  assert.equal(seen.body.tool_choice, undefined);
});

test('completeOnce refuses an oversized payload before any request', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; };
  await assert.rejects(completeOnce({ prompt: 'S', payload: 'x'.repeat(256 * 1024 + 1), fetchImpl }), /exceeds 256 KiB/);
  assert.equal(called, false);
});

test('completeOnce never leaks the endpoint or key in a transport error', async () => {
  const fetchImpl = async () => {
    const error = new Error('ECONNREFUSED 127.0.0.1:20128 key=sk_9router');
    error.code = 'ECONNREFUSED';
    throw error;
  };
  await assert.rejects(
    completeOnce({ prompt: 'S', payload: 'p', fetchImpl }),
    (error) => /Curator request failed/.test(error.message) && !error.message.includes('sk_9router') && !error.message.includes('20128')
  );
});

test('a transport error without a whitelisted code reports no free-form detail', async () => {
  const fetchImpl = async () => { throw new Error('dial tcp 10.0.0.9:20128: key sk_9router'); };
  await assert.rejects(
    completeOnce({ prompt: 'S', payload: 'p', fetchImpl }),
    (error) => error.message === 'Curator request failed'
  );
});

test('a non-E-prefixed or oversized code is not echoed', async () => {
  const fetchImpl = async () => { const error = new Error('x'); error.code = 'ENOTREAL sk_9router'; throw error; };
  await assert.rejects(completeOnce({ prompt: 'S', payload: 'p', fetchImpl }), (error) => error.message === 'Curator request failed');
  const long = async () => { const error = new Error('x'); error.code = `E${'X'.repeat(40)}`; throw error; };
  await assert.rejects(completeOnce({ prompt: 'S', payload: 'p', fetchImpl: long }), (error) => error.message === 'Curator request failed');
});

test('completeOnce reports HTTP status only on a non-ok response', async () => {
  const fetchImpl = async () => new Response('{"error":"nope"}', { status: 429 });
  await assert.rejects(completeOnce({ prompt: 'S', payload: 'p', fetchImpl }), /HTTP 429/);
});

test('completeOnce rejects an unexpected tool channel', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ choices: [{ message: { content: '{}', tool_calls: [{ id: 'x' }] } }] }), { status: 200 });
  await assert.rejects(completeOnce({ prompt: 'S', payload: 'p', fetchImpl }), /unexpected tool use/);
});

test('completeOnce rejects a non-JSON envelope and a missing content field', async () => {
  await assert.rejects(completeOnce({ prompt: 'S', payload: 'p', fetchImpl: async () => new Response('not json', { status: 200 }) }), /non-JSON envelope/);
  await assert.rejects(completeOnce({ prompt: 'S', payload: 'p', fetchImpl: async () => new Response(JSON.stringify({ choices: [{}] }), { status: 200 }) }), /Incomplete curator response/);
});

test('stripFences and parseCuratorJson tolerate fenced JSON but reject non-objects', () => {
  assert.equal(stripFences('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(stripFences('  {"a":1}  '), '{"a":1}');
  assert.deepEqual(parseCuratorJson('{"candidates":[],"warnings":[]}'), { candidates: [], warnings: [] });
  assert.throws(() => parseCuratorJson('[]'), /must be an object/);
  assert.throws(() => parseCuratorJson('not json'), /invalid JSON/);
});

test('open code rollback backend still enforces the installed-prompt assertion', async () => {
  await assert.rejects(assertCuratorDeployment({ backend: 'opencode', configHome: '/nonexistent-config-home' }), { code: 'ENOENT' });
});

test('an unknown backend is refused rather than silently falling through', async () => {
  await assert.rejects(runCurator('{}', { backend: 'nope' }), /Unknown curator backend/);
});
