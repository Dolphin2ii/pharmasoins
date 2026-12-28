#!/usr/bin/env node
/**
 * Atomic, age-encrypted critical-state backup for the Pharmasoins Oracle VPS.
 *
 * 1. Creates a consistent read-only SQLite WAL snapshot (`VACUUM INTO`) of
 *    `/var/lib/pharmasoins/remote-vault.sqlite` if present.
 * 2. Archives critical configs, vault blobs, MCP auth store, and DKG keys into a
 *    `0600` `.tar.gz`.
 * 3. Encrypts with `age` (`-r <publicKey>` from `/etc/pharmasoins/backup-age.pub`)
 *    into a `0600` `.tar.gz.age` and deletes the plaintext tarball immediately.
 * 4. Optionally uploads the encrypted archive to an off-box pre-authenticated
 *    OCI Object Storage URL (`OFFBOX_PUT_URL_PREFIX` in `/etc/pharmasoins/backup-offbox.env`).
 * 5. Retains the 14 most recent backup archives.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const DEFAULT_BACKUP_DIR = '/var/backups/pharmasoins';
const DEFAULT_AGE_PUB_PATH = '/etc/pharmasoins/backup-age.pub';
const DEFAULT_OFFBOX_ENV_PATH = '/etc/pharmasoins/backup-offbox.env';
const DEFAULT_VAULT_SQLITE = '/var/lib/pharmasoins/remote-vault.sqlite';
const RETENTION_COUNT = 14;

const STATIC_TARGETS = [
  '/var/lib/pharmasoins/vault-blobs',
  '/root/pharmasoins-cg/data/mcp-auth.json',
  '/root/pharmasoins-cg/data/mcp-auth.json.key',
  '/root/pharmasoins-cg/data/oracle-refresh-status.json',
  '/root/pharmasoins-cg/.env',
  '/root/.dkg/wallets.json',
  '/root/.dkg/wallets.key',
  '/root/.dkg/agent-key.bin',
  '/root/.dkg/agent-keystore.json',
  '/root/.dkg/config.json',
  '/etc/pharmasoins/proxy.env',
  '/etc/pharmasoins/web.env',
  '/etc/caddy/Caddyfile',
];

function formatUtcStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`
    + `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function readAgeRecipient(pubPath) {
  if (!pubPath || !fs.existsSync(pubPath)) return null;
  const lines = fs.readFileSync(pubPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^age1[a-z0-9]{20,}$/.test(trimmed)) return trimmed;
  }
  return null;
}

function readOffboxPutPrefix(envPath) {
  if (!envPath || !fs.existsSync(envPath)) return null;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^OFFBOX_PUT_URL_PREFIX\s*=\s*(.+)$/);
    if (!match) continue;
    const val = match[1].trim().replace(/^["']|["']$/g, '');
    if (val.startsWith('https://')) return val.replace(/\/+$/, '');
  }
  return null;
}

function runChecked(cmd, args, label) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120_000 });
  if (res.status !== 0) {
    throw new Error(`${label} failed (exit ${res.status}): ${(res.stderr || res.error?.message || '').trim().slice(0, 300)}`);
  }
  return res;
}

export function runOracleBackup({
  backupDir = DEFAULT_BACKUP_DIR,
  agePubPath = DEFAULT_AGE_PUB_PATH,
  offboxEnvPath = DEFAULT_OFFBOX_ENV_PATH,
  vaultSqlitePath = DEFAULT_VAULT_SQLITE,
  targets = STATIC_TARGETS,
  retentionCount = RETENTION_COUNT,
  allowPlaintext = false,
} = {}) {
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(backupDir, 0o700); } catch { /* ignore on non-POSIX */ }

  const stamp = formatUtcStamp();
  const rawTar = path.join(backupDir, `.pharmasoins-state-${stamp}.tar.gz`);
  const tmpSqlite = path.join(backupDir, `.remote-vault-snap-${stamp}.sqlite`);
  const outEnc = path.join(backupDir, `pharmasoins-state-${stamp}.tar.gz.age`);
  const outPlain = path.join(backupDir, `pharmasoins-state-${stamp}.tar.gz`);

  let createdSnap = false;
  try {
    const activeTargets = [];
    if (vaultSqlitePath && fs.existsSync(vaultSqlitePath)) {
      const db = new DatabaseSync(vaultSqlitePath, { readOnly: true });
      try {
        const escaped = tmpSqlite.replace(/'/g, "''");
        db.exec(`VACUUM INTO '${escaped}'`);
      } finally {
        db.close();
      }
      try { fs.chmodSync(tmpSqlite, 0o600); } catch { /* ignore */ }
      createdSnap = true;
      activeTargets.push(tmpSqlite);
    }

    for (const p of targets) {
      if (p && fs.existsSync(p)) activeTargets.push(p);
    }
    if (activeTargets.length === 0) {
      throw new Error('No critical-state backup targets found');
    }

    runChecked('tar', ['-czf', rawTar, ...activeTargets], 'tar');
    try { fs.chmodSync(rawTar, 0o600); } catch { /* ignore */ }

    const recipient = readAgeRecipient(agePubPath);
    if (!recipient && !allowPlaintext) {
      throw new Error(`Refusing unencrypted backup: age recipient missing at ${agePubPath} (pass --allow-plaintext only for emergency non-production runs)`);
    }
    let finalPath = outPlain;
    let encrypted = false;
    if (recipient) {
      runChecked('age', ['-r', recipient, '-o', outEnc, rawTar], 'age');
      try { fs.chmodSync(outEnc, 0o600); } catch { /* ignore */ }
      fs.rmSync(rawTar, { force: true });
      finalPath = outEnc;
      encrypted = true;
    } else {
      fs.renameSync(rawTar, outPlain);
      try { fs.chmodSync(outPlain, 0o600); } catch { /* ignore */ }
    }

    let offboxPushed = false;
    const offboxPrefix = readOffboxPutPrefix(offboxEnvPath);
    if (offboxPrefix && encrypted) {
      const targetUrl = `${offboxPrefix}/${path.basename(finalPath)}`;
      runChecked('curl', ['-fsS', '--max-time', '60', '-T', finalPath, targetUrl], 'offbox-upload');
      offboxPushed = true;
    }

    const existing = fs.readdirSync(backupDir)
      .filter((f) => /^pharmasoins-state-.*\.(?:tar\.gz\.age|tar\.gz)$/.test(f))
      .map((f) => ({ name: f, full: path.join(backupDir, f), mtimeMs: fs.statSync(path.join(backupDir, f)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of existing.slice(retentionCount)) {
      fs.rmSync(stale.full, { force: true });
    }

    const sizeBytes = fs.statSync(finalPath).size;
    return {
      ok: true,
      fileName: path.basename(finalPath),
      filePath: finalPath,
      sizeBytes,
      encrypted,
      vaultSnapshotIncluded: createdSnap,
      targetCount: activeTargets.length,
      offboxPushed,
    };
  } finally {
    if (fs.existsSync(rawTar)) fs.rmSync(rawTar, { force: true });
    if (createdSnap && fs.existsSync(tmpSqlite)) fs.rmSync(tmpSqlite, { force: true });
  }
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  try {
    const allowPlaintext = process.argv.includes('--allow-plaintext');
    const res = runOracleBackup({ allowPlaintext });
    console.log(
      `BACKUP_OK ${res.fileName} ${res.sizeBytes} bytes encrypted=${res.encrypted} vaultSnap=${res.vaultSnapshotIncluded} offbox=${res.offboxPushed}`,
    );
  } catch (err) {
    console.error(`oracle-backup error: ${err?.message || String(err)}`);
    process.exit(1);
  }
}
