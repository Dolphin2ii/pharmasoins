import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  PARTITION_POLICY,
  planDocumentPartitions,
  planOcrChunks,
  screenDocumentCompleteness,
  validateOriginalIdentity,
  verifyPartitionCheckpoint,
} from '../scripts/document-partitions.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const SOURCE_URL = 'https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guide_test.pdf';
const SLUG = 'official-a1b2c3d4e5f60718293a4b5c';

function makePages(count, hash, overrides = {}) {
  return Array.from({ length: count }, (_, idx) => {
    const pageNumber = idx + 1;
    return {
      pageNumber,
      originalSha256: hash,
      status: 'complete',
      text: `Page ${pageNumber} — Recommandation clinique publique sur le suivi de la tension artérielle.`,
      ...(overrides[pageNumber] || {}),
    };
  });
}

test('plans OCR chunks cleanly at 10-page boundary vs 11 pages and enforces page cap', () => {
  const hash = sha256('pdf-10-11');
  const ten = planOcrChunks({
    totalPages: 10,
    originalSha256: hash,
    pages: Array.from({ length: 10 }, (_, idx) => ({ pageNumber: idx + 1, needsOcr: true, status: 'pending', originalSha256: hash })),
  });
  assert.equal(ten.status, 'ocr-planned');
  assert.equal(ten.chunks.length, 1);
  assert.equal(ten.chunks[0].pageCount, 10);
  assert.deepEqual(ten.chunks[0].pageNumbers, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

  const eleven = planOcrChunks({
    totalPages: 11,
    originalSha256: hash,
    pages: Array.from({ length: 11 }, (_, idx) => ({ pageNumber: idx + 1, needsOcr: true, status: 'pending', originalSha256: hash })),
  });
  assert.equal(eleven.status, 'ocr-planned');
  assert.equal(eleven.chunks.length, 2);
  assert.equal(eleven.chunks[0].pageCount, 10);
  assert.equal(eleven.chunks[1].pageCount, 1);
  assert.deepEqual(eleven.chunks[1].pageNumbers, [11]);

  const overCap = planOcrChunks({
    totalPages: 25,
    maxTotalPages: 20,
    originalSha256: hash,
    pages: makePages(25, hash),
  });
  assert.equal(overCap.status, 'attention-page-cap');
  assert.equal(overCap.budget.budgetExhausted, true);
  assert.deepEqual(overCap.chunks, []);
});

test('mixed text/scanned pages and failed OCR block handoff of the entire original', () => {
  const hash = sha256('mixed-pdf');
  const pages = makePages(4, hash, {
    2: { needsOcr: true, status: 'pending', text: '' },
    4: { status: 'failed', text: '' },
  });
  const plan = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hash,
    totalPages: 4,
    pages,
  });
  assert.equal(plan.status, 'incomplete-screening');
  assert.equal(plan.screening.handoffAllowed, false);
  assert.equal(plan.modelExposureReady, false);
  assert.deepEqual(plan.screening.unreadablePages, [2, 4]);
  assert.deepEqual(plan.ocr.pendingPages, [2, 4]);
  assert.equal(plan.parts.length, 0);
});

