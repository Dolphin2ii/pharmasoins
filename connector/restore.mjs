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
import { decryptSnapshot, isSnapshotCaptureVerified } from './snapshot.mjs';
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

function probePathPresence(targetPath, label = 'restore-target', fsOps = fs) {
  const unavailable = (code, cause = null) => {
    const failure = new Error(`${label}-unavailable:${code}`);
    failure.code = `${label}-unavailable`;
    if (cause) failure.cause = cause;
    throw failure;
  };
  try {
    if (typeof fsOps.lstatSync === 'function') {
      fsOps.lstatSync(targetPath);
      return true;
    }
    return fsOps.existsSync(targetPath);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      const parent = path.dirname(targetPath);
      if (parent && parent !== targetPath && typeof fsOps.lstatSync === 'function') {
        try {
          const parentStat = fsOps.lstatSync(parent);
          if (!parentStat.isDirectory()) unavailable('ENOTDIR', error);
        } catch (parentError) {
          if (parentError?.code !== 'ENOENT') {
            unavailable(parentError?.code || 'stat-failed', parentError);
          }
        }
      }
      return false;
    }
    unavailable(error?.code || 'stat-failed', error);
  }
}

function copyDatabaseSetToTemp(sourceDb, prefixLabel = '.restore-copy', { allowMissing = false, fsOps = fs } = {}) {
  if (!sourceDb) {
    if (allowMissing) return null;
    throw new Error('restore-target-unavailable:missing');
  }
  if (!probePathPresence(sourceDb, 'restore-target', fsOps)) {
    if (allowMissing) return null;
    throw new Error('restore-target-unavailable:missing');
  }
  const targetDir = ensureProtectedDirectory(path.dirname(sourceDb), 'restore-dir');
  const tempBase = path.join(targetDir, `${prefixLabel}-${process.pid}-${randomBytes(6).toString('hex')}.sqlite`);
  const copied = [];
  const copyFn = fsOps.copyFileSync ?? fs.copyFileSync;
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const src = `${sourceDb}${suffix}`;
      if (!probePathPresence(src, 'restore-target', fsOps)) {
        if (suffix === '') throw new Error('restore-target-unavailable:missing');
        continue;
      }
      const dst = `${tempBase}${suffix}`;
      copyFn(src, dst);
      copied.push(dst);
      if (!isWindows()) fs.chmodSync(dst, 0o600);
      assertPrivateFileAccess(dst, { field: 'restore-target', access: 'write' });
    }
    return {
      tempDb: tempBase,
      cleanup: () => {
        for (const file of [...copied].reverse()) {
          try { fs.unlinkSync(file); } catch { /* already gone */ }
        }
      },
    };
  } catch (error) {
    for (const file of [...copied].reverse()) {
      try { fs.unlinkSync(file); } catch { /* best effort */ }
    }
    throw error;
  }
}

// Accepted (submitted or updated) rows written after the snapshot was taken. A restore is destructive,
// so a non-zero count must be acknowledged explicitly instead of silently discarding newer work.
// Distinguishes confirmed ENOENT absence from unavailable/unreadable files and compares epoch milliseconds.
export function countNewerAcceptedRows(databaseFile, pharmacyId, sinceIso, kind = 'clinical', { fsOps = fs } = {}) {
  if (typeof databaseFile !== 'string' || !databaseFile) throw new Error('restore-target-invalid');
  if (!probePathPresence(databaseFile, 'restore-newer-row-check', fsOps)) return 0;
  const sinceMs = typeof sinceIso === 'string' ? Date.parse(sinceIso) : NaN;
  if (!Number.isFinite(sinceMs)) {
    throw new Error('restore-snapshot-timestamp-invalid');
  }
  let tempCopy = null;
  let db = null;
  try {
    tempCopy = copyDatabaseSetToTemp(databaseFile, '.restore-count', { allowMissing: false, fsOps });
    db = new DatabaseSync(tempCopy.tempDb);
    db.exec('PRAGMA busy_timeout = 5000');
    const tableName = kind === 'intake' ? 'intake_cases' : 'consultations';
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName);
    if (!table) throw new Error('restore-schema-incompatible');
    const rows = kind === 'intake'
      ? db.prepare('SELECT updated_at AS ts FROM intake_cases WHERE pharmacy_id = ?').all(pharmacyId)
      : db.prepare('SELECT COALESCE(submitted_at, updated_at) AS ts FROM consultations WHERE pharmacy_id = ?').all(pharmacyId);
    let newer = 0;
    for (const row of rows) {
      const rowMs = typeof row.ts === 'string' ? Date.parse(row.ts) : NaN;
      if (!Number.isFinite(rowMs)) throw new Error('restore-database-timestamp-invalid');
      if (rowMs > sinceMs) newer += 1;
    }
    return newer;
  } catch (error) {
    const failure = new Error(`restore-newer-row-check-failed: ${error?.message || 'inspection-failed'}`);
    failure.code = 'restore-newer-row-check-failed';
    failure.cause = error;
    throw failure;
  } finally {
    try { db?.close(); } catch { /* already closed */ }
    tempCopy?.cleanup();
  }
}

function pairMismatch(reason) {
  const error = new Error(`restore-pair-mismatch:${reason}`);
  error.code = 'restore-pair-mismatch';
  return error;
}

const MIN_RECEIPT_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Verify a clinical and intake SQLite pair belong to the same pharmacy and have no committed intake
 * receipt, submitted intake case, active tracking link, or live case provenance pointing to a
 * missing or mismatched record (or mismatched payload fingerprint) across the pair.
 */
