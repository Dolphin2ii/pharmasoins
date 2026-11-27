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
import { RECOVERY_MARKER_SUFFIX, assertDatabaseSetIntact } from '../clinical/consultation/store.mjs';
import {
  assertPrivateFileAccess, assertSafeRawPath, assertWindowsProtectedPaths,
  ensureProtectedDirectory, isWindows, writePrivateFileAtomic,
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
  assertDatabaseSetIntact(normalizedDb, 'restore-target');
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
 * Atomically establish and verify the recovery indicator before moving any file, move the target
 * database and its WAL/SHM sidecars aside, install `temporary`, and run post-install verification.
 * Clears the indicator only after installation or complete rollback is verified; if rollback or
 * indicator clearing fails, keeps the recovery hold in place and throws a recovery-required error.
 */
export function replaceDatabaseWithRollback({
  targetDb, temporary, aside, verifyAfterReplace, fsOps = fs,
  holdToken = null, retainRecoveryMarker = false,
}) {
  const markerFile = `${targetDb}${RECOVERY_MARKER_SUFFIX}`;
  const writeMarker = fsOps.writeMarker
    ?? ((file, content) => writePrivateFileAtomic(file, content, { field: 'restore-recovery' }));

  try {
    writeMarker(markerFile, `${JSON.stringify({
      status: 'restore-in-progress',
      ...(holdToken ? { holdToken } : {}),
      originalSetPrefix: path.basename(aside),
      startedAt: new Date().toISOString(),
    }, null, 2)}\n`);
    if (!fsOps.existsSync(markerFile)) {
      throw new Error('restore-recovery-marker-unverifiable');
    }
  } catch (markerError) {
    try { if (fsOps.existsSync(temporary)) fsOps.unlinkSync(temporary); } catch { /* best effort */ }
    const failure = new Error(`restore-recovery-marker-unavailable: ${markerError?.message || 'marker-write-failed'}`);
    failure.code = 'restore-recovery-marker-unavailable';
    failure.cause = markerError;
    throw failure;
  }

  const movedSuffixes = [];
  let replaced = false;
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const source = `${targetDb}${suffix}`;
      if (fsOps.existsSync(source)) {
        fsOps.renameSync(source, `${aside}${suffix}`);
        movedSuffixes.push(suffix);
      }
    }
    fsOps.renameSync(temporary, targetDb);
    replaced = true;
    verifyAfterReplace(targetDb);
  } catch (error) {
    const recordRecoveryRequired = (failedStep, rollbackError) => {
      const payload = `${JSON.stringify({
        status: 'recovery-required',
        failedStep,
        initialError: error?.message || 'restore-failed',
        rollbackError: rollbackError?.message || 'rollback-failed',
        originalSetPrefix: path.basename(aside),
        movedSuffixes: [...movedSuffixes],
        recordedAt: new Date().toISOString(),
      }, null, 2)}\n`;
      try {
        // Pre-restore marker was already established before the first move; update it best-effort.
        writeMarker(markerFile, payload);
      } catch { /* pre-established marker remains on disk to block startup */ }
      const failure = new Error(`restore-rollback-failed-recovery-required: ${error?.message || 'restore-failed'}`);
      failure.code = 'restore-rollback-failed-recovery-required';
      failure.recoveryRequired = true;
      failure.recoveryMarker = markerFile;
      failure.originalPreservedAs = movedSuffixes.length ? aside : null;
      failure.initialError = error;
      failure.cause = rollbackError;
      return failure;
    };

    // Never attach original WAL/SHM sidecars to an unremoved replacement database.
    if (replaced && fsOps.existsSync(targetDb)) {
      try {
        fsOps.unlinkSync(targetDb);
      } catch (unlinkError) {
        throw recordRecoveryRequired('unlink-replacement', unlinkError);
      }
      if (fsOps.existsSync(targetDb)) {
        throw recordRecoveryRequired('unlink-replacement', new Error('replacement-still-present'));
      }
    }

    const restoredSuffixes = [];
    for (const suffix of movedSuffixes) {
      const source = `${aside}${suffix}`;
      const dest = `${targetDb}${suffix}`;
      try {
        if (!fsOps.existsSync(source)) throw new Error(`original-missing${suffix || '-db'}`);
        if (fsOps.existsSync(dest)) throw new Error(`target-occupied${suffix || '-db'}`);
        fsOps.renameSync(source, dest);
        if (!fsOps.existsSync(dest)) throw new Error(`restored-unverifiable${suffix || '-db'}`);
        restoredSuffixes.push(suffix);
      } catch (restoreError) {
        for (const backSuffix of [...restoredSuffixes].reverse()) {
          try {
            if (fsOps.existsSync(`${targetDb}${backSuffix}`) && !fsOps.existsSync(`${aside}${backSuffix}`)) {
              fsOps.renameSync(`${targetDb}${backSuffix}`, `${aside}${backSuffix}`);
            }
          } catch { /* best effort; pre-established marker blocks incomplete startup */ }
        }
        throw recordRecoveryRequired(`restore-original${suffix || '-db'}`, restoreError);
      }
    }

    if (!retainRecoveryMarker) {
      try {
        if (fsOps.existsSync(markerFile)) fsOps.unlinkSync(markerFile);
        if (fsOps.existsSync(markerFile)) throw new Error('restore-recovery-marker-still-present');
      } catch (clearError) {
        throw recordRecoveryRequired('clear-marker', clearError);
      }
    }

    try { if (fsOps.existsSync(temporary)) fsOps.unlinkSync(temporary); } catch { /* best effort */ }
    throw error;
  }

  if (!retainRecoveryMarker) {
    try {
      if (fsOps.existsSync(markerFile)) fsOps.unlinkSync(markerFile);
      if (fsOps.existsSync(markerFile)) throw new Error('restore-recovery-marker-still-present');
    } catch (clearError) {
      const failure = new Error(`restore-recovery-marker-clear-failed: ${clearError?.message || 'unlink-failed'}`);
      failure.code = 'restore-recovery-marker-clear-failed';
      failure.recoveryRequired = true;
      failure.recoveryMarker = markerFile;
      failure.cause = clearError;
      throw failure;
    }
  }
  return { moved: movedSuffixes.includes('') };
}

