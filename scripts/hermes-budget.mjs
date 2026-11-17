#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

// One DOCUMENT budget per collection CYCLE, not per process and not per model call. A cycle is four
// independent processes (vault, PL67, Réclamacie, foundation) in the systemd unit and one
// orchestrator in the Hermes wrapper, so a process-local counter let each of them convert. The
// launcher begins the cycle (fresh file, fresh id) and a caller must RESERVE a document before it
// reads, fetches, extracts or invokes a model; the reservation is exclusive across processes and is
// what enforces the cap. A reservation is settled once: model work keeps it spent (no refund), a
// reused/unconverted document may release it before any model call.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = 1;
const MAX_FILE = 64 * 1024;
// The lock is held only for a read + atomic write (milliseconds). A lock is removed only when its
// recorded owner is provably gone, or as a last resort after a long abandonment window; a live owner
// is never stolen no matter how long it holds the lock.
const LOCK_ABANDONED_MS = 10 * 60 * 1000;
// A forgotten file must never grant budget forever; every launcher begins a new cycle, so a stale
// record only ever refuses (deferring ingestion) instead of silently allowing a spend.
const MAX_CYCLE_MS = 12 * 60 * 60 * 1000;

// Resolved against the repository, not the caller's working directory: the orchestrator and the four
// stage processes must agree on one file no matter where the launcher started.
export function budgetPath(env = process.env) {
  return path.resolve(env.AIPHARM_HERMES_BUDGET || path.join(root, 'data/automation/hermes/state/budget.json'));
}

const stageLabel = (value) => (typeof value === 'string' && /^[a-z0-9-]{0,40}$/.test(value) ? value : null);

async function writeAtomic(file, text) {
  const pending = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(pending, text, { mode: 0o600, flag: 'wx' });
    await fs.rename(pending, file);
  } finally { await fs.rm(pending, { force: true }).catch(() => {}); }
}

async function readRecord(file) {
  const handle = await fs.open(file, 'r').catch((error) => { throw Object.assign(new Error(error.code === 'ENOENT' ? 'budget-uninitialized' : 'budget-unreadable'), { reason: error.code === 'ENOENT' ? 'budget-uninitialized' : 'budget-unreadable' }); });
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_FILE) throw Object.assign(new Error('budget-invalid'), { reason: 'budget-invalid' });
    const raw = await handle.readFile('utf8');
    const record = JSON.parse(raw);
    if (record?.version !== VERSION || typeof record.cycleId !== 'string' || !Number.isSafeInteger(record.max)
      || record.max < 0 || !Number.isSafeInteger(record.attempts) || !Array.isArray(record.spends)) {
      throw Object.assign(new Error('budget-invalid'), { reason: 'budget-invalid' });
    }
    return record;
  } catch (error) {
    if (error.reason) throw error;
    throw Object.assign(new Error('budget-invalid'), { reason: 'budget-invalid' });
  } finally { await handle.close(); }
}

async function ownerGone(lock, stat) {
  let pid = 0;
  try { pid = Number((await fs.readFile(lock, 'utf8')).trim()); } catch { pid = 0; }
  if (Number.isSafeInteger(pid) && pid > 0) {
    try { process.kill(pid, 0); return false; }
    catch (error) { if (error.code === 'EPERM') return false; }
  }
  // No readable owner or a provably dead one: only then fall back to the abandonment window.
  return Date.now() - stat.mtimeMs >= LOCK_ABANDONED_MS;
}

async function acquireLock(file) {
  const lock = `${file}.lock`;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // A held lock means another owner is mid read+write (milliseconds), not exhaustion. Wait briefly so
  // a legitimate reservation is not lost to transient contention; a live owner is never unlinked.
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const handle = await fs.open(lock, 'wx', 0o600);
      await handle.writeFile(`${process.pid}\n`);
      return async () => { await handle.close(); await fs.rm(lock, { force: true }).catch(() => {}); };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const stat = await fs.stat(lock).catch(() => null);
      if (stat && await ownerGone(lock, stat)) { await fs.rm(lock, { force: true }).catch(() => {}); continue; }
      await sleep(10);
    }
  }
  throw Object.assign(new Error('budget-busy'), { reason: 'budget-busy' });
}

function checkCycle(record, now) {
  const started = Date.parse(record.startedAt);
  if (!Number.isFinite(started) || now - started > MAX_CYCLE_MS || started - now > 60000) {
    throw Object.assign(new Error('budget-stale'), { reason: 'budget-stale' });
  }
}

