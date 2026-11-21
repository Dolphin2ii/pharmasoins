#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ALLOWED_HOSTS } from './intake.mjs';
import { ingestThroughGate, HermesGateRefusal } from './hermes-ingest.mjs';
import { budgetPath, releaseDocument, reserveDocument } from './hermes-budget.mjs';
import { convertPolicy } from './hermes-convert.mjs';

const manifestPath = fileURLToPath(new URL('../reclamacie-sources.json', import.meta.url));
const MAX_BYTES = 8 * 1024 * 1024;
const PDF_PATH = /^\/ajustements\/(?:Anticoag|Asthme|DLP|DM|HTA|HypoT4|MPOC|Migraine|TDAH)-boite-a-outil\.pdf$/;

export function validateManifest(manifest) {
  if (manifest?.version !== 1 || manifest.sourceHost !== 'reclamacie.com' || manifest.rightsStatus !== 'unknown-human-source-rights-check-required' || !Array.isArray(manifest.documents) || !manifest.documents.length || manifest.documents.length > 9) throw new Error('Invalid bounded Reclamacie manifest');
  const seen = new Set();
  for (const doc of manifest.documents) {
    const url = new URL(doc.url);
    if (url.origin !== 'https://reclamacie.com' || url.username || url.password || url.search || url.hash || !PDF_PATH.test(url.pathname) || url.href !== doc.url) throw new Error('Untrusted Reclamacie source URL');
    if (seen.has(doc.url) || doc.id !== path.basename(url.pathname, '.pdf').toLowerCase() || !/^[a-f0-9]{64}$/.test(doc.sha256) || !Number.isSafeInteger(doc.bytes) || doc.bytes < 5 || !Number.isSafeInteger(doc.pages) || doc.pages < 1) throw new Error('Invalid document provenance');
    seen.add(doc.url);
  }
  return manifest;
}

export async function stageReclamacie({ manifest, dryRun = true, limit = 9, ingestDocument = ingestThroughGate, fetchSource = fetch } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 9) throw new Error('Limit must be between 1 and 9');
  manifest = validateManifest(manifest || JSON.parse(await fs.readFile(manifestPath, 'utf8')));
  // Do not turn a local snapshot into an escape hatch around the shared intake allowlist.
  if (!ALLOWED_HOSTS.has('reclamacie.com')) throw new Error('Shared intake must explicitly allow reclamacie.com before staging');
  if (ingestDocument === ingestThroughGate && !convertPolicy().enabled) {
    // Contained: no fetch, no per-document failure state; the manifest stays untouched.
    return { dryRun, shared: false, needsHumanReview: true, rightsStatus: (manifest || {}).rightsStatus || null, results: [], deferred: true, containment: 'hermes-gate-off' };
  }

  const results = [];
  const gated = ingestDocument === ingestThroughGate;
  const documents = manifest.documents.slice(0, limit);
  let deferred = 0;
  for (const [index, doc] of documents.entries()) {
    // The manifest is fixed and hash-bound, so a document above the shared 8 MB cap is a known manual
    // job, not a cycle failure: it never downloads, reserves or touches per-document state.
    if (doc.bytes > MAX_BYTES) {
      results.push({ id: doc.id, url: doc.url, status: 'oversized-manual-required', bytes: doc.bytes, error: 'manual-bounded-intake-required' });
      continue;
    }
    // Reserve BEFORE the fetch: an exhausted cycle budget must not download or stage anything, and
    // must not touch per-document state.
    let reservation = null;
    if (gated) {
      try { reservation = await reserveDocument({ file: budgetPath(), stage: 'reclamacie-sources' }); }
      catch (error) {
        deferred = documents.length - index;
        results.push({ id: doc.id, url: doc.url, status: 'deferred', error: error.reason || 'budget-unavailable' });
        break;
      }
    }
    try {
      const response = await fetchSource(doc.url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Fetch ${response.status}`); }
      const parts = [];
      let size = 0;
      for await (const part of response.body) {
        size += part.length;
        if (size > MAX_BYTES) throw new Error('Source exceeds 8 MB');
        parts.push(Buffer.from(part));
      }
      const bytes = Buffer.concat(parts);
      if (bytes.subarray(0, 5).toString() !== '%PDF-' || bytes.length !== doc.bytes || createHash('sha256').update(bytes).digest('hex') !== doc.sha256) throw new Error('Public PDF changed; human provenance check required');
      const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'reclamacie-source-'));
      try {
        const file = path.join(temp, `${doc.id}.pdf`);
        await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
        // Only verified public bytes enter intake; its PHI, OCR and idempotency guards remain active.
        const receipt = await ingestDocument(
          { file, source: doc.url, name: `reclamacie-${doc.id}` },
          { dryRun },
          gated ? { reservation, budget: budgetPath(), stage: 'reclamacie-sources' } : {},
        );
        reservation = null; // settled exactly once by the boundary
        results.push({ id: doc.id, url: doc.url, sourceHash: doc.sha256, status: dryRun ? 'validated' : 'staged', receipt });
      } finally { await fs.rm(temp, { recursive: true, force: true }); }
    } catch (error) {
      // A stage/cycle deadline pauses the whole stage: stop fetching and count what was not
      // attempted as deferred, never as a source block or failure.
      if (error instanceof HermesGateRefusal && error.category === 'hermes-stage-deadline') {
        reservation = null; // settled exactly once by the boundary
        deferred = documents.length - index;
        results.push({ id: doc.id, url: doc.url, status: 'deferred', error: error.category });
        break;
      }
      results.push({ id: doc.id, url: doc.url, status: 'blocked', error: error.message });
    }
    finally { if (reservation) await releaseDocument({ file: budgetPath(), id: reservation.id }).catch(() => {}); }
  }
  return { dryRun, shared: false, needsHumanReview: true, rightsStatus: manifest.rightsStatus, results, ...(deferred ? { deferred } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--stage', '--dry-run'].includes(arg) && !/^--limit=[1-9]$/.test(arg)) || args.filter(arg => arg.startsWith('--limit=')).length > 1 || (args.includes('--stage') && args.includes('--dry-run'))) {
    console.error('Use --dry-run (default) or --stage, optionally --limit=1 through --limit=9'); process.exitCode = 1;
  } else {
    const limit = Number(args.find(arg => arg.startsWith('--limit='))?.split('=')[1] || 9);
    stageReclamacie({ dryRun: !args.includes('--stage'), limit }).then(result => {
      console.log(JSON.stringify(result, null, 2));
      if (result.results.some(item => item.status === 'blocked')) process.exitCode = 1;
    }).catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
