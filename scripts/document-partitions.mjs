import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { INTAKE_PHI } from './curate.mjs';
import {
  IntakePrivacyRefusal,
  MAX_DRAFT_BYTES,
  SEGMENT_CHARS,
  draftParts,
  screenRawSource,
  serializeDraft,
} from './intake.mjs';

export const PARTITION_POLICY = 'document-partitions/v1';
export const MAX_OCR_PAGES_PER_CHUNK = 10;
export const DEFAULT_MAX_PAGES = 200;
export const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_DEADLINE_MS = 120000;

const SAFE_SLUG = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const PART_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}(?:-part\d{1,4}of\d{1,4})?$/;
const SUPPORTED_EXT = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.webp', '.html', '.txt', '.md', '.csv']);
const PRIVATE_URN = /^urn:[^?#]*(?:conversation|chat|patient|clinical-record|medical-record)(?::|$)/i;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function assertSafeSlug(value) {
  if (typeof value !== 'string' || !SAFE_SLUG.test(value) || value.includes('..')) {
    throw new Error('Unsafe or invalid document slug');
  }
  return value;
}

function assertCanonicalSourceUrl(value) {
  if (typeof value !== 'string' || !value || /[\s\u0000-\u001f\u007f<>\\]/.test(value)) {
    throw new Error('Invalid sourceUrl');
  }
  if (value.startsWith('urn:')) {
    if (!/^urn:[a-z0-9][a-z0-9-]*:[^/?#]+$/i.test(value) || value.includes('..') || PRIVATE_URN.test(value)) {
      throw new Error('Invalid or private source URN');
    }
    return value;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid sourceUrl');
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
    || host.includes('..')
    || /(?:^|\.)(?:localhost|local|internal|lan|home)\.?$/i.test(host)
  ) {
    throw new Error('sourceUrl must be a canonical public HTTPS URL without IP literal, credentials, port, query or fragment');
  }
  return url.href;
}

export function validateOriginalIdentity({ slug, sourceUrl, originalSha256, totalPages }) {
  const safeSlug = assertSafeSlug(slug);
  const safeUrl = assertCanonicalSourceUrl(sourceUrl);
  if (INTAKE_PHI.test(safeSlug) || INTAKE_PHI.test(safeUrl)) {
    throw new IntakePrivacyRefusal('Possible PHI in source identity; de-identify before intake');
  }
  if (typeof originalSha256 !== 'string' || !SHA256_HEX.test(originalSha256)) {
    throw new Error('originalSha256 must be a 64-character lowercase hex digest');
  }
  if (!Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > 5000) {
    throw new Error('totalPages must be a safe positive integer (1..5000)');
  }
  return { slug: safeSlug, sourceUrl: safeUrl, originalSha256, totalPages };
}

function normalizePageEntries(pages, totalPages) {
  if (!Array.isArray(pages)) throw new Error('pages must be an array');
  const byPage = new Map();
  for (const entry of pages) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('Invalid page manifest entry');
    }
    const pageNumber = entry.pageNumber;
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > totalPages) {
      throw new Error(`Invalid or out-of-range pageNumber: ${String(pageNumber)}`);
    }
    if (byPage.has(pageNumber)) {
      throw new Error(`Duplicate pageNumber ${pageNumber} in page manifest`);
    }
    byPage.set(pageNumber, entry);
  }
  return byPage;
}