export async function beginCycle({ file = budgetPath(), max = Number(process.env.AIPHARM_HERMES_MAX_PER_RUN) || 1, now = Date.now() } = {}) {
  if (!Number.isSafeInteger(max) || max < 0 || max > 20) throw new Error('AIPHARM_HERMES_MAX_PER_RUN must be an integer 0..20');
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const record = { version: VERSION, cycleId: randomUUID(), startedAt: new Date(now).toISOString(), max, attempts: 0, spends: [] };
  await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

// Reserve the cycle's next DOCUMENT slot before any read/fetch/extract/model work. The increment is
// atomic under the record lock, so two callers can never both believe they own the last slot.
export async function reserveDocument({ file = budgetPath(), now = Date.now(), stage = null } = {}) {
  const release = await acquireLock(file);
  try {
    const record = await readRecord(file);
    checkCycle(record, now);
    if (record.attempts >= record.max) throw Object.assign(new Error('budget-exhausted'), { reason: 'budget-exhausted' });
    const id = randomUUID();
    record.attempts += 1;
    record.spends.push({ id, at: new Date(now).toISOString(), stage: stageLabel(stage), state: 'reserved' });
    await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
    return { id, cycleId: record.cycleId, attempts: record.attempts, max: record.max, file };
  } finally { await release(); }
}

// Verify a caller-supplied reservation is still owned and unused, without consuming it. This keeps a
// single reservation token from driving two ingestions before any model work starts.
export async function assertReservation({ file = budgetPath(), id, now = Date.now() } = {}) {
  const release = await acquireLock(file);
  try {
    const record = await readRecord(file);
    checkCycle(record, now);
    const entry = record.spends.find((item) => item?.id === id);
    if (!entry || entry.state !== 'reserved') throw Object.assign(new Error('reservation-invalid'), { reason: 'reservation-invalid' });
    return { cycleId: record.cycleId, attempts: record.attempts, max: record.max };
  } finally { await release(); }
}

// Release a reservation that never reached a model call (fetch failed, document reused). This is not
// a refund of an attempt: a call to settleDocument with modelAttempts > 0 is irreversible.
export async function releaseDocument({ file = budgetPath(), id, now = Date.now() } = {}) {
  const release = await acquireLock(file);
  try {
    const record = await readRecord(file);
    checkCycle(record, now);
    const entry = record.spends.find((item) => item?.id === id);
    if (!entry || entry.state !== 'reserved') throw Object.assign(new Error('reservation-invalid'), { reason: 'reservation-invalid' });
    entry.state = 'released';
    record.attempts = Math.max(0, record.attempts - 1);
    await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
    return { cycleId: record.cycleId, attempts: record.attempts, max: record.max };
  } finally { await release(); }
}

// Finish a reservation exactly once. Model work (including a failed/timed-out turn and the connector
// retry) keeps the slot spent; only a document that never invoked the model may be released.
export async function settleDocument({ file = budgetPath(), id, modelAttempts = 0, now = Date.now() } = {}) {
  const release = await acquireLock(file);
  try {
    const record = await readRecord(file);
    checkCycle(record, now);
    const entry = record.spends.find((item) => item?.id === id);
    if (!entry || entry.state !== 'reserved') throw Object.assign(new Error('reservation-invalid'), { reason: 'reservation-invalid' });
    if (modelAttempts > 0) {
      entry.state = 'spent';
      entry.modelAttempts = modelAttempts;
    } else {
      entry.state = 'released';
      record.attempts = Math.max(0, record.attempts - 1);
    }
    await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
    return { cycleId: record.cycleId, attempts: record.attempts, max: record.max, state: entry.state };
  } finally { await release(); }
}

// Compatibility helper for callers/tests that only need "one attempt was paid": reserve and settle in
// one step. Production callers use reserveDocument so the slot is held before acquisition.
export async function spendBudget({ file = budgetPath(), now = Date.now(), stage = null } = {}) {
  const reservation = await reserveDocument({ file, now, stage });
  const settled = await settleDocument({ file, id: reservation.id, modelAttempts: 1, now });
  return { cycleId: settled.cycleId, attempts: settled.attempts, max: settled.max };
}

export async function budgetStatus({ file = budgetPath() } = {}) {
  try { return await readRecord(file); }
  catch (error) { return { error: error.reason || 'budget-invalid' }; }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--begin')) {
    const record = await beginCycle();
    console.log(JSON.stringify({ began: record.cycleId, max: record.max }));
    return;
  }
  if (args.includes('--status')) {
    console.log(JSON.stringify(await budgetStatus()));
    return;
  }
  console.error('usage: node scripts/hermes-budget.mjs [--begin|--status]');
  process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error?.message || 'budget failed'); process.exitCode = 1; });
}
