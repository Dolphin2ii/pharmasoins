#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PL67_SOURCES } from "./seed-pl67.mjs";
import { INTAKE_PHI } from "./curate.mjs";
import { budgetPath, releaseDocument, reserveDocument } from "./hermes-budget.mjs";

const run = promisify(execFile);
const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const MAX_BYTES = 8 * 1024 * 1024;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function unique(pages, marker, description) {
  const found = pages.filter((page) => marker.test(page.text));
  if (found.length !== 1) throw new Error(`Missing or ambiguous ${description}`);
  return found[0];
}

export function selectPages(text, kind) {
  const pages = text.split("\f").map((text, i) => ({ text, pdfPage: i + 1 }));
  const label = (n) => kind === "law" ? new RegExp(`\\n[ \\t]+${n}\\s*$`) : new RegExp(`^Partie 2[^\\n]*\\s${n}\\s*\\n`);
  const printed = kind === "law" ? [16, 17, 18, 24, 25] : kind === "1340" ? [5398, 5399, 5400, 5401] : kind === "1341" ? [5402, 5403, 5404] : null;
  if (!printed) throw new Error("Unknown extract kind");
  const selected = printed.map((n) => ({ ...unique(pages, label(n), `printed page ${n}`), printedPage: n }));
  for (let i = 1; i < selected.length; i++) {
    const delta = selected[i].printedPage - selected[i - 1].printedPage;
    if (selected[i].pdfPage - selected[i - 1].pdfPage !== delta) throw new Error("Inconsistent printed/PDF page mapping");
  }
  if (kind === "law") {
    unique(pages, /^51\.\s+L’article 17/m, "statute section 51");
    unique(pages, /^87\.\s+La présente loi entre en vigueur/m, "statute section 87");
    if (!/^LOI SUR LA PHARMACIE\s*$/m.test(selected[0].text) || !/^51\.\s+L’article 17/m.test(selected[1].text) || !/^87\.\s+La présente loi entre en vigueur/m.test(selected.at(-1).text)) throw new Error("Statute headings do not match selected pages");
  } else {
    const decree = new RegExp(`^Décret ${kind}-2026, 19 août 2026(?:[ \\t]|$)`, "m");
    if (unique(pages, decree, `decree ${kind}`).pdfPage !== selected[0].pdfPage) throw new Error("Decree does not start on selected page");
    const section = kind === "1340" ? "19" : "8";
    if (!new RegExp(`(?:^|[ \\t]{2,})${section}\\.\\s+Le présent règlement entre en vigueur le`, "m").test(selected.at(-1).text)) throw new Error("Missing decree commencement section");
    if (selected.some((p) => new RegExp(`^Décret (?!${kind}-2026)\\d+-\\d+`, "m").test(p.text))) throw new Error("Unrelated decree in selection");
  }
  return selected;
}

export function makeExtract(pages, { url, originalSha256, kind }) {
  if (!/^[a-f0-9]{64}$/.test(originalSha256)) throw new Error("Invalid original SHA256");
  return pages.map((page) => [
    "Selected official legal source extract; not clinical approval; human review required.",
    `Original URL: ${url}`,
    `Original PDF SHA256: ${originalSha256}`,
    `Extraction: pdftotext -layout -enc UTF-8; no OCR; kind=${kind}`,
    `Original PDF page (1-based): ${page.pdfPage}; printed page: ${page.printedPage}`,
    `Original citation: ${url}#page=${page.pdfPage}`,
    "Intake pageNumber is extract sequence, not original PDF pagination.",
    "--- Original page text ---", page.text,
  ].join("\n")).join("\f");
}

// Diagnostics only: never change, redact, or override the shared PHI guard.
export function phiCategories(text) {
  if (!INTAKE_PHI.test(text)) return [];
  const rules = {
    health_card_identifier: /\b[A-Z]{4}\d{8}\b/i,
    social_identifier: /\b\d{3}[\s-]\d{3}[\s-]\d{3}\b|\b(?:NAM|NAS|RAMQ|SIN)\s*[:#-]?\s*\d{9}\b/i,
    labelled_patient_name: /\b(?:patient|patiente)\s*:\s*[A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]+|\b(?:nom\s+(?:du|de\s+la)\s+patient|patient\s+name)\s*:\s*\S+/i,
    capitalized_patient_name: /\b(?:[Pp][Aa][Tt][Ii][Ee][Nn][Tt][Ee]?)\s+[A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]+/,
    labelled_birth_date: /\b(?:date\s+de\s+naissance|naissance|DOB|born|né(?:e)?\s+le)\s*[:=-]?\s*(?:(?:19|20)\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/](?:19|20)\d{2}|\d{1,2}\s+[a-zéû]+\s+(?:19|20)\d{2})\b/i,
  };
  return Object.entries(rules).filter(([, re]) => re.test(text)).map(([name]) => name);
}

