#!/usr/bin/env node
import { htmlText } from './html-text.mjs';
import { verifyIntakeCheckpoint } from './checkpoint-integrity.mjs';
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOSTS = new Set(["www.inesss.qc.ca", "inesss.qc.ca", "www.ramq.gouv.qc.ca", "ramq.gouv.qc.ca", "www.opq.org", "opq.org", "www.publicationsduquebec.gouv.qc.ca", "reclamacie.com", "www.reclamacie.com", "www.legisquebec.gouv.qc.ca", "legisquebec.gouv.qc.ca", "msss.gouv.qc.ca", "publications.msss.gouv.qc.ca"]);
export const MAX_BYTES = 8 * 1024 * 1024;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// Expected external/source refusals are degraded, never a pipeline integrity failure.
const EXPECTED_SOURCE_CATEGORIES = /^source-(?:http-(?:4\d\d|5\d\d)|network|content-type|size-limit|empty)$/;
const BACKOFF_CATEGORIES = /^source-(?:http-(?:400|401|403|404|405|410|451)|content-type|size-limit)$/;
export function sourceErrorCategory(message) {
  const text = String(message || '');
  const status = /^Fetch (\d{3}):/.exec(text)?.[1];
  if (status) return `source-http-${status}`;
  if (/Unsupported content type/i.test(text)) return 'source-content-type';
  if (/over 8 MB|oversized/i.test(text)) return 'source-size-limit';
  if (/Empty response body/i.test(text)) return 'source-empty';
  if (/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|aborted|timeout|socket hang up/i.test(text)) return 'source-network';
  return 'acquisition-failed';
}
function acquisitionCategory(error) {
  const category = sourceErrorCategory(error?.message);
  return EXPECTED_SOURCE_CATEGORIES.test(category) ? category : null;
}
function intakeCategory(message) {
  const text = String(message || '');
  if (/Possible PHI|privacy/i.test(text)) return 'intake-privacy-block';
  if (/PDF needs OCR but exceeds/i.test(text)) return 'intake-ocr-cap';
  if (/limit|over .* pages/i.test(text)) return 'intake-limit';
  return 'intake-failed';
}
const INTAKE_BACKOFF = /^intake-(?:privacy-block|ocr-cap|limit)$/;
function failureDelay(category, prior) {
  const base = /privacy|ocr/.test(category) ? DAY_MS : (category === 'receipt-integrity' ? 6 * HOUR_MS : HOUR_MS);
  return Math.min(base * 2 ** Math.min(prior, 8), 7 * DAY_MS);
}

export function officialUrl(raw, base) {
  const url = new URL(raw, base);
  if (url.protocol !== "https:" || !HOSTS.has(url.hostname) || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Only allowlisted official HTTPS URLs are permitted");
  }
  url.hash = "";
  return url.href;
}

function decode(text) {
  return text.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'").replace(/&nbsp;/gi, " ");
}

export function discover(html, source) {
  const seed = officialUrl(source.seed);
  const paths = new RegExp(source.pathPattern, "i");
  const relevance = new RegExp(source.relevancePattern, "i");
  const links = new Set();
  // shortcut: static anchor discovery only; add an official feed if an index becomes JavaScript-only.
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const url = officialUrl(decode(match[1] ?? match[2] ?? match[3]), seed);
      const parsed = new URL(url);
      const label = decode(match[4].replace(/<[^>]*>/g, " "));
      const haystack = `${decodeURIComponent(parsed.pathname)} ${label}`.normalize("NFD").replace(/\p{M}/gu, "");
      if (parsed.hostname === new URL(seed).hostname && !parsed.search && paths.test(parsed.pathname) && relevance.test(haystack)) links.add(url);
    } catch { /* Ignore malformed and off-allowlist links, never fetch them. */ }
  }
  return [...links];
}

export async function fetchBounded(raw, fetcher = fetch) {
  const url = officialUrl(raw);
  const response = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!response.ok || response.redirected) throw new Error(`Fetch ${response.status}: ${url}`);
  const type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!["text/html", "application/xhtml+xml", "application/pdf", "text/plain"].includes(type)) {
    await response.body?.cancel();
    throw new Error(`Unsupported content type: ${type}`);
  }
  if (Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    throw new Error("Response over 8 MB");
  }
  const chunks = [];
  let size = 0;
  if (!response.body) throw new Error("Empty response body");
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("Response over 8 MB");
    chunks.push(Buffer.from(chunk));
  }
  return { bytes: Buffer.concat(chunks), type };
}

