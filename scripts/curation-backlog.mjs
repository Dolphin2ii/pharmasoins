#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifySourceReceipt } from './source-integrity.mjs';
import { evidenceFor, validateResult } from './review-queue.mjs';
import { PHI } from './curate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX = 256 * 1024;
const hash = value => createHash('sha256').update(value).digest('hex');
const proposalName = /^curator-[a-f0-9]{64}\.proposal\.json$/;
const slugName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/;
const TIERS = ['tier1-pl67-legal', 'tier2-clinical-guidelines', 'tier3-ramq-billing', 'other'];
const LEGAL_HOSTS = new Set(['www.legisquebec.gouv.qc.ca', 'www.publicationsduquebec.gouv.qc.ca', 'laws-lois.justice.gc.ca']);
const CLINICAL_HOSTS = new Set(['www.inesss.qc.ca', 'www.opq.org', 'msss.gouv.qc.ca', 'publications.msss.gouv.qc.ca', 'www.canada.ca']);
// Rights-review scope only; a supported host still establishes no acquisition entitlement.
const REVIEW_HOSTS = new Set(['www.inesss.qc.ca', 'www.opq.org']);
const PLAN_POLICY = 'lawful-evidence-plan/v1';
const PLAN_DISPOSITIONS = ['blocked-integrity', 'blocked-privacy', 'blocked-quarantine', 'blocked-accounting',
  'blocked-acquisition-unresolved', 'attention-proposal', 'rights-recorded-unverified', 'never-attempted',
  'retry-due', 'retry-deferred', 'unknown-attention'];
const PLAN_FLAGS = ['integrity', 'privacy', 'quarantine', 'missingAccounting', 'invalidAccounting', 'unsupportedHost',
  'unsupportedSourceUrl', 'inconsistentSource', 'unsafeIdentity', 'missingProposal', 'staleProposal', 'invalidProposal', 'emptyProposal',
  'invalidPublication', 'receiptVerified', 'currentPositiveProposal', 'rightsRecorded', 'rightsEvaluable',
  'needsRightsReview', 'neverAttempted', 'retryDue', 'retryDeferred', 'staleAttempt', 'unknownAttemptState'];
const REVIEW_DISPOSITIONS = new Set(['rights-recorded-unverified', 'never-attempted', 'retry-due']);
const ATTEMPT_STATUSES = new Set(['failed', 'refused', 'deferred', 'running', 'privacy-blocked', 'quarantined']);
const HOLD_STATUSES = new Set(['privacy-blocked', 'quarantined']);
// Bounded traversal constants: a hostile or huge inbox must not make enumeration unbounded.
const ROOT_VISIT_LIMIT = 10000;
const FOLDER_ARTIFACT_LIMIT = 500;
const FOLDER_PROPOSAL_LIMIT = 32;
const FOLDER_PUBLICATION_LIMIT = 32;
const MAX_BACKOFF_MS = 31 * 24 * 60 * 60 * 1000;
const REVISION = /^[a-f0-9]{64}$/;

async function directory(dir) {
  const absolute = path.resolve(dir);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (!(await fs.lstat(current)).isDirectory()) throw new Error('Directory symlink or non-directory refused');
  }
  return absolute;
}

async function read(file) {  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX) throw new Error('Invalid or oversized file');
    const bytes = Buffer.alloc(MAX + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > MAX) throw new Error('Oversized file');
    return bytes.subarray(0, size).toString('utf8');
  } finally { await handle.close(); }
}

// `for await` on a Dir closes it; an explicit close then reports ERR_DIR_CLOSED.
async function closeDir(handle) {
  try { await handle.close(); }
  catch (error) { if (error.code !== 'ERR_DIR_CLOSED') throw error; }
}

// A recorded rights shape is not a validated permission or a publication eligibility result.
// Absence, invalid state and a valid shape stay distinguishable so corrupt metadata blocks.
async function rightsFacts(dir, sourceHash) {
  let text;
  try { text = await read(path.join(dir, 'publication-eligibility.json')); }
  catch (error) { return { status: error.code === 'ENOENT' ? 'absent' : 'invalid', hash: null }; }
  try {
    const rights = JSON.parse(text);
    if (!rights || typeof rights !== 'object' || Array.isArray(rights)
      || rights.version !== 1 || rights.sourceHash !== sourceHash || rights.authoritativeOriginal !== true
      || rights.permission !== 'permitted' || !['OPQ-partial-reproduction', 'INESSS-attribution', 'INESSS-noncommercial-attribution'].includes(rights.policy)
      || rights.reuseScope !== 'public-evidence-excerpts-and-derived-claims'
      || !Array.isArray(rights.sourceUrls) || !rights.sourceUrls.length
      || !rights.rightsEvidence || typeof rights.rightsEvidence.quote !== 'string'
      || typeof rights.rightsEvidence.url !== 'string') return { status: 'invalid', hash: null };
    return { status: 'valid', hash: hash(text) };
  } catch { return { status: 'invalid', hash: null }; }
}