/**
 * Restore the clinical database from one encrypted snapshot.
 * `confirm` must be exactly true; `isRunning` may be supplied to refuse a live restore.
 */
export function restoreDatabase({
  snapshot, key, pharmacyId, databaseFile, confirm = false, isRunning = () => false, now = () => new Date(),
  kind = 'clinical', holdToken = null, retainRecoveryMarker = false, fsOps = fs,
}) {
  if (confirm !== true) throw new Error('restore-unconfirmed');
  if (isRunning()) throw new Error('restore-connector-running');
  if (typeof databaseFile !== 'string' || !path.isAbsolute(databaseFile)) throw new Error('restore-target-invalid');
  const normalizedDb = assertSafeRawPath(databaseFile, 'restore-target');
  assertDatabaseSetIntact(normalizedDb, 'restore-target', { expectedHoldToken: holdToken });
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
    holdToken,
    retainRecoveryMarker,
    fsOps,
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
 * Run a coordinated connector restore across the clinical database, optional intake database, and
 * transport identity retirement under a shared upfront recovery hold kept until all stores verify
 * and credentials retire cleanly.
 */
export function restoreConnector({
  config,
  clinicalSnapshot,
  intakeSnapshot = null,
  confirm = false,
  serviceStopped = false,
  ignoreLock = false,
  acceptNewer = false,
  lockFile = null,
  isRunning = () => false,
  now = () => new Date(),
  fsOps = fs,
  restoreClinical = restoreDatabase,
  restoreIntake = restoreDatabase,
  retireIdentity = retireTransportIdentity,
}) {
  if (confirm !== true) throw new Error('--confirm is required');
  if (!serviceStopped) throw new Error('stop-the-connector-and-pass---service-stopped');
  if (isRunning()) throw new Error('restore-connector-running');
  if (!config || typeof config.databaseFile !== 'string') throw new Error('restore-target-invalid');
  const clinicalDb = assertSafeRawPath(config.databaseFile, 'restore-target');
  const effectiveLockFile = lockFile ?? path.join(path.dirname(clinicalDb), 'connector.lock');
  if (fsOps.existsSync(effectiveLockFile) && !ignoreLock) throw new Error('restore-connector-running');
  if (intakeSnapshot && !config?.relay?.intakeDatabaseFile) throw new Error('relay-not-configured');
  const intakeDb = config?.relay?.intakeDatabaseFile
    ? assertSafeRawPath(config.relay.intakeDatabaseFile, 'restore-target')
    : null;

  assertDatabaseSetIntact(clinicalDb, 'restore-target');
  if (intakeDb) assertDatabaseSetIntact(intakeDb, 'restore-target');

  const clinicalPre = preflightSnapshot({
    snapshot: clinicalSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
    databaseFile: clinicalDb, kind: 'clinical',
  });
  const intakePre = intakeSnapshot
    ? preflightSnapshot({
      snapshot: intakeSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
      databaseFile: intakeDb, kind: 'intake',
    })
    : null;
  const newerAccepted = clinicalPre.newerAccepted + (intakePre?.newerAccepted ?? 0);
  if (newerAccepted > 0 && !acceptNewer) {
    throw new Error(`active-database-has-newer-accepted-rows:${newerAccepted}:pass---accept-newer-to-discard-them`);
  }

  const holdTargets = [
    { kind: 'clinical', db: clinicalDb, markerFile: `${clinicalDb}${RECOVERY_MARKER_SUFFIX}` },
    ...(intakeDb && (intakeSnapshot || fsOps.existsSync(intakeDb))
      ? [{ kind: 'intake', db: intakeDb, markerFile: `${intakeDb}${RECOVERY_MARKER_SUFFIX}` }]
      : []),
  ];
  const holdToken = randomBytes(16).toString('hex');
  const writeMarker = fsOps.writeMarker
    ?? ((file, content) => writePrivateFileAtomic(file, content, { field: 'restore-recovery' }));
  const writtenMarkers = [];

  try {
    for (const target of holdTargets) {
      writeMarker(target.markerFile, `${JSON.stringify({
        status: 'restore-in-progress',
        scope: intakeSnapshot ? 'two-store' : 'clinical-store',
        holdToken,
        pharmacyId: config.pharmacyId,
        stores: holdTargets.map((entry) => entry.kind),
        startedAt: now().toISOString(),
      }, null, 2)}\n`);
      writtenMarkers.push(target.markerFile);
      if (!fsOps.existsSync(target.markerFile)) {
        throw new Error(`restore-recovery-marker-unverifiable:${target.kind}`);
      }
    }
  } catch (markerError) {
    for (const file of [...writtenMarkers].reverse()) {
      try { if (fsOps.existsSync(file)) fsOps.unlinkSync(file); } catch { /* best effort */ }
    }
    const failure = new Error(`restore-recovery-marker-unavailable: ${markerError?.message || 'marker-write-failed'}`);
    failure.code = 'restore-recovery-marker-unavailable';
    failure.cause = markerError;
    throw failure;
  }

  let result = null;
  let intakeResult = null;
  let retired = null;
  let clinicalChanged = false;
  let intakeChanged = false;
  let transportChanged = false;

  try {
    result = restoreClinical({
      snapshot: clinicalSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
      databaseFile: clinicalDb, confirm: true, now, kind: 'clinical',
      holdToken, retainRecoveryMarker: true, fsOps,
    });
    clinicalChanged = true;

    if (intakeSnapshot) {
      intakeResult = restoreIntake({
        snapshot: intakeSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
        databaseFile: intakeDb, confirm: true, now, kind: 'intake',
        holdToken, retainRecoveryMarker: true, fsOps,
      });
      intakeChanged = true;
    }

    retired = retireIdentity({ config, fsOps });
    transportChanged = Boolean(retired?.retired?.length);

    assertDatabaseSetIntact(clinicalDb, 'restore-target', { expectedHoldToken: holdToken });
    if (intakeSnapshot) {
      assertDatabaseSetIntact(intakeDb, 'restore-target', { expectedHoldToken: holdToken });
    }
    if (config?.relay && (fsOps.existsSync(config.relay.enrollmentFile) || fsOps.existsSync(config.relay.identityFile))) {
      throw new Error('transport-retire-incomplete');
    }
  } catch (stepError) {
    if (!clinicalChanged && !intakeChanged && !transportChanged && !stepError?.recoveryRequired) {
      for (const target of [...holdTargets].reverse()) {
        try {
          if (fsOps.existsSync(target.markerFile)) fsOps.unlinkSync(target.markerFile);
          if (fsOps.existsSync(target.markerFile)) throw new Error('restore-recovery-marker-still-present');
        } catch (clearError) {
          const failure = new Error(`restore-recovery-marker-clear-failed: ${clearError?.message || 'unlink-failed'}`);
          failure.code = 'restore-recovery-marker-clear-failed';
          failure.recoveryRequired = true;
          failure.recoveryMarkers = holdTargets.map((entry) => entry.markerFile);
          failure.cause = clearError;
          throw failure;
        }
      }
      throw stepError;
    }

    const failedStep = !clinicalChanged
      ? 'clinical-restore'
      : (intakeSnapshot && !intakeChanged ? 'intake-restore' : 'transport-retire');
    const recoveryPayload = `${JSON.stringify({
      status: 'recovery-required',
      scope: intakeSnapshot ? 'two-store' : 'clinical-store',
      failedStep,
      initialError: stepError?.message || 'restore-failed',
      clinicalChanged,
      intakeChanged,
      transportChanged,
      clinicalOriginalPreservedAs: result?.originalPreservedAs ?? null,
      intakeOriginalPreservedAs: intakeResult?.originalPreservedAs ?? null,
      recordedAt: now().toISOString(),
    }, null, 2)}\n`;
    for (const target of holdTargets) {
      try {
        writeMarker(target.markerFile, recoveryPayload);
      } catch { /* pre-established marker remains on disk to block startup */ }
    }
    const code = stepError?.code === 'restore-rollback-failed-recovery-required'
      ? 'restore-rollback-failed-recovery-required'
      : 'restore-recovery-required';
    const failure = new Error(`${code}: ${stepError?.message || 'restore-failed'}`);
    failure.code = code;
    failure.recoveryRequired = true;
    failure.failedStep = failedStep;
    failure.recoveryMarkers = holdTargets.map((entry) => entry.markerFile);
    failure.clinicalOriginalPreservedAs = result?.originalPreservedAs ?? null;
    failure.intakeOriginalPreservedAs = intakeResult?.originalPreservedAs ?? null;
    failure.cause = stepError;
    throw failure;
  }

  try {
    for (const target of [...holdTargets].reverse()) {
      if (fsOps.existsSync(target.markerFile)) fsOps.unlinkSync(target.markerFile);
      if (fsOps.existsSync(target.markerFile)) throw new Error('restore-recovery-marker-still-present');
    }
  } catch (clearError) {
    const failure = new Error(`restore-recovery-marker-clear-failed: ${clearError?.message || 'unlink-failed'}`);
    failure.code = 'restore-recovery-marker-clear-failed';
    failure.recoveryRequired = true;
    failure.recoveryMarkers = holdTargets.map((entry) => entry.markerFile);
    failure.cause = clearError;
    throw failure;
  }

  return {
    ok: true,
    ...result,
    intake: intakeResult,
    transport: retired,
    newerAcceptedBeforeRestore: newerAccepted,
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
export function retireTransportIdentity({ config, fsOps = fs }) {
  if (!config?.relay) return { retired: [] };
  const at = stamp();
  const retired = [];
  for (const file of [config.relay.enrollmentFile, config.relay.identityFile]) {
    if (!fsOps.existsSync(file)) continue;
    const target = `${file}.revoked-${at}`;
    fsOps.renameSync(file, target);
    try { if (!isWindows()) fs.chmodSync(target, 0o600); } catch { /* best effort */ }
    if (fsOps.existsSync(file) || !fsOps.existsSync(target)) {
      throw new Error(`transport-retire-unverifiable:${path.basename(file)}`);
    }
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
