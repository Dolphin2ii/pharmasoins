#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { acquireLoopLock, releaseLoopLock } from './loop-lock.mjs';

// One canonical scheduled entrypoint. The Hermes job only needs to exec this file; every run
// writes its own machine evidence, so a silent wrapper cannot report an unverified collection.
const VERSION = 1;
const MAX_SUMMARY = 16 * 1024;
const MAX_CAPTURE = 1024 * 1024;
const MAX_ERROR_LOG = 4096;
const EXIT = { success: 0, 'zero-new': 0, degraded: 1, failed: 2, overlap: 3 };

const scrub = (text) => String(text || '')
  .replace(/(Bearer\s+)[^\s"']+/gi, '$1[redacted]')
  .replace(/\b([A-Za-z0-9_]*(?:token|key|secret|password|authorization)[A-Za-z0-9_]*)\b(\s*[:=]\s*)[^\s,;"']+/gi, '$1$2[redacted]');

function bounded(text, limit) {
  const value = scrub(text);
  return value.length <= limit ? value : `…${value.slice(-limit)}`;
}

async function readBounded(file, limit) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid or oversized state file');
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > limit) throw new Error('Oversized state file');
    return bytes.subarray(0, size).toString('utf8');
  } finally { await handle.close(); }
}

async function writeAtomic(file, text) {
  if (Buffer.byteLength(text) > MAX_SUMMARY) throw new Error('Run state exceeds size bound');
  const pending = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(pending, text, { mode: 0o600, flag: 'wx' });
    await fs.rename(pending, file);
  } finally { await fs.rm(pending, { force: true }); }
}

async function readJson(file) {
  try { return JSON.parse(await readBounded(file, MAX_SUMMARY)); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// The pipeline prints JSON summary blocks on stdout. Only a fully parsed object is evidence; an
// unparseable or absent block stays "unavailable" instead of the historical silent success.
function lastJsonBlock(text) {
  const text_ = String(text || '');
  const blocks = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text_.length; index += 1) {
    const char = text_[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"' && depth > 0) { inString = true; continue; }
    if (char === '{') { if (depth === 0) start = index; depth += 1; }
    else if (char === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) blocks.push(text_.slice(start, index + 1));
    }
  }
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(blocks[index]);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* keep scanning older blocks */ }
  }
  return null;
}

function collectorCounts(summary) {
  if (!summary) return null;
  // The bounded collector reports one integer; the legacy pipeline reported per-catalogue blocks.
  if (Number.isSafeInteger(summary.discovered) && summary.discovered >= 0) return summary.discovered;
  const numbers = ['catalogue', 'catalogue_opq', 'catalogue_rushgq']
    .map((key) => summary?.[key]?.new)
    .filter((value) => Number.isSafeInteger(value));
  return numbers.length ? numbers.reduce((total, value) => total + value, 0) : null;
}

// The versioned collector is the cycle's own scraper. An explicit command may replace it for a
// smoke test, but the retired direct-share scraper must never be invoked from this entrypoint.
export const DEFAULT_COLLECTOR = 'node scripts/hermes-collect.mjs';
const RETIRED_COLLECTOR = /(?:^|[\s'"`=/])(?:pipeline\/cycle\.py|burst_(?:ingest|opq|source)\.py|ingest_bundle\.py|lanes\/ingest\.py)(?:$|[\s'"`])/;

export function collectorCommandFor(env = process.env) {
  const command = (env.AIPHARM_HERMES_COLLECTOR ?? DEFAULT_COLLECTOR).trim();
  if (!command || command === 'off' || command === 'none') return null;
  if (RETIRED_COLLECTOR.test(command)) throw new Error('Retired collector refused');
  return command;
}

export function runCommand(command, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', command], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const parts = [];
    let size = 0;
    let timedOut = false;
    const collect = (chunk) => {
      if (size >= MAX_CAPTURE) return;
      size += chunk.length;
      parts.push(chunk);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => {
      timedOut = true;
      // Kill the whole process group so grandchildren cannot hold the pipe open past the bound.
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    }, timeoutMs);
    const finish = (result) => { clearTimeout(timer); resolve(result); };
    child.on('error', (error) => finish({ status: 'failed', detail: `collector could not start (${error.code || 'spawn-error'})`, output: '', exitCode: null }));
    child.on('close', (code, signal) => {
      const output = Buffer.concat(parts).toString('utf8');
      if (timedOut) finish({ status: 'failed', detail: `collector timed out after ${timeoutMs} ms`, output, exitCode: code });
      else if (signal || code !== 0) finish({ status: 'failed', detail: `collector exited ${code ?? signal}`, output, exitCode: code });
      else finish({ status: 'ok', detail: 'collector completed', output, exitCode: 0 });
    });
  });
}