export function verifyDatabasePair({
  clinicalDb,
  intakeDb,
  pharmacyId,
  intakeCreatedAt = null,
  intakeCaptureVerified = false,
  receiptRetentionMs = MIN_RECEIPT_RETENTION_MS,
}) {
  if (!clinicalDb || !intakeDb) return { ok: true, checkedLinks: 0 };
  if (!fs.existsSync(clinicalDb)) throw pairMismatch('clinical-missing');
  if (!fs.existsSync(intakeDb)) throw pairMismatch('intake-missing');
  verifyDatabase(clinicalDb, pharmacyId, 'clinical');
  verifyDatabase(intakeDb, pharmacyId, 'intake');

  let clinical = null;
  let intake = null;
  try {
    clinical = new DatabaseSync(clinicalDb);
    intake = new DatabaseSync(intakeDb);
    clinical.exec('PRAGMA busy_timeout = 5000');
    intake.exec('PRAGMA busy_timeout = 5000');
    const getConsultation = clinical.prepare(
      'SELECT id, pharmacy_id, submission_id, submission_hash, intake_case_id FROM consultations WHERE id = ?',
    );
    const getConsultationBySubmission = clinical.prepare(
      'SELECT id, pharmacy_id, submission_id, submission_hash, intake_case_id FROM consultations WHERE submission_id = ?',
    );
    const submissions = intake.prepare(
      'SELECT case_id, pharmacy_id, submission_id, payload_hash, state, consultation_id FROM intake_submissions',
    ).all();
    const submissionByCase = new Map();
    const submissionById = new Map();
    let checkedLinks = 0;

    for (const sub of submissions) {
      submissionByCase.set(sub.case_id, sub);
      if (sub.submission_id) submissionById.set(sub.submission_id, sub);
      if (sub.pharmacy_id !== pharmacyId) throw pairMismatch('submission-pharmacy-mismatch');
      if (sub.state === 'committed' || sub.consultation_id) {
        if (!sub.consultation_id) throw pairMismatch('missing-consultation-id');
        const row = getConsultation.get(sub.consultation_id);
        if (!row || row.pharmacy_id !== pharmacyId) {
          throw pairMismatch('missing-consultation');
        }
        if (row.submission_id && sub.submission_id && row.submission_id !== sub.submission_id) {
          throw pairMismatch('submission-id-mismatch');
        }
        if (row.intake_case_id && row.intake_case_id !== sub.case_id) {
          throw pairMismatch('case-id-mismatch');
        }
        if ((row.submission_hash != null || row.submission_id != null) && row.submission_hash !== sub.payload_hash) {
          throw pairMismatch('submission-hash-mismatch');
        }
        checkedLinks += 1;
      } else if (sub.submission_id) {
        const existing = getConsultationBySubmission.get(sub.submission_id);
        if (existing) {
          if (existing.pharmacy_id !== pharmacyId) throw pairMismatch('submission-pharmacy-mismatch');
          if (existing.intake_case_id && existing.intake_case_id !== sub.case_id) {
            throw pairMismatch('case-id-mismatch');
          }
          if ((existing.submission_hash != null || existing.submission_id != null)
            && existing.submission_hash !== sub.payload_hash) {
            throw pairMismatch('submission-hash-mismatch');
          }
          checkedLinks += 1;
        }
      }
    }

    const submittedCases = intake.prepare(
      "SELECT id, pharmacy_id FROM intake_cases WHERE status = 'submitted'",
    ).all();
    for (const c of submittedCases) {
      if (c.pharmacy_id !== pharmacyId) throw pairMismatch('case-pharmacy-mismatch');
      const sub = submissionByCase.get(c.id);
      if (!sub || sub.state !== 'committed' || !sub.consultation_id) {
        throw pairMismatch('submitted-case-missing-receipt');
      }
      const row = getConsultation.get(sub.consultation_id);
      if (!row || row.pharmacy_id !== pharmacyId) {
        throw pairMismatch('submitted-case-missing-consultation');
      }
    }

    const activeTracking = intake.prepare(
      'SELECT id, case_id, pharmacy_id FROM intake_tracking WHERE revoked_at IS NULL',
    ).all();
    const getIntakeCase = intake.prepare('SELECT id, pharmacy_id, status FROM intake_cases WHERE id = ?');
    for (const link of activeTracking) {
      if (link.pharmacy_id !== pharmacyId) throw pairMismatch('tracking-pharmacy-mismatch');
      const c = getIntakeCase.get(link.case_id);
      const sub = submissionByCase.get(link.case_id);
      if (!c || c.pharmacy_id !== pharmacyId || !sub || sub.state !== 'committed' || !sub.consultation_id) {
        throw pairMismatch('tracking-missing-submission');
      }
      const row = getConsultation.get(sub.consultation_id);
      if (!row || row.pharmacy_id !== pharmacyId) {
        throw pairMismatch('tracking-missing-consultation');
      }
      checkedLinks += 1;
    }

    const getPurgeEvent = intake.prepare(
      "SELECT id, at, pharmacy_id, meta_json FROM intake_events WHERE kind = 'intake-purged-committed' AND case_id = ?",
    );
    const clinicalLinked = clinical.prepare(
      'SELECT id, submission_id, submission_hash, intake_case_id, COALESCE(submitted_at, created_at) AS event_at FROM consultations WHERE pharmacy_id = ? AND (intake_case_id IS NOT NULL OR submission_id IS NOT NULL)',
    ).all(pharmacyId);
    const intakeCreatedMs = typeof intakeCreatedAt === 'string' ? Date.parse(intakeCreatedAt) : NaN;
    for (const row of clinicalLinked) {
      if (row.intake_case_id) {
        const intakeCase = getIntakeCase.get(row.intake_case_id);
        if (intakeCase) {
          if (intakeCase.pharmacy_id !== pharmacyId) throw pairMismatch('case-pharmacy-mismatch');
          const sub = submissionByCase.get(row.intake_case_id);
          if (!sub) throw pairMismatch('clinical-intake-diverged');
          if (row.submission_id && sub.submission_id && row.submission_id !== sub.submission_id) {
            throw pairMismatch('submission-id-mismatch');
          }
          if ((row.submission_hash != null || row.submission_id != null) && sub.payload_hash !== row.submission_hash) {
            throw pairMismatch('submission-hash-mismatch');
          }
          const committedMatch = sub.state === 'committed' && sub.consultation_id === row.id;
          const committingMatch = sub.state === 'committing' && row.submission_id && sub.submission_id === row.submission_id;
          if (!committedMatch && !committingMatch) {
            throw pairMismatch('clinical-intake-diverged');
          }
        } else {
          const eventMs = typeof row.event_at === 'string' ? Date.parse(row.event_at) : NaN;
          if (!Number.isFinite(eventMs)) {
            throw pairMismatch('clinical-timestamp-invalid');
          }
          if (!intakeCaptureVerified || !Number.isFinite(intakeCreatedMs)) {
            throw pairMismatch('intake-capture-time-unverified');
          }
          if (eventMs > intakeCreatedMs) {
            throw pairMismatch('clinical-ahead-of-intake-snapshot');
          }
          const purgeEvent = getPurgeEvent.get(row.intake_case_id);
          if (!purgeEvent) {
            if (intakeCreatedMs - eventMs < MIN_RECEIPT_RETENTION_MS) {
              throw pairMismatch('intake-missing-recent-receipt');
            }
            throw pairMismatch('intake-missing-purge-evidence');
          }
          if (purgeEvent.pharmacy_id !== pharmacyId) {
            throw pairMismatch('intake-invalid-purge-evidence');
          }
          let purgeMeta = null;
          try {
            purgeMeta = JSON.parse(String(purgeEvent.meta_json ?? '{}'));
          } catch {
            purgeMeta = null;
          }
          if (!purgeMeta || purgeMeta.consultationId !== row.id) {
            throw pairMismatch('intake-invalid-purge-evidence');
          }
          if (row.submission_id && purgeMeta.submissionId && purgeMeta.submissionId !== row.submission_id) {
            throw pairMismatch('intake-invalid-purge-evidence');
          }
          const purgedMs = typeof (purgeMeta.purgedAt ?? purgeEvent.at) === 'string'
            ? Date.parse(purgeMeta.purgedAt ?? purgeEvent.at)
            : NaN;
          const receiptUpdatedMs = typeof purgeMeta.receiptUpdatedAt === 'string'
            ? Date.parse(purgeMeta.receiptUpdatedAt)
            : NaN;
          const purgeRetentionMs = Number(purgeMeta.receiptRetentionMs);
          if (!Number.isFinite(purgedMs)
            || purgedMs > intakeCreatedMs
            || !Number.isFinite(receiptUpdatedMs)
            || receiptUpdatedMs < eventMs
            || receiptUpdatedMs > purgedMs
            || !Number.isFinite(purgeRetentionMs)
            || purgeRetentionMs < MIN_RECEIPT_RETENTION_MS
            || (purgedMs - receiptUpdatedMs) < purgeRetentionMs) {
            throw pairMismatch('intake-invalid-purge-evidence');
          }
        }
      }
      if (row.submission_id && submissionById.has(row.submission_id)) {
        const sub = submissionById.get(row.submission_id);
        if (sub.consultation_id && sub.consultation_id !== row.id) {
          throw pairMismatch('submission-target-mismatch');
        }
        if ((row.submission_hash != null || row.submission_id != null) && sub.payload_hash !== row.submission_hash) {
          throw pairMismatch('submission-hash-mismatch');
        }
      }
    }

    return { ok: true, checkedLinks };
  } finally {
    try { intake?.close(); } catch { /* already closed */ }
    try { clinical?.close(); } catch { /* already closed */ }
  }
}