test('Bill 25 PHI on final unselected page, pending/stale/NUL page, cross-page split, metadata, raw bytes, or slug/URL blocks cleanly without echoing PHI', () => {
  const hash = sha256('phi-pdf');
  const pagesWithFinalPhi = makePages(12, hash, {
    12: { text: 'Annexe confidentielle patient Tremblay RAMQ ABCD12345678' },
  });
  const planPagePhi = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hash,
    totalPages: 12,
    pages: pagesWithFinalPhi,
  });
  assert.equal(planPagePhi.status, 'blocked-privacy');
  assert.equal(planPagePhi.screening.privacyBlocked, true);
  assert.equal(planPagePhi.screening.handoffAllowed, false);
  assert.equal(planPagePhi.modelExposureReady, false);
  assert.deepEqual(planPagePhi.screening.privacyBlockedPages, [12]);
  assert.equal(JSON.stringify(planPagePhi).includes('ABCD12345678'), false);
  assert.equal(JSON.stringify(planPagePhi).includes('Tremblay'), false);

  // PHI hidden on a pending / failed / stale-hash page must still yield blocked-privacy
  const pendingPhi = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hash,
    totalPages: 2,
    pages: [
      { pageNumber: 1, originalSha256: hash, status: 'complete', text: 'Page 1 normale.' },
      { pageNumber: 2, originalSha256: sha256('stale'), status: 'pending', text: 'patient Jean Dupont\u0000' },
    ],
  });
  assert.equal(pendingPhi.status, 'blocked-privacy');
  assert.equal(pendingPhi.screening.privacyBlocked, true);
  assert.deepEqual(pendingPhi.screening.privacyBlockedPages, [2]);

  // PHI split across page 1 and page 2 boundary
  const crossPage = screenDocumentCompleteness({
    totalPages: 2,
    originalSha256: hash,
    pages: [
      { pageNumber: 1, originalSha256: hash, status: 'complete', text: 'Dossier consulté pour le patient' },
      { pageNumber: 2, originalSha256: hash, status: 'complete', text: 'Jean Tremblay durant la visite.' },
    ],
  });
  assert.equal(crossPage.privacyBlocked, true);
  assert.equal(crossPage.handoffAllowed, false);
  assert.ok(crossPage.privacyReasons.includes('cross-page-phi'));

  const metaBlocked = screenDocumentCompleteness({
    pdfMetadata: 'Author: patient Jean Dupont\nPages: 2',
    totalPages: 2,
    pages: makePages(2, hash),
    originalSha256: hash,
  });
  assert.equal(metaBlocked.privacyBlocked, true);
  assert.equal(metaBlocked.handoffAllowed, false);
  assert.ok(metaBlocked.privacyReasons.includes('pdf-metadata-phi'));

  const rawBuf = Buffer.from('%PDF-1.4\nRAMQ: LABC80010112\n%%EOF');
  const rawHash = sha256(rawBuf);
  const rawBlocked = screenDocumentCompleteness({
    rawBytes: rawBuf,
    ext: '.pdf',
    totalPages: 1,
    pages: makePages(1, rawHash),
    originalSha256: rawHash,
  });
  assert.equal(rawBlocked.privacyBlocked, true);
  assert.equal(rawBlocked.handoffAllowed, false);
  assert.ok(rawBlocked.privacyReasons.includes('raw-bytes-phi'));

  // rawBytes SHA-256 mismatch fails closed
  assert.throws(
    () => screenDocumentCompleteness({ rawBytes: rawBuf, ext: '.pdf', totalPages: 1, pages: makePages(1, hash), originalSha256: hash }),
    /SHA-256 mismatch/,
  );

  // PHI in slug or sourceUrl is refused without echoing PHI
  assert.throws(
    () => validateOriginalIdentity({ slug: 'patient-ABCD12345678', sourceUrl: SOURCE_URL, originalSha256: hash, totalPages: 1 }),
    /Possible PHI/,
  );
  assert.throws(
    () => validateOriginalIdentity({ slug: SLUG, sourceUrl: 'https://www.inesss.qc.ca/RAMQ-ABCD12345678.pdf', originalSha256: hash, totalPages: 1 }),
    /Possible PHI/,
  );
});

test('deadline and attempt budgets keep failed attempts spent without resetting, empty chunks on exhaustion, and count rawBytes', () => {
  const hash = sha256('budget-pdf');
  const pages = makePages(3, hash, { 3: { status: 'pending', text: '' } });
  const plan = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hash,
    totalPages: 3,
    pages,
    budget: { spentMs: 120000, deadlineMs: 120000, spentAttempts: 3, maxAttempts: 3, totalBytes: 1024 },
  });
  assert.equal(plan.status, 'incomplete-budget');
  assert.equal(plan.ocr.budget.failedAttemptsRemainSpent, true);
  assert.equal(plan.ocr.budget.remainingAttempts, 0);
  assert.equal(plan.ocr.budget.remainingMs, 0);
  assert.deepEqual(plan.ocr.chunks, []);
  assert.equal(plan.modelExposureReady, false);
  assert.equal(plan.parts.length, 0);

  const oversizedBuf = Buffer.alloc(1024, 0x41);
  const bufHash = sha256(oversizedBuf);
  const byteCapPlan = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: bufHash,
    rawBytes: oversizedBuf,
    ext: '.txt',
    totalPages: 1,
    pages: makePages(1, bufHash),
    maxBytes: 512,
  });
  assert.equal(byteCapPlan.status, 'attention-byte-cap');
  assert.equal(byteCapPlan.modelExposureReady, false);
  assert.deepEqual(byteCapPlan.ocr.chunks, []);
});