function countsOf(publication) {
  const value = publication?.counts;
  if (!value || typeof value !== 'object') return null;
  const out = {};
  for (const key of ['staged', 'shared', 'skipped', 'excluded', 'failed']) {
    out[key] = Number.isSafeInteger(value[key]) ? value[key] : null;
  }
  return out;
}

const nonNegative = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
// Collector and adapter counts describe different work, so a failure in either must be visible in the
// run totals instead of being overwritten by the publication stage.
function addCounts(a, b) {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

function outcomeFor({ collector, collectorStatus, publication, publicationStage, failure }) {
  if (failure) return 'failed';
  const progress = (publication?.counts?.shared ?? 0) + (publication?.counts?.staged ?? 0);
  const bundleFailures = publication?.counts?.failed ?? 0;
  // A collector that exits 0 with its own degraded report is still degraded; its exit code alone lies.
  const collectorDegraded = collectorStatus === 'degraded';
  const collectorFailed = collector?.status === 'failed' || collectorStatus === 'failed';
  // A stage-level failure with real progress is partial, not clean and not a total loss.
  if (publicationStage === 'failed') return progress > 0 ? 'degraded' : 'failed';
  if (collectorFailed && !progress) return 'failed';
  if (collectorFailed || collectorDegraded || bundleFailures > 0) return 'degraded';
  return progress > 0 ? 'success' : 'zero-new';
}

export async function runCycle({
  env = process.env,
  now = () => new Date(),
  collector = null,
  publication = null,
} = {}) {
  const stateDir = path.resolve(env.AIPHARM_HERMES_STATE || 'data/automation/hermes/state');
  const started = now();
  const runId = `${started.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${randomUUID().slice(0, 8)}`;
  const summary = {
    version: VERSION,
    runId,
    startedAt: started.toISOString(),
    finishedAt: started.toISOString(),
    durationMs: 0,
    outcome: 'failed',
    exitCode: EXIT.failed,
    stages: [],
    counts: { discovered: null, staged: null, shared: null, skipped: null, excluded: null, failed: null },
  };
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 });

  let lock;
  try {
    lock = await acquireLoopLock(path.join(stateDir, 'run.lock'));
  } catch (error) {
    summary.outcome = 'overlap';
    summary.exitCode = EXIT.overlap;
    summary.finishedAt = now().toISOString();
    summary.durationMs = Math.max(0, Date.parse(summary.finishedAt) - started.getTime());
    summary.stages.push({ name: 'guard', status: 'busy', detail: bounded(error.message, 200) });
    await writeAtomic(path.join(stateDir, 'last-run.json'), `${JSON.stringify(summary, null, 2)}\n`);
    return { summary, summaryPath: path.join(stateDir, 'last-run.json') };
  }

  try {
    const collectorResult = collector
      ? await collector({ env, timeoutMs: Number(env.AIPHARM_HERMES_COLLECTOR_TIMEOUT_MS) || 30 * 60 * 1000 })
      : { status: 'skipped', detail: 'collector not configured', output: '', exitCode: null };
    summary.stages.push({ name: 'collector', status: collectorResult.status, detail: bounded(collectorResult.detail, 200) });
    // The collector's own report is the evidence; an unparseable block stays unavailable, never zero.
    const collectorReport = collectorResult.status === 'skipped' ? null : lastJsonBlock(collectorResult.output);
    const collectorStatus = ['completed', 'degraded', 'failed'].includes(collectorReport?.status) ? collectorReport.status : null;
    summary.counts.discovered = collectorReport ? collectorCounts(collectorReport) : null;
    const collectorExcluded = collectorReport ? nonNegative(collectorReport.excluded) : null;
    const collectorFailed = collectorReport ? nonNegative(collectorReport.failed) : null;

    let publicationResult = null;
    let publicationStage = 'skipped';
    let failure = null;
    if (publication) {
      try {
        publicationResult = await publication({ env });
        publicationStage = publicationResult?.status === 'ok' ? 'ok' : (publicationResult?.status || 'failed');
      } catch (error) {
        publicationStage = 'failed';
        failure = bounded(error?.message || 'publication stage failed', 200);
      }
    }
    summary.stages.push({
      name: 'publication',
      status: publicationStage,
      detail: publication ? bounded(publicationResult?.detail || failure || 'publication completed', 200) : 'publication adapter not installed',
    });
    Object.assign(summary.counts, countsOf(publicationResult));
    summary.counts.excluded = addCounts(summary.counts.excluded, collectorExcluded);
    summary.counts.failed = addCounts(summary.counts.failed, collectorFailed);

    summary.outcome = outcomeFor({ collector: collectorResult, collectorStatus, publication: publicationResult, publicationStage, failure });
    summary.exitCode = EXIT[summary.outcome];

    const finished = now();
    summary.finishedAt = finished.toISOString();
    summary.durationMs = Math.max(0, finished.getTime() - started.getTime());
    const summaryPath = path.join(stateDir, 'last-run.json');
    await writeAtomic(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);

    const statusPath = path.join(stateDir, 'status.json');
    const record = { at: summary.finishedAt, runId, outcome: summary.outcome, counts: summary.counts };
    let status;
    try { status = await readJson(statusPath) || { version: VERSION, lastSuccess: null, lastFailure: null }; }
    catch (error) { throw Object.assign(new Error('Local run status is unreadable; refusing to overwrite incident evidence'), { integrity: true }); }
    if (summary.outcome === 'success' || summary.outcome === 'zero-new') status.lastSuccess = record;
    else status.lastFailure = record;
    await writeAtomic(statusPath, `${JSON.stringify(status, null, 2)}\n`);

    const stderr = [collectorResult.output || '', ...summary.stages.map((stage) => `${stage.name}: ${stage.status} ${stage.detail}`)].join('\n');
    if (summary.outcome === 'failed' || summary.outcome === 'degraded') {
      const evidence = {
        version: VERSION,
        runId,
        at: summary.finishedAt,
        outcome: summary.outcome,
        exitCode: summary.exitCode,
        stages: summary.stages,
        tail: bounded(stderr, 2000),
      };
      await writeAtomic(path.join(stateDir, 'last-failure.json'), `${JSON.stringify(evidence, null, 2)}\n`);
      await writeAtomic(path.join(stateDir, 'last-error.log'), `${bounded(stderr, MAX_ERROR_LOG)}\n`);
    }
    return { summary, summaryPath };
  } catch (error) {
    const finished = now();
    summary.outcome = 'failed';
    summary.exitCode = EXIT.failed;
    summary.finishedAt = finished.toISOString();
    summary.durationMs = Math.max(0, finished.getTime() - started.getTime());
    summary.stages.push({ name: 'runner', status: 'failed', detail: bounded(error?.message || 'runner failure', 200) });
    await writeAtomic(path.join(stateDir, 'last-run.json'), `${JSON.stringify(summary, null, 2)}\n`).catch(() => {});
    await writeAtomic(path.join(stateDir, 'last-failure.json'), `${JSON.stringify({
      version: VERSION, runId, at: summary.finishedAt, outcome: 'failed', exitCode: EXIT.failed,
      stages: summary.stages, tail: bounded(error?.message || '', 300),
    }, null, 2)}\n`).catch(() => {});
    return { summary, summaryPath: path.join(stateDir, 'last-run.json') };
  } finally {
    await releaseLoopLock(path.join(stateDir, 'run.lock'), lock);
  }
}