/**
 * Decrypt, integrity-check and tenant-check one snapshot without touching the live database. Both the
 * clinical and the intake snapshot must pass this before either is restored.
 */
export function preflightSnapshot({
  snapshot, key, pharmacyId, databaseFile, kind = 'clinical', allowRecoveryRetry = false,
}) {
  if (typeof databaseFile !== 'string' || !path.isAbsolute(databaseFile)) throw new Error('restore-target-invalid');
  const normalizedDb = assertSafeRawPath(databaseFile, 'restore-target');
  assertDatabaseSetIntact(normalizedDb, 'restore-target', { allowRecoveryRetry });
  const databaseExists = probePathPresence(normalizedDb, 'restore-target');
  assertWindowsProtectedPaths([
    { target: path.dirname(normalizedDb), field: 'restore-dir', kind: 'dir', access: 'write', mustExist: false },
    { target: normalizedDb, field: 'restore-target', kind: 'file', access: 'write', mustExist: databaseExists },
  ]);
  const bytes = decryptSnapshot(key, pharmacyId, snapshot);
  const targetDir = ensureProtectedDirectory(path.dirname(normalizedDb), 'restore-dir');
  const temporary = path.join(targetDir, `.restore-check-${process.pid}-${randomBytes(6).toString('hex')}.sqlite`);
  fs.writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
  try {
    if (!isWindows()) fs.chmodSync(temporary, 0o600);
    assertPrivateFileAccess(temporary, { field: 'restore-target', access: 'write' });
    const verified = verifyDatabase(temporary, pharmacyId, kind);
    const captureVerified = isSnapshotCaptureVerified(snapshot);
    const captureUnverified = !captureVerified && databaseExists;
    const newerAccepted = !databaseExists
      ? 0
      : (captureVerified
        ? countNewerAcceptedRows(normalizedDb, pharmacyId, snapshot.createdAt, kind)
        : countNewerAcceptedRows(normalizedDb, pharmacyId, '1970-01-01T00:00:00.000Z', kind));
    return {
      ok: true,
      verified,
      bytes: bytes.length,
      newerAccepted,
      captureVerified,
      captureUnverified,
      databaseExists,
      kind,
    };
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* already gone */ }
  }
}

