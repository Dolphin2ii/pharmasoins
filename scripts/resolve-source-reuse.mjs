#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { verifySourceReceipt } from './source-integrity.mjs';
import { INTAKE_PHI, phiScan } from './curate.mjs';
import { htmlText } from './html-text.mjs';
import { PRIVACY_EXCEPTION_LABEL, PRIVACY_EXCEPTION_REASON, PRIVACY_MATCHER } from './privacy-exceptions.mjs';
import { DOCUMENT_HEADERS } from './official-http.mjs';
import { robotsPermits } from './robots.mjs';
import { validateRightsManifest } from './rights-manifest.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
// HTML originals use the same deterministic rendering as intake and the collector, named by this
// version so a renderer change fails closed instead of silently re-quoting a stored original.
export const HTML_EXTRACTION = 'html-text/1';
const ARTIFACTS = { pdf: 'publication-original.pdf', html: 'publication-original.html' };
const MEDIA_TYPES = { pdf: 'application/pdf', html: 'text/html' };
export function formatForUrl(value) {
  return new URL(value).pathname.toLowerCase().endsWith('.pdf') ? 'pdf' : 'html';
}
const formatOfMediaType = (mediaType) => {
  const format = Object.keys(MEDIA_TYPES).find(key => MEDIA_TYPES[key] === mediaType);
  if (!format) throw new Error('Unsupported original media type');
  return format;
};