async function recordStartupFailure(error) {
  const stateDir = path.resolve(process.env.AIPHARM_HERMES_STATE || 'data/automation/hermes/state');
  const at = new Date().toISOString();
  const summary = {
    version: VERSION,
    runId: `${at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${randomUUID().slice(0, 8)}`,
    startedAt: at,
    finishedAt: at,
    durationMs: 0,
    outcome: 'failed',
    exitCode: EXIT.failed,
    stages: [{ name: 'startup', status: 'failed', detail: bounded(error?.message || 'startup failure', 200) }],
    counts: { discovered: null, staged: null, shared: null, skipped: null, excluded: null, failed: null },
  };
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 }).catch(() => {});
  await writeAtomic(path.join(stateDir, 'last-run.json'), `${JSON.stringify(summary, null, 2)}\n`).catch(() => {});
  await writeAtomic(path.join(stateDir, 'last-failure.json'), `${JSON.stringify({
    version: VERSION, runId: summary.runId, at, outcome: 'failed', exitCode: EXIT.failed,
    stages: summary.stages, tail: bounded(error?.message || '', 300),
  }, null, 2)}\n`).catch(() => {});
  await writeAtomic(path.join(stateDir, 'last-error.log'), `${bounded(error?.message || '', MAX_ERROR_LOG)}\n`).catch(() => {});
  try {
    const statusPath = path.join(stateDir, 'status.json');
    const status = await readJson(statusPath);
    if (status) {
      status.lastFailure = { at, runId: summary.runId, outcome: 'failed', counts: summary.counts };
      await writeAtomic(statusPath, `${JSON.stringify(status, null, 2)}\n`);
    }
  } catch { /* an unreadable status file is left untouched; last-run/last-failure still record the incident */ }
}

