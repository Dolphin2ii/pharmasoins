import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  convertDocument, knowledgeAssetName, validateResult, prepareProfile, sandboxArgs, runHermesProcess,
  CONVERT_PROMPT_VERSION, RECORD_SUBJECT, RUNTIME_ENTRIES,
} from '../scripts/hermes-convert.mjs';
import { RECORD_PREFIX } from '../scripts/hermes-guard.mjs';
import { ingestThroughGate, HermesGateRefusal } from '../scripts/hermes-ingest.mjs';
import { collect } from '../scripts/collect.mjs';

// convertDocument refuses without bwrap, so these cases are skipped on a host that cannot sandbox.
const testCase = (name, fn) => test(name, existsSync('/usr/bin/bwrap') ? {} : { skip: 'bwrap is not installed' }, fn);

const GRAPH = 'aipharmagent';
const sha = (value) => createHash('sha256').update(value).digest('hex');
const body = 'Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance. La posologie maximale est de 4 g par jour.';
const segments = [{ pageNumber: 1, text: body }];
const mediaType = 'application/pdf';
const policy = {
  mode: 'hermes', enabled: true, profile: 'dkg-edge',
  install: '/root/agent-blackbox', sourceProfile: '/root/.hermes/profiles/dkg-edge',
  toolsets: 'file,memory', timeoutMs: 5000, totalMs: 60000,
};
const noProfile = async () => ({ ok: true });

async function temporary(t, bytes = 'staged bytes') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-convert-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'source.pdf');
  await fs.writeFile(file, bytes);
  return { dir, file, sha256: sha(bytes) };
}

// Minimal daemon stand-in that stores the quads so readback is a real HTTP round trip.
async function daemon(t) {
  const state = { creates: [], writes: [], quads: [] };
  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const payload = parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {};
    if (req.method === 'POST' && req.url === '/api/knowledge-assets') {
      state.creates.push(payload);
      state.quads = payload.quads || [];
    }
    if (req.method === 'POST' && /\/wm\/write$/.test(req.url)) {
      state.writes.push(payload);
      state.quads.push(...(payload.quads || []));
    }
    if (req.method === 'GET' && /\/wm\/quads/.test(req.url)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ quads: state.quads, count: state.quads.length }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}`, state };
}

function recordQuadsFor(sha256, passages) {
  const subject = RECORD_SUBJECT(sha256);
  const p = (name) => `${RECORD_PREFIX}${name}`;
  return [
    { subject, predicate: p('sourceSha256'), object: sha256 },
    { subject, predicate: p('mediaType'), object: mediaType },
    { subject, predicate: p('pageCount'), object: '1' },
    { subject, predicate: p('promptVersion'), object: CONVERT_PROMPT_VERSION },
    ...passages.map((passage) => ({ subject, predicate: p('excerpt'), object: `${passage.pageNumber}|${passage.quote}` })),
  ];
}

function agent({ quote, mutate, create = true, quadsFor = recordQuadsFor, timeout = false, passages: fixed } = {}) {
  const calls = [];
  const run = async (command, args, { cwd, env }) => {
    calls.push({ command, args, cwd, env });
    if (timeout) return { code: null, signal: 'SIGKILL', error: null, timedOut: true };
    const work = path.join(cwd, 'work');
    const sha256 = sha(await fs.readFile(path.join(work, 'source.pdf')));
    const passage = quote ?? segments[0].text.slice(0, 64);
    const passages = fixed ?? [{ quote: passage, pageNumber: 1 }];
    const result = { contextGraphId: GRAPH, source: { sha256, mediaType, pageCount: 1 }, passages };
    const outcome = mutate ? mutate(result) : result;
    if (outcome !== null) await fs.writeFile(path.join(work, 'result.json'), JSON.stringify(outcome));
    if (create) {
      const payload = { contextGraphId: GRAPH, name: knowledgeAssetName(sha256), quads: quadsFor(sha256, passages) };
      const response = await fetch(`${env.DKG_DAEMON_URL}/api/knowledge-assets`, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.DKG_API_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      calls.at(-1).createStatus = response.status;
    }
    return { code: 0, signal: null, error: null, timedOut: false };
  };
  return { run, calls };
}

const base = (staged, fake, worker, extra = {}) => ({
  file: staged.file, mediaType, sha256: staged.sha256, segments, policy,
  upstream: fake.url, token: 'daemon-token', run: worker.run, prepare: noProfile, ensure: async () => {},
  ...extra,
});

testCase('a document is converted, stored by the connector in aipharmagent and read back', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const worker = agent({});
  const result = await convertDocument(base(staged, fake, worker));
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.kaName, knowledgeAssetName(staged.sha256));
  assert.equal(result.passages.length, 1);
  assert.equal(fake.state.creates.length, 1);
  // The daemon receives an unsealed draft with share forced off, never a forward of the child body.
  assert.equal(fake.state.creates[0].alsoShareSwm, false);
  assert.equal(fake.state.creates[0].finalize, false);
  assert.equal(fake.state.creates[0].contextGraphId, GRAPH);
  assert.equal(worker.calls[0].createStatus, 200);
  // The child never receives the real daemon token, a host profile path or a shell toolset.
  assert.equal(worker.calls[0].env.DKG_API_TOKEN === 'daemon-token', false);
  assert.match(worker.calls[0].env.DKG_DAEMON_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(worker.calls[0].env.HOME, worker.calls[0].cwd);
  assert.equal(worker.calls[0].args.includes('file,memory'), true);
  assert.equal(worker.calls[0].args.includes('file,terminal,skills'), false);
  await assert.rejects(fs.stat(worker.calls[0].cwd));
});

testCase('a cross-graph connector write is refused by the guard and never accepted', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const worker = agent({ quadsFor: () => [{ subject: RECORD_SUBJECT(staged.sha256), predicate: `${RECORD_PREFIX}excerpt`, object: '1|x' }] });
  // Make the agent attempt a cross-graph create: the guard refuses, so nothing is stored.
  const crossRun = async (command, args, options) => {
    const response = await fetch(`${options.env.DKG_DAEMON_URL}/api/knowledge-assets`, {
      method: 'POST',
      headers: { authorization: `Bearer ${options.env.DKG_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ contextGraphId: 'agent-context', name: 'hermes-unvalidated-x', quads: [] }),
    });
    const work = path.join(options.cwd, 'work');
    const s = sha(await fs.readFile(path.join(work, 'source.pdf')));
    await fs.writeFile(path.join(work, 'result.json'), JSON.stringify({ contextGraphId: GRAPH, source: { sha256: s, mediaType, pageCount: 1 }, passages: [{ quote: segments[0].text.slice(0, 64), pageNumber: 1 }] }));
    return { code: 0, signal: null, error: null, timedOut: false, status: response.status };
  };
  const result = await convertDocument({ ...base(staged, fake, worker), run: crossRun });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'connector-record-empty');
  assert.equal(fake.state.creates.length, 0);
  assert.ok(result.refusals >= 2);
});