async function rightsRecorded(dir, sourceHash) {
  return (await rightsFacts(dir, sourceHash)).status === 'valid';
}

async function verifyPublication(dir, slug, receiptName) {
  const receipt = JSON.parse(await read(path.join(dir, receiptName)));
  const assetName = receiptName.replace('.receipt.json', '');
  if (receipt.contextGraphId !== 'aipharmagent' || receipt.sourceSlug !== slug
    || receipt.assetName !== assetName || assetName !== `automated-${receipt.payloadHash}`
    || receipt.shared !== true || !Number.isFinite(Date.parse(receipt.sharedAt))
    || receipt.publicationStatus !== 'automatically curated; not human verified'
    || receipt.humanVerification !== 'not-human-verified') throw new Error('Invalid publication receipt');
  const asset = JSON.parse(await read(path.join(dir, `${assetName}.jsonld`)));
  if (hash(JSON.stringify(asset)) !== receipt.payloadHash) throw new Error('Publication asset mismatch');
}

// Local artifacts only: no daemon reconciliation, model calls, eligibility decisions or writes.
export async function curationBacklog({ inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox') } = {}) {
  inbox = await directory(inbox);
  const promptVersion = hash(await read(path.join(root, 'prompts/aipharmagent-curator.md')));
  const counts = {
    scope: 'local-receipt-backed-intake', categoriesOverlap: true, remoteWmReconciled: false,
    sourceFolders: 0, validPrivateSources: 0, integrityBlocked: 0,
    unsupportedSourceShapes: 0, unprocessed: 0, currentProposals: 0,
    emptyProposals: 0, staleProposals: 0, invalidProposals: 0,
    rightsRecorded: 0, rightsUnresolved: 0, publicationRecorded: 0,
    publishedWithoutAccounting: 0,
    invalidPublicationRecords: 0, symlinksBlocked: 0,
  };
  for await (const entry of await fs.opendir(inbox)) {
    if (entry.name.startsWith('.') || entry.name.startsWith('candidate-')) continue;
    if (entry.isSymbolicLink()) { counts.symlinksBlocked++; continue; }
    if (!entry.isDirectory()) continue;
    counts.sourceFolders++;
    const dir = path.join(inbox, entry.name);
    let sourceText, payload;
    try {
      await directory(dir);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(entry.name)) throw new Error('Invalid source folder');
      sourceText = await read(path.join(dir, `${entry.name}.jsonld`));
      payload = JSON.parse(sourceText);
      await verifySourceReceipt({ dir, slug: entry.name, payload });
    } catch { counts.integrityBlocked++; continue; }
    counts.validPrivateSources++;
    const sourceHash = hash(sourceText);
    let segments;
    try { segments = evidenceFor(payload); }
    catch { counts.unsupportedSourceShapes++; }
    let current = false, published = false, accounting = false;
    try {
      for await (const artifact of await fs.opendir(dir)) {
        if (artifact.name === 'publication-accounting.json') accounting = true;
        if (proposalName.test(artifact.name)) {
          try {
            const proposal = JSON.parse(await read(path.join(dir, artifact.name)));
            if (proposal.sourceHash !== sourceHash || proposal.promptVersion !== promptVersion) {
              counts.staleProposals++;
              continue;
            }
            if (!segments || artifact.name !== `curator-${hash(sourceHash + promptVersion)}.proposal.json`
              || proposal.status !== 'review-needed' || proposal.needsHumanReview !== true) throw new Error('Invalid proposal');
            validateResult(proposal.result, segments);
            current = true;
            counts.currentProposals++;
            if (!proposal.result.candidates.length) counts.emptyProposals++;
          } catch { counts.invalidProposals++; }
        }
        if (/^automated-[a-f0-9]{64}\.receipt\.json$/.test(artifact.name)) {
          try { await verifyPublication(dir, entry.name, artifact.name); published = true; }
          catch { counts.invalidPublicationRecords++; }
        }
      }
    } catch { counts.integrityBlocked++; }
    if (!current) counts.unprocessed++;
    if (published) counts.publicationRecorded++;
    if (published && !accounting) counts.publishedWithoutAccounting++;
    // A recorded rights shape is not a validated permission or a publication eligibility result.
    if (await rightsRecorded(dir, sourceHash)) counts.rightsRecorded++;
    else counts.rightsUnresolved++;
  }
  return counts;
}

