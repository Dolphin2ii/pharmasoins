#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { ALLOWED_HOSTS, ingest } from './intake.mjs';
import { INTAKE_PHI } from './curate.mjs';
import { resolveSourceReuse, reuseFailureCategory } from './resolve-source-reuse.mjs';
import { publishEligible } from './publish-eligible.mjs';
import { evidenceFor, validateResult } from './review-queue.mjs';
import { robotsPermits } from './robots.mjs';
import { acquireOwnerLock, releaseOwnerLock } from './owner-lock.mjs';

// Hermes bundles are discovery output, not published evidence. This adapter only validates and maps
// them onto the existing intake -> rights-resolution -> publisher chain; it never writes or shares
// graph data itself, so schema, provenance, privacy, rights, budget, accounting, readback and
// receipts stay the existing publisher's contract.
const hash = (value) => createHash('sha256').update(value).digest('hex');
const SCHEMA = 'aipharmagent.hermes.bundle/2';
const GRAPH_ID = 'aipharmagent';
// Deterministic extraction identity, deliberately not the curator prompt hash: no model produced it.
const PROMPT_VERSION = hash('hermes-extractive-proposal:v1');
const MAX_BUNDLE = 256 * 1024;
const MAX_LEDGER = 256 * 1024;
const MAX_ENTRIES = 1000;
const MAX_PASSAGES = 20;
const WARNING = 'Extractive selection from the source by the Hermes adapter; automated checks only, not human verification.';
const UNCERTAINTY = 'Exact source excerpt only; clinical completeness, current applicability, authority and reimbursement are not established. Pharmacist verification required at use time.';
// A reuse failure is only terminal when no retry can change the answer. Acquisition, integrity and
// unexpected failures stay pending so a transient graph or network fault never silently discards work.
const TERMINAL_REUSE = new Set(['permission-unverified', 'original-copy-prohibited', 'original-invalid', 'eligibility-record-integrity', 'eligibility-state-mismatch', 'invalid-input']);

async function readBounded(file, limit) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid or oversized file');
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > limit) throw new Error('Oversized file');
    return bytes.subarray(0, size).toString('utf8');
  } finally { await handle.close(); }
}

async function writeAtomic(file, text) {
  const pending = path.join(path.dirname(file), `.${path.basename(file)}.${hash(text).slice(0, 12)}.tmp`);
  try {
    await fs.writeFile(pending, text, { mode: 0o600, flag: 'wx' });
    await fs.rename(pending, file);
  } finally { await fs.rm(pending, { force: true }); }
}

async function loadLedger(stateDir) {
  const file = path.join(stateDir, 'bundles.json');
  let text;
  try { text = await readBounded(file, MAX_LEDGER); }
  catch (error) { if (error.code === 'ENOENT') return { version: 1, entries: {} }; throw new Error('Bundle ledger is unreadable; refusing to process bundles'); }
  let ledger;
  try { ledger = JSON.parse(text); } catch { throw new Error('Bundle ledger is invalid; refusing to process bundles'); }
  if (!ledger || ledger.version !== 1 || typeof ledger.entries !== 'object' || Array.isArray(ledger.entries)) throw new Error('Bundle ledger shape is invalid; refusing to process bundles');
  return ledger;
}

async function saveLedger(stateDir, ledger) {
  const entries = Object.entries(ledger.entries);
  // shortcut: only the newest 1000 identities are retained; a pruned bundle is re-validated on a
  // later run, which is idempotent but costs one re-check. Raise the bound before raising the cap.
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => String(b[1]?.at || '').localeCompare(String(a[1]?.at || '')));
    ledger.entries = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  }
  await writeAtomic(path.join(stateDir, 'bundles.json'), `${JSON.stringify(ledger, null, 2)}\n`);
}

function stableCategory(error) {
  const category = String(error?.category || error?.name || '');
  return /^[a-z][a-z0-9-]{2,39}$/.test(category) ? category : 'unexpected-error';
}

