#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SEGMENT_CHARS, run } from './intake.mjs';
import { htmlText, linkTextChars } from './html-text.mjs';
import { INTAKE_PHI } from './curate.mjs';
import { discover, fetchBounded, loadQuarantine, officialUrl, quarantineKey, sourceErrorCategory } from './collect.mjs';
import { robotsPermits } from './robots.mjs';
import { acquireOwnerLock, releaseOwnerLock } from './owner-lock.mjs';

// Bounded collector for the guarded Hermes cycle. It only discovers configured sources and writes
// `aipharmagent.hermes.bundle/2` drop files; intake, rights resolution and publication stay the
// existing guarded chain's contract, so this script never stages, shares or touches a graph.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = 'aipharmagent.hermes.bundle/2';
const GRAPH_ID = 'aipharmagent';
const MAX_SOURCES = 40;
const MAX_RUN_BYTES = 64 * 1024 * 1024;
const MAX_PDF_PAGES = 200;
const MAX_PASSAGES = 2;
const MIN_QUOTE = 200;
const MAX_QUOTE = 1000;
const MAX_BUNDLE = 256 * 1024;
// A substantive HTML page must carry prose, not just navigation, and must not be a challenge shell.
const MIN_HTML_TEXT = 1500;
const MAX_LINK_RATIO = 0.5;
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const CHALLENGE = /(?:just a moment|attention required|verify you are human|captcha|enable javascript|javascript is required|403 forbidden|404 not found|access denied|service unavailable|too many requests)/i;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_DELAY = 7 * DAY_MS;
const MAX_FAILURES = 5000;
// Discovery can legitimately find many hundred documents per host, so the private state bound is
// larger than the bundle ledger's; it is still a hard read cap that fails closed above it.
const MAX_STATE = 4 * 1024 * 1024;
// Expected external refusals are degraded, exactly like the existing collector's contract.
const EXPECTED_SOURCE_CATEGORIES = /^source-(?:http-(?:3\d\d|4\d\d|5\d\d)|network|content-type|size-limit|empty)$/;
const HARD_CATEGORIES = new Set(['extract-failed', 'bundle-write-failed']);

const hash = (value) => createHash('sha256').update(value).digest('hex');
const invalidState = () => new Error('Invalid collector state; refusing to overwrite');

// The tracked configs are the authoritative scope: no seed is invented here and every URL still has
// to pass the shared acquisition allowlist before anything is fetched.
export function parseConfigs(configs) {
  const sources = [];
  const ids = new Set();
  const seeds = new Set();
  for (const config of configs) {
    if (!config || typeof config !== 'object' || !Array.isArray(config.sources) || config.sources.length > MAX_SOURCES) throw new Error('Invalid collector source config');
    for (const entry of config.sources) {
      const id = entry?.name ?? entry?.id;
      const raw = entry?.seed ?? entry?.url;
      if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,39}$/i.test(id)) throw new Error('Invalid collector source id');
      if (ids.has(id)) throw new Error(`Duplicate collector source id: ${id}`);
      const mode = entry.mode ?? (entry.url ? 'direct' : 'discovery');
      if (mode !== 'direct' && mode !== 'discovery') throw new Error(`Invalid source mode: ${mode}`);
      let seed;
      try { seed = officialUrl(raw); } catch { throw new Error(`Source ${id} is not an allowlisted official HTTPS URL`); }
      if (new URL(seed).search) throw new Error(`Source ${id} must not carry query parameters`);
      if (seeds.has(seed)) continue;
      const source = { id, seed, mode };
      if (mode === 'discovery') {
        if (typeof entry.pathPattern !== 'string' || typeof entry.relevancePattern !== 'string') throw new Error(`Source ${id} needs path and relevance patterns`);
        try {
          source.pathPattern = new RegExp(entry.pathPattern);
          source.relevancePattern = new RegExp(entry.relevancePattern);
        } catch { throw new Error(`Source ${id} has an invalid pattern`); }
      }
      ids.add(id);
      seeds.add(seed);
      sources.push(source);
    }
  }
  if (!sources.length) throw new Error('No collector sources configured');
  if (sources.length > MAX_SOURCES) throw new Error('Too many collector sources');
  return sources;
}

