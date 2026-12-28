#!/usr/bin/env node
/**
 * Automated Weekly Source Change-Detection & Curator QA Pipeline for Oracle VPS.
 *
 * 1. Runs deterministic protocol schema validation (`validate-protocols.mjs`).
 * 2. Checks pack freshness TTLs (`refresh-sources.mjs --check --json`).
 * 3. Polls HTTP HEAD (`ETag`, `Last-Modified`, `Content-Length`) strictly on `active`
 *    `open`/`attribution` registry homepages (respecting `robots.txt` fail-closed,
 *    never touching `disabled`/`manual-drop`, zero WAF bypass) and diffs against
 *    prior week's persisted state to flag upstream changes for Curator review.
 * 4. Writes a zero-PHI JSON digest (`data/weekly-qa-report.json`).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { USER_AGENT } from './official-http.mjs';
import { robotsPermits } from './robots.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REGISTRY_PATH = path.join(ROOT, 'protocols', 'sources', 'registry.json');
const DEFAULT_STATE_PATH = path.join(ROOT, 'data', 'weekly-qa-etag-state.json');
const DEFAULT_REPORT_PATH = path.join(ROOT, 'data', 'weekly-qa-report.json');

function runNodeJson(scriptRelPath, args = [], timeoutMs = 120_000) {
  const res = spawnSync(process.execPath, [path.join(ROOT, scriptRelPath), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
  });
  let parsed = null;
  try {
    parsed = JSON.parse(String(res.stdout || '').trim());
  } catch {
    parsed = null;
  }
  return {
    status: res.status ?? 1,
    parsed,
    stderr: String(res.stderr || '').trim().slice(0, 400),
  };
}

function writeJsonAtomic(filePath, payload) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmp = `${resolved}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, resolved);
}

/**
 * Pure diff helper comparing previous source HEAD fingerprints to newly observed headers.
 */
export function diffSourceHeadState(prevState = {}, currentMap = {}) {
  const changed = [];
  const unchanged = [];
  const added = [];
  const errors = [];

  for (const [id, curr] of Object.entries(currentMap)) {
    if (!curr || curr.error) {
      errors.push({ id, url: curr?.url || null, error: curr?.error || 'probe-failed' });
      continue;
    }
    const prev = prevState?.[id];
    if (!prev) {
      added.push({ id, url: curr.url, etag: curr.etag, lastModified: curr.lastModified });
      continue;
    }
    const etagChanged = Boolean(curr.etag && prev.etag && curr.etag !== prev.etag);
    const lmChanged = Boolean(curr.lastModified && prev.lastModified && curr.lastModified !== prev.lastModified);
    const lenChanged = Boolean(
      !curr.etag && !curr.lastModified && curr.contentLength && prev.contentLength && curr.contentLength !== prev.contentLength,
    );
    if (etagChanged || lmChanged || lenChanged) {
      changed.push({
        id,
        url: curr.url,
        prevEtag: prev.etag || null,
        currEtag: curr.etag || null,
        prevLastModified: prev.lastModified || null,
        currLastModified: curr.lastModified || null,
      });
    } else {
      unchanged.push(id);
    }
  }
  return { changed, unchanged, added, errors };
}

async function probeSourceHead(source, { fetchImpl = global.fetch, robotsCheck = robotsPermits } = {}) {
  const url = String(source?.homepage || '').trim();
  if (!url.startsWith('https://')) {
    return { url, error: 'non-https-homepage' };
  }
  const allowed = await robotsCheck(url).catch(() => false);
  if (!allowed) {
    return { url, skipped: true, reason: 'robots-disallowed' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchImpl(url, {
      method: 'HEAD',
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT },
      signal: controller.signal,
    });
    return {
      url,
      status: res.status,
      etag: res.headers.get('etag') || null,
      lastModified: res.headers.get('last-modified') || null,
      contentLength: res.headers.get('content-length') || null,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return { url, error: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'fetch-failed').slice(0, 160) };
  } finally {
    clearTimeout(timer);
  }
}

