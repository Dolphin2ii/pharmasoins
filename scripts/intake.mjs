#!/usr/bin/env node
import { htmlText } from './html-text.mjs';
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GRAPH_ID, chunk, dkgRequest, ensureGraph, slug, triplesForEntity } from "./dkg.mjs";
import { INTAKE_PHI } from "./curate.mjs";
import { verifySourceReceipt } from "./source-integrity.mjs";
import { DOCUMENT_HEADERS } from "./official-http.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
// A typed refusal that can only be raised before any persistent inbox/WM write. Collectors may
// report it as degraded attention; the same message text from any other error stays a hard failure.
export class IntakePrivacyRefusal extends Error {
  constructor(message = "Possible PHI in source; de-identify before intake") {
    super(message);
    this.name = "IntakePrivacyRefusal";
    this.category = "intake-privacy-block";
    this.preWrite = true;
  }
}
const MAX_OUTPUT = 16 * 1024 * 1024;
const ALLOWED_HOSTS = new Set(["www.inesss.qc.ca", "inesss.qc.ca", "www.ramq.gouv.qc.ca", "ramq.gouv.qc.ca", "www.opq.org", "opq.org", "www.publicationsduquebec.gouv.qc.ca", "reclamacie.com", "www.reclamacie.com", "www.legisquebec.gouv.qc.ca", "legisquebec.gouv.qc.ca", "msss.gouv.qc.ca", "publications.msss.gouv.qc.ca"]);
const hash = (value) => createHash("sha256").update(value).digest("hex");
// One page becomes one or more draft segments of this exact width; quote producers must stay inside
// one segment for `sourceQuote.includes(quote)` to hold.
export const SEGMENT_CHARS = 12000;

export function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    const output = [];
    let size = 0;
    let error;
    const stop = (message) => { error ||= new Error(message); child.kill("SIGKILL"); };
    const timer = setTimeout(() => stop("Conversion timed out"), 30000);
    child.stdout.on("data", (buf) => {
      size += buf.length;
      if (size > MAX_OUTPUT) stop("Conversion output exceeds 16 MB");
      else output.push(buf);
    });
    child.stderr.on("data", (buf) => { size += buf.length; if (size > MAX_OUTPUT) stop("Conversion output exceeds 16 MB"); });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (error || code !== 0) reject(error || new Error(`${cmd} failed (${code})`));
      else resolve(Buffer.concat(output).toString("utf8"));
    });
  });
}

async function pdfText(file, temp) {
  const extracted = await run("pdftotext", ["-q", "-enc", "UTF-8", file, "-"]);
  const info = await run("pdfinfo", [file]);
  // pdfinfo decodes PDF string metadata (including hex), unlike the raw-byte screen below.
  if (INTAKE_PHI.test(info)) throw new IntakePrivacyRefusal("Possible PHI in PDF metadata; de-identify before intake");
  const pages = Number(info.match(/^Pages:\s+(\d+)\s*$/m)?.[1]);
  if (!Number.isInteger(pages) || pages < 1) throw new Error("Cannot determine PDF page count");
  const values = extracted.split("\f");
  if (values.at(-1) === "") values.pop();
  if (values.length > pages) throw new Error("PDF text page count mismatch");
  const missing = Array.from({ length: pages }, (_, index) => index).filter((index) => !values[index]?.trim());
  // shortcut: scanned or mixed PDFs are limited to 10 pages, increase only with a background conversion budget.
  if (missing.length && pages > 10) throw new Error("PDF needs OCR but exceeds the 10-page OCR cap; split it before intake");
  let size = Buffer.byteLength(extracted);
  for (const index of missing) {
    const image = path.join(temp, `page-${index + 1}`);
    await run("pdftoppm", ["-f", String(index + 1), "-l", String(index + 1), "-singlefile", "-scale-to", "2000", "-png", file, image]);
    const value = await run("tesseract", [`${image}.png`, "stdout", "-l", "fra+eng", "--psm", "6"]);
    size += Buffer.byteLength(value);
    if (size > MAX_OUTPUT) throw new Error("Conversion output exceeds 16 MB");
    if (!value.trim()) throw new Error(`PDF page ${index + 1} has no extractable text after OCR; manual review required`);
    values[index] = value;
    await fs.rm(`${image}.png`, { force: true });
  }
  return values.join("\f");
}

async function bounded(stream, limit = MAX_BYTES) {
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    const bytes = Buffer.from(part);
    size += bytes.length;
    if (size > limit) throw new Error(`Source exceeds ${limit / 1024 / 1024} MB`);
    parts.push(bytes);
  }
  return Buffer.concat(parts);
}

const MEDIA_BY_EXT = { ".pdf": "application/pdf", ".png": "image", ".jpg": "image", ".jpeg": "image", ".tif": "image", ".tiff": "image", ".webp": "image", ".html": "text/html" };

