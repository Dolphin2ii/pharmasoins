import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { INTAKE_PHI } from './curate.mjs';

export const RIGHTS_MANIFEST_VERSION = 1;
export const ALLOWED_MANIFEST_HOSTS = new Set(['www.inesss.qc.ca', 'inesss.qc.ca', 'www.opq.org', 'opq.org']);
export const ALLOWED_POLICIES = new Set([
  'OPQ-partial-reproduction',
  'INESSS-attribution',
  'INESSS-noncommercial-attribution',
]);
export const ALLOWED_ACQUISITION_SCOPES = new Set(['public-evidence-inspection', 'public-evidence-and-archival']);
export const ALLOWED_REUSE_SCOPES = new Set(['public-evidence-excerpts-and-derived-claims']);
export const FORBIDDEN_INBOX_FILENAMES = new Set([
  'publication-eligibility.json',
  'publication-accounting.json',
  'intake.receipt.json',
]);

const ALLOWED_MANIFEST_KEYS = new Set([
  'version',
  'publicSourceId',
  'originalSha256',
  'sourceUrl',
  'grantEvidenceLocator',
  'grantEvidenceHash',
  'licensingUrl',
  'conditionsUrl',
  'permittedAcquisitionScope',
  'permittedReuseScope',
  'policy',
  'attribution',
  'noncommercialScope',
  'reviewedAt',
  'expiresAt',
  'recheckAt',
  'unresolvedRestrictions',
  'acquisitionPermitted',
  'reusePermitted',
  'reviewerProvenance',
]);

const PUBLIC_ID = /^(?:official-[a-f0-9]{24}|(?:official|pl67)-[a-z0-9-]{1,14}-[a-f0-9]{64})(?:-part[0-9]{1,3}of[0-9]{1,3})?$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const ROTATION_HOSTS = ['www.inesss.qc.ca', 'www.opq.org'];
const PLACEHOLDER_REVIEWER = /\b(?:auto|automatic|agent|ai|llm|bot|placeholder|system|unknown|tbd|none|n\/a)\b/i;
const VALID_PRIOR_STATUSES = new Set(['failed', 'refused', 'deferred', 'running', 'quarantined', 'privacy-blocked']);
const HOLD_STATUSES = new Set(['quarantined', 'privacy-blocked']);
const MAX_PROSE_LEN = 1000;
const MAX_CANDIDATES = 1000;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function canonicalHttpsUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2000 || /[\s\u0000-\u001f\u007f<>\\]/.test(value)) {
    return null;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const authority = value.match(/^https:\/\/([^/]+)/)?.[1];
  const host = url.hostname;
  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.port
    || url.search
    || url.hash
    || authority !== host
    || !host.includes('.')
    || isIP(host.replace(/^\[|\]$/g, '')) !== 0
    || url.href !== value
    || url.pathname.includes('*')
    || url.pathname.includes('..')
    || /(?:^|\.)(?:localhost|local|internal|lan|home)\.?$/i.test(host)
  ) {
    return null;
  }
  return url;
}

function scanObjectForPhiAndBounds(value, seen = new Set()) {
  const result = { phi: false, oversized: false, invalidControl: false };
  const walk = (node) => {
    if (result.phi) return;
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(node)) {
        result.invalidControl = true;
      }
      if (node.length > MAX_PROSE_LEN) result.oversized = true;
      if (INTAKE_PHI.test(node)) result.phi = true;
      return;
    }
    if (typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);
    const entries = Array.isArray(node) ? node.map((v, i) => [String(i), v]) : Object.entries(node);
    for (const [key, item] of entries) {
      if (INTAKE_PHI.test(key)) {
        result.phi = true;
        return;
      }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(key)) {
        result.invalidControl = true;
      }
      walk(item);
      if (result.phi) return;
    }
  };
  walk(value);
  return result;
}