// Whole-document Bill 25 / privacy completeness gate. Every page 1..totalPages (even pending, failed,
// stale, or NUL-containing pages), joined cross-page text, raw bytes, and decoded PDF metadata
// must pass before any downstream model exposure or handoff.
export function screenDocumentCompleteness({
  rawBytes = null,
  ext = '.pdf',
  pdfMetadata = null,
  pages = [],
  totalPages,
  originalSha256,
} = {}) {
  if (typeof originalSha256 !== 'string' || !SHA256_HEX.test(originalSha256)) {
    throw new Error('originalSha256 must be a 64-character lowercase hex digest');
  }
  if (!Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > 5000) {
    throw new Error('totalPages must be a safe positive integer (1..5000)');
  }
  const normalizedExt = typeof ext === 'string' ? ext.toLowerCase() : '';
  if (!SUPPORTED_EXT.has(normalizedExt)) {
    throw new Error('Unsupported source extension');
  }

  let privacyBlocked = false;
  const privacyReasons = [];
  if (rawBytes !== null && rawBytes !== undefined) {
    if (!Buffer.isBuffer(rawBytes) && !(rawBytes instanceof Uint8Array)) {
      throw new Error('rawBytes must be a Buffer or Uint8Array');
    }
    const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
    if (sha256(buf) !== originalSha256) {
      throw new Error('rawBytes SHA-256 mismatch with originalSha256');
    }
    try {
      screenRawSource(buf, normalizedExt);
    } catch (error) {
      if (error instanceof IntakePrivacyRefusal || /PHI/i.test(error.message)) {
        privacyBlocked = true;
        privacyReasons.push('raw-bytes-phi');
      } else {
        throw error;
      }
    }
  }
  if (pdfMetadata !== null && pdfMetadata !== undefined) {
    if (typeof pdfMetadata !== 'string') throw new Error('pdfMetadata must be a string');
    if (INTAKE_PHI.test(pdfMetadata)) {
      privacyBlocked = true;
      privacyReasons.push('pdf-metadata-phi');
    }
  }

  const byPage = normalizePageEntries(pages, totalPages);
  const missingPages = [];
  const unreadablePages = [];
  const staleHashPages = [];
  const privacyBlockedPages = [];
  const screenedPages = [];
  const orderedTexts = [];

  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    const entry = byPage.get(pageNumber);
    if (!entry) {
      missingPages.push(pageNumber);
      continue;
    }
    // Screen any present text FIRST so PHI on pending, failed, stale, or NUL pages cannot hide.
    if (typeof entry.text === 'string' && entry.text.length > 0) {
      orderedTexts.push(entry.text);
      if (INTAKE_PHI.test(entry.text)) {
        privacyBlocked = true;
        privacyBlockedPages.push(pageNumber);
        continue;
      }
    }
    if (entry.originalSha256 !== undefined && entry.originalSha256 !== originalSha256) {
      staleHashPages.push(pageNumber);
      continue;
    }
    const status = entry.status ?? (typeof entry.text === 'string' && entry.text.trim() ? 'complete' : 'pending');
    if (status === 'failed' || status === 'unreadable' || status === 'pending' || entry.unreadable === true) {
      unreadablePages.push(pageNumber);
      continue;
    }
    if (typeof entry.text !== 'string' || !entry.text.trim() || entry.text.includes('\u0000')) {
      unreadablePages.push(pageNumber);
      continue;
    }
    screenedPages.push(pageNumber);
  }

  if (privacyBlockedPages.length) privacyReasons.push('page-text-phi');
  if (orderedTexts.length > 1 && INTAKE_PHI.test(orderedTexts.join('\n'))) {
    privacyBlocked = true;
    privacyReasons.push('cross-page-phi');
  }

  const complete = !privacyBlocked
    && missingPages.length === 0
    && unreadablePages.length === 0
    && staleHashPages.length === 0
    && screenedPages.length === totalPages;

  return {
    wholeDocumentScreened: complete,
    privacyBlocked,
    privacyReasons,
    handoffAllowed: complete,
    modelExposureReady: complete,
    totalPages,
    screenedCount: screenedPages.length,
    missingPages,
    unreadablePages,
    staleHashPages,
    privacyBlockedPages,
  };
}

export function planOcrChunks({
  totalPages,
  pages = [],
  originalSha256,
  maxPagesPerChunk = MAX_OCR_PAGES_PER_CHUNK,
  maxTotalPages = DEFAULT_MAX_PAGES,
  maxBytes = DEFAULT_MAX_BYTES,
  budget = {},
} = {}) {
  if (!Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > 5000) {
    throw new Error('totalPages must be a safe positive integer');
  }
  if (!Number.isSafeInteger(maxPagesPerChunk) || maxPagesPerChunk < 1 || maxPagesPerChunk > MAX_OCR_PAGES_PER_CHUNK) {
    throw new Error(`maxPagesPerChunk must be 1..${MAX_OCR_PAGES_PER_CHUNK}`);
  }
  if (!Number.isSafeInteger(maxTotalPages) || maxTotalPages < 1) {
    throw new Error('maxTotalPages must be a safe positive integer');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error('maxBytes must be a safe positive integer');
  }

  const spentMs = budget.spentMs ?? 0;
  const deadlineMs = budget.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const spentAttempts = budget.spentAttempts ?? 0;
  const maxAttempts = budget.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const totalBytes = budget.totalBytes ?? 0;
  for (const [label, value] of [
    ['spentMs', spentMs], ['deadlineMs', deadlineMs],
    ['spentAttempts', spentAttempts], ['maxAttempts', maxAttempts], ['totalBytes', totalBytes],
  ]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`budget.${label} must be a non-negative safe integer`);
  }

  const byPage = normalizePageEntries(pages, totalPages);
  const pendingPages = [];
  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    const entry = byPage.get(pageNumber);
    const hashMismatch = Boolean(originalSha256 && entry?.originalSha256 !== undefined && entry.originalSha256 !== originalSha256);
    const hasUsableText = entry && typeof entry.text === 'string' && entry.text.trim().length > 0 && entry.status !== 'failed' && entry.status !== 'unreadable' && entry.status !== 'pending';
    if (!entry || hashMismatch || entry.needsOcr === true || !hasUsableText) {
      pendingPages.push(pageNumber);
    }
  }

  const chunks = [];
  for (let i = 0; i < pendingPages.length; i += maxPagesPerChunk) {
    const pageNumbers = pendingPages.slice(i, i + maxPagesPerChunk);
    chunks.push({
      chunkIndex: chunks.length + 1,
      startPage: pageNumbers[0],
      endPage: pageNumbers[pageNumbers.length - 1],
      pageNumbers,
      pageCount: pageNumbers.length,
    });
  }
  for (const c of chunks) c.chunkCount = chunks.length;

  const pageCapExceeded = totalPages > maxTotalPages;
  const byteCapExceeded = totalBytes > maxBytes;
  const deadlineExhausted = spentMs >= deadlineMs;
  const attemptsExhausted = spentAttempts >= maxAttempts;
  const budgetExhausted = (pendingPages.length > 0 && (deadlineExhausted || attemptsExhausted)) || pageCapExceeded || byteCapExceeded;

  let status = 'ocr-complete';
  if (pageCapExceeded) status = 'attention-page-cap';
  else if (byteCapExceeded) status = 'attention-byte-cap';
  else if (pendingPages.length > 0 && (deadlineExhausted || attemptsExhausted)) status = 'incomplete-budget';
  else if (pendingPages.length > 0) status = 'ocr-planned';

  return {
    status,
    maxPagesPerChunk,
    maxTotalPages,
    maxBytes,
    totalPages,
    pendingPageCount: pendingPages.length,
    pendingPages,
    chunks: budgetExhausted ? [] : chunks,
    budget: {
      spentMs,
      deadlineMs,
      remainingMs: Math.max(0, deadlineMs - spentMs),
      spentAttempts,
      maxAttempts,
      remainingAttempts: Math.max(0, maxAttempts - spentAttempts),
      totalBytes,
      failedAttemptsRemainSpent: true,
      budgetExhausted,
    },
  };
}

