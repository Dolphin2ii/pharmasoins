#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GRAPH_ID, dkgRequest, triplesForEntity } from './dkg.mjs';
import { legacyRightsEvidence, originalTextChars, reuseFailureCategory, verifyOriginalPassages, verifyResolvedRights } from './resolve-source-reuse.mjs';
import { verifySourceReceipt } from './source-integrity.mjs';
import { payloadHash } from './curate.mjs';
import { parseSourceEvidence } from './source-evidence.mjs';
import { acquireOwnerLock, releaseOwnerLock } from './owner-lock.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_SOURCE = 32 * 1024 * 1024;
const MAX_FILE = 256 * 1024;
const MAX_ORIGINAL = 8 * 1024 * 1024;
const EXCERPT_DIR = path.join(root, 'data', 'opq-excerpts');
const STATUS = 'automatically curated; not human verified';
const POLICIES = new Set(['OPQ-partial-reproduction', 'INESSS-attribution', 'INESSS-noncommercial-attribution']);
const sha = value => createHash('sha256').update(value).digest('hex');
class LegacyBlocked extends Error {
  constructor(category, message = 'Legacy accounting prerequisites are not independently verified') {
    super(message); this.name = 'LegacyBlocked'; this.category = category;
  }
}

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
    if (size > limit) throw new Error('Invalid or oversized file');
    return bytes.subarray(0, size);
  } finally { await handle.close(); }
}

async function directory(target) {
  const absolute = path.resolve(target);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (!(await fs.lstat(current)).isDirectory()) throw new Error('Directory symlink or non-directory refused');
  }
  return absolute;
}

function binding(value) {
  return typeof value === 'string' ? value : value?.type === 'uri' ? value.value : JSON.stringify(value?.value);
}

// Read-only exact SWM check, matching the publication verifier's literal encoding.
async function remoteExact(request, quads) {
  const subjects = [...new Set(quads.map(quad => quad.subject))];
  const response = await request('POST', '/api/query', {
    contextGraphId: GRAPH_ID,
    view: 'shared-working-memory',
    sparql: `SELECT DISTINCT ?s ?p ?o WHERE { VALUES ?s { ${subjects.map(id => `<${id}>`).join(' ')} } ?s ?p ?o } LIMIT ${quads.length + 1}`,
  });
  const rows = response?.results?.bindings ?? response?.result?.bindings ?? response?.result?.results?.bindings;
  if (!Array.isArray(rows) || rows.length > quads.length) throw new LegacyBlocked('swm-mismatch');
  const actual = rows.map(row => JSON.stringify([binding(row.s), binding(row.p), binding(row.o)])).sort();
  const expected = [...new Set(quads.map(quad => JSON.stringify([quad.subject, quad.predicate, quad.object])))].sort();
  if (!actual.length) throw new LegacyBlocked('swm-absent');
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new LegacyBlocked('swm-mismatch');
}

// Legacy OPQ records written by an older route carry the original PDF hash and page only inside
// the receipt-bound source segment, not in rightsEvidence. The shared helper derives the two absent
// values; never override a present value and never invent a grant.
function validateEligibility(eligibility, source, sourceHash) {
  if (!eligibility || typeof eligibility !== 'object' || Array.isArray(eligibility)) throw new LegacyBlocked('eligibility-invalid');
  if (eligibility.version !== 1 || eligibility.sourceHash !== sourceHash) throw new LegacyBlocked('eligibility-source-mismatch');
  if (!POLICIES.has(eligibility.policy)) throw new LegacyBlocked('eligibility-policy-unsupported');
  const rights = eligibility.rightsEvidence;
  if (!rights || typeof rights !== 'object' || typeof rights.url !== 'string' || typeof rights.quote !== 'string'
    || typeof rights.locator !== 'string' || typeof eligibility.attribution !== 'string'
    || !Array.isArray(eligibility.sourceUrls) || !eligibility.sourceUrls.includes(rights.url)) throw new LegacyBlocked('eligibility-invalid');
  const graph = source['@graph'];
  if (!Array.isArray(graph) || !graph.length || graph.some(entity => entity.sourceDocument?.['@id'] !== rights.url)) throw new LegacyBlocked('eligibility-source-mismatch');
  // Present metadata is never overridden, even when it is invalid.
  if (rights.originalSha256 !== undefined || rights.pageNumber !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(rights.originalSha256 || '') || !Number.isInteger(rights.pageNumber) || rights.pageNumber < 1) throw new LegacyBlocked('original-unverified');
    return { rights, derived: null };
  }
  if (eligibility.policy !== 'OPQ-partial-reproduction') throw new LegacyBlocked('original-unverified');
  const derived = legacyRightsEvidence(source, rights);
  if (derived.status !== 'derived') throw new LegacyBlocked(derived.reason || 'original-unverified');
  return { rights, derived: { originalSha256: derived.originalSha256, pageNumber: derived.pageNumber, segment: derived.segment } };
}