export function validateRightsManifest(
  manifest,
  { now = Date.now(), expectedSourceUrl, expectedOriginalSha256 } = {},
) {
  const reasons = [];
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('now must be a non-negative safe integer');
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { valid: false, acquisitionPermitted: false, reusePermitted: false, manifestHash: null, reasons: ['manifest-invalid'] };
  }

  const scan = scanObjectForPhiAndBounds(manifest);
  if (scan.phi) {
    return { valid: false, acquisitionPermitted: false, reusePermitted: false, manifestHash: null, reasons: ['privacy-refusal'] };
  }
  if (scan.invalidControl || scan.oversized) {
    reasons.push('manifest-prose-or-control-char-refused');
  }

  // Reject automatic exception switches, wildcard switches, or unknown top-level fields.
  if (
    manifest.fairDealingGranted !== undefined
    || manifest.wholeHostGranted !== undefined
    || manifest.policy === 'fair-dealing-granted'
  ) {
    reasons.push('forbidden-automatic-exception-or-wildcard');
  }
  for (const key of Object.keys(manifest)) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) {
      reasons.push('unknown-manifest-field');
      break;
    }
  }

  if (manifest.version !== RIGHTS_MANIFEST_VERSION) reasons.push('invalid-version');
  if (typeof manifest.publicSourceId !== 'string' || !PUBLIC_ID.test(manifest.publicSourceId)) {
    reasons.push('invalid-public-source-id');
  }
  if (typeof manifest.originalSha256 !== 'string' || !SHA256_HEX.test(manifest.originalSha256)) {
    reasons.push('invalid-original-sha256');
  }
  if (expectedOriginalSha256 && manifest.originalSha256 !== expectedOriginalSha256) {
    reasons.push('original-sha256-mismatch');
  }

  const sourceUrl = canonicalHttpsUrl(manifest.sourceUrl);
  if (!sourceUrl || !ALLOWED_MANIFEST_HOSTS.has(sourceUrl.hostname) || sourceUrl.pathname.length <= 1) {
    reasons.push('unsupported-source-url');
  } else if (expectedSourceUrl && sourceUrl.href !== expectedSourceUrl) {
    reasons.push('source-url-mismatch');
  }

  const baseHost = sourceUrl ? sourceUrl.hostname.replace(/^www\./, '') : null;
  const licensingUrl = canonicalHttpsUrl(manifest.licensingUrl);
  const conditionsUrl = canonicalHttpsUrl(manifest.conditionsUrl);
  if (
    !licensingUrl
    || !ALLOWED_MANIFEST_HOSTS.has(licensingUrl.hostname)
    || (baseHost && licensingUrl.hostname.replace(/^www\./, '') !== baseHost)
  ) {
    reasons.push('invalid-licensing-url');
  }
  if (
    !conditionsUrl
    || !ALLOWED_MANIFEST_HOSTS.has(conditionsUrl.hostname)
    || (baseHost && conditionsUrl.hostname.replace(/^www\./, '') !== baseHost)
  ) {
    reasons.push('invalid-conditions-url');
  }

  if (typeof manifest.grantEvidenceLocator !== 'string' || !manifest.grantEvidenceLocator.trim()) {
    reasons.push('missing-grant-evidence-locator');
  }
  if (typeof manifest.grantEvidenceHash !== 'string' || !SHA256_HEX.test(manifest.grantEvidenceHash)) {
    reasons.push('invalid-grant-evidence-hash');
  }

  if (typeof manifest.policy !== 'string' || !ALLOWED_POLICIES.has(manifest.policy)) {
    reasons.push('unsupported-policy');
  } else if (baseHost) {
    if (manifest.policy.startsWith('OPQ-') && baseHost !== 'opq.org') reasons.push('policy-host-mismatch');
    if (manifest.policy.startsWith('INESSS-') && baseHost !== 'inesss.qc.ca') reasons.push('policy-host-mismatch');
  }

  if (typeof manifest.attribution !== 'string' || !manifest.attribution.trim()) {
    reasons.push('missing-attribution');
  }
  if (typeof manifest.noncommercialScope !== 'boolean') {
    reasons.push('noncommercial-scope-required');
  } else if (manifest.policy === 'INESSS-noncommercial-attribution' && manifest.noncommercialScope !== true) {
    reasons.push('noncommercial-obligation-violated');
  }

  if (typeof manifest.acquisitionPermitted !== 'boolean' || typeof manifest.reusePermitted !== 'boolean') {
    reasons.push('permission-flags-must-be-boolean');
  }
  if (!ALLOWED_ACQUISITION_SCOPES.has(manifest.permittedAcquisitionScope)) {
    reasons.push('unsupported-acquisition-scope');
  }
  if (!ALLOWED_REUSE_SCOPES.has(manifest.permittedReuseScope)) {
    reasons.push('unsupported-reuse-scope');
  }

  const reviewedMs = typeof manifest.reviewedAt === 'string' ? Date.parse(manifest.reviewedAt) : NaN;
  const expiresMs = typeof manifest.expiresAt === 'string' ? Date.parse(manifest.expiresAt) : NaN;
  const recheckMs = typeof manifest.recheckAt === 'string' ? Date.parse(manifest.recheckAt) : NaN;
  if (!Number.isFinite(reviewedMs) || reviewedMs > now) reasons.push('invalid-reviewed-at');
  if (!Number.isFinite(expiresMs) || expiresMs <= now) reasons.push('manifest-expired');
  if (!Number.isFinite(recheckMs) || recheckMs <= now) reasons.push('manifest-recheck-due');
  if (Number.isFinite(reviewedMs) && Number.isFinite(expiresMs) && expiresMs <= reviewedMs) {
    reasons.push('expiry-before-review');
  }

  if (!Array.isArray(manifest.unresolvedRestrictions) || manifest.unresolvedRestrictions.some((r) => typeof r !== 'string' || !r.trim())) {
    reasons.push('invalid-unresolved-restrictions');
  }

  const needsReviewer = manifest.acquisitionPermitted === true || manifest.reusePermitted === true;
  if (manifest.reviewerProvenance === undefined) {
    if (needsReviewer) reasons.push('missing-reviewer-provenance');
  } else {
    const rp = manifest.reviewerProvenance;
    if (
      !rp || typeof rp !== 'object' || Array.isArray(rp)
      || typeof rp.reviewerId !== 'string' || !rp.reviewerId.trim()
      || PLACEHOLDER_REVIEWER.test(rp.reviewerId.trim())
      || rp.kind !== 'human-reviewed'
    ) {
      reasons.push('invalid-reviewer-provenance');
    }
  }

  const uniqueReasons = [...new Set(reasons)];
  const valid = uniqueReasons.length === 0;
  const hasUnresolved = Array.isArray(manifest.unresolvedRestrictions) && manifest.unresolvedRestrictions.length > 0;
  const acquisitionPermitted = valid && manifest.acquisitionPermitted === true && !hasUnresolved;
  const reusePermitted = valid && manifest.reusePermitted === true && !hasUnresolved;

  return {
    valid,
    acquisitionPermitted,
    reusePermitted,
    hasUnresolvedRestrictions: hasUnresolved,
    manifestHash: valid ? sha256(JSON.stringify(manifest)) : null,
    reasons: uniqueReasons,
  };
}