function preflightRestoredPair({
  clinicalSnapshot,
  intakeSnapshot = null,
  key,
  pharmacyId,
  clinicalDb,
  intakeDb,
  now = () => new Date(),
  receiptRetentionMs = MIN_RECEIPT_RETENTION_MS,
}) {
  if (!intakeDb) return { ok: true, checkedLinks: 0 };
  if (!intakeSnapshot && !fs.existsSync(intakeDb)) return { ok: true, checkedLinks: 0 };
  const tempFiles = [];
  let intakeLiveCopy = null;
  const stageCandidate = (snapshot, targetDb, kind) => {
    const bytes = decryptSnapshot(key, pharmacyId, snapshot);
    const targetDir = ensureProtectedDirectory(path.dirname(targetDb), 'restore-dir');
    const temp = path.join(targetDir, `.restore-pair-${process.pid}-${randomBytes(6).toString('hex')}.sqlite`);
    fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    tempFiles.push(temp);
    if (!isWindows()) fs.chmodSync(temp, 0o600);
    assertPrivateFileAccess(temp, { field: 'restore-target', access: 'write' });
    verifyDatabase(temp, pharmacyId, kind);
    return temp;
  };
  try {
    const stagedClinical = stageCandidate(clinicalSnapshot, clinicalDb, 'clinical');
    let candidateIntake;
    let intakeCreatedAt;
    let intakeCaptureVerified;
    if (intakeSnapshot) {
      candidateIntake = stageCandidate(intakeSnapshot, intakeDb, 'intake');
      intakeCreatedAt = intakeSnapshot.createdAt ?? null;
      intakeCaptureVerified = isSnapshotCaptureVerified(intakeSnapshot);
    } else {
      // Capture the boundary strictly before copying live files so post-copy writes cannot alias under it.
      intakeCreatedAt = now().toISOString();
      intakeCaptureVerified = true;
      // Inspect a protected temp copy of the full live intake set so preflight never mutates WAL/SHM.
      intakeLiveCopy = copyDatabaseSetToTemp(intakeDb, '.restore-pair-live');
      candidateIntake = intakeLiveCopy.tempDb;
    }
    return verifyDatabasePair({
      clinicalDb: stagedClinical,
      intakeDb: candidateIntake,
      pharmacyId,
      intakeCreatedAt,
      intakeCaptureVerified,
      receiptRetentionMs,
    });
  } finally {
    intakeLiveCopy?.cleanup();
    for (const file of tempFiles) {
      try { fs.unlinkSync(file); } catch { /* already gone */ }
    }
  }
}

function probeDiskSuffixes(targetDb, prefix, fsOps = fs) {
  if (!prefix) return [];
  const base = path.join(path.dirname(targetDb), prefix);
  return ['', '-wal', '-shm'].filter((suffix) => fsOps.existsSync(`${base}${suffix}`));
}

function collectPreservedSets(targetDb, fsOps, ...candidates) {
  const byPrefix = new Map();
  const addEntry = (prefix, declaredSuffixes = [], requireDiskPresence = false) => {
    if (typeof prefix !== 'string' || !prefix) return;
    const diskSuffixes = probeDiskSuffixes(targetDb, prefix, fsOps);
    const normalizedDeclared = Array.isArray(declaredSuffixes) ? declaredSuffixes : [];
    const suffixes = diskSuffixes.length > 0
      ? diskSuffixes
      : (requireDiskPresence ? [] : normalizedDeclared);
    if (suffixes.length === 0) return;
    const prev = byPrefix.get(prefix);
    const mergedSuffixes = [...new Set([...(prev?.movedSuffixes ?? []), ...suffixes])];
    byPrefix.set(prefix, {
      originalSetPrefix: prefix,
      movedSuffixes: mergedSuffixes,
      ...(mergedSuffixes.includes('')
        ? { originalPreservedAs: path.join(path.dirname(targetDb), prefix) }
        : {}),
    });
  };

  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    const fromRecoveryRequired = item.status === 'recovery-required';
    if (Array.isArray(item.preservedSets)) {
      for (const entry of item.preservedSets) {
        addEntry(entry?.originalSetPrefix, entry?.movedSuffixes, false);
      }
    }
    if (item.priorRecovery) {
      addEntry(item.priorRecovery.originalSetPrefix, item.priorRecovery.movedSuffixes, !fromRecoveryRequired);
    }
    addEntry(item.originalSetPrefix, item.movedSuffixes, !fromRecoveryRequired);
    addEntry(item.pendingOriginalSetPrefix, [], true);
  }
  return [...byPrefix.values()];
}