// Read-only prioritised review queue: public provenance metadata only, never a quote, a filename or a
// clinical claim. `packageReady` means a current curator proposal validates; `rightsRecorded` means a
// rights shape exists, which is still not a permission.
function sourceDocumentOf(payload) {
  const first = payload?.['@graph']?.[0];
  return typeof first?.sourceDocument === 'string' ? first.sourceDocument : first?.sourceDocument?.['@id'];
}

function sourceHost(payload) {
  const value = sourceDocumentOf(payload);
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && url.host ? url.host : null;
  } catch { return null; }
}

function tierFor(slug, host) {
  if (slug.startsWith('pl67-')) return 'tier1-pl67-legal';
  if (host && /(^|\.)ramq\./.test(host)) return 'tier3-ramq-billing';
  if (host && LEGAL_HOSTS.has(host)) return 'tier1-pl67-legal';
  if (host && CLINICAL_HOSTS.has(host)) return 'tier2-clinical-guidelines';
  return 'other';
}

export async function curationPriority({
  inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox'),
  coveragePath = path.join(root, 'coverage.json'),
} = {}) {
  inbox = await directory(inbox);
  const promptVersion = hash(await read(path.join(root, 'prompts/aipharmagent-curator.md')));
  const checklist = JSON.parse(await read(coveragePath));
  const requirements = (Array.isArray(checklist?.topics) ? checklist.topics : [])
    .flatMap(topic => Array.isArray(topic?.requirements) ? topic.requirements : []);
  const unknown = requirements.filter(requirement => requirement?.status === 'unknown').length;
  const coverageSummary = { total: requirements.length, unknown, reviewed: requirements.length - unknown };

  const queue = [];
  for await (const entry of await fs.opendir(inbox)) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    if (!entry.name.startsWith('official-') && !entry.name.startsWith('pl67-')) continue;
    const dir = path.join(inbox, entry.name);
    let sourceText, payload;
    try {
      await directory(dir);
      if (!slugName.test(entry.name)) throw new Error('Invalid source folder');
      sourceText = await read(path.join(dir, `${entry.name}.jsonld`));
      payload = JSON.parse(sourceText);
      if (!Array.isArray(payload?.['@graph']) || !payload['@graph'].length) throw new Error('Invalid source shape');
    } catch { continue; }
    const humanReviewed = payload['@graph'].some((segment) => segment?.reviewStatus === 'reviewed');
    if (humanReviewed) continue;
    const sourceHash = hash(sourceText);
    let candidateCount = 0, packageReady = false;
    try {
      for await (const artifact of await fs.opendir(dir)) {
        if (!proposalName.test(artifact.name)) continue;
        try {
          const proposal = JSON.parse(await read(path.join(dir, artifact.name)));
          if (proposal.sourceHash !== sourceHash || proposal.promptVersion !== promptVersion) continue;
          if (artifact.name !== `curator-${hash(sourceHash + promptVersion)}.proposal.json`) continue;
          if (proposal.status !== 'review-needed' || proposal.needsHumanReview !== true) continue;
          validateResult(proposal.result, evidenceFor(payload));
          packageReady = true;
          candidateCount = proposal.result.candidates.length;
        } catch { continue; }
      }
    } catch { continue; }
    const host = sourceHost(payload);
    queue.push({
      slug: entry.name, tier: tierFor(entry.name, host), sourceHost: host,
      candidateCount, packageReady, humanReviewed, rightsRecorded: await rightsRecorded(dir, sourceHash),
    });
  }
  queue.sort((left, right) => TIERS.indexOf(left.tier) - TIERS.indexOf(right.tier) || left.slug.localeCompare(right.slug));
  const counts = Object.fromEntries([['total', queue.length], ...TIERS.map(tier => [tier, 0])]);
  for (const item of queue) counts[item.tier]++;
  return { scope: 'local-priority-review-queue', metadataOnly: true, coverageSummary, counts, queue };
}