function buildPageSegments(pages, totalPages, sourceUrl, slug, originalSha256) {
  const byPage = normalizePageEntries(pages, totalPages);
  const entities = [];
  let segmentIndex = 0;
  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    const entry = byPage.get(pageNumber);
    if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) continue;
    const text = entry.text;
    for (let start = 0; start < text.length; start += SEGMENT_CHARS) {
      const slice = text.slice(start, start + SEGMENT_CHARS);
      if (!slice.trim()) continue;
      segmentIndex++;
      entities.push({
        '@id': `https://aipharmagent.com/ka/${slug}/${segmentIndex === 1 ? 'doc' : `segment-${segmentIndex}`}`,
        '@type': 'pharm:SourceDraft',
        name: slug,
        sourceDocument: { '@id': sourceUrl },
        sourceQuote: slice,
        pageNumber,
        segmentNumber: segmentIndex,
        citation: `${sourceUrl}#page=${pageNumber}`,
        sourceHash: originalSha256,
        needsHumanReview: true,
        reviewStatus: 'draft',
      });
    }
  }
  return entities;
}

export function planDocumentPartitions({
  slug,
  sourceUrl,
  originalSha256,
  mediaType = 'application/pdf',
  totalPages,
  pages = [],
  rawBytes = null,
  ext = '.pdf',
  pdfMetadata = null,
  previousPlan = null,
  maxDraftBytes = MAX_DRAFT_BYTES,
  maxPagesPerChunk = MAX_OCR_PAGES_PER_CHUNK,
  maxTotalPages = DEFAULT_MAX_PAGES,
  maxBytes = DEFAULT_MAX_BYTES,
  budget = {},
} = {}) {
  const identity = validateOriginalIdentity({ slug, sourceUrl, originalSha256, totalPages });
  if (!Number.isSafeInteger(maxDraftBytes) || maxDraftBytes < 1024 || maxDraftBytes > MAX_DRAFT_BYTES) {
    throw new Error(`maxDraftBytes must be 1024..${MAX_DRAFT_BYTES}`);
  }
  if (typeof mediaType !== 'string' || !['application/pdf', 'text/html', 'image', 'text/plain'].includes(mediaType)) {
    throw new Error('Unsupported mediaType');
  }

  const invalidatedPreviousParts = Boolean(
    previousPlan && typeof previousPlan === 'object' && previousPlan.originalSha256 !== identity.originalSha256,
  );
  const effectivePages = invalidatedPreviousParts
    ? pages.map((entry) => (entry && typeof entry === 'object' ? { ...entry, originalSha256: entry.originalSha256 ?? 'invalidated' } : entry))
    : pages;

  const screening = screenDocumentCompleteness({
    rawBytes,
    ext,
    pdfMetadata,
    pages: effectivePages,
    totalPages: identity.totalPages,
    originalSha256: identity.originalSha256,
  });

  const effectiveBudget = budget?.totalBytes === undefined || (Number.isSafeInteger(budget.totalBytes) && budget.totalBytes >= 0)
    ? {
        ...budget,
        totalBytes: Math.max(budget?.totalBytes ?? 0, rawBytes ? rawBytes.byteLength : 0),
      }
    : budget;

  const ocr = planOcrChunks({
    totalPages: identity.totalPages,
    pages: effectivePages,
    originalSha256: identity.originalSha256,
    maxPagesPerChunk,
    maxTotalPages,
    maxBytes,
    budget: effectiveBudget,
  });

  const canPack = screening.handoffAllowed && !ocr.budget.budgetExhausted && ocr.pendingPageCount === 0;
  let parts = [];
  let packingError = null;
  if (canPack) {
    const entities = buildPageSegments(effectivePages, identity.totalPages, identity.sourceUrl, identity.slug, identity.originalSha256);
    if (!entities.length) {
      packingError = 'no-nonempty-segments';
    } else {
      const payload = { '@context': 'https://aipharmagent.com/ontology#', '@graph': entities };
      const packed = draftParts({
        payload,
        name: identity.slug,
        sourceHash: identity.originalSha256,
        max: maxDraftBytes,
      });
      parts = packed.map((part, index) => {
        const serialized = serializeDraft(part.payload);
        const bytes = Buffer.byteLength(serialized, 'utf8');
        if (bytes > maxDraftBytes) throw new Error('Packed draft part exceeds maxDraftBytes');
        const graph = part.payload['@graph'];
        const pageNumbers = [...new Set(graph.map((e) => e.pageNumber))];
        return {
          partName: part.name,
          partIndex: index + 1,
          partCount: packed.length,
          bytes,
          maxDraftBytes,
          segmentCount: graph.length,
          pageNumbers,
          payloadSha256: sha256(serialized),
          sourceSha256: identity.originalSha256,
          sourceUrl: identity.sourceUrl,
        };
      });
    }
  }

  let status = 'ready';
  if (screening.privacyBlocked) status = 'blocked-privacy';
  else if (ocr.budget.budgetExhausted) status = ocr.status;
  else if (invalidatedPreviousParts && (!canPack || screening.staleHashPages.length > 0)) status = 'invalidated-original-changed';
  else if (!screening.handoffAllowed) status = 'incomplete-screening';
  else if (packingError) status = 'blocked-empty';

  const idempotent = Boolean(
    previousPlan
    && !invalidatedPreviousParts
    && previousPlan.originalSha256 === identity.originalSha256
    && previousPlan.status === status
    && JSON.stringify(previousPlan.parts || []) === JSON.stringify(parts),
  );

  const modelExposureReady = Boolean(status === 'ready' && canPack && !packingError);

  return {
    policyVersion: PARTITION_POLICY,
    offlineOnly: true,
    reviewOnly: true,
    acquisitionAuthorized: false,
    publicationEligible: false,
    slug: identity.slug,
    sourceUrl: identity.sourceUrl,
    originalSha256: identity.originalSha256,
    mediaType,
    totalPages: identity.totalPages,
    status,
    aliasIdentity: {
      sourceUrl: identity.sourceUrl,
      originalSha256: identity.originalSha256,
      createsIndependentOriginals: false,
      resetsRightsBudget: false,
    },
    invalidatedPreviousParts,
    idempotent,
    screening,
    ocr,
    modelExposureReady,
    partCount: parts.length,
    parts,
  };
}