const BOILERPLATE = /(?:©|copyright|tous droits réservés|all rights reserved|reproduction (?:partielle|totale)|mentionner la source)/i;

function quoteBlock(value) {
  const candidate = value.trim();
  if (candidate.length < MIN_QUOTE || candidate.length > MAX_QUOTE) return null;
  // Allow newlines, refuse U+FFFD and every other control character.
  if (/[\uFFFD\u0000-\u0009\u000b-\u001f\u007f]/.test(candidate)) return null;
  const letters = (candidate.match(/\p{L}/gu) || []).length;
  return letters / candidate.length >= 0.6 ? candidate : null;
}

// Deterministic extractive selection: exact substrings of the page text, always inside one intake
// segment so the adapter's `sourceQuote.includes(quote)` holds for the same bytes.
// shortcut: fixed 2 paragraphs per document; raise only with curator-selected passage support.
export function selectPassages(pages, max = MAX_PASSAGES) {
  const passages = [];
  const seen = new Set();
  const first = pages.length > 1 && pages[0].trim().length < 1200 ? 1 : 0;
  for (let page = first; page < pages.length && passages.length < max; page += 1) {
    const text = pages[page];
    for (let at = 0; at < text.length && at < SEGMENT_CHARS * 8 && passages.length < max; at += SEGMENT_CHARS) {
      const chunk = text.slice(at, at + SEGMENT_CHARS);
      let current = '';
      for (const line of chunk.split('\n')) {
        // Rights notices and disclaimers are exact source text but not evidence; the sentence stays
        // on the original for the resolver, so dropping the line only affects passage choice.
        if (line.length > MAX_QUOTE || BOILERPLATE.test(line)) { current = ''; continue; }
        current = current ? `${current}\n${line}` : line;
        if (current.trim().length < MIN_QUOTE) continue;
        const quote = quoteBlock(current);
        current = '';
        if (!quote || seen.has(quote)) continue;
        seen.add(quote);
        passages.push({ quote, pageNumber: page + 1 });
        if (passages.length >= max) break;
      }
    }
  }
  return passages;
}

// A challenge, error, empty or navigation shell is not evidence. These checks are deterministic
// measurements of the fetched bytes, not guesses about the site's behaviour.
function htmlIssue(raw, rendered) {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1] ?? '';
  if (CHALLENGE.test(htmlText(title)) || CHALLENGE.test(rendered.trim().slice(0, 400))) return 'challenge-page';
  const text = rendered.trim();
  const links = linkTextChars(raw);
  // Navigation is excluded from the rendering, so measure link labels against whichever is larger:
  // a pure menu page is all links, while a prose page keeps a small link share.
  if (links && links / Math.max(text.length, links) > MAX_LINK_RATIO) return 'catalogue-page';
  if (text.length < MIN_HTML_TEXT) return 'empty-document';
  return null;
}

async function saveState(file, state) {
  const pending = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(pending, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await fs.rename(pending, file);
  } finally { await fs.rm(pending, { force: true }); }
}

async function readState(file) {
  let text;
  try {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_STATE) throw invalidState();
      text = await handle.readFile('utf8');
    } finally { await handle.close(); }
  } catch (error) { if (error.code === 'ENOENT') return { version: 1, documents: {}, failures: {}, attempts: {} }; throw error; }
  let state;
  try { state = JSON.parse(text); } catch { throw invalidState(); }
  if (!state || state.version !== 1 || !state.documents || typeof state.documents !== 'object' || Array.isArray(state.documents)
    || !state.failures || typeof state.failures !== 'object' || Array.isArray(state.failures)
    || Object.keys(state.failures).length > MAX_FAILURES
    || Object.values(state.failures).some((entry) => !entry || !Number.isSafeInteger(entry.count) || entry.count < 1 || entry.count > 100
      || !Number.isSafeInteger(entry.until) || entry.until < 0 || typeof entry.category !== 'string' || typeof entry.failed !== 'boolean')) throw invalidState();
  state.attempts ??= {};
  if (typeof state.attempts !== 'object' || Array.isArray(state.attempts)
    || Object.values(state.documents).some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) throw invalidState();
  return state;
}

