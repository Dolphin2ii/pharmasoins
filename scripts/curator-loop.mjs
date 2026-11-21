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
// Expected acquisition/rights refusals are degraded; integrity/conversion/unknown failures stay critical.
const DEGRADABLE_REUSE = new Set(['source-changed', 'source-unavailable', 'original-invalid', 'original-copy-prohibited', 'permission-unverified', 'privacy-screening-failed']);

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
      if (item?.status === 'retry-deferred') {
        // Backoff after a transient extraction outage is normal operation, not an invalid result.
        report.extractionDeferred = (report.extractionDeferred || 0) + 1;
        await save();
        continue;
      }
      if (item?.status === 'quarantined') {
        // Two rejected proposals for one document need a human/prompt change; say so precisely.
        report.extractionQuarantined = (report.extractionQuarantined || 0) + 1;
        report.errors.push('extraction-quarantined');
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
          if (!reuse.ok) {
            const category = typeof reuse.data?.category === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(reuse.data.category) ? reuse.data.category : '';
            if (category && DEGRADABLE_REUSE.has(category)) {
              report.reuseRefusals = (report.reuseRefusals || 0) + 1;
              report.reuseRefusalCategories = [...new Set([...(report.reuseRefusalCategories || []), category])].sort();
            } else {
              report.errors.push(`reuse-resolution-failed${category ? `:${category}` : ''}`);
            }
          }
          else if (reuse.data?.status === 'resolved') report.resolvedReuse = (report.resolvedReuse || 0) + 1;
          else if (reuse.data?.status !== 'blocked') report.errors.push('reuse-resolution-result-invalid');
        }
      }
      await save();
    }
    // Publication backlog progresses even when extraction fails or returns no new proposals.
    const backlog = await stage('publish-eligible.mjs', ['--batch', '--max=4'], 4 * PUBLISH_TIMEOUT_MS);
    if (!backlog.ok) {
      // Prefer precise sanitized categories over one opaque failure when the batch reported them.
      const categories = Array.isArray(backlog.data?.failures)
        ? [...new Set(backlog.data.failures.map(item => item?.category).filter(category => typeof category === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(category)))].sort()
        : [];
      const unresolved = Array.isArray(backlog.data?.unresolvedFailureCategories)
        ? [...new Set(backlog.data.unresolvedFailureCategories.filter(category => typeof category === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(category)))].sort()
        : [];
      if (categories.length) report.errors.push(...categories.map(category => `publication-failed:${category}`));
      if (unresolved.length) {
        report.errors.push(...unresolved.map(category => `publication-unresolved-failed:${category}`));
        report.publicationUnresolvedFailures = unresolved;
      }
      if (!categories.length && !unresolved.length) report.errors.push('publication-backlog-failed');
      if (Array.isArray(backlog.data?.failures)) report.publicationFailures = backlog.data.failures;
    }
    if (backlog.data && ['published', 'reused', 'blocked', 'failed'].every(key => Number.isSafeInteger(backlog.data[key]) && backlog.data[key] >= 0)) {
      report.published += backlog.data.published;
      report.reusedPublications += backlog.data.reused;
      report.blockedPublications += backlog.data.blocked;
      if (Number.isSafeInteger(backlog.data.integrityBlocks) && backlog.data.integrityBlocks >= 0) report.blockedIntegrity = (report.blockedIntegrity || 0) + backlog.data.integrityBlocks;
      if (Number.isSafeInteger(backlog.data.deferred) && backlog.data.deferred >= 0) report.deferredPublications = backlog.data.deferred;
      if (Number.isSafeInteger(backlog.data.attention) && backlog.data.attention >= 0) report.publicationAttention = backlog.data.attention;
      if (Number.isSafeInteger(backlog.data.unresolvedFailed) && backlog.data.unresolvedFailed >= 0) report.unresolvedPublications = backlog.data.unresolvedFailed;
      // Already-quarantined hard deferrals are reported, never retried silently and never promoted.
      if (Number.isSafeInteger(backlog.data.quarantined) && backlog.data.quarantined >= 0) {
        report.quarantinedPublications = backlog.data.quarantined;
        if (Array.isArray(backlog.data.quarantinedCategories)) report.quarantinedCategories = backlog.data.quarantinedCategories;
      }
      report.shared ||= backlog.data.published + backlog.data.reused > 0;
    } else report.errors.push('publication-backlog-result-invalid');
    const inventory = await stage('curation-backlog.mjs', [], PREPARE_TIMEOUT_MS);
    if (inventory.ok && inventory.data?.scope === 'local-receipt-backed-intake') report.backlog = inventory.data;
    else report.errors.push('backlog-inventory-failed');
    report.finishedAt = new Date().toISOString();
    // Known legacy integrity gaps stay fail-closed and visible. A cycle that actually hits one is
    // not healthy; a cycle that only defers known gaps reports deferred-attention without polling them.
    report.ok = report.errors.length === 0 && (report.blockedIntegrity || 0) === 0;
    report.status = report.errors.length ? 'failed'
      : (report.blockedIntegrity || 0) > 0 ? 'attention-required'
        : (report.publicationAttention || 0) > 0 || (report.quarantinedPublications || 0) > 0 ? 'deferred-attention'
          : (report.reuseRefusals || 0) > 0 ? 'degraded' : 'ok';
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
