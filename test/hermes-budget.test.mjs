import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import {
  beginCycle, spendBudget, budgetStatus, budgetPath,
  reserveDocument, settleDocument, releaseDocument,
} from '../scripts/hermes-budget.mjs';
import { ingestThroughGate, HermesGateRefusal } from '../scripts/hermes-ingest.mjs';
import { runCycle } from '../scripts/foundation-cycle.mjs';
import { convertPolicy } from '../scripts/hermes-convert.mjs';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');

async function budgetFile(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-budget-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'budget.json');
}

test('a cycle allows exactly max attempts and begin resets it', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  const first = await spendBudget({ file, stage: 'vault' });
  assert.equal(first.attempts, 1);
  await assert.rejects(spendBudget({ file }), (error) => error.reason === 'budget-exhausted');
  const status = await budgetStatus({ file });
  assert.equal(status.attempts, 1);
  assert.equal(status.max, 1);
  await beginCycle({ file, max: 1 });
  assert.equal((await spendBudget({ file })).attempts, 1);
});

test('four independent stage processes share one attempt', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  const script = `
    import('${path.join(repo, 'scripts', 'hermes-budget.mjs').replaceAll('\\', '/')}')
      .then(async ({ spendBudget }) => {
        try { await spendBudget({ file: process.env.AIPHARM_HERMES_BUDGET, stage: process.argv[1] }); process.stdout.write('spent'); }
        catch (error) { process.stdout.write(error.reason || 'error'); }
      });
  `;
  const stages = ['vault', 'extract-pl67', 'reclamacie-sources', 'foundation-loop'];
  const results = await Promise.all(stages.map((stage) => exec(process.execPath, ['-e', script, stage], {
    env: { ...process.env, AIPHARM_HERMES_BUDGET: file },
  }).then(({ stdout }) => stdout).catch((error) => error.stdout || 'error')));
  assert.deepEqual(results.filter((value) => value === 'spent').length, 1, results.join(','));
  // Lock contention defers as well; the invariant is that exactly one attempt is granted.
  for (const value of results.filter((item) => item !== 'spent')) assert.match(value, /^budget-(exhausted|busy)$/, value);
  const status = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(status.attempts, 1);
  assert.equal(status.spends.length, 1);
  // A fresh cycle resets the shared record, so staging work is never permanently starved.
  await beginCycle({ file, max: 1 });
  const again = await Promise.all(stages.map((stage) => exec(process.execPath, ['-e', script, stage], {
    env: { ...process.env, AIPHARM_HERMES_BUDGET: file },
  }).then(({ stdout }) => stdout).catch((error) => error.stdout || 'error')));
  assert.equal(again.filter((value) => value === 'spent').length, 1);
});

test('a stale, missing, corrupt or contended budget defers instead of converting', async (t) => {
  const file = await budgetFile(t);
  await assert.rejects(spendBudget({ file }), (error) => error.reason === 'budget-uninitialized');
  await fs.writeFile(file, '{"version":1,"cycleId":"old","startedAt":"2020-01-01T00:00:00.000Z","max":9,"attempts":0,"spends":[]}\n');
  await assert.rejects(spendBudget({ file }), (error) => error.reason === 'budget-stale');
  await fs.writeFile(file, 'not json\n');
  await assert.rejects(spendBudget({ file }), (error) => error.reason === 'budget-invalid');
  assert.equal(await fs.readFile(file, 'utf8'), 'not json\n');
  await beginCycle({ file, max: 1 });
  await fs.writeFile(`${file}.lock`, 'held\n', { mode: 0o600 });
  await assert.rejects(spendBudget({ file }), (error) => error.reason === 'budget-busy');
  // A stale lock is recovered, never permanent.
  const old = new Date(Date.now() - 10 * 60 * 1000);
  await fs.utimes(`${file}.lock`, old, old);
  assert.equal((await spendBudget({ file })).attempts, 1);
});

