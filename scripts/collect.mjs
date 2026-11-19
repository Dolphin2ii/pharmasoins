#!/usr/bin/env node
import { htmlText } from './html-text.mjs';
import { verifyIntakeCheckpoint } from './checkpoint-integrity.mjs';
import { IntakePrivacyRefusal } from './intake.mjs';
import { HermesGateRefusal, ingestThroughGate } from './hermes-ingest.mjs';
import { convertPolicy } from './hermes-convert.mjs';
import { budgetPath, releaseDocument, reserveDocument } from './hermes-budget.mjs';
import { acquireOwnerLock, releaseOwnerLock } from './owner-lock.mjs';
import fs from "node:fs/promises";
import { constants } from "node:fs";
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
function intakeCategory(error) {
  if (error instanceof IntakePrivacyRefusal && error.preWrite === true) return "intake-privacy-block";
  const text = String(error?.message ?? error ?? "");
  if (/PDF needs OCR but exceeds/i.test(text)) return "intake-ocr-cap";
  if (/limit|over .* pages/i.test(text)) return "intake-limit";
  return "intake-failed";
}
const INTAKE_BACKOFF = /^intake-(?:privacy-block|ocr-cap|limit)$/;
// Deliberate pauses (gate off, no cycle budget) are not source failures: the source is untouched and
// immediately eligible once the pause ends. Only an attempted conversion may back a source off.
const GATE_DEFERRAL = new Set(['hermes-containment-deferred', 'hermes-conversion-budget', 'hermes-stage-deadline']);
// A missing intake checkpoint is local state drift (for example a quarantined source); a receipt that
// exists but does not verify is a different, potentially corrupt condition. Both remain hard failures.
const checkpointCategory = (error) => error?.code === 'ENOENT' ? 'checkpoint-missing' : 'receipt-integrity';
function failureDelay(category, prior) {
  const base = /privacy|ocr/.test(category) ? DAY_MS : (/^(?:receipt-integrity|checkpoint-missing)$/.test(category) ? 6 * HOUR_MS : HOUR_MS);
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

const QUARANTINE_MAX = 256 * 1024;
const quarantineText = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
// URL identity is exactly the acquisition canonicalization: https, allowlisted host, no credentials,
// no non-default port and no fragment. No extra lowercase/percent/trailing-slash normalisation.
export function quarantineKey(raw) {
  return createHash("sha256").update(officialUrl(raw)).digest("hex");
}
const invalidQuarantine = () => new Error("Invalid quarantine state; refusing collection");
function validQuarantineEntry(entry, { released = false } = {}) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw invalidQuarantine();
  let canonical;
  try { canonical = officialUrl(entry.url); } catch { throw invalidQuarantine(); }
  if (canonical !== entry.url) throw invalidQuarantine();
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/.test(entry.slug || "")) throw invalidQuarantine();
  if (!quarantineText(entry.quarantineDir, 500) || !quarantineText(entry.reason, 500) || !quarantineText(entry.owner, 200)) throw invalidQuarantine();
  const added = Date.parse(entry.addedAt);
  if (typeof entry.addedAt !== "string" || !Number.isFinite(added)) throw invalidQuarantine();
  if (released && (typeof entry.releasedAt !== "string" || !Number.isFinite(Date.parse(entry.releasedAt))
    || !quarantineText(entry.releaseOwner, 200) || !quarantineText(entry.releaseReason, 500))) throw invalidQuarantine();
}
// A missing file means no exclusions. Any other unreadable/symlinked/oversized/malformed state fails closed.
export async function loadQuarantine(file) {
  if (!file) return { version: 1, entries: {}, released: [] };
  let text;
  try {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > QUARANTINE_MAX) throw invalidQuarantine();
      const bytes = Buffer.alloc(QUARANTINE_MAX + 1);
      let size = 0;
      while (size < bytes.length) {
        const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > QUARANTINE_MAX) throw invalidQuarantine();
      text = bytes.subarray(0, size).toString("utf8");
    } finally { await handle.close(); }
  } catch (error) {
    if (error.code === "ENOENT") return { version: 1, entries: {}, released: [] };
    throw invalidQuarantine();
  }
  let state;
  try { state = JSON.parse(text); } catch { throw invalidQuarantine(); }
  if (!state || typeof state !== "object" || Array.isArray(state) || state.version !== 1
    || !state.entries || typeof state.entries !== "object" || Array.isArray(state.entries)
    || Object.keys(state.entries).length > 1000
    || !Array.isArray(state.released) || state.released.length > 1000
    || Object.keys(state).some(key => !["version", "entries", "released"].includes(key))) throw invalidQuarantine();
  for (const [key, entry] of Object.entries(state.entries)) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw invalidQuarantine();
    validQuarantineEntry(entry);
    if (quarantineKey(entry.url) !== key) throw invalidQuarantine();
  }
  for (const entry of state.released) {
    validQuarantineEntry(entry, { released: true });
  }
  return state;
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

