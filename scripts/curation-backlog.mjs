#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifySourceReceipt } from './source-integrity.mjs';
import { evidenceFor, validateResult } from './review-queue.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX = 256 * 1024;
const hash = value => createHash('sha256').update(value).digest('hex');
const proposalName = /^curator-[a-f0-9]{64}\.proposal\.json$/;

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
    if (!stat.isFile() || stat.size > MAX) throw new Error('Invalid or oversized file');
    const bytes = Buffer.alloc(MAX + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > MAX) throw new Error('Oversized file');
    return bytes.subarray(0, size).toString('utf8');
  } finally { await handle.close(); }
}

// Local artifacts only: no daemon reconciliation, model calls, eligibility decisions or writes.
export async function curationBacklog({ inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox') } = {}) {
  inbox = await directory(inbox);
  const promptVersion = hash(await read(path.join(root, 'prompts/aipharmagent-curator.md')));
  const counts = {
    scope: 'local-receipt-backed-intake', categoriesOverlap: true, remoteWmReconciled: false,
    sourceFolders: 0, validPrivateSources: 0, integrityBlocked: 0,
    unsupportedSourceShapes: 0, unprocessed: 0, currentProposals: 0,
    emptyProposals: 0, staleProposals: 0, invalidProposals: 0,
    rightsRecorded: 0, rightsUnresolved: 0, publicationRecorded: 0,
    publishedWithoutAccounting: 0,
    invalidPublicationRecords: 0, symlinksBlocked: 0,
  };
  for await (const entry of await fs.opendir(inbox)) {
    if (entry.name.startsWith('.') || entry.name.startsWith('candidate-')) continue;
    if (entry.isSymbolicLink()) { counts.symlinksBlocked++; continue; }
    if (!entry.isDirectory()) continue;
    counts.sourceFolders++;
    const dir = path.join(inbox, entry.name);
    let sourceText, payload;
    try {
      await directory(dir);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(entry.name)) throw new Error('Invalid source folder');
      sourceText = await read(path.join(dir, `${entry.name}.jsonld`));
      payload = JSON.parse(sourceText);
      await verifySourceReceipt({ dir, slug: entry.name, payload });
    } catch { counts.integrityBlocked++; continue; }
    counts.validPrivateSources++;
    const sourceHash = hash(sourceText);
    let segments;
    try { segments = evidenceFor(payload); }
    catch { counts.unsupportedSourceShapes++; }
    let current = false, published = false, accounting = false;
    try {
      for await (const artifact of await fs.opendir(dir)) {
        if (artifact.name === 'publication-accounting.json') accounting = true;
        if (proposalName.test(artifact.name)) {
          try {
            const proposal = JSON.parse(await read(path.join(dir, artifact.name)));
            if (proposal.sourceHash !== sourceHash || proposal.promptVersion !== promptVersion) {
              counts.staleProposals++;
              continue;
            }
            if (!segments || artifact.name !== `curator-${hash(sourceHash + promptVersion)}.proposal.json`
              || proposal.status !== 'review-needed' || proposal.needsHumanReview !== true) throw new Error('Invalid proposal');
            validateResult(proposal.result, segments);
            current = true;
            counts.currentProposals++;
            if (!proposal.result.candidates.length) counts.emptyProposals++;
          } catch { counts.invalidProposals++; }
        }
        if (/^automated-[a-f0-9]{64}\.receipt\.json$/.test(artifact.name)) {
          try {
            const receipt = JSON.parse(await read(path.join(dir, artifact.name)));
            const assetName = artifact.name.replace('.receipt.json', '');
            if (receipt.contextGraphId !== 'aipharmagent' || receipt.sourceSlug !== entry.name
              || receipt.assetName !== assetName || assetName !== `automated-${receipt.payloadHash}`
              || receipt.shared !== true || !Number.isFinite(Date.parse(receipt.sharedAt))
              || receipt.publicationStatus !== 'automatically curated; not human verified'
              || receipt.humanVerification !== 'not-human-verified') throw new Error('Invalid publication receipt');
            const asset = JSON.parse(await read(path.join(dir, `${assetName}.jsonld`)));
            if (hash(JSON.stringify(asset)) !== receipt.payloadHash) throw new Error('Publication asset mismatch');
            published = true;
          } catch { counts.invalidPublicationRecords++; }
        }
      }
    } catch { counts.integrityBlocked++; }
    if (!current) counts.unprocessed++;
    if (published) counts.publicationRecorded++;
    if (published && !accounting) counts.publishedWithoutAccounting++;
    // A recorded rights shape is not a validated permission or a publication eligibility result.
    try {
      const rights = JSON.parse(await read(path.join(dir, 'publication-eligibility.json')));
      if (rights.version !== 1 || rights.sourceHash !== sourceHash || rights.authoritativeOriginal !== true
        || rights.permission !== 'permitted' || !['OPQ-partial-reproduction', 'INESSS-attribution', 'INESSS-noncommercial-attribution'].includes(rights.policy)
        || rights.reuseScope !== 'public-evidence-excerpts-and-derived-claims'
        || !Array.isArray(rights.sourceUrls) || !rights.sourceUrls.length
        || !rights.rightsEvidence || typeof rights.rightsEvidence.quote !== 'string'
        || typeof rights.rightsEvidence.url !== 'string') throw new Error('Unresolved rights');
      counts.rightsRecorded++;
    } catch { counts.rightsUnresolved++; }
  }
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length > 2) throw new Error('No CLI arguments supported');
    console.log(JSON.stringify(await curationBacklog()));
  } catch {
    console.error('Local intake backlog inventory failed; no private details emitted');
    process.exitCode = 1;
  }
}