// Only the fixed local excerpt directory is consulted; the file is found by content hash, never by
// a path supplied in metadata. Symlinks, non-files and oversize inputs fail closed.
async function readExcerpt(dir, originalSha256) {
  const safe = await directory(dir);
  const names = (await fs.readdir(safe)).filter(name => name.endsWith('.pdf')).sort();
  if (!names.length || names.length > 100) throw new LegacyBlocked('original-artifact-missing');
  const matches = [];
  for (const name of names) {
    const file = path.join(safe, name);
    let stat;
    try { stat = await fs.lstat(file); } catch { throw new LegacyBlocked('original-invalid'); }
    if (!stat.isFile() || stat.isSymbolicLink()) throw new LegacyBlocked('state-unsafe');
    let bytes;
    try { bytes = await readBounded(file, MAX_ORIGINAL); }
    catch (error) { throw new LegacyBlocked(error.code === 'ELOOP' ? 'state-unsafe' : 'original-invalid'); }
    if (sha(bytes) === originalSha256) matches.push({ name, path: file, bytes });
  }
  if (matches.length > 1) throw new LegacyBlocked('original-hash-ambiguous');
  if (!matches.length) throw new LegacyBlocked('original-artifact-missing');
  if (matches[0].bytes.subarray(0, 5).toString() !== '%PDF-') throw new LegacyBlocked('original-invalid');
  return matches[0];
}

function validateAsset(payload, eligibilityHash, rights, attribution, policy) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload['@graph']) || payload['@graph'].length < 1 || payload['@graph'].length > 20) throw new LegacyBlocked('payload-invalid');
  const passages = [];
  for (const entity of payload['@graph']) {
    let evidence;
    try { evidence = parseSourceEvidence(entity); } catch { throw new LegacyBlocked('payload-evidence-invalid'); }
    if (entity.publicationStatus !== STATUS || entity.humanVerification !== 'not-human-verified'
      || entity.needsHumanReview !== true || entity.reviewStatus !== 'automatically-curated'
      || entity.reusePolicy !== policy || entity.reuseEligibilityHash !== eligibilityHash
      || entity.reuseRightsUrl?.['@id'] !== rights.url || entity.reuseRightsQuote !== rights.quote
      || entity.reuseRightsLocator !== rights.locator || entity.reuseAttribution !== attribution
      || entity.sourceDocument?.['@id'] !== rights.url) throw new LegacyBlocked('payload-provenance-mismatch');
    passages.push({ sourceDocument: entity.sourceDocument?.['@id'], sourceQuote: entity.sourceQuote, pageNumber: entity.pageNumber }, ...evidence);
  }
  if (passages.length > 20) throw new LegacyBlocked('payload-evidence-invalid');
  return passages;
}

function verificationCategory(error, fallback) {
  const text = String(error?.message || '');
  if (/Passage is not supported by the independently extracted original page/i.test(text)) return 'passage-mismatch';
  if (/Passage page or source is not bound|Original passage list out of bounds|Verified original identity required/i.test(text)) return 'passage-binding-mismatch';
  if (/Original rights hash mismatch/i.test(text)) return 'original-hash-mismatch';
  if (/Rights page outside bounded original/i.test(text)) return 'rights-page-out-of-bounds';
  const category = reuseFailureCategory(error);
  return category === 'unexpected-reuse-error' ? fallback : category;
}