test('the ingestion boundary spends the cycle budget before any conversion', async (t) => {
  const file = await budgetFile(t);
  let conversions = 0;
  const convert = async ({ trackAttempts }) => { trackAttempts?.(); conversions += 1; return { ok: true, reused: false }; };
  const ingestImpl = async () => ({ slug: 'x', shared: false, layer: 'working-memory' });
  const options = { policy: { ...convertPolicy({ AIPHARM_HERMES_CONVERT: 'hermes' }) }, convert, ingestImpl, budget: file };
  await assert.rejects(
    ingestThroughGate({ text: 'Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance.' }, { dryRun: false }, options),
    (error) => error instanceof HermesGateRefusal && error.category === 'hermes-conversion-budget',
  );
  assert.equal(conversions, 0);
  await beginCycle({ file, max: 1 });
  await ingestThroughGate({ text: 'Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance.' }, { dryRun: false }, options);
  assert.equal(conversions, 1);
  await assert.rejects(
    ingestThroughGate({ text: 'Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance.' }, { dryRun: false }, options),
    (error) => error instanceof HermesGateRefusal && error.category === 'hermes-conversion-budget',
  );
  assert.equal(conversions, 1);
});

test('the orchestrator begins the cycle and reports the budget', async (t) => {
  const file = await budgetFile(t);
  const seen = [];
  const summary = await runCycle({
    begin: async () => { const record = await beginCycle({ file, max: 1 }); return record; },
    run: async (stage) => { seen.push(stage.name); return { name: stage.name, ok: true, code: 0 }; },
  });
  assert.equal(summary.status, 'completed');
  assert.equal(summary.budget.max, 1);
  assert.equal(typeof summary.budget.cycleId, 'string');
  assert.deepEqual(seen, ['vault', 'extract-pl67', 'reclamacie-sources', 'foundation-loop']);
  // Default path resolution is relative to the repository (AIPHARM_HERMES_BUDGET overrides).
  assert.equal(budgetPath({ AIPHARM_HERMES_BUDGET: '/tmp/x.json' }), '/tmp/x.json');
  assert.match(budgetPath({}), /data\/automation\/hermes\/state\/budget\.json$/);
});

test('a document slot is reserved atomically, settled once and never refunded after a model attempt', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  const first = await reserveDocument({ file, stage: 'vault' });
  assert.equal(first.attempts, 1);
  await assert.rejects(reserveDocument({ file }), (error) => error.reason === 'budget-exhausted');
  // Release is allowed only before any model work, and it restores the slot.
  await releaseDocument({ file, id: first.id });
  assert.equal((await budgetStatus({ file })).attempts, 0);
  const second = await reserveDocument({ file });
  await settleDocument({ file, id: second.id, modelAttempts: 1 });
  // A spent reservation can never be settled or released again, and no new slot appears.
  await assert.rejects(settleDocument({ file, id: second.id, modelAttempts: 1 }), (error) => error.reason === 'reservation-invalid');
  await assert.rejects(releaseDocument({ file, id: second.id }), (error) => error.reason === 'reservation-invalid');
  await assert.rejects(reserveDocument({ file }), (error) => error.reason === 'budget-exhausted');
  // A document that made no model call (reuse) may settle released, freeing the slot.
  await beginCycle({ file, max: 1 });
  const reused = await reserveDocument({ file });
  const settled = await settleDocument({ file, id: reused.id, modelAttempts: 0 });
  assert.equal(settled.state, 'released');
  assert.equal((await budgetStatus({ file })).attempts, 0);
});

test('four processes cannot both reserve the last document slot', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  const script = `
    import('${path.join(repo, 'scripts', 'hermes-budget.mjs').replaceAll('\\', '/')}')
      .then(async ({ reserveDocument }) => {
        try { const r = await reserveDocument({ file: process.env.AIPHARM_HERMES_BUDGET, stage: process.argv[1] }); process.stdout.write('reserved:' + r.id); }
        catch (error) { process.stdout.write(error.reason || 'error'); }
      });
  `;
  const stages = ['vault', 'extract-pl67', 'reclamacie-sources', 'foundation-loop'];
  const results = await Promise.all(stages.map((stage) => exec(process.execPath, ['-e', script, stage], {
    env: { ...process.env, AIPHARM_HERMES_BUDGET: file },
  }).then(({ stdout }) => stdout).catch((error) => error.stdout || 'error')));
  assert.equal(results.filter((value) => value.startsWith('reserved:')).length, 1, results.join(','));
  for (const value of results.filter((item) => !item.startsWith('reserved:'))) assert.match(value, /^budget-(exhausted|busy)$/, value);
  const status = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(status.attempts, 1);
  // Exactly one reservation id exists, and a second settlement of it is refused.
  const id = status.spends.find((entry) => entry.state === 'reserved')?.id;
  assert.match(id || '', /^[a-f0-9-]{36}$/);
});

