import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCycle, lastJsonBlock, EXIT, runCommand, collectorCommandFor } from '../scripts/hermes-run.mjs';
import { acquireOwnerLock, releaseOwnerLock } from '../scripts/owner-lock.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shim = path.join(root, 'deploy', 'hermes', 'aipharmagent_cycle.sh');
const tmp = async (t, name) => {
  const dir = await fs.mkdtemp(`/tmp/opencode/hermes-run-${name}-`);
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};
const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

test('an empty run is zero-new, not a failure, and never invents counts', async (t) => {
  const state = await tmp(t, 'empty');
  const { summary } = await runCycle({ env: { AIPHARM_HERMES_STATE: state } });
  assert.equal(summary.outcome, 'zero-new');
  assert.equal(summary.exitCode, 0);
  assert.deepEqual(summary.counts, { discovered: null, staged: null, shared: null, skipped: null, excluded: null, failed: null });
  assert.equal(summary.stages[0].status, 'skipped');
  const stored = await read(path.join(state, 'last-run.json'));
  assert.equal(stored.runId, summary.runId);
  assert.match(stored.startedAt, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.ok(Number.isInteger(stored.durationMs) && stored.durationMs >= 0);
  const status = await read(path.join(state, 'status.json'));
  assert.equal(status.lastSuccess.outcome, 'zero-new');
  assert.equal(status.lastFailure, null);
  assert.equal((await fs.readdir(state)).filter((name) => name.endsWith('.tmp')).length, 0);
});

test('collector failure is a hard failure with durable, scrubbed local evidence', async (t) => {
  const state = await tmp(t, 'collector-failure');
  const { summary } = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    collector: async () => ({
      status: 'failed',
      detail: 'collector exited 1',
      exitCode: 1,
      output: 'export DKG_API_TOKEN=sk-should-not-persist\nAuthorization: Bearer abc.def.ghi\nno-summary\n',
    }),
  });
  assert.equal(summary.outcome, 'failed');
  assert.equal(summary.exitCode, EXIT.failed);
  assert.equal(summary.counts.discovered, null);
  const failure = await read(path.join(state, 'last-failure.json'));
  assert.equal(failure.outcome, 'failed');
  const log = await fs.readFile(path.join(state, 'last-error.log'), 'utf8');
  assert.ok(log.length <= 4096);
  assert.equal(/abc\.def\.ghi|sk-should-not-persist/.test(log), false);
  assert.ok(log.includes('collector exited 1'));
  const summaryText = await fs.readFile(path.join(state, 'last-run.json'), 'utf8');
  assert.equal(summaryText.includes('abc.def.ghi'), false);
  assert.equal(summaryText.includes('sk-should-not-persist'), false);
});

test('a later success cannot erase the previous failure record', async (t) => {
  const state = await tmp(t, 'independent-records');
  const failing = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    collector: async () => ({ status: 'failed', detail: 'collector exited 1', exitCode: 1, output: '' }),
  });
  assert.equal(failing.summary.outcome, 'failed');
  const firstFailure = await read(path.join(state, 'status.json'));
  assert.equal(firstFailure.lastSuccess, null);
  const success = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    collector: async () => ({ status: 'ok', detail: 'collector completed', exitCode: 0, output: '{"catalogue":{"new":2}}\n' }),
    publication: async () => ({ status: 'ok', counts: { staged: 1, shared: 1, skipped: 0, excluded: 0, failed: 0 } }),
  });
  assert.equal(success.summary.outcome, 'success');
  assert.equal(success.summary.counts.discovered, 2);
  const status = await read(path.join(state, 'status.json'));
  assert.equal(status.lastSuccess.runId, success.summary.runId);
  assert.equal(status.lastFailure.runId, failing.summary.runId);
  assert.equal((await read(path.join(state, 'last-failure.json'))).runId, failing.summary.runId);
});

test('an unparseable collector summary is unavailable, not zero and not success', async (t) => {
  const state = await tmp(t, 'no-summary');
  const { summary } = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    collector: async () => ({ status: 'ok', detail: 'collector completed', exitCode: 0, output: 'no-summary\n{"catalogue":' }),
  });
  assert.equal(summary.counts.discovered, null);
  assert.equal(summary.outcome, 'zero-new');
  assert.equal(lastJsonBlock('no-summary'), null);
  assert.deepEqual(lastJsonBlock('{"ingest":{"ingested":0}}\nnoise\n{"catalogue":{"new":3}}\n'), { catalogue: { new: 3 } });
});