async function acquire(source, dir) {
  const url = new URL(source.url);
  if (url.protocol !== "https:" || url.hostname !== "www.publicationsduquebec.gouv.qc.ca" || url.username || url.password || url.port) throw new Error("Invalid official source URL");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`Fetch ${response.status}`); }
  if (Number(response.headers.get("content-length")) > MAX_BYTES) { await response.body?.cancel(); throw new Error("Original PDF exceeds 8 MB"); }
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > MAX_BYTES) throw new Error("Original PDF exceeds 8 MB");
    parts.push(part);
  }
  const bytes = Buffer.concat(parts);
  if (bytes.subarray(0, 5).toString() !== "%PDF-") throw new Error("Source is not a PDF");
  const originalSha256 = sha256(bytes);
  const file = path.join(dir, `${source.id}-${originalSha256}.pdf`);
  await fs.writeFile(file, bytes, { mode: 0o600, flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  if (sha256(await fs.readFile(file)) !== originalSha256) throw new Error("Saved original hash mismatch");
  await fs.chmod(file, 0o600);
  const { stdout } = await run("pdftotext", ["-layout", "-enc", "UTF-8", file, "-"], { timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
  return { text: stdout, originalSha256, originalFile: file, originalBytes: size };
}

export async function extractPl67({ dryRun = false, ingest: ingress, acquireSource = acquire, selectPages: selectPagesFn = selectPages, reserve: reserveFn = null, budget = budgetPath() } = {}) {
  const dir = path.join(root, "data/legal-sources");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  let ingest = ingress;
  if (!ingest) {
    const { ingestThroughGate } = await import("./hermes-ingest.mjs");
    if (!(await import("./hermes-convert.mjs")).convertPolicy().enabled) {
      // Contained: no acquisition, no extraction, no per-source failure state.
      return { dryRun, layer: "working-memory", shared: false, clinicalApproval: false, needsHumanReview: true, extracts: [], errors: [], deferred: true, containment: 'hermes-gate-off' };
    }
    ingest = ingestThroughGate;
  }
  const report = { dryRun, layer: "working-memory", shared: false, clinicalApproval: false, needsHumanReview: true, extracts: [], errors: [] };
  // Only the shared boundary is budgeted; an injected ingest implementation (tests) is not.
  const gated = !ingress || Boolean(reserveFn) || ingest === ingestThroughGate;
  const reserve = async () => (reserveFn ? reserveFn({ file: budget, stage: "extract-pl67" }) : reserveDocument({ file: budget, stage: "extract-pl67" }));
  let stop = false;
  for (const [id, kinds] of [["S1", ["law"]], ["S2", ["1340", "1341"]]]) {
    if (stop) break;
    const source = PL67_SOURCES.find((s) => s.id === id);
    // Reserve BEFORE acquiring the original: once the cycle's document cap is gone, no further source
    // is fetched, no further kind is extracted and no model is invoked.
    let reservation = null;
    try {
      if (gated) {
        try { reservation = await reserve(); }
        catch (error) { report.deferred = true; report.budget = error.reason || 'budget-unavailable'; break; }
      }
      const original = await acquireSource(source, dir);
      for (const kind of kinds) {
        if (gated && !reservation) {
          try { reservation = await reserve(); }
          catch (error) { report.deferred = true; report.budget = error.reason || 'budget-unavailable'; stop = true; break; }
        }
        const pages = selectPagesFn(original.text, kind);
        const provenance = { url: source.url, originalSha256: original.originalSha256, originalFile: original.originalFile, originalBytes: original.originalBytes, kind, pages: pages.map(({ pdfPage, printedPage }) => ({ pdfPage, printedPage })) };
        const text = makeExtract(pages, provenance);
        try {
          const receipt = await ingest({ text, name: `pl67-${kind}-extract`, source: source.url }, { dryRun }, gated ? { reservation, budget, stage: "extract-pl67" } : {});
          reservation = null; // settled exactly once by the boundary
          if (receipt.shared !== false || receipt.layer !== "working-memory") throw new Error("Intake did not confirm private working-memory staging");
          report.extracts.push({ ...provenance, receipt });
        } catch (error) {
          report.errors.push({ ...provenance, error: error.message, matchedCategories: phiCategories(text + "\n" + source.url) });
        } finally {
          // The boundary settles any reservation it was handed, including on refusal; never replay
          // a settled token into the next kind.
          reservation = null;
        }
      }
    } catch (error) { report.errors.push({ id, url: source?.url, error: error.message }); }
    finally { if (reservation) await releaseDocument({ file: budget, id: reservation.id }).catch(() => {}); }
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--dry-run")) { console.error("Usage: node --env-file=.env scripts/extract-pl67.mjs [--dry-run]"); process.exitCode = 1; }
  else extractPl67({ dryRun: args.includes("--dry-run") }).then((report) => { console.log(JSON.stringify(report, null, 2)); if (report.errors.length) process.exitCode = 1; }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