testCase('the stored record must match the accepted selection exactly: text, page, hash, media, version', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const passage = segments[0].text.slice(0, 64);
  const p = (name) => `${RECORD_PREFIX}${name}`;
  const subject = RECORD_SUBJECT(staged.sha256);
  // Pre-seeded records (a legacy asset can only be read, not written through the guard): the run must
  // refuse instead of overwriting or reusing them.
  const seeded = [
    [(sha256) => recordQuadsFor(sha256, [{ quote: `${passage} `, pageNumber: 1 }]), 'connector-excerpt-not-exact'],
    [(sha256) => recordQuadsFor(sha256, [{ quote: passage, pageNumber: 2 }]), 'connector-excerpt-not-exact'],
    [(sha256) => recordQuadsFor(sha256, [{ quote: passage, pageNumber: 1 }]).map((quad) => (quad.predicate.endsWith('sourceSha256') ? { ...quad, object: 'b'.repeat(64) } : quad)), 'connector-metadata-mismatch'],
    [(sha256) => recordQuadsFor(sha256, [{ quote: passage, pageNumber: 1 }]).map((quad) => (quad.predicate.endsWith('promptVersion') ? { ...quad, object: 'stale' } : quad)), 'connector-metadata-mismatch'],
    [(sha256) => recordQuadsFor(sha256, [{ quote: passage, pageNumber: 1 }]).map((quad) => (quad.predicate.endsWith('mediaType') ? { ...quad, object: 'text/html' } : quad)), 'connector-metadata-mismatch'],
    [(sha256) => recordQuadsFor(sha256, [{ quote: passage, pageNumber: 1 }]).filter((quad) => !quad.predicate.endsWith('pageCount')), 'connector-metadata-missing'],
    [(sha256) => [...recordQuadsFor(sha256, []), { subject, predicate: p('excerptPage'), object: '3' }, { subject, predicate: p('excerpt'), object: `1|${passage}` }], 'connector-predicate-mismatch'],
    [(sha256) => [{ subject: 'urn:other:subject', predicate: p('excerpt'), object: `1|${passage}` }], 'connector-subject-mismatch'],
    [(sha256) => [...recordQuadsFor(sha256, [{ quote: passage, pageNumber: 1 }]), { subject, predicate: p('excerpt'), object: `1|${passage}` }], 'connector-excerpt-duplicate'],
  ];
  for (const [quadsFor, reason] of seeded) {
    const worker = agent({ create: false });
    fake.state.quads = quadsFor(staged.sha256);
    const result = await convertDocument(base(staged, fake, worker, { policy: { ...policy, connectorRetry: false } }));
    assert.equal(result.ok, false, reason);
    assert.equal(result.reason, reason);
    assert.equal(worker.calls.length, 0, `${reason}: a foreign record must not be overwritten or re-run`);
  }
  fake.state.quads = [];
  // A fresh run whose stored record carries an extra excerpt must fail the one-to-one comparison.
  const extra = agent({ quadsFor: (sha256, passages) => [...recordQuadsFor(sha256, passages), { subject, predicate: p('excerpt'), object: `1|${body.slice(-40)}` }] });
  const mismatch = await convertDocument(base(staged, fake, extra, { policy: { ...policy, connectorRetry: false } }));
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'connector-selection-mismatch');
  assert.equal(extra.calls.length, 1);
});