async function main() {
  const collectorCommand = collectorCommandFor();
  const bundleDir = path.resolve(process.env.AIPHARM_HERMES_BUNDLES || 'data/automation/hermes/bundles');
  const stateDir = path.resolve(process.env.AIPHARM_HERMES_STATE || 'data/automation/hermes/state');
  const timeoutMs = Number(process.env.AIPHARM_HERMES_COLLECTOR_TIMEOUT_MS) || 30 * 60 * 1000;
  // Loaded here so a missing/broken adapter is a reported run failure, not a silent skip.
  const { runBundles } = await import('./hermes-bundles.mjs');
  const { summary } = await runCycle({
    collector: collectorCommand ? ({ env }) => runCommand(collectorCommand, Number(env.AIPHARM_HERMES_COLLECTOR_TIMEOUT_MS) || timeoutMs) : null,
    publication: ({ env }) => runBundles({
      dir: bundleDir,
      stateDir,
      inbox: path.resolve(env.AIPHARM_INBOX || 'inbox'),
      max: Number(env.AIPHARM_HERMES_MAX_BUNDLES) || 4,
    }),
  });
  const changed = summary.outcome === 'success' || summary.outcome === 'degraded' || summary.outcome === 'failed' || summary.outcome === 'overlap';
  if (changed) {
    process.stdout.write(`aipharmagent cycle ${summary.runId}: ${summary.outcome} (exit ${summary.exitCode})\n`);
    process.stdout.write(`counts: ${JSON.stringify(summary.counts)}\n`);
    for (const stage of summary.stages) process.stdout.write(`stage ${stage.name}: ${stage.status} — ${stage.detail}\n`);
  }
  return summary.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, async (error) => {
    await recordStartupFailure(error);
    process.stderr.write(`aipharmagent cycle startup failure: ${bounded(error?.message || 'unknown', 300)}\n`);
    process.exitCode = EXIT.failed;
  });
}

export { EXIT, lastJsonBlock, recordStartupFailure, scrub };