async function ensurePrivateDirectory(dirPath) {
  const resolved = path.resolve(dirPath);
  const parsed = path.parse(resolved);
  const parts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error('Directory symlink or non-directory refused');
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await fs.mkdir(current, { mode: 0o700 });
    }
  }
  await fs.chmod(resolved, 0o700).catch(() => {});
  return resolved;
}

function normalizePathForCompare(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function isSameOrInside(target, base) {
  const normTarget = normalizePathForCompare(target);
  const normBase = normalizePathForCompare(base);
  return normTarget === normBase || normTarget.startsWith(`${normBase}${path.sep}`);
}

export async function writePrivateRightsManifest({
  outputDir,
  inboxDir = process.env.AIPHARM_INBOX || path.resolve('inbox'),
  manifest,
  now = Date.now(),
} = {}) {
  if (typeof outputDir !== 'string' || !outputDir.trim()) throw new Error('outputDir is required');
  const resolvedOut = path.resolve(outputDir);
  const resolvedInbox = path.resolve(inboxDir);
  const realInbox = await fs.realpath(resolvedInbox).catch(() => resolvedInbox);
  const outSegments = resolvedOut.split(path.sep).filter(Boolean).map((s) => s.toLowerCase());
  if (
    isSameOrInside(resolvedOut, resolvedInbox)
    || isSameOrInside(resolvedOut, realInbox)
    || outSegments.includes('inbox')
  ) {
    throw new Error('Private rights manifests must never be written inside the live inbox');
  }

  const validation = validateRightsManifest(manifest, { now });
  if (!validation.valid) {
    throw new Error(`Invalid rights manifest (${validation.reasons.join(', ')})`);
  }

  const safeOut = await ensurePrivateDirectory(resolvedOut);
  const realOut = await fs.realpath(safeOut).catch(() => safeOut);
  if (isSameOrInside(realOut, resolvedInbox) || isSameOrInside(realOut, realInbox)) {
    throw new Error('Private rights manifests must never be written inside the live inbox');
  }

  const filename = `${manifest.publicSourceId}.rights-manifest.json`;
  if (FORBIDDEN_INBOX_FILENAMES.has(filename)) {
    throw new Error('Forbidden manifest filename');
  }
  const target = path.join(safeOut, filename);
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;

  try {
    await fs.writeFile(target, serialized, { mode: 0o600, flag: 'wx' });
    return { written: true, idempotent: false, path: target, manifestHash: validation.manifestHash };
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const statBefore = await fs.lstat(target);
    if (statBefore.isSymbolicLink() || !statBefore.isFile() || statBefore.size > 256 * 1024) {
      throw new Error('Existing manifest file invalid or symlinked');
    }
    const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 256 * 1024) throw new Error('Existing manifest file invalid');
      const existing = await handle.readFile('utf8');
      if (existing === serialized) {
        return { written: false, idempotent: true, path: target, manifestHash: validation.manifestHash };
      }
      throw new Error('Write-once rights manifest conflict; refusing to overwrite existing manifest');
    } finally {
      await handle.close();
    }
  }
}