testCase('a paraphrase, forbidden claim, wrong graph or stale hash never becomes accepted evidence', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const cases = [
    [{ quote: 'Le pharmacien doit toujours vérifier la dose.' }, 'result-passage-not-exact'],
    [{ mutate: (result) => ({ ...result, contextGraphId: 'agent-context' }) }, 'result-graph-mismatch'],
    [{ mutate: (result) => ({ ...result, source: { ...result.source, sha256: 'a'.repeat(64) } }) }, 'result-source-changed'],
    [{ mutate: (result) => ({ ...result, source: { ...result.source, mediaType: 'text/html' } }) }, 'result-media-type'],
    [{ mutate: (result) => ({ ...result, shared: true }) }, 'result-forbidden-claim'],
    [{ mutate: () => null }, 'result-missing'],
  ];
  for (const [options, reason] of cases) {
    const worker = agent({ ...options, create: false });
    const result = await convertDocument(base(staged, fake, worker, { policy: { ...policy, connectorRetry: false } }));
    assert.equal(result.ok, false, reason);
    assert.equal(result.reason, reason);
  }
  const repeated = [{ pageNumber: 1, text: 'Le critère s’applique ici. Le critère s’applique ici.' }];
  const duplicate = validateResult(
    JSON.stringify({ contextGraphId: GRAPH, source: { sha256: staged.sha256, mediaType }, passages: [{ quote: 'Le critère s’applique ici.', pageNumber: 1 }] }),
    { sha256: staged.sha256, mediaType, segments: repeated },
  );
  assert.equal(duplicate.reason, 'result-passage-not-exact');
});

testCase('a stored record already bound to the same source is re-validated and reused with its passages', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const worker = agent({});
  const first = await convertDocument(base(staged, fake, worker));
  assert.equal(first.ok, true, first.reason);
  const callsAfterFirst = worker.calls.length;
  const second = await convertDocument(base(staged, fake, worker));
  assert.equal(second.ok, true, second.reason);
  assert.equal(second.reused, true);
  assert.equal(second.passages.length, first.passages.length);
  assert.deepEqual(second.passages, first.passages);
  assert.equal(worker.calls.length, callsAfterFirst);
  assert.equal(fake.state.creates.length, 1);
  // A legacy record that does not match this contract is refused, never reused or overwritten.
  fake.state.quads = [{ subject: RECORD_SUBJECT(staged.sha256), predicate: `${RECORD_PREFIX}sourceSha256`, object: staged.sha256 }];
  const third = await convertDocument(base(staged, fake, worker));
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'connector-metadata-missing');
  assert.equal(fake.state.creates.length, 1);
});

testCase('timeout, containment, missing token, oversized text and changed source fail closed', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const baseArgs = base(staged, fake, agent({ timeout: true }));
  assert.equal((await convertDocument({ ...baseArgs, token: 'daemon-token' })).reason, 'hermes-timeout');
  assert.equal((await convertDocument({ ...baseArgs, token: '' })).reason, 'dkg-token-missing');
  assert.equal((await convertDocument({ ...baseArgs, token: 't', policy: { ...policy, enabled: false, mode: 'contained' } })).reason, 'conversion-contained');
  assert.equal((await convertDocument({ ...baseArgs, token: 't', policy: { ...policy, enabled: false, mode: 'legacy' } })).reason, 'conversion-disabled');
  const big = [{ pageNumber: 1, text: 'a'.repeat(300000) }];
  assert.equal((await convertDocument({ ...baseArgs, segments: big, token: 't' })).reason, 'document-too-large-for-model');
  assert.equal((await convertDocument({ ...baseArgs, sha256: sha('other bytes'), token: 't' })).reason, 'source-changed');
});