test('overlap is busy: exit 3, no collector run and no state rewrite', async (t) => {
  const state = await tmp(t, 'overlap');
  await fs.mkdir(state, { recursive: true, mode: 0o700 });
  const lock = await acquireOwnerLock(path.join(state, 'run.lock'), { busyError: 'Another bounded loop is running' });
  t.after(() => releaseOwnerLock(path.join(state, 'run.lock'), lock));
  let called = false;
  const { summary } = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    collector: async () => { called = true; return { status: 'ok', detail: 'collector completed', exitCode: 0, output: '' }; },
  });
  assert.equal(called, false);
  assert.equal(summary.outcome, 'overlap');
  assert.equal(summary.exitCode, EXIT.overlap);
  assert.equal(summary.stages[0].status, 'busy');
  await assert.rejects(fs.readFile(path.join(state, 'status.json'), 'utf8'), (error) => error.code === 'ENOENT');
});

test('publication progress with a failed bundle is degraded, never a clean success', async (t) => {
  const state = await tmp(t, 'degraded');
  const degraded = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    publication: async () => ({ status: 'ok', counts: { staged: 1, shared: 1, skipped: 0, excluded: 0, failed: 1 } }),
  });
  assert.equal(degraded.summary.outcome, 'degraded');
  assert.equal(degraded.summary.exitCode, EXIT.degraded);
  assert.equal(degraded.summary.counts.shared, 1);
  assert.equal((await read(path.join(state, 'status.json'))).lastFailure.outcome, 'degraded');
});

test('a thrown publication stage is a hard failure with a bounded detail', async (t) => {
  const state = await tmp(t, 'publication-throws');
  const { summary } = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    publication: async () => { throw new Error(`adapter exploded ${'x'.repeat(500)}`); },
  });
  assert.equal(summary.outcome, 'failed');
  assert.equal(summary.exitCode, EXIT.failed);
  assert.ok(summary.stages.at(-1).detail.length <= 201);
  assert.equal(summary.counts.shared, null);
});

test('an interrupted atomic write is ignored and a corrupt status file is not overwritten', async (t) => {
  const state = await tmp(t, 'atomic');
  const { summary } = await runCycle({ env: { AIPHARM_HERMES_STATE: state } });
  await fs.writeFile(path.join(state, '.last-run.json.interrupted.tmp'), '{"outcome":');
  const again = await runCycle({ env: { AIPHARM_HERMES_STATE: state } });
  assert.equal(again.summary.outcome, 'zero-new');
  assert.ok((await read(path.join(state, 'last-run.json'))).runId);
  assert.notEqual((await read(path.join(state, 'last-run.json'))).runId, summary.runId);

  await fs.writeFile(path.join(state, 'status.json'), '{not json');
  const broken = await runCycle({ env: { AIPHARM_HERMES_STATE: state } });
  assert.equal(broken.summary.outcome, 'failed');
  assert.equal(await fs.readFile(path.join(state, 'status.json'), 'utf8'), '{not json');
});

test('a degraded collector report is degraded even when the collector process exits 0', async (t) => {
  const state = await tmp(t, 'collector-degraded');
  const { summary } = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    collector: async () => ({
      status: 'ok',
      detail: 'collector completed',
      exitCode: 0,
      output: JSON.stringify({ status: 'degraded', discovered: 1, bundles: 0, unchanged: 0, excluded: 2, failed: 1, blocked: 0, deferred: 0, errors: [] }),
    }),
    publication: async () => ({ status: 'ok', counts: { staged: 0, shared: 0, skipped: 0, excluded: 1, failed: 0 } }),
  });
  // Exit code 0 from the collector alone used to look like a clean, empty run.
  assert.equal(summary.outcome, 'degraded');
  assert.equal(summary.exitCode, EXIT.degraded);
  assert.equal(summary.counts.discovered, 1);
  assert.equal(summary.counts.excluded, 3, 'collector and adapter exclusions are both reported');
  assert.equal(summary.counts.failed, 1);
  assert.equal((await read(path.join(state, 'status.json'))).lastFailure.outcome, 'degraded');

  const failed = await runCycle({
    env: { AIPHARM_HERMES_STATE: state },
    collector: async () => ({ status: 'ok', detail: 'collector completed', exitCode: 0, output: JSON.stringify({ status: 'failed', discovered: 0 }) }),
  });
  assert.equal(failed.summary.outcome, 'failed');
  assert.equal(failed.summary.exitCode, EXIT.failed);
});

