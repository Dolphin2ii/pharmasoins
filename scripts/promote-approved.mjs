#!/usr/bin/env node
import fs from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertShareable, promoteDrop } from "./curate.mjs";
import { slug } from "./dkg.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BYTES = 4 * 1024 * 1024;

async function readJson(file) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("Unsafe JSON file");
    const parts = [];
    let size = 0;
    for await (const part of handle.createReadStream({ autoClose: false })) {
      size += part.length;
      if (size > MAX_BYTES) throw new Error("Oversized JSON file");
      parts.push(part);
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } finally { await handle.close(); }
}

export async function promoteApproved({
  inbox = process.env.AIPHARM_INBOX || path.join(root, "inbox"),
  limit = 5,
  promote = promoteDrop,
  dryRun = false,
} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("limit must be an integer from 1 to 20");
  if (typeof dryRun !== "boolean" || typeof promote !== "function") throw new Error("Invalid promotion options");
  if (typeof inbox !== "string" || !inbox || inbox.includes("\0")) throw new Error("Invalid inbox path");
  inbox = path.resolve(inbox);
  if (!(await fs.lstat(inbox)).isDirectory() || await fs.realpath(inbox) !== inbox) throw new Error("Inbox must be a real directory without symlinks");
  const report = { dryRun, scanned: 0, attempted: 0, promoted: 0, reused: 0, ready: 0, skipped: 0, failed: 0, truncated: false, results: [] };
  const candidates = [];
  const directory = await fs.opendir(inbox);
  // shortcut: inspect only 1000 entries per run; partition the inbox before it grows beyond this cap.
  for await (const entry of directory) {
    if (report.scanned === 1000) { report.truncated = true; break; }
    report.scanned++;
    if (!entry.isDirectory() || slug(entry.name) !== entry.name) {
      report.skipped++;
      continue;
    }
    const dir = path.join(inbox, entry.name);
    try {
      if (!(await fs.lstat(dir)).isDirectory() || await fs.realpath(dir) !== dir) throw new Error("Unsafe directory");
      const review = await readJson(path.join(dir, `${entry.name}.review.json`));
      const file = path.join(dir, `${entry.name}.jsonld`);
      const payload = await readJson(file);
      assertShareable(payload, review, entry.name);
      let hasReceipt = false;
      try {
        await readJson(path.join(dir, "promotion.receipt.json"));
        hasReceipt = true;
      } catch (error) { if (error.code !== "ENOENT") throw error; }
      let attemptedAt = 0;
      try {
        const attempt = await readJson(path.join(dir, "promotion.attempt.json"));
        if (typeof attempt?.attemptedAt !== "string" || !Number.isFinite(Date.parse(attempt.attemptedAt))) throw new Error("Invalid attempt state");
        attemptedAt = Date.parse(attempt.attemptedAt);
        if (attemptedAt <= 0) throw new Error("Invalid attempt timestamp");
      } catch (error) { if (error.code !== "ENOENT") throw error; }
      candidates.push({ slug: entry.name, file, review, payload, hasReceipt, attemptedAt });
    } catch {
      report.skipped++;
      report.results.push({ slug: entry.name, status: "skipped" });
    }
  }
  candidates.sort((a, b) => Number(a.hasReceipt) - Number(b.hasReceipt) || a.attemptedAt - b.attemptedAt || a.slug.localeCompare(b.slug));
  report.ready = candidates.length;
  for (const drop of candidates.slice(0, limit)) {
    if (dryRun) {
      report.results.push({ slug: drop.slug, status: "ready" });
      continue;
    }
    report.attempted++;
    try {
      const dir = path.dirname(drop.file);
      if (!(await fs.lstat(dir)).isDirectory() || await fs.realpath(dir) !== dir) throw new Error("Unsafe directory");
      const temporary = path.join(dir, `.promotion.attempt.${randomUUID()}.tmp`);
      try {
        await fs.writeFile(temporary, `${JSON.stringify({ attemptedAt: new Date().toISOString() })}\n`, { mode: 0o600, flag: "wx" });
        await fs.rename(temporary, path.join(dir, "promotion.attempt.json"));
      } finally { await fs.rm(temporary, { force: true }); }
      const receipt = await promote(drop);
      const status = receipt?.reused ? "reused" : "promoted";
      report[status]++;
      report.results.push({ slug: drop.slug, status });
    } catch {
      report.failed++;
      report.results.push({ slug: drop.slug, status: "failed" });
    }
  }
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  let limit = 5;
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--limit") limit = Number(args[++i]);
    else if (arg.startsWith("--limit=")) limit = Number(arg.slice(8));
    else throw new Error("Usage: promote-approved.mjs [--dry-run] [--limit 1..20]");
  }
  const report = await promoteApproved({ limit, dryRun });
  console.log(JSON.stringify(report, null, 2));
  if (report.failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error("Promotion failed; verify inbox paths and --limit (1..20).");
    process.exitCode = 1;
  });
}