export async function verifyRecord({ inbox, slug, request, excerptDir = EXCERPT_DIR }) {
  const dir = await directory(path.join(inbox, slug));
  const allNames = await fs.readdir(dir);
  if (allNames.length > 1000) throw new LegacyBlocked('directory-limit');
  const names = allNames;
  const sourceName = `${slug}.jsonld`;
  if (!names.includes(sourceName)) throw new LegacyBlocked('source-missing');
  const sourceText = (await readBounded(path.join(dir, sourceName), MAX_SOURCE)).toString('utf8');
  const sourceHash = sha(sourceText);
  const source = JSON.parse(sourceText);
  await verifySourceReceipt({ dir, slug, payload: source });
  if (!names.includes('publication-eligibility.json')) throw new LegacyBlocked('eligibility-missing');
  const eligibilityText = (await readBounded(path.join(dir, 'publication-eligibility.json'), MAX_FILE)).toString('utf8');
  const eligibility = JSON.parse(eligibilityText);
  const { rights, derived } = validateEligibility(eligibility, source, sourceHash);
  const artifactName = 'publication-original.pdf';
  let artifactBytes = null;
  try { artifactBytes = await readBounded(path.join(dir, artifactName), MAX_ORIGINAL); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new LegacyBlocked(error.code === 'ELOOP' ? 'state-unsafe' : 'original-invalid');
  }
  const artifactPresent = artifactBytes !== null;
  if (artifactPresent && artifactBytes.subarray(0, 5).toString() !== '%PDF-') throw new LegacyBlocked('original-invalid');
  if (artifactPresent && derived && sha(artifactBytes) !== derived.originalSha256) throw new LegacyBlocked('original-artifact-mismatch');
  if (!artifactPresent && !derived) throw new LegacyBlocked('original-artifact-missing');
  // A sidecar without its artifact is never a completed migration, even for a derived record.
  if (!artifactPresent && derived && names.includes('publication-accounting.json')) throw new LegacyBlocked('original-artifact-missing');
  const excerpt = artifactPresent ? null : await readExcerpt(excerptDir, derived.originalSha256);
  const originalSha256 = derived ? derived.originalSha256 : rights.originalSha256;
  const pageNumber = derived ? derived.pageNumber : rights.pageNumber;
  // Verification uses the folder artifact when present, otherwise a private temp copy of the exact
  // hash-bound local original; the temp copy is always removed and the inbox stays read-only.
  let tempDir = null;
  let verifyDir = dir;
  try {
    if (excerpt) {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-legacy-original-'));
      await fs.writeFile(path.join(tempDir, artifactName), excerpt.bytes, { mode: 0o600, flag: 'wx' });
      verifyDir = tempDir;
    }
    try {
      await verifyResolvedRights({ dir: verifyDir, source, rights: { ...rights, policy: eligibility.policy, originalSha256, pageNumber } });
    } catch (error) {
      throw new LegacyBlocked(verificationCategory(error, 'original-verification-failed'), error.message);
    }
    const originalChars = await originalTextChars({ dir: verifyDir }).catch(() => { throw new LegacyBlocked('original-conversion-failed'); });
    // Stored sizes may exceed the deterministic measurement only through the retired per-chunk
    // UTF-8 decoding (which could only inflate); a stored size below it is refused.
    if (eligibility.originalChars !== undefined && eligibility.originalChars < originalChars) throw new LegacyBlocked('eligibility-chars-mismatch');
    const assets = names.filter(name => /^automated-[a-f0-9]{64}\.jsonld$/.test(name)).sort();
    if (!assets.length) throw new LegacyBlocked('published-asset-missing');
    const eligibilityHash = sha(eligibilityText);
    const payloadHashes = [];
    for (const asset of assets) {
      const payload = JSON.parse((await readBounded(path.join(dir, asset), MAX_FILE)).toString('utf8'));
      const hash = payloadHash(payload);
      if (asset !== `automated-${hash}.jsonld`) throw new LegacyBlocked('payload-hash-mismatch');
      const receiptName = `automated-${hash}.receipt.json`;
      if (!names.includes(receiptName)) throw new LegacyBlocked('receipt-missing');
      const receipt = JSON.parse((await readBounded(path.join(dir, receiptName), MAX_FILE)).toString('utf8'));
      const quads = payload['@graph'].flatMap(triplesForEntity);
      const base = { contextGraphId: GRAPH_ID, sourceSlug: slug, payloadHash: hash, assetName: `automated-${hash}`, triples: quads.length,
        candidates: payload['@graph'].length, publicationStatus: STATUS, humanVerification: 'not-human-verified' };
      if (Object.keys(base).some(key => receipt[key] !== base[key]) || receipt.shared !== true || !Number.isFinite(Date.parse(receipt.sharedAt))) throw new LegacyBlocked('receipt-mismatch');
      const passages = validateAsset(payload, eligibilityHash, rights, eligibility.attribution, eligibility.policy);
      try { await verifyOriginalPassages({ dir: verifyDir, rights: { url: rights.url, originalSha256 }, passages }); }
      catch (error) {
        throw new LegacyBlocked(verificationCategory(error, 'passage-verification-failed'), error.message);
      }
      try { await remoteExact(request, quads); }
      catch (error) {
        if (error instanceof LegacyBlocked) throw error;
        throw new LegacyBlocked('swm-unavailable');
      }
      payloadHashes.push(hash);
    }
    const expectedAccounting = { version: 1, sourceHash, url: rights.url, originalSha256, originalChars, historicalPayloadHashes: [...payloadHashes].sort() };
    const accountingPath = path.join(dir, 'publication-accounting.json');
    let accountingPresent = false;
    try {
      const existing = JSON.parse((await readBounded(accountingPath, MAX_FILE)).toString('utf8'));
      accountingPresent = true;
      const sameKeys = JSON.stringify(Object.keys(existing).sort()) === JSON.stringify(Object.keys(expectedAccounting).sort());
      const sameImmutable = existing.version === expectedAccounting.version
        && existing.sourceHash === expectedAccounting.sourceHash
        && existing.url === expectedAccounting.url
        && existing.originalSha256 === expectedAccounting.originalSha256
        && JSON.stringify(existing.historicalPayloadHashes) === JSON.stringify(expectedAccounting.historicalPayloadHashes);
      // A stored size at or above the deterministic measurement is compatible (retired decoder
      // inflation); below it is a conflict and is refused.
      if (!sameKeys || !sameImmutable || !Number.isSafeInteger(existing.originalChars) || existing.originalChars < originalChars) {
        throw new LegacyBlocked('accounting-conflict');
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return { slug, dir, sourceHash, originalSha256, originalChars, payloadHashes, expectedAccounting, accountingPresent,
      derived: derived || null,
      artifact: { present: artifactPresent, createFrom: excerpt ? { path: excerpt.path, name: excerpt.name, sha256: originalSha256 } : null } };
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  }
}

function sanitize(record) {
  let host = '';
  try { host = new URL(record.expectedAccounting.url).hostname; } catch { /* keep empty */ }
  return { slugHash: sha(record.slug).slice(0, 16), host, originalSha256: record.originalSha256.slice(0, 16),
    originalChars: record.originalChars, payloads: record.payloadHashes.map(hash => hash.slice(0, 16)),
    derived: Boolean(record.derived),
    state: record.accountingPresent ? 'already-migrated' : 'eligible' };
}

export async function planLegacyAccounting({ inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox'), request = dkgRequest, excerptDir = EXCERPT_DIR } = {}) {
  inbox = await directory(inbox);
  const slugs = [];
  for await (const entry of await fs.opendir(inbox)) {
    if (slugs.length > 1000) throw new Error('Legacy accounting scan limit exceeded');
    if (!entry.isDirectory() || entry.name.startsWith('.') || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(entry.name)) continue;
    let names;
    try { names = await fs.readdir(path.join(inbox, entry.name)); } catch { continue; }
    if (names.some(name => /^automated-[a-f0-9]{64}\.jsonld$/.test(name))) slugs.push(entry.name);
  }
  slugs.sort();
  const eligible = [], blocked = [];
  for (const slug of slugs) {
    try { eligible.push(await verifyRecord({ inbox, slug, request, excerptDir })); }
    catch (error) {
      blocked.push({ slugHash: sha(slug).slice(0, 16), category: error instanceof LegacyBlocked ? error.category : 'unexpected-migration-error',
        detail: error instanceof LegacyBlocked ? error.message.slice(0, 160) : undefined });
    }
  }
  // Same original hash must measure to one size across the component before any accounting is written.
  const sizes = new Map();
  for (const record of eligible) {
    const prior = sizes.get(record.originalSha256);
    if (prior !== undefined && prior !== record.originalChars) {
      record.componentConflict = true;
      for (const other of eligible.filter(item => item.originalSha256 === record.originalSha256)) other.componentConflict = true;
    }
    sizes.set(record.originalSha256, record.originalChars);
  }
  for (const record of eligible.filter(item => item.componentConflict)) {
    blocked.push({ slugHash: sha(record.slug).slice(0, 16), category: 'component-size-mismatch' });
    record.blocked = true;
  }
  const ready = eligible.filter(record => !record.blocked);
  return {
    mode: 'dry-run', scanned: slugs.length, eligible: ready.filter(record => !record.accountingPresent).length,
    alreadyMigrated: ready.filter(record => record.accountingPresent).length,
    blocked: blocked.length, records: ready.map(sanitize).sort((a, b) => a.slugHash.localeCompare(b.slugHash)),
    blockedRecords: blocked.sort((a, b) => a.slugHash.localeCompare(b.slugHash)),
    _ready: ready, _blocked: blocked, _inbox: inbox,
  };
}

export async function applyLegacyAccounting({ inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox'), request = dkgRequest, backupRoot = path.join(root, 'data', 'migration'), excerptDir = EXCERPT_DIR } = {}) {
  const plan = await planLegacyAccounting({ inbox, request, excerptDir });
  const pending = plan._ready.filter(record => !record.accountingPresent);
  if (!pending.length) return { ...withoutInternal(plan), mode: 'apply', applied: 0, appliedArtifacts: 0, manifest: null };
  const batchLock = await acquireOwnerLock(path.join(plan._inbox, '.publication-batch.lock'), { busyError: 'Publication batch is running; stop workers before migration' });
  const budgetLock = await acquireOwnerLock(path.join(plan._inbox, '.publication-budget.lock'), { busyError: 'Publication budget is running; stop workers before migration' });
  try {
    // Re-verify under the publication transaction locks so an old/new accounting race cannot bind stale inputs.
    for (const record of pending) {
      const again = await verifyRecord({ inbox: plan._inbox, slug: record.slug, request, excerptDir });
      if (again.sourceHash !== record.sourceHash || again.originalSha256 !== record.originalSha256
        || again.originalChars !== record.originalChars || JSON.stringify(again.payloadHashes) !== JSON.stringify(record.payloadHashes)
        || again.accountingPresent) throw new Error('Legacy migration inputs changed; aborting without further writes');
      // A concurrent copy may have supplied the artifact since planning; apply the current state.
      record.derived = again.derived;
      record.artifact = again.artifact;
    }
    // Hash every pre-existing file before the first write so the manifest proves nothing was rewritten.
    for (const record of pending) {
      record.preWriteFiles = [];
      for (const name of (await fs.readdir(record.dir)).sort()) {
        if (name === 'publication-original.pdf' || name === 'publication-accounting.json') continue;
        const bytes = await readBounded(path.join(record.dir, name), MAX_SOURCE);
        record.preWriteFiles.push({ name, bytes: bytes.length, sha256: sha(bytes) });
      }
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const manifestDir = path.join(backupRoot, `legacy-accounting-${stamp}`);
    await fs.mkdir(manifestDir, { recursive: true, mode: 0o700 });
    const manifest = {
      version: 1, createdAt: new Date().toISOString(), tool: 'migrate-legacy-accounting.mjs',
      records: pending.map(record => ({ slugHash: sha(record.slug).slice(0, 16), sourceHash: record.sourceHash, originalSha256: record.originalSha256,
        originalChars: record.originalChars, payloadHashes: record.payloadHashes, derived: record.derived,
        artifactPath: path.join(record.slug, 'publication-original.pdf'),
        artifactAction: record.artifact.createFrom ? 'create' : 'verify-existing',
        artifactSource: record.artifact.createFrom ? path.relative(root, record.artifact.createFrom.path) : null,
        willCreate: { artifact: Boolean(record.artifact.createFrom), accounting: true },
        accountingPath: path.join(record.slug, 'publication-accounting.json'),
        preWriteFiles: record.preWriteFiles })),
      blocked: plan.blockedRecords,
      rollback: 'Remove only files this run created: an artifact marked willCreate.artifact that was absent at manifest time, and the accounting file. preWriteFiles lists every file that existed before the run; never remove one of those. Remove nothing after a publication used it, and only under explicit owner action.',
    };
    const manifestPath = path.join(manifestDir, 'manifest.json');
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    let applied = 0, appliedArtifacts = 0;
    for (const record of pending) {
      const artifactFile = path.join(record.dir, 'publication-original.pdf');
      if (record.artifact.createFrom) {
        const source = await readExcerpt(excerptDir, record.originalSha256);
        try {
          await fs.writeFile(artifactFile, source.bytes, { mode: 0o600, flag: 'wx' });
          appliedArtifacts++;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          const existing = await readBounded(artifactFile, MAX_ORIGINAL);
          if (sha(existing) !== record.originalSha256) throw new Error('Existing derived original differs; refusing to overwrite');
        }
      }
      // Never record success, or write accounting, while the artifact is absent or changed.
      const actualArtifact = await readBounded(artifactFile, MAX_ORIGINAL).catch(() => null);
      if (!actualArtifact || sha(actualArtifact) !== record.originalSha256) throw new Error('Original artifact missing or changed; refusing accounting');
      const file = path.join(record.dir, 'publication-accounting.json');
      const content = `${JSON.stringify(record.expectedAccounting, null, 2)}\n`;
      try {
        await fs.writeFile(file, content, { mode: 0o600, flag: 'wx' });
        applied++;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const existing = await readBounded(file, MAX_FILE);
        if (existing.toString('utf8') !== content) throw new Error('Existing accounting record differs; refusing to overwrite');
      }
    }
    return { ...withoutInternal(plan), mode: 'apply', applied, appliedArtifacts, manifest: manifestPath };
  } finally {
    await releaseOwnerLock(path.join(plan._inbox, '.publication-budget.lock'), budgetLock);
    await releaseOwnerLock(path.join(plan._inbox, '.publication-batch.lock'), batchLock);
  }
}

function withoutInternal(plan) {
  const { _ready, _blocked, _inbox, ...safe } = plan;
  return safe;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const dryRun = args.includes('--dry-run') || !apply;
  if (apply && args.includes('--dry-run')) throw new Error('Use either --dry-run or --apply, not both');
  const inboxArg = args.find(arg => arg.startsWith('--inbox='))?.slice(8);
  if (args.some(arg => !arg.startsWith('--inbox=') && !['--dry-run', '--apply'].includes(arg))) throw new Error('Usage: migrate-legacy-accounting.mjs [--dry-run|--apply] [--inbox=PATH]');
  const inbox = inboxArg || process.env.AIPHARM_INBOX || path.join(root, 'inbox');
  const result = dryRun ? await planLegacyAccounting({ inbox }) : await applyLegacyAccounting({ inbox });
  console.log(JSON.stringify({ ...withoutInternal(result), _ready: undefined, _blocked: undefined, _inbox: undefined }, null, 2));
  if (!dryRun && result.blocked) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof LegacyBlocked ? `Legacy accounting blocked: ${error.category}` : error.message);
    process.exitCode = 1;
  });
}