async function saveState(filename, state) {
  const tmp = `${filename}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await fs.rename(tmp, filename);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

export async function collect({
  config, stateFile = path.join(root, "data", "collector", "state.json"),
  inbox = process.env.AIPHARM_INBOX || path.join(root, "inbox"),
  dryRun = false, limit = 10, maxPages = 30, fetcher = fetch, ingest: ingestOverride,
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("limit must be 1–100");
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 200) throw new Error("maxPages must be 1–200");
  config ??= JSON.parse(await fs.readFile(path.join(root, "official-sources.json"), "utf8"));
  if (config.version !== 1 || !Array.isArray(config.sources) || config.sources.length > 20) throw new Error("Invalid official source config");
  for (const source of config.sources) {
    officialUrl(source.seed);
    if (!source.id || (source.mode !== undefined && source.mode !== "direct")) throw new Error("Invalid source mode");
    if (source.mode !== "direct") {
      if (!source.pathPattern || !source.relevancePattern) throw new Error("Invalid source filter");
      new RegExp(source.pathPattern);
      new RegExp(source.relevancePattern);
    }
  }
  const report = { checkedAt: new Date().toISOString(), completed: false, dryRun, layer: "working-memory", shared: false, pagesFetched: 0, discovered: [], ingested: [], unchanged: [], deferred: 0, unresolved: 0, status: "completed", errors: [] };
  let unexpected = 0;
  const record = (url, error, category) => {
    report.errors.push({ url, error: error.message, category });
    if (!EXPECTED_SOURCE_CATEGORIES.test(category)) unexpected++;
  };
  const checkpoint = async () => {
    if (!dryRun) await saveState(path.join(path.dirname(stateFile), "last-run.json"), report);
  };
  let state = { version: 1, documents: {} };
  try { state = JSON.parse(await fs.readFile(stateFile, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (state.version !== 1 || !state.documents || typeof state.documents !== "object" || Array.isArray(state.documents)) throw new Error("Invalid collector state; refusing to overwrite");
  state.failures ??= {};
  if (typeof state.failures !== "object" || Array.isArray(state.failures) || Object.keys(state.failures).length > 5000
    || Object.values(state.failures).some(value => !value || !Number.isSafeInteger(value.count) || value.count < 1 || value.count > 100
      || !Number.isSafeInteger(value.until) || value.until < 0 || typeof value.category !== "string" || typeof value.failed !== "boolean")) throw new Error("Invalid collector failure state; refusing to overwrite");
  // A private lock prevents overlapping cron/manual runs from losing successful state.
  const lock = `${stateFile}.lock`;
  let locked = false;
  if (!dryRun) {
    await fs.mkdir(path.dirname(stateFile), { recursive: true, mode: 0o700 });
    await fs.writeFile(lock, `${process.pid}\n`, { mode: 0o600, flag: "wx" });
    locked = true;
    // Reload inside the lock, not from a potentially stale pre-lock snapshot.
    try { state = JSON.parse(await fs.readFile(stateFile, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") { await fs.rm(lock); throw error; } }
    state.failures ??= {};
  }
  try {
    await checkpoint();
    const candidates = new Map();
    for (const source of config.sources) {
      if (source.mode === "direct") {
        if (!candidates.has(source.seed)) candidates.set(source.seed, source.id);
        report.discovered = [...candidates.keys()];
        await checkpoint();
        continue;
      }
      if (report.pagesFetched >= maxPages) continue;
      report.pagesFetched++;
      try {
        const page = await fetchBounded(source.seed, fetcher);
        if (!page.type.includes("html")) throw new Error("Index must be HTML");
        for (const url of discover(page.bytes.toString("utf8"), source)) {
          if (!candidates.has(url)) candidates.set(url, source.id);
        }
      } catch (error) { record(source.seed, error, acquisitionCategory(error) || "acquisition-failed"); }
      report.discovered = [...candidates.keys()];
      await checkpoint();
    }
    report.discovered = [...candidates.keys()];
    await checkpoint();
    // Oldest checked first: unchanged documents must not starve updates later in the index.
    const ordered = [...candidates].sort(([a], [b]) => (state.attempts?.[a] || state.documents[a]?.checkedAt || "").localeCompare(state.attempts?.[b] || state.documents[b]?.checkedAt || ""));
    const nowMs = Date.now();
    // Permanent source refusals back off instead of consuming every run's attempt budget.
    const due = ordered.filter(([url]) => { const failure = state.failures[url]; return !failure || failure.until <= nowMs; });
    report.deferred = ordered.length - due.length;
    const activeFailures = [...candidates.keys()].map(url => state.failures[url]).filter(Boolean);
    report.unresolved = activeFailures.length;
    const unresolvedFailed = activeFailures.some(failure => failure.failed === true);
    if (dryRun) {
      report.status = (unexpected || unresolvedFailed) ? "failed" : (report.errors.length || report.unresolved) ? "degraded" : "completed";
      report.completed = true;
      return report;
    }
    const deferFailure = async (url, category, failed) => {
      const prior = state.failures[url];
      // A later acquisition refusal must not clear or downgrade a known hard failure. Only a
      // verified checkpoint/intake success removes the entry.
      const hard = prior?.failed === true || failed === true;
      const retainedCategory = prior?.failed === true && failed !== true ? prior.category : category;
      const priorCount = prior?.count || 0;
      state.failures[url] = { count: Math.min(priorCount + 1, 100), until: nowMs + failureDelay(retainedCategory, priorCount), category: retainedCategory, failed: hard };
      await saveState(stateFile, state);
    };
    let attempts = 0;
    for (const [url, sourceId] of due) {
      if (attempts >= limit || report.pagesFetched >= maxPages) break;
      attempts++;
      report.pagesFetched++;
      state.attempts ??= {};
      state.attempts[url] = new Date().toISOString();
      await saveState(stateFile, state);
      try {
        let document;
        try { document = await fetchBounded(url, fetcher); }
        catch (error) {
          const category = acquisitionCategory(error);
          record(url, error, category || "acquisition-failed");
          if (category && BACKOFF_CATEGORIES.test(category)) await deferFailure(url, category, false);
          continue;
        }
        const hash = createHash("sha256").update(document.bytes).digest("hex");
        const checkedAt = new Date().toISOString();
        if (state.documents[url]?.hash === hash && state.documents[url].slug !== undefined) {
          try { await verifyIntakeCheckpoint({ inbox, slug: state.documents[url].slug }); }
          catch (error) {
            record(url, error, "receipt-integrity");
            await deferFailure(url, "receipt-integrity", true);
            continue;
          }
          state.documents[url].checkedAt = checkedAt;
          delete state.failures[url];
          await saveState(stateFile, state);
          report.unchanged.push(url);
          continue;
        }
        const ingest = ingestOverride || (await import("./intake.mjs")).ingest;
        if (typeof ingest !== "function") throw new Error("intake.mjs must export ingest()");
        const name = `official-${createHash("sha256").update(url).digest("hex").slice(0, 24)}`;
        let receipt;
        try {
          if (document.type === "application/pdf") {
            const dir = await fs.mkdtemp(path.join(path.dirname(stateFile), ".source-"));
            try {
              const file = path.join(dir, "source.pdf");
              await fs.writeFile(file, document.bytes, { mode: 0o600 });
              receipt = await ingest({ file, name, source: url }, { dryRun: false });
            } finally { await fs.rm(dir, { recursive: true, force: true }); }
          } else {
            const text = htmlText(document.bytes.toString("utf8"));
            receipt = await ingest({ text: decode(text), name, source: url }, { dryRun: false });
          }
        } catch (error) {
          const category = intakeCategory(error);
          record(url, error, category);
          if (INTAKE_BACKOFF.test(category)) await deferFailure(url, category, true);
          continue;
        }
        try { await verifyIntakeCheckpoint({ inbox, slug: receipt?.slug }); }
        catch (error) {
          record(url, error, "receipt-integrity");
          await deferFailure(url, "receipt-integrity", true);
          continue;
        }
        state.documents[url] = { hash, sourceId, checkedAt, slug: receipt.slug };
        delete state.failures[url];
        await saveState(stateFile, state);
        report.ingested.push(url);
      } finally { await checkpoint(); }
    }
    report.completed = true;
    const remaining = [...candidates.keys()].map(url => state.failures[url]).filter(Boolean);
    report.unresolved = remaining.length;
    report.status = (unexpected || remaining.some(failure => failure.failed === true)) ? "failed"
      : (report.errors.length || report.unresolved) ? "degraded" : "completed";
    await checkpoint();
    return report;
  } finally { if (locked) await fs.rm(lock, { force: true }); }
}

async function main() {
  const options = {};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i].split("=");
    if (flag === "--dry-run") options.dryRun = true;
    else if (["--limit", "--max-pages", "--state", "--config"].includes(flag)) {
      const value = inline ?? args[++i];
      if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
      if (flag === "--config") options.config = JSON.parse(await fs.readFile(path.resolve(value), "utf8"));
      else options[flag === "--limit" ? "limit" : flag === "--max-pages" ? "maxPages" : "stateFile"] = flag === "--state" ? path.resolve(value) : Number(value);
    } else throw new Error(`Unknown argument: ${flag}`);
  }
  const report = await collect(options);
  console.log(JSON.stringify(report, null, 2));
  // Expected external/source refusals are degraded, not a pipeline failure.
  if (report.status === "failed") process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
