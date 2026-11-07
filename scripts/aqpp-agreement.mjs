#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ingest } from "./intake.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PDF_HASH = "d8570dd464563d848e26554405f3c64872ffe362f6a8637cf8bd8f2a6e2854b2";
export const SOURCE = `urn:aipharmagent:aqpp-msss-2025:${PDF_HASH}`;
export const IMAGE_PAGES = new Set([30, 32, 34, 36, 40, 42, 60, ...Array.from({ length: 10 }, (_, i) => i + 91)]);
const exec = promisify(execFile);
const run = async (cmd, args) => (await exec(cmd, args, { timeout: 30000, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" })).stdout;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function splitPages(text, count) {
  const pages = text.split("\f");
  if (pages.at(-1) === "") pages.pop();
  if (pages.length !== count || pages.some((page) => !page.trim())) throw new Error("Incomplete PDF text extraction; manual review required");
  return pages;
}

export function pageInput(page, text, ocr = "") {
  if (!Number.isInteger(page) || page < 1 || page > 102) throw new Error("Invalid original PDF page");
  const header = `SECONDARY USER-SUPPLIED AQPP TRAINING SLIDES. NOT THE SIGNED AGREEMENT.\nVisible title: La nouvelle entente : ce qu'il faut savoir. Content date: 1er octobre 2026.\nOriginal PDF SHA256: ${PDF_HASH}\nOriginal PDF page: ${page}/102. Printed slide numbers may differ; cite PDF page.\nStatus: draft; needs human review; no clinical approval; no fee promotion; public original URL not verified; restricted redistribution.\n`;
  const body = `${header}\n[PDF TEXT LAYER]\n${text}${ocr ? `\n[UNVERIFIED OCR OF IMAGE CONTENT; layout and amounts require visual/primary-source corroboration]\n${ocr}` : ""}`;
  const value = "\f".repeat(page - 1) + body;
  if (Buffer.byteLength(value) >= 256 * 1024) throw new Error("Page batch exceeds 256 KiB");
  // Padding preserves intake's original PDF pageNumber/citation without changing its PHI guard.
  return { text: value, source: SOURCE, name: `aqpp-secondary-p${String(page).padStart(3, "0")}` };
}

export async function processPages({ pages, start = 1, limit = 5, stage = false, checkpoint = { sourceHash: PDF_HASH, pages: {} }, save = async () => {}, intake = ingest, ocrPage = async () => "" }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 5 || !Number.isInteger(start) || start < 1 || start > pages.length) throw new Error("Use --limit 1..5 and --start within PDF pages");
  if (checkpoint.sourceHash !== PDF_HASH || !checkpoint.pages || typeof checkpoint.pages !== "object" || Array.isArray(checkpoint.pages)) throw new Error("Checkpoint source mismatch");
  const results = [];
  for (let page = start; page <= Math.min(pages.length, start + limit - 1); page++) {
    try {
      const ocr = IMAGE_PAGES.has(page) ? await ocrPage(page) : "";
      if (IMAGE_PAGES.has(page) && !ocr.trim()) throw new Error("Missing image-content OCR; page not complete");
      const result = await intake(pageInput(page, pages[page - 1], ocr), { dryRun: !stage });
      const entry = { page, status: stage ? "written" : "dry-run", textLayerHash: hash(pages[page - 1]), ocr: Boolean(ocr), originalSourceHash: PDF_HASH, ...result };
      if (entry.shared !== false) throw new Error("Intake did not confirm unshared status");
      results.push(entry);
      if (stage) { checkpoint.pages[page] = entry; await save(checkpoint); }
    } catch (error) {
      const entry = { page, status: "blocked", error: error.message };
      results.push(entry);
      if (stage) { checkpoint.pages[page] = entry; await save(checkpoint); }
    }
  }
  return { source: SOURCE, sourceHash: PDF_HASH, totalPages: pages.length, stage, shared: false, results, writtenPages: Object.values(checkpoint.pages).filter((entry) => entry.status === "written").length };
}

async function main() {
  const args = process.argv.slice(2);
  const options = new Map();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (["--stage", "--dry-run"].includes(arg)) options.set(arg, true);
    else if (["--file", "--checkpoint", "--start", "--limit"].includes(arg) && args[i + 1] && !args[i + 1].startsWith("--")) options.set(arg, args[++i]);
    else throw new Error(`Unknown or incomplete option: ${arg}`);
  }
  if (options.has("--stage") && options.has("--dry-run")) throw new Error("Choose --stage or --dry-run");
  const file = path.resolve(options.get("--file") || path.join(root, "clippings/entente aqpp-MSSS 2025.pdf"));
  if (hash(await fs.readFile(file)) !== PDF_HASH) throw new Error("Unexpected PDF version; review a changed source before intake");
  const info = await run("pdfinfo", [file]);
  const count = Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
  if (count !== 102) throw new Error("Unexpected PDF page count");
  const pages = splitPages(await run("pdftotext", ["-layout", "-enc", "UTF-8", file, "-"]), count);
  const checkpointFile = path.resolve(options.get("--checkpoint") || path.join(root, "data/aqpp-agreement.checkpoint.json"));
  let checkpoint = { sourceHash: PDF_HASH, pages: {} };
  try { checkpoint = JSON.parse(await fs.readFile(checkpointFile, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const start = Number(options.get("--start") || pages.findIndex((_, index) => checkpoint.pages[index + 1]?.status !== "written") + 1);
  if (!start) { console.log(JSON.stringify({ totalPages: count, writtenPages: count, shared: false, status: "complete-draft-only" })); return; }
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "aqpp-pages-"));
  try {
    const result = await processPages({ pages, start, limit: Number(options.get("--limit") || 5), stage: options.has("--stage"), checkpoint,
      save: async (value) => {
        await fs.mkdir(path.dirname(checkpointFile), { recursive: true, mode: 0o700 });
        const pending = `${checkpointFile}.${process.pid}.tmp`;
        await fs.writeFile(pending, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
        await fs.rename(pending, checkpointFile);
      },
      ocrPage: async (page) => {
        const image = path.join(temp, `page-${page}`);
        await run("pdftoppm", ["-f", String(page), "-l", String(page), "-singlefile", "-scale-to", "2400", "-png", file, image]);
        return run("tesseract", [`${image}.png`, "stdout", "-l", "fra+eng", "--psm", "3"]);
      },
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.results.some((entry) => entry.status === "blocked")) process.exitCode = 1;
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
