#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { verifySourceReceipt } from './source-integrity.mjs';
import { INTAKE_PHI } from './curate.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const GRANTS = {
  'OPQ-partial-reproduction': { host: 'opq.org', text: 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.' },
  'INESSS-attribution': { host: 'inesss.qc.ca', text: 'Toute reproduction totale ou partielle de ce document est autorisée, à condition que la source soit mentionnée.' },
  'INESSS-noncommercial-attribution': { host: 'inesss.qc.ca', text: 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.', translations: ['This document may be reproduced in whole or in part for noncommercial purposes, provided the source is mentioned.'] },
};
const MAX = 8 * 1024 * 1024;
export class ReuseAcquisitionError extends Error {
  constructor(message = 'Authoritative original could not be acquired') { super(message); this.name = 'ReuseAcquisitionError'; this.category = 'source-unavailable'; }
}
export function isNetworkAcquisitionError(error) {
  const text = `${error?.name || ''} ${error?.message || ''} ${error?.cause?.code || ''} ${error?.code || ''}`;
  return /AbortError|TimeoutError|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|socket hang up/i.test(text);
}
const REUSE_ACTIONS = {
  'source-changed': 'The source changed during resolution. Re-intake or refresh the proposal before retrying.',
  'original-unverified': 'The authoritative original could not be reacquired. Keep private; retry only after the source or network is available.',
  'original-verification-failed': 'The authoritative original failed independent verification. Keep private; do not substitute or reconstruct it.',
  'original-mismatch': 'The reacquired original does not match the recorded hash. Keep private; do not substitute another file.',
  'source-unavailable': 'The authoritative original is unavailable or oversized. Keep private and resolve acquisition separately.',
  'original-invalid': 'The authoritative original is not a usable PDF. Keep private; do not bypass conversion.',
  'eligibility-state-mismatch': 'A stored rights record does not match its source. Keep private and review the exact record.',
  'receipt-integrity': 'The private intake receipt does not verify its payload. Re-intake only through the guarded path.',
  'original-inspection-failed': 'Bounded PDF inspection or conversion failed. Keep private and inspect the original manually.',
  'original-copy-prohibited': 'The original explicitly forbids copying. Keep private; this is a rights restriction, not a tool failure.',
  'permission-unverified': 'No exact source permission could be verified. Keep private.',
  'privacy-screening-failed': 'Privacy screening refused the original or page. Keep private; never bypass.',
  'eligibility-record-integrity': 'The source or rights record is internally inconsistent. Keep private and inspect manually.',
  'state-unsafe': 'A directory/symlink boundary was refused. Keep private and inspect local state.',
  'invalid-input': 'Invalid resolver input. No source action.',
  'unexpected-reuse-error': 'Unexpected reuse-resolution error. Inspect the private journal; do not bypass gates.',
};
export function reuseFailureCategory(error) {
  if (error instanceof ReuseAcquisitionError) return error.category;
  const text = String(error?.message || '');
  if (/Source changed/i.test(text)) return 'source-changed';
  if (/Original reacquisition mismatch or privacy refusal/i.test(text)) return 'original-verification-failed';
  if (/Reacquired original bytes mismatch/i.test(text)) return 'original-mismatch';
  if (/Original unavailable or oversized|Original oversized/i.test(text)) return 'source-unavailable';
  if (/Original is not PDF/i.test(text)) return 'original-invalid';
  if (/Existing rights source mismatch/i.test(text)) return 'eligibility-state-mismatch';
  if (/Invalid intake receipt|Source does not match completed private intake receipt/i.test(text)) return 'receipt-integrity';
  if (/Original PDF forbids copying/i.test(text)) return 'original-copy-prohibited';
  if (/Original PDF metadata privacy refusal|Rights page privacy refusal/i.test(text)) return 'privacy-screening-failed';
  if (/Original PDF page metadata invalid/i.test(text)) return 'original-inspection-failed';
  if (/Original PDF copy permission unverified/i.test(text)) return 'permission-unverified';
  if (/Bounded (?:PDF inspection|rights conversion|whole-document conversion) failed/i.test(text)) return 'original-inspection-failed';
  if (/Exact original permission required/i.test(text)) return 'permission-unverified';
  if (/Single original required|Consistent original hash/i.test(text)) return 'eligibility-record-integrity';
  if (/symlink refused|Directory symlink refused/i.test(text)) return 'state-unsafe';
  if (/slug required|slug/i.test(text)) return 'invalid-input';
  return 'unexpected-reuse-error';
}
// Decode the complete child output once. Decoding each pipe chunk separately corrupts a
// multi-byte UTF-8 character split across a chunk boundary and made the measured size nondeterministic.
export function decodeUtf8Chunks(chunks) {
  return Buffer.concat(chunks).toString('utf8');
}

async function read(file, limit = MAX) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid original rights artifact');
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const result = await handle.read(bytes, size, bytes.length - size, null);
      if (!result.bytesRead) break;
      size += result.bytesRead;
    }
    if (size > limit) throw new Error('Oversized original rights artifact');
    return bytes.subarray(0, size);
  } finally { await handle.close(); }
}
// Exactly one valid `Original PDF SHA256` declaration per segment when any segment declares one;
// every declaration must agree. A duplicate (even identical), a graph mixing declared and undeclared
// segments, or a malformed value is invalid. No declaration at all is not a declaration.
export function graphOriginalHash(segments) {
  if (!Array.isArray(segments) || !segments.length) return { declared: false, hash: null };
  // A leading-space or otherwise malformed declaration is still a declaration and must be rejected.
  const lines = segments.map(item => typeof item.sourceQuote === 'string' ? item.sourceQuote.match(/^[ \t]*Original PDF SHA256:.*$/gm) || [] : []);
  if (!lines.some(segment => segment.length > 0)) return { declared: false, hash: null };
  const hashes = lines.map(segment => segment.length === 1 ? segment[0].match(/^Original PDF SHA256: ([a-f0-9]{64})$/)?.[1] ?? null : null);
  const [first] = hashes;
  if (!first || hashes.some(hash => hash !== first)) return { declared: true, hash: null };
  return { declared: true, hash: first };
}
function originalHash(source, url) {
  const segments = source['@graph'];
  if (!Array.isArray(segments) || !segments.length || segments.some(item => item.sourceDocument?.['@id'] !== url)) throw new Error('Single original required');
  // Selected OPQ intake hashes the wrapper; its receipt-bound provenance retains the PDF hash.
  const declared = graphOriginalHash(segments);
  if (declared.declared) {
    if (!declared.hash) throw new Error('Consistent original hash required');
    return declared.hash;
  }
  const hashes = segments.map(item => item.sourceHash);
  if (!/^[a-f0-9]{64}$/.test(hashes[0] || '') || hashes.some(value => value !== hashes[0])) throw new Error('Consistent original hash required');
  return hashes[0];
}
function sourceHost(value) {
  try {
    const url = new URL(value);
    const authority = value.match(/^https:\/\/([^/]+)/)?.[1];
    if (url.protocol !== 'https:' || url.username || url.password || url.port || authority !== url.hostname || url.search || url.hash || !url.pathname.toLowerCase().endsWith('.pdf')) return '';
    return ['opq.org', 'www.opq.org', 'inesss.qc.ca', 'www.inesss.qc.ca'].includes(url.hostname) ? url.hostname.replace(/^www\./, '') : '';
  } catch { return ''; }
}
function permission(text, host, policy) {
  for (const [name, grant] of Object.entries(GRANTS)) {
    if (grant.host !== host || policy && name !== policy) continue;
    for (const sentence of [grant.text, ...(grant.translations || [])]) {
      const pattern = sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+').replace(/’/g, "['’]");
      const quote = text.match(new RegExp(`(?<!\\S)${pattern}(?=\\s|$)`))?.[0];
      if (quote) return { policy: name, quote };
    }
  }
}
// pdfinfo fields distinguish a rights refusal (copy:no) or privacy signal from a broken PDF/tool.
export function pdfMetadataIssue(info) {
  const pages = Number(info.match(/^Pages:\s+(\d+)\s*$/m)?.[1]);
  if (!Number.isInteger(pages) || pages < 1 || pages > 1000) return 'invalid';
  const encrypted = info.match(/^Encrypted:\s+([^\n]*)$/m)?.[1];
  if (encrypted === undefined) return 'invalid';
  if (!/^no\s*$/.test(encrypted)) {
    // Only the encrypted permission field decides copy rights; title/subject text is untrusted.
    if (/^yes\s+\([^\n]*\bcopy:no\b[^\n]*\)\s*$/i.test(encrypted)) return 'copy-prohibited';
    if (!/^yes\s+\([^\n]*\bcopy:yes\b[^\n]*\)\s*$/i.test(encrypted)) return 'copy-unverified';
  }
  if (INTAKE_PHI.test(info)) return 'privacy';
  return null;
}
async function pdfInfo(bytes) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-rights-'));
  try {
    const file = path.join(temp, 'original.pdf');
    await fs.writeFile(file, bytes, { mode: 0o600 });
    const info = await new Promise((resolve, reject) => {
      const child = spawn('pdfinfo', [file], { timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks = []; let size = 0;
      child.stdout.on('data', chunk => { size += chunk.length; if (size > 256 * 1024) child.kill(); else chunks.push(chunk); });
      child.on('error', reject);
      child.on('close', code => code === 0 && size <= 256 * 1024 ? resolve(decodeUtf8Chunks(chunks)) : reject(new Error('Bounded PDF inspection failed')));
    });
    const issue = pdfMetadataIssue(info);
    if (issue === 'invalid') throw new Error('Original PDF page metadata invalid');
    if (issue === 'copy-prohibited') throw new Error('Original PDF forbids copying');
    if (issue === 'copy-unverified') throw new Error('Original PDF copy permission unverified');
    if (issue === 'privacy') throw new Error('Original PDF metadata privacy refusal');
    return Number(info.match(/^Pages:\s+(\d+)\s*$/m)?.[1]);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
// Intake reads PDF text in pdftotext default order; the OPQ excerpt tooling uses -layout. Quotation
// checks must accept an exact match in either deterministic extraction of the verified page.
async function extract(bytes, page, layout = true) {
  if (!Number.isInteger(page) || page < 1 || page > 1000) throw new Error('Rights page must be 1..1000');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-rights-'));
  const file = path.join(temp, 'original.pdf');
  try {
    await fs.writeFile(file, bytes, { mode: 0o600 });
    return await new Promise((resolve, reject) => {
      const child = spawn('pdftotext', ['-f', String(page), '-l', String(page), ...(layout ? ['-layout'] : []), '-enc', 'UTF-8', file, '-'], { timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks = []; let size = 0;
      child.stdout.on('data', chunk => { size += chunk.length; if (size > 256 * 1024) child.kill(); else chunks.push(chunk); });
      child.on('error', reject);
      child.on('close', code => code === 0 && size <= 256 * 1024 ? resolve(decodeUtf8Chunks(chunks)) : reject(new Error('Bounded rights conversion failed')));
    });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
async function documentText(bytes) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-rights-'));
  const file = path.join(temp, 'original.pdf');
  try {
    await fs.writeFile(file, bytes, { mode: 0o600 });
    return await new Promise((resolve, reject) => {
      // Whole-document text is only measured for the cumulative excerpt budget; no content is retained.
      const child = spawn('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], { timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks = []; let size = 0;
      child.stdout.on('data', chunk => { size += chunk.length; if (size > 4 * 1024 * 1024) child.kill(); else chunks.push(chunk); });
      child.on('error', reject);
      child.on('close', code => code === 0 && size <= 4 * 1024 * 1024 ? resolve(decodeUtf8Chunks(chunks)) : reject(new Error('Bounded whole-document conversion failed')));
    });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
export async function originalTextChars({ dir }) {
  const bytes = await read(path.join(dir, 'publication-original.pdf'));
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Original is not PDF');
  return (await documentText(bytes)).length;
}
export async function verifyOriginalArtifact({ dir, originalSha256, originalChars }) {
  const bytes = await read(path.join(dir, 'publication-original.pdf'));
  if (bytes.subarray(0, 5).toString() !== '%PDF-' || hash(bytes) !== originalSha256
    || !Number.isSafeInteger(originalChars) || originalChars < 1) throw new Error('Original artifact identity or size mismatch');
  const measured = (await documentText(bytes)).length;
  // The artifact hash above is the exact identity. A stored size may exceed the deterministic
  // measurement only because the historical decoder inflated multi-byte characters; a stored size
  // below the measurement is never accepted. Callers use the returned measurement for caps.
  if (measured > originalChars) throw new Error('Original artifact size mismatch');
  return measured;
}
// Both deterministic renderings of the verified page are evidence. Screen every one for privacy
// first, so a clean -layout page cannot launder an intake-order page (or vice versa) into a grant.
async function pageExtractions(bytes, page) {
  const texts = [(await extract(bytes, page)).replace(/\f$/, ''), (await extract(bytes, page, false)).replace(/\f$/, '')];
  if (texts.some(text => INTAKE_PHI.test(text))) throw new Error('Rights page privacy refusal');
  return texts;
}
export async function verifyOriginalPassages({ dir, rights, passages }) {
  if (!rights || typeof rights.url !== 'string' || !/^[a-f0-9]{64}$/.test(rights.originalSha256 || '')) throw new Error('Verified original identity required');
  if (!Array.isArray(passages) || !passages.length || passages.length > 20) throw new Error('Original passage list out of bounds');
  const bytes = await read(path.join(dir, 'publication-original.pdf'));
  if (bytes.subarray(0, 5).toString() !== '%PDF-' || hash(bytes) !== rights.originalSha256) throw new Error('Original rights hash mismatch');
  const pages = await pdfInfo(bytes);
  const extracted = new Map();
  for (const passage of passages) {
    if (!passage || passage.sourceDocument !== rights.url || !Number.isInteger(passage.pageNumber) || passage.pageNumber < 1 || passage.pageNumber > Math.min(pages, 1000)
      || typeof passage.sourceQuote !== 'string' || !passage.sourceQuote.trim() || passage.sourceQuote.length > 4000) {
      throw new Error('Passage page or source is not bound to the verified original');
    }
    // Keep every quotation character exact: no whitespace or glyph normalization, only the
    // deterministic page extractions named above. The separator strip does not alter the quote.
    if (!extracted.has(passage.pageNumber)) extracted.set(passage.pageNumber, await pageExtractions(bytes, passage.pageNumber));
    if (!extracted.get(passage.pageNumber).some(text => text.includes(passage.sourceQuote))) throw new Error('Passage is not supported by the independently extracted original page');
  }
  return pages;
}
// Legacy OPQ eligibility records written by an older route carry the original PDF hash and page only
// inside the receipt-bound source segment. Derive the two absent values from that bound graph; never
// override present values and never invent a grant. Unavailable results carry a fixed reason only.
export function legacyRightsEvidence(source, rights) {
  if (!rights || typeof rights !== 'object' || rights.originalSha256 !== undefined || rights.pageNumber !== undefined) return { status: 'present' };
  const graph = source?.['@graph'];
  if (!Array.isArray(graph) || !graph.length) return { status: 'unavailable', reason: 'eligibility-source-mismatch' };
  const segment = rights.segment;
  if (!Number.isInteger(segment) || segment < 0 || segment >= graph.length) return { status: 'unavailable', reason: 'eligibility-segment-invalid' };
  const entity = graph[segment];
  if (!Number.isInteger(entity?.pageNumber) || entity.pageNumber < 1) return { status: 'unavailable', reason: 'original-page-invalid' };
  const page = typeof entity.sourceQuote === 'string' ? entity.sourceQuote.match(/^Original PDF page: (\d+)\/(\d+)/m) : null;
  if (!page || Number(page[1]) !== entity.pageNumber || Number(page[2]) < entity.pageNumber) return { status: 'unavailable', reason: 'original-page-invalid' };
  const declared = graphOriginalHash(graph);
  if (!declared.declared || !declared.hash) return { status: 'unavailable', reason: 'original-hash-ambiguous' };
  const graphHashes = new Set();
  for (const item of graph) {
    // The wrapper sourceHash differs from the embedded PDF hash in these legacy graphs, but each
    // must be single and consistent or the graph is mixed.
    if (typeof item.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(item.sourceHash)) return { status: 'unavailable', reason: 'eligibility-source-mismatch' };
    graphHashes.add(item.sourceHash);
  }
  if (graphHashes.size !== 1) return { status: 'unavailable', reason: 'eligibility-source-mismatch' };
  return { status: 'derived', originalSha256: declared.hash, pageNumber: entity.pageNumber, segment };
}
export async function verifyResolvedRights({ dir, source, rights }) {
  const host = sourceHost(rights?.url);
  const policy = rights?.policy ?? (host === 'opq.org' ? 'OPQ-partial-reproduction' : undefined);
  const grant = GRANTS[policy];
  if (!grant || host !== grant.host || rights.url !== source['@graph']?.[0]?.sourceDocument?.['@id']) throw new Error('Source-bound original required');
  const bytes = await read(path.join(dir, 'publication-original.pdf'));
  if (bytes.subarray(0, 5).toString() !== '%PDF-' || hash(bytes) !== originalHash(source, rights.url) || rights.originalSha256 !== hash(bytes)) throw new Error('Original rights hash mismatch');
  const pages = await pdfInfo(bytes);
  if (!Number.isInteger(rights.pageNumber) || rights.pageNumber < 1 || rights.pageNumber > Math.min(pages, 10)) throw new Error('Rights page outside bounded original');
  const texts = await pageExtractions(bytes, rights.pageNumber);
  const found = texts.map(text => permission(text, host, policy)).find(match => match?.quote === rights.quote);
  if (!found || rights.host && rights.host !== grant.host) throw new Error('Exact original permission required');
  return hash(bytes);
}
async function acquire(url) {
  let response;
  try { response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) }); }
  catch (error) {
    if (isNetworkAcquisitionError(error)) throw new ReuseAcquisitionError();
    throw error;
  }
  if (!response.ok || Number(response.headers.get('content-length')) > MAX) { await response.body?.cancel(); throw new ReuseAcquisitionError('Original unavailable or oversized'); }
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > MAX) { await response.body.cancel().catch(() => {}); throw new ReuseAcquisitionError('Original oversized'); }
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Original is not PDF');
  return { url, bytes, originalSha256: hash(bytes) };
}
export async function resolveSourceReuse({ inbox = process.env.AIPHARM_INBOX || path.resolve('inbox'), slug, stage = false, fetchOriginal = acquire } = {}) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(slug || '')) throw new Error('Source slug required');
  const dir = path.resolve(inbox, slug);
  let current = path.parse(dir).root;
  for (const part of dir.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (!(await fs.lstat(current)).isDirectory()) throw new Error('Directory symlink refused');
  }
  const raw = (await read(path.join(dir, `${slug}.jsonld`), 256 * 1024)).toString('utf8');
  const source = JSON.parse(raw);
  await verifySourceReceipt({ dir, slug, payload: source });
  const url = source['@graph']?.[0]?.sourceDocument?.['@id'];
  const host = sourceHost(url);
  if (!host) return { status: 'blocked', shared: false, reason: 'No recognized source-specific permission for this host' };
  try {
    const existing = JSON.parse((await read(path.join(dir, 'publication-eligibility.json'), 256 * 1024)).toString('utf8'));
    if (existing.sourceHash !== hash(raw)) throw new Error('Existing rights source mismatch');
    return { status: 'blocked', shared: false, reason: 'Existing rights record preserved; publisher must independently revalidate' };
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const expected = originalHash(source, url);
  let original;
  try { original = await fetchOriginal(url); }
  catch (error) {
    if (error instanceof ReuseAcquisitionError) throw error;
    if (isNetworkAcquisitionError(error)) throw new ReuseAcquisitionError();
    throw error;
  }
  if (original.metadataBlocked || original.url !== url || original.originalSha256 !== expected) throw new Error('Original reacquisition mismatch or privacy refusal');
  const bytes = original.bytes || await read(original.originalFile);
  if (bytes.length > MAX || bytes.subarray(0, 5).toString() !== '%PDF-' || hash(bytes) !== expected) throw new Error('Reacquired original bytes mismatch');
  // Compressed PDF streams are binary noise for identifier patterns; privacy is checked on real metadata and extracted text.
  const originalChars = (await documentText(bytes)).length;
  const last = Math.min(10, await pdfInfo(bytes));
  for (let pageNumber = 1; pageNumber <= last; pageNumber++) {
    const found = (await pageExtractions(bytes, pageNumber)).map(text => permission(text, host)).find(Boolean);
    if (!found) continue;
    const { policy, quote } = found;
    const publisher = host === 'opq.org' ? 'Ordre des pharmaciens du Québec' : 'Institut national d’excellence en santé et en services sociaux';
    const record = { version: 1, sourceHash: hash(raw), authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', sourceUrls: [url], policy, originalChars, rightsEvidence: { policy, url, quote, pageNumber, originalSha256: expected, locator: `Original PDF page ${pageNumber}; reproduction notice` }, attribution: `${publisher}. ${url}` };
    if (stage) {
      if ((await read(path.join(dir, `${slug}.jsonld`), 256 * 1024)).toString('utf8') !== raw) throw new Error('Source changed');
      const accounting = { version: 1, sourceHash: hash(raw), url, originalSha256: expected, originalChars };
      for (const [name, content] of [['publication-original.pdf', bytes], ['publication-eligibility.json', Buffer.from(JSON.stringify(record, null, 2) + '\n')], ['publication-accounting.json', Buffer.from(JSON.stringify(accounting, null, 2) + '\n')]]) {
        try { await fs.writeFile(path.join(dir, name), content, { mode: 0o600, flag: 'wx' }); }
        catch (error) { if (error.code !== 'EEXIST' || !(await read(path.join(dir, name))).equals(content)) throw error; }
      }
    }
    if ((await read(path.join(dir, `${slug}.jsonld`), 256 * 1024)).toString('utf8') !== raw) throw new Error('Source changed');
    await verifySourceReceipt({ dir, slug, payload: source });
    return { status: 'resolved', dryRun: !stage, shared: false, pageNumber };
  }
  return { status: 'blocked', shared: false, reason: 'No exact source permission in original pages' };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length < 1 || args.length > 2 || (args[1] && args[1] !== '--stage')) throw new Error('Usage: resolve-source-reuse.mjs SLUG [--stage]');
  resolveSourceReuse({ slug: args[0], stage: args[1] === '--stage' }).then(result => console.log(JSON.stringify(result))).catch(error => {
    const category = reuseFailureCategory(error);
    // Stable sanitized category only; never echo source paths, quotes, permissions or exception text.
    console.log(JSON.stringify({ status: 'failed', shared: false, category, action: REUSE_ACTIONS[category] }));
    process.exitCode = 1;
  });
}
