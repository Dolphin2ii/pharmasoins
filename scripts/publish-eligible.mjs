#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareReview } from './prepare-review.mjs';
import { verifySourceReceipt } from './source-integrity.mjs';
import { graphOriginalHash, HTML_EXTRACTION, formatForUrl, legacyRightsEvidence, originalTextChars, reuseFailureCategory, verifyOriginalArtifact, verifyOriginalPassages, verifyResolvedRights } from './resolve-source-reuse.mjs';
import { acquireOwnerLock, assertOwnerLock, releaseOwnerLock } from './owner-lock.mjs';
import { assertPublicIds, INTAKE_PHI, payloadHash } from './curate.mjs';
import { parseSourceEvidence } from './source-evidence.mjs';
import { GRAPH_ID, chunk, dkgRequest, triplesForEntity } from './dkg.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const encode = value => `${JSON.stringify(value, null, 2)}\n`;
const MAX = 256 * 1024;
const NS = 'https://aipharmagent.com/ontology#';
const STATUS = 'automatically curated; not human verified';
const artifactFor = (mediaType) => mediaType === 'text/html' ? 'publication-original.html' : 'publication-original.pdf';
const DAY_MS = 24 * 60 * 60 * 1000;
// Stable, sanitized operator categories. Integrity gaps are reported separately from ordinary rights blocks.
const INTEGRITY_ACTIONS = {
  'publication-accounting-missing': 'Published artifacts have no write-once accounting record. Keep the source private; verify its original, hash and receipt manually. Do not reconstruct or migrate accounting without exact evidence and owner approval.',
  'publication-accounting-mismatch': 'Accounting no longer matches the staged source or original. Keep private and inspect the exact artifacts; do not regenerate or overwrite them.',
  'publication-receipt-mismatch': 'A committed receipt does not match its payload. Manual integrity review is required before any retry.',
  'original-artifact-missing': 'The independently verified original PDF is missing or invalid. Keep private; restore only an exact independently verified original.',
  'original-artifact-mismatch': 'The original PDF does not match the recorded hash, pages or copy permission. Keep private and re-resolve from the authoritative source.',
  'original-copy-prohibited': 'The original explicitly forbids copying. Keep private; this is a rights restriction, not a missing artifact.',
  'original-inspection-failed': 'The original PDF could not be independently inspected or converted. Keep private and inspect the artifact manually.',
  'permission-unverified': 'No exact source permission could be verified in the present original. Keep private.',
  'eligibility-record-integrity': 'The rights record does not satisfy its own provenance shape. Keep private and review the exact record.',
  'historical-payload-mismatch': 'A historical published payload no longer matches its accounting. Manual integrity review is required.',
  'publication-state-changed': 'Publication inputs changed during the attempt. Re-intake or re-resolve the source before retrying.',
  'privacy-screening-failed': 'The publication payload triggered privacy screening. Keep private and review before retrying.',
  'publication-limit-exceeded': 'A hard publication bound was exceeded. Inspect the source; no automatic retry.',
  'unexpected-publication-error': 'Unexpected publication error. Inspect the private journal; do not bypass the gates.',
};
const SOFT_INTEGRITY = new Set(['publication-accounting-missing', 'publication-accounting-mismatch', 'eligibility-record-integrity', 'original-artifact-missing']);
const BLOCK_ACTIONS = {
  'no-candidates': 'The current proposal has no candidates. No action; a future extraction may add evidence.',
  'no-public-eligibility': 'No exact source-bound public reuse eligibility is recorded. Keep private until verified rights exist.',
  'rights-limit': 'An excerpt or reuse limit blocks publication. Keep private; no automatic bypass.',
  'unknown-policy': 'No supported exact reuse policy is recorded. Keep private.',
  'eligibility-blocked': 'Publication eligibility is not established. Keep private.',
};
// Older deferrals without an explicit severity: known ordinary blocks and known legacy integrity
// blocks are non-hard; unknown categories stay hard.
const NONHARD_COMPAT = new Set([...Object.keys(BLOCK_ACTIONS), ...SOFT_INTEGRITY]);
function integrityCategory(message) {
  const text = String(message || '');
  if (/Immutable publication accounting missing|accounting is missing or does not match|No verified publication accounting component/i.test(text)) return 'publication-accounting-missing';
  if (/Immutable publication accounting (?:source|original) mismatch|Invalid immutable publication accounting/i.test(text)) return 'publication-accounting-mismatch';
  if (/Committed publication receipt/i.test(text)) return 'publication-receipt-mismatch';
  if (/Historical publication (?:payload hash|accounting binding)/i.test(text)) return 'historical-payload-mismatch';
  if (/Publication inputs changed|Source changed/i.test(text)) return 'publication-state-changed';
  if (/Possible PHI|privacy refusal/i.test(text)) return 'privacy-screening-failed';
  if (/limit exceeded|triple limit/i.test(text)) return 'publication-limit-exceeded';
  if (/Original (?:artifact|rights hash)|Original PDF (?:page metadata invalid|forbids copying)/i.test(text)) return 'original-artifact-mismatch';
  return 'unexpected-publication-error';
}
class PublicationIntegrityError extends Error {
  constructor(category, message) { super(message); this.name = 'PublicationIntegrityError'; this.category = category; this.action = INTEGRITY_ACTIONS[category]; }
}
// These hosts establish original-publisher scope only, never permission to reuse.
const ORIGINAL_HOSTS = new Set(['www.inesss.qc.ca', 'inesss.qc.ca', 'www.ramq.gouv.qc.ca', 'ramq.gouv.qc.ca', 'www.opq.org', 'opq.org', 'www.publicationsduquebec.gouv.qc.ca', 'www.legisquebec.gouv.qc.ca', 'legisquebec.gouv.qc.ca', 'msss.gouv.qc.ca', 'publications.msss.gouv.qc.ca']);