function validateBundle(bundle) {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return 'invalid-bundle';
  if (bundle.quads || bundle.assetName) return 'legacy-metadata-bundle';
  if (bundle.schema !== SCHEMA || bundle.contextGraphId !== GRAPH_ID) return 'invalid-bundle';
  const source = bundle.source;
  if (!source || typeof source.url !== 'string' || typeof source.title !== 'string' || !source.title.trim() || source.title.length > 300) return 'invalid-bundle';
  // The bundle is bound to the exact original bytes it quoted, so a source that changed before the
  // adapter runs is detected instead of publishing a stale excerpt under a permanent ledger identity.
  if (!/^[a-f0-9]{64}$/.test(source.sha256 || '')) return 'invalid-bundle';
  let address;
  try { address = new URL(source.url); } catch { return 'invalid-bundle'; }
  // `mediaType` is additive: absent means PDF, so existing v2 bundles are unchanged. A declared
  // format must agree with the URL, and an older PDF-only consumer still refuses HTML because it
  // requires a `.pdf` pathname.
  const mediaType = source.mediaType ?? 'application/pdf';
  if (!['application/pdf', 'text/html'].includes(mediaType)) return 'invalid-bundle';
  const pdfPath = address.pathname.toLowerCase().endsWith('.pdf');
  if (address.protocol !== 'https:' || address.username || address.password || address.port || address.search || address.hash
    || (mediaType === 'application/pdf' ? !pdfPath : pdfPath) || !ALLOWED_HOSTS.has(address.hostname)) return 'invalid-bundle';
  const passages = bundle.passages;
  if (!Array.isArray(passages) || !passages.length || passages.length > MAX_PASSAGES) return 'invalid-bundle';
  // An HTML document has one deterministic rendering, so it has exactly one page.
  const maxPage = mediaType === 'text/html' ? 1 : 1000;
  const seen = new Set();
  for (const passage of passages) {
    if (!passage || typeof passage.quote !== 'string' || passage.quote.trim().length < 12 || passage.quote.length > 4000
      || !Number.isInteger(passage.pageNumber) || passage.pageNumber < 1 || passage.pageNumber > maxPage) return 'invalid-bundle';
    if (seen.has(passage.quote)) return 'invalid-bundle';
    seen.add(passage.quote);
  }
  return null;
}

function proposalFor(bundle, segments) {
  const candidates = [];
  for (const passage of bundle.passages) {
    const index = segments.findIndex((segment) => segment.pageNumber === passage.pageNumber && segment.text.includes(passage.quote));
    if (index < 0) continue;
    candidates.push({
      claim: passage.quote,
      topic: bundle.source.title.slice(0, 120),
      jurisdiction: 'unknown',
      uncertainty: UNCERTAINTY,
      effectiveDate: null,
      evidence: [{ segment: index, pageNumber: passage.pageNumber, quote: passage.quote }],
    });
  }
  return { candidates };
}