function normalizePriorRecoveryMarker(targetDb, parsed, fsOps = fs) {
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.status !== 'recovery-required' && parsed.status !== 'restore-in-progress') return null;
  const sets = collectPreservedSets(targetDb, fsOps, parsed);
  if (parsed.status === 'restore-in-progress' && sets.length === 0) {
    // Interrupted before moving files aside or cleanly self-rolled-back with no backup files on disk.
    return null;
  }
  const primary = sets.at(-1) ?? null;
  return {
    status: 'recovery-required',
    failedStep: parsed.failedStep || (parsed.status === 'restore-in-progress' ? 'interrupted-restore' : 'restore-failed'),
    initialError: parsed.initialError || (parsed.status === 'restore-in-progress' ? 'restore-interrupted-before-completion' : 'restore-failed'),
    ...(parsed.rollbackError ? { rollbackError: parsed.rollbackError } : {}),
    ...(primary ? {
      originalSetPrefix: primary.originalSetPrefix,
      movedSuffixes: [...primary.movedSuffixes],
      ...(primary.originalPreservedAs ? { originalPreservedAs: primary.originalPreservedAs } : {}),
    } : {}),
    ...(sets.length ? { preservedSets: sets } : {}),
  };
}

/**
 * Atomically establish and verify the recovery indicator before moving any file, move the target
 * database and its WAL/SHM sidecars aside, install `temporary`, and run post-install verification.
 * Clears the indicator only after installation or complete rollback is verified; if rollback or
 * indicator clearing fails, keeps the recovery hold in place and throws a recovery-required error.
 */
