#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { acquireLoopLock, releaseLoopLock } from './loop-lock.mjs';
const exec = promisify(execFile);
const ROOT = fileURLToPath(new URL('../', import.meta.url));

// The cycle deadline (set by foundation-cycle, which is what the scheduler actually runs) wins over
// these caps: a stage never starts with less than the minimum useful time and never runs past it.
export const MIN_STAGE_MS = 15000;
export function stageDeadlineMs() {
  return Number(process.env.AIPHARM_CYCLE_DEADLINE_MS) || 0;
}
export function stageTimeoutMs(script, now = Date.now()) {
  // Two documents may each need two 120-second curator attempts, plus CLI startup.
  const cap = script === 'collect.mjs' ? 900000 : script === 'review-queue.mjs' ? 540000 : 360000;
  const deadline = stageDeadlineMs();
  return deadline ? Math.min(cap, Math.max(5000, deadline - now - 5000)) : cap;
}
// Hand each child the tightest deadline it must obey: an already-shorter inherited stage/cycle
// deadline is never loosened, and the child refuses before the parent's SIGKILL (which cannot settle
// a leaked document reservation). collect.mjs passes it on to hermes-convert.mjs.
export function stageDeadline(script, now = Date.now()) {
  return Math.min(...[Number(process.env.AIPHARM_CYCLE_DEADLINE_MS) || 0, Number(process.env.AIPHARM_STAGE_DEADLINE_MS) || 0, now + stageTimeoutMs(script, now)].filter(Boolean));
}

async function command(script, args, root) {
  try {
    const { stdout } = await exec(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { cwd: root, timeout: stageTimeoutMs(script), maxBuffer: 8 * 1024 * 1024, env: { ...process.env, AIPHARM_STAGE_DEADLINE_MS: String(stageDeadline(script)) } });
    return { ok: true, data: JSON.parse(stdout) };
  } catch (error) {
    let data;
    try { data = JSON.parse(error.stdout); } catch { /* Keep failure bounded and private; never echo subprocess output. */ }
    return { ok: false, data, error: error.killed ? 'Stage timed out' : 'Stage failed; inspect private journal and stage report' };
  }
}

export async function foundationLoop({ root = ROOT, run = command, dryRun = false } = {}) {
  const dir = path.join(root, 'data/discovery');
  const report = { startedAt: new Date().toISOString(), dryRun, automaticApproval: false, automaticPublication: true, stages: [] };
  if (dryRun) return { ...report, planned: ['discovery-feedback --curator', 'collect adaptive targets', 'review-queue', 'prepare-review', 'publish-eligible', 'promote-approved', 'refresh coverage feedback'] };
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = path.join(dir, 'loop.lock');
  const lockToken = await acquireLoopLock(lock);
  // Only known source/acquisition refusals stay visible as degraded stages; integrity and unknown
  // failures remain critical. Legacy publication attention is handled by the curator batch, not waived here.
  const DEGRADABLE_SOURCE_ERRORS = new Set(['source-changed', 'source-unavailable', 'original-invalid', 'original-copy-prohibited', 'permission-unverified', 'privacy-screening-failed']);
  const stage = async (name, args = []) => {
    const deadline = stageDeadlineMs();
    if (deadline && deadline - Date.now() < MIN_STAGE_MS) {
      // Deferred, not failed: the cycle ran out of wall clock; nothing was fetched for this stage.
      const entry = { name, ok: false, deferred: true, error: 'cycle-deadline' };
      report.stages.push(entry);
      return entry;
    }
    let result;
    try { result = await run(`${name}.mjs`, args, root); }
    catch { result = { ok: false, error: 'Stage execution failed' }; }
    const entry = { name, ...result };
    const category = result.data?.category;
    // Resolver refusals are expected; the same category from another stage (for example a publisher
    // hard failure) is not, so category-based degradation is restricted to resolve-source-reuse.
    if (result.data?.status === 'degraded'
      || (name === 'resolve-source-reuse' && !result.ok && typeof category === 'string' && DEGRADABLE_SOURCE_ERRORS.has(category))) entry.degraded = true;
    report.stages.push(entry);
    return result;
  };
  try {
    const discovery = await stage('discovery-feedback', ['--curator']);
    if (discovery.ok) await stage('collect', ['--config', path.join(dir, 'targets.json'), '--limit=10', '--max-pages=40']);
    else report.stages.push({ name: 'collect', ok: false, skipped: 'No validated discovery configuration' });
    const curated = await stage('review-queue', ['--max=2']);
    // Even partial extraction runs may contain valid proposals; invalid proposals still fail preparation.
    for (const item of Array.isArray(curated.data) ? curated.data : []) {
      if (item.status === 'review-needed' && item.candidates !== 0 && item.idempotent !== true && /^[a-z0-9][a-z0-9-]{0,150}$/.test(item.slug)) {
        const prepared = await stage('prepare-review', ['--slug', item.slug]);
        if (prepared.ok) {
          await stage('resolve-source-reuse', [item.slug, '--stage']);
          await stage('publish-eligible', ['--slug', item.slug]);
        }
      }
    }
    await stage('promote-approved', ['--limit=5']);
    await stage('discovery-feedback');
    report.finishedAt = new Date().toISOString();
    const temporary = path.join(dir, `loop-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, path.join(dir, 'last-loop.json'));
    } finally { await fs.rm(temporary, { force: true }); }
    return report;
  } finally { await releaseLoopLock(lock, lockToken); }
}
export function foundationExitFailure(report) {
  return report.stages.some(stage => !stage.ok && stage.degraded !== true && stage.deferred !== true);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--dry-run')) throw new Error('Usage: foundation-loop.mjs [--dry-run]');
  foundationLoop({ dryRun: args.includes('--dry-run') }).then(report => {
    console.log(JSON.stringify(report, null, 2));
    if (foundationExitFailure(report)) process.exitCode = 1;
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
