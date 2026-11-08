import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { foundationLoop, stageTimeoutMs } from '../scripts/foundation-loop.mjs';
import { acquireLoopLock, releaseLoopLock } from '../scripts/loop-lock.mjs';
test('foundation loop feeds validated discovery into scraping and checks automated eligibility separately from human promotion', async t => {
  const root = await fs.mkdtemp('/tmp/opencode/foundation-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [];
  const report = await foundationLoop({ root, run: async (script, args) => {
    calls.push({ script, args });
    if (script === 'collect.mjs') return { ok: false, data: { errors: ['403'] } };
    if (script === 'review-queue.mjs') return { ok: false, data: [{ status: 'review-needed', slug: 'official-test' }, { status: 'review-needed', slug: '../private' }, { status: 'error', slug: 'failed' }, { status: 'review-needed', slug: 'empty-source', candidates: 0 }] };
    return { ok: true, data: {} };
  } });
  assert.deepEqual(calls.map(c => c.script), ['discovery-feedback.mjs', 'collect.mjs', 'review-queue.mjs', 'prepare-review.mjs', 'resolve-source-reuse.mjs', 'publish-eligible.mjs', 'promote-approved.mjs', 'discovery-feedback.mjs']);
  assert.equal(calls[1].args[0], '--config');
  assert.deepEqual(calls[3].args, ['--slug', 'official-test']);
  assert.equal(report.automaticApproval, false);
  assert.ok(await fs.stat(`${root}/data/discovery/last-loop.json`));
  assert.equal((await fs.stat(`${root}/data/discovery/loop.lock`)).isFile(), true);
});
test('failed discovery skips scraping but does not block previously approved promotion', async t => {
  const root = await fs.mkdtemp('/tmp/opencode/foundation-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [];
  const result = await foundationLoop({ root, run: async script => { calls.push(script); return { ok: script !== 'discovery-feedback.mjs' }; } });
  assert.ok(!calls.includes('collect.mjs'));
  assert.ok(calls.includes('promote-approved.mjs'));
  assert.ok(result.stages.find(s => s.name === 'collect').skipped);
});
test('dry-run is side-effect free and overlapping loops are rejected', async t => {
  const root = await fs.mkdtemp('/tmp/opencode/foundation-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await foundationLoop({ root, dryRun: true, run: () => assert.fail('no subprocess') });
  await assert.rejects(fs.stat(`${root}/data`), { code: 'ENOENT' });
  await fs.mkdir(`${root}/data/discovery`, { recursive: true });
  const lock = `${root}/data/discovery/loop.lock`;
  const token = await acquireLoopLock(lock);
  await assert.rejects(foundationLoop({ root }), /Another bounded loop/);
  await releaseLoopLock(lock, token);
  assert.equal((await fs.stat(lock)).isFile(), true);
});

test('stage timeout allows both documents their bounded curator correction attempts', () => {
  assert.ok(stageTimeoutMs('review-queue.mjs') > 2 * 2 * 120000);
  assert.equal(stageTimeoutMs('collect.mjs'), 900000);
  assert.equal(stageTimeoutMs('discovery-feedback.mjs'), 360000);
});