// Identify the collector honestly. Some Québec government hosts (notably LégisQuébec)
// return 403 to Node's default `node` User-Agent while serving the same public document
// to a request that identifies its client. This is not a browser spoof and not a
// restriction bypass: if a host still refuses, the refusal is reported and retried.
export const USER_AGENT = process.env.AIPHARM_USER_AGENT
  || 'AI-PharmAgent/0.1 (+https://aipharmagent.com; open-source Québec pharmacy evidence collector)';

export async function fetchBounded(raw, fetcher = fetch) {
  const url = officialUrl(raw);
  const response = await fetcher(url, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "fr-CA,fr;q=0.9,en;q=0.8" },
  });
  if (!response.ok || response.redirected) {
    // A server-provided retry hint is evidence for the caller's backoff; it is not a retry by itself.
    const error = new Error(`Fetch ${response.status}: ${url}`);
    const retryAfter = Number(response.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfter = retryAfter;
    await response.body?.cancel();
    throw error;
  }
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
  quarantineFile, dryRun = false, limit = 10, maxPages = 30, fetcher = fetch, ingest: ingestOverride,
  conversion = convertPolicy(),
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
  // Quarantine is checked before discovery or acquisition; a malformed disposition fails closed.
  const quarantinePath = quarantineFile ?? path.join(path.dirname(stateFile), "quarantine.json");
  const report = { checkedAt: new Date().toISOString(), completed: false, dryRun, layer: "working-memory", shared: false, pagesFetched: 0, discovered: [], ingested: [], unchanged: [], deferred: 0, quarantined: 0, unresolved: 0, unresolvedFailed: 0, status: "completed", errors: [], hermes: { converted: 0, reused: 0, deferred: 0 } };
  let unexpected = 0;
  const record = (url, error, category, expected = false) => {
    report.errors.push({ url, error: error.message, category });
    if (!expected && !EXPECTED_SOURCE_CATEGORIES.test(category)) unexpected++;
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
  let quarantineLock;
  try {
    // Serialize disposition changes with the whole acquisition/intake section. A collector that
    // started before an add may finish; an add cannot commit until this run releases the lock, so
    // no newly excluded URL can be fetched after the disposition becomes effective.
    if (!dryRun) await fs.mkdir(path.dirname(quarantinePath), { recursive: true, mode: 0o700 });
    const canLock = !dryRun || await fs.stat(path.dirname(quarantinePath)).then(stat => stat.isDirectory(), () => false);
    if (canLock) quarantineLock = await acquireOwnerLock(`${quarantinePath}.lock`, { timeoutMs: 10000, busyError: "Quarantine disposition is being updated; retry later" });
    const quarantine = await loadQuarantine(quarantinePath);
    const quarantined = new Set(Object.keys(quarantine.entries));
    await checkpoint();
    const candidates = new Map();
    for (const source of config.sources) {
      if (quarantined.has(quarantineKey(source.seed))) { report.quarantined++; continue; }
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
    // Oldest checked first: unchanged documents must not starve updates later in the index. Within
    // that order, catalogs are interleaved round-robin so one large source cannot spend the whole
    // per-cycle document budget while other catalogs wait (a real starvation observed on 2026-11-18:
    // INESSS PDFs took every attempt and the new INESSS/OPQ indexes were never reached).
    const ordered = [...candidates].sort(([a], [b]) => (state.attempts?.[a] || state.documents[a]?.checkedAt || "").localeCompare(state.attempts?.[b] || state.documents[b]?.checkedAt || ""));
    const lanes = new Map();
    for (const entry of ordered) {
      const lane = lanes.get(entry[1]) || [];
      lane.push(entry);
      lanes.set(entry[1], lane);
    }
    const fair = [];
    const depth = Math.max(0, ...[...lanes.values()].map((lane) => lane.length));
    for (let index = 0; index < depth; index += 1) for (const lane of lanes.values()) if (index < lane.length) fair.push(lane[index]);
    const nowMs = Date.now();
    // Permanent source refusals back off instead of consuming every run's attempt budget.
    const isQuarantined = ([url]) => quarantined.has(quarantineKey(url));
    report.quarantined += ordered.filter(isQuarantined).length;
    const due = fair.filter(([url]) => {
      if (isQuarantined([url])) return false;
      const failure = state.failures[url];
      return !failure || failure.until <= nowMs;
    });
    const dueSet = new Set(due.map(([url]) => url));
    report.deferred = ordered.filter(([url]) => !isQuarantined([url]) && !dueSet.has(url)).length;
    // A quarantined direct seed is not a candidate, so include its persisted failure explicitly.
    // Suppress only the exact authorized missing-checkpoint disposition; all other hard failures
    // (including a stale receipt-integrity) remain visible.
    const quarantineUrls = new Set(Object.values(quarantine.entries).map(entry => entry.url));
    const suppressQuarantineFailure = (url, failure) => {
      if (!failure || failure.category !== "checkpoint-missing") return false;
      const entry = quarantine.entries[quarantineKey(url)];
      return Boolean(entry) && entry.slug === state.documents?.[url]?.slug;
    };
    const activeFailures = () => {
      const urls = new Set([...candidates.keys(), ...quarantineUrls]);
      return [...urls].map(url => ({ url, failure: state.failures[url] }))
        .filter(item => item.failure && !suppressQuarantineFailure(item.url, item.failure));
    };
    const initialFailures = activeFailures();
    report.unresolved = initialFailures.length;
    report.unresolvedFailed = initialFailures.filter(item => item.failure.failed === true).length;
    const unresolvedFailed = initialFailures.some(item => item.failure.failed === true);
    if (dryRun) {
      report.status = (unexpected || unresolvedFailed) ? "failed" : (report.errors.length || report.unresolved) ? "degraded" : "completed";
      report.completed = true;
      return report;
    }
    const deferFailure = async (url, category, failed) => {
      const prior = state.failures[url];
      // A later acquisition refusal must not clear or downgrade a known hard failure. Only a
      // verified checkpoint/intake success removes the entry. The one exception is the owner-approved
      // contract change: a prior hard pre-write privacy refusal may become the same typed soft
      // refusal; it can never erase a different hard integrity failure.
      const revisedPrivacy = prior?.failed === true && prior.category === 'intake-privacy-block'
        && category === 'intake-privacy-block' && failed !== true;
      const hard = (prior?.failed === true && !revisedPrivacy) || failed === true;
      const retainedCategory = prior?.failed === true && failed !== true && !revisedPrivacy ? prior.category : category;
      const priorCount = prior?.count || 0;
      state.failures[url] = { count: Math.min(priorCount + 1, 100), until: nowMs + failureDelay(retainedCategory, priorCount), category: retainedCategory, failed: hard };
      await saveState(stateFile, state);
    };
    // The Hermes gate is only in the path when no explicit ingest implementation was injected.
    const gated = typeof ingestOverride !== "function";
    // While the gate is contained, no source is fetched, attempted or backed off. Reporting the
    // deferral is truthful; touching per-source state here would silently starve sources for an
    // hour after every contained cycle and make the pause look like a source failure.
    if (gated && !conversion.enabled) {
      if (due.length) {
        report.hermes.deferred += due.length;
        report.deferred += due.length;
        record('urn:aipharmagent:hermes:containment', new Error('Hermes ingestion gate is off; new ingestion deferred'), 'hermes-containment-deferred', true);
      }
      due.length = 0;
    }
    let attempts = 0;
    for (const [index, [url, sourceId]] of due.entries()) {
      // A document left out by the per-cycle attempt or page budget is deferred to the next cycle, not
      // silently dropped; the fair rotation decides who gets the next slot.
      if (attempts >= limit || report.pagesFetched >= maxPages) { report.deferred += due.length - index; break; }
      // Reserve the cycle's document slot atomically BEFORE the fetch and before any fairness/attempt
      // write. A status precheck was racy: two stage processes could both pass it and both fetch.
      let reservation = null;
      if (gated) {
        try { reservation = await reserveDocument({ file: budgetPath(), stage: sourceId || null }); }
        catch (error) {
          report.deferred += due.length - index;
          report.hermes.deferred += due.length - index;
          record('urn:aipharmagent:hermes:budget', new Error(`Hermes cycle budget unavailable (${error.reason || 'budget-unavailable'}); ingestion deferred`), 'hermes-conversion-budget', true);
          break;
        }
      }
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
            const category = checkpointCategory(error);
            record(url, error, category);
            await deferFailure(url, category, true);
            continue;
          }
          state.documents[url].checkedAt = checkedAt;
          delete state.failures[url];
          await saveState(stateFile, state);
          report.unchanged.push(url);
          continue;
        }
        // The shared ingestion boundary owns the Hermes gate; with the gate contained it defers the
        // source instead of staging it by the previous path, so a broken runtime can never be
        // reported as a successful ingestion.
        const ingest = ingestOverride || ingestThroughGate;
        if (typeof ingest !== "function") throw new Error("intake.mjs must export ingest()");
        const name = `official-${createHash("sha256").update(url).digest("hex").slice(0, 24)}`;
        let receipt;
        try {
          if (document.type === "application/pdf") {
            const dir = await fs.mkdtemp(path.join(path.dirname(stateFile), ".source-"));
            try {
              const file = path.join(dir, "source.pdf");
              await fs.writeFile(file, document.bytes, { mode: 0o600 });
              receipt = await ingest({ file, name, source: url }, { dryRun: false, inbox }, { policy: conversion, reservation, budget: budgetPath(), stage: sourceId || null });
            } finally { await fs.rm(dir, { recursive: true, force: true }); }
          } else {
            const text = htmlText(document.bytes.toString("utf8"));
            receipt = await ingest({ text: decode(text), name, source: url }, { dryRun: false, inbox }, { policy: conversion, reservation, budget: budgetPath(), stage: sourceId || null });
          }
        } catch (error) {
          if (error instanceof HermesGateRefusal) {
            report.hermes.deferred += 1;
            record(url, error, error.category, true);
            // A stage/cycle deadline stops the whole run: do not fetch later documents into a stage
            // that cannot convert them. Count them as deferred and leave every source unpenalized.
            if (error.category === 'hermes-stage-deadline') {
              report.deferred += due.length - index;
              report.hermes.deferred += due.length - index - 1;
              break;
            }
            // A deliberate pause leaves the source untouched; a real attempt failure backs it off.
            if (!GATE_DEFERRAL.has(error.category)) await deferFailure(url, error.category, false);
            continue;
          }
          const category = intakeCategory(error);
          const degradedPrivacy = error instanceof IntakePrivacyRefusal && error.preWrite === true;
          record(url, error, category, degradedPrivacy);
          // Only the typed pre-write privacy refusal is a soft, honestly persisted unresolved state.
          // OCR/limit and every untyped or post-write failure remain hard.
          if (INTAKE_BACKOFF.test(category)) await deferFailure(url, category, !degradedPrivacy);
          continue;
        } finally {
          // The boundary settles the reservation it was given (spent or released); do not release twice.
          reservation = null;
        }
        if (receipt?.hermes) {
          if (receipt.hermes.reused) report.hermes.reused += 1;
          else report.hermes.converted += 1;
        }
        try { await verifyIntakeCheckpoint({ inbox, slug: receipt?.slug }); }
        catch (error) {
          const category = checkpointCategory(error);
          record(url, error, category);
          await deferFailure(url, category, true);
          continue;
        }
        state.documents[url] = { hash, sourceId, checkedAt, slug: receipt.slug };
        delete state.failures[url];
        await saveState(stateFile, state);
        report.ingested.push(url);
      } finally {
        // Safety net only: a reservation handed to the boundary is already settled there. This
        // releases slots for paths that never reached it (fetch failure, unchanged document).
        if (reservation) await releaseDocument({ file: budgetPath(), id: reservation.id }).catch(() => {});
        await checkpoint();
      }
    }
    report.completed = true;
    const remaining = activeFailures();
    report.unresolved = remaining.length;
    // Soft, backed-off attention (a deferred privacy/OCR/source refusal) is not a pipeline failure.
    // Reporting the hard subset separately keeps a chronic unresolved state readable without hiding it.
    report.unresolvedFailed = remaining.filter(item => item.failure.failed === true).length;
    report.status = (unexpected || remaining.some(item => item.failure.failed === true)) ? "failed"
      : (report.errors.length || report.unresolved) ? "degraded" : "completed";
    await checkpoint();
    return report;
  } finally {
    if (quarantineLock) await releaseOwnerLock(`${quarantinePath}.lock`, quarantineLock);
    if (locked) await fs.rm(lock, { force: true });
  }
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