const GRANTS = {
  'OPQ-partial-reproduction': { host: 'opq.org', text: 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.' },
  'INESSS-attribution': { host: 'inesss.qc.ca', text: 'Toute reproduction totale ou partielle de ce document est autorisée, à condition que la source soit mentionnée.' },
  'INESSS-noncommercial-attribution': {
    host: 'inesss.qc.ca',
    text: 'Toute reproduction totale ou partielle de ce document à des fins non commerciales est autorisée, à condition d’en mentionner la source.',
    translations: [
      'This document may be reproduced in whole or in part for noncommercial purposes, provided the source is mentioned.',
      'Any reproduction of this document in whole or in part for non-commercial use is permitted on condition that the source is mentioned.',
      'This document may be reproduced in whole or in part for non-commercial purposes, provided the source is acknowledged.',
      'This document may be reproduced, in whole or in part, for non-commercial purposes is permitted, provided the source is cited.',
    ],
  },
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
  'original-invalid': 'The authoritative original is not a usable PDF or HTML document. Keep private; do not bypass conversion.',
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
  if (/Original is not (?:PDF|HTML)/i.test(text)) return 'original-invalid';
  if (/Existing rights source mismatch/i.test(text)) return 'eligibility-state-mismatch';
  if (/Invalid intake receipt|Source does not match completed private intake receipt/i.test(text)) return 'receipt-integrity';
  if (/Original PDF forbids copying/i.test(text)) return 'original-copy-prohibited';
  if (/Original PDF metadata privacy refusal|Original HTML privacy refusal|Rights page privacy refusal/i.test(text)) return 'privacy-screening-failed';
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
    // Both PDFs and HTML pages are accepted here; reuse is still decided only by the exact grant
    // below, never by the document format or the host's official status.
    if (url.protocol !== 'https:' || url.username || url.password || url.port || authority !== url.hostname || url.search || url.hash) return '';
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
async function documentText(format, bytes) {
  if (format === 'html') {
    if (bytes.subarray(0, 5).toString() === '%PDF-') throw new Error('Original is not HTML');
    return htmlText(bytes.toString('utf8'));
  }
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
export async function originalTextChars({ dir, mediaType = 'application/pdf' }) {
  const format = formatOfMediaType(mediaType);
  const bytes = await read(path.join(dir, ARTIFACTS[format]));
  if (format === 'pdf' ? bytes.subarray(0, 5).toString() !== '%PDF-' : bytes.subarray(0, 5).toString() === '%PDF-') throw new Error(`Original is not ${format.toUpperCase()}`);
  return (await documentText(format, bytes)).length;
}
export async function verifyOriginalArtifact({ dir, originalSha256, originalChars, mediaType = 'application/pdf' }) {
  const format = formatOfMediaType(mediaType);
  const bytes = await read(path.join(dir, ARTIFACTS[format]));
  const magic = bytes.subarray(0, 5).toString() === '%PDF-';
  if (magic !== (format === 'pdf') || hash(bytes) !== originalSha256
    || !Number.isSafeInteger(originalChars) || originalChars < 1) throw new Error('Original artifact identity or size mismatch');
  const measured = (await documentText(format, bytes)).length;
  // The artifact hash above is the exact identity. A stored size may exceed the deterministic
  // measurement only because the historical decoder inflated multi-byte characters; a stored size
  // below the measurement is never accepted. Callers use the returned measurement for caps.
  if (measured > originalChars) throw new Error('Original artifact size mismatch');
  return measured;
}
// Both deterministic renderings of the verified page are evidence; callers screen every one before
// it can support a grant or passage, so neither extraction order can launder the other.
async function pageTexts(bytes, page) {
  return [(await extract(bytes, page)).replace(/\f$/, ''), (await extract(bytes, page, false)).replace(/\f$/, '')];
}
async function pageRenderings(format, bytes, page) {
  if (format === 'html') {
    // An HTML original has one deterministic rendering, so it has exactly one bounded "page".
    if (page !== 1) throw new Error('HTML rights page must be 1');
    return [await documentText('html', bytes)];
  }
  return pageTexts(bytes, page);
}
// Both deterministic renderings of the verified page are evidence. Screen every one for privacy
// before it can support a grant or passage, so a clean -layout page cannot launder an intake-order
// page (or vice versa). HTML additionally screens the raw original, including hidden content.
function screenRenderings(format, bytes, texts) {
  if (format === 'html' && INTAKE_PHI.test(bytes.toString('utf8'))) throw new Error('Original HTML privacy refusal');
  for (const text of texts) {
    if (INTAKE_PHI.test(text)) throw new Error(format === 'html' ? 'Original HTML privacy refusal' : 'Rights page privacy refusal');
  }
}
export async function verifyOriginalPassages({ dir, rights, passages }) {
  if (!rights || typeof rights.url !== 'string' || !/^[a-f0-9]{64}$/.test(rights.originalSha256 || '')) throw new Error('Verified original identity required');
  if (!Array.isArray(passages) || !passages.length || passages.length > 20) throw new Error('Original passage list out of bounds');
  const format = formatForUrl(rights.url);
  const bytes = await read(path.join(dir, ARTIFACTS[format]));
  const originalSha256 = hash(bytes);
  const magic = bytes.subarray(0, 5).toString() === '%PDF-';
  if (magic !== (format === 'pdf') || originalSha256 !== rights.originalSha256) throw new Error('Original rights hash mismatch');
  const pages = format === 'pdf' ? await pdfInfo(bytes) : 1;
  const extracted = new Map();
  for (const passage of passages) {
    if (!passage || passage.sourceDocument !== rights.url || !Number.isInteger(passage.pageNumber) || passage.pageNumber < 1 || passage.pageNumber > Math.min(pages, 1000)
      || typeof passage.sourceQuote !== 'string' || !passage.sourceQuote.trim() || passage.sourceQuote.length > 4000) {
      throw new Error('Passage page or source is not bound to the verified original');
    }
    // Keep every quotation character exact: no whitespace or glyph normalization, only the
    // deterministic rendering named above. The separator strip does not alter the quote.
    if (!extracted.has(passage.pageNumber)) {
      const texts = await pageRenderings(format, bytes, passage.pageNumber);
      screenRenderings(format, bytes, texts);
      extracted.set(passage.pageNumber, texts);
    }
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
// Read the verified rights page of the exact original and bind it to the receipt-backed source
// graph. Grant checking is separate so privacy screening can keep its precedence.
async function rightsPage({ dir, source, rights }) {
  const host = sourceHost(rights?.url);
  const policy = rights?.policy ?? (host === 'opq.org' ? 'OPQ-partial-reproduction' : undefined);
  const grant = GRANTS[policy];
  if (!grant || host !== grant.host || rights.url !== source['@graph']?.[0]?.sourceDocument?.['@id']) throw new Error('Source-bound original required');
  const format = formatForUrl(rights.url);
  const bytes = await read(path.join(dir, ARTIFACTS[format]));
  const originalSha256 = hash(bytes);
  const magic = bytes.subarray(0, 5).toString() === '%PDF-';
  if (magic !== (format === 'pdf') || originalSha256 !== originalHash(source, rights.url) || rights.originalSha256 !== originalSha256) throw new Error('Original rights hash mismatch');
  const pages = format === 'pdf' ? await pdfInfo(bytes) : 1;
  if (!Number.isInteger(rights.pageNumber) || rights.pageNumber < 1 || rights.pageNumber > Math.min(pages, 10)) throw new Error('Rights page outside bounded original');
  return { originalSha256, page: rights.pageNumber, texts: await pageRenderings(format, bytes, rights.pageNumber), bytes, host, policy, rights, format };
}
function assertExactGrant({ texts, host, policy, rights }) {
  const found = texts.map(text => permission(text, host, policy)).find(match => match?.quote === rights.quote);
  if (!found || rights.host && rights.host !== GRANTS[policy].host) throw new Error('Exact original permission required');
}
export async function verifyResolvedRights({ dir, source, rights }) {
  const evidence = await rightsPage({ dir, source, rights });
  screenRenderings(evidence.format, evidence.bytes, evidence.texts);
  assertExactGrant(evidence);
  return evidence.originalSha256;
}
// Read-only derivation of one exact, hash-bound layout-column geometry record for the current
// folder. It re-verifies the receipt-backed source, original hash, page, exact stored grant and
// the single layout-only match, then returns hashes and offsets only. The record is EVIDENCE:
// no adjudication mechanism exists, so it never authorizes or applies a screening exception.
export async function derivePrivacyScreeningEvidence({ dir }) {
  const slug = path.basename(path.resolve(dir));
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(slug)) throw new Error('Source slug required');
  const raw = (await read(path.join(dir, `${slug}.jsonld`), 256 * 1024)).toString('utf8');
  const source = JSON.parse(raw);
  await verifySourceReceipt({ dir, slug, payload: source });
  const eligibility = JSON.parse((await read(path.join(dir, 'publication-eligibility.json'), 256 * 1024)).toString('utf8'));
  const rights = eligibility?.rightsEvidence;
  if (eligibility?.version !== 1 || eligibility.authoritativeOriginal !== true || eligibility.permission !== 'permitted'
    || eligibility.sourceHash !== hash(raw) || !GRANTS[eligibility.policy]
    || sourceHost(rights?.url) !== GRANTS[eligibility.policy].host
    || !/^[a-f0-9]{64}$/.test(rights.originalSha256 || '') || !Number.isInteger(rights.pageNumber)) {
    throw new Error('Verified eligibility record required');
  }
  // Bind the original to the receipt-backed graph and verify the exact stored grant before any
  // evidence is returned. No exception is passed in, so this cannot trust its own output.
  const evidence = await rightsPage({ dir, source, rights: { ...rights, policy: eligibility.policy } });
  assertExactGrant(evidence);
  if (evidence.format !== 'pdf' || evidence.texts.length !== 2) throw new Error('Layout evidence requires a two-rendering PDF original');
  const layoutScan = phiScan(evidence.texts[0]);
  const plainScan = phiScan(evidence.texts[1]);
  if (layoutScan.identifiers || plainScan.identifiers) throw new Error('Identifier screening refusal');
  if (plainScan.names.length) throw new Error('Reading-order name adjacency is not excusable');
  if (layoutScan.names.length !== 1) throw new Error('Exactly one layout-only name match is required');
  const [name] = layoutScan.names;
  if (!name.separatorIsPad) throw new Error('No layout column pad in the matched span');
  return {
    status: 'evidence-only',
    authorized: false,
    originalSha256: evidence.originalSha256,
    pageNumber: evidence.page,
    rendering: 'layout',
    pageTextSha256: layoutScan.textSha256,
    matchStart: name.start,
    matchLength: name.length,
    matchFingerprint: name.fingerprint,
    matcher: PRIVACY_MATCHER,
    reason: PRIVACY_EXCEPTION_REASON,
    label: PRIVACY_EXCEPTION_LABEL,
  };
}
function parseRetryAfterMs(header, capMs = 60000, now = Date.now()) {
  if (!header) return null;
  const trimmed = String(header).trim();
  if (/^\d+$/.test(trimmed)) return Math.min(capMs, Number(trimmed) * 1000);
  const ts = Date.parse(trimmed);
  if (Number.isFinite(ts)) return Math.max(0, Math.min(capMs, ts - now));
  return null;
}
async function acquire(url) {
  let response;
  try { response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000), headers: DOCUMENT_HEADERS }); }
  catch (error) {
    if (isNetworkAcquisitionError(error)) throw new ReuseAcquisitionError();
    throw error;
  }
  if (response.status === 403 || response.status === 429) {
    const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));
    await response.body?.cancel?.().catch(() => {});
    const err = new ReuseAcquisitionError(`Original acquisition refused (${response.status})`);
    err.status = response.status;
    if (retryAfterMs !== null) err.retryAfterMs = retryAfterMs;
    throw err;
  }
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX) { await response.body?.cancel?.().catch(() => {}); throw new ReuseAcquisitionError('Original unavailable or oversized'); }
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > MAX) { await response.body.cancel().catch(() => {}); throw new ReuseAcquisitionError('Original oversized'); }
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const format = formatForUrl(url);
  if (format === 'pdf') {
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Original is not PDF');
  } else {
    // An HTML document must be served as HTML and must not be a PDF masquerading as a page.
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type !== 'text/html' && type !== 'application/xhtml+xml') throw new Error('Original is not HTML');
    if (bytes.subarray(0, 5).toString() === '%PDF-') throw new Error('Original is not HTML');
  }
  return { url, bytes, originalSha256: hash(bytes) };
}
// Explicit verified acquisition boundary: entitlement manifest and robots.txt must BOTH pass
// before any original body request is issued. Never falls back to implicit host trust.
export async function acquireVerifiedOriginal(
  url,
  { manifest, expectedOriginalSha256, now = Date.now(), fetchImpl = fetch, robotsImpl = robotsPermits, retryAfterCapMs = 60000 } = {},
) {
  const manifestCheck = validateRightsManifest(manifest, {
    now,
    expectedSourceUrl: url,
    expectedOriginalSha256,
  });
  if (!manifestCheck.valid || !manifestCheck.acquisitionPermitted) {
    throw new ReuseAcquisitionError(`Acquisition basis unresolved (${manifestCheck.reasons.join(', ') || 'not-permitted'})`);
  }
  const robotsOk = await robotsImpl(url, { fetchImpl });
  if (!robotsOk) {
    throw new ReuseAcquisitionError('Robots policy refused acquisition');
  }
  let response;
  try {
    response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(30000), headers: DOCUMENT_HEADERS });
  } catch (error) {
    if (isNetworkAcquisitionError(error)) throw new ReuseAcquisitionError();
    throw error;
  }
  if (response.status === 403 || response.status === 429) {
    const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'), retryAfterCapMs, now);
    await response.body?.cancel?.().catch(() => {});
    const err = new ReuseAcquisitionError(`Original acquisition refused (${response.status})`);
    err.status = response.status;
    if (retryAfterMs !== null) err.retryAfterMs = retryAfterMs;
    throw err;
  }
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX) {
    await response.body?.cancel?.().catch(() => {});
    throw new ReuseAcquisitionError('Original unavailable or oversized');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > MAX) {
      await response.body?.cancel?.().catch(() => {});
      throw new ReuseAcquisitionError('Original oversized');
    }
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const format = formatForUrl(url);
  if (format === 'pdf') {
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Original is not PDF');
  } else {
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type !== 'text/html' && type !== 'application/xhtml+xml') throw new Error('Original is not HTML');
    if (bytes.subarray(0, 5).toString() === '%PDF-') throw new Error('Original is not HTML');
  }
  const actualHash = hash(bytes);
  const pinnedHash = expectedOriginalSha256 ?? manifest.originalSha256;
  if (actualHash !== pinnedHash) {
    throw new Error('Reacquired original bytes mismatch');
  }
  return { url, bytes, originalSha256: actualHash };
}
export async function resolveSourceReuse({
  inbox = process.env.AIPHARM_INBOX || path.resolve('inbox'),
  slug,
  stage = false,
  fetchOriginal = acquire,
  acquisitionManifest,
  requireVerifiedAcquisition = false,
  robotsImpl = robotsPermits,
  now = Date.now(),
} = {}) {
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
  if (requireVerifiedAcquisition || acquisitionManifest !== undefined) {
    const manifestCheck = validateRightsManifest(acquisitionManifest, {
      now,
      expectedSourceUrl: url,
      expectedOriginalSha256: expected,
    });
    if (!manifestCheck.valid || !manifestCheck.acquisitionPermitted) {
      return { status: 'blocked', shared: false, reason: 'Acquisition entitlement unresolved or expired' };
    }
    if (!(await robotsImpl(url))) {
      return { status: 'blocked', shared: false, reason: 'Robots policy refused acquisition' };
    }
  }
  const format = formatForUrl(url);
  const mediaType = MEDIA_TYPES[format];
  let original;
  try { original = await fetchOriginal(url); }
  catch (error) {
    if (error instanceof ReuseAcquisitionError) throw error;
    if (isNetworkAcquisitionError(error)) throw new ReuseAcquisitionError();
    throw error;
  }
  if (original.metadataBlocked || original.url !== url || original.originalSha256 !== expected) throw new Error('Original reacquisition mismatch or privacy refusal');
  const bytes = original.bytes || await read(original.originalFile);
  if (bytes.length > MAX || hash(bytes) !== expected
    || (format === 'pdf' ? bytes.subarray(0, 5).toString() !== '%PDF-' : bytes.subarray(0, 5).toString() === '%PDF-')) throw new Error('Reacquired original bytes mismatch');
  // Compressed PDF streams are binary noise for identifier patterns; privacy is checked on real metadata and extracted text.
  const originalChars = (await documentText(format, bytes)).length;
  const last = format === 'pdf' ? Math.min(10, await pdfInfo(bytes)) : 1;
  for (let pageNumber = 1; pageNumber <= last; pageNumber++) {
    const texts = await pageRenderings(format, bytes, pageNumber);
    screenRenderings(format, bytes, texts);
    const found = texts.map(text => permission(text, host)).find(Boolean);
    if (!found) continue;
    const { policy, quote } = found;
    const publisher = host === 'opq.org' ? 'Ordre des pharmaciens du Québec' : 'Institut national d’excellence en santé et en services sociaux';
    const record = { version: 1, sourceHash: hash(raw), authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', sourceUrls: [url], policy, originalChars, ...(format === 'html' ? { originalMediaType: mediaType, originalExtraction: HTML_EXTRACTION } : {}), rightsEvidence: { policy, url, quote, pageNumber, originalSha256: expected, locator: format === 'html' ? 'Original HTML document; reproduction notice' : `Original PDF page ${pageNumber}; reproduction notice` }, attribution: `${publisher}. ${url}` };
    if (stage) {
      if ((await read(path.join(dir, `${slug}.jsonld`), 256 * 1024)).toString('utf8') !== raw) throw new Error('Source changed');
      const accounting = { version: 1, sourceHash: hash(raw), url, originalSha256: expected, originalChars, ...(format === 'html' ? { originalMediaType: mediaType, originalExtraction: HTML_EXTRACTION } : {}) };
      for (const [name, content] of [[ARTIFACTS[format], bytes], ['publication-eligibility.json', Buffer.from(JSON.stringify(record, null, 2) + '\n')], ['publication-accounting.json', Buffer.from(JSON.stringify(accounting, null, 2) + '\n')]]) {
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
