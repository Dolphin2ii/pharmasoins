// Restore one pharmacy's connector from an encrypted snapshot. The navigation is deliberately
// file-based and operator-run: no browser path, no arbitrary file API, no unauthenticated route. The
// candidate database is decrypted into a private temporary file and verified (SQLite integrity,
// schema, tenant) before the live database is touched; the original is moved aside, never deleted.
// Transport identity is intentionally not restored: the operator re-enrolls, so a revoked credential
// is never reused.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { decryptSnapshot } from './snapshot.mjs';
import { loadConnectorConfig } from './config.mjs';
import { loadRelayCredentials } from './enrollment.mjs';
import {
  assertPrivateFileAccess, assertSafeRawPath, assertWindowsProtectedPaths, ensureProtectedDirectory, isWindows,
} from './win-security.mjs';

const REQUIRED_TABLES = ['patient_accounts', 'consultations', 'calendar_blocks', 'pharmacies'];
const REQUIRED_INTAKE_TABLES = ['intake_cases', 'intake_submissions'];

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function verifyDatabase(file, pharmacyId, kind = 'clinical') {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const integrity = db.prepare('PRAGMA integrity_check').get();
    if (String(Object.values(integrity)[0] ?? '') !== 'ok') throw new Error('restore-integrity-failed');
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
    for (const table of (kind === 'intake' ? REQUIRED_INTAKE_TABLES : REQUIRED_TABLES)) {
      if (!tables.has(table)) throw new Error('restore-schema-incompatible');
    }
    if (kind === 'intake') {
      const foreign = db.prepare('SELECT COUNT(*) AS count FROM intake_cases WHERE pharmacy_id != ?').get(pharmacyId);
      if (Number(foreign.count) > 0) throw new Error('restore-tenant-mix');
      return { integrity: 'ok', tables: tables.size };
    }
    const pharmacy = db.prepare('SELECT id FROM pharmacies WHERE id = ?').get(pharmacyId);
    if (!pharmacy) throw new Error('restore-pharmacy-mismatch');
    const foreign = db.prepare('SELECT COUNT(*) AS count FROM consultations WHERE pharmacy_id IS NOT NULL AND pharmacy_id != ?')
      .get(pharmacyId);
    if (Number(foreign.count) > 0) throw new Error('restore-tenant-mix');
    return { integrity: 'ok', tables: tables.size };
  } finally {
    db.close();
  }
}

// Accepted (submitted or updated) rows written after the snapshot was taken. A restore is destructive,
// so a non-zero count must be acknowledged explicitly instead of silently discarding newer work.
export function countNewerAcceptedRows(databaseFile, pharmacyId, sinceIso, kind = 'clinical') {
  if (!sinceIso || !fs.existsSync(databaseFile)) return 0;
  const db = new DatabaseSync(databaseFile);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (kind === 'intake') {
      const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'intake_cases'").get();
      if (!table) return 0;
      return Number(db.prepare('SELECT COUNT(*) AS count FROM intake_cases WHERE pharmacy_id = ? AND updated_at > ?')
        .get(pharmacyId, sinceIso).count);
    }
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'consultations'").get();
    if (!table) return 0;
    return Number(db.prepare(`SELECT COUNT(*) AS count FROM consultations
      WHERE pharmacy_id = ? AND COALESCE(submitted_at, updated_at) > ?`).get(pharmacyId, sinceIso).count);
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

/**
 * Decrypt, integrity-check and tenant-check one snapshot without touching the live database. Both the
 * clinical and the intake snapshot must pass this before either is restored.
 */
export function preflightSnapshot({
  snapshot, key, pharmacyId, databaseFile, kind = 'clinical',
}) {
  if (typeof databaseFile !== 'string' || !path.isAbsolute(databaseFile)) throw new Error('restore-target-invalid');
  const normalizedDb = assertSafeRawPath(databaseFile, 'restore-target');
  assertWindowsProtectedPaths([
    { target: path.dirname(normalizedDb), field: 'restore-dir', kind: 'dir', access: 'write', mustExist: false },
    { target: normalizedDb, field: 'restore-target', kind: 'file', access: 'write', mustExist: fs.existsSync(normalizedDb) },
  ]);
  const bytes = decryptSnapshot(key, pharmacyId, snapshot);
  const targetDir = ensureProtectedDirectory(path.dirname(normalizedDb), 'restore-dir');
  const temporary = path.join(targetDir, `.restore-check-${process.pid}-${randomBytes(6).toString('hex')}.sqlite`);
  fs.writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
  try {
    if (!isWindows()) fs.chmodSync(temporary, 0o600);
    assertPrivateFileAccess(temporary, { field: 'restore-target', access: 'write' });
    const verified = verifyDatabase(temporary, pharmacyId, kind);
    const newerAccepted = countNewerAcceptedRows(normalizedDb, pharmacyId, snapshot.createdAt, kind);
    return { ok: true, verified, bytes: bytes.length, newerAccepted, kind };
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* already gone */ }
  }
}

/**
 * Atomically move the target database and its WAL/SHM sidecars aside, install `temporary`, and
 * run post-install verification. Any failure unlinks the unverified replacement and restores every
 * moved original file and sidecar before rethrowing.
 */