export function attemptBudgetKey({ publicSourceId, sourceHash, proposalHash, policyVersion }) {
  if (typeof publicSourceId !== 'string' || !PUBLIC_ID.test(publicSourceId)) throw new Error('Invalid publicSourceId');
  if (typeof sourceHash !== 'string' || !SHA256_HEX.test(sourceHash)) throw new Error('Invalid sourceHash');
  if (typeof proposalHash !== 'string' || !SHA256_HEX.test(proposalHash)) throw new Error('Invalid proposalHash');
  if (typeof policyVersion !== 'string' || !policyVersion.trim()) throw new Error('Invalid policyVersion');
  return sha256(`${publicSourceId}:${sourceHash}:${proposalHash}:${policyVersion}`);
}

function crossVersionHoldReason(attemptState, publicSourceId) {
  if (attemptState.sourceHolds && Object.hasOwn(attemptState.sourceHolds, publicSourceId)) {
    const reason = attemptState.sourceHolds[publicSourceId];
    if (reason === 'privacy-blocked' || reason === 'quarantined') return reason;
    return 'quarantined';
  }
  if (Array.isArray(attemptState.privacyBlocked) && attemptState.privacyBlocked.includes(publicSourceId)) {
    return 'privacy-blocked';
  }
  if (Array.isArray(attemptState.quarantined) && attemptState.quarantined.includes(publicSourceId)) {
    return 'quarantined';
  }
  if (attemptState.entries && typeof attemptState.entries === 'object') {
    for (const entry of Object.values(attemptState.entries)) {
      if (
        entry && typeof entry === 'object'
        && entry.publicSourceId === publicSourceId
        && HOLD_STATUSES.has(entry.status)
      ) {
        return entry.status;
      }
    }
  }
  return null;
}