async function directory(dir) {
  const absolute = path.resolve(dir);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (!(await fs.lstat(current)).isDirectory()) throw new Error('Directory symlink or non-directory refused');
  }
  return absolute;
}
async function read(file, limit = MAX) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid or oversized regular file');
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const result = await handle.read(bytes, size, bytes.length - size, null);
      if (!result.bytesRead) break;
      size += result.bytesRead;
    }
    if (size > limit) throw new Error('Oversized file');
    return bytes.subarray(0, size).toString('utf8');
  } finally { await handle.close(); }
}
async function immutable(file, text) {
  if (Buffer.byteLength(text) > MAX) throw new Error('Publication file exceeds limit');
  try { await fs.writeFile(file, text, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST' || await read(file) !== text) throw error; }
}

// Serialize every overlapping accounting identity; sorted acquisition avoids deadlock.
async function acquireOriginalLocks(inbox, identities, timeoutMs = 30000) {
  const locks = [];
  try {
    for (const identity of [...new Set(identities)].sort()) {
      const lock = path.join(inbox, `.publication-original-${digest(identity)}.lock`);
      locks.push({ lock, token: await acquireOwnerLock(lock, { timeoutMs, busyError: 'Original publication budget is busy; retry later' }) });
    }
    return locks;
  } catch (error) {
    for (const { lock, token } of locks) await releaseOwnerLock(lock, token);
    throw error;
  }
}
async function releaseOriginalLocks(locks) {
  for (const { lock, token } of locks) await releaseOwnerLock(lock, token);
}
async function accountingFor(dir) {
  try {
    const record = JSON.parse(await read(path.join(dir, 'publication-accounting.json')));
    if (record?.version !== 1 || !/^[a-f0-9]{64}$/.test(record.sourceHash || '')
      || !/^[a-f0-9]{64}$/.test(record.originalSha256 || '') || typeof record.url !== 'string' || !record.url
      || !Number.isSafeInteger(record.originalChars) || record.originalChars < 1) throw new Error('Invalid immutable publication accounting');
    // The format fields are additive: absent means the historical PDF artifact. An HTML record must
    // name the exact deterministic rendering so renderer drift fails closed.
    if (record.originalMediaType !== undefined && !['application/pdf', 'text/html'].includes(record.originalMediaType)) throw new Error('Invalid immutable publication accounting');
    if (record.originalExtraction !== undefined && record.originalExtraction !== HTML_EXTRACTION) throw new Error('Invalid immutable publication accounting');
    if (record.originalMediaType === 'text/html' && record.originalExtraction !== HTML_EXTRACTION) throw new Error('Invalid immutable publication accounting');
    if (record.originalMediaType === 'application/pdf' && record.originalExtraction !== undefined) throw new Error('Invalid immutable publication accounting');
    if (record.historicalPayloadHashes !== undefined && (!Array.isArray(record.historicalPayloadHashes)
      || record.historicalPayloadHashes.length < 1 || record.historicalPayloadHashes.length > 1000
      || record.historicalPayloadHashes.some(hash => !/^[a-f0-9]{64}$/.test(hash))
      || new Set(record.historicalPayloadHashes).size !== record.historicalPayloadHashes.length)) throw new Error('Invalid historical payload binding');
    return record;
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function embeddedOriginalHash(dir, slug) {
  try {
    const source = JSON.parse(await read(path.join(dir, `${slug}.jsonld`)));
    const declared = graphOriginalHash(source['@graph']);
    if (declared.declared) {
      if (!declared.hash) throw new Error('Original hash declaration is ambiguous');
      return declared.hash;
    }
    const sourceHash = source['@graph']?.[0]?.sourceHash;
    return /^[a-f0-9]{64}$/.test(sourceHash || '') ? sourceHash : '';
  } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
async function originalLockIdentities(dir) {
  try {
    const accounting = await accountingFor(dir);
    if (accounting) return [`sha256:${accounting.originalSha256}`, `url:${accounting.url}`];
    const record = JSON.parse(await read(path.join(dir, 'publication-eligibility.json')));
    const identities = [];
    // Accounting matches on verified hash OR URL; lock both so same-URL/new-hash and
    // same-hash/alternate-URL publications cannot cross the shared cap.
    const embedded = await embeddedOriginalHash(dir, path.basename(dir));
    const originalSha256 = record?.rightsEvidence?.originalSha256 || embedded;
    if (typeof originalSha256 === 'string' && /^[a-f0-9]{64}$/.test(originalSha256)) identities.push(`sha256:${originalSha256}`);
    if (typeof record?.rightsEvidence?.url === 'string') identities.push(`url:${record.rightsEvidence.url}`);
    return identities;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    // A present but invalid/unsafe accounting record is a hard integrity failure, not missing.
    throw new PublicationIntegrityError('publication-accounting-mismatch', 'Immutable publication accounting is invalid');
  }
}
function publicOriginal(value) {
  assertPublicIds({ sourceDocument: value }, 'eligibility');
  const url = new URL(value);
  if (url.protocol !== 'https:' || !ORIGINAL_HOSTS.has(url.hostname)) throw new EligibilityBlocked('Authoritative original required');
  return url;
}
class EligibilityBlocked extends Error {
  constructor(message, category = 'eligibility-blocked') { super(message); this.category = category; }
}
// A safe fail-closed block caused by missing/mismatched local provenance; keep distinct from ordinary rights blocks.
class PublicationIntegrityBlocked extends EligibilityBlocked {
  constructor(category, message) { super(message, category); this.integrity = true; }
}
async function reuseEligible(record, evidence, sourceHash, sources, source, dir) {
  if (record.version !== 1 || record.sourceHash !== sourceHash || record.authoritativeOriginal !== true
    || record.reuseScope !== 'public-evidence-excerpts-and-derived-claims' || record.permission !== 'permitted'
    || !Array.isArray(record.sourceUrls) || JSON.stringify([...record.sourceUrls].sort()) !== JSON.stringify([...sources].sort())) {
    throw new EligibilityBlocked('Missing exact source-bound public reuse eligibility', 'no-public-eligibility');
  }
  const rights = record.rightsEvidence;
  const grants = {
    'OPQ-partial-reproduction': 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.',
    'INESSS-attribution': 'Toute reproduction totale ou partielle de ce document est autorisée, à condition que la source soit mentionnée.',
    'INESSS-noncommercial-attribution': 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.',
  };
  if (grants[record.policy]) {
    const permission = grants[record.policy];
    const segment = source['@graph']?.[rights?.segment];
    const declared = graphOriginalHash(source['@graph']);
    if (declared.declared && !declared.hash) throw new PublicationIntegrityBlocked('eligibility-record-integrity', 'Original hash declaration is ambiguous');
    const embedded = declared.declared ? declared.hash : undefined;
    const sourceHashCandidate = source['@graph']?.[0]?.sourceHash;
    const originalSha256 = rights?.originalSha256 || embedded || (/^[a-f0-9]{64}$/.test(sourceHashCandidate || '') ? sourceHashCandidate : '');
    if (!rights || typeof rights.url !== 'string' || typeof rights.quote !== 'string' || !sources.has(rights.url)
      || publicOriginal(rights.url).hostname.replace(/^www\./, '') !== (record.policy.startsWith('INESSS') ? 'inesss.qc.ca' : 'opq.org')
      || typeof rights.locator !== 'string' || !rights.locator.trim() || rights.locator.length > 500
      || typeof record.attribution !== 'string' || !record.attribution.includes(rights.url) || record.attribution.length > 2000
      || !/^[a-f0-9]{64}$/.test(originalSha256)) throw new PublicationIntegrityBlocked('eligibility-record-integrity', 'Exact original rights provenance required');
    if (rights.segment !== undefined) {
      if (!Number.isInteger(rights.segment) || rights.segment < 0 || !segment || !segment.sourceQuote?.includes(rights.quote)
        || segment.sourceDocument?.['@id'] !== rights.url || rights.quote.replace(/\s+/g, ' ').trim() !== permission
        || !/^[a-f0-9]{64}$/.test(segment.sourceHash || '') || !Number.isInteger(segment.pageNumber)
        || source['@graph'].some(item => item.sourceDocument?.['@id'] !== rights.url || item.sourceHash !== segment.sourceHash)) throw new PublicationIntegrityBlocked('eligibility-record-integrity', 'Source permission must be exact and source-bound with original hash/page');
    }
    const pageNumber = rights.pageNumber ?? segment?.pageNumber;
    // HTML support is additive: the record must name the format it was resolved from, and the URL
    // must agree. A PDF record and an HTML record can never be exchanged.
    const originalMediaType = record.originalMediaType ?? 'application/pdf';
    const expectedMediaType = formatForUrl(rights.url) === 'html' ? 'text/html' : 'application/pdf';
    if (originalMediaType !== expectedMediaType
      || (originalMediaType === 'text/html' && record.originalExtraction !== HTML_EXTRACTION)) {
      throw new PublicationIntegrityBlocked('eligibility-record-integrity', 'Original media type does not match the source format');
    }
    let verified;
    try {
      verified = await verifyResolvedRights({ dir, source, rights: { ...rights, policy: record.policy, originalSha256, pageNumber } });
    } catch (error) {
      // Only a genuinely absent legacy artifact keeps the prescribed soft integrity fallback.
      // A present artifact that fails independent verification is a differentiated hard failure.
      const missing = error?.code === 'ENOENT' && await fs.lstat(path.join(dir, artifactFor(originalMediaType))).then(() => false, () => true);
      if (missing) throw new PublicationIntegrityBlocked('original-artifact-missing', 'Independent original artifact and permission required for publication');
      const category = reuseFailureCategory(error);
      const hard = ['original-copy-prohibited', 'original-inspection-failed', 'privacy-screening-failed', 'permission-unverified'].includes(category)
        ? category : 'original-artifact-mismatch';
      throw new PublicationIntegrityError(hard, 'Independent original artifact and permission required for publication');
    }
    const measured = await originalTextChars({ dir, mediaType: originalMediaType });
    // Always use the deterministic measurement; a forged/omitted stored value cannot buy extra
    // excerpt space. The stored size is an upper bound only (the historical decoder could inflate
    // multi-byte characters); a present stored size below the measurement is a hard mismatch.
    if (record.originalChars !== undefined && measured > record.originalChars) {
      throw new PublicationIntegrityError('publication-accounting-mismatch', 'Original size mismatch');
    }
    let accounting;
    try { accounting = await accountingFor(dir); }
    catch { throw new PublicationIntegrityError('publication-accounting-mismatch', 'Immutable publication accounting is invalid'); }
    if (!accounting) {
      // Genuine ENOENT: the known legacy missing sidecar stays private attention.
      throw new PublicationIntegrityBlocked('publication-accounting-missing', 'Immutable publication accounting is missing; legacy source stays private');
    }
    if (accounting.sourceHash !== sourceHash || accounting.originalSha256 !== originalSha256
      || accounting.url !== rights.url || measured > accounting.originalChars
      || (accounting.originalMediaType ?? 'application/pdf') !== originalMediaType
      || (originalMediaType === 'text/html' && accounting.originalExtraction !== HTML_EXTRACTION)) {
      // A present sidecar with a different identity or an under-measured size is a hard mismatch.
      throw new PublicationIntegrityError('publication-accounting-mismatch', 'Immutable publication accounting does not match the verified original');
    }
    // The payload's binding field must equal the immutable accounting value written at resolution
    // (a pre-fix upper bound for historical folders); the cap above and downstream use the
    // deterministic measurement, never this stored value.
    record.originalChars = accounting.originalChars;
    return { hash: verified, rights: { ...rights, policy: record.policy, originalSha256, pageNumber } };
  }
  throw new EligibilityBlocked('Unknown public reuse policy; only exact source-contained OPQ or INESSS grants are currently supported', 'unknown-policy');
}

const ONT = 'https://aipharmagent.com/ontology#';
const SWM_IDENTITY_PREDICATES = { publicationStatus: `${ONT}publicationStatus` };
// Read-only bounded reconciliation of the complete committed SWM ledger. No local selector (payload
// subject, accounting binding, URL/hash alias or receipt) is consulted, so editing or deleting them
// cannot hide remote history from the budget cap. Over the row cap this fails closed.
async function committedLedger(request) {
  if (typeof request !== 'function') throw new Error('Committed publication history requires exact SWM reconciliation');
  // shortcut: one whole-ledger scan is capped at 20k triples (~500 publications); move to keyset
  // pagination (as scripts/reconcile-wm.mjs does) before the graph grows near that bound.
  const sparql = `SELECT DISTINCT ?s ?p ?o WHERE { ?s <${SWM_IDENTITY_PREDICATES.publicationStatus}> ${JSON.stringify(STATUS)} . ?s ?p ?o } LIMIT 20001`;
  const response = await request('POST', '/api/query', { contextGraphId: GRAPH_ID, view: 'shared-working-memory', sparql });
  const rows = response?.results?.bindings ?? response?.result?.bindings ?? response?.result?.results?.bindings;
  if (!Array.isArray(rows) || rows.length > 20000) throw new Error('Committed publication ledger limit exceeded');
  const remote = new Map();
  for (const row of rows) {
    const subject = binding(row.s);
    if (!remote.has(subject)) remote.set(subject, new Set());
    remote.get(subject).add(JSON.stringify([binding(row.s), binding(row.p), binding(row.o)]));
  }
  return new Map([...remote].map(([subject, triples]) => [subject, [...triples].sort()]));
}
export async function publishedCharsForOriginal(inbox, { url, originalSha256 }, { currentDir, currentAsset, currentHash }, request = null, { verifyRemote = true } = {}) {
  let scanned = 0, counted = 0, swmChecked = 0;
  const records = [];
  const parent = new Map();
  const find = (key) => {
    parent.set(key, parent.get(key) || key);
    while (parent.get(key) !== key) { parent.set(key, parent.get(parent.get(key))); key = parent.get(key); }
    return key;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  for await (const entry of await fs.opendir(inbox)) {
    if (++scanned > 1000) throw new Error('Cumulative budget scan limit exceeded');
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const other = path.join(inbox, entry.name);
    const names = await fs.readdir(other);
    const accounting = await accountingFor(other);
    if (!accounting) {
      // Intake that was never resolved has no original/publication artifacts. Any persisted
      // original, rights, eligibility or published payload means a write-once record is required;
      // deleting the record cannot erase spent budget.
      const residual = names.some((name) => name === 'publication-original.pdf' || name === 'publication-original.html' || name === 'publication-eligibility.json'
        || name === 'publication-rights.txt' || /^automated-.*\.(jsonld|receipt\.json)$/.test(name));
      if (!residual) continue;
      throw new Error('Immutable publication accounting missing; legacy source stays private');
    }
    const sourceText = await read(path.join(other, `${entry.name}.jsonld`));
    if (digest(sourceText) !== accounting.sourceHash) throw new Error('Immutable publication accounting source mismatch');
    const sourceGraph = JSON.parse(sourceText)['@graph'] || [];
    const declared = graphOriginalHash(sourceGraph);
    if (declared.declared && !declared.hash) throw new Error('Immutable publication accounting original mismatch');
    const sourceHash = sourceGraph[0]?.sourceHash;
    const originalSha256 = declared.declared ? declared.hash : sourceHash;
    if (!/^[a-f0-9]{64}$/.test(originalSha256 || '') || originalSha256 !== accounting.originalSha256
      || !sourceGraph.some((item) => item.sourceDocument?.['@id'] === accounting.url)) throw new Error('Immutable publication accounting original mismatch');
    const keys = [`sha256:${accounting.originalSha256}`, `url:${accounting.url}`];
    for (const key of keys) find(key);
    union(keys[0], keys[1]);
    const assets = names.filter((name) => /^automated-.*\.jsonld$/.test(name));
    const receipts = names.filter((name) => /^automated-.*\.receipt\.json$/.test(name));
    // A receipt is committed spend. It must have its exact payload in the same directory;
    // otherwise deleting the payload would silently refund the original's excerpt budget.
    for (const name of receipts) {
      const base = name.replace(/\.receipt\.json$/, '');
      if (!assets.includes(`${base}.jsonld`)) throw new Error('Committed publication receipt without its exact payload');
      const receipt = JSON.parse(await read(path.join(other, name)));
      const asset = JSON.parse(await read(path.join(other, `${base}.jsonld`)));
      if (receipt.assetName !== base || `automated-${receipt.payloadHash}` !== base
        || receipt.payloadHash !== payloadHash(asset) || receipt.shared !== true
        || !Number.isFinite(Date.parse(receipt.sharedAt))) throw new Error('Committed publication receipt does not match its payload');
    }
    if (accounting.historicalPayloadHashes) {
      // The binding is an exact historical subset that must still exist locally; additional
      // independently verified new-style/pending payloads in the same folder are allowed and
      // counted, but a bound payload can never be removed or replaced.
      for (const hash of accounting.historicalPayloadHashes) {
        if (!assets.includes(`automated-${hash}.jsonld`)) throw new Error('Historical payload binding does not match local payloads');
      }
    }
    records.push({
      other, hash: accounting.originalSha256, url: accounting.url, chars: accounting.originalChars, keys,
      mediaType: accounting.originalMediaType ?? 'application/pdf',
      source: { '@graph': sourceGraph }, sourceHash: accounting.sourceHash,
      historicalPayloadHashes: accounting.historicalPayloadHashes,
      assets, receipts: new Set(receipts.map((name) => name.replace(/\.receipt\.json$/, ''))),
    });
  }
  // Validate every persisted identity selector and payload before component selection and before the
  // remote ledger is accepted: a legacy record re-keyed out of the candidate component must still pass
  // the exact publication-bound evidence checks, and the validated payloads are reused below.
  const local = new Map();
  for (const record of records) {
    record.payloads = [];
    for (const name of record.assets) {
      counted++;
      if (counted > 1000) throw new Error('Cumulative budget payload limit exceeded');
      const asset = JSON.parse(await read(path.join(record.other, name)));
      const hash = payloadHash(asset);
      if (`automated-${hash}.jsonld` !== name) throw new Error('Historical publication payload hash mismatch');
      if (!Array.isArray(asset['@graph']) || !asset['@graph'].length) throw new Error('Historical publication payload is empty');
      const entities = asset['@graph'];
      // Ownership is decided by independently verified accounting/source/original bindings, never by
      // the containing directory: relocating a committed payload cannot strip its spend.
      const boundUrl = (value) => typeof value === 'string' ? value : value?.['@id'];
      for (const entity of entities) {
        if (boundUrl(entity.sourceDocument) !== record.url || boundUrl(entity.reuseRightsUrl) !== record.url
          || (entity.sourceHash !== undefined && entity.sourceHash !== record.sourceHash)
          || (entity.reuseOriginalSha256 !== undefined && entity.reuseOriginalSha256 !== record.hash)) {
          throw new Error('Committed publication payload is bound to a different verified original');
        }
        const quads = triplesForEntity(entity);
        const subject = quads[0]?.subject;
        if (!subject) continue;
        const triples = quads.map(quad => JSON.stringify([quad.subject, quad.predicate, quad.object])).sort();
        const prior = local.get(subject);
        if (prior && JSON.stringify(prior) !== JSON.stringify(triples)) throw new Error('Conflicting local historical publication identity');
        local.set(subject, triples);
      }
      const receipt = record.receipts.has(name.replace(/\.jsonld$/, ''));
      const quads = entities.flatMap(triplesForEntity);
      if (verifyRemote) {
        if (++swmChecked > 1000) throw new Error('Cumulative SWM verification limit exceeded');
        if (typeof request !== 'function') throw new Error('Publication budget requires exact SWM verification');
        let swm;
        try { swm = await remoteState(request, quads, 'shared-working-memory'); }
        catch { throw new Error('Historical publication payload is not exact in SWM'); }
        if (receipt && swm !== 'exact') throw new Error('Committed publication receipt requires exact SWM payload');
      }
      const historical = record.historicalPayloadHashes?.includes(hash) === true;
      const newStyle = !historical && entities.every((entity) => entity.reuseOriginalSha256 !== undefined && entity.reuseOriginalChars !== undefined);
      const mixed = entities.some((entity) => (entity.reuseOriginalSha256 !== undefined) !== (entity.reuseOriginalChars !== undefined));
      if (mixed) throw new Error('Historical publication accounting binding mismatch');
      // A folder with a historical binding may hold additional new-style/pending payloads, but a
      // payload outside the binding must still bind itself independently; otherwise it is refused.
      if (!historical && !newStyle) throw new Error('Historical publication accounting binding mismatch');
      let eligibilityText;
      let eligibility;
      if (historical) {
        // Legacy payloads predate reuseOriginal* fields. Bind them to the exact payload receipt and
        // re-verify the authoritative original/rights/eligibility; no asserted legacy flag is trusted.
        try { eligibilityText = await read(path.join(record.other, 'publication-eligibility.json')); }
        catch { throw new Error('Legacy publication eligibility missing'); }
        try { eligibility = JSON.parse(eligibilityText); } catch { throw new Error('Legacy publication eligibility invalid'); }
        if (eligibility?.version !== 1 || eligibility.sourceHash !== record.sourceHash
          || !Array.isArray(eligibility.sourceUrls) || !eligibility.sourceUrls.includes(record.url)
          || eligibility.rightsEvidence?.url !== record.url
          || !['OPQ-partial-reproduction', 'INESSS-attribution', 'INESSS-noncommercial-attribution'].includes(eligibility.policy)) throw new Error('Legacy publication eligibility binding mismatch');
        // A legacy OPQ record may carry the original hash/page only in the receipt-bound source
        // segment. Use the same strict derivation as the migration; present values always win.
        const derived = eligibility.policy === 'OPQ-partial-reproduction' ? legacyRightsEvidence(record.source, eligibility.rightsEvidence) : { status: 'present' };
        const originalSha256 = eligibility.rightsEvidence?.originalSha256 ?? (derived.status === 'derived' ? derived.originalSha256 : undefined);
        const pageNumber = eligibility.rightsEvidence?.pageNumber ?? (derived.status === 'derived' ? derived.pageNumber : undefined);
        if (originalSha256 !== record.hash) throw new Error('Legacy publication eligibility binding mismatch');
        try { await verifyResolvedRights({ dir: record.other, source: record.source, rights: { ...eligibility.rightsEvidence, policy: eligibility.policy, originalSha256, pageNumber } }); }
        catch { throw new Error('Legacy publication rights no longer verify'); }
        if (!receipt) throw new Error('Legacy publication receipt missing');
        if (!record.historicalPayloadHashes?.includes(hash)) throw new Error('Legacy publication payload binding missing');
      }
      for (const entity of entities) {
        if (newStyle) {
          if (entity.reuseOriginalSha256 !== record.hash || entity.reuseOriginalChars !== record.chars
            || !Number.isSafeInteger(entity.reuseOriginalChars) || entity.reuseRightsUrl?.['@id'] !== record.url) throw new Error('Historical publication accounting binding mismatch');
        } else if (entity.reuseOriginalSha256 !== undefined || entity.reuseOriginalChars !== undefined
          || entity.reuseEligibilityHash !== digest(eligibilityText)
          || entity.reusePolicy !== eligibility.policy
          || entity.reuseRightsUrl?.['@id'] !== record.url
          || entity.reuseRightsQuote !== eligibility.rightsEvidence.quote
          || entity.reuseRightsLocator !== eligibility.rightsEvidence.locator
          || entity.reuseAttribution !== eligibility.attribution
          || entity.publicationStatus !== 'automatically curated; not human verified'
          || entity.humanVerification !== 'not-human-verified'
          || typeof entity.sourceDocument?.['@id'] !== 'string'
          || !eligibility.sourceUrls.includes(entity.sourceDocument['@id'])) throw new Error('Legacy publication provenance mismatch');
      }
      if (historical) {
        const passages = entities.flatMap((entity) => [
          { sourceDocument: entity.sourceDocument?.['@id'], sourceQuote: entity.sourceQuote, pageNumber: entity.pageNumber },
          ...(parseSourceEvidence(entity) || []),
        ]);
        try { await verifyOriginalPassages({ dir: record.other, rights: { url: record.url, originalSha256: record.hash }, passages }); }
        catch { throw new Error('Legacy publication passage no longer verifies'); }
      }
      record.payloads.push({ name, hash, receipt, spend: entities.reduce((sum, entity) => sum + parseSourceEvidence(entity).reduce((n, passage) => n + passage.sourceQuote.length, 0), 0) });
    }
  }
  const currentKeys = [];
  if (typeof originalSha256 === 'string' && /^[a-f0-9]{64}$/.test(originalSha256)) currentKeys.push(`sha256:${originalSha256}`);
  if (typeof url === 'string') currentKeys.push(`url:${url}`);
  const roots = new Set(currentKeys.map(find));
  if (verifyRemote) {
    const remote = await committedLedger(request);
    for (const [subject, triples] of remote) {
      const localTriples = local.get(subject);
      if (!localTriples || JSON.stringify(localTriples) !== JSON.stringify(triples)) throw new Error('Historical committed publication identity is missing from the local ledger');
    }
  }
  const component = records.filter((record) => record.keys.some((key) => roots.has(find(key))));
  let total = 0, minChars = null, currentLocal = false, currentReceipt = false;
  const seen = new Set();
  for (const record of component) {
    // The stored size is only an upper-bound claim: the cap uses the deterministic measurement.
    const measured = await verifyOriginalArtifact({ dir: record.other, originalSha256: record.hash, originalChars: record.chars, mediaType: record.mediaType });
    minChars = minChars === null ? measured : Math.min(minChars, measured);
    for (const payload of record.payloads) {
      if (record.other === currentDir && payload.name === currentAsset && payload.hash === currentHash) {
        // The prospective payload itself is not new spend; whether it may proceed over budget
        // is decided by its validated receipt or exact remote state, not its filename.
        currentLocal = true;
        currentReceipt = payload.receipt;
        continue;
      }
      if (seen.has(payload.name)) continue;
      seen.add(payload.name);
      total += payload.spend;
    }
  }
  if (!Number.isSafeInteger(minChars)) throw new Error('No verified publication accounting component');
  return { used: total, limit: Math.floor(minChars / 4), currentLocal, currentReceipt };
}

async function regenerate(inbox, slug, dir, { candidateIndexes, maxCandidates, request, verifyRemote = true }) {
  const names = [`${slug}.jsonld`, 'intake.receipt.json', 'publication-eligibility.json', 'publication-rights.txt'];
  let scanned = 0;
  for await (const entry of await fs.opendir(dir)) {
    if (++scanned > 1000) throw new Error('Source directory entry limit exceeded');
    if (/^curator-[a-f0-9]{64}\.proposal\.json$/.test(entry.name)) names.push(entry.name);
  }
  if (names.length > 24) throw new Error('Too many source proposals');
  const snapshot = new Map();
  for (const name of names) {
    try { snapshot.set(name, await read(path.join(dir, name), name === 'intake.receipt.json' ? 16384 : MAX)); }
    catch (error) {
      if (error.code === 'ENOENT' && name === 'publication-rights.txt') continue;
      if (error.code === 'ENOENT' && name === 'publication-eligibility.json') throw new EligibilityBlocked('Source has no public reuse eligibility record');
      throw error;
    }
  }
  const source = JSON.parse(snapshot.get(`${slug}.jsonld`));
  await verifySourceReceipt({ dir, slug, payload: source });
  const temp = await fs.mkdtemp(path.join(inbox, '.publication-prepare-'));
  try {
    await fs.mkdir(path.join(temp, slug), { mode: 0o700 });
    for (const [name, text] of snapshot) await fs.writeFile(path.join(temp, slug, name), text, { mode: 0o600, flag: 'wx' });
    // Regenerate from the source/proposal/receipt, never from an editable prepared payload.
    let prepared;
    try { prepared = await prepareReview({ inbox: temp, slug }); }
    catch (error) {
      // An empty proposal is an expected no-work state, not an integrity or system failure.
      if (error?.message === 'Proposal has no candidates to review') throw new EligibilityBlocked('No current reviewable candidates', 'no-candidates');
      throw error;
    }
    const payload = JSON.parse(await read(prepared.payloadPath));
    const sourceHash = digest(snapshot.get(`${slug}.jsonld`));
    const sources = new Set(payload['@graph'].flatMap(entity => parseSourceEvidence(entity).map(passage => passage.sourceDocument)));
    const record = JSON.parse(snapshot.get('publication-eligibility.json'));
    const verified = await reuseEligible(record, snapshot.get('publication-rights.txt'), sourceHash, sources, source, dir);
    const originalHash = verified.hash;
    const verifiedRights = verified.rights;
    const indexes = candidateIndexes ?? payload['@graph'].map((_, index) => index).slice(0, maxCandidates);
    if (!Array.isArray(indexes) || !indexes.length || new Set(indexes).size !== indexes.length || indexes.some(index => !Number.isInteger(index) || index < 0 || index >= payload['@graph'].length)) throw new Error('Invalid candidateIndexes');
    payload['@graph'] = indexes.map(index => payload['@graph'][index]);
    if (originalHash) {
      const passages = payload['@graph'].flatMap((entity) => [
        { sourceDocument: entity.sourceDocument?.['@id'], sourceQuote: entity.sourceQuote, pageNumber: entity.pageNumber },
        ...(parseSourceEvidence(entity) || []),
      ]);
      await verifyOriginalPassages({ dir, rights: verifiedRights, passages });
    }
    // Quote-only claims avoid pretending that substring checks prove paraphrase entailment.
    for (const entity of payload['@graph']) {
      if (entity.sourceQuote.length > 4000) throw new EligibilityBlocked('Exact primary quotation exceeds claim limit', 'rights-limit');
      entity.claim = entity.sourceQuote;
      entity.recommendation = entity.sourceQuote;
      entity.jurisdiction = 'unknown';
      entity.uncertainty = 'Exact source excerpt only; clinical completeness, current applicability, authority and reimbursement are not established. Pharmacist verification required at use time.';
      delete entity.effectiveDate;
      delete entity.endDate;
      if (entity.curatorWarnings.length >= 20) throw new EligibilityBlocked('No warning capacity for mandatory automated limitations', 'rights-limit');
      entity.curatorWarnings = [...entity.curatorWarnings, 'Exact source excerpt only; automated checks do not establish clinical completeness, jurisdiction, dates or applicability.'];
      if (record.policy === 'INESSS-noncommercial-attribution') {
        if (entity.curatorWarnings.length >= 20) throw new EligibilityBlocked('No warning capacity for source-use restriction', 'rights-limit');
        entity.curatorWarnings.push('Third-party excerpt: noncommercial reproduction with source attribution only; the project’s open-source license does not relicense this content.');
      }
    }
    const eligibilityHash = digest(snapshot.get('publication-eligibility.json'));
    for (const entity of payload['@graph']) {
      Object.assign(entity, {
        reviewStatus: 'automatically-curated', needsHumanReview: true,
        publicationStatus: STATUS, humanVerification: 'not-human-verified',
        reuseEligibilityHash: eligibilityHash, reusePolicy: record.policy,
        reuseRightsUrl: { '@id': record.rightsEvidence.url }, reuseRightsQuote: record.rightsEvidence.quote,
        reuseRightsLocator: record.rightsEvidence.locator, reuseAttribution: record.attribution,
        reuseOriginalSha256: originalHash, reuseOriginalChars: record.originalChars,
      });
      // A separate immutable subject prevents mixing human-reviewed and automated triples.
      entity['@id'] = `urn:pharmagent:auto-${digest(`${entity['@id']}:${eligibilityHash}`)}`;
    }
    let reuseOnly = false;
    if (record.policy === 'OPQ-partial-reproduction' || record.policy.startsWith('INESSS-')) {
      const quoted = payload['@graph'].reduce((sum, entity) => sum + parseSourceEvidence(entity).reduce((n, passage) => n + passage.sourceQuote.length, 0), 0);
      const originalSize = source['@graph'].reduce((sum, entity) => sum + (entity.sourceQuote?.length || 0), 0);
      // The quarter-of-original limit accumulates per original so extra source versions cannot multiply it.
      const currentAsset = `automated-${payloadHash(payload)}.jsonld`;
      let budget;
      try {
        budget = await publishedCharsForOriginal(inbox, { ...record.rightsEvidence, originalSha256: originalHash }, { currentDir: dir, currentAsset, currentHash: payloadHash(payload) }, request, { verifyRemote });
      } catch (error) {
        if (error instanceof EligibilityBlocked) throw error;
        // The known residual legacy-accounting gap on some other record is attention, not an
        // operational failure; a present/mismatched accounting or payload stays a hard error.
        if (error?.message === 'Immutable publication accounting missing; legacy source stays private') {
          throw new PublicationIntegrityBlocked('publication-accounting-missing', error.message);
        }
        const category = integrityCategory(error?.message);
        throw new PublicationIntegrityError(category, error?.message);
      }
      const overBudget = budget.used + quoted > budget.limit;
      // Over-budget replay is allowed only for this exact payload once committed: a validated
      // local receipt, or exact remote SWM content. The remote-only case is carried forward as
      // reuse-only so the final readback can never downgrade into creating a new remote asset.
      if (overBudget && budget.currentLocal && !budget.currentReceipt) {
        reuseOnly = await remoteState(request, payload['@graph'].flatMap(triplesForEntity), 'shared-working-memory') === 'exact';
      }
      const exempt = overBudget && budget.currentLocal && (budget.currentReceipt || reuseOnly);
      if (payload['@graph'].length > 1 || quoted > 2000 || quoted > originalSize / 4 || (overBudget && !exempt)) throw new EligibilityBlocked('Partial reproduction limited to one excerpt, 2000 characters and one quarter of the original', 'rights-limit');
    }
    assertPublicIds(payload, 'publication');
    if (INTAKE_PHI.test(JSON.stringify(payload))) throw new PublicationIntegrityError('privacy-screening-failed', 'Possible PHI in publication');
    const recheck = async () => {
      await directory(dir);
      for (const [name, text] of snapshot) if (await read(path.join(dir, name)) !== text) throw new Error('Publication inputs changed');
      if (originalHash && await verifyResolvedRights({ dir, source, rights: verifiedRights }) !== originalHash) throw new Error('Original rights changed');
    };
    await recheck();
    return { payload, recheck, reuseOnly };
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}

function binding(value) {
  if (typeof value !== 'string') return value?.type === 'uri' ? value.value : JSON.stringify(value?.value);
  return value;
}
async function remoteState(request, quads, view) {
  const subjects = [...new Set(quads.map(q => q.subject))];
  const response = await request('POST', '/api/query', { contextGraphId: GRAPH_ID, view,
    sparql: `SELECT DISTINCT ?s ?p ?o WHERE { VALUES ?s { ${subjects.map(id => `<${id}>`).join(' ')} } ?s ?p ?o } LIMIT ${quads.length + 1}` });
  const rows = response?.results?.bindings ?? response?.result?.bindings ?? response?.result?.results?.bindings;
  if (!Array.isArray(rows) || rows.length > quads.length) throw new Error('Invalid/overflow remote publication readback');
  const actual = rows.map(row => JSON.stringify([binding(row.s), binding(row.p), binding(row.o)])).sort();
  const expected = [...new Set(quads.map(q => JSON.stringify([q.subject, q.predicate, q.object])))].sort();
  if (!actual.length) return 'absent';
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    if (view === 'working-memory' && actual.every(row => expected.includes(row))) return 'partial';
    throw new Error('Remote publication payload mismatch; manual recovery required');
  }
  return 'exact';
}

export async function publishEligible({ inbox = process.env.AIPHARM_INBOX || path.resolve('inbox'), slug, dryRun = true, request = dkgRequest, candidateIndexes, maxCandidates = 1 } = {}) {
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 20) throw new Error('maxCandidates must be 1..20');
  if (typeof slug !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(slug)) throw new Error('Valid source slug required');
  inbox = await directory(inbox);
  const dir = await directory(path.join(inbox, slug));
  const originalIdentities = await originalLockIdentities(dir);
  const lock = path.join(dir, '.publication.lock');
  // One global budget transaction makes alias/version components safe without group locking.
  const budgetLock = await acquireOwnerLock(path.join(inbox, '.publication-budget.lock'), { timeoutMs: 30000, busyError: 'Publication budget transaction busy; retry later' });
  let sourceLock, originalLocks = [];
  try {
    sourceLock = await acquireOwnerLock(lock, { busyError: 'Publication already running; retry later' });
    originalLocks = await acquireOriginalLocks(inbox, originalIdentities);
    const assertLocks = () => {
      assertOwnerLock(budgetLock);
      assertOwnerLock(sourceLock);
      for (const entry of originalLocks) assertOwnerLock(entry.token);
    };
    let regenerated;
    try { regenerated = await regenerate(inbox, slug, dir, { candidateIndexes, maxCandidates, request, verifyRemote: !dryRun }); }
    catch (error) {
      if (error instanceof EligibilityBlocked) {
        const integrity = error.integrity === true;
        const actions = integrity ? INTEGRITY_ACTIONS : BLOCK_ACTIONS;
        const category = actions[error.category] ? error.category : (integrity ? 'unexpected-publication-error' : 'eligibility-blocked');
        return { sourceSlug: slug, contextGraphId: GRAPH_ID, status: 'blocked', shared: false, reused: false, integrity, reason: error.message, category, action: actions[category] };
      }
      throw error;
    }
    const { payload, recheck, reuseOnly } = regenerated;
    const hash = payloadHash(payload);
    const assetName = `automated-${hash}`;
    const quads = payload['@graph'].flatMap(triplesForEntity);
    if (quads.length > 4000) throw new Error('Publication triple limit exceeded');
    const base = { contextGraphId: GRAPH_ID, sourceSlug: slug, payloadHash: hash, assetName, triples: quads.length,
      candidates: payload['@graph'].length, publicationStatus: STATUS, humanVerification: 'not-human-verified' };
    if (dryRun) return { ...base, dryRun: true, shared: false, reused: false, eligible: true, status: 'eligible' };
    const receiptPath = path.join(dir, `${assetName}.receipt.json`);
    let receipt;
    try { receipt = JSON.parse(await read(receiptPath)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (receipt && (Object.keys(base).some(key => receipt[key] !== base[key]) || receipt.shared !== true || !Number.isFinite(Date.parse(receipt.sharedAt)))) throw new Error('Invalid publication receipt');
    assertLocks();
    await immutable(path.join(dir, `${assetName}.jsonld`), encode(payload));
    await recheck();
    let shared = await remoteState(request, quads, 'shared-working-memory') === 'exact';
    if (receipt && !shared) throw new Error('Receipt exists but SWM readback is missing');
    // The over-budget exemption vouched for an existing remote asset. If SWM is no longer
    // exact, abort without creating/writing/sharing anything instead of downgrading to a new commit.
    if (reuseOnly && !shared) throw new Error('Over-budget replay requires exact existing SWM; aborting without remote mutation');
    const reused = shared;
    if (!shared) {
      const wm = await remoteState(request, quads, 'working-memory');
      if (wm !== 'exact') {
        // Deterministic names + set-valued RDF writes make retry safe; ambiguous conflicts fail closed.
        try { await request('POST', '/api/knowledge-assets', { contextGraphId: GRAPH_ID, name: assetName }); }
        catch (error) {
          if (!/409/.test(error.message) || !/already exists|duplicate/i.test(error.message)) throw error;
        }
        for (const part of chunk(quads, 400)) { assertLocks(); await request('POST', `/api/knowledge-assets/${assetName}/wm/write`, { contextGraphId: GRAPH_ID, quads: part }); }
        if (await remoteState(request, quads, 'working-memory') !== 'exact') throw new Error('WM write readback missing');
      }
      await recheck();
      assertLocks();
      await request('POST', `/api/knowledge-assets/${assetName}/swm/share`, { contextGraphId: GRAPH_ID, entities: 'all', skipSeal: false });
      shared = await remoteState(request, quads, 'shared-working-memory') === 'exact';
      if (!shared) throw new Error('SWM share readback missing');
    }
    const result = receipt || { ...base, shared: true, sharedAt: new Date().toISOString() };
    if (!receipt) {
      assertLocks();
      const temporary = path.join(dir, `.${randomUUID()}.receipt.tmp`);
      try { await fs.writeFile(temporary, encode(result), { flag: 'wx', mode: 0o600 }); await fs.rename(temporary, receiptPath); }
      finally { await fs.rm(temporary, { force: true }); }
    }
    return { ...result, reused, dryRun: false, eligible: true, status: reused ? 'reused' : 'published' };
  } finally {
    await releaseOriginalLocks(originalLocks);
    if (sourceLock) await releaseOwnerLock(lock, sourceLock);
    await releaseOwnerLock(path.join(inbox, '.publication-budget.lock'), budgetLock);
  }
}

const PUBLIC_FAILURE = 'Publication failed; input integrity, local state or remote readback could not be verified';
const SLUG = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/;

export async function publishEligibleBatch({ inbox = process.env.AIPHARM_INBOX || path.resolve('inbox'), max = 4, dryRun = true, request = dkgRequest, now = Date.now } = {}) {
  if (!Number.isInteger(max) || max < 1 || max > 10) throw new Error('Batch max must be 1..10');
  inbox = await directory(inbox);
  const lock = path.join(inbox, '.publication-batch.lock');
  const batchLock = await acquireOwnerLock(lock, { busyError: 'Publication batch already running; retry later' });
  try {
    const currentMs = now();
    const cursorPath = path.join(inbox, 'publication-cursor.json');
    let cursor = { version: 1, sequence: 0, attempts: {} };
    try { cursor = JSON.parse(await read(cursorPath)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const deferrals = cursor?.deferrals ?? {};
    if (deferrals && typeof deferrals === 'object' && !Array.isArray(deferrals)) {
      // Compatibility: older entries without a severity are treated conservatively as hard unless the
      // category is one of the known fail-closed legacy integrity blocks.
      for (const value of Object.values(deferrals)) {
        if (value && typeof value === 'object' && value.hard === undefined && typeof value.category === 'string') value.hard = !NONHARD_COMPAT.has(value.category);
      }
    }
    if (cursor?.version !== 1 || !Number.isSafeInteger(cursor.sequence) || cursor.sequence < 0
      || !cursor.attempts || typeof cursor.attempts !== 'object' || Array.isArray(cursor.attempts)
      || Object.keys(cursor.attempts).length > 1000
      || Object.entries(cursor.attempts).some(([slug, sequence]) => !SLUG.test(slug) || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > cursor.sequence)
      || typeof deferrals !== 'object' || Array.isArray(deferrals) || Object.keys(deferrals).length > 1000
      || Object.entries(deferrals).some(([slug, value]) => !SLUG.test(slug) || !value || !Number.isSafeInteger(value.count)
        || value.count < 1 || value.count > 100 || !Number.isSafeInteger(value.until) || value.until < 0
        || value.until > currentMs + 8 * DAY_MS || typeof value.category !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value.category)
        || typeof value.hard !== 'boolean')) {
      throw new Error('Invalid publication cursor');
    }
    const report = { dryRun, attempted: 0, published: 0, reused: 0, eligible: 0, blocked: 0, integrityBlocks: 0, failed: 0, deferred: 0, attention: 0, quarantined: 0, quarantinedCategories: [], unresolvedFailed: 0, unresolvedFailureCategories: [], truncated: false, failures: [], results: [] };
    // A hard deferral already recorded by an earlier cycle is quarantine, not a new failure: it stays
    // visible in status and unpublished, but it does not fail every subsequent batch forever.
    const hardFailedThisRun = new Set();
    const slugs = [];
    let scanned = 0;
    for await (const entry of await fs.opendir(inbox)) {
      if (++scanned > 1000) { report.truncated = true; break; }
      if (!entry.isDirectory() || !SLUG.test(entry.name)) continue;
      try { await fs.lstat(path.join(inbox, entry.name, 'publication-eligibility.json')); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      slugs.push(entry.name);
    }
    const previous = cursor.attempts;
    cursor.attempts = Object.fromEntries(slugs.filter(slug => Object.hasOwn(previous, slug)).map(slug => [slug, previous[slug]]));
    // Defer deterministic no-work/failure outcomes so they cannot monopolize every batch.
    cursor.deferrals = Object.fromEntries(slugs.filter(slug => Object.hasOwn(deferrals, slug)).map(slug => [slug, deferrals[slug]]));
    const defer = (slug, category, kind, hard) => {
      const priorEntry = cursor.deferrals[slug];
      const prior = priorEntry?.count || 0;
      const hardFailure = priorEntry?.hard === true || hard === true;
      const retainedCategory = priorEntry?.hard === true && hard !== true ? priorEntry.category : category;
      const base = kind === 'failed' ? DAY_MS : 6 * 60 * 60 * 1000;
      const delay = Math.min(base * 2 ** Math.min(prior, 8), 7 * DAY_MS);
      Object.defineProperty(cursor.deferrals, slug, { value: { count: Math.min(prior + 1, 100), until: now() + delay, category: retainedCategory, hard: hardFailure }, enumerable: true, configurable: true, writable: true });
    };
    const due = slugs.filter(slug => { const value = cursor.deferrals[slug]; return !value || value.until <= now(); });
    // Unattempted sources first, then least recently attempted, including failures and reused assets.
    due.sort((a, b) => (Object.hasOwn(cursor.attempts, a) ? cursor.attempts[a] : 0) - (Object.hasOwn(cursor.attempts, b) ? cursor.attempts[b] : 0) || a.localeCompare(b));
    report.truncated ||= due.length > max;
    const saveCursor = async () => {
      if (dryRun) return;
      if (!Number.isSafeInteger(cursor.sequence + 1)) throw new Error('Publication cursor exhausted');
      const temporary = path.join(inbox, `.${randomUUID()}.publication-cursor.tmp`);
      try {
        await fs.writeFile(temporary, encode(cursor), { flag: 'wx', mode: 0o600 });
        await fs.rename(temporary, cursorPath);
      } finally { await fs.rm(temporary, { force: true }); }
    };
    for (const slug of due.slice(0, max)) {
      if (!dryRun) {
        Object.defineProperty(cursor.attempts, slug, { value: ++cursor.sequence, enumerable: true, configurable: true, writable: true });
        await saveCursor();
      }
      report.attempted++;
      try {
        const { sourceSlug, ...result } = await publishEligible({ inbox, slug, dryRun, request });
        if (result.status === 'blocked') report.blocked++; else report.eligible++;
        if (result.status === 'published') report.published++;
        if (result.status === 'reused') report.reused++;
        if (result.status === 'blocked') {
          if (result.integrity === true) report.integrityBlocks++;
          defer(slug, result.category, result.integrity === true ? 'failed' : 'blocked', false);
        } else delete cursor.deferrals[slug];
        report.results.push(result);
      } catch (error) {
        report.failed++;
        const category = error instanceof PublicationIntegrityError ? error.category : 'unexpected-publication-error';
        const action = (error instanceof PublicationIntegrityError && error.action) || INTEGRITY_ACTIONS[category] || INTEGRITY_ACTIONS['unexpected-publication-error'];
        hardFailedThisRun.add(slug);
        report.failures.push({ category, action, slugHash: digest(slug).slice(0, 12) });
        report.results.push({ status: 'failed', shared: false, category, action, error: PUBLIC_FAILURE });
        defer(slug, category, 'failed', true);
      }
    }
    await saveCursor();
    report.deferred = slugs.filter(slug => { const value = cursor.deferrals[slug]; return value && value.until > now(); }).length;
    const activeDeferrals = slugs.map(slug => [slug, cursor.deferrals[slug]]).filter(([, value]) => Boolean(value));
    const hard = activeDeferrals.filter(([, value]) => value.hard === true);
    report.attention = activeDeferrals.filter(([, value]) => value.hard !== true && Object.hasOwn(INTEGRITY_ACTIONS, value.category)).length;
    // Only a hard failure that happened in THIS batch is a live failure; the rest stay quarantined.
    const retried = hard.filter(([slug]) => hardFailedThisRun.has(slug));
    const quarantined = hard.filter(([slug]) => !hardFailedThisRun.has(slug));
    report.unresolvedFailed = retried.length;
    report.unresolvedFailureCategories = [...new Set(retried.map(([, value]) => value.category))].sort();
    report.quarantined = quarantined.length;
    report.quarantinedCategories = [...new Set(quarantined.map(([, value]) => value.category))].sort();
    report.status = report.failed || report.unresolvedFailed ? 'failed' : report.quarantined || report.attention || report.integrityBlocks ? 'attention-required' : 'ok';
    return report;
  } finally { await releaseOwnerLock(lock, batchLock); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const main = async () => {
    const args = process.argv.slice(2);
    let slug, maxCandidates = 1, max = 4;
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (arg === '--slug') slug = args[++index];
      else if (arg.startsWith('--slug=')) slug = arg.slice(7);
      else if (arg.startsWith('--max-candidates=')) maxCandidates = Number(arg.slice(17));
      else if (arg.startsWith('--max=')) max = Number(arg.slice(6));
      else if (!['--dry-run', '--batch'].includes(arg)) throw new Error('Invalid publication arguments');
    }
    const batch = args.includes('--batch');
    if (batch ? slug !== undefined || maxCandidates !== 1 : args.some(arg => arg.startsWith('--max='))) throw new Error('Conflicting publication arguments');
    const result = batch
      ? await publishEligibleBatch({ max, dryRun: args.includes('--dry-run') })
      : await publishEligible({ slug, maxCandidates, dryRun: args.includes('--dry-run') });
    const { sourceSlug, ...safe } = result;
    console.log(encode(safe));
    if (safe.failed || safe.unresolvedFailed) process.exitCode = 1;
  };
  main().catch(error => {
    // Per-source integrity gaps are sanitized and degrade the stage; unexpected errors stay opaque.
    if (error instanceof PublicationIntegrityError && !process.argv.includes('--batch')) {
      console.log(JSON.stringify({ status: 'failed', shared: false, category: error.category, action: error.action }));
    } else console.error(PUBLIC_FAILURE);
    process.exitCode = 1;
  });
}