export function replaceDatabaseWithRollback({ targetDb, temporary, aside, verifyAfterReplace }) {
  const movedSuffixes = [];
  let replaced = false;
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const source = `${targetDb}${suffix}`;
      if (fs.existsSync(source)) {
        fs.renameSync(source, `${aside}${suffix}`);
        movedSuffixes.push(suffix);
      }
    }
    fs.renameSync(temporary, targetDb);
    replaced = true;
    verifyAfterReplace(targetDb);
    return { moved: movedSuffixes.includes('') };
  } catch (error) {
    // Never leave an unverified replacement active; restore the original database and sidecars.
    if (replaced) {
      try { if (fs.existsSync(targetDb)) fs.unlinkSync(targetDb); } catch { /* reported below */ }
    }
    for (const suffix of movedSuffixes) {
      const source = `${aside}${suffix}`;
      const dest = `${targetDb}${suffix}`;
      try {
        if (fs.existsSync(source) && !fs.existsSync(dest)) fs.renameSync(source, dest);
      } catch { /* reported below */ }
    }
    try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch { /* best effort */ }
    throw error;
  }
}

/**
 * Restore the clinical database from one encrypted snapshot.
 * `confirm` must be exactly true; `isRunning` may be supplied to refuse a live restore.
 */
export function restoreDatabase({
  snapshot, key, pharmacyId, databaseFile, confirm = false, isRunning = () => false, now = () => new Date(),
  kind = 'clinical',
}) {
  if (confirm !== true) throw new Error('restore-unconfirmed');
  if (isRunning()) throw new Error('restore-connector-running');
  if (typeof databaseFile !== 'string' || !path.isAbsolute(databaseFile)) throw new Error('restore-target-invalid');
  const normalizedDb = assertSafeRawPath(databaseFile, 'restore-target');
  assertWindowsProtectedPaths([
    { target: path.dirname(normalizedDb), field: 'restore-dir', kind: 'dir', access: 'write', mustExist: false },
    { target: normalizedDb, field: 'restore-target', kind: 'file', access: 'write', mustExist: fs.existsSync(normalizedDb) },
  ]);
  const bytes = decryptSnapshot(key, pharmacyId, snapshot);
  const targetDir = ensureProtectedDirectory(path.dirname(normalizedDb), 'restore-dir');
  const safeTargetDb = path.join(targetDir, path.basename(normalizedDb));
  const temporary = path.join(targetDir, `.restore-${process.pid}-${randomBytes(6).toString('hex')}.sqlite`);
  fs.writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
  try {
    if (!isWindows()) fs.chmodSync(temporary, 0o600);
    assertPrivateFileAccess(temporary, { field: 'restore-target', access: 'write' });
    verifyDatabase(temporary, pharmacyId, kind);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch { /* already gone */ }
    throw error;
  }

  const at = stamp();
  const aside = `${safeTargetDb}.pre-restore-${at}`;
  const { moved } = replaceDatabaseWithRollback({
    targetDb: safeTargetDb,
    temporary,
    aside,
    verifyAfterReplace: (installed) => {
      if (!isWindows()) fs.chmodSync(installed, 0o600);
      assertPrivateFileAccess(installed, { field: 'restore-target', access: 'write' });
    },
  });
  return {
    ok: true,
    verified: { integrity: 'ok', bytes: bytes.length },
    originalPreservedAs: moved ? aside : null,
    restoredAt: now().toISOString(),
  };
}

/**
 * Validate a backed-up connector configuration for the same pharmacy and return it. The caller writes
 * it back; nothing here copies an arbitrary file supplied through a browser.
 */
export function validateRestoredConfig(configFile, { pharmacyId, allowLocalOrigin = false } = {}) {
  const config = loadConnectorConfig(configFile, { allowLocalOrigin });
  if (config.pharmacyId !== pharmacyId) throw new Error('restore-pharmacy-mismatch');
  return config;
}

/**
 * After a restore the transport credential is treated as burnt: the enrollment and identity files are
 * moved aside so the connector cannot reconnect with an old (possibly revoked) credential until the
 * operator enrolls again. The returned paths are for the operator's records, not secrets.
 */
export function retireTransportIdentity({ config }) {
  if (!config?.relay) return { retired: [] };
  const at = stamp();
  const retired = [];
  for (const file of [config.relay.enrollmentFile, config.relay.identityFile]) {
    if (!fs.existsSync(file)) continue;
    const target = `${file}.revoked-${at}`;
    fs.renameSync(file, target);
    try { fs.chmodSync(target, 0o600); } catch { /* best effort */ }
    retired.push(path.basename(target));
  }
  return { retired };
}

/** Read the connector's stored credential without printing it, for a bounded status report. */
export function inspectRestoredCredential(config) {
  if (!config?.relay) return { relay: 'not-configured' };
  try {
    const credentials = loadRelayCredentials(config.relay.enrollmentFile, {
      pharmacyId: config.pharmacyId, relayOrigin: config.relay.origin,
    });
    return { relay: 'enrolled', connectorId: credentials.connectorId.slice(0, 8), secret: 'redacted' };
  } catch {
    return { relay: 'not-enrolled' };
  }
}