function delayFor(category, prior, retryAfter) {
  const base = /privacy|no-excerpts|page-limit|catalogue-page|empty-document|challenge-page/.test(category) ? DAY_MS
    : HARD_CATEGORIES.has(category) ? 6 * HOUR_MS : HOUR_MS;
  const hinted = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, MAX_DELAY) : 0;
  return Math.max(Math.min(base * 2 ** Math.min(prior, 8), MAX_DELAY), hinted);
}

async function extractPages(bytes, dir) {
  const temp = await fs.mkdtemp(path.join(dir, '.source-'));
  try {
    const file = path.join(temp, 'source.pdf');
    await fs.writeFile(file, bytes, { mode: 0o600 });
    const text = await run('pdftotext', ['-q', '-enc', 'UTF-8', file, '-']);
    const pages = text.split('\f');
    if (pages.at(-1) === '') pages.pop();
    return pages;
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}

async function writeBundle(dir, { url, title, passages, mediaType, sha256 }) {
  const source = { url, title, sha256, ...(mediaType ? { mediaType } : {}) };
  const bundle = { schema: SCHEMA, contextGraphId: GRAPH_ID, source, passages };
  const text = `${JSON.stringify(bundle, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_BUNDLE) throw Object.assign(new Error('Bundle exceeds the adapter bound'), { category: 'bundle-write-failed' });
  const file = path.join(dir, `hermes-${hash(url).slice(0, 20)}.json`);
  const pending = path.join(dir, `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(pending, text, { mode: 0o600, flag: 'wx' });
    await fs.rename(pending, file);
  } finally { await fs.rm(pending, { force: true }); }
  return { file, hash: hash(text) };
}

