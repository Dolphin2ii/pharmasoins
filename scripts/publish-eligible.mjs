#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareReview } from './prepare-review.mjs';
import { verifySourceReceipt } from './source-integrity.mjs';
import { originalTextChars, verifyResolvedRights } from './resolve-source-reuse.mjs';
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
    if (rights?.originalSha256) {
      if (!sources.has(rights.url) || typeof record.attribution !== 'string' || !record.attribution.includes(rights.url)
        || typeof rights.locator !== 'string' || !rights.locator.trim() || rights.locator.length > 500
        || record.attribution.length > 2000) throw new EligibilityBlocked('Exact original rights provenance required');
      let verified;
      try { verified = await verifyResolvedRights({ dir, source, rights: { ...rights, policy: record.policy } }); }
      catch { throw new EligibilityBlocked('Original rights artifact or permission could not be verified'); }
      // A forged larger original would inflate the cumulative excerpt budget, so its measured size must match.
      if (record.originalChars !== undefined && await originalTextChars({ dir }) !== record.originalChars) throw new EligibilityBlocked('Original size mismatch');
      return verified;
    }
    const segment = source['@graph']?.[rights?.segment];
    if (!rights || typeof rights.quote !== 'string' || rights.quote.replace(/\s+/g, ' ').trim() !== permission || !Number.isInteger(rights.segment) || rights.segment < 0
      || !segment || !segment.sourceQuote?.includes(rights.quote) || segment.sourceDocument?.['@id'] !== rights.url
      || !sources.has(rights.url) || publicOriginal(rights.url).hostname.replace(/^www\./, '') !== (record.policy.startsWith('INESSS') ? 'inesss.qc.ca' : 'opq.org')
      || typeof rights.locator !== 'string' || !rights.locator.trim() || rights.locator.length > 500
      || typeof record.attribution !== 'string' || !record.attribution.trim() || record.attribution.length > 2000
      || !/^[a-f0-9]{64}$/.test(segment.sourceHash || '') || !Number.isInteger(segment.pageNumber)
      || source['@graph'].some(item => item.sourceDocument?.['@id'] !== rights.url || item.sourceHash !== segment.sourceHash)) throw new EligibilityBlocked('Source permission must be exact and source-bound with original hash/page');
    return;
  }
  throw new EligibilityBlocked('Unknown public reuse policy; only exact source-contained OPQ or INESSS grants are currently supported');
}