// Offline rights-review planner. It reads bounded local source/proposal/receipt/rights artifacts
// only, and its output is review metadata: never an acquisition grant or a publication decision.
// A public ID must be a safe slug, an official/pl67 prefix and free of identifier-like text.
function publicIdOf(value) {
  if (typeof value !== 'string' || !slugName.test(value)) return null;
  if (!value.startsWith('official-') && !value.startsWith('pl67-')) return null;
  if (PHI.test(value) || /\d{7,}/.test(value)) return null;
  return value;
}

// Absence, invalid state and a valid bound record are distinct. Only the house contract fields
// are accepted; invalid accounting always blocks instead of clearing the hold.
async function accountingFacts(dir, sourceHash) {
  let text;
  try { text = await read(path.join(dir, 'publication-accounting.json')); }
  catch (error) { return { status: error.code === 'ENOENT' ? 'absent' : 'invalid', hash: null }; }
  try {
    const record = JSON.parse(text);
    if (!record || typeof record !== 'object' || Array.isArray(record)
      || record.version !== 1 || record.sourceHash !== sourceHash
      || typeof record.sourceHash !== 'string' || !REVISION.test(record.sourceHash)
      || typeof record.originalSha256 !== 'string' || !REVISION.test(record.originalSha256)
      || typeof record.url !== 'string' || !record.url
      || !Number.isSafeInteger(record.originalChars) || record.originalChars < 1) return { status: 'invalid', hash: null };
    return { status: 'valid', hash: hash(text) };
  } catch { return { status: 'invalid', hash: null }; }
}

