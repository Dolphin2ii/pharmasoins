#!/usr/bin/env node
/**
 * Zero-PHI Health, SWM Parity, TLS Certificate Expiry, Disk & Encrypted Backup Watchdog
 * for the Pharmasoins Oracle VPS (`ca-montreal-1`).
 *
 * Never logs client IPs, query strings, bearer tokens, or patient information.
 * Exits non-zero if any critical check fails so systemd records the alert cleanly.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { pharmasoinsGraphId } from './dkg.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_GRAPH = '0xE1c9E8C85fBA8FE36cb448dD94662e338D4E7155/pharmasoins-curated';
const DEFAULT_STATUS_FILE = path.join(ROOT, 'data', 'healthcheck-status.json');
const DEFAULT_BACKUP_DIR = '/var/backups/pharmasoins';

async function checkHttpJson(url, timeoutMs = 8000, { retries = 1, retryDelayMs = 1500 } = {}) {
  const startedAt = Date.now();
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      const body = await res.json().catch(() => null);
      return {
        ok: res.ok && (body?.ok !== false),
        status: res.status,
        elapsedMs: Date.now() - startedAt,
      };
    } catch (err) {
      if (attempt < retries && err?.name !== 'AbortError') {
        await new Promise((r) => setTimeout(r, retryDelayMs));
        continue;
      }
      return {
        ok: false,
        status: 0,
        elapsedMs: Date.now() - startedAt,
        error: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'fetch-failed').slice(0, 120),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function resolveLocalDkgToken({
  dkgApiToken = process.env.DKG_API_TOKEN || process.env.DKG_AUTH_TOKEN || '',
  envPaths = [path.join(ROOT, '.env'), '/root/pharmasoins-cg/.env', '/root/aipharmagent-cg/.env'],
  tokenPath = '/root/.dkg/auth.token',
} = {}) {
  const direct = String(dkgApiToken || '').trim();
  if (direct) return direct;
  for (const envPath of envPaths) {
    if (!envPath || !fs.existsSync(envPath)) continue;
    try {
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = /^(?:DKG_API_TOKEN|DKG_AUTH_TOKEN)=(.+)$/.exec(line.trim());
        if (m) {
          const val = m[1].replace(/^["']|["']$/g, '').trim();
          if (val) return val;
        }
      }
    } catch {
      // Ignore unreadable env paths and try next fallback.
    }
  }
  if (tokenPath && fs.existsSync(tokenPath)) {
    try {
      const val = fs.readFileSync(tokenPath, 'utf8').trim();
      if (val) return val;
    } catch {
      // Ignore unreadable token path.
    }
  }
  return '';
}

export async function checkSwmTtlZero({
  dkgApiUrl = process.env.DKG_API_URL || 'http://127.0.0.1:9200',
  dkgApiToken = '',
  envPaths,
  tokenPath,
  fetchImpl = global.fetch,
  timeoutMs = 8000,
} = {}) {
  const base = String(dkgApiUrl || '').replace(/\/+$/, '');
  if (!base) return { ok: false, error: 'missing-dkg-api-url' };
  const resolvedToken = resolveLocalDkgToken({
    dkgApiToken: dkgApiToken || process.env.DKG_API_TOKEN || process.env.DKG_AUTH_TOKEN || '',
    ...(envPaths !== undefined ? { envPaths } : {}),
    ...(tokenPath !== undefined ? { tokenPath } : {}),
  });
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {};
    if (resolvedToken) headers.authorization = `Bearer ${resolvedToken}`;
    const res = await fetchImpl(`${base}/api/settings/shared-memory-ttl`, {
      headers,
      signal: controller.signal,
    });
    const body = await res.json().catch(() => null);
    const ttlMs = typeof body?.ttlMs === 'number' ? body.ttlMs : null;
    const ttlDays = typeof body?.ttlDays === 'number' ? body.ttlDays : null;
    return {
      ok: res.ok && ttlMs === 0 && (ttlDays === null || ttlDays === 0),
      status: res.status,
      ttlMs,
      ttlDays,
      elapsedMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      ttlMs: null,
      ttlDays: null,
      elapsedMs: Date.now() - startedAt,
      error: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'fetch-failed').slice(0, 120),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function checkTlsCertificateDays(hostname, port = 443, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const socket = tls.connect(
      { host: hostname, port, servername: hostname, rejectUnauthorized: true },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (!cert?.valid_to) {
            resolve({ ok: false, host: hostname, error: 'missing-cert' });
            return;
          }
          const expiresAtMs = Date.parse(cert.valid_to);
          const daysRemaining = Math.floor((expiresAtMs - Date.now()) / 86_400_000);
          resolve({
            ok: Number.isFinite(daysRemaining) && daysRemaining >= 14,
            host: hostname,
            validTo: new Date(expiresAtMs).toISOString(),
            daysRemaining,
          });
        } catch (err) {
          socket.destroy();
          resolve({ ok: false, host: hostname, error: (err?.message || 'tls-error').slice(0, 120) });
        }
      },
    );
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      resolve({ ok: false, host: hostname, error: 'timeout' });
    });
    socket.on('error', (err) => {
      resolve({ ok: false, host: hostname, error: (err?.message || 'tls-connect-failed').slice(0, 120) });
    });
  });
}

export function evaluateBackupFreshness(backupDir, { maxAgeHours = 36, nowMs = Date.now() } = {}) {
  if (!backupDir || !fs.existsSync(backupDir)) {
    return { ok: false, reason: 'backup-dir-missing', count: 0 };
  }
  const files = fs.readdirSync(backupDir)
    .filter((f) => /^pharmasoins-state-.*\.(?:tar\.gz\.age|tar\.gz)$/.test(f))
    .map((f) => {
      const full = path.join(backupDir, f);
      const st = fs.statSync(full);
      return { name: f, sizeBytes: st.size, mtimeMs: st.mtimeMs, encrypted: f.endsWith('.age') };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  if (files.length === 0) {
    return { ok: false, reason: 'no-backups-found', count: 0 };
  }
  const latest = files[0];
  const ageHours = Math.round(((nowMs - latest.mtimeMs) / 3_600_000) * 100) / 100;
  const freshAndEncrypted = ageHours <= maxAgeHours && latest.sizeBytes > 100 && latest.encrypted === true;
  return {
    ok: freshAndEncrypted,
    ...(latest.encrypted ? {} : { reason: 'latest-backup-unencrypted' }),
    count: files.length,
    encrypted: latest.encrypted,
    latestName: latest.name,
    latestSizeBytes: latest.sizeBytes,
    ageHours,
    maxAgeHours,
  };
}

export function checkDiskHeadroom(mountPath = '/', maxUsedPct = 80) {
  try {
    const st = fs.statfsSync(mountPath);
    const total = Number(st.blocks) * Number(st.bsize);
    const avail = Number(st.bavail) * Number(st.bsize);
    const used = Math.max(0, total - avail);
    const usedPct = total > 0 ? Math.round((used / total) * 1000) / 10 : 0;
    return {
      ok: usedPct < maxUsedPct,
      usedPct,
      freeGiB: Math.round((avail / (1024 ** 3)) * 10) / 10,
      totalGiB: Math.round((total / (1024 ** 3)) * 10) / 10,
    };
  } catch (err) {
    return { ok: false, error: (err?.message || 'statfs-failed').slice(0, 120) };
  }
}

function checkArtifactFile(filePath, maxAgeHours = 240) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, present: false };
  }
  const st = fs.statSync(filePath);
  const ageHours = Math.round(((Date.now() - st.mtimeMs) / 3_600_000) * 100) / 100;
  return {
    ok: st.size > 0 && ageHours <= maxAgeHours,
    present: true,
    sizeBytes: st.size,
    ageHours,
  };
}

function parseCliArgs(argv) {
  const out = {
    graph: process.env.PHARMASOINS_DKG_GRAPH_ID || DEFAULT_GRAPH,
    mcpHealthUrl: 'http://127.0.0.1:27133/health',
    proxyStatusUrl: 'http://127.0.0.1:8787/api/ai/status',
    webHealthUrl: 'http://127.0.0.1:8790/healthz',
    tlsHosts: ['api.pharmasoins.ca', 'pharmasoins.ca', 'www.pharmasoins.ca', 'mcp.pharmasoins.ca'],
    backupDir: DEFAULT_BACKUP_DIR,
    statusFile: DEFAULT_STATUS_FILE,
    skipParity: false,
    skipTls: false,
    skipSwmTtl: false,
    skipWeb: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--graph' && argv[i + 1]) out.graph = argv[++i];
    else if (arg === '--backup-dir' && argv[i + 1]) out.backupDir = argv[++i];
    else if (arg === '--status-file' && argv[i + 1]) out.statusFile = path.resolve(argv[++i]);
    else if (arg === '--skip-parity') out.skipParity = true;
    else if (arg === '--skip-tls') out.skipTls = true;
    else if (arg === '--skip-swm-ttl') out.skipSwmTtl = true;
    else if (arg === '--skip-web') out.skipWeb = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/oracle-healthcheck.mjs [--graph <id>] [--backup-dir <dir>] [--status-file <path>] [--skip-parity] [--skip-tls] [--json]');
    process.exit(0);
  }
  const safeGraph = pharmasoinsGraphId({ PHARMASOINS_DKG_GRAPH_ID: opts.graph });
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  const [mcpHealth, proxyHealth, webHealth, swmTtl, tlsResults] = await Promise.all([
    checkHttpJson(opts.mcpHealthUrl),
    checkHttpJson(opts.proxyStatusUrl),
    opts.skipWeb ? Promise.resolve({ ok: true, skipped: true }) : checkHttpJson(opts.webHealthUrl),
    opts.skipSwmTtl ? Promise.resolve({ ok: true, skipped: true }) : checkSwmTtlZero(),
    opts.skipTls ? Promise.resolve([]) : Promise.all(opts.tlsHosts.map((h) => checkTlsCertificateDays(h))),
  ]);

  let parity = { ok: true, skipped: true };
  if (!opts.skipParity) {
    const res = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'audit-swm-parity.mjs'), '--local', '--graph', safeGraph, '--json'],
      { cwd: ROOT, encoding: 'utf8', timeout: 120_000, maxBuffer: 20 * 1024 * 1024 },
    );
    try {
      const parsed = JSON.parse(String(res.stdout || '').trim());
      parity = {
        ok: Boolean(parsed?.ok),
        mismatches: Array.isArray(parsed?.mismatches) ? parsed.mismatches.length : 0,
        duplicateHashes: Array.isArray(parsed?.swm?.duplicateHashes) ? parsed.swm.duplicateHashes.length : 0,
        totalTriples: parsed?.swm?.totalTriples ?? null,
      };
    } catch {
      parity = { ok: false, error: 'parity-json-parse-failed' };
    }
  }

  const disk = checkDiskHeadroom('/', 80);
  const backup = evaluateBackupFreshness(opts.backupDir, { maxAgeHours: 36 });
  const indexes = {
    swmSnapshot: checkArtifactFile(path.join(ROOT, 'data', 'swm-snapshot.json'), 192),
    hybridSearch: checkArtifactFile(path.join(ROOT, 'data', 'hybrid-search.sqlite'), 192),
    fullDpd: checkArtifactFile(path.join(ROOT, 'data', 'dpd-lnhpd-full.sqlite'), 240),
  };

  const criticalChecks = [
    mcpHealth.ok,
    proxyHealth.ok,
    webHealth.ok,
    swmTtl.ok,
    parity.ok,
    disk.ok,
    backup.ok,
    indexes.swmSnapshot.ok,
    indexes.hybridSearch.ok,
    indexes.fullDpd.ok,
    ...tlsResults.map((t) => t.ok),
  ];
  const allOk = criticalChecks.every(Boolean);

  const report = {
    ok: allOk,
    checkedAt: startedAt,
    durationMs: Date.now() - startMs,
    checks: {
      mcp: mcpHealth,
      proxy: proxyHealth,
      web: webHealth,
      swmTtl,
      parity,
      tls: tlsResults,
      disk,
      backup,
      indexes,
    },
  };

  if (opts.statusFile) {
    fs.mkdirSync(path.dirname(opts.statusFile), { recursive: true });
    const tmp = `${opts.statusFile}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, opts.statusFile);
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `oracle-healthcheck: ${report.ok ? 'OK' : 'DEGRADED'} | mcp=${mcpHealth.ok} proxy=${proxyHealth.ok} web=${webHealth.ok} swmTtlZero=${swmTtl.ok} `
      + `parity=${parity.ok} disk=${disk.usedPct}% backup=${backup.ok}(enc=${Boolean(backup.encrypted)}) (${report.durationMs} ms)`,
    );
  }
  process.exitCode = report.ok ? 0 : 1;
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((err) => {
    console.error(`oracle-healthcheck error: ${err?.message || String(err)}`);
    process.exit(1);
  });
}