export async function collectBundles({
  configs,
  bundlesDir = path.resolve(root, 'data/automation/hermes/bundles'),
  stateFile = path.resolve(root, 'data/automation/hermes/collect/state.json'),
  quarantineFile = path.resolve(root, 'data/collector/quarantine.json'),
  limit = 10,
  maxPages = 30,
  maxBytes = MAX_RUN_BYTES,
  maxPdfPages = MAX_PDF_PAGES,
  dryRun = false,
  fetcher = fetch,
  robots = robotsPermits,
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('limit must be 1–100');
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 200) throw new Error('maxPages must be 1–200');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('maxBytes must be positive');
  if (!Number.isSafeInteger(maxPdfPages) || maxPdfPages < 1 || maxPdfPages > 1000) throw new Error('maxPdfPages must be 1–1000');
  const sources = parseConfigs(configs ?? [
    JSON.parse(await fs.readFile(path.join(root, 'official-sources.json'), 'utf8')),
    JSON.parse(await fs.readFile(path.join(root, 'pl67-sources.json'), 'utf8')),
  ]);

  const report = {
    version: 1, status: 'failed', dryRun, discovered: 0, bundles: 0, unchanged: 0,
    excluded: 0, deferred: 0, failed: 0, blocked: 0, bytes: 0,
    sources: [], errors: [],
  };
  const perSource = new Map(sources.map((source) => [source.id, { id: source.id, mode: source.mode, status: 'ok', reason: null, documents: 0, bundles: 0, excluded: 0, failed: 0 }]));
  const sourceOf = (id) => perSource.get(id);
  const errors = [];
  const record = (url, category, sourceId, hard = false) => {
    errors.push({ url, category, hard });
    const bucket = sourceOf(sourceId);
    if (bucket) { bucket.status = 'degraded'; bucket.reason ??= category; bucket.failed += 1; }
  };

  let state = await readState(stateFile);
  if (!dryRun) {
    await fs.mkdir(path.dirname(stateFile), { recursive: true, mode: 0o700 });
    await fs.mkdir(path.resolve(bundlesDir), { recursive: true, mode: 0o700 });
  }

  let lock;
  let quarantineLock;
  const robotsCache = new Map();
  // Per-URL decision cache: robots rules are path-specific, so an origin-level decision would be wrong.
  const permitted = async (url) => {
    if (!robotsCache.has(url)) robotsCache.set(url, await robots(url));
    return robotsCache.get(url);
  };
  let pagesFetched = 0;
  let attempts = 0;
  const candidates = new Map();

  try {
    if (!dryRun) {
      lock = await acquireOwnerLock(path.join(path.dirname(stateFile), 'collect.lock'), { busyError: 'Hermes collector is already running' });
      await fs.mkdir(path.dirname(quarantineFile), { recursive: true, mode: 0o700 });
      quarantineLock = await acquireOwnerLock(`${quarantineFile}.lock`, { busyError: 'Quarantine disposition is being updated; retry later' });
      state = await readState(stateFile);
    }
    const quarantine = await loadQuarantine(quarantineFile);
    const quarantined = new Set(Object.keys(quarantine.entries));

    // Discovery metadata only: no document is fetched here, only configured index pages.
    for (const source of sources) {
      const bucket = sourceOf(source.id);
      if (quarantined.has(quarantineKey(source.seed))) { bucket.status = 'blocked'; bucket.reason = 'quarantined'; report.blocked += 1; continue; }
      if (source.mode === 'direct') { candidates.set(source.seed, source.id); continue; }
      if (pagesFetched >= maxPages || report.bytes >= maxBytes) { bucket.status = 'blocked'; bucket.reason = 'run-budget'; report.blocked += 1; continue; }
      try {
        if (!await permitted(source.seed)) throw Object.assign(new Error('robots'), { category: 'robots-disallowed' });
        pagesFetched += 1;
        const page = await fetchBounded(source.seed, fetcher);
        report.bytes += page.bytes.length;
        if (!page.type.includes('html')) throw Object.assign(new Error('index'), { category: 'source-content-type' });
        for (const url of discover(page.bytes.toString('utf8'), source)) if (!candidates.has(url)) candidates.set(url, source.id);
      } catch (error) {
        record(source.seed, error.category || (EXPECTED_SOURCE_CATEGORIES.test(sourceErrorCategory(error.message)) ? sourceErrorCategory(error.message) : 'acquisition-failed'), source.id);
      }
    }
    report.discovered = [...candidates.keys()].filter((url) => !state.documents[url]).length;

    // Every configured/discovered document is a candidate: `.pdf` uses the PDF path, anything else
    // uses the guarded HTML path. Both formats are bounded the same way downstream.
    const documents = [...candidates];
    const countFor = (id) => documents.filter(([, sourceId]) => sourceId === id).length;
    // A discovery source that produced no candidate document is a scope block, not a success.
    for (const source of sources) {
      const bucket = sourceOf(source.id);
      if (source.mode === 'discovery' && bucket.status === 'ok' && bucket.excluded === 0 && !countFor(source.id)) {
        bucket.status = 'blocked';
        bucket.reason = 'no-bundle-eligible-documents';
        report.blocked += 1;
      }
    }

    if (dryRun) {
      report.status = errors.some((item) => item.hard) ? 'failed' : errors.length ? 'degraded' : 'completed';
      report.sources = [...perSource.values()];
      report.errors = errors.map(({ url, category }) => ({ url, category }));
      return report;
    }

    const checked = (url) => state.attempts[url] || state.documents[url]?.checkedAt || '';
    const ordered = documents.map(([url, id]) => ({ url, id })).sort((a, b) => checked(a.url).localeCompare(checked(b.url)));
    const nowMs = Date.now();
    const due = [];
    for (const item of ordered) {
      const bucket = sourceOf(item.id);
      bucket.documents += 1;
      if (quarantined.has(quarantineKey(item.url))) { if (bucket.status === 'ok') { bucket.status = 'blocked'; bucket.reason ??= 'quarantined'; } report.blocked += 1; continue; }
      const failure = state.failures[item.url];
      if (failure && failure.until > nowMs) { report.deferred += 1; continue; }
      due.push(item);
    }

    const defer = async (url, category, hard, retryAfter) => {
      const prior = state.failures[url];
      const count = Math.min((prior?.count || 0) + 1, 100);
      state.failures[url] = { count, until: nowMs + delayFor(category, count - 1, retryAfter), category, failed: hard || prior?.failed === true };
      await saveState(stateFile, state);
    };

    for (const { url, id } of due) {
      if (attempts >= limit || pagesFetched >= maxPages || report.bytes >= maxBytes) break;
      attempts += 1;
      state.attempts[url] = new Date().toISOString();
      await saveState(stateFile, state);
      const bucket = sourceOf(id);
      const known = state.documents[url];
      const format = new URL(url).pathname.toLowerCase().endsWith('.pdf') ? 'pdf' : 'html';
      let bytes;
      try {
        if (!await permitted(url)) throw Object.assign(new Error('robots'), { category: 'robots-disallowed' });
        const document = await fetchBounded(url, fetcher);
        // Content-type must match the document format: an error/challenge page is not a document.
        if (format === 'pdf' ? document.type !== 'application/pdf' : !HTML_TYPES.has(document.type)) {
          throw Object.assign(new Error('Not a document of the expected type'), { category: 'source-content-type' });
        }
        bytes = document.bytes;
        pagesFetched += 1;
      } catch (error) {
        const category = error.category || (EXPECTED_SOURCE_CATEGORIES.test(sourceErrorCategory(error.message)) ? sourceErrorCategory(error.message) : 'acquisition-failed');
        record(url, category, id, HARD_CATEGORIES.has(category));
        await defer(url, category, HARD_CATEGORIES.has(category), error.retryAfter);
        continue;
      }
      report.bytes += bytes.length;
      // The run budget stops cleanly; the unprocessed document stays due for the next run.
      if (report.bytes > maxBytes) break;
      const contentHash = hash(bytes);
      if (known?.sha256 === contentHash && known.bundle) {
        // Self-heal a removed drop file without re-extracting or re-writing unchanged bytes.
        const present = await fs.stat(path.join(bundlesDir, known.bundle)).then((stat) => stat.isFile(), () => false);
        if (present) {
          delete state.failures[url];
          state.documents[url] = { sha256: contentHash, bundle: known.bundle, bundleHash: known.bundleHash ?? null, pages: known.pages ?? null, format, checkedAt: new Date().toISOString() };
          await saveState(stateFile, state);
          report.unchanged += 1;
          continue;
        }
      }
      let pages;
      if (format === 'pdf') {
        try {
          pages = await extractPages(bytes, path.dirname(stateFile));
        } catch (error) {
          record(url, 'extract-failed', id, true);
          await defer(url, 'extract-failed', true);
          continue;
        }
        if (pages.length > maxPdfPages) {
          record(url, 'page-limit', id);
          await defer(url, 'page-limit', false);
          continue;
        }
      } else {
        // One deterministic rendering, exactly what intake stores for the same bytes. Raw and
        // rendered text are both screened, so hidden script/style PHI still excludes the document.
        const raw = bytes.toString('utf8');
        const rendered = htmlText(raw);
        if (INTAKE_PHI.test(raw) || INTAKE_PHI.test(rendered)) {
          await defer(url, 'privacy-excluded', false);
          bucket.excluded += 1;
          report.excluded += 1;
          continue;
        }
        const issue = htmlIssue(raw, rendered);
        if (issue) {
          record(url, issue, id);
          await defer(url, issue, false);
          continue;
        }
        pages = [rendered];
      }
      const passages = selectPassages(pages, MAX_PASSAGES);
      if (!passages.length) {
        record(url, 'no-excerpts', id);
        await defer(url, 'no-excerpts', false);
        continue;
      }
      const segment = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
      let basename = segment;
      try { basename = decodeURIComponent(segment); } catch { /* keep the raw path segment */ }
      const title = `${id}: ${basename || new URL(url).hostname}`.slice(0, 300);
      if (INTAKE_PHI.test([title, ...passages.map((passage) => passage.quote)].join('\n'))) {
        // A privacy flag is an exclusion, not an integrity failure: no text is written and no
        // promotion can happen because no bundle exists.
        await defer(url, 'privacy-excluded', false);
        bucket.excluded += 1;
        report.excluded += 1;
        continue;
      }
      try {
        const written = await writeBundle(bundlesDir, { url, title, passages, sha256: contentHash, mediaType: format === 'html' ? 'text/html' : undefined });
        state.documents[url] = { sha256: contentHash, bundle: path.basename(written.file), bundleHash: written.hash, pages: pages.length, format, checkedAt: new Date().toISOString() };
        delete state.failures[url];
        await saveState(stateFile, state);
        bucket.bundles += 1;
        report.bundles += 1;
      } catch (error) {
        record(url, 'bundle-write-failed', id, true);
        await defer(url, 'bundle-write-failed', true);
      }
    }

    const hard = errors.some((item) => item.hard);
    report.failed = errors.length;
    report.status = hard ? 'failed' : errors.length || report.deferred ? 'degraded' : 'completed';
    report.sources = [...perSource.values()];
    report.errors = errors.map(({ url, category }) => ({ url, category }));
    return report;
  } finally {
    if (quarantineLock) await releaseOwnerLock(`${quarantineFile}.lock`, quarantineLock);
    if (lock) await releaseOwnerLock(path.join(path.dirname(stateFile), 'collect.lock'), lock);
  }
}