async function writeProposal(dir, slug, sourceHash, candidates) {
  const result = { candidates, warnings: [WARNING] };
  const proposal = { status: 'review-needed', needsHumanReview: true, sourceHash, promptVersion: PROMPT_VERSION, createdAt: new Date().toISOString(), result };
  const file = path.join(dir, `curator-${hash(sourceHash + PROMPT_VERSION)}.proposal.json`);
  const text = `${JSON.stringify(proposal, null, 2)}\n`;
  try { await fs.writeFile(file, text, { mode: 0o600, flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // createdAt differs between runs; compare the contract, not the timestamp.
    const existing = JSON.parse(await readBounded(file, MAX_BUNDLE));
    const same = existing?.sourceHash === proposal.sourceHash && existing?.promptVersion === proposal.promptVersion
      && existing?.status === proposal.status && JSON.stringify(existing?.result) === JSON.stringify(proposal.result);
    if (!same) throw Object.assign(new Error('Existing proposal for this source differs'), { category: 'proposal-conflict' });
  }
  return file;
}

async function processBundle(raw, bundleHash, context) {
  const { inbox, request, ingestImpl, resolve, publish, robots, fetchOriginal } = context;
  let bundle;
  try { bundle = JSON.parse(raw); }
  catch { return { kind: 'excluded', reason: 'invalid-bundle', bundleHash }; }
  const reason = validateBundle(bundle);
  if (reason) return { kind: 'excluded', reason, bundleHash };
  const texts = [bundle.source.title, ...bundle.passages.map((passage) => passage.quote)];
  if (INTAKE_PHI.test(texts.join('\n'))) return { kind: 'excluded', reason: 'privacy-excluded', bundleHash };
  if (!await robots(bundle.source.url, context.robotsOptions)) return { kind: 'excluded', reason: 'robots-disallowed', bundleHash };

  let staged = false;
  let slug;
  let draft;
  try {
    // Name from the source identity, not the bundle: two bundles for one source share one draft
    // (and therefore one proposal contract), while changed source bytes create a new version slug.
    draft = await ingestImpl({ url: bundle.source.url, name: `hermes-${hash(bundle.source.url).slice(0, 12)}` }, { request, inbox });
    slug = draft.slug;
    staged = true;
  } catch (error) {
    // A privacy or input refusal is deterministic. A graph/network fault is not: retry it next run.
    const terminal = String(error?.name || '') === 'IntakePrivacyRefusal'
      || /privacy refusal|too short|Embedded NUL|exceeds|not an allowed public source|Use a PDF|Invalid intake receipt|Staged draft changed/i.test(String(error?.message || ''));
    return { kind: terminal ? 'excluded' : 'failed', reason: stableCategory(error), bundleHash, staged: false };
  }
  // `ingest` refetched the source itself; a different hash means the quoted bytes are no longer the
  // current document, so this bundle is stale and a fresh one must be collected.
  if (draft.sourceHash !== bundle.source.sha256) return { kind: 'excluded', reason: 'source-changed', bundleHash, staged };

  const dir = path.join(inbox, slug);
  let resolved;
  try {
    resolved = await resolve({ inbox, slug, stage: true, fetchOriginal });
  } catch (error) {
    const category = reuseFailureCategory(error);
    return { kind: TERMINAL_REUSE.has(category) ? 'excluded' : 'failed', reason: category, bundleHash, staged };
  }
  if (resolved?.status !== 'resolved' && !/Existing rights record/.test(resolved?.reason || '')) {
    const reason = resolved?.status === 'blocked' ? 'unsupported-source-rights' : 'rights-unresolved';
    return { kind: 'excluded', reason, bundleHash, staged };
  }

  const sourceText = await readBounded(path.join(dir, `${slug}.jsonld`), MAX_BUNDLE);
  const sourceHash = hash(sourceText);
  const segments = evidenceFor(JSON.parse(sourceText));
  const { candidates } = proposalFor(bundle, segments);
  if (!candidates.length) return { kind: 'excluded', reason: 'passage-not-exact', bundleHash, staged };
  try {
    validateResult({ candidates, warnings: [WARNING] }, segments);
    await writeProposal(dir, slug, sourceHash, candidates);
  } catch (error) {
    return { kind: 'excluded', reason: stableCategory(error), bundleHash, staged };
  }

  let shared = 0;
  let blocked = 0;
  let lastReason = null;
  for (let index = 0; index < candidates.length; index += 1) {
    let published;
    try {
      published = await publish({ inbox, slug, dryRun: false, request, candidateIndexes: [index], maxCandidates: 1 });
    } catch (error) {
      // Keep the shares already confirmed; the remaining passages stay unprocessed and retryable.
      return { kind: 'failed', reason: stableCategory(error), bundleHash, staged, shared, blocked };
    }
    // A publisher status only counts as shared when it reports exact readback.
    if ((published?.status === 'published' || published?.status === 'reused') && published.shared === true) shared += 1;
    else { blocked += 1; lastReason = published?.category || 'publisher-blocked'; }
  }
  if (shared) return { kind: 'partial', bundleHash, staged, shared, blocked, reason: lastReason };
  return { kind: 'excluded', reason: lastReason || 'publisher-blocked', bundleHash, staged, excludedPassages: blocked };
}

export async function runBundles({
  dir = path.resolve('data/automation/hermes/bundles'),
  stateDir = path.resolve('data/automation/hermes/state'),
  inbox = path.resolve(process.env.AIPHARM_INBOX || 'inbox'),
  max = 4,
  request,
  ingestImpl = ingest,
  resolve = resolveSourceReuse,
  publish = publishEligible,
  robots = robotsPermits,
  fetchOriginal,
  robotsOptions = {},
} = {}) {
  const counts = { staged: 0, shared: 0, skipped: 0, excluded: 0, failed: 0 };
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 });
  const lock = await acquireOwnerLock(path.join(stateDir, 'adapter.lock'), { busyError: 'Hermes adapter is already running' });
  try {
    let names;
    try { names = (await fs.readdir(dir)).filter((name) => name.endsWith('.json')).sort(); }
    catch (error) {
      if (error.code === 'ENOENT') return { status: 'ok', detail: 'no bundle directory', counts };
      throw error;
    }
    const ledger = await loadLedger(stateDir);
    const context = { inbox, request, ingestImpl, resolve, publish, robots, fetchOriginal, robotsOptions, ledger };
    const limit = Math.max(1, Math.min(20, max));
    let processed = 0;
    for (const name of names) {
      if (processed >= limit) break;
      const file = path.join(dir, name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink()) { counts.excluded += 1; continue; }
      let raw;
      try { raw = await readBounded(file, MAX_BUNDLE); }
      catch { counts.excluded += 1; continue; }
      // The raw-content hash is the stable identity: changed bytes are a new bundle, never a replay.
      const bundleHash = hash(raw);
      // A finished bundle is skipped for free. Counting it against the batch limit let four old files
      // starve every newer one forever.
      const entry = ledger.entries[bundleHash];
      if (entry?.status === 'shared' || entry?.status === 'excluded') { counts.skipped += 1; continue; }
      processed += 1;
      const outcome = await processBundle(raw, bundleHash, context);
      if (outcome.staged) counts.staged += 1;
      if (outcome.kind === 'skipped') counts.skipped += 1;
      if (outcome.kind === 'excluded') counts.excluded += 1 + (outcome.excludedPassages || 0);
      if (outcome.kind === 'failed') counts.failed += 1;
      if (outcome.shared) counts.shared += outcome.shared;
      if (outcome.kind === 'partial' && outcome.blocked) counts.excluded += outcome.blocked;
      if ((outcome.kind === 'partial' || outcome.kind === 'excluded') && outcome.bundleHash) {
        ledger.entries[outcome.bundleHash] = {
          status: outcome.kind === 'partial' ? 'shared' : 'excluded',
          at: new Date().toISOString(),
          reason: outcome.reason || null,
          shared: outcome.shared || 0,
          excluded: outcome.blocked || outcome.excludedPassages || 0,
        };
        await saveLedger(stateDir, ledger);
      }
    }
    // The adapter never mutates remote state on its own; shared is only exact publisher readback.
    return { status: counts.failed ? 'failed' : 'ok', detail: 'bundles processed', counts };
  } finally {
    await releaseOwnerLock(path.join(stateDir, 'adapter.lock'), lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runBundles({ dir: path.resolve(process.argv[2] || 'data/automation/hermes/bundles'), max: Number(process.argv[3]) || 4 })
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => { console.error(stableCategory(error)); process.exitCode = 1; });
}

export { PROMPT_VERSION, SCHEMA, validateBundle };