test('the profile wrapper resolves the versioned entrypoint in a clean environment', async (t) => {
  const repo = await tmp(t, 'shim');
  await fs.mkdir(path.join(repo, 'scripts'), { recursive: true });
  await fs.writeFile(path.join(repo, 'scripts', 'foundation-cycle.mjs'), 'process.stdout.write(`entrypoint ${process.argv.slice(2).join(",")}\\n`);\n');
  const run = spawnSync('/bin/bash', [shim, '--flag'], {
    env: { PATH: '/usr/bin:/bin', HOME: '/tmp/opencode', AIPHARM_REPO: repo },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'entrypoint --flag');
  const missing = spawnSync('/bin/bash', [shim], { env: { PATH: '/usr/bin:/bin', HOME: '/tmp/opencode', AIPHARM_REPO: path.join(repo, 'absent') }, encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /entrypoint missing/);
});

test('the cycle collects with the versioned collector and refuses the retired scraper', () => {
  assert.equal(collectorCommandFor({}), 'node scripts/hermes-collect.mjs');
  assert.equal(collectorCommandFor({ AIPHARM_HERMES_COLLECTOR: 'off' }), null);
  assert.throws(() => collectorCommandFor({ AIPHARM_HERMES_COLLECTOR: 'python3 pipeline/cycle.py' }), /Retired collector refused/);
  assert.throws(() => collectorCommandFor({ AIPHARM_HERMES_COLLECTOR: 'python3 pipeline/burst_ingest.py' }), /Retired collector refused/);
});

test('collector commands are bounded: non-zero exit and timeout are failures', async () => {
  const failed = await runCommand('exit 7', 5000);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.exitCode, 7);
  const timedOut = await runCommand('sleep 5', 50);
  assert.equal(timedOut.status, 'failed');
  assert.match(timedOut.detail, /timed out/);
});

test('a broken adapter is a startup failure with its own durable evidence', async (t) => {
  const repo = await tmp(t, 'startup');
  const state = await tmp(t, 'startup-state');
  const scripts = path.join(repo, 'scripts');
  await fs.mkdir(scripts, { recursive: true });
  for (const name of ['hermes-run.mjs', 'loop-lock.mjs', 'owner-lock.mjs']) {
    await fs.copyFile(path.join(root, 'scripts', name), path.join(scripts, name));
  }
  await fs.writeFile(path.join(scripts, 'hermes-bundles.mjs'), 'export const runBundles = ;\n');
  const run = spawnSync(process.execPath, [path.join(scripts, 'hermes-run.mjs')], {
    env: { PATH: '/usr/bin:/bin', HOME: '/tmp/opencode', AIPHARM_HERMES_STATE: state },
    encoding: 'utf8',
  });
  assert.equal(run.status, EXIT.failed, run.stderr);
  const failure = await read(path.join(state, 'last-failure.json'));
  assert.equal(failure.outcome, 'failed');
  assert.equal(failure.stages[0].name, 'startup');
  assert.ok((await fs.readFile(path.join(state, 'last-error.log'), 'utf8')).length <= 4097);
});

test('the real entrypoint resolves the adapter and reports an empty bundle directory truthfully', async (t) => {
  const state = await tmp(t, 'cli-state');
  const bundles = await tmp(t, 'cli-bundles');
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'hermes-run.mjs')], {
    env: {
      PATH: '/usr/bin:/bin', HOME: '/tmp/opencode', AIPHARM_HERMES_COLLECTOR: 'off',
      AIPHARM_HERMES_STATE: state, AIPHARM_HERMES_BUNDLES: bundles, AIPHARM_INBOX: path.join(state, 'inbox'),
    },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const summary = await read(path.join(state, 'last-run.json'));
  assert.equal(summary.outcome, 'zero-new');
  assert.deepEqual(summary.counts, { discovered: null, staged: 0, shared: 0, skipped: 0, excluded: 0, failed: 0 });
  assert.ok(summary.stages.some((stage) => stage.name === 'publication' && stage.status === 'ok'));
});