testCase('the bounded retry stores the validated selection and nothing wider', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const full = agent({});
  let calls = 0;
  const run = async (command, args, options) => {
    calls += 1;
    if (calls === 1) {
      const work = path.join(options.cwd, 'work');
      const sha256 = sha(await fs.readFile(path.join(work, 'source.pdf')));
      await fs.writeFile(path.join(work, 'result.json'), JSON.stringify({ contextGraphId: GRAPH, source: { sha256, mediaType, pageCount: 1 }, passages: [{ quote: segments[0].text.slice(0, 64), pageNumber: 1 }] }));
      return { code: 0, signal: null, error: null, timedOut: false };
    }
    return full.run(command, args, options);
  };
  const result = await convertDocument({ ...base(staged, fake, full), run });
  assert.equal(result.ok, true, result.reason);
  assert.equal(calls, 2);
  assert.equal(fake.state.creates.length, 1);
  assert.equal(fake.state.creates[0].name, knowledgeAssetName(staged.sha256));
});

testCase('the cycle deadline stops a second model pass and the connector retry', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const previous = process.env.AIPHARM_CYCLE_DEADLINE_MS;
  t.after(() => {
    if (previous === undefined) delete process.env.AIPHARM_CYCLE_DEADLINE_MS;
    else process.env.AIPHARM_CYCLE_DEADLINE_MS = previous;
  });
  let calls = 0;
  const invalid = async (command, args, { cwd }) => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const work = path.join(cwd, 'work');
    const sha256 = sha(await fs.readFile(path.join(work, 'source.pdf')));
    await fs.writeFile(path.join(work, 'result.json'), JSON.stringify({
      contextGraphId: GRAPH, source: { sha256, mediaType, pageCount: 1 },
      passages: [{ quote: 'not present in the source text at all', pageNumber: 1 }],
    }));
    return { code: 0, signal: null, error: null, timedOut: false };
  };
  // One pass fits, the correction pass and the connector retry do not: the enclosing deadline, not
  // this document's own budget, is the cause, so it is a deferred pause.
  process.env.AIPHARM_CYCLE_DEADLINE_MS = String(Date.now() + 25500);
  const result = await convertDocument({ ...base(staged, fake, agent({})), run: invalid });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'cycle-deadline');
  assert.equal(calls, 1, 'no second pass or retry may start after the cycle deadline');
  // Less than one attempt's minimum left: the model is never started at all.
  process.env.AIPHARM_CYCLE_DEADLINE_MS = String(Date.now() + 5000);
  const refused = await convertDocument({
    ...base(staged, fake, agent({})),
    run: async () => { calls += 1; throw new Error('must not run'); },
  });
  assert.equal(refused.reason, 'cycle-deadline');
  assert.equal(calls, 1);
});

