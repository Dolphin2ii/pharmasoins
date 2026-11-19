#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beginCycle } from './hermes-budget.mjs';

// One orchestration of the foundation inputs, for whichever scheduler owns the six-hour cycle.
// It runs exactly the stages of the installed systemd unit, each under the same kernel lock, so a
// mistaken overlap between the timer and the Hermes job cannot double-fetch a stage: the loser exits
// non-zero and is reported, never silently skipped as success. Only the foundation stage is fatal,
// matching the unit's `-` prefixes on the three independent inputs.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STAGES = Object.freeze([
  { name: 'vault', script: 'vault.mjs', lock: 'aipharmagent-vault', args: ['--limit=10'], fatal: false },
  { name: 'extract-pl67', script: 'extract-pl67.mjs', lock: 'aipharmagent-pl67', args: [], fatal: false },
  { name: 'reclamacie-sources', script: 'reclamacie-sources.mjs', lock: 'aipharmagent-reclamacie', args: ['--stage', '--limit=9'], fatal: false },
  { name: 'foundation-loop', script: 'foundation-loop.mjs', lock: 'aipharmagent-foundation', args: [], fatal: true },
]);

// The Hermes cron scheduler runs a `no_agent` script with `subprocess.run(timeout=3600)` and no
// per-job timeout (cron/scheduler.py `_DEFAULT_SCRIPT_TIMEOUT`). That kill only reaches the direct
// child, so this orchestrator enforces its own wall-clock deadline well before it, terminates the
// active stage's whole process group (flock holder, node stage, bwrap/model children) and returns.
export const SCHEDULER_SCRIPT_TIMEOUT_MS = 60 * 60 * 1000;
export const DEFAULT_CYCLE_DEADLINE_MS = 50 * 60 * 1000; // 10 min margin under the scheduler kill
export const MAX_CYCLE_DEADLINE_MS = 55 * 60 * 1000; // hard ceiling, still >5 min margin
export const MIN_STAGE_MS = 15000;
export const KILL_GRACE_MS = 5000;
// Per-stage caps. The total deadline always wins; these only stop one stage from eating the rest.
export const STAGE_CAPS = Object.freeze({
  vault: 5 * 60 * 1000,
  'extract-pl67': 4 * 60 * 1000,
  'reclamacie-sources': 4 * 60 * 1000,
  'foundation-loop': 35 * 60 * 1000,
});