async function publishedCharsForOriginal(inbox, slug, url) {
  let total = 0, scanned = 0;
  for await (const entry of await fs.opendir(inbox)) {
    if (++scanned > 1000) throw new Error('Cumulative budget scan limit exceeded');
    if (!entry.isDirectory() || entry.name === slug || entry.name.startsWith('.')) continue;
    const other = path.join(inbox, entry.name);
    let record;
    try { record = JSON.parse(await read(path.join(other, 'publication-eligibility.json'))); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (record?.rightsEvidence?.url !== url) continue;
    for (const name of await fs.readdir(other)) {
      if (!/^automated-.*\.jsonld$/.test(name)) continue;
      for (const entity of JSON.parse(await read(path.join(other, name)))['@graph'] || []) total += parseSourceEvidence(entity).reduce((n, passage) => n + passage.sourceQuote.length, 0);
    }
  }
  return total;
}

async function regenerate(inbox, slug, dir, { candidateIndexes, maxCandidates }) {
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
    const originalHash = await reuseEligible(record, snapshot.get('publication-rights.txt'), sourceHash, sources, source, dir);
    const indexes = candidateIndexes ?? payload['@graph'].map((_, index) => index).slice(0, maxCandidates);
    if (!Array.isArray(indexes) || !indexes.length || new Set(indexes).size !== indexes.length || indexes.some(index => !Number.isInteger(index) || index < 0 || index >= payload['@graph'].length)) throw new Error('Invalid candidateIndexes');
    payload['@graph'] = indexes.map(index => payload['@graph'][index]);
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
    if (record.policy === 'OPQ-partial-reproduction' || record.policy.startsWith('INESSS-')) {
      const quoted = payload['@graph'].reduce((sum, entity) => sum + parseSourceEvidence(entity).reduce((n, passage) => n + passage.sourceQuote.length, 0), 0);
      const originalSize = source['@graph'].reduce((sum, entity) => sum + (entity.sourceQuote?.length || 0), 0);
      // The quarter-of-original limit accumulates per original so extra source versions cannot multiply it.
      const limit = record.originalChars === undefined ? Infinity : Math.floor(record.originalChars / 4);
      const used = limit === Infinity ? 0 : await publishedCharsForOriginal(inbox, slug, record.rightsEvidence.url);
      if (payload['@graph'].length > 1 || quoted > 2000 || quoted > originalSize / 4 || used + quoted > limit) throw new EligibilityBlocked('Partial reproduction limited to one excerpt, 2000 characters and one quarter of the original');
    }
    const eligibilityHash = digest(snapshot.get('publication-eligibility.json'));
    for (const entity of payload['@graph']) {
      Object.assign(entity, {
        reviewStatus: 'automatically-curated', needsHumanReview: true,
        publicationStatus: STATUS, humanVerification: 'not-human-verified',
        reuseEligibilityHash: eligibilityHash, reusePolicy: record.policy,
        reuseRightsUrl: { '@id': record.rightsEvidence.url }, reuseRightsQuote: record.rightsEvidence.quote,
        reuseRightsLocator: record.rightsEvidence.locator, reuseAttribution: record.attribution,
      });
      // A separate immutable subject prevents mixing human-reviewed and automated triples.
      entity['@id'] = `urn:pharmagent:auto-${digest(`${entity['@id']}:${eligibilityHash}`)}`;
    }
    assertPublicIds(payload, 'publication');
    if (INTAKE_PHI.test(JSON.stringify(payload))) throw new Error('Possible PHI in publication');
    const recheck = async () => {
      await directory(dir);
      for (const [name, text] of snapshot) if (await read(path.join(dir, name)) !== text) throw new Error('Publication inputs changed');
      if (originalHash && await verifyResolvedRights({ dir, source, rights: { ...record.rightsEvidence, policy: record.policy } }) !== originalHash) throw new Error('Original rights changed');
    };
    await recheck();
    return { payload, recheck };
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
  const lock = path.join(dir, '.publication.lock');
  const handle = await fs.open(lock, 'wx', 0o600);
  try {
    let regenerated;
    try { regenerated = await regenerate(inbox, slug, dir, { candidateIndexes, maxCandidates }); }
    catch (error) {
      if (error instanceof EligibilityBlocked) return { sourceSlug: slug, contextGraphId: GRAPH_ID, status: 'blocked', shared: false, reused: false, reason: error.message };
      throw error;
    }
    const { payload, recheck } = regenerated;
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
    await immutable(path.join(dir, `${assetName}.jsonld`), encode(payload));
    await recheck();
    let shared = await remoteState(request, quads, 'shared-working-memory') === 'exact';
    if (receipt && !shared) throw new Error('Receipt exists but SWM readback is missing');
    const reused = shared;
    if (!shared) {
      const wm = await remoteState(request, quads, 'working-memory');
      if (wm !== 'exact') {
        // Deterministic names + set-valued RDF writes make retry safe; ambiguous conflicts fail closed.
        try { await request('POST', '/api/knowledge-assets', { contextGraphId: GRAPH_ID, name: assetName }); }
        catch (error) {
          if (!/409/.test(error.message) || !/already exists|duplicate/i.test(error.message)) throw error;
        }
        for (const part of chunk(quads, 400)) await request('POST', `/api/knowledge-assets/${assetName}/wm/write`, { contextGraphId: GRAPH_ID, quads: part });
        if (await remoteState(request, quads, 'working-memory') !== 'exact') throw new Error('WM write readback missing');
      }
      await recheck();
      await request('POST', `/api/knowledge-assets/${assetName}/swm/share`, { contextGraphId: GRAPH_ID, entities: 'all', skipSeal: false });
      shared = await remoteState(request, quads, 'shared-working-memory') === 'exact';
      if (!shared) throw new Error('SWM share readback missing');
    }
    const result = receipt || { ...base, shared: true, sharedAt: new Date().toISOString() };
    if (!receipt) {
      const temporary = path.join(dir, `.${randomUUID()}.receipt.tmp`);
      try { await fs.writeFile(temporary, encode(result), { flag: 'wx', mode: 0o600 }); await fs.rename(temporary, receiptPath); }
      finally { await fs.rm(temporary, { force: true }); }
    }
    return { ...result, reused, dryRun: false, eligible: true, status: reused ? 'reused' : 'published' };
  } finally { await handle.close(); await fs.unlink(lock); }
}

const PUBLIC_FAILURE = 'Publication failed; input integrity, local state or remote readback could not be verified';
const SLUG = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/;

export async function publishEligibleBatch({ inbox = process.env.AIPHARM_INBOX || path.resolve('inbox'), max = 4, dryRun = true, request = dkgRequest } = {}) {
  if (!Number.isInteger(max) || max < 1 || max > 10) throw new Error('Batch max must be 1..10');
  inbox = await directory(inbox);
  const lock = path.join(inbox, '.publication-batch.lock');
  const handle = await fs.open(lock, 'wx', 0o600);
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
  } finally { await handle.close(); await fs.unlink(lock); }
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