testCase('the enclosing stage deadline stops the model before the parent kills the process group', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  const cycle = process.env.AIPHARM_CYCLE_DEADLINE_MS;
  const stage = process.env.AIPHARM_STAGE_DEADLINE_MS;
  t.after(() => {
    for (const [name, value] of [['AIPHARM_CYCLE_DEADLINE_MS', cycle], ['AIPHARM_STAGE_DEADLINE_MS', stage]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  let calls = 0;
  process.env.AIPHARM_CYCLE_DEADLINE_MS = String(Date.now() + 600000);
  // The stage has less than one attempt left, so the smaller bound refuses and no settlement is leaked.
  process.env.AIPHARM_STAGE_DEADLINE_MS = String(Date.now() + 5000);
  const refused = await convertDocument({ ...base(staged, fake, agent({})), run: async () => { calls += 1; throw new Error('must not run'); } });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'cycle-deadline');
  assert.equal(calls, 0, 'no model invocation starts after the stage deadline');
  // The cycle bound alone still permits one pass when the stage has room.
  process.env.AIPHARM_STAGE_DEADLINE_MS = String(Date.now() + 600000);
  const allowed = await convertDocument({ ...base(staged, fake, agent({})), run: agent({}).run });
  assert.equal(allowed.ok, true, allowed.reason);
  assert.ok(calls === 0);
});

test('a line-wrapped patient name is refused before any model call', async (t) => {
  const staged = await temporary(t, 'staged bytes');
  let calls = 0;
  for (const text of ['patient\nJean Tremblay', 'nom du patient\nDupont', 'patient\r\nDupont']) {
    const result = await convertDocument({
      ...base(staged, { url: 'http://127.0.0.1:1' }, { run: async () => { calls += 1; throw new Error('must not run'); } }),
      segments: [{ pageNumber: 1, text }],
    });
    assert.equal(result.ok, false, text);
    assert.equal(result.reason, 'privacy-blocked', text);
  }
  assert.equal(calls, 0);
});

const withDeadlines = (t, values) => {
  const saved = new Map();
  for (const [name, value] of Object.entries(values)) {
    saved.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = String(value);
  }
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
};

// A validation failure that leaves a correction pass to be attempted after a real delay.
const slowInvalid = (calls) => async (command, args, { cwd }) => {
  calls.count += 1;
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const sha256 = sha(await fs.readFile(path.join(cwd, 'work', 'source.pdf')));
  await fs.writeFile(path.join(cwd, 'work', 'result.json'), JSON.stringify({
    contextGraphId: GRAPH, source: { sha256, mediaType, pageCount: 1 },
    passages: [{ quote: 'not present in the source text at all', pageNumber: 1 }],
  }));
  return { code: 0, signal: null, error: null, timedOut: false };
};

testCase('a per-document total-budget timeout stays hermes-timeout, never a deferred cycle-deadline', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  withDeadlines(t, { AIPHARM_CYCLE_DEADLINE_MS: undefined, AIPHARM_STAGE_DEADLINE_MS: undefined });
  const calls = { count: 0 };
  // Pass 2 has less than one 240 s invocation left but still enough to start; with no enclosing
  // deadline this is an attempted failure that must back the source off, not an infinite deferral.
  const run = async (...args) => {
    if (calls.count === 0) return slowInvalid(calls)(...args);
    calls.count += 1;
    return { code: null, signal: 'SIGKILL', error: null, timedOut: true };
  };
  const result = await convertDocument({ ...base(staged, fake, { run }), policy: { ...policy, totalMs: 24000, timeoutMs: 240000 } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'hermes-timeout');
  assert.equal(calls.count, 2);
});

testCase('exhausting only the document total budget is conversion-budget-exceeded', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  withDeadlines(t, { AIPHARM_CYCLE_DEADLINE_MS: undefined, AIPHARM_STAGE_DEADLINE_MS: undefined });
  const calls = { count: 0 };
  const result = await convertDocument({ ...base(staged, fake, { run: slowInvalid(calls) }), policy: { ...policy, totalMs: 22000, timeoutMs: 240000 } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'conversion-budget-exceeded');
  assert.equal(calls.count, 1, 'no correction pass starts without enough document budget');
});

testCase('an enclosing deadline shorter than the invocation bound is a cycle-deadline pause', async (t) => {
  const staged = await temporary(t);
  const fake = await daemon(t);
  withDeadlines(t, { AIPHARM_CYCLE_DEADLINE_MS: undefined, AIPHARM_STAGE_DEADLINE_MS: Date.now() + 60000 });
  const calls = { count: 0 };
  // The deadline, not the 240 s invocation bound, forced the shorter timeout.
  const timedOut = await convertDocument({
    ...base(staged, fake, agent({})),
    policy: { ...policy, totalMs: 900000, timeoutMs: 240000 },
    run: async () => { calls.count += 1; return { code: null, signal: 'SIGKILL', error: null, timedOut: true }; },
  });
  assert.equal(timedOut.reason, 'cycle-deadline');
  assert.equal(calls.count, 1);

  // Room for pass 1 but not pass 2: the pre-pass refusal is the same deferred pause.
  process.env.AIPHARM_STAGE_DEADLINE_MS = String(Date.now() + 26000);
  const second = { count: 0 };
  const refused = await convertDocument({
    ...base(staged, fake, agent({})),
    policy: { ...policy, totalMs: 900000, timeoutMs: 240000 },
    run: slowInvalid(second),
  });
  assert.equal(refused.reason, 'cycle-deadline');
  assert.equal(second.count, 1);
});

testCase('a per-run, sanitised profile is built instead of using the host profile', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-profile-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source');
  await fs.mkdir(path.join(source, 'plugins', 'dkg'), { recursive: true });
  await fs.writeFile(path.join(source, 'config.yaml'), [
    'model:',
    '  provider: custom',
    '  default: build',
    '  base_url: http://127.0.0.1:20128/v1',
    '  api_key: host-secret-model-key',
    'memory:',
    '  provider: dkg',
    'mcp_servers:',
    '  other:',
    '    enabled: true',
    '',
  ].join('\n'));
  await fs.writeFile(path.join(source, '.env'), 'API_SERVER_KEY=host-secret\n');
  const anchor = '        effective_session_id = _scoped_session_id(session_id or self._session_id, self._config)';
  await fs.writeFile(path.join(source, 'plugins', 'dkg', '__init__.py'), `def sync_turn(self, a, b):\n${anchor}\n    pass\n`);
  const jobDir = path.join(dir, 'job');
  await fs.mkdir(jobDir, { mode: 0o700 });
  const jobDir2 = path.join(dir, 'job2');
  await fs.mkdir(jobDir2, { mode: 0o700 });
  const jobDir3 = path.join(dir, 'job3');
  await fs.mkdir(jobDir3, { mode: 0o700 });
  const prepared = await prepareProfile({ jobDir, policy: { ...policy, sourceProfile: source }, guardUrl: 'http://127.0.0.1:9' });
  assert.equal(prepared.ok, true, prepared.reason);
  const config = await fs.readFile(path.join(prepared.profile, 'config.yaml'), 'utf8');
  assert.match(config, /provider: custom/);
  assert.match(config, /base_url: http:\/\/127\.0\.0\.1:20128\/v1/);
  assert.match(config, /api_key: local-router/);
  assert.match(config, /provider: dkg/);
  assert.equal(config.includes('host-secret-model-key'), false);
  assert.equal(config.includes('mcp_servers'), false);
  const dkg = JSON.parse(await fs.readFile(path.join(prepared.profile, 'dkg.json'), 'utf8'));
  assert.equal(dkg.context_graph, GRAPH);
  assert.equal(dkg.allow_direct_publish, false);
  assert.equal(dkg.publish_tool, 'disabled');
  assert.equal(dkg.allow_context_graph_admin_tools, false);
  assert.equal(dkg.sync_turns, false);
  assert.equal(dkg.daemon_url, 'http://127.0.0.1:9');
  const plugin = await fs.readFile(path.join(prepared.profile, 'plugins', 'dkg', '__init__.py'), 'utf8');
  assert.ok(plugin.includes('if self._config.get("sync_turns", True) is False:'));
  const entries = await fs.readdir(prepared.profile);
  assert.deepEqual(entries.sort(), ['cache', 'config.yaml', 'dkg.json', 'logs', 'plugins']);
  // A remote model endpoint is refused: no host credential and no document text leaves the host.
  const remote = path.join(dir, 'remote');
  await fs.mkdir(path.join(remote, 'plugins', 'dkg'), { recursive: true });
  await fs.writeFile(path.join(remote, 'config.yaml'), 'model:\n  provider: openai\n  default: gpt\n  base_url: https://api.example.com/v1\n');
  await fs.writeFile(path.join(remote, 'plugins', 'dkg', '__init__.py'), 'x = 1\n');
  const refused = await prepareProfile({ jobDir: jobDir2, policy: { ...policy, sourceProfile: remote }, guardUrl: 'http://127.0.0.1:9' });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'model-endpoint-not-loopback');
  // An adapter upgrade that moves the sync_turn anchor fails closed instead of running unprotected.
  const drifted = path.join(dir, 'drifted');
  await fs.mkdir(path.join(drifted, 'plugins', 'dkg'), { recursive: true });
  await fs.writeFile(path.join(drifted, 'config.yaml'), 'model:\n  provider: custom\n  default: build\n  base_url: http://127.0.0.1:1/v1\n');
  await fs.writeFile(path.join(drifted, 'plugins', 'dkg', '__init__.py'), 'def sync_turn(self): return None\n');
  assert.equal((await prepareProfile({ jobDir: jobDir3, policy: { ...policy, sourceProfile: drifted }, guardUrl: 'http://127.0.0.1:9' })).reason, 'profile-plugin-contract-mismatch');
});