// Raw-byte screening ahead of any conversion, so a de-identification failure is refused before the
// document reaches a model, a graph write or a stored original. Same rule for intake and for the
// pre-handoff check in collect.mjs.
export function screenRawSource(bytes, ext) {
  const textual = [".txt", ".md", ".html", ".csv"].includes(ext);
  for (const encoding of ["utf8", "latin1"]) {
    const value = bytes.toString(encoding);
    // Binary syntax (including PDF font widths) is not prose; still screen labelled raw metadata.
    const fields = textual ? [value] : value.match(/\b(?:NAM|NAS|RAMQ|SIN|patient(?:e)?|nom\s+(?:du|de\s+la)\s+patient|patient\s+name|date\s+de\s+naissance|naissance|DOB|born|né(?:e)?\s+le)\b[^\r\n]{0,256}/gi) || [];
    if (fields.some((field) => INTAKE_PHI.test(field) || /\b(?:NAM|RAMQ)\s*[:#=-]?\s*[A-Z]{4}\d{8}\b/i.test(field))) throw new IntakePrivacyRefusal("Possible PHI in raw source; de-identify before intake");
  }
}

// The deterministic document text, in the same form intake stages it. `preparedText` lets a caller
// that already converted once (the Hermes step in collect.mjs) reuse it instead of paying for a
// second OCR pass.
export async function extractDocumentText(bytes, ext, preparedText) {
  if (typeof preparedText === "string") return { text: preparedText, mediaType: MEDIA_BY_EXT[ext] || "text/plain" };
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-intake-"));
  try {
    const snapshot = path.join(temp, `raw${ext}`);
    await fs.writeFile(snapshot, bytes, { mode: 0o600 });
    if (ext === ".pdf") return { text: await pdfText(snapshot, temp), mediaType: "application/pdf" };
    if ([".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp"].includes(ext)) {
      return { text: await run("tesseract", [snapshot, "stdout", "-l", "fra+eng", "--psm", "6"]), mediaType: "image" };
    }
    if ([".txt", ".md", ".html", ".csv"].includes(ext)) {
      const value = bytes.toString("utf8");
      return { text: ext === ".html" ? htmlText(value) : value, mediaType: ext === ".html" ? "text/html" : "text/plain" };
    }
    throw new Error("Use a PDF, image, or text file");
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}

// One page becomes one or more draft segments of the fixed width below; quote producers must stay
// inside one segment for `sourceQuote.includes(quote)` to hold.
export function segmentText(text) {
  const segments = [];
  for (const [page, value] of text.split("\f").entries()) {
    for (let start = 0; start < value.length; start += SEGMENT_CHARS) {
      const slice = value.slice(start, start + SEGMENT_CHARS);
      if (!slice.trim()) continue;
      segments.push({ pageNumber: page + 1, text: slice });
    }
  }
  return segments;
}

function draft({ name, source, text, mediaType, sourceHash, acquiredAt }) {
  if (text.includes("\u0000")) throw new Error("Embedded NUL in source text");
  if (text.trim().length < 40) throw new Error("Extracted text is too short to stage");
  if (INTAKE_PHI.test(text) || INTAKE_PHI.test(source)) throw new IntakePrivacyRefusal("Possible PHI in source; de-identify before intake");
  const entities = [];
  const segments = segmentText(text);
  for (const [index, segment] of segments.entries()) {
    entities.push({
      "@id": `https://aipharmagent.com/ka/${slug(name)}/${index ? `segment-${index + 1}` : "doc"}`,
      "@type": "pharm:SourceDraft",
      name,
      sourceDocument: { "@id": source },
      sourceQuote: segment.text,
      pageNumber: segment.pageNumber,
      segmentNumber: index + 1,
      citation: `${source}#page=${segment.pageNumber}`,
      description: `Draft extracted from ${mediaType}. Not reviewed. Not shared.`,
      mediaType,
      ...(sourceHash ? { sourceHash, acquiredAt } : {}),
      needsHumanReview: true,
      reviewStatus: "draft",
    });
  }
  return { "@context": "https://aipharmagent.com/ontology#", "@graph": entities };
}

export async function readSource({ file, url, text, source }) {
  if ([file, url, text].filter((value) => value !== undefined && value !== "").length !== 1) throw new Error("Pass one of --file, --url, or --text");
  if (source !== undefined && (typeof source !== "string" || !/^(https:\/\/|urn:)[^\s<>]+$/.test(source))) throw new Error("Source must be an HTTPS URL or URN");
  if (file) {
    const handle = await fs.open(file, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error("File missing or over 50 MB");
      return { bytes: await bounded(handle.createReadStream({ autoClose: false }), MAX_FILE_BYTES), ext: path.extname(file).toLowerCase(), source: source || `urn:aipharmagent:file:${encodeURIComponent(path.basename(file))}`, label: path.basename(file) };
    } finally { await handle.close(); }
  }
  if (url) {
    const address = new URL(url);
    if (address.protocol !== "https:" || address.username || address.password || (address.port && address.port !== "443") || !ALLOWED_HOSTS.has(address.hostname)) throw new Error("URL is not an allowed public pharmacy source");
    const response = await fetch(address, { redirect: "error", signal: AbortSignal.timeout(20000), headers: DOCUMENT_HEADERS });
    if (!response.ok) { await response.body?.cancel(); throw new Error(`Fetch ${response.status}`); }
    if (Number(response.headers.get("content-length")) > MAX_BYTES) { await response.body?.cancel(); throw new Error("Source exceeds 8 MB"); }
    const type = response.headers.get("content-type") || "";
    return { bytes: await bounded(response.body), ext: type.includes("pdf") || address.pathname.toLowerCase().endsWith(".pdf") ? ".pdf" : ".html", source: source || address.href, label: address.pathname.split("/").filter(Boolean).pop() || address.hostname };
  }
  if (typeof text !== "string" || Buffer.byteLength(text) > MAX_BYTES) throw new Error("Text must be a string under 8 MB");
  return { bytes: Buffer.from(text), ext: ".txt", source: source || "urn:aipharmagent:operator-note", label: "note" };
}

// A single JSON-LD draft must fit the bounded review/publication stages. Oversized documents are
// split deterministically into `part i/N` assets that share the same source hash and sourceDocument.
export const MAX_DRAFT_BYTES = 256 * 1024;
// The bound applies to the file on disk: pretty-printed JSON plus the trailing newline.
export function serializeDraft(payload) {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function draftPart({ payload, name, sourceHash, entities, index, count }) {
  const partName = count > 1 ? `${name}-part${index + 1}of${count}` : name;
  const partPayload = {
    ...payload,
    "@graph": entities.map((entity) => ({
      ...entity,
      "@id": entity["@id"].replace(`/ka/${name}/`, `/ka/${partName}/`),
      ...(count > 1 ? { sourceSha256: sourceHash, partIndex: index + 1, partCount: count } : {}),
    })),
  };
  return { name: partName, payload: partPayload, bytes: Buffer.byteLength(serializeDraft(partPayload)) };
}

export function draftParts({ payload, name, sourceHash, max = MAX_DRAFT_BYTES }) {
  const entities = payload["@graph"];
  if (!Array.isArray(entities) || !entities.length) throw new Error("A draft needs at least one entity");
  const groups = [];
  let current = [];
  for (const entity of entities) {
    const attempt = [...current, entity];
    const probe = draftPart({ payload, name, sourceHash, entities: attempt, index: groups.length, count: Math.max(groups.length + 2, 2) });
    if (current.length && probe.bytes > max) {
      groups.push(current);
      current = [entity];
    } else {
      current = attempt;
    }
  }
  if (current.length) groups.push(current);
  // The provisional split used a guessed total; re-measure with the real `-partXofY` suffix and split
  // any part that still overflows so the invariant holds for the bytes actually written.
  for (;;) {
    const count = groups.length;
    const overflow = groups.findIndex((group, index) => draftPart({ payload, name, sourceHash, entities: group, index, count }).bytes > max);
    if (overflow < 0) break;
    const group = groups[overflow];
    if (group.length < 2) throw new Error("A single draft segment exceeds the draft size bound");
    groups.splice(overflow, 1, group.slice(0, group.length - 1), [group[group.length - 1]]);
  }
  return groups.map((group, index) => draftPart({ payload, name, sourceHash, entities: group, index, count: groups.length }));
}

export async function ingest(input, { dryRun = false, request = dkgRequest, inbox = process.env.AIPHARM_INBOX || path.join(root, "inbox"), extractedText } = {}) {
  const raw = await readSource(input);
  if ([".txt", ".md", ".html", ".csv"].includes(raw.ext)) {
    if (raw.bytes.length > MAX_BYTES) throw new Error("Text source exceeds 8 MB");
    if (raw.bytes.includes(0)) throw new Error("Embedded NUL in source text");
  }
  screenRawSource(raw.bytes, raw.ext);
  const { text, mediaType } = await extractDocumentText(raw.bytes, raw.ext, typeof extractedText === "string" ? extractedText : undefined);
  const sourceHash = hash(raw.bytes);
  const version = hash(JSON.stringify({ sourceHash, source: raw.source, text, mediaType }));
  const name = `${slug(input.name || raw.label).slice(0, 14)}-${version}`;
  // Validate even on retries: an allowlisted origin never bypasses the PHI guard.
  const payload = draft({ name, source: raw.source, text, mediaType, sourceHash, acquiredAt: Date.now() });
  const parts = draftParts({ payload, name, sourceHash });
  const names = parts.map((part) => part.name);
  const result = {
    contextGraphId: GRAPH_ID, slug: name, version, sourceHash, chars: text.length,
    layer: "working-memory", shared: false, jsonldPath: path.join(inbox, names[0], `${names[0]}.jsonld`),
    ...(names.length > 1 ? { parts: names } : {}),
  };
  if (dryRun) return result;
  const receipts = [];
  for (const [index, part] of parts.entries()) {
    receipts.push(await stageDraft({ partName: part.name, payload: part.payload, name, index, count: parts.length, raw, version, sourceHash, request, inbox }));
  }
  const written = receipts.find((receipt) => receipt.status === "written") ?? receipts[0];
  return receipts.length === 1
    ? written
    : { ...result, ...written, slug: name, partReceipts: receipts.map((receipt) => ({ slug: receipt.slug, status: receipt.status })) };
}

// One inbox directory per draft part, with its own receipt and checkpoint. A retry re-verifies the
// existing receipt instead of re-writing the graph.
async function stageDraft({ partName, payload, name, index, count, raw, version, sourceHash, request, inbox }) {
  const dir = path.join(inbox, partName);
  const jsonldPath = path.join(dir, `${partName}.jsonld`);
  const receiptPath = path.join(dir, "intake.receipt.json");
  const result = {
    contextGraphId: GRAPH_ID, slug: partName, version, sourceHash, layer: "working-memory", shared: false, jsonldPath,
    ...(count > 1 ? { part: { index: index + 1, count } } : {}),
  };
  // Fail closed before anything is written: the down-stream stages enforce the same 256 KiB bound on
  // the exact file, so an oversized part must never reach the inbox.
  const serialized = serializeDraft(payload);
  if (Buffer.byteLength(serialized) > MAX_DRAFT_BYTES) throw new Error("Draft part exceeds the 256 KiB bound");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  const lock = await fs.open(path.join(dir, ".intake.lock"), "wx", 0o600).catch((error) => {
    if (error.code === "EEXIST") throw new Error("Intake already running; remove .intake.lock only after confirming its process stopped");
    throw error;
  });
  try {
    let receiptExists = true;
    try { await fs.lstat(receiptPath); }
    catch (error) { if (error.code !== "ENOENT") throw error; receiptExists = false; }
    if (receiptExists) {
      const staged = JSON.parse(await fs.readFile(jsonldPath, "utf8"));
      const receipt = await verifySourceReceipt({ dir, slug: partName, payload: staged });
      if (receipt.version !== version || receipt.sourceHash !== sourceHash) throw new Error("Invalid intake receipt");
      return { ...result, ...receipt, idempotent: true };
    }
    // The original bytes are kept once, with the first part; every part keeps the same source hash.
    if (index === 0) {
      await fs.writeFile(path.join(dir, `raw${raw.ext}`), raw.bytes, { mode: 0o600, flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    }
    let staged = payload;
    try { staged = JSON.parse(await fs.readFile(jsonldPath, "utf8")); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      await fs.writeFile(jsonldPath, serialized, { mode: 0o600, flag: "wx" });
    }
    // A reviewer can edit the local JSON-LD; retries must never ingest that as the original draft.
    const acquiredAt = staged["@graph"]?.[0]?.acquiredAt;
    const expected = { ...payload, "@graph": payload["@graph"].map((entity) => ({ ...entity, acquiredAt })) };
    if (!Number.isFinite(acquiredAt) || JSON.stringify(staged) !== JSON.stringify(expected)) throw new Error("Staged draft changed; refusing unsafe retry");
    const quads = staged["@graph"].flatMap(triplesForEntity);
    await ensureGraph(request);
    await request("POST", "/api/knowledge-assets", { contextGraphId: GRAPH_ID, name: partName });
    for (const part of chunk(quads, 400)) await request("POST", `/api/knowledge-assets/${partName}/wm/write`, { contextGraphId: GRAPH_ID, quads: part });
    const receipt = { ...result, status: "written", payloadHash: hash(JSON.stringify(staged)), writtenAt: Date.now(), triples: quads.length };
    const pending = path.join(dir, ".intake.receipt.tmp");
    await fs.writeFile(pending, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(pending, receiptPath);
    return receipt;
  } finally { await lock.close(); await fs.rm(path.join(dir, ".intake.lock")); }
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) || (args.includes(name) && !args[args.indexOf(name) + 1]?.startsWith("--") ? args[args.indexOf(name) + 1] : undefined);
  const result = await ingest({ file: flag("--file"), url: flag("--url"), text: flag("--text"), name: flag("--slug"), source: flag("--source") }, { dryRun: args.includes("--dry-run") });
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
export { ALLOWED_HOSTS, draft };