// Pure bounded rights-work selector separate from extraction idempotence.
export function selectRightsWorkBatch({
  candidates = [],
  attemptState = {},
  policyVersion = 'rights-manifest/v1',
  now = Date.now(),
  limit = 4,
} = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('now must be a non-negative safe integer');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 4) throw new Error('limit must be 1..4');
  if (!Array.isArray(candidates)) throw new Error('candidates must be an array');
  if (candidates.length > MAX_CANDIDATES) throw new Error(`Too many candidates (max ${MAX_CANDIDATES})`);
  if (!attemptState || typeof attemptState !== 'object' || Array.isArray(attemptState)) {
    throw new Error('attemptState must be an object');
  }

  const seenIds = new Set();
  const eligible = [];
  const excluded = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      excluded.push({ publicSourceId: null, reason: 'invalid-candidate' });
      continue;
    }
    if (
      typeof candidate.publicSourceId !== 'string'
      || !PUBLIC_ID.test(candidate.publicSourceId)
      || typeof candidate.sourceHash !== 'string'
      || !SHA256_HEX.test(candidate.sourceHash)
      || typeof candidate.proposalHash !== 'string'
      || !SHA256_HEX.test(candidate.proposalHash)
      || typeof candidate.sourceHost !== 'string'
      || !ROTATION_HOSTS.includes(candidate.sourceHost)
    ) {
      excluded.push({ publicSourceId: null, reason: 'invalid-candidate' });
      continue;
    }
    if (seenIds.has(candidate.publicSourceId)) {
      throw new Error('Duplicate candidate publicSourceId');
    }
    seenIds.add(candidate.publicSourceId);

    const holdReason = crossVersionHoldReason(attemptState, candidate.publicSourceId);
    if (candidate.quarantined === true || candidate.privacyBlocked === true || candidate.missingAccounting === true || holdReason) {
      excluded.push({
        publicSourceId: candidate.publicSourceId,
        reason: holdReason || (candidate.privacyBlocked ? 'privacy-blocked' : candidate.quarantined ? 'quarantined' : 'missing-accounting'),
      });
      continue;
    }

    const sourceTotals = attemptState.sourceTotals;
    let sourceTotalAttempts = 0;
    if (sourceTotals !== undefined) {
      if (!sourceTotals || typeof sourceTotals !== 'object' || Array.isArray(sourceTotals)) {
        throw new Error('Invalid attemptState.sourceTotals');
      }
      if (Object.hasOwn(sourceTotals, candidate.publicSourceId)) {
        const rawTotal = sourceTotals[candidate.publicSourceId];
        if (!Number.isSafeInteger(rawTotal) || rawTotal < 0) {
          excluded.push({ publicSourceId: candidate.publicSourceId, reason: 'unknown-attempt-state' });
          continue;
        }
        sourceTotalAttempts = rawTotal;
      }
    }

    const maxTotalAttempts = candidate.maxTotalAttempts === undefined ? 8 : candidate.maxTotalAttempts;
    if (!Number.isSafeInteger(maxTotalAttempts) || maxTotalAttempts < 1 || maxTotalAttempts > 8) {
      excluded.push({ publicSourceId: candidate.publicSourceId, reason: 'invalid-candidate' });
      continue;
    }
    if (sourceTotalAttempts >= maxTotalAttempts) {
      excluded.push({ publicSourceId: candidate.publicSourceId, reason: 'source-budget-exhausted' });
      continue;
    }

    const key = attemptBudgetKey({
      publicSourceId: candidate.publicSourceId,
      sourceHash: candidate.sourceHash,
      proposalHash: candidate.proposalHash,
      policyVersion,
    });
    const entries = attemptState.entries;
    const hasPrior = Boolean(entries && typeof entries === 'object' && Object.hasOwn(entries, key));
    const prior = hasPrior ? entries[key] : undefined;
    if (hasPrior) {
      if (
        !prior || typeof prior !== 'object' || Array.isArray(prior)
        || typeof prior.status !== 'string' || !VALID_PRIOR_STATUSES.has(prior.status)
        || (prior.lastAttemptAt !== undefined && (!Number.isSafeInteger(prior.lastAttemptAt) || prior.lastAttemptAt < 0))
        || (prior.nextAttemptAt !== undefined && (!Number.isSafeInteger(prior.nextAttemptAt) || prior.nextAttemptAt < 0))
      ) {
        excluded.push({ publicSourceId: candidate.publicSourceId, reason: 'unknown-attempt-state' });
        continue;
      }
      if (HOLD_STATUSES.has(prior.status)) {
        excluded.push({ publicSourceId: candidate.publicSourceId, reason: prior.status });
        continue;
      }
      if (prior.status === 'running') {
        excluded.push({ publicSourceId: candidate.publicSourceId, reason: 'running-deferred' });
        continue;
      }
      if (prior.nextAttemptAt !== undefined && prior.nextAttemptAt > now) {
        excluded.push({ publicSourceId: candidate.publicSourceId, reason: 'backoff-deferred' });
        continue;
      }
    }

    eligible.push({
      publicSourceId: candidate.publicSourceId,
      sourceHost: candidate.sourceHost,
      sourceHash: candidate.sourceHash,
      proposalHash: candidate.proposalHash,
      budgetKey: key,
      lastAttemptAt: Number.isSafeInteger(prior?.lastAttemptAt) ? prior.lastAttemptAt : 0,
      sourceTotalAttempts,
    });
  }

  eligible.sort((a, b) => (a.lastAttemptAt - b.lastAttemptAt) || (a.publicSourceId < b.publicSourceId ? -1 : a.publicSourceId > b.publicSourceId ? 1 : 0));
  const queues = new Map(ROTATION_HOSTS.map((h) => [h, eligible.filter((c) => c.sourceHost === h)]));
  const selected = [];
  while (selected.length < limit) {
    let picked = false;
    for (const host of ROTATION_HOSTS) {
      if (selected.length >= limit) break;
      const next = queues.get(host)?.shift();
      if (!next) continue;
      selected.push(next);
      picked = true;
    }
    if (!picked) break;
  }

  return {
    policyVersion,
    limit,
    selected,
    excluded,
    extractionIdempotenceUntouched: true,
    crossVersionBudgetPreserved: true,
  };
}
