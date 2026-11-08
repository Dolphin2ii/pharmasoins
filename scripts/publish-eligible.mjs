#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareReview } from './prepare-review.mjs';
import { verifySourceReceipt } from './source-integrity.mjs';
import { originalTextChars, verifyOriginalArtifact, verifyOriginalPassages, verifyResolvedRights } from './resolve-source-reuse.mjs';
import { acquireOwnerLock, assertOwnerLock, releaseOwnerLock } from './owner-lock.mjs';
import { assertPublicIds, INTAKE_PHI, payloadHash } from './curate.mjs';
import { parseSourceEvidence } from './source-evidence.mjs';
import { GRAPH_ID, chunk, dkgRequest, triplesForEntity } from './dkg.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const encode = value => `${JSON.stringify(value, null, 2)}\n`;
const MAX = 256 * 1024;
const NS = 'https://aipharmagent.com/ontology#';
const STATUS = 'automatically curated; not human verified';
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
    return record;
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function embeddedOriginalHash(dir, slug) {
  try {
    const source = JSON.parse(await read(path.join(dir, `${slug}.jsonld`)));
    const embedded = source['@graph']?.map((item) => typeof item.sourceQuote === 'string' ? item.sourceQuote.match(/^Original PDF SHA256: ([a-f0-9]{64})$/m)?.[1] : undefined).find(Boolean);
    const sourceHash = source['@graph']?.[0]?.sourceHash;
    return embedded || (/^[a-f0-9]{64}$/.test(sourceHash || '') ? sourceHash : '');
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
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
function publicOriginal(value) {
  assertPublicIds({ sourceDocument: value }, 'eligibility');
  const url = new URL(value);
  if (url.protocol !== 'https:' || !ORIGINAL_HOSTS.has(url.hostname)) throw new EligibilityBlocked('Authoritative original required');
  return url;
}
class EligibilityBlocked extends Error {}
async function reuseEligible(record, evidence, sourceHash, sources, source, dir) {
  if (record.version !== 1 || record.sourceHash !== sourceHash || record.authoritativeOriginal !== true
    || record.reuseScope !== 'public-evidence-excerpts-and-derived-claims' || record.permission !== 'permitted'
    || !Array.isArray(record.sourceUrls) || JSON.stringify([...record.sourceUrls].sort()) !== JSON.stringify([...sources].sort())) {
    throw new EligibilityBlocked('Missing exact source-bound public reuse eligibility');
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
    const embedded = source['@graph'].map(item => typeof item.sourceQuote === 'string' ? item.sourceQuote.match(/^Original PDF SHA256: ([a-f0-9]{64})$/m)?.[1] : undefined).find(Boolean);
    const sourceHashCandidate = source['@graph']?.[0]?.sourceHash;
    const originalSha256 = rights?.originalSha256 || embedded || (/^[a-f0-9]{64}$/.test(sourceHashCandidate || '') ? sourceHashCandidate : '');
    if (!rights || typeof rights.url !== 'string' || typeof rights.quote !== 'string' || !sources.has(rights.url)
      || publicOriginal(rights.url).hostname.replace(/^www\./, '') !== (record.policy.startsWith('INESSS') ? 'inesss.qc.ca' : 'opq.org')
      || typeof rights.locator !== 'string' || !rights.locator.trim() || rights.locator.length > 500
      || typeof record.attribution !== 'string' || !record.attribution.includes(rights.url) || record.attribution.length > 2000
      || !/^[a-f0-9]{64}$/.test(originalSha256)) throw new EligibilityBlocked('Exact original rights provenance required');
    if (rights.segment !== undefined) {
      if (!Number.isInteger(rights.segment) || rights.segment < 0 || !segment || !segment.sourceQuote?.includes(rights.quote)
        || segment.sourceDocument?.['@id'] !== rights.url || rights.quote.replace(/\s+/g, ' ').trim() !== permission
        || !/^[a-f0-9]{64}$/.test(segment.sourceHash || '') || !Number.isInteger(segment.pageNumber)
        || source['@graph'].some(item => item.sourceDocument?.['@id'] !== rights.url || item.sourceHash !== segment.sourceHash)) throw new EligibilityBlocked('Source permission must be exact and source-bound with original hash/page');
    }
    const pageNumber = rights.pageNumber ?? segment?.pageNumber;
    let verified;
    try {
      verified = await verifyResolvedRights({ dir, source, rights: { ...rights, policy: record.policy, originalSha256, pageNumber } });
    } catch {
      throw new EligibilityBlocked('Independent original artifact and permission required for publication');
    }
    const measured = await originalTextChars({ dir });
    // Always use a measured finite budget; a forged or omitted value cannot buy extra excerpt space.
    if (record.originalChars !== undefined && measured !== record.originalChars) throw new EligibilityBlocked('Original size mismatch');
    const accounting = await accountingFor(dir);
    if (!accounting || accounting.sourceHash !== sourceHash || accounting.originalSha256 !== originalSha256
      || accounting.url !== rights.url || accounting.originalChars !== measured) throw new EligibilityBlocked('Immutable publication accounting is missing or does not match the verified original');
    record.originalChars = measured;
    return { hash: verified, rights: { ...rights, policy: record.policy, originalSha256, pageNumber } };
  }
  throw new EligibilityBlocked('Unknown public reuse policy; only exact source-contained OPQ or INESSS grants are currently supported');
}

async function publishedCharsForOriginal(inbox, { url, originalSha256 }, { currentDir, currentAsset, currentHash }) {
  let scanned = 0, counted = 0;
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
      const residual = names.some((name) => name === 'publication-original.pdf' || name === 'publication-eligibility.json'
        || name === 'publication-rights.txt' || /^automated-.*\.(jsonld|receipt\.json)$/.test(name));
      if (!residual) continue;
      throw new Error('Immutable publication accounting missing; legacy source stays private');
    }
    const sourceText = await read(path.join(other, `${entry.name}.jsonld`));
    if (digest(sourceText) !== accounting.sourceHash) throw new Error('Immutable publication accounting source mismatch');
    const sourceGraph = JSON.parse(sourceText)['@graph'] || [];
    const embedded = sourceGraph.map((item) => typeof item.sourceQuote === 'string' ? item.sourceQuote.match(/^Original PDF SHA256: ([a-f0-9]{64})$/m)?.[1] : undefined).find(Boolean);
    const sourceHash = sourceGraph[0]?.sourceHash;
    const originalSha256 = embedded || sourceHash;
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
    records.push({
      other, hash: accounting.originalSha256, url: accounting.url, chars: accounting.originalChars, keys,
      assets, receipts: new Set(receipts.map((name) => name.replace(/\.receipt\.json$/, ''))),
    });
  }
  const currentKeys = [];
  if (typeof originalSha256 === 'string' && /^[a-f0-9]{64}$/.test(originalSha256)) currentKeys.push(`sha256:${originalSha256}`);
  if (typeof url === 'string') currentKeys.push(`url:${url}`);
  const roots = new Set(currentKeys.map(find));
  let total = 0, minChars = null, currentLocal = false, currentReceipt = false;
  const seen = new Set();
  for (const record of records) {
    if (!record.keys.some((key) => roots.has(find(key)))) continue;
    minChars = minChars === null ? record.chars : Math.min(minChars, record.chars);
    // The stored size is only a claim: re-measure every component member's staged original.
    await verifyOriginalArtifact({ dir: record.other, originalSha256: record.hash, originalChars: record.chars });
    for (const name of record.assets) {
      counted++;
      if (counted > 1000) throw new Error('Cumulative budget payload limit exceeded');
      const text = await read(path.join(record.other, name));
      const asset = JSON.parse(text);
      if (`automated-${payloadHash(asset)}.jsonld` !== name) throw new Error('Historical publication payload hash mismatch');
      if (!Array.isArray(asset['@graph']) || !asset['@graph'].length) throw new Error('Historical publication payload is empty');
      for (const entity of asset['@graph']) {
        if (entity.reuseOriginalSha256 !== record.hash || entity.reuseOriginalChars !== record.chars
          || !Number.isSafeInteger(entity.reuseOriginalChars) || entity.reuseRightsUrl?.['@id'] !== record.url) throw new Error('Historical publication accounting binding mismatch');
      }
      if (record.other === currentDir && name === currentAsset && payloadHash(asset) === currentHash) {
        // The prospective payload itself is not new spend; whether it may proceed over budget
        // is decided by its validated receipt or exact remote state, not its filename.
        currentLocal = true;
        currentReceipt = record.receipts.has(name.replace(/\.jsonld$/, ''));
        continue;
      }
      if (seen.has(name)) continue;
      seen.add(name);
      for (const entity of asset['@graph']) total += parseSourceEvidence(entity).reduce((sum, passage) => sum + passage.sourceQuote.length, 0);
    }
  }
  if (!Number.isSafeInteger(minChars)) throw new Error('No verified publication accounting component');
  return { used: total, limit: Math.floor(minChars / 4), currentLocal, currentReceipt };
}