testCase('the sandbox presents only the allowlisted runtime; install-tree secrets do not exist', (t) => {
  if (!spawnSync('/usr/bin/bwrap', ['--version']).stdout) return t.skip('bwrap is not installed');
  const jobDir = path.join(os.tmpdir(), `hermes-sandbox-${process.pid}`);
  spawnSync('/bin/mkdir', ['-p', path.join(jobDir, 'work')]);
  t.after(() => spawnSync('/bin/rm', ['-rf', jobDir]));
  spawnSync('/bin/sh', ['-c', `printf ok > ${path.join(jobDir, 'work', 'segments.json')}`]);
  // Existence checks only: nothing is opened, copied or printed.
  const forbidden = [
    '/root/agent-blackbox/.dkg',
    '/root/agent-blackbox/.dkg/auth.token',
    '/root/agent-blackbox/.dkg/wallets.key',
    '/root/agent-blackbox/.dkg/agent-key.bin',
    '/root/agent-blackbox/.git',
    '/root/agent-blackbox/.env.example',
    '/root/agent-blackbox/tests',
    '/root/agent-blackbox/node_modules',
    '/root/.dkg',
    '/root/.dkg/auth.token',
    '/root/.hermes',
    '/root/aipharmagent-cg',
    '/root/aipharmagent-cg/.env',
    '/etc/shadow',
    '/etc/ssh',
    '/etc/ssl/private',
  ];
  const allowed = [
    '/root/agent-blackbox/venv/bin/python',
    '/root/agent-blackbox/hermes_cli/main.py',
    '/root/agent-blackbox/agent',
    '/root/agent-blackbox/plugins',
  ];
  const probe = [
    ...forbidden.map((target) => `[ -e ${target} ] && echo "LEAK ${target}"`),
    ...allowed.map((target) => `[ -e ${target} ] && echo "RUNTIME ${target}"`),
    '[ -r "$JOB/work/segments.json" ] && echo VISIBLE-JOB',
    '[ -x /usr/bin/env ] && echo VISIBLE-RUNTIME',
    // Effective mounts (plain grep; awk is unavailable because its /etc/alternatives symlink is not bound).
    'grep " /root/agent-blackbox" /proc/self/mountinfo | while read -r line; do echo "MOUNT $line"; done',
  ].join('\n');
  const result = spawnSync('/usr/bin/bwrap', [
    ...sandboxArgs({ jobDir }),
    '--chdir', jobDir, '--', '/bin/sh', '-c', probe,
  ], { env: { JOB: jobDir }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(/LEAK/.test(result.stdout), false, result.stdout);
  for (const runtime of ['venv/bin/python', 'hermes_cli/main.py', '/agent', '/plugins']) assert.match(result.stdout, new RegExp(`RUNTIME .*${runtime}`), result.stdout);
  assert.match(result.stdout, /VISIBLE-JOB/);
  assert.match(result.stdout, /VISIBLE-RUNTIME/);
  // The mount table: a tmpfs at the install root plus one bind per allowlisted entry, nothing else.
  const mounts = result.stdout.split('\n').filter((line) => line.startsWith('MOUNT ')).map((line) => line.slice(6));
  assert.equal(mounts.length, 1 + RUNTIME_ENTRIES.length, mounts.join('\n'));
  assert.equal(mounts.filter((line) => / \/root\/agent-blackbox rw[^ ]* .*- tmpfs tmpfs/.test(line)).length, 1, mounts.join('\n'));
  for (const entry of ['venv', 'hermes_cli', 'plugins', 'agent', 'tools']) {
    assert.equal(mounts.filter((line) => new RegExp(` /root/agent-blackbox/${entry} ro[^ ]* .*- ext4 `).test(line)).length, 1, `${entry}: ${mounts.join(' | ')}`);
  }
});

testCase('a timed-out child is killed with its process group and leaves no orphan', async () => {
  const marker = path.join(os.tmpdir(), `hermes-orphan-${process.pid}`);
  const started = await runHermesProcess('/bin/sh', ['-c', `sleep 30 & echo $$ > ${marker}; sleep 30`], {
    cwd: os.tmpdir(), env: {}, timeoutMs: 400,
  });
  assert.equal(started.timedOut, true);
  // The group must be gone; the pid recorded before the kill must no longer exist.
  await new Promise((resolve) => setTimeout(resolve, 200));
  const pid = Number((await fs.readFile(marker, 'utf8')).trim());
  assert.throws(() => process.kill(-pid, 0), /ESRCH/);
  await fs.rm(marker, { force: true });
});

testCase('the shared boundary defers when the gate is off, converts when it is on, and caps model work', async (t) => {
  const calls = [];
  const ingestImpl = async (input, options) => { calls.push(options); return { slug: 'x', shared: false, layer: 'working-memory' }; };
  const noBudget = async () => ({});
  await assert.rejects(
    ingestThroughGate({ text: body }, { dryRun: false }, { policy: { ...policy, enabled: false, mode: 'contained' }, ingestImpl, reserve: noBudget }),
    (error) => error instanceof HermesGateRefusal && error.category === 'hermes-containment-deferred',
  );
  assert.equal(calls.length, 0);
  const convert = async () => ({ ok: false, reason: 'hermes-timeout' });
  await assert.rejects(
    ingestThroughGate({ text: body }, { dryRun: false }, { policy, convert, ingestImpl, reserve: noBudget }),
    (error) => error instanceof HermesGateRefusal && error.category === 'hermes-convert-failed',
  );
  assert.equal(calls.length, 0);
  const receipt = await ingestThroughGate({ text: body }, { dryRun: false }, { policy, convert: async () => ({ ok: true, reused: false }), ingestImpl, reserve: noBudget });
  assert.equal(receipt.hermes.converted, true);
  assert.equal(calls.length, 1);
  // A refused spend defers before the conversion, with the typed budget category.
  await assert.rejects(
    ingestThroughGate({ text: body }, { dryRun: false }, { policy, convert: async () => { throw new Error('must not convert'); }, ingestImpl, reserve: async () => { throw Object.assign(new Error('budget-exhausted'), { reason: 'budget-exhausted' }); } }),
    (error) => error instanceof HermesGateRefusal && error.category === 'hermes-conversion-budget',
  );
  // A dry run stages nothing and never asks for a conversion.
  await ingestThroughGate({ text: body }, { dryRun: true }, { policy: { ...policy, enabled: false, mode: 'contained' }, convert: async () => { throw new Error('must not convert'); }, ingestImpl, reserve: noBudget });
  assert.equal(calls.at(-1).dryRun, true);
});

testCase('collect defers new ingestion when the gate is off instead of staging it silently', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-contain-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const url = 'https://www.inesss.qc.ca/guides/first.html';
  const page = '<html><body><p>Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance. La posologie maximale est de 4 g par jour.</p></body></html>';
  const report = await collect({
    config: { version: 1, sources: [{ id: 'direct', seed: url, mode: 'direct' }] },
    stateFile: path.join(dir, 'state.json'),
    inbox: path.join(dir, 'inbox'),
    fetcher: async () => new Response(page, { headers: { 'content-type': 'text/html' } }),
    conversion: { ...policy, enabled: false, mode: 'contained' },
  });
  assert.equal(report.ingested.length, 0);
  assert.equal(report.hermes.deferred, 1);
  assert.equal(report.status, 'degraded');
  assert.ok(report.errors.some((entry) => entry.category === 'hermes-containment-deferred'));
  const state = await fs.readFile(path.join(dir, 'state.json'), 'utf8').then(JSON.parse).catch((error) => {
    if (error.code === 'ENOENT') return { documents: {}, failures: {} };
    throw error;
  });
  assert.equal(Object.keys(state.documents || {}).length, 0);
  assert.equal(Object.keys(state.failures || {}).length, 0);
});

testCase('a symlinked plugin tree is refused, never followed or copied', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-plugin-link-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source');
  await fs.mkdir(path.join(source, 'plugins', 'dkg'), { recursive: true });
  await fs.writeFile(path.join(source, 'config.yaml'), 'model:\n  provider: custom\n  default: build\n  base_url: http://127.0.0.1:1/v1\n');
  const anchor = '        effective_session_id = _scoped_session_id(session_id or self._session_id, self._config)';
  await fs.writeFile(path.join(source, 'plugins', 'dkg', '__init__.py'), `def sync_turn(self, a, b):\n${anchor}\n    pass\n`);
  // A secret-bearing target outside the plugin tree, reachable only if a symlink were followed.
  await fs.writeFile(path.join(dir, 'outside-secret'), 'sentinel-outside-secret\n');
  await fs.mkdir(path.join(dir, 'outside-dir'), { recursive: true });
  await fs.writeFile(path.join(dir, 'outside-dir', 'file.py'), 'sentinel\n');

  const cases = [
    ['file', path.join(source, 'plugins', 'dkg', 'linked.py'), path.join(dir, 'outside-secret')],
    ['dir', path.join(source, 'plugins', 'dkg', 'nested'), path.join(dir, 'outside-dir')],
  ];
  for (const [label, linkPath, target] of cases) {
    await fs.symlink(target, linkPath);
    const jobDir = path.join(dir, `job-${label}`);
    await fs.mkdir(jobDir, { mode: 0o700 });
    const prepared = await prepareProfile({ jobDir, policy: { ...policy, sourceProfile: source }, guardUrl: 'http://127.0.0.1:9' });
    assert.equal(prepared.ok, false, label);
    assert.equal(prepared.reason, 'profile-plugin-symlink');
    await assert.rejects(fs.stat(path.join(jobDir, '.hermes', 'profiles', 'dkg-edge', 'plugins', 'dkg')), /ENOENT/);
    await fs.rm(linkPath, { force: true });
  }
  // The plugin directory itself being a symlink is refused before any traversal.
  const dkgReal = path.join(source, 'plugins', 'dkg');
  await fs.rename(dkgReal, path.join(source, 'plugins', 'dkg-real'));
  await fs.symlink(path.join(dir, 'outside-dir'), dkgReal);
  const rootJob = path.join(dir, 'job-root');
  await fs.mkdir(rootJob, { mode: 0o700 });
  const rootPrepared = await prepareProfile({ jobDir: rootJob, policy: { ...policy, sourceProfile: source }, guardUrl: 'http://127.0.0.1:9' });
  assert.equal(rootPrepared.reason, 'profile-plugin-symlink');
  await fs.rm(dkgReal, { force: true });
  await fs.rename(path.join(source, 'plugins', 'dkg-real'), dkgReal);
  // A clean source tree still copies and contains no symlink afterwards.
  const jobDir = path.join(dir, 'job-clean');
  await fs.mkdir(jobDir, { mode: 0o700 });
  const prepared = await prepareProfile({ jobDir, policy: { ...policy, sourceProfile: source }, guardUrl: 'http://127.0.0.1:9' });
  assert.equal(prepared.ok, true, prepared.reason);
  const walk = async (current) => {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      const stat = await fs.lstat(target);
      assert.equal(stat.isSymbolicLink(), false, target);
      if (stat.isDirectory()) await walk(target);
    }
  };
  await walk(path.join(prepared.profile, 'plugins'));
  const copied = await fs.readFile(path.join(prepared.profile, 'plugins', 'dkg', '__init__.py'), 'utf8');
  assert.equal(copied.includes('sentinel'), false);
});