function optionsFrom(args) {
  const options = { configs: [] };
  for (let index = 0; index < args.length; index += 1) {
    const [flag, inline] = args[index].split('=');
    if (flag === '--dry-run') options.dryRun = true;
    else if (flag === '--config') {
      const value = inline ?? args[++index];
      if (!value) throw new Error('Missing value for --config');
      options.configs.push(path.resolve(value));
    }
    else if (['--bundles', '--state', '--quarantine'].includes(flag)) {
      const value = inline ?? args[++index];
      if (!value) throw new Error(`Missing value for ${flag}`);
      options[flag === '--bundles' ? 'bundlesDir' : flag === '--state' ? 'stateFile' : 'quarantineFile'] = path.resolve(value);
    } else if (['--limit', '--max-pages', '--max-bytes'].includes(flag)) {
      const value = Number(inline ?? args[++index]);
      if (!Number.isSafeInteger(value) || value < 1) throw new Error(`Invalid value for ${flag}`);
      options[flag === '--limit' ? 'limit' : flag === '--max-pages' ? 'maxPages' : 'maxBytes'] = value;
    } else throw new Error(`Unknown argument: ${flag}`);
  }
  return options;
}

async function main() {
  const options = optionsFrom(process.argv.slice(2));
  const configs = options.configs.length
    ? await Promise.all(options.configs.map(async (file) => JSON.parse(await fs.readFile(file, 'utf8'))))
    : undefined;
  const report = await collectBundles({ ...options, configs });
  process.stdout.write(`${JSON.stringify(report)}\n`);
  if (report.status === 'failed') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { process.stderr.write(`collector failed: ${error.message}\n`); process.exitCode = 1; });
}

export { MAX_BUNDLE, MAX_PASSAGES, SCHEMA };