function killGroup(child, signal) {
  if (!child?.pid) return;
  try { process.kill(-child.pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') { try { child.kill(signal); } catch { /* already gone */ } } }
}

export function runStage(stage, { repo, node, flock, timeoutMs, absoluteDeadline }) {
  return new Promise((resolve) => {
    // A dedicated process group is what makes cleanup complete: flock, the stage process and any
    // bwrap/model descendant are terminated together, so no lock holder or converter survives.
    const child = spawn(flock, ['-n', `/run/lock/${stage.lock}.lock`, node, path.join(repo, 'scripts', stage.script), ...stage.args], {
      cwd: repo, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
      // Both bounds are absolute so the stage and any model child stop themselves before the parent
      // kills the process group: a SIGKILL cannot run a settlement and would leak the cycle's document
      // reservation, starving every later stage of that cycle.
      env: { ...process.env, AIPHARM_CYCLE_DEADLINE_MS: String(absoluteDeadline), AIPHARM_STAGE_DEADLINE_MS: String(Math.min(Date.now() + timeoutMs, absoluteDeadline)) },
    });
    const parts = [];
    let size = 0;
    const collect = (chunk) => { if (size < 64 * 1024) { size += chunk.length; parts.push(chunk); } };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    let done = false;
    let detail = null;
    let hardKill = null;
    const finish = (code, signal) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(hardKill);
      resolve({ name: stage.name, ok: code === 0 && !detail, code, signal, detail, output: Buffer.concat(parts).toString('utf8').slice(-4000) });
    };
    const terminate = (reason) => {
      if (done || detail) return;
      detail = reason;
      // SIGTERM first so state writers can finish atomically, then SIGKILL the whole group.
      killGroup(child, 'SIGTERM');
      hardKill = setTimeout(() => killGroup(child, 'SIGKILL'), KILL_GRACE_MS);
    };
    const timer = setTimeout(() => terminate(reasonFor(timeoutMs, absoluteDeadline)), Math.max(1, Math.min(timeoutMs, absoluteDeadline - Date.now())));
    child.on('error', (error) => { detail = error.code || 'spawn-error'; finish(null, null); });
    child.on('close', (code, signal) => finish(code, signal));
    // The orchestrator exposes this so SIGTERM/SIGINT can stop the active group immediately.
    stage.onChild?.(() => terminate('cycle-interrupted'));
  });
}

function reasonFor(timeoutMs, absoluteDeadline) {
  return absoluteDeadline - Date.now() < timeoutMs ? 'cycle-deadline' : 'stage-timeout';
}

export async function runCycle({
  repo = root, node = process.execPath, flock = '/usr/bin/flock', run = runStage, begin = beginCycle,
  deadlineMs = Number(process.env.AIPHARM_HERMES_CYCLE_DEADLINE_MS) || DEFAULT_CYCLE_DEADLINE_MS,
  handleSignals = true,
  minStageMs = MIN_STAGE_MS,
} = {}) {
  const startedAt = new Date().toISOString();
  const budgetMs = Math.min(Math.max(1000, Number(deadlineMs) || DEFAULT_CYCLE_DEADLINE_MS), MAX_CYCLE_DEADLINE_MS);
  const absoluteDeadline = Date.now() + budgetMs;
  // The cycle owns the model budget: a fresh record per cycle, shared by every stage process.
  let budget = null;
  let budgetError = null;
  try { budget = await begin(); } catch (error) { budgetError = error?.reason || 'budget-begin-failed'; }
  const stages = [];
  let failed = false;
  let interrupted = null;
  let abortActive = null;
  const onSignal = (signal) => { interrupted ??= signal; abortActive?.(); };
  if (handleSignals) { process.once('SIGTERM', onSignal); process.once('SIGINT', onSignal); }
  try {
    for (const stage of STAGES) {
      if (interrupted) break;
      const remaining = absoluteDeadline - Date.now();
      if (remaining < minStageMs) {
        stages.push({ name: stage.name, ok: false, code: null, detail: 'cycle-deadline' });
        break;
      }
      // Per-stage cap bounded by what is actually left in the cycle.
      const timeoutMs = Math.min(STAGE_CAPS[stage.name] || 60 * 60 * 1000, remaining);
      const result = await run({ ...stage, onChild: (abort) => { abortActive = abort; } }, { repo, node, flock, timeoutMs, absoluteDeadline });
      abortActive = null;
      stages.push(result);
      if (!result.ok) {
        failed = true;
        if (stage.fatal) break;
      }
    }
  } finally {
    if (handleSignals) { process.removeListener('SIGTERM', onSignal); process.removeListener('SIGINT', onSignal); }
  }
  const fatal = stages.find((stage) => stage.name === 'foundation-loop' && !stage.ok);
  const deferred = stages.filter((stage) => stage.detail === 'cycle-deadline').length;
  // A stage that never got to run (deadline) and a non-fatal stage failure are degraded, not failed;
  // only the fatal foundation stage (or an explicit interruption) makes the whole cycle failed.
  const hardFailure = stages.some((stage) => !stage.ok && !stage.detail);
  return {
    version: 1,
    startedAt,
    finishedAt: new Date().toISOString(),
    deadlineMs: budgetMs,
    budget: budget ? { cycleId: budget.cycleId, max: budget.max, error: null } : { error: budgetError },
    stages: stages.map((stage) => ({ name: stage.name, ok: stage.ok, code: stage.code ?? null, ...(stage.detail ? { detail: stage.detail } : {}) })),
    ...(interrupted ? { interrupted } : {}),
    ...(deferred ? { deferredStages: deferred } : {}),
    status: fatal ? 'failed' : interrupted || deferred || hardFailure ? 'degraded' : 'completed',
  };
}

async function main() {
  const summary = await runCycle();
  // Machine summary only; per-stage output is dropped so document text and errors never reach a log
  // the Hermes job would deliver.
  console.log(JSON.stringify(summary));
  if (summary.interrupted) process.exitCode = summary.interrupted === 'SIGTERM' ? 143 : 130;
  else if (summary.status === 'failed') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error?.message || 'cycle failed'); process.exitCode = 1; });
}