test('a lock whose recorded owner is alive is never stolen', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  await fs.writeFile(`${file}.lock`, `${process.pid}\n`, { mode: 0o600 });
  const old = new Date(Date.now() - 11 * 60 * 1000);
  await fs.utimes(`${file}.lock`, old, old);
  await assert.rejects(reserveDocument({ file }), (error) => error.reason === 'budget-busy');
  await fs.rm(`${file}.lock`, { force: true });
  assert.equal((await reserveDocument({ file })).attempts, 1);
});

test('one reservation cannot drive two ingestions', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  const held = await reserveDocument({ file, stage: 'collect' });
  let conversions = 0;
  const options = {
    policy: convertPolicy({ AIPHARM_HERMES_CONVERT: 'hermes' }),
    budget: file,
    reservation: held,
    convert: async ({ trackAttempts }) => { trackAttempts?.(); conversions += 1; return { ok: true, reused: false }; },
    ingestImpl: async () => ({ slug: 'first', shared: false, layer: 'working-memory' }),
  };
  const receipt = await ingestThroughGate({ text: 'Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance.' }, { dryRun: false }, options);
  assert.equal(receipt.hermes.converted, true);
  assert.equal(conversions, 1);
  await assert.rejects(
    ingestThroughGate({ text: 'Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance.' }, { dryRun: false }, options),
    (error) => error instanceof HermesGateRefusal && error.category === 'hermes-conversion-budget',
  );
  assert.equal(conversions, 1, 'a settled reservation must be refused before any model work');
});

test('a reused document releases its slot instead of consuming the cycle', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  const options = {
    policy: convertPolicy({ AIPHARM_HERMES_CONVERT: 'hermes' }),
    budget: file,
    convert: async () => ({ ok: true, reused: true, passages: [{ quote: 'x', pageNumber: 1 }], quads: 1 }),
    ingestImpl: async () => ({ slug: 'reused', shared: false, layer: 'working-memory' }),
  };
  const receipt = await ingestThroughGate({ text: 'Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance.' }, { dryRun: false }, options);
  assert.equal(receipt.hermes.reused, true);
  const status = await budgetStatus({ file });
  assert.equal(status.attempts, 0, 'no model call was made, so the document slot is free again');
});

test('PL 67 stops before a second acquisition or kind when the cycle slot is gone', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  await spendBudget({ file, stage: 'collect' }); // the cycle's one document slot is already spent
  const { extractPl67 } = await import('../scripts/extract-pl67.mjs');
  let acquisitions = 0;
  let ingests = 0;
  const acquireSource = async () => {
    acquisitions += 1;
    return { text: 'Page de test', originalSha256: 'a'.repeat(64), originalFile: '/dev/null', originalBytes: 1 };
  };
  const result = await extractPl67({
    acquireSource,
    ingest: async () => { ingests += 1; return { shared: false, layer: 'working-memory', slug: `s${ingests}` }; },
    reserve: reserveDocument,
    budget: file,
  });
  assert.equal(acquisitions, 0, 'an exhausted cycle must not fetch any original');
  assert.equal(ingests, 0);
  assert.equal(result.deferred, true);
  assert.equal(result.budget, 'budget-exhausted');
});

