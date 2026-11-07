#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PL67_MANIFEST = JSON.parse(await fs.readFile(new URL("../pl67-sources.json", import.meta.url), "utf8"));
// A fixed audited corpus, not a crawler or a caller-supplied URL list.
export const PL67_SOURCES = Object.freeze(PL67_MANIFEST.sources.map((source) => Object.freeze({ ...source })));

export async function seedPl67({ dryRun = false, ingest: ingress } = {}) {
  const report = {
    checkedAt: new Date().toISOString(), asOf: PL67_MANIFEST.asOf, dryRun,
    layer: "working-memory", shared: false, clinicalApproval: false,
    needsHumanReview: true, reviewStatus: "human_review",
    notice: PL67_MANIFEST.notice, planned: PL67_SOURCES, ingested: [], errors: [],
  };
  if (dryRun) return report;
  const ingest = ingress || (await import("./intake.mjs")).ingest;
  for (const source of PL67_SOURCES) {
    try {
      // Intake owns content hashing, retry validation, receipts and the unchanged 8 MB cap.
      const receipt = await ingest({ url: source.url, source: source.url, name: source.name }, { dryRun: false });
      if (receipt.shared !== false || receipt.layer !== "working-memory") throw new Error("Intake did not confirm private working-memory staging");
      report.ingested.push({ id: source.id, url: source.url, ...receipt });
    } catch (error) {
      report.errors.push({ id: source.id, url: source.url, error: error.message,
        ...(source.failureSuggestion ? { suggestion: source.failureSuggestion } : {}) });
    }
  }
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--dry-run")) throw new Error("Usage: node --env-file=.env scripts/seed-pl67.mjs [--dry-run]");
  const report = await seedPl67({ dryRun: args.includes("--dry-run") });
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
