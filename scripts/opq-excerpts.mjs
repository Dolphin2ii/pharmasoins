#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ingest } from "./intake.mjs";
import { INTAKE_PHI } from "./curate.mjs";
import { phiCategories } from "./extract-pl67.mjs";

export const SOURCES = {
  activities: "https://www.opq.org/wp-content/uploads/2026/10/Guide_act_prof_ph_avant_9_dec.pdf",
  delegation: "https://www.opq.org/wp-content/uploads/2022/08/Guide_delegation_VF.pdf",
  substitution: "https://www.opq.org/wp-content/uploads/2021/08/Guide_substitution_OPQ_VF_modifs_nov_2022.pdf",
  exercise: "https://www.opq.org/wp-content/uploads/2020/12/Guide_exercice_nouv_act_fev_2022.pdf",
  prescription: "https://www.opq.org/wp-content/uploads/2026/10/Guide_prescription_ph_avant_9_dec.pdf",
};
const dir = fileURLToPath(new URL("../data/opq-excerpts/", import.meta.url));
const MAX_BYTES = 8 * 1024 * 1024;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const exec = promisify(execFile);
async function run(command, args) {
  try { return (await exec(command, args, { timeout: 30000, maxBuffer: 1024 * 1024 })).stdout; }
  catch { throw new Error("Bounded PDF conversion failed; manual inspection required"); }
}

export async function acquire(id) {
  const url = SOURCES[id];
  if (!url) throw new Error("Unknown OPQ source");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`Fetch ${response.status}`); }
  if (Number(response.headers.get("content-length")) > MAX_BYTES) { await response.body?.cancel(); throw new Error("Original exceeds 8 MiB"); }
  const parts = [];
  let size = 0;
  try {
    for await (const part of response.body) {
      size += part.length;
      if (size > MAX_BYTES) throw new Error("Original exceeds 8 MiB");
      parts.push(part);
    }
  } catch { throw new Error("Original download failed or exceeds 8 MiB"); }
  const bytes = Buffer.concat(parts);
  if (bytes.subarray(0, 5).toString() !== "%PDF-") throw new Error("Original is not a PDF");
  const originalSha256 = hash(bytes);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  const originalFile = path.join(dir, `${id}-${originalSha256}.pdf`);
  await fs.writeFile(originalFile, bytes, { flag: "wx", mode: 0o600 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  if (hash(await fs.readFile(originalFile)) !== originalSha256) throw new Error("Saved original hash mismatch");
  await fs.chmod(originalFile, 0o600);
  const info = await run("pdfinfo", [originalFile]);
  const totalPages = Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
  if (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > 1000) throw new Error("Unsupported PDF page count");
  const original = { id, url, originalSha256, originalFile, originalBytes: size, totalPages, acquiredAt: new Date().toISOString() };
  await fs.writeFile(`${originalFile}.json`, JSON.stringify(original, null, 2) + "\n", { mode: 0o600 });
  const rawFields = ["utf8", "latin1"].flatMap((encoding) => bytes.toString(encoding).match(/\b(?:NAM|NAS|RAMQ|SIN|patient(?:e)?|nom\s+(?:du|de\s+la)\s+patient|patient\s+name|date\s+de\s+naissance|naissance|DOB|born|né(?:e)?\s+le)\b[^\r\n]{0,256}/gi) || []);
  return { ...original, metadataBlocked: INTAKE_PHI.test(info) || rawFields.some((field) => INTAKE_PHI.test(field) || /\b(?:NAM|RAMQ)\s*[:#=-]?\s*[A-Z]{4}\d{8}\b/i.test(field)) };
}

export function pageInput(original, page, text) {
  if (!Object.values(SOURCES).includes(original.url) || !/^[a-f0-9]{64}$/.test(original.originalSha256)) throw new Error("Invalid original provenance");
  if (!Number.isInteger(page) || page < 1 || page > original.totalPages || page > 1000 || text.includes("\f")) throw new Error("Invalid original PDF page");
  if (!text.trim()) throw new Error("Blank text layer; OCR/manual inspection required");
  const body = [
    "Selected OPQ text-layer excerpt only; not complete document coverage or clinical approval.",
    "Acquisition grants no reuse rights or clinical approval; publication requires automated source, privacy and reuse eligibility checks. Pharmacist assessment required before clinical use.",
    `Original URL: ${original.url}`,
    `Original PDF SHA256: ${original.originalSha256}`,
    `Original PDF page: ${page}/${original.totalPages}; printed pagination not verified.`,
    `Original citation: ${original.url}#page=${page}`,
    "Extraction: pdftotext -layout -enc UTF-8; no OCR; image content not verified.",
    "--- Original page text ---", text,
  ].join("\n");
  const value = "\f".repeat(page - 1) + body;
  if (Buffer.byteLength(value) > 256 * 1024) throw new Error("Selected page exceeds 256 KiB");
  return { text: value, source: original.url, name: `opq-${original.id}-p${page}` };
}

export async function processPages({ original, pages, stage = false, readPage, intake = ingest }) {
  if (!Array.isArray(pages) || !pages.length || pages.length > 10 || new Set(pages).size !== pages.length || pages.some((p) => !Number.isInteger(p) || p < 1 || p > original.totalPages)) throw new Error("Select 1..10 distinct original PDF pages");
  const results = [];
  for (const page of pages) {
    let categories = [];
    try {
      if (original.metadataBlocked) throw new Error("Metadata privacy refusal");
      const text = await readPage(page);
      const input = pageInput(original, page, text);
      categories = phiCategories(input.text);
      if (INTAKE_PHI.test(input.text)) {
        results.push({ page, status: "blocked", reason: "privacy-refusal", categories });
        continue;
      }
      const receipt = await intake(input, { dryRun: !stage });
      if (receipt.shared !== false || receipt.layer !== "working-memory") throw new Error("Unexpected intake scope");
      results.push({ page, status: stage ? "written" : "dry-run", idempotent: receipt.idempotent === true, version: receipt.version, sourceHash: receipt.sourceHash });
    } catch {
      // Never echo conversion/intake errors: external diagnostics can contain source text.
      results.push({ page, status: "blocked", reason: "page-refused-or-conversion-failed", categories });
    }
  }
  return { ...original, stage, layer: "working-memory", shared: false, clinicalApproval: false, needsHumanReview: true, results };
}

async function main() {
  const args = process.argv.slice(2);
  const options = new Map();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--stage") options.set("--stage", true);
    else if (["--source", "--pages"].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith("--")) options.set(args[i], args[++i]);
    else throw new Error("Usage: opq-excerpts.mjs --source activities|delegation|substitution|exercise|prescription --pages 1,2 [--stage]");
  }
  const pages = String(options.get("--pages") || "").split(",").map(Number);
  if (!pages.length || pages.length > 10 || pages.some((p) => !Number.isInteger(p) || p < 1)) throw new Error("Select 1..10 original PDF pages");
  const original = await acquire(options.get("--source"));
  const report = await processPages({ original, pages, stage: options.has("--stage"), readPage: async (page) => (await run("pdftotext", ["-f", String(page), "-l", String(page), "-layout", "-enc", "UTF-8", original.originalFile, "-"])).replace(/\f$/, "") });
  await fs.writeFile(path.join(dir, `${original.id}-${original.originalSha256}-last-run.json`), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
  if (report.results.some((r) => r.status === "blocked")) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch(() => { console.error("OPQ excerpt acquisition or selection failed; inspect configuration without exposing source text"); process.exitCode = 1; });
