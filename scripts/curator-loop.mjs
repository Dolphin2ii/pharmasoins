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
export const QUEUE_TIMEOUT_MS = 1020000;
export const PREPARE_TIMEOUT_MS = 30000;
export const PUBLISH_TIMEOUT_MS = 120000;

async function command(script, args, root, timeout) {
  try {
    const { stdout } = await exec(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { cwd: root, timeout, maxBuffer: 8 * 1024 * 1024 });
    return { ok: true, data: JSON.parse(stdout) };
  } catch (error) {
    let data;
    try { data = JSON.parse(error.stdout); } catch { /* Never copy raw source output to the aggregate report. */ }
    return { ok: false, data };
  }
}

export async function curatorLoop({ root = ROOT, run = command } = {}) {
  const dir = path.join(root, 'data/discovery');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  // Share the foundation CLI lock as well as the services' flock.
  const lock = path.join(dir, 'loop.lock');
  const lockToken = await acquireLoopLock(lock);
  const report = {
    startedAt: new Date().toISOString(), automaticApproval: false, automaticPublication: true, shared: false,
    published: 0, reusedPublications: 0, blockedPublications: 0,
    maxDocuments: 4, reviewed: 0, newProposals: 0, existingProposals: 0,
    candidates: 0, emptyProposals: 0, prepared: 0, existingPackages: 0,
    errors: [], ok: false,
  };
  const save = async () => {
    const temporary = path.join(dir, `curator-loop-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, path.join(dir, 'last-curator-loop.json'));
    } finally { await fs.rm(temporary, { force: true }); }
  };
  const stage = async (script, args, timeout) => {
    try { return await run(script, args, root, timeout); }
    catch { return { ok: false }; }
  };
  try {
    await save();
    const queue = await stage('review-queue.mjs', ['--max=4', '--timeout-ms=120000'], QUEUE_TIMEOUT_MS);
    if (!Array.isArray(queue.data)) report.errors.push(queue.ok ? 'queue-result-invalid' : 'queue-failed');
    for (const item of Array.isArray(queue.data) ? queue.data : []) {
      if (item?.status === 'error') {
        report.errors.push('extraction-failed');
        await save();
        continue;
      }
      if (item?.status !== 'review-needed' || typeof item.slug !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(item.slug)
        || !Number.isSafeInteger(item.candidates) || item.candidates < 0 || item.candidates > 20) {
        report.errors.push('proposal-result-invalid');
        await save();
        continue;
      }
      report.reviewed++;
      report[item.idempotent === true ? 'existingProposals' : 'newProposals']++;
      report.candidates += item.candidates;
      if (item.candidates === 0) report.emptyProposals++;
      // Unchanged proposals were already prepared and reuse-checked; redoing it every cycle would re-download originals without new evidence.
      if (item.candidates > 0 && item.idempotent !== true) {
        // Preparation revalidates source hashes and quotes and never signs approvals.
        const prepared = await stage('prepare-review.mjs', ['--slug', item.slug], PREPARE_TIMEOUT_MS);
        if (!prepared.ok) report.errors.push('preparation-failed');
        else {
          report.prepared++;
          if (prepared.data?.idempotent === true) report.existingPackages++;
          const reuse = await stage('resolve-source-reuse.mjs', [item.slug, '--stage'], PUBLISH_TIMEOUT_MS);
          if (!reuse.ok) report.errors.push('reuse-resolution-failed');
          else if (reuse.data?.status === 'resolved') report.resolvedReuse = (report.resolvedReuse || 0) + 1;
          else if (reuse.data?.status !== 'blocked') report.errors.push('reuse-resolution-result-invalid');
        }
      }
      await save();
    }
    // Publication backlog progresses even when extraction fails or returns no new proposals.
    const backlog = await stage('publish-eligible.mjs', ['--batch', '--max=4'], 4 * PUBLISH_TIMEOUT_MS);
    if (!backlog.ok) report.errors.push('publication-backlog-failed');
    if (backlog.data && ['published', 'reused', 'blocked', 'failed'].every(key => Number.isSafeInteger(backlog.data[key]) && backlog.data[key] >= 0)) {
      report.published += backlog.data.published;
      report.reusedPublications += backlog.data.reused;
      report.blockedPublications += backlog.data.blocked;
      report.shared ||= backlog.data.published + backlog.data.reused > 0;
    } else report.errors.push('publication-backlog-result-invalid');
    const inventory = await stage('curation-backlog.mjs', [], PREPARE_TIMEOUT_MS);
    if (inventory.ok && inventory.data?.scope === 'local-receipt-backed-intake') report.backlog = inventory.data;
    else report.errors.push('backlog-inventory-failed');
    report.finishedAt = new Date().toISOString();
    report.ok = report.errors.length === 0;
    await save();
    return report;
  } finally { await releaseLoopLock(lock, lockToken); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length !== 2) throw new Error('Usage: curator-loop.mjs');
  curatorLoop().then(report => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  }).catch(() => { console.error('Curator loop failed; inspect private service status'); process.exitCode = 1; });
}
