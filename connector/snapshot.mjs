// Consistent encrypted snapshot of the pharmacy-owned SQLite database.
// The live database and its WAL are never copied: SQLite's own `VACUUM INTO` produces one consistent
// file first, that snapshot is encrypted, and only then is it atomically published. A synced backup
// folder therefore never receives a live DB or WAL, and there is no bidirectional merge.
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { assertSnapshotLayout } from './config.mjs';

export const SNAPSHOT_FORMAT = 'aipharmagent-connector-snapshot';
export const SNAPSHOT_VERSION = 1;
export const MAX_SNAPSHOT_BYTES = 256 * 1024 * 1024;
const IV = 12;
const TAG = 16;

const aad = (pharmacyId) => Buffer.from(`${SNAPSHOT_FORMAT}|${SNAPSHOT_VERSION}|${pharmacyId}`, 'utf8');

export function encryptSnapshot(key, pharmacyId, bytes, { iv = randomBytes(IV) } = {}) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('snapshot-key-required');
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('snapshot-empty');
  if (bytes.length > MAX_SNAPSHOT_BYTES) throw new Error('snapshot-too-large');
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
  cipher.setAAD(aad(pharmacyId));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    pharmacyId,
    createdAt: new Date().toISOString(),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

export function decryptSnapshot(key, pharmacyId, envelope) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('snapshot-key-required');
  if (!envelope || envelope.format !== SNAPSHOT_FORMAT || envelope.version !== SNAPSHOT_VERSION) {
    throw new Error('snapshot-format-refused');
  }
  if (envelope.pharmacyId !== pharmacyId) throw new Error('snapshot-pharmacy-mismatch');
  const iv = Buffer.from(String(envelope.iv ?? ''), 'base64');
  const tag = Buffer.from(String(envelope.tag ?? ''), 'base64');
  const data = Buffer.from(String(envelope.data ?? ''), 'base64');
  if (iv.length !== IV || tag.length !== TAG || data.length === 0) throw new Error('snapshot-envelope-refused');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
  decipher.setAAD(aad(pharmacyId));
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
  if (!fs.existsSync(databaseFile)) throw new Error('database-missing');
  // The consistent plaintext snapshot is staged in a private local directory, never in the backup
  // destination (which may be a synced folder). Only ciphertext is ever published there.
  const staging = stagingDir || path.join(path.dirname(databaseFile), '.snapshot-staging');
  // Reject an unsafe layout before creating anything, then verify again once the directories exist so
  // an existing symlink resolves to its real target. No plaintext temp file exists before either check.
  assertSnapshotLayout({ databaseFile, targetDir, stagingDir: staging });
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(staging, 0o700); } catch { /* existing directory */ }
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  assertSnapshotLayout({ databaseFile, targetDir, stagingDir: staging });
  const stamp = now().toISOString().replace(/[:.]/g, '-');
  const tempDb = path.join(staging, `.snapshot-${process.pid}-${Date.now()}-${randomBytes(6).toString('hex')}.sqlite`);
  if (path.dirname(tempDb) === path.resolve(targetDir)) throw new Error('staging-dir-must-differ');
  const cleanup = () => { try { fs.unlinkSync(tempDb); } catch { /* best effort */ } };
  try {
    const db = new DatabaseSync(databaseFile);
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
    const envelope = encryptSnapshot(key, pharmacyId, bytes);
    const name = `snapshot-${safe(pharmacyId)}-${stamp}.json`;
    const target = path.join(targetDir, name);
    const temporary = path.join(targetDir, `.${name}.tmp`);
    fs.writeFileSync(temporary, JSON.stringify(envelope), { mode: 0o600 });
    fs.renameSync(temporary, target);
    fs.chmodSync(target, 0o600);
    return { ok: true, filename: name, bytes: bytes.length, createdAt: envelope.createdAt, sha256: envelope.sha256 };
  } finally {
    // The staging file is local and never synced; cleanup keeps a failed run from leaving a plaintext
    // database behind, and a crash cannot publish it because only the encrypted envelope is written
    // to the destination after this file is read.
    cleanup();
  }
}