// Every source segment must carry one identical canonical HTTPS URL. Raw unsafe forms are refused
// before URL normalization can hide them; only exact allowlisted hosts remain reviewable.
function reviewHostOf(payload) {
  const graph = payload?.['@graph'];
  if (!Array.isArray(graph) || !graph.length) return { host: null, reason: 'unsupported-source-url' };
  const values = graph.map(segment => (typeof segment?.sourceDocument === 'string' ? segment.sourceDocument : segment?.sourceDocument?.['@id']));
  if (values.some(value => typeof value !== 'string' || !value)) return { host: null, reason: 'unsupported-source-url' };
  if (new Set(values).size !== 1) return { host: null, reason: 'inconsistent-source-identity' };
  const value = values[0];
  if (!value.startsWith('https://') || /[\\?#\s\u0000-\u001f]/.test(value)) return { host: null, reason: 'unsupported-source-url' };
  const rest = value.slice('https://'.length);
  const slash = rest.indexOf('/');
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  if (!authority) return { host: null, reason: 'unsupported-source-url' };
  if (/[@:%\\?#\s]/.test(authority)) return { host: null, reason: 'unsupported-source-url' };
  if (!REVIEW_HOSTS.has(authority)) return { host: null, reason: 'unsupported-host' };
  let url;
  try { url = new URL(value); } catch { return { host: null, reason: 'unsupported-source-url' }; }
  if (url.protocol !== 'https:' || url.host !== authority || url.hostname !== authority
    || url.username || url.password || url.port || url.search || url.hash) return { host: null, reason: 'unsupported-source-url' };
  return { host: authority, reason: null };
}

function byName(left, right) {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

const emptyFlags = () => Object.fromEntries(PLAN_FLAGS.map(flag => [flag, false]));
const attemptAge = item => Number.isSafeInteger(item.priorAttemptAt) && item.priorAttemptAt >= 0 ? item.priorAttemptAt : 0;
const validRevision = value => typeof value === 'string' && REVISION.test(value);
const MAX_SELECTION_STATE = 256;

function attemptFacts(raw, revision, now, present) {
  if (!present) return { present: false, valid: true, applicable: false, lastAttemptAt: 0 };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { present: true, valid: false, applicable: false, lastAttemptAt: 0 };
  const nextRequired = ATTEMPT_STATUSES.has(raw.status) && !HOLD_STATUSES.has(raw.status) && raw.status !== 'running';
  const valid = validRevision(raw.revision)
    && typeof raw.status === 'string' && ATTEMPT_STATUSES.has(raw.status)
    && Number.isSafeInteger(raw.lastAttemptAt) && raw.lastAttemptAt >= 0
    && raw.lastAttemptAt <= now + MAX_BACKOFF_MS
    && (raw.nextAttemptAt === undefined
      || (Number.isSafeInteger(raw.nextAttemptAt) && raw.nextAttemptAt >= 0
        && raw.nextAttemptAt >= raw.lastAttemptAt && raw.nextAttemptAt <= now + MAX_BACKOFF_MS))
    && (!nextRequired || raw.nextAttemptAt !== undefined);
  if (!valid) return { present: true, valid: false, applicable: false, lastAttemptAt: 0 };
  return {
    present: true, valid: true, applicable: raw.revision === revision,
    status: raw.status, lastAttemptAt: raw.lastAttemptAt, nextAttemptAt: raw.nextAttemptAt,
  };
}

function validSelectionItem(item) {
  return item && typeof item === 'object'
    && publicIdOf(item.slug) !== null && typeof item.sourceHost === 'string' && REVIEW_HOSTS.has(item.sourceHost)
    && REVIEW_DISPOSITIONS.has(item.disposition) && item.rightsEvaluable === true && validRevision(item.revision);
}

// Pure deterministic selector. It returns a bounded selection plus a proposed in-memory next state;
// entries are selections only, never recorded attempts and never evidence that network work happened.
export function selectLawfulReviewTasks(items, { now = Date.now(), limit = 4, reservations = {} } = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('now must be a non-negative safe integer');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 4) throw new Error('limit must be 1–4');
  if (!reservations || typeof reservations !== 'object' || Array.isArray(reservations)) throw new Error('reservations must be an object');
  const entries = Object.entries(reservations);
  if (entries.length > MAX_SELECTION_STATE) throw new Error('reservation state is too large');
  const reserved = new Map();
  for (const [slug, state] of entries) {
    if (publicIdOf(slug) === null || !state || typeof state !== 'object' || Array.isArray(state)
      || !validRevision(state.revision) || !Number.isSafeInteger(state.proposedAt) || state.proposedAt < 0) {
      throw new Error('Invalid reservation state');
    }
    reserved.set(slug, { revision: state.revision, proposedAt: state.proposedAt });
  }
  const candidates = items
    .filter(validSelectionItem)
    .filter(item => reserved.get(item.slug)?.revision !== item.revision)
    .sort((left, right) => (attemptAge(left) - attemptAge(right))
      || (left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0));
  const groups = new Map();
  for (const item of candidates) {
    if (!groups.has(item.sourceHost)) groups.set(item.sourceHost, []);
    groups.get(item.sourceHost).push(item);
  }
  const hosts = [...groups.keys()].sort((left, right) => attemptAge(groups.get(left)[0]) - attemptAge(groups.get(right)[0])
    || (left < right ? -1 : left > right ? 1 : 0));
  const selected = [];
  while (selected.length < limit) {
    let picked = false;
    for (const host of hosts) {
      if (selected.length >= limit) break;
      const next = groups.get(host).shift();
      if (!next) continue;
      selected.push({
        slug: next.slug, sourceHost: next.sourceHost, disposition: next.disposition,
        revision: next.revision, notBefore: now, selectionOnly: true,
        attemptRecorded: false, networkRequested: false,
      });
      picked = true;
    }
    if (!picked) break;
  }
  const selections = Object.fromEntries(reserved);
  for (const task of selected) selections[task.slug] = { revision: task.revision, proposedAt: now };
  return {
    selected,
    nextState: { scope: 'lawful-review-selection', now, selections, attemptRecorded: false, networkRequested: false },
  };
}

export async function lawfulEvidencePlan({
  inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox'),
  attempts = {},
  quarantine = [],
  now = Date.now(),
  scanLimit = 1000,
  selectLimit = 4,
  reservations = {},
} = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('now must be a non-negative safe integer');
  if (!Number.isSafeInteger(scanLimit) || scanLimit < 1 || scanLimit > 1000) throw new Error('scanLimit must be 1–1000');
  if (!Number.isSafeInteger(selectLimit) || selectLimit < 1 || selectLimit > 4) throw new Error('selectLimit must be 1–4');
  if (!attempts || typeof attempts !== 'object' || Array.isArray(attempts)) throw new Error('attempts must be an object');
  if (!Array.isArray(quarantine) || quarantine.some(slug => publicIdOf(slug) === null)) {
    throw new Error('quarantine must be an array of validated public IDs');
  }
  for (const key of Object.keys(attempts)) {
    if (publicIdOf(key) === null) throw new Error('Invalid attempt state');
  }
  inbox = await directory(inbox);
  const promptVersion = hash(await read(path.join(root, 'prompts/aipharmagent-curator.md')));
  const quarantineSet = new Set(quarantine);

  // Enumeration itself is bounded. Encounter order is filesystem order, so a globally
  // lexicographic prefix cannot be promised without an unbounded listing; the contract is
  // an honest bounded encounter, sorted only within the visited set.
  const sourceEntries = [];
  let rootVisits = 0, rootTruncated = false;
  const rootHandle = await fs.opendir(inbox);
  try {
    for await (const entry of rootHandle) {
      if (rootVisits === ROOT_VISIT_LIMIT) { rootTruncated = true; break; }
      rootVisits++;
      if (!(entry.isDirectory() || entry.isSymbolicLink())) continue;
      if (!entry.name.startsWith('official-') && !entry.name.startsWith('pl67-')) continue;
      sourceEntries.push({ name: entry.name, symlink: entry.isSymbolicLink() });
    }
  } finally { await closeDir(rootHandle); }
  sourceEntries.sort(byName);
  const examined = sourceEntries.slice(0, scanLimit);
  const items = [];
  let excludedReviewed = 0, excludedUnsafeNames = 0, unsafeIdentities = 0, artifactVisits = 0;

  for (const entry of examined) {
    const slug = publicIdOf(entry.name);
    const rawPresent = slug !== null && Object.hasOwn(attempts, slug);
    const rawAttempt = rawPresent ? attempts[slug] : null;
    const rawStatus = rawAttempt && typeof rawAttempt === 'object' && !Array.isArray(rawAttempt) ? rawAttempt.status : null;
    const item = {
      slug: slug ?? null, sourceHost: null, disposition: null, reasons: [],
      currentPositiveProposal: false, receiptVerified: false, rightsRecorded: false, rightsEvaluable: false,
      needsRightsReview: false, neverAttempted: false, acquisitionAuthorized: false, publicationEligible: false,
      reviewOnly: true, selected: false, flags: emptyFlags(), priorAttemptAt: 0, revision: null,
    };
    const decide = (disposition, reasons) => {
      item.disposition = disposition;
      item.reasons = reasons;
      items.push(item);
      return item;
    };
    if (!slugName.test(entry.name)) { excludedUnsafeNames++; continue; }
    if (slug === null) { unsafeIdentities++; decide('blocked-integrity', ['unsafe-identity']); continue; }
    // Terminal holds are independent of source/proposal revision and of 'reviewed' status.
    if (rawStatus === 'privacy-blocked') { item.flags.privacy = true; decide('blocked-privacy', ['privacy-flagged']); continue; }
    if (quarantineSet.has(slug) || rawStatus === 'quarantined') { item.flags.quarantine = true; decide('blocked-quarantine', ['quarantined']); continue; }
    if (entry.symlink) { decide('blocked-integrity', ['folder-symlink']); continue; }
    const dir = path.join(inbox, slug);
    let sourceText, payload;
    try { await directory(dir); }
    catch { decide('blocked-integrity', ['directory-symlink']); continue; }
    try {
      sourceText = await read(path.join(dir, `${slug}.jsonld`));
      payload = JSON.parse(sourceText);
    } catch { decide('blocked-integrity', ['source-invalid']); continue; }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) { decide('blocked-integrity', ['source-invalid']); continue; }
    try { await verifySourceReceipt({ dir, slug, payload }); }
    catch { decide('blocked-integrity', ['receipt-invalid']); continue; }
    item.receiptVerified = true;
    if (Array.isArray(payload?.['@graph']) && payload['@graph'].some(segment => segment?.reviewStatus === 'reviewed')) {
      excludedReviewed++;
      continue;
    }
    const sourceHash = hash(sourceText);
    let segments;
    try { segments = evidenceFor(payload); }
    catch (error) {
      decide('blocked-privacy', ['privacy-flagged']);
      if (!/PHI/.test(error.message)) {
        item.reasons = ['unsupported-source-shape'];
        item.disposition = 'blocked-integrity';
      }
      continue;
    }
    let artifactHandle;
    try { artifactHandle = await fs.opendir(dir); }
    catch { decide('blocked-integrity', ['artifact-invalid']); continue; }
    const artifacts = [];
    let artifactOverflow = false;
    try {
      for await (const artifact of artifactHandle) {
        artifactVisits++;
        if (artifacts.length >= FOLDER_ARTIFACT_LIMIT) { artifactOverflow = true; break; }
        artifacts.push(artifact.name);
      }
    } catch { decide('blocked-integrity', ['artifact-invalid']); continue; }
    finally { await closeDir(artifactHandle); }
    if (artifactOverflow) { decide('blocked-integrity', ['artifact-overflow']); continue; }
    artifacts.sort();
    const receiptNames = artifacts.filter(name => /^automated-[a-f0-9]{64}\.receipt\.json$/.test(name));
    if (receiptNames.length > FOLDER_PUBLICATION_LIMIT) { decide('blocked-integrity', ['publication-overflow']); continue; }
    let published = false, invalidPublication = false;
    for (const name of receiptNames) {
      try { await verifyPublication(dir, slug, name); published = true; }
      catch { invalidPublication = true; }
    }
    const accounting = await accountingFacts(dir, sourceHash);
    if (accounting.status === 'invalid') { item.flags.invalidAccounting = true; decide('blocked-accounting', ['invalid-accounting']); continue; }
    const hostFacts = reviewHostOf(payload);
    item.sourceHost = hostFacts.host;
    const proposalNames = artifacts.filter(name => proposalName.test(name));
    if (proposalNames.length > FOLDER_PROPOSAL_LIMIT) { decide('blocked-integrity', ['proposal-overflow']); continue; }

    let currentProposal = null, emptyProposal = false, staleProposal = false, invalidProposal = false;
    for (const name of proposalNames) {
      let text;
      try { text = await read(path.join(dir, name)); }
      catch { invalidProposal = true; continue; }
      let proposal;
      try { proposal = JSON.parse(text); }
      catch { invalidProposal = true; continue; }
      if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) { invalidProposal = true; continue; }
      if (proposal.sourceHash !== sourceHash || proposal.promptVersion !== promptVersion) { staleProposal = true; continue; }
      if (name !== `curator-${hash(sourceHash + promptVersion)}.proposal.json`
        || proposal.status !== 'review-needed' || proposal.needsHumanReview !== true) { invalidProposal = true; continue; }
      try { validateResult(proposal.result, segments); }
      catch { invalidProposal = true; continue; }
      if (proposal.result.candidates.length) currentProposal ??= { hash: hash(text) };
      else emptyProposal = true;
    }
    const rights = await rightsFacts(dir, sourceHash);
    if (rights.status === 'invalid') { decide('blocked-integrity', ['invalid-rights-record']); continue; }
    item.currentPositiveProposal = Boolean(currentProposal);
    item.rightsRecorded = rights.status === 'valid';
    item.rightsEvaluable = item.receiptVerified && Boolean(hostFacts.host) && Boolean(currentProposal);
    item.revision = hash([sourceHash, promptVersion, currentProposal?.hash || '', rights.hash || '', PLAN_POLICY].join(':'));
    const attempt = attemptFacts(rawAttempt, item.revision, now, rawPresent);
    item.flags.staleAttempt = attempt.present && attempt.valid && !attempt.applicable;
    item.priorAttemptAt = attempt.valid && attempt.applicable ? attempt.lastAttemptAt : 0;

    if (invalidPublication) decide('blocked-integrity', ['invalid-publication']);
    else if (published && accounting.status === 'absent') decide('blocked-accounting', ['missing-accounting']);
    else if (!hostFacts.host) decide('blocked-acquisition-unresolved', [hostFacts.reason]);
    else if (!currentProposal) {
      decide('attention-proposal', [invalidProposal ? 'invalid-proposal' : staleProposal ? 'stale-proposal'
        : emptyProposal ? 'empty-proposal' : 'missing-proposal']);
    } else if (attempt.present && !attempt.valid) decide('unknown-attention', ['unknown-attempt-state']);
    else if (attempt.applicable && (attempt.status === 'running' || attempt.nextAttemptAt > now)) decide('retry-deferred', ['retry-deferred']);
    else if (rights.status === 'valid') decide('rights-recorded-unverified', ['rights-recorded-unverified']);
    else if (!attempt.applicable) decide('never-attempted', ['never-attempted']);
    else decide('retry-due', ['retry-due']);
  }

  const selectionResult = selectLawfulReviewTasks(items, { now, limit: selectLimit, reservations });
  const selection = selectionResult.selected;
  const selectedSet = new Set(selection.map(task => task.slug));
  for (const item of items) {
    item.selected = selectedSet.has(item.slug);
    item.flags.integrity = item.disposition === 'blocked-integrity';
    item.flags.privacy ||= item.disposition === 'blocked-privacy';
    item.flags.quarantine ||= item.disposition === 'blocked-quarantine';
    item.flags.missingAccounting = item.reasons.includes('missing-accounting');
    item.flags.invalidAccounting ||= item.reasons.includes('invalid-accounting');
    item.flags.unsupportedHost = item.reasons.includes('unsupported-host');
    item.flags.unsupportedSourceUrl = item.reasons.includes('unsupported-source-url');
    item.flags.inconsistentSource = item.reasons.includes('inconsistent-source-identity');
    item.flags.unsafeIdentity = item.reasons.includes('unsafe-identity');
    item.flags.missingProposal = item.reasons.includes('missing-proposal');
    item.flags.staleProposal = item.reasons.includes('stale-proposal');
    item.flags.invalidProposal = item.reasons.includes('invalid-proposal');
    item.flags.emptyProposal = item.reasons.includes('empty-proposal');
    item.flags.invalidPublication = item.reasons.includes('invalid-publication');
    item.flags.receiptVerified = item.receiptVerified;
    item.flags.currentPositiveProposal = item.currentPositiveProposal;
    item.flags.rightsRecorded = item.rightsRecorded;
    item.flags.rightsEvaluable = item.rightsEvaluable;
    item.flags.needsRightsReview = REVIEW_DISPOSITIONS.has(item.disposition) || item.disposition === 'retry-deferred';
    item.needsRightsReview = item.flags.needsRightsReview;
    item.flags.neverAttempted = item.disposition === 'never-attempted';
    item.neverAttempted = item.flags.neverAttempted;
    item.flags.retryDue = item.disposition === 'retry-due';
    item.flags.retryDeferred = item.disposition === 'retry-deferred';
    item.flags.unknownAttemptState = item.reasons.includes('unknown-attempt-state');
  }

  const counts = { scanned: items.length, dispositions: Object.fromEntries(PLAN_DISPOSITIONS.map(d => [d, 0])), flags: Object.fromEntries(PLAN_FLAGS.map(f => [f, 0])) };
  for (const item of items) {
    counts.dispositions[item.disposition]++;
    for (const flag of PLAN_FLAGS) if (item.flags[flag]) counts.flags[flag]++;
  }
  const dispositionsSum = Object.values(counts.dispositions).reduce((sum, value) => sum + value, 0);
  const base = {
    scope: 'local-lawful-evidence-plan', metadataOnly: true, reviewOnly: true,
    acquisitionAuthorized: false, publicationEligible: false, policyVersion: PLAN_POLICY, now,
    scan: {
      limit: scanLimit, population: sourceEntries.length, examined: examined.length,
      truncated: rootTruncated || sourceEntries.length > examined.length,
      complete: !rootTruncated && sourceEntries.length <= examined.length,
      omitted: sourceEntries.length - examined.length,
      omittedIsLowerBound: rootTruncated,
      ordering: 'bounded-filesystem-encounter', globalOrderGuaranteed: false,
      rootVisits, rootVisitLimit: ROOT_VISIT_LIMIT, rootTruncated,
      artifactVisits, artifactLimitPerFolder: FOLDER_ARTIFACT_LIMIT,
      excludedUnsafeNames, unsafeIdentities, excludedReviewed,
    },
    counts, reconciliation: { dispositionsSum, equalsScanned: dispositionsSum === items.length, flagsOverlap: true },
    selection: { mode: 'host-fair-oldest-first', limit: selectLimit, statePersisted: false, selected: selection, nextState: selectionResult.nextState },
  };
  const build = keep => {
    const keptSelection = selection.slice(0, keep);
    const keptSlugs = new Set(keptSelection.map(task => task.slug));
    const chosen = keep >= items.length
      ? items
      : [...items.filter(item => keptSlugs.has(item.slug)), ...items.filter(item => !keptSlugs.has(item.slug))].slice(0, keep);
    const present = new Set(chosen.map(item => item.slug));
    const selected = selection.filter(task => keptSlugs.has(task.slug) && present.has(task.slug));
    const omitted = base.scan.omitted + (items.length - chosen.length);
    const output = chosen.map(({ priorAttemptAt, ...rest }) => rest);
    return { ...base, items: output, selection: { ...base.selection, selected }, truncated: base.scan.truncated || omitted > 0, omitted };
  };
  let low = 0, high = items.length, output = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const candidate = build(middle);
    if (Buffer.byteLength(JSON.stringify(candidate), 'utf8') <= MAX) { output = candidate; low = middle + 1; }
    else high = middle - 1;
  }
  return output ?? build(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    const modes = new Set(['--priority', '--lawful-plan']);
    if (args.length > 1 || (args.length === 1 && !modes.has(args[0]))) {
      throw new Error('No CLI arguments supported');
    }
    const result = args[0] === '--priority' ? await curationPriority()
      : args[0] === '--lawful-plan' ? await lawfulEvidencePlan() : await curationBacklog();
    console.log(JSON.stringify(result));
  } catch {
    console.error('Local intake backlog inventory failed; no private details emitted');
    process.exitCode = 1;
  }
}
