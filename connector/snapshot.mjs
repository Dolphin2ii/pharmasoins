// Consistent encrypted snapshot of the pharmacy-owned SQLite database.
// The live database and its WAL are never copied: SQLite's own `VACUUM INTO` produces one consistent
// file first, that snapshot is encrypted, and only then is it atomically published. A synced backup
// folder therefore never receives a live DB or WAL, and there is no bidirectional merge.
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { assertSnapshotLayout } from './config.mjs';
import {
  assertSafeRawPath, assertWindowsProtectedPaths, ensureProtectedDirectory, isWindows, writePrivateFileAtomic,
} from './win-security.mjs';

export const SNAPSHOT_FORMAT = 'aipharmagent-connector-snapshot';
export const SNAPSHOT_VERSION = 2;
export const SUPPORTED_SNAPSHOT_VERSIONS = new Set([1, 2]);
export const MAX_SNAPSHOT_BYTES = 256 * 1024 * 1024;
const IV = 12;
const TAG = 16;

const aad = (pharmacyId, version = SNAPSHOT_VERSION, createdAt = null) => Buffer.from(
  version === 1
    ? `${SNAPSHOT_FORMAT}|1|${pharmacyId}`
    : `${SNAPSHOT_FORMAT}|${version}|${pharmacyId}|${createdAt}`,
  'utf8',
);

export function isSnapshotCaptureVerified(envelope) {
  return Boolean(
    envelope
    && envelope.version === SNAPSHOT_VERSION
    && typeof envelope.createdAt === 'string'
    && Number.isFinite(Date.parse(envelope.createdAt)),
  );
}

export function encryptSnapshot(
  key, pharmacyId, bytes, { iv = randomBytes(IV), createdAt = new Date().toISOString(), version = SNAPSHOT_VERSION } = {},
) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('snapshot-key-required');
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('snapshot-empty');
  if (bytes.length > MAX_SNAPSHOT_BYTES) throw new Error('snapshot-too-large');
  if (!SUPPORTED_SNAPSHOT_VERSIONS.has(version)) throw new Error('snapshot-format-refused');
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
    throw new Error('snapshot-timestamp-invalid');
  }
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
  cipher.setAAD(aad(pharmacyId, version, createdAt));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    format: SNAPSHOT_FORMAT,
    version,
    pharmacyId,
    createdAt,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

export function decryptSnapshot(key, pharmacyId, envelope) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('snapshot-key-required');
  if (!envelope || envelope.format !== SNAPSHOT_FORMAT || !SUPPORTED_SNAPSHOT_VERSIONS.has(envelope.version)) {
    throw new Error('snapshot-format-refused');
  }
  if (envelope.pharmacyId !== pharmacyId) throw new Error('snapshot-pharmacy-mismatch');
  if (envelope.version >= 2 && (typeof envelope.createdAt !== 'string' || !Number.isFinite(Date.parse(envelope.createdAt)))) {
    throw new Error('snapshot-envelope-refused');
  }
  const iv = Buffer.from(String(envelope.iv ?? ''), 'base64');
  const tag = Buffer.from(String(envelope.tag ?? ''), 'base64');
  const data = Buffer.from(String(envelope.data ?? ''), 'base64');
  if (iv.length !== IV || tag.length !== TAG || data.length === 0) throw new Error('snapshot-envelope-refused');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
  decipher.setAAD(aad(pharmacyId, envelope.version, envelope.createdAt ?? null));
  decipher.setAuthTag(tag);
  const bytes = Buffer.concat([decipher.update(data), decipher.final()]);
  if (createHash('sha256').update(bytes).digest('hex') !== envelope.sha256) throw new Error('snapshot-integrity');
  return bytes;
}

const safe = (value) => String(value).replace(/[^a-z0-9-]/gi, '').slice(0, 64) || 'pharmacie';

/**
 * Snapshot the live database into the backup directory.
 * Returns the published filename. `targetDir` may be a synced folder; only the encrypted snapshot is
 * written there, never the database or its WAL.
 */
export function snapshotDatabase({
  databaseFile, targetDir, stagingDir, key, pharmacyId, now = () => new Date(),
  // Test-only observation point after the plaintext snapshot exists. Production callers omit it.
  onStaged = null,
}) {
  const normalizedDb = assertSafeRawPath(databaseFile, 'database-file');
  const normalizedTarget = assertSafeRawPath(targetDir, 'backup-dir', { allowSyncedName: !isWindows() });
  if (!fs.existsSync(normalizedDb)) throw new Error('database-missing');
  // The consistent plaintext snapshot is staged in a private local directory, never in the backup
  // destination (which may be a synced folder). Only ciphertext is ever published there.
  const staging = stagingDir ? assertSafeRawPath(stagingDir, 'staging-dir') : path.join(path.dirname(normalizedDb), '.snapshot-staging');
  // Reject an unsafe layout before creating anything, then verify again once the directories exist so
  // an existing symlink resolves to its real target. No plaintext temp file exists before either check.
  assertSnapshotLayout({ databaseFile: normalizedDb, targetDir: normalizedTarget, stagingDir: staging });
  const resolvedStaging = ensureProtectedDirectory(staging, 'staging-dir');
  const resolvedTarget = ensureProtectedDirectory(normalizedTarget, 'backup-dir', { allowSyncedName: !isWindows() });
  assertSnapshotLayout({ databaseFile: normalizedDb, targetDir: resolvedTarget, stagingDir: resolvedStaging });
  if (isWindows()) {
    const dbChecks = ['', '-wal', '-shm']
      .map((suffix) => `${normalizedDb}${suffix}`)
      .filter((file) => fs.existsSync(file))
      .map((file) => ({ target: file, field: 'database-file', kind: 'file', access: 'read', mustExist: true }));
    if (dbChecks.length) assertWindowsProtectedPaths(dbChecks);
  }
  // Record the authenticated capture bound strictly before SQLite VACUUM INTO begins.
  const capturedAt = now().toISOString();
  const stamp = capturedAt.replace(/[:.]/g, '-');
  const tempDb = path.join(resolvedStaging, `.snapshot-${process.pid}-${Date.now()}-${randomBytes(6).toString('hex')}.sqlite`);
  if (path.dirname(tempDb) === path.resolve(resolvedTarget)) throw new Error('staging-dir-must-differ');
  const cleanup = () => { try { fs.unlinkSync(tempDb); } catch { /* best effort */ } };
  try {
    const db = new DatabaseSync(normalizedDb);
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      // One consistent file, including committed WAL content. The target is a bound parameter, so a
      // path containing quotes, spaces, non-ASCII or SQL-looking text is a literal filename.
      db.prepare('VACUUM INTO ?').run(tempDb);
    } finally {
      db.close();
    }
    if (typeof onStaged === 'function') onStaged(tempDb);
    const bytes = fs.readFileSync(tempDb);
    const envelope = encryptSnapshot(key, pharmacyId, bytes, { createdAt: capturedAt });
    const name = `snapshot-${safe(pharmacyId)}-${stamp}.json`;
    const target = path.join(resolvedTarget, name);
    writePrivateFileAtomic(target, JSON.stringify(envelope), {
      field: 'backup-snapshot',
      allowSyncedName: !isWindows(),
    });
    return { ok: true, filename: name, bytes: bytes.length, createdAt: envelope.createdAt, sha256: envelope.sha256 };
  } finally {
    // The staging file is local and never synced; cleanup keeps a failed run from leaving a plaintext
    // database behind, and a crash cannot publish it because only the encrypted envelope is written
    // to the destination after this file is read.
    cleanup();
  }
}
