#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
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
const DAY_MS = 24 * 60 * 60 * 1000;
// Expected acquisition/rights refusals are degraded; integrity/conversion/unknown failures stay critical.
const DEGRADABLE_REUSE = new Set([
  'source-changed',
  'source-unavailable',
  'original-invalid',
  'original-copy-prohibited',
  'permission-unverified',
  'privacy-screening-failed',
  'eligibility-state-mismatch',
]);
const RIGHTS_ELIGIBLE_HOSTS = new Set(['www.inesss.qc.ca', 'inesss.qc.ca', 'www.opq.org', 'opq.org']);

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

async function readBoundedOptional(file, maxBytes = 256 * 1024) {
  try {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maxBytes) return null;
      const buf = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < buf.length) {
        const { bytesRead } = await handle.read(buf, offset, buf.length - offset, null);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      return JSON.parse(buf.subarray(0, offset).toString('utf8'));
    } finally { await handle.close(); }
  } catch { return null; }
}

async function writeAtomic(file, obj) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, `${JSON.stringify(obj, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await fs.rename(tmp, file);
  } finally { await fs.rm(tmp, { force: true }); }
}

async function findPendingBacklogSlugs(inbox, alreadyProcessed, reuseMax) {
  if (!Number.isInteger(reuseMax) || reuseMax <= 0) return [];
  let entries;
  try { entries = await fs.readdir(inbox, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }

  const now = Date.now();
  const candidates = [];
  let scanned = 0;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || alreadyProcessed.has(entry.name)) continue;
    if (!/^(?:official|pl67)-[a-zA-Z0-9_-]+$/.test(entry.name)) continue;
    if (++scanned > 1000) break;
    const dir = path.join(inbox, entry.name);
    try { if (!(await fs.lstat(dir)).isDirectory()) continue; } catch { continue; }
    try { await fs.lstat(path.join(dir, 'publication-eligibility.json')); continue; } catch (e) { if (e.code !== 'ENOENT') continue; }

    const receipt = await readBoundedOptional(path.join(dir, 'intake.receipt.json'), 16384);
    if (receipt?.contextGraphId !== 'aipharmagent' || receipt.shared !== false) continue;

    const source = await readBoundedOptional(path.join(dir, `${entry.name}.jsonld`), 512 * 1024);
    const first = Array.isArray(source?.['@graph']) ? source['@graph'][0] : null;
    const rawUrl = typeof first?.sourceDocument === 'string' ? first.sourceDocument : first?.sourceDocument?.['@id'];
    let url;
    try { url = new URL(rawUrl); } catch { continue; }
    if (!RIGHTS_ELIGIBLE_HOSTS.has(url.hostname)) continue;
    if (!url.pathname.toLowerCase().endsWith('.pdf')) continue;

    let files;
    try { files = await fs.readdir(dir); } catch { continue; }
    const propName = files.find((f) => /^curator-[a-f0-9]{64}\.proposal\.json$/.test(f));
    if (!propName) continue;
    const prop = await readBoundedOptional(path.join(dir, propName), 256 * 1024);
    if (prop?.status !== 'review-needed' || prop?.needsHumanReview !== true || !Array.isArray(prop?.result?.candidates) || prop.result.candidates.length === 0) continue;

    const attempt = await readBoundedOptional(path.join(dir, 'reuse.attempt.json'), 16384);
    if (attempt && Number.isFinite(attempt.nextAttemptAt) && attempt.nextAttemptAt > now) continue;
    candidates.push({ slug: entry.name, attempts: Number.isSafeInteger(attempt?.attempts) ? attempt.attempts : 0 });
  }
  candidates.sort((a, b) => a.attempts - b.attempts || a.slug.localeCompare(b.slug));
  return candidates.slice(0, reuseMax);
}

export async function curatorLoop({ root = ROOT, run = command, reuseMax } = {}) {
  if (reuseMax === undefined) {
    const envVal = Number(process.env.AIPHARM_CURATOR_REUSE_MAX);
    reuseMax = Number.isInteger(envVal) && envVal >= 0 && envVal <= 25 ? envVal : 4;
  }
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
  const handleReuseOutcome = async (slug, reuse, attemptFile, prevAttempts = 0) => {
    if (!reuse.ok) {
      const category = typeof reuse.data?.category === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(reuse.data.category) ? reuse.data.category : '';
      if (attemptFile) {
        const now = Date.now();
        const delay = Math.min(7 * DAY_MS, (2 ** Math.min(prevAttempts, 3)) * DAY_MS);
        await writeAtomic(attemptFile, {
          status: 'deferred',
          category: category || 'reuse-resolution-failed',
          attempts: prevAttempts + 1,
          lastAttemptAt: now,
          nextAttemptAt: now + delay,
        }).catch(() => {});
      }
      if (category && DEGRADABLE_REUSE.has(category)) {
        report.reuseRefusals = (report.reuseRefusals || 0) + 1;
        report.reuseRefusalCategories = [...new Set([...(report.reuseRefusalCategories || []), category])].sort();
      } else {
        report.errors.push(`reuse-resolution-failed${category ? `:${category}` : ''}`);
      }
    } else if (reuse.data?.status === 'resolved') {
      report.resolvedReuse = (report.resolvedReuse || 0) + 1;
      if (attemptFile) await fs.rm(attemptFile, { force: true }).catch(() => {});
    } else if (reuse.data?.status === 'blocked') {
      if (attemptFile) {
        const now = Date.now();
        await writeAtomic(attemptFile, {
          status: 'blocked',
          category: 'no-exact-grant',
          attempts: prevAttempts + 1,
          lastAttemptAt: now,
          nextAttemptAt: now + 7 * DAY_MS,
        }).catch(() => {});
      }
    } else {
      report.errors.push('reuse-resolution-result-invalid');
    }
  };
  try {
    await save();
    const processedSlugs = new Set();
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
      // Unchanged proposals from review-queue skip duplicate work here; pending INESSS/OPQ rights
      // catch-up runs in the bounded backlog pass below.
      if (item.candidates > 0 && item.idempotent !== true) {
        processedSlugs.add(item.slug);
        const prepared = await stage('prepare-review.mjs', ['--slug', item.slug], PREPARE_TIMEOUT_MS);
        if (!prepared.ok) report.errors.push('preparation-failed');
        else {
          report.prepared++;
          if (prepared.data?.idempotent === true) report.existingPackages++;
          const reuse = await stage('resolve-source-reuse.mjs', [item.slug, '--stage'], PUBLISH_TIMEOUT_MS);
          await handleReuseOutcome(item.slug, reuse, null, 0);
        }
      }
      await save();
    }

    // Bounded backlog rights-resolution catch-up for existing positive INESSS/OPQ proposals.
    const inboxDir = path.join(root, 'inbox');
    const pendingBacklog = await findPendingBacklogSlugs(inboxDir, processedSlugs, reuseMax);
    for (const pending of pendingBacklog) {
      const prepared = await stage('prepare-review.mjs', ['--slug', pending.slug], PREPARE_TIMEOUT_MS);
      if (!prepared.ok) {
        report.errors.push('preparation-failed');
        await save();
        continue;
      }
      report.prepared++;
      if (prepared.data?.idempotent === true) report.existingPackages++;
      const reuse = await stage('resolve-source-reuse.mjs', [pending.slug, '--stage'], PUBLISH_TIMEOUT_MS);
      await handleReuseOutcome(pending.slug, reuse, path.join(inboxDir, pending.slug, 'reuse.attempt.json'), pending.attempts);
      await save();
    }

    // Publication backlog progresses even when extraction fails or returns no new proposals.
    const batchMax = Math.max(4, reuseMax);
    const backlog = await stage('publish-eligible.mjs', ['--batch', `--max=${batchMax}`], 4 * PUBLISH_TIMEOUT_MS);
    if (!backlog.ok) {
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
  let reuseMax;
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--reuse-max=')) {
      const val = Number(arg.slice(12));
      if (!Number.isInteger(val) || val < 0 || val > 25) throw new Error('Invalid --reuse-max (0..25)');
      reuseMax = val;
    } else {
      throw new Error('Usage: curator-loop.mjs [--reuse-max=N]');
    }
  }
  curatorLoop({ reuseMax }).then(report => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  }).catch(() => { console.error('Curator loop failed; inspect private service status'); process.exitCode = 1; });
}
