#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dkgRequest, rewritePharmacyId, triplesForEntity } from './dkg.mjs';
import { verifySourceReceipt } from './source-integrity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NS = 'https://aipharmagent.com/ontology#';
const TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const predicates = [TYPE, `${NS}sourceDocument`, `${NS}sourceQuote`, `${NS}sourceHash`];
const PAGE = 200;
const MAX_SUBJECTS = 10000;
const MAX_BYTES = 8 * 1024 * 1024;
const iri = value => typeof value === 'string' && value.length <= 2000 && /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|^`\\\u0000-\u001f\u007f]+$/u.test(value);

function value(binding) {
  if (binding && typeof binding === 'object' && !Array.isArray(binding)) binding = binding.value;
  if (typeof binding !== 'string' || binding.length > 128 * 1024) throw new Error('Invalid binding');
  if (binding.startsWith('"')) {
    binding = JSON.parse(binding);
    if (typeof binding !== 'string') throw new Error('Invalid literal');
  }
  return binding;
}

async function query(request, view, sparql, maxRows) {
  const payload = await request('POST', '/api/query', { contextGraphId: 'aipharmagent', view, sparql });
  const rows = payload?.result?.bindings;
  if (!Array.isArray(rows) || rows.length > maxRows || JSON.stringify(payload).length > MAX_BYTES
    || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid or oversized query response');
  return rows;
}

async function subjects(request, view) {
  const ids = [];
  let cursor = '';
  while (ids.length < MAX_SUBJECTS) {
    const rows = await query(request, view, `SELECT DISTINCT ?s WHERE { ?s ?p ?o . FILTER(STR(?s) > ${JSON.stringify(cursor)}) } ORDER BY STR(?s) LIMIT ${PAGE}`, PAGE);
    for (const row of rows) {
      const id = value(row.s);
      if (!iri(id) || id <= cursor) throw new Error('Invalid subject pagination');
      ids.push(id);
      cursor = id;
    }
    if (rows.length < PAGE) return { ids, complete: true };
  }
  // A full last page is not proof that the graph ends at the safety bound.
  return { ids, complete: false };
}

async function directory(dir) {
  const absolute = path.resolve(dir);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (!(await fs.lstat(current)).isDirectory()) throw new Error('Directory symlink or non-directory refused');
  }
  return absolute;
}

async function read(file) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('Invalid source file');
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > MAX_BYTES) throw new Error('Oversized source file');
    return JSON.parse(bytes.subarray(0, size).toString('utf8'));
  } finally { await handle.close(); }
}

function metadata(triples) {
  const out = new Map(predicates.map(p => [p, new Set()]));
  for (const triple of triples) {
    if (!out.has(triple.predicate)) out.set(triple.predicate, new Set());
    out.get(triple.predicate).add(value(triple.object));
  }
  return out;
}
function same(left, right) {
  return [...new Set([...left.keys(), ...right.keys()])].every(p => (left.get(p)?.size || 0) === (right.get(p)?.size || 0)
    && [...(left.get(p) || [])].every(v => right.get(p)?.has(v)));
}

async function localSources(inbox) {
  inbox = await directory(inbox);
  const ids = new Map();
  const counts = { sourceFolders: 0, validReceipts: 0, integrityBlocked: 0, symlinksBlocked: 0, duplicateIds: 0, complete: true };
  for await (const entry of await fs.opendir(inbox)) {
    if (entry.name.startsWith('.') || entry.name.startsWith('candidate-')) continue;
    if (entry.isSymbolicLink()) { counts.symlinksBlocked++; continue; }
    if (!entry.isDirectory()) continue;
    if (++counts.sourceFolders > MAX_SUBJECTS) { counts.complete = false; break; }
    const dir = path.join(inbox, entry.name);
    let entries;
    try {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(entry.name)) throw new Error('Invalid folder');
      await directory(dir);
      const payload = await read(path.join(dir, `${entry.name}.jsonld`));
      await verifySourceReceipt({ dir, slug: entry.name, payload });
      if (!Array.isArray(payload['@graph']) || payload['@graph'].length > MAX_SUBJECTS) throw new Error('Invalid graph');
      entries = payload['@graph'].filter(entity => (Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']]).includes('pharm:SourceDraft'))
        .map(entity => {
          const id = rewritePharmacyId(entity['@id']);
          if (!iri(id)) throw new Error('Invalid source id');
          return [id, metadata(triplesForEntity(entity))];
        });
    } catch { counts.integrityBlocked++; continue; }
    counts.validReceipts++;
    for (const [id, fields] of entries) {
      if (ids.has(id)) { ids.set(id, null); counts.duplicateIds++; }
      else ids.set(id, fields);
    }
  }
  return { ids, counts };
}

async function legacySources(dir) {
  dir = await directory(dir);
  const ids = new Map();
  const counts = { files: 0, invalidFiles: 0, symlinksBlocked: 0, duplicateIds: 0, complete: true };
  for await (const entry of await fs.opendir(dir)) {
    if (!entry.name.endsWith('.jsonld')) continue;
    if (entry.isSymbolicLink()) { counts.symlinksBlocked++; continue; }
    if (!entry.isFile()) continue;
    if (++counts.files > MAX_SUBJECTS) { counts.complete = false; break; }
    try {
      const payload = await read(path.join(dir, entry.name));
      if (!Array.isArray(payload['@graph']) || payload['@graph'].length > MAX_SUBJECTS) throw new Error('Invalid seed');
      const entries = payload['@graph'].flatMap(entity => {
        const original = entity['@id'];
        const id = rewritePharmacyId(original);
        if (!iri(id) || !iri(original)) throw new Error('Invalid seed id');
        const triples = triplesForEntity(entity);
        const variants = [[id, metadata(triples)]];
        if (original !== id) {
          const references = new Map();
          for (const field of Object.values(entity)) for (const item of Array.isArray(field) ? field : [field]) {
            const ref = item && typeof item === 'object' ? item['@id'] : typeof item === 'string' && item.startsWith('urn:pharmagent:') ? item : null;
            if (ref) references.set(rewritePharmacyId(ref), ref);
          }
          variants.push([original, metadata(triples.map(triple => ({ ...triple, object: references.get(triple.object) || triple.object })))]);
        }
        return variants;
      });
      for (const [id, fields] of entries) {
        if (ids.has(id)) { ids.set(id, null); counts.duplicateIds++; }
        else ids.set(id, fields);
      }
    } catch { counts.invalidFiles++; }
  }
  return { ids, counts };
}

// Inventory only: source linkage and receipts do not establish rights or publication eligibility.
export async function reconcileWm({ inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox'), legacyDir = path.join(root, 'kg/jsonld'), request = dkgRequest } = {}) {
  const local = await localSources(inbox);
  const legacy = await legacySources(legacyDir);
  const wm = await subjects(request, 'working-memory');
  const swm = await subjects(request, 'shared-working-memory');
  const shared = new Set(swm.ids);
  const report = {
    scope: 'aipharmagent-remote-wm-inventory', complete: wm.complete && swm.complete && local.counts.complete && legacy.counts.complete
      && local.counts.integrityBlocked === 0 && local.counts.symlinksBlocked === 0 && local.counts.duplicateIds === 0
      && legacy.counts.invalidFiles === 0 && legacy.counts.symlinksBlocked === 0 && legacy.counts.duplicateIds === 0,
    remoteSubjectsAssessed: wm.complete && swm.complete,
    snapshotIsolation: false, publicationEligibilityAssessed: false, graphWrites: 0,
    wm: { subjects: wm.ids.length, complete: wm.complete }, swm: { subjects: swm.ids.length, complete: swm.complete },
    local: local.counts, legacy: legacy.counts, byType: {}, byDisposition: {},
    correspondence: { receiptIds: 0, legacyIds: 0, legacyExactPayloadMatches: 0 },
    linkage: { sourceDocument: 0, sourceQuote: 0, sourceHash: 0, missingType: 0, multiTyped: 0 },
  };
  for (let offset = 0; offset < wm.ids.length; offset += PAGE) {
    const page = wm.ids.slice(offset, offset + PAGE);
    const fields = new Map(page.map(id => [id, metadata([])]));
    const rows = await query(request, 'working-memory', `SELECT DISTINCT ?s ?p ?v WHERE { VALUES ?s { ${page.map(id => `<${id}>`).join(' ')} } ?s ?p ?v . } LIMIT 10001`, 10000);
    for (const row of rows) {
      const s = value(row.s), p = value(row.p), v = value(row.v);
      if (!fields.has(s) || !iri(p)) throw new Error('Metadata outside requested page');
      if (!fields.get(s).has(p)) fields.get(s).set(p, new Set());
      fields.get(s).get(p).add(v);
    }
    for (const [id, actual] of fields) {
      const types = actual.get(TYPE);
      if (!types.size) report.linkage.missingType++;
      if (types.size > 1) report.linkage.multiTyped++;
      const labels = new Set([...types].map(type => type.startsWith(NS) && /^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(type.slice(NS.length)) ? type.slice(NS.length) : 'other'));
      for (const label of labels) report.byType[label] = (report.byType[label] || 0) + 1;
      for (const key of ['sourceDocument', 'sourceQuote', 'sourceHash']) if (actual.get(`${NS}${key}`).size) report.linkage[key]++;
      const expected = local.ids.get(id);
      const seed = legacy.ids.get(id);
      const seedMatch = seed && same(seed, actual);
      if (local.ids.has(id)) report.correspondence.receiptIds++;
      if (legacy.ids.has(id)) report.correspondence.legacyIds++;
      if (seedMatch) report.correspondence.legacyExactPayloadMatches++;
      const disposition = shared.has(id) ? 'shared' : !types.size ? 'missing-type'
        : local.ids.has(id) ? expected && same(expected, actual) ? 'receipt-backed-intake' : 'receipt-mismatch'
          : legacy.ids.has(id) ? seedMatch ? 'legacy-local-payload-match' : 'legacy-local-id-only'
            : 'legacy-unreconciled';
      report.byDisposition[disposition] = (report.byDisposition[disposition] || 0) + 1;
    }
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length > 2) throw new Error('No CLI arguments supported');
    const report = await reconcileWm();
    console.log(JSON.stringify(report));
    if (!report.complete) process.exitCode = 1;
  } catch {
    console.error('WM reconciliation failed; no private details emitted');
    process.exitCode = 1;
  }
}