async function regenerate(inbox, slug, dir, { candidateIndexes, maxCandidates, request }) {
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
    const prepared = await prepareReview({ inbox: temp, slug });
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
      if (entity.sourceQuote.length > 4000) throw new EligibilityBlocked('Exact primary quotation exceeds claim limit');
      entity.claim = entity.sourceQuote;
      entity.recommendation = entity.sourceQuote;
      entity.jurisdiction = 'unknown';
      entity.uncertainty = 'Exact source excerpt only; clinical completeness, current applicability, authority and reimbursement are not established. Pharmacist verification required at use time.';
      delete entity.effectiveDate;
      delete entity.endDate;
      if (entity.curatorWarnings.length >= 20) throw new EligibilityBlocked('No warning capacity for mandatory automated limitations');
      entity.curatorWarnings = [...entity.curatorWarnings, 'Exact source excerpt only; automated checks do not establish clinical completeness, jurisdiction, dates or applicability.'];
      if (record.policy === 'INESSS-noncommercial-attribution') {
        if (entity.curatorWarnings.length >= 20) throw new EligibilityBlocked('No warning capacity for source-use restriction');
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
      const budget = await publishedCharsForOriginal(inbox, { ...record.rightsEvidence, originalSha256: originalHash }, { currentDir: dir, currentAsset, currentHash: payloadHash(payload) });
      const overBudget = budget.used + quoted > budget.limit;
      // Over-budget replay is allowed only for this exact payload once committed: a validated
      // local receipt, or exact remote SWM content. The remote-only case is carried forward as
      // reuse-only so the final readback can never downgrade into creating a new remote asset.
      if (overBudget && budget.currentLocal && !budget.currentReceipt) {
        reuseOnly = await remoteState(request, payload['@graph'].flatMap(triplesForEntity), 'shared-working-memory') === 'exact';
      }
      const exempt = overBudget && budget.currentLocal && (budget.currentReceipt || reuseOnly);
      if (payload['@graph'].length > 1 || quoted > 2000 || quoted > originalSize / 4 || (overBudget && !exempt)) throw new EligibilityBlocked('Partial reproduction limited to one excerpt, 2000 characters and one quarter of the original');
    }
    assertPublicIds(payload, 'publication');
    if (INTAKE_PHI.test(JSON.stringify(payload))) throw new Error('Possible PHI in publication');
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
    try { regenerated = await regenerate(inbox, slug, dir, { candidateIndexes, maxCandidates, request }); }
    catch (error) {
      if (error instanceof EligibilityBlocked) return { sourceSlug: slug, contextGraphId: GRAPH_ID, status: 'blocked', shared: false, reused: false, reason: error.message };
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

export async function publishEligibleBatch({ inbox = process.env.AIPHARM_INBOX || path.resolve('inbox'), max = 4, dryRun = true, request = dkgRequest } = {}) {
  if (!Number.isInteger(max) || max < 1 || max > 10) throw new Error('Batch max must be 1..10');
  inbox = await directory(inbox);
  const lock = path.join(inbox, '.publication-batch.lock');
  const batchLock = await acquireOwnerLock(lock, { busyError: 'Publication batch already running; retry later' });
  try {
    const cursorPath = path.join(inbox, 'publication-cursor.json');
    let cursor = { version: 1, sequence: 0, attempts: {} };
    try { cursor = JSON.parse(await read(cursorPath)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (cursor?.version !== 1 || !Number.isSafeInteger(cursor.sequence) || cursor.sequence < 0
      || !cursor.attempts || typeof cursor.attempts !== 'object' || Array.isArray(cursor.attempts)
      || Object.keys(cursor.attempts).length > 1000
      || Object.entries(cursor.attempts).some(([slug, sequence]) => !SLUG.test(slug) || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > cursor.sequence)) throw new Error('Invalid publication cursor');
    const report = { dryRun, attempted: 0, published: 0, reused: 0, eligible: 0, blocked: 0, failed: 0, truncated: false, results: [] };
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
    // Unattempted sources first, then least recently attempted, including failures and reused assets.
    slugs.sort((a, b) => (Object.hasOwn(cursor.attempts, a) ? cursor.attempts[a] : 0) - (Object.hasOwn(cursor.attempts, b) ? cursor.attempts[b] : 0) || a.localeCompare(b));
    report.truncated ||= slugs.length > max;
    for (const slug of slugs.slice(0, max)) {
      if (!dryRun) {
        if (!Number.isSafeInteger(cursor.sequence + 1)) throw new Error('Publication cursor exhausted');
        Object.defineProperty(cursor.attempts, slug, { value: ++cursor.sequence, enumerable: true, configurable: true, writable: true });
        const temporary = path.join(inbox, `.${randomUUID()}.publication-cursor.tmp`);
        try {
          await fs.writeFile(temporary, encode(cursor), { flag: 'wx', mode: 0o600 });
          await fs.rename(temporary, cursorPath);
        } finally { await fs.rm(temporary, { force: true }); }
      }
      report.attempted++;
      try {
        const { sourceSlug, ...result } = await publishEligible({ inbox, slug, dryRun, request });
        if (result.status === 'blocked') report.blocked++; else report.eligible++;
        if (result.status === 'published') report.published++;
        if (result.status === 'reused') report.reused++;
        report.results.push(result);
      } catch {
        report.failed++;
        report.results.push({ status: 'failed', shared: false, error: PUBLIC_FAILURE });
      }
    }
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
    if (result.failed) process.exitCode = 1;
  };
  main().catch(() => { console.error(PUBLIC_FAILURE); process.exitCode = 1; });
}