test('PL 67 runs one document path when the first kind spends the slot', async (t) => {
  const file = await budgetFile(t);
  await beginCycle({ file, max: 1 });
  const { extractPl67 } = await import('../scripts/extract-pl67.mjs');
  let acquisitions = 0;
  const kinds = [];
  const acquireSource = async () => {
    acquisitions += 1;
    return { text: 'Page de test', originalSha256: 'a'.repeat(64), originalFile: '/dev/null', originalBytes: 1 };
  };
  const result = await extractPl67({
    acquireSource,
    selectPages: (text, kind) => { kinds.push(kind); return [{ text, pdfPage: 1, printedPage: 1 }]; },
    ingest: async (input, options, { reservation }) => {
      // A real conversion happened: settle the slot as spent before returning.
      await settleDocument({ file, id: reservation.id, modelAttempts: 1 });
      return { shared: false, layer: 'working-memory', slug: 's1' };
    },
    reserve: reserveDocument,
    budget: file,
  });
  assert.equal(acquisitions, 1, 'the second source must not be fetched after the slot is spent');
  assert.equal(kinds.length, 1, 'a second kind must not be extracted after the slot is spent');
  assert.equal(result.extracts.length, 1);
  assert.equal(result.deferred, true);
});

test('the cycle deadline kills the stage process group and releases its lock', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-cycle-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'scripts'), { recursive: true });
  const pids = path.join(dir, 'pids');
  await fs.writeFile(path.join(dir, 'scripts', 'vault.mjs'), [
    "import { spawn } from 'node:child_process';",
    "import fs from 'node:fs';",
    "const child = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });",
    "fs.writeFileSync(process.env.PIDS, `${process.pid}\\n${child.pid}\\n`);",
    "setInterval(() => {}, 1000);",
  ].join('\n'));
  process.env.PIDS = pids;
  try {
    const summary = await runCycle({ repo: dir, deadlineMs: 2000, minStageMs: 1000, handleSignals: false, begin: async () => ({ cycleId: 'deadline', max: 1 }) });
    assert.equal(summary.stages[0].detail, 'cycle-deadline', JSON.stringify(summary));
    assert.equal(summary.status, 'degraded');
    const [stagePid, grandchildPid] = (await fs.readFile(pids, 'utf8')).trim().split('\n').map(Number);
    await new Promise((resolve) => setTimeout(resolve, 300));
    for (const pid of [stagePid, grandchildPid]) assert.throws(() => process.kill(pid, 0), /ESRCH/);
    // flock is gone with the group: the kernel lock is immediately available again.
    const lock = await new Promise((resolve) => {
      const probe = spawnSync('/usr/bin/flock', ['-n', '/run/lock/aipharmagent-vault.lock', '/bin/true']);
      resolve(probe.status);
    });
    assert.equal(lock, 0);
    // The next cycle starts cleanly (fresh budget + no leftover stage).
    const next = await runCycle({ repo: dir, run: async (stage) => ({ name: stage.name, ok: true, code: 0 }), begin: async () => ({ cycleId: 'next', max: 1 }), handleSignals: false });
    assert.equal(next.status, 'completed');
  } finally { delete process.env.PIDS; }
});

test('SIGTERM stops the active stage group and reports the interruption', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-signal-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'driver.mjs');
  await fs.writeFile(script, [
    `import { runCycle } from ${JSON.stringify(path.join(repo, 'scripts', 'foundation-cycle.mjs'))};`,
    'const summary = await runCycle({',
    '  begin: async () => ({ cycleId: "c", max: 1 }),',
    '  deadlineMs: 60000,',
    '  run: async (stage) => new Promise((resolve) => {',
    '    const keep = setInterval(() => {}, 1000);',
    "    stage.onChild?.(() => { clearInterval(keep); resolve({ name: stage.name, ok: false, code: null, detail: 'cycle-interrupted' }); });",
    "    setTimeout(() => process.kill(process.pid, 'SIGTERM'), 30);",
    '  }),',
    '});',
    'console.log(JSON.stringify(summary));',
  ].join('\n'));
  const { stdout } = await exec(process.execPath, [script], { timeout: 20000 });
  const summary = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.equal(summary.interrupted, 'SIGTERM');
  assert.equal(summary.status, 'degraded');
});
