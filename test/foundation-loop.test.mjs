import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { foundationLoop, foundationExitFailure, stageDeadline, stageTimeoutMs } from '../scripts/foundation-loop.mjs';
import { acquireLoopLock, releaseLoopLock } from '../scripts/loop-lock.mjs';
import { publicStatus } from '../status.mjs';
import path from 'node:path';
test('foundation loop feeds validated discovery into scraping and checks automated eligibility separately from human promotion', async t => {
  const root = await fs.mkdtemp('/tmp/opencode/foundation-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [];
  const report = await foundationLoop({ root, run: async (script, args) => {
    calls.push({ script, args });
    if (script === 'collect.mjs') return { ok: false, data: { errors: ['403'] } };
    if (script === 'review-queue.mjs') return { ok: false, data: [{ status: 'review-needed', slug: 'official-test' }, { status: 'review-needed', slug: '../private' }, { status: 'error', slug: 'failed' }, { status: 'review-needed', slug: 'empty-source', candidates: 0 }, { status: 'review-needed', slug: 'unchanged-source', candidates: 2, idempotent: true }] };
    return { ok: true, data: {} };
  } });
  assert.deepEqual(calls.map(c => c.script), ['discovery-feedback.mjs', 'collect.mjs', 'review-queue.mjs', 'prepare-review.mjs', 'resolve-source-reuse.mjs', 'publish-eligible.mjs', 'promote-approved.mjs', 'discovery-feedback.mjs']);
  assert.equal(calls[1].args[0], '--config');
  assert.deepEqual(calls[3].args, ['--slug', 'official-test']);
  // An unchanged proposal is never re-prepared or re-published on every cycle.
  assert.equal(calls.some(c => c.args?.[1] === 'unchanged-source'), false);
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

test('expected source refusals degrade stages without turning them into pipeline failures', async t => {
  const root = await fs.mkdtemp('/tmp/opencode/foundation-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const report = await foundationLoop({ root, run: async (script, args) => {
    if (script === 'collect.mjs') return { ok: true, data: { status: 'degraded', errors: [{ category: 'source-http-403' }] } };
    if (script === 'review-queue.mjs') return { ok: true, data: [{ status: 'review-needed', slug: 'synthetic', candidates: 1 }] };
    if (script === 'prepare-review.mjs') return { ok: true, data: {} };
    if (script === 'resolve-source-reuse.mjs') return { ok: false, data: { status: 'failed', category: 'source-changed' } };
    if (script === 'publish-eligible.mjs') return { ok: false, data: { status: 'failed', category: 'publication-accounting-missing' } };
    if (script === 'promote-approved.mjs') return { ok: false };
    return { ok: true, data: {} };
  } });
  const collect = report.stages.find(stage => stage.name === 'collect');
  assert.equal(collect.degraded, true);
  const reuse = report.stages.find(stage => stage.name === 'resolve-source-reuse');
  assert.equal(reuse.ok, false); assert.equal(reuse.degraded, true);
  const publish = report.stages.find(stage => stage.name === 'publish-eligible');
  assert.equal(publish.ok, false); assert.equal(publish.degraded, undefined, 'publication integrity gaps remain critical, not degraded');
  assert.equal(foundationExitFailure(report), true, 'unclassified prepare failure remains a hard stage failure');
});

test('the foundation processes every curated item and its large report stays readable by public status', async t => {
  const root = await fs.mkdtemp('/tmp/opencode/foundation-large-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const items = Array.from({ length: 1001 }, (_, index) => ({ status: 'review-needed', slug: `synthetic-${index}`, candidates: 1 }));
  const report = await foundationLoop({ root, run: async (script) => {
    if (script === 'review-queue.mjs') return { ok: true, data: items };
    if (script === 'collect.mjs') return { ok: true, data: { status: 'completed' } };
    return { ok: true, data: {} };
  } });
  assert.equal(report.stages.length, 5 + 3 * items.length, 'no curated item is dropped');
  assert.equal(Object.hasOwn(report, 'truncated'), false);
  await fs.writeFile(path.join(root, 'coverage.json'), JSON.stringify({ topics: [] }));
  await fs.writeFile(path.join(root, 'official-sources.json'), JSON.stringify({ sources: [] }));
  assert.deepEqual((await publicStatus({ root })).pipeline, { status: 'completed', lastCompletedAt: report.finishedAt, criticalStages: 0, degradedStages: 0, totalStages: report.stages.length });
});

test('a known legacy publication attention block does not fail the loop', async t => {
  const root = await fs.mkdtemp('/tmp/opencode/foundation-');
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const report = await foundationLoop({ root, run: async (script) => {
    if (script === 'collect.mjs') return { ok: true, data: { status: 'completed' } };
    if (script === 'review-queue.mjs') return { ok: true, data: [{ status: 'review-needed', slug: 'synthetic', candidates: 1 }] };
    if (script === 'publish-eligible.mjs') return { ok: true, data: { status: 'blocked', integrity: true, category: 'publication-accounting-missing' } };
    return { ok: true, data: {} };
  } });
  const publish = report.stages.find(stage => stage.name === 'publish-eligible');
  assert.equal(publish.ok, true);
  assert.equal(publish.data.status, 'blocked');
  assert.equal(publish.data.integrity, true);
  assert.equal(foundationExitFailure(report), false, 'known legacy attention is not an operational failure');
});

test('integrity and unknown resolver failures stay critical; acquisition refusals degrade', async t => {
  const cases = [
    ['receipt-integrity', undefined], ['state-unsafe', undefined], ['original-verification-failed', undefined], ['original-inspection-failed', undefined],
    ['publication-accounting-mismatch', undefined], ['unexpected-reuse-error', undefined], ['intake-failed', undefined],
    ['source-unavailable', true], ['permission-unverified', true], ['original-copy-prohibited', true], ['source-changed', true],
  ];
  for (const [category, degraded] of cases) {
    const root = await fs.mkdtemp('/tmp/opencode/foundation-');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const report = await foundationLoop({ root, run: async script => {
      if (script === 'collect.mjs') return { ok: true, data: { status: 'completed' } };
      if (script === 'review-queue.mjs') return { ok: true, data: [{ status: 'review-needed', slug: 'synthetic', candidates: 1 }] };
      if (script === 'prepare-review.mjs') return { ok: true, data: {} };
      if (script === 'resolve-source-reuse.mjs') return { ok: false, data: { status: 'failed', category } };
      return { ok: true, data: {} };
    } });
    const stage = report.stages.find(item => item.name === 'resolve-source-reuse');
    assert.equal(stage.degraded, degraded, category);
    assert.equal(stage.ok, false);
  }
});

test('reuse-refusal degradation applies only to the resolver; identical publisher failures stay critical', async t => {
  const run = failure => async script => {
    if (script === 'collect.mjs') return { ok: true, data: { status: 'completed' } };
    if (script === 'review-queue.mjs') return { ok: true, data: [{ status: 'review-needed', slug: 'synthetic', candidates: 1 }] };
    if (script === 'prepare-review.mjs') return { ok: true, data: {} };
    if (script === failure.script) return { ok: false, data: { status: 'failed', category: failure.category } };
    return { ok: true, data: {} };
  };
  for (const category of ['original-copy-prohibited', 'permission-unverified', 'privacy-screening-failed']) {
    const reuseRoot = await fs.mkdtemp('/tmp/opencode/foundation-');
    t.after(() => fs.rm(reuseRoot, { recursive: true, force: true }));
    const reuseReport = await foundationLoop({ root: reuseRoot, run: run({ script: 'resolve-source-reuse.mjs', category }) });
    assert.equal(reuseReport.stages.find(item => item.name === 'resolve-source-reuse').degraded, true, category);
    assert.equal(foundationExitFailure(reuseReport), false, `${category}: resolver refusal must not fail the loop`);

    const publishRoot = await fs.mkdtemp('/tmp/opencode/foundation-');
    t.after(() => fs.rm(publishRoot, { recursive: true, force: true }));
    const publishReport = await foundationLoop({ root: publishRoot, run: run({ script: 'publish-eligible.mjs', category }) });
    assert.equal(publishReport.stages.find(item => item.name === 'publish-eligible').degraded, undefined, `${category}: publisher failure is critical`);
    assert.equal(foundationExitFailure(publishReport), true, `${category}: publisher failure must fail the loop`);
  }
  const collectRoot = await fs.mkdtemp('/tmp/opencode/foundation-');
  t.after(() => fs.rm(collectRoot, { recursive: true, force: true }));
  const collectReport = await foundationLoop({ root: collectRoot, run: async script => script === 'collect.mjs' ? { ok: true, data: { status: 'degraded' } } : { ok: true, data: {} } });
  assert.equal(collectReport.stages.find(item => item.name === 'collect').degraded, true);
  assert.equal(foundationExitFailure(collectReport), false, 'explicit collect degradation is preserved');
});

test('stage timeout allows both documents their bounded curator correction attempts', () => {
  assert.ok(stageTimeoutMs('review-queue.mjs') > 2 * 2 * 120000);
  assert.equal(stageTimeoutMs('collect.mjs'), 900000);
  assert.equal(stageTimeoutMs('discovery-feedback.mjs'), 360000);
});

test('a tight inherited stage deadline is propagated to the collect child, never loosened', (t) => {
  const cycle = process.env.AIPHARM_CYCLE_DEADLINE_MS;
  const stage = process.env.AIPHARM_STAGE_DEADLINE_MS;
  t.after(() => {
    for (const [name, value] of [['AIPHARM_CYCLE_DEADLINE_MS', cycle], ['AIPHARM_STAGE_DEADLINE_MS', stage]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  delete process.env.AIPHARM_CYCLE_DEADLINE_MS;
  delete process.env.AIPHARM_STAGE_DEADLINE_MS;
  assert.ok(stageDeadline('collect.mjs') <= Date.now() + 900001);
  assert.ok(stageDeadline('collect.mjs') > Date.now() + 899000, 'the 15-minute collect cap applies');
  const tight = Date.now() + 60000;
  process.env.AIPHARM_STAGE_DEADLINE_MS = String(tight);
  assert.ok(stageDeadline('collect.mjs') <= tight, 'the inherited stage deadline is never loosened to 15 minutes');
  process.env.AIPHARM_STAGE_DEADLINE_MS = String(Date.now() + 1800000);
  process.env.AIPHARM_CYCLE_DEADLINE_MS = String(Date.now() + 120000);
  assert.ok(stageDeadline('collect.mjs') <= Date.now() + 121000, 'the cycle deadline still wins');
});