function parseCliArgs(argv) {
  const out = {
    stateFile: DEFAULT_STATE_PATH,
    reportFile: DEFAULT_REPORT_PATH,
    skipNetwork: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--state-file' && argv[i + 1]) out.stateFile = path.resolve(argv[++i]);
    else if (arg === '--report-file' && argv[i + 1]) out.reportFile = path.resolve(argv[++i]);
    else if (arg === '--skip-network') out.skipNetwork = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/oracle-weekly-qa-audit.mjs [--state-file <path>] [--report-file <path>] [--skip-network] [--json]');
    process.exit(0);
  }
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  // 1. Deterministic schema validation
  const validateRes = runNodeJson('scripts/validate-protocols.mjs');
  const schemaOk = validateRes.status === 0 && Boolean(validateRes.parsed?.ok);

  // 2. Pack freshness TTL check
  const freshRes = runNodeJson('scripts/refresh-sources.mjs', ['--check', '--json']);
  const stalePacks = Array.isArray(freshRes.parsed?.packs)
    ? freshRes.parsed.packs.filter((p) => p && p.stale)
    : (Array.isArray(freshRes.parsed?.stale) ? freshRes.parsed.stale : []);

  // 3. Polite HEAD change detection on active open/attribution registry sources
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const eligibleSources = (registry.sources || []).filter(
    (s) => s.status === 'active'
      && (s.rightsStatus === 'open' || s.rightsStatus === 'attribution')
      && s.robotsPolicy !== 'waf-challenge'
      && s.robotsPolicy !== 'disallowed'
      && s.robotsPolicy !== 'manual-only',
  );

  let prevState = {};
  if (fs.existsSync(opts.stateFile)) {
    try { prevState = JSON.parse(fs.readFileSync(opts.stateFile, 'utf8')); } catch { prevState = {}; }
  }

  const currentMap = {};
  if (!opts.skipNetwork) {
    // Bounded concurrency = 4 to remain polite to public authorities.
    for (let i = 0; i < eligibleSources.length; i += 4) {
      const batch = eligibleSources.slice(i, i + 4);
      const results = await Promise.all(batch.map((src) => probeSourceHead(src)));
      batch.forEach((src, idx) => {
        if (!results[idx]?.skipped) currentMap[src.id] = results[idx];
      });
    }
  }

  const diff = diffSourceHeadState(prevState, currentMap);
  const nextState = { ...prevState };
  for (const [id, curr] of Object.entries(currentMap)) {
    if (curr && !curr.error && curr.status && curr.status < 400) {
      nextState[id] = curr;
    }
  }
  if (!opts.skipNetwork) {
    writeJsonAtomic(opts.stateFile, nextState);
  }

  const report = {
    ok: schemaOk,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    schemaValidation: {
      ok: schemaOk,
      errors: validateRes.parsed?.errors || (schemaOk ? [] : [validateRes.stderr || 'validation-failed']),
    },
    freshness: {
      ok: freshRes.status === 0,
      staleCount: stalePacks.length,
      stalePacks: stalePacks.slice(0, 30),
    },
    upstreamChangeDetection: {
      skipped: opts.skipNetwork,
      eligibleSourceCount: eligibleSources.length,
      probedCount: Object.keys(currentMap).length,
      changedCount: diff.changed.length,
      addedCount: diff.added.length,
      unchangedCount: diff.unchanged.length,
      errorCount: diff.errors.length,
      changed: diff.changed,
      errors: diff.errors,
    },
  };

  writeJsonAtomic(opts.reportFile, report);

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `weekly-qa-audit: ${report.ok ? 'OK' : 'FAIL'} | schema=${schemaOk} stale=${stalePacks.length} `
      + `probed=${report.upstreamChangeDetection.probedCount} changed=${diff.changed.length} errors=${diff.errors.length} (${report.durationMs} ms)`,
    );
  }
  process.exitCode = report.ok ? 0 : 1;
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((err) => {
    console.error(`oracle-weekly-qa-audit error: ${err?.message || String(err)}`);
    process.exit(1);
  });
}
