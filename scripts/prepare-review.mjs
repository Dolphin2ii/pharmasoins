#!/usr/bin/env node
import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evidenceFor, validateResult } from "./review-queue.mjs";
import { payloadHash } from "./curate.mjs";
import { verifySourceReceipt } from "./source-integrity.mjs";
import { parseSourceEvidence } from "./source-evidence.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const serialize = (value) => `${JSON.stringify(value, null, 2)}\n`;

async function readBounded(file) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!(await handle.stat()).isFile()) throw new Error("Expected regular file");
    const buffer = Buffer.alloc(256 * 1024 + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size === buffer.length) throw new Error("Input exceeds 256 KiB");
    return buffer.subarray(0, size).toString("utf8");
  } finally { await handle.close(); }
}

export async function prepareReview({ inbox = process.env.AIPHARM_INBOX || path.join(root, "inbox"), slug } = {}) {
  if (typeof slug !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(slug)) throw new Error("A valid --slug is required");
  const sourceDir = path.join(inbox, slug);
  if (!(await fs.lstat(sourceDir)).isDirectory()) throw new Error("Expected source directory, not symlink");
  const sourcePath = path.join(sourceDir, `${slug}.jsonld`);
  const sourceText = await readBounded(sourcePath);
  const sourceHash = hash(sourceText);
  const sourcePayload = JSON.parse(sourceText);
  await verifySourceReceipt({ dir: sourceDir, slug, payload: sourcePayload });
  const segments = evidenceFor(sourcePayload);
  const proposals = [];
  for (const name of (await fs.readdir(sourceDir)).filter((name) => /^curator-[a-f0-9]{64}\.proposal\.json$/.test(name)).sort()) {
    const text = await readBounded(path.join(sourceDir, name));
    const proposal = JSON.parse(text);
    if (proposal.sourceHash === sourceHash) proposals.push({ name, text, proposal });
  }
  if (proposals.length !== 1) throw new Error("Expected exactly one proposal matching sourceHash; regenerate stale proposals or resolve ambiguity manually");
  const { name, text, proposal } = proposals[0];
  if (proposal.status !== "review-needed" || proposal.needsHumanReview !== true || !/^[a-f0-9]{64}$/.test(proposal.promptVersion || "")) throw new Error("Invalid unreviewed proposal");
  if (name !== `curator-${hash(sourceHash + proposal.promptVersion)}.proposal.json`) throw new Error("Proposal filename does not match provenance");
  const result = validateResult(proposal.result, segments);
  if (!result.candidates.length) throw new Error("Proposal has no candidates to review");
  const proposalHash = hash(text);
  // Version the output identity so older candidates (including human edits) stay untouched.
  const newSlug = `candidate-${hash(`prepare-review:v5:${proposalHash}`)}`;
  const payload = {
    "@context": { pharm: "https://aipharmagent.com/ontology#", "@vocab": "https://aipharmagent.com/ontology#" },
    "@graph": result.candidates.map((candidate, index) => {
      const evidence = candidate.evidence[0];
      return {
        "@id": `urn:pharmagent:${newSlug}:${index + 1}:1`,
        "@type": "pharm:ClinicalCandidate",
        jurisdiction: candidate.jurisdiction,
        topic: candidate.topic,
        claim: candidate.claim,
        recommendation: candidate.claim,
        uncertainty: candidate.uncertainty,
        ...(candidate.effectiveDate === null ? {} : { effectiveDate: candidate.effectiveDate }),
        ...(candidate.endDate == null ? {} : { endDate: candidate.endDate }),
        sourceEvidence: JSON.stringify(candidate.evidence.map((passage) => ({
          sourceDocument: segments[passage.segment].sourceDocument,
          sourceQuote: passage.quote,
          pageNumber: passage.pageNumber,
        }))),
        sourceQuote: evidence.quote,
        sourceDocument: { "@id": segments[evidence.segment].sourceDocument },
        ...(evidence.pageNumber === null ? {} : { pageNumber: evidence.pageNumber }),
        sourceSegment: evidence.segment,
        sourceDraft: { "@id": `urn:aipharmagent:source-draft:${sourceHash}` },
        sourceHash,
        curatorProposal: { "@id": `urn:aipharmagent:curator-proposal:${proposalHash}` },
        proposalHash,
        promptVersion: proposal.promptVersion,
        curatorWarnings: result.warnings,
        needsHumanReview: true,
        reviewStatus: "human_review",
      };
    }),
  };
  for (const entity of payload["@graph"]) parseSourceEvidence(entity);
  const template = { payloadHash: payloadHash(payload), reviewer: "", sourceReviewed: false, clinicalReviewed: false, privacyReviewed: false, noPhi: false, status: "human_review" };
  if (hash(await readBounded(sourcePath)) !== sourceHash) throw new Error("Source changed during preparation");
  if (await readBounded(path.join(sourceDir, name)) !== text) throw new Error("Proposal changed during preparation");
  const dir = path.join(inbox, newSlug);
  await fs.mkdir(dir, { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error("Expected candidate directory, not symlink");
  const files = [[path.join(dir, `${newSlug}.jsonld`), serialize(payload)], [path.join(dir, "review.template.json"), serialize(template)]];
  // Refuse all conflicts before writing either file; exclusive writes also protect concurrent runs.
  const missing = [];
  for (const [file, content] of files) {
    if (Buffer.byteLength(content) > 256 * 1024) throw new Error("Prepared file exceeds 256 KiB");
    try {
      if (await readBounded(file) !== content) throw new Error(`Refusing to overwrite changed file: ${file}`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missing.push([file, content]);
    }
  }
  for (const [file, content] of missing) {
    try { await fs.writeFile(file, content, { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST" || await readBounded(file) !== content) throw error; }
  }
  return { slug: newSlug, payloadPath: files[0][0], reviewTemplatePath: files[1][0], candidates: result.candidates.length, entities: payload["@graph"].length, idempotent: missing.length === 0, shared: false };
}

async function main() {
  const args = process.argv.slice(2);
  let slug;
  if (args.length === 1 && args[0].startsWith("--slug=")) slug = args[0].slice(7);
  else if (args.length === 2 && args[0] === "--slug") slug = args[1];
  else throw new Error("Usage: node scripts/prepare-review.mjs --slug SOURCE");
  console.log(JSON.stringify(await prepareReview({ slug }), null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