export function replaceDatabaseWithRollback({
  targetDb, temporary, aside, verifyAfterReplace, fsOps = fs,
  holdToken = null, retainRecoveryMarker = false, priorRecovery = null,
}) {
  const markerFile = `${targetDb}${RECOVERY_MARKER_SUFFIX}`;
  const writeMarker = fsOps.writeMarker
    ?? ((file, content) => writePrivateFileAtomic(file, content, { field: 'restore-recovery' }));
  const normalizedPrior = normalizePriorRecoveryMarker(targetDb, priorRecovery, fsOps);
  const priorSets = normalizedPrior?.preservedSets ?? [];

  try {
    const preMovePayload = normalizedPrior
      ? {
        ...normalizedPrior,
        retryInProgress: true,
        ...(holdToken ? { holdToken } : {}),
        pendingOriginalSetPrefix: path.basename(aside),
        ...(priorSets.length ? { preservedSets: priorSets } : {}),
        retryStartedAt: new Date().toISOString(),
      }
      : {
        status: 'restore-in-progress',
        ...(holdToken ? { holdToken } : {}),
        originalSetPrefix: path.basename(aside),
        startedAt: new Date().toISOString(),
      };
    writeMarker(markerFile, `${JSON.stringify(preMovePayload, null, 2)}\n`);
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
      const currentMove = movedSuffixes.length
        ? {
          status: 'recovery-required',
          originalSetPrefix: path.basename(aside),
          movedSuffixes: [...movedSuffixes],
          ...(movedSuffixes.includes('') ? { originalPreservedAs: aside } : {}),
        }
        : null;
      const mergedSets = collectPreservedSets(targetDb, fsOps, normalizedPrior, currentMove);
      const primary = mergedSets.at(-1) ?? null;
      const preservedPrefix = primary?.originalSetPrefix ?? null;
      const preservedSuffixes = primary?.movedSuffixes ? [...primary.movedSuffixes] : [];
      const preservedAs = primary?.originalPreservedAs ?? null;
      const payloadObj = {
        status: 'recovery-required',
        failedStep,
        initialError: error?.message || 'restore-failed',
        rollbackError: rollbackError?.message || 'rollback-failed',
        ...(preservedPrefix ? { originalSetPrefix: preservedPrefix } : {}),
        movedSuffixes: preservedSuffixes,
        ...(preservedAs ? { originalPreservedAs: preservedAs } : {}),
        ...(mergedSets.length ? { preservedSets: mergedSets } : {}),
        ...(normalizedPrior && currentMove && normalizedPrior.originalSetPrefix && normalizedPrior.originalSetPrefix !== currentMove.originalSetPrefix
          ? {
            priorRecovery: {
              originalSetPrefix: normalizedPrior.originalSetPrefix,
              movedSuffixes: [...(normalizedPrior.movedSuffixes ?? [])],
              ...(normalizedPrior.originalPreservedAs ? { originalPreservedAs: normalizedPrior.originalPreservedAs } : {}),
            },
          }
          : {}),
        recordedAt: new Date().toISOString(),
      };
      const payload = `${JSON.stringify(payloadObj, null, 2)}\n`;
      try {
        // Pre-restore marker was already established before the first move; update it best-effort.
        writeMarker(markerFile, payload);
      } catch { /* pre-established marker remains on disk to block startup */ }
      const failure = new Error(`restore-rollback-failed-recovery-required: ${error?.message || 'restore-failed'}`);
      failure.code = 'restore-rollback-failed-recovery-required';
      failure.recoveryRequired = true;
      failure.failedStep = failedStep;
      failure.recoveryMarker = markerFile;
      failure.originalPreservedAs = preservedAs;
      failure.originalSetPrefix = preservedPrefix;
      failure.movedSuffixes = preservedSuffixes;
      failure.preservedSets = mergedSets;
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
  return {
    moved: movedSuffixes.includes(''),
    movedSuffixes: [...movedSuffixes],
    originalSetPrefix: movedSuffixes.length ? path.basename(aside) : null,
  };
}

/**
 * Restore the clinical database from one encrypted snapshot.
 * `confirm` must be exactly true; `isRunning` may be supplied to refuse a live restore.
 */
export function restoreDatabase({
  snapshot, key, pharmacyId, databaseFile, confirm = false, isRunning = () => false, now = () => new Date(),
  kind = 'clinical', holdToken = null, retainRecoveryMarker = false, allowRecoveryRetry = false, priorRecovery = null, fsOps = fs,
}) {
  if (confirm !== true) throw new Error('restore-unconfirmed');
  if (isRunning()) throw new Error('restore-connector-running');
  if (typeof databaseFile !== 'string' || !path.isAbsolute(databaseFile)) throw new Error('restore-target-invalid');
  const normalizedDb = assertSafeRawPath(databaseFile, 'restore-target');
  assertDatabaseSetIntact(normalizedDb, 'restore-target', { expectedHoldToken: holdToken, allowRecoveryRetry });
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
  const { moved, movedSuffixes, originalSetPrefix } = replaceDatabaseWithRollback({
    targetDb: safeTargetDb,
    temporary,
    aside,
    holdToken,
    retainRecoveryMarker,
    priorRecovery,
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
    originalSetPrefix: movedSuffixes.length ? originalSetPrefix : null,
    movedSuffixes,
    restoredAt: now().toISOString(),
  };
}

function readExistingMarker(markerFile, fsOps) {
  try {
    if (!fsOps.existsSync(markerFile)) return null;
    const raw = fsOps.readFileSync ? fsOps.readFileSync(markerFile, 'utf8') : fs.readFileSync(markerFile, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Run a coordinated connector restore across the clinical database, optional intake database, and
 * transport identity retirement under a shared upfront recovery hold kept until all stores verify
 * cleanly as a compatible pair and credentials retire cleanly.
 */
export function restoreConnector({
  config,
  clinicalSnapshot,
  intakeSnapshot = null,
  confirm = false,
  serviceStopped = false,
  ignoreLock = false,
  acceptNewer = false,
  retryRecovery = false,
  lockFile = null,
  isRunning = () => false,
  now = () => new Date(),
  fsOps = fs,
  restoreClinical = restoreDatabase,
  restoreIntake = restoreDatabase,
  retireIdentity = retireTransportIdentity,
  verifyPair = verifyDatabasePair,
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

  assertDatabaseSetIntact(clinicalDb, 'restore-target', { allowRecoveryRetry: retryRecovery });
  if (intakeDb) assertDatabaseSetIntact(intakeDb, 'restore-target', { allowRecoveryRetry: retryRecovery });
  if (intakeDb && !intakeSnapshot && !fsOps.existsSync(intakeDb)) {
    const intakeMarker = `${intakeDb}${RECOVERY_MARKER_SUFFIX}`;
    if (fsOps.existsSync(intakeMarker) || fsOps.existsSync(`${intakeDb}-wal`) || fsOps.existsSync(`${intakeDb}-shm`)) {
      throw new Error('intake-snapshot-required-for-intake-recovery');
    }
  }

  const receiptRetentionMs = Math.max(
    MIN_RECEIPT_RETENTION_MS,
    Number(config?.relay?.receiptRetentionDays ?? 1) * 24 * 60 * 60 * 1000,
  );
  const clinicalPre = preflightSnapshot({
    snapshot: clinicalSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
    databaseFile: clinicalDb, kind: 'clinical', allowRecoveryRetry: retryRecovery,
  });
  const intakePre = intakeSnapshot
    ? preflightSnapshot({
      snapshot: intakeSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
      databaseFile: intakeDb, kind: 'intake', allowRecoveryRetry: retryRecovery,
    })
    : null;
  preflightRestoredPair({
    clinicalSnapshot,
    intakeSnapshot,
    key: config.backupKey,
    pharmacyId: config.pharmacyId,
    clinicalDb,
    intakeDb,
    now,
    receiptRetentionMs,
  });
  const newerAccepted = clinicalPre.newerAccepted + (intakePre?.newerAccepted ?? 0);
  if ((clinicalPre.captureUnverified || intakePre?.captureUnverified) && !acceptNewer) {
    throw new Error('snapshot-capture-time-unverified:pass---accept-newer-to-overwrite-existing-database');
  }
  if (newerAccepted > 0 && !acceptNewer) {
    throw new Error(`active-database-has-newer-accepted-rows:${newerAccepted}:pass---accept-newer-to-discard-them`);
  }

  const holdTargets = [
    { kind: 'clinical', db: clinicalDb, markerFile: `${clinicalDb}${RECOVERY_MARKER_SUFFIX}` },
    ...(intakeDb && (intakeSnapshot || fsOps.existsSync(intakeDb) || fsOps.existsSync(`${intakeDb}${RECOVERY_MARKER_SUFFIX}`))
      ? [{ kind: 'intake', db: intakeDb, markerFile: `${intakeDb}${RECOVERY_MARKER_SUFFIX}` }]
      : []),
  ];
  const preExistingMarkers = new Set(
    holdTargets.filter((target) => fsOps.existsSync(target.markerFile)).map((target) => target.markerFile),
  );
  const preExistingRecovery = new Map();
  for (const target of holdTargets) {
    if (!preExistingMarkers.has(target.markerFile)) continue;
    try {
      const raw = fsOps.readFileSync ? fsOps.readFileSync(target.markerFile, 'utf8') : fs.readFileSync(target.markerFile, 'utf8');
      let parsed = null;
      try {
        const candidate = JSON.parse(raw);
        if (candidate && typeof candidate === 'object') parsed = candidate;
      } catch { /* retain raw text even if malformed JSON */ }
      const normalized = normalizePriorRecoveryMarker(target.db, parsed, fsOps);
      preExistingRecovery.set(target.markerFile, { raw, parsed, normalized });
    } catch { /* best effort; preExistingMarkers still tracks presence */ }
  }
  const holdToken = randomBytes(16).toString('hex');
  const writeMarker = fsOps.writeMarker
    ?? ((file, content) => writePrivateFileAtomic(file, content, { field: 'restore-recovery' }));
  const writtenMarkers = [];

  try {
    for (const target of holdTargets) {
      const priorNormalized = preExistingRecovery.get(target.markerFile)?.normalized;
      const holdPayload = priorNormalized
        ? {
          ...priorNormalized,
          retryInProgress: true,
          scope: intakeSnapshot ? 'two-store' : 'clinical-store',
          holdToken,
          pharmacyId: config.pharmacyId,
          stores: holdTargets.map((entry) => entry.kind),
          retryStartedAt: now().toISOString(),
        }
        : {
          status: 'restore-in-progress',
          scope: intakeSnapshot ? 'two-store' : 'clinical-store',
          holdToken,
          pharmacyId: config.pharmacyId,
          stores: holdTargets.map((entry) => entry.kind),
          startedAt: now().toISOString(),
        };
      writeMarker(target.markerFile, `${JSON.stringify(holdPayload, null, 2)}\n`);
      writtenMarkers.push(target.markerFile);
      if (!fsOps.existsSync(target.markerFile)) {
        throw new Error(`restore-recovery-marker-unverifiable:${target.kind}`);
      }
    }
  } catch (markerError) {
    for (const file of [...writtenMarkers].reverse()) {
      const priorEntry = preExistingRecovery.get(file);
      if (priorEntry) {
        try { writeMarker(file, priorEntry.raw); } catch { /* existing marker remains on disk */ }
        continue;
      }
      if (preExistingMarkers.has(file)) continue;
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
  let pairVerified = null;
  let clinicalChanged = false;
  let intakeChanged = false;
  let transportChanged = false;

  try {
    result = restoreClinical({
      snapshot: clinicalSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
      databaseFile: clinicalDb, confirm: true, now, kind: 'clinical',
      holdToken, retainRecoveryMarker: true, allowRecoveryRetry: retryRecovery,
      priorRecovery: preExistingRecovery.get(`${clinicalDb}${RECOVERY_MARKER_SUFFIX}`)?.normalized ?? null,
      fsOps,
    });
    clinicalChanged = true;

    if (intakeSnapshot) {
      intakeResult = restoreIntake({
        snapshot: intakeSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
        databaseFile: intakeDb, confirm: true, now, kind: 'intake',
        holdToken, retainRecoveryMarker: true, allowRecoveryRetry: retryRecovery,
        priorRecovery: preExistingRecovery.get(`${intakeDb}${RECOVERY_MARKER_SUFFIX}`)?.normalized ?? null,
        fsOps,
      });
      intakeChanged = true;
    }

    assertDatabaseSetIntact(clinicalDb, 'restore-target', { expectedHoldToken: holdToken });
    if (intakeDb && (intakeSnapshot || fsOps.existsSync(intakeDb))) {
      assertDatabaseSetIntact(intakeDb, 'restore-target', { expectedHoldToken: holdToken });
    }
    if (intakeDb && (intakeSnapshot || fsOps.existsSync(intakeDb))) {
      let liveIntakeCopy = null;
      try {
        const pairCaptureAt = intakeSnapshot ? (intakeSnapshot.createdAt ?? null) : now().toISOString();
        const pairCaptureVerified = intakeSnapshot ? isSnapshotCaptureVerified(intakeSnapshot) : true;
        const pairIntakeDb = intakeSnapshot
          ? intakeDb
          : (liveIntakeCopy = copyDatabaseSetToTemp(intakeDb, '.restore-pair-check'))?.tempDb;
        pairVerified = verifyPair({
          clinicalDb,
          intakeDb: pairIntakeDb ?? intakeDb,
          pharmacyId: config.pharmacyId,
          intakeCreatedAt: pairCaptureAt,
          intakeCaptureVerified: pairCaptureVerified,
          receiptRetentionMs,
        });
      } finally {
        liveIntakeCopy?.cleanup();
      }
    }

    retired = retireIdentity({ config, fsOps });
    transportChanged = Boolean(retired?.retired?.length);
    if (config?.relay && (fsOps.existsSync(config.relay.enrollmentFile) || fsOps.existsSync(config.relay.identityFile))) {
      throw new Error('transport-retire-incomplete');
    }
  } catch (stepError) {
    if (!retryRecovery && !preExistingMarkers.size && !clinicalChanged && !intakeChanged && !transportChanged && !stepError?.recoveryRequired) {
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
      : (intakeSnapshot && !intakeChanged
        ? 'intake-restore'
        : (!pairVerified && intakeDb && (intakeSnapshot || fsOps.existsSync(intakeDb)) ? 'pair-verification' : 'transport-retire'));

    const perStoreRecords = {};
    for (const target of holdTargets) {
      const existing = readExistingMarker(target.markerFile, fsOps);
      const priorEntry = preExistingRecovery.get(target.markerFile);
      const priorNormalized = priorEntry?.normalized ?? null;
      const storeResult = target.kind === 'clinical' ? result : intakeResult;
      const isFailingStore = (target.kind === 'clinical' && failedStep === 'clinical-restore')
        || (target.kind === 'intake' && failedStep === 'intake-restore');
      const existingNormalized = normalizePriorRecoveryMarker(target.db, existing, fsOps);
      const stepMove = (Array.isArray(storeResult?.movedSuffixes) && storeResult.movedSuffixes.length > 0)
        ? {
          status: 'recovery-required',
          originalSetPrefix: storeResult.originalSetPrefix,
          movedSuffixes: storeResult.movedSuffixes,
          ...(storeResult.originalPreservedAs ? { originalPreservedAs: storeResult.originalPreservedAs } : {}),
        }
        : (isFailingStore && Array.isArray(stepError?.movedSuffixes) && stepError.movedSuffixes.length > 0
          ? {
            status: 'recovery-required',
            originalSetPrefix: stepError.originalSetPrefix,
            movedSuffixes: stepError.movedSuffixes,
            ...(stepError.originalPreservedAs ? { originalPreservedAs: stepError.originalPreservedAs } : {}),
          }
          : null);
      const mergedSets = collectPreservedSets(target.db, fsOps, priorNormalized, existingNormalized, stepMove);
      const primarySet = mergedSets.at(-1) ?? null;
      const existingRecovery = existingNormalized ?? priorNormalized;
      const movedSuffixes = primarySet?.movedSuffixes ? [...primarySet.movedSuffixes] : [];
      const originalSetPrefix = primarySet?.originalSetPrefix ?? null;
      const originalPreservedAs = primarySet?.originalPreservedAs ?? null;
      const priorRecoveryMeta = (priorNormalized?.originalSetPrefix && originalSetPrefix && priorNormalized.originalSetPrefix !== originalSetPrefix)
        ? {
          originalSetPrefix: priorNormalized.originalSetPrefix,
          movedSuffixes: [...(priorNormalized.movedSuffixes ?? [])],
          ...(priorNormalized.originalPreservedAs ? { originalPreservedAs: priorNormalized.originalPreservedAs } : {}),
        }
        : (existing?.priorRecovery ?? priorNormalized?.priorRecovery ?? null);
      const payloadObj = {
        status: 'recovery-required',
        store: target.kind,
        scope: intakeSnapshot ? 'two-store' : 'clinical-store',
        failedStep: existingRecovery?.failedStep ? existingRecovery.failedStep : failedStep,
        outerFailedStep: failedStep,
        initialError: existingRecovery?.initialError || stepError?.message || 'restore-failed',
        ...(existingRecovery?.rollbackError ? { rollbackError: existingRecovery.rollbackError } : {}),
        ...(originalSetPrefix ? { originalSetPrefix } : {}),
        ...(movedSuffixes.length ? { movedSuffixes } : {}),
        ...(originalPreservedAs ? { originalPreservedAs } : {}),
        ...(mergedSets.length ? { preservedSets: mergedSets } : {}),
        ...(priorRecoveryMeta ? { priorRecovery: priorRecoveryMeta } : {}),
        ...(retryRecovery ? { lastRetryError: stepError?.message || 'restore-failed' } : {}),
        clinicalChanged,
        intakeChanged,
        transportChanged,
        clinicalOriginalPreservedAs: result?.originalPreservedAs
          ?? (failedStep === 'clinical-restore' ? (stepError?.originalPreservedAs ?? null) : null)
          ?? (target.kind === 'clinical' ? originalPreservedAs : null),
        intakeOriginalPreservedAs: intakeResult?.originalPreservedAs
          ?? (failedStep === 'intake-restore' ? (stepError?.originalPreservedAs ?? null) : null)
          ?? (target.kind === 'intake' ? originalPreservedAs : null),
        recordedAt: now().toISOString(),
      };
      perStoreRecords[target.kind] = payloadObj;
      try {
        writeMarker(target.markerFile, `${JSON.stringify(payloadObj, null, 2)}\n`);
      } catch { /* existing marker on disk remains in place to block startup */ }
    }

    const code = stepError?.code === 'restore-rollback-failed-recovery-required'
      ? 'restore-rollback-failed-recovery-required'
      : 'restore-recovery-required';
    const failure = new Error(`${code}: ${stepError?.message || 'restore-failed'}`);
    failure.code = code;
    failure.recoveryRequired = true;
    failure.failedStep = failedStep;
    failure.recoveryMarkers = holdTargets.map((entry) => entry.markerFile);
    failure.perStoreRecords = perStoreRecords;
    failure.clinicalOriginalPreservedAs = perStoreRecords.clinical?.originalPreservedAs ?? null;
    failure.intakeOriginalPreservedAs = perStoreRecords.intake?.originalPreservedAs ?? null;
    failure.cause = stepError;
    throw failure;
  }

  try {
    for (const target of [...holdTargets].reverse()) {
      if (fsOps.existsSync(target.markerFile)) fsOps.unlinkSync(target.markerFile);
      if (fsOps.existsSync(target.markerFile)) throw new Error('restore-recovery-marker-still-present');
    }
    if (fsOps.existsSync(`${clinicalDb}${RECOVERY_MARKER_SUFFIX}`)
      || (intakeDb && fsOps.existsSync(`${intakeDb}${RECOVERY_MARKER_SUFFIX}`))) {
      throw new Error('restore-recovery-marker-still-present');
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