export function verifyPartitionCheckpoint(plan, presentPartNames = []) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.parts)) {
    throw new Error('Invalid partition plan');
  }
  if (!Array.isArray(presentPartNames)) {
    throw new Error('presentPartNames must be an array');
  }
  const presentSet = new Set();
  for (const name of presentPartNames) {
    if (typeof name !== 'string' || !PART_NAME.test(name) || name.includes('..')) {
      throw new Error('Unsafe part name in checkpoint');
    }
    presentSet.add(name);
  }
  const expected = plan.parts.map((part) => {
    if (!part || typeof part.partName !== 'string' || !PART_NAME.test(part.partName) || part.partName.includes('..')) {
      throw new Error('Unsafe expected part name in plan');
    }
    return part.partName;
  });
  const missingParts = expected.filter((name) => !presentSet.has(name));
  const extraParts = [...presentSet].filter((name) => !expected.includes(name));
  const complete = plan.status === 'ready'
    && plan.modelExposureReady === true
    && plan.screening?.handoffAllowed === true
    && plan.screening?.privacyBlocked !== true
    && expected.length > 0
    && missingParts.length === 0
    && extraParts.length === 0;
  return {
    complete,
    expectedCount: expected.length,
    presentCount: expected.length - missingParts.length,
    missingParts,
    extraParts,
  };
}