test('multi-byte UTF-8 text at 240/242/256 KiB boundaries respects exact 256 KiB byte bound and preserves page numbers', () => {
  const hash = sha256('multibyte-pdf');
  const multiByteBlock = 'éàçôû💊'.repeat(1800);
  const pages = Array.from({ length: 12 }, (_, idx) => ({
    pageNumber: idx + 1,
    originalSha256: hash,
    status: 'complete',
    text: `Page ${idx + 1}: ${multiByteBlock}`,
  }));
  const plan = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hash,
    totalPages: 12,
    pages,
  });
  assert.equal(plan.policyVersion, PARTITION_POLICY);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.modelExposureReady, true);
  assert.ok(plan.partCount >= 2, 'multi-byte payload should split into multiple <=256 KiB parts');
  const seenPages = [];
  for (let i = 0; i < plan.parts.length; i++) {
    const part = plan.parts[i];
    assert.ok(part.bytes <= 256 * 1024, `part ${part.partName} exceeded 256 KiB (${part.bytes})`);
    assert.equal(part.partIndex, i + 1);
    assert.equal(part.partCount, plan.partCount);
    assert.equal(part.partName, `${SLUG}-part${i + 1}of${plan.partCount}`);
    assert.equal(part.sourceSha256, hash);
    assert.equal(part.sourceUrl, SOURCE_URL);
    seenPages.push(...part.pageNumbers);
  }
  assert.deepEqual(seenPages, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(plan.aliasIdentity.createsIndependentOriginals, false);
  assert.equal(plan.aliasIdentity.resetsRightsBudget, false);
  assert.equal(plan.acquisitionAuthorized, false);
  assert.equal(plan.publicationEligible, false);
});

test('idempotent rerun, originalSha256 change invalidation, consistent fresh-hash ready status, and strict checkpoint verification', () => {
  const hashA = sha256('original-A');
  const hashB = sha256('original-B');
  const pagesA = makePages(12, hashA, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { text: 'É'.repeat(11900) }])));

  const first = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hashA,
    totalPages: 12,
    pages: pagesA,
  });
  const second = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hashA,
    totalPages: 12,
    pages: pagesA,
    previousPlan: first,
  });
  assert.equal(second.idempotent, true);
  assert.equal(second.invalidatedPreviousParts, false);
  assert.deepEqual(second.parts, first.parts);

  // Old pages carrying hashA stay blocked when originalSha256 moves to hashB.
  const changed = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hashB,
    totalPages: 12,
    pages: pagesA,
    previousPlan: first,
  });
  assert.equal(changed.invalidatedPreviousParts, true);
  assert.equal(changed.status, 'invalidated-original-changed');
  assert.equal(changed.modelExposureReady, false);
  assert.equal(changed.screening.staleHashPages.length, 12);

  // Freshly extracted hashB pages yield status 'ready' + modelExposureReady true + invalidatedPreviousParts true.
  const freshB = planDocumentPartitions({
    slug: SLUG,
    sourceUrl: SOURCE_URL,
    originalSha256: hashB,
    totalPages: 2,
    pages: makePages(2, hashB),
    previousPlan: first,
  });
  assert.equal(freshB.invalidatedPreviousParts, true);
  assert.equal(freshB.status, 'ready');
  assert.equal(freshB.modelExposureReady, true);

  // Checkpoint verification catches missing OR extra/stale parts.
  const fullCheck = verifyPartitionCheckpoint(first, first.parts.map((p) => p.partName));
  assert.equal(fullCheck.complete, true);
  const missingCheck = verifyPartitionCheckpoint(first, first.parts.slice(1).map((p) => p.partName));
  assert.equal(missingCheck.complete, false);
  assert.deepEqual(missingCheck.missingParts, [first.parts[0].partName]);
  const extraCheck = verifyPartitionCheckpoint(first, [...first.parts.map((p) => p.partName), `${SLUG}-part99of99`]);
  assert.equal(extraCheck.complete, false);
  assert.deepEqual(extraCheck.extraParts, [`${SLUG}-part99of99`]);
});

test('path traversal, symlink-like slug, IP literals, single-label hosts, private URNs, and spoofed sourceUrl fail closed', () => {
  const hash = sha256('bad-id');
  assert.throws(() => validateOriginalIdentity({ slug: '../escape', sourceUrl: SOURCE_URL, originalSha256: hash, totalPages: 1 }), /Unsafe/);
  assert.throws(() => validateOriginalIdentity({ slug: 'a/b', sourceUrl: SOURCE_URL, originalSha256: hash, totalPages: 1 }), /Unsafe/);
  for (const badUrl of [
    'https://user:pass@www.inesss.qc.ca/doc.pdf',
    'http://www.inesss.qc.ca/doc.pdf',
    'https://localhost/doc.pdf',
    'https://127.0.0.1/doc.pdf',
    'https://169.254.169.254/doc.pdf',
    'https://[::1]/doc.pdf',
    'https://intranet/doc.pdf',
    'urn:aipharmagent:patient:123',
    'urn:aipharmagent:chat:abc',
  ]) {
    assert.throws(() => validateOriginalIdentity({ slug: SLUG, sourceUrl: badUrl, originalSha256: hash, totalPages: 1 }), /HTTPS|URN/);
  }
});
