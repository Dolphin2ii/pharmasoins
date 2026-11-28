// G03/G04: a two-store restore must validate both snapshots before mutating either, and must not
// silently discard accepted rows written after the snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConsultationStore, RECOVERY_MARKER_SUFFIX } from '../clinical/consultation/store.mjs';
import { IntakeStore } from '../connector/intake-store.mjs';
import { validateConnectorConfig } from '../connector/config.mjs';
import { startConnector } from '../connector/server.mjs';
import { decryptSnapshot, encryptSnapshot, snapshotDatabase } from '../connector/snapshot.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import {
  countNewerAcceptedRows, preflightSnapshot, replaceDatabaseWithRollback, restoreConnector, restoreDatabase, verifyDatabasePair,
} from '../connector/restore.mjs';

const PHARMACY = 'pharmacie-restauration';

function tempDir() {
  return protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'restore-safety-')));
}

function removeDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
}

function buildClinical(file) {
  const store = new ConsultationStore(file);
  store.ensurePharmacy(PHARMACY, 'Pharmacie restauration');
  const accountId = randomUUID();
  const id = randomUUID();
  store.insertSystemAccount({
    id: accountId, emailNormalized: `restore+${accountId}@invalid.local`,
    passwordHash: `disabled:${'0'.repeat(64)}`, locale: 'fr', createdAt: '2026-01-01T00:00:00.000Z',
    disabledAt: '2026-01-01T00:00:00.000Z',
  });
  store.insertConsultation({
    id, accountId, locale: 'fr', publicAnswers: { reason: 'Question de restauration' },
    privateAnswers: { fullName: 'Patient Restauration' }, kind: 'consultation', channel: 'web',
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  store.db.prepare('UPDATE consultations SET pharmacy_id = ? WHERE id = ?').run(PHARMACY, id);
  store.close();
  return { id, accountId };
}

function snapshot(file, dir, key, pharmacyId = PHARMACY, now = () => new Date()) {
  const result = snapshotDatabase({
    databaseFile: file, targetDir: path.join(dir, 'snapshots'),
    stagingDir: path.join(dir, 'staging'), key, pharmacyId, now,
  });
  return { ...result, envelope: JSON.parse(fs.readFileSync(path.join(dir, 'snapshots', result.filename), 'utf8')) };
}

test('both snapshots are pre-validated before either database is replaced', () => {
  const dir = tempDir();
  const key = randomBytes(32);
  try {
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const clinicalFile = path.join(dataDir, 'clinical.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    buildClinical(clinicalFile);
    const intakeStore = new IntakeStore(intakeFile);
    intakeStore.insertCase({
      id: randomUUID(), pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
      createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-02T00:00:00.000Z',
    });
    intakeStore.close();

    const clinicalSnapshot = snapshot(clinicalFile, dir, key);
    const intakeSnapshot = snapshot(intakeFile, path.join(dir, 'intake-snap'), key);

    const clinicalPre = preflightSnapshot({
      snapshot: clinicalSnapshot.envelope, key, pharmacyId: PHARMACY, databaseFile: clinicalFile,
    });
    assert.equal(clinicalPre.ok, true);
    assert.equal(clinicalPre.verified.integrity, 'ok');
    const intakePre = preflightSnapshot({
      snapshot: intakeSnapshot.envelope, key, pharmacyId: PHARMACY, databaseFile: intakeFile, kind: 'intake',
    });
    assert.equal(intakePre.ok, true);

    // A tampered intake snapshot refuses before the clinical database is touched.
    const tampered = { ...intakeSnapshot.envelope, data: Buffer.from('tampered').toString('base64') };
    assert.throws(() => preflightSnapshot({
      snapshot: tampered, key, pharmacyId: PHARMACY, databaseFile: intakeFile, kind: 'intake',
    }));
    const before = fs.readFileSync(clinicalFile);
    const live = new ConsultationStore(clinicalFile);
    const countBefore = live.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n;
    live.close();
    // Same bytes and rows: the failed intake preflight never triggered a clinical restore.
    assert.deepEqual(fs.readFileSync(clinicalFile), before);
    assert.equal(countBefore, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a preflight reports accepted rows newer than the snapshot before any restore', () => {
  const dir = tempDir();
  const key = randomBytes(32);
  try {
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const clinicalFile = path.join(dataDir, 'clinical.sqlite');
    const { id, accountId } = buildClinical(clinicalFile);
    const snap = snapshot(clinicalFile, dir, key);
    assert.equal(preflightSnapshot({
      snapshot: snap.envelope, key, pharmacyId: PHARMACY, databaseFile: clinicalFile,
    }).newerAccepted, 0);

    const later = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const store = new ConsultationStore(clinicalFile);
    const laterId = randomUUID();
    store.insertConsultation({
      id: laterId, accountId, locale: 'fr', publicAnswers: { reason: 'Plus récent' },
      privateAnswers: { fullName: 'Patient Plus Récent' }, kind: 'consultation', channel: 'web',
      createdAt: later,
    });
    store.db.prepare(`UPDATE consultations SET pharmacy_id = ?, status = 'submitted',
      submitted_at = ?, updated_at = ? WHERE id = ?`).run(PHARMACY, later, later, laterId);
    store.close();

    const pre = preflightSnapshot({
      snapshot: snap.envelope, key, pharmacyId: PHARMACY, databaseFile: clinicalFile,
    });
    assert.equal(pre.newerAccepted, 1);
    // The restore itself still requires an explicit confirmation flag as a second guard.
    assert.throws(() => restoreDatabase({
      snapshot: snap.envelope, key, pharmacyId: PHARMACY, databaseFile: clinicalFile, confirm: false,
    }), /restore-unconfirmed/);
    assert.ok(id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('atomic restore rollback restores original database and WAL/SHM sidecars on post-install verification failure', () => {
  const dir = tempDir();
  try {
    const dataDir = protectTestDirectory(path.join(dir, 'data'));
    const targetDb = path.join(dataDir, 'consultation.sqlite');
    const originalDb = Buffer.from('original-db-bytes');
    const originalWal = Buffer.from('original-wal-bytes');
    const originalShm = Buffer.from('original-shm-bytes');
    const stagedBytes = Buffer.from('staged-replacement-bytes');
    fs.writeFileSync(targetDb, originalDb, { mode: 0o600 });
    fs.writeFileSync(`${targetDb}-wal`, originalWal, { mode: 0o600 });
    fs.writeFileSync(`${targetDb}-shm`, originalShm, { mode: 0o600 });

    const temporary = path.join(dataDir, '.restore-staged.sqlite');
    const aside = `${targetDb}.pre-restore-test`;
    fs.writeFileSync(temporary, stagedBytes, { mode: 0o600 });

    assert.throws(() => replaceDatabaseWithRollback({
      targetDb,
      temporary,
      aside,
      verifyAfterReplace: (installed) => {
        assert.deepEqual(fs.readFileSync(installed), stagedBytes);
        throw new Error('restore-target-acl-too-open');
      },
    }), /restore-target-acl-too-open/);

    assert.deepEqual(fs.readFileSync(targetDb), originalDb);
    assert.deepEqual(fs.readFileSync(`${targetDb}-wal`), originalWal);
    assert.deepEqual(fs.readFileSync(`${targetDb}-shm`), originalShm);
    assert.equal(fs.existsSync(aside), false);
    assert.equal(fs.existsSync(`${aside}-wal`), false);
    assert.equal(fs.existsSync(`${aside}-shm`), false);
    assert.equal(fs.existsSync(temporary), false);

    // When no prior database existed, a failed post-install check leaves no active replacement file.
    const emptyTarget = path.join(dataDir, 'fresh.sqlite');
    const emptyTemp = path.join(dataDir, '.restore-empty.sqlite');
    fs.writeFileSync(emptyTemp, stagedBytes, { mode: 0o600 });
    assert.throws(() => replaceDatabaseWithRollback({
      targetDb: emptyTarget,
      temporary: emptyTemp,
      aside: `${emptyTarget}.pre-restore-test`,
      verifyAfterReplace: () => { throw new Error('restore-target-acl-too-open'); },
    }), /restore-target-acl-too-open/);
    assert.equal(fs.existsSync(emptyTarget), false);
    assert.equal(fs.existsSync(emptyTemp), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollback I/O failure keeps original DB and sidecars together, flags recovery required, and blocks startup', async () => {
  const dir = tempDir();
  try {
    const dataDir = protectTestDirectory(path.join(dir, 'data'));
    const backupDir = protectTestDirectory(path.join(dir, 'backups'));
    const sessionKeyFile = path.join(dir, 'session.key');
    const backupKeyFile = path.join(dir, 'backup.key');
    const staffAccountsFile = path.join(dir, 'staff.json');
    fs.writeFileSync(sessionKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });

    const originalDb = Buffer.from('original-db-intact');
    const originalWal = Buffer.from('original-wal-intact');
    const originalShm = Buffer.from('original-shm-intact');
    const replacementDb = Buffer.from('unverified-replacement-bytes');

    // Case 1: unlinking the replacement DB fails -> NEVER attach original -wal/-shm onto replacement DB.
    const targetDb = path.join(dataDir, 'consultation.sqlite');
    fs.writeFileSync(targetDb, originalDb, { mode: 0o600 });
    fs.writeFileSync(`${targetDb}-wal`, originalWal, { mode: 0o600 });
    fs.writeFileSync(`${targetDb}-shm`, originalShm, { mode: 0o600 });
    const temp1 = path.join(dataDir, '.restore-staged-1.sqlite');
    const aside1 = `${targetDb}.pre-restore-1`;
    fs.writeFileSync(temp1, replacementDb, { mode: 0o600 });

    const failUnlinkFs = {
      existsSync: (p) => fs.existsSync(p),
      renameSync: (a, b) => fs.renameSync(a, b),
      unlinkSync: (p) => {
        if (p === targetDb) throw new Error('EPERM: unlink-blocked');
        return fs.unlinkSync(p);
      },
    };
    assert.throws(() => replaceDatabaseWithRollback({
      targetDb,
      temporary: temp1,
      aside: aside1,
      verifyAfterReplace: () => { throw new Error('restore-target-acl-too-open'); },
      fsOps: failUnlinkFs,
    }), (err) => err.code === 'restore-rollback-failed-recovery-required' && err.recoveryRequired === true);

    assert.deepEqual(fs.readFileSync(targetDb), replacementDb);
    assert.equal(fs.existsSync(`${targetDb}-wal`), false, 'original WAL must never attach to unremoved replacement DB');
    assert.equal(fs.existsSync(`${targetDb}-shm`), false, 'original SHM must never attach to unremoved replacement DB');
    assert.deepEqual(fs.readFileSync(aside1), originalDb);
    assert.deepEqual(fs.readFileSync(`${aside1}-wal`), originalWal);
    assert.deepEqual(fs.readFileSync(`${aside1}-shm`), originalShm);
    assert.equal(fs.existsSync(`${targetDb}${RECOVERY_MARKER_SUFFIX}`), true);

    // Every config/startup/store/restore path refuses while recovery-required marker exists.
    assert.throws(() => new ConsultationStore(targetDb), /store-restore-recovery-required/);
    assert.throws(() => new IntakeStore(targetDb), /intake-database-restore-recovery-required/);
    const cfgPayload = {
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      publicOrigin: 'https://pharmacie.example',
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
    };
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);
    await assert.rejects(() => startConnector({ databaseFile: targetDb }), /database-file-restore-recovery-required/);
    assert.throws(() => preflightSnapshot({
      snapshot: {}, key: randomBytes(32), pharmacyId: PHARMACY, databaseFile: targetDb,
    }), /restore-target-restore-recovery-required/);
    assert.throws(() => restoreDatabase({
      snapshot: {}, key: randomBytes(32), pharmacyId: PHARMACY, databaseFile: targetDb, confirm: true,
    }), /restore-target-restore-recovery-required/);

    // Case 2: unlinking replacement succeeds, restoring original DB succeeds, then restoring -wal fails ->
    // re-parks original DB back to aside so the full original set stays together.
    fs.unlinkSync(`${targetDb}${RECOVERY_MARKER_SUFFIX}`);
    fs.unlinkSync(targetDb);
    fs.renameSync(aside1, targetDb);
    fs.renameSync(`${aside1}-wal`, `${targetDb}-wal`);
    fs.renameSync(`${aside1}-shm`, `${targetDb}-shm`);
    const temp2 = path.join(dataDir, '.restore-staged-2.sqlite');
    const aside2 = `${targetDb}.pre-restore-2`;
    fs.writeFileSync(temp2, replacementDb, { mode: 0o600 });

    const failWalRestoreFs = {
      existsSync: (p) => fs.existsSync(p),
      unlinkSync: (p) => fs.unlinkSync(p),
      renameSync: (a, b) => {
        if (a === `${aside2}-wal` && b === `${targetDb}-wal`) throw new Error('EIO: wal-restore-blocked');
        return fs.renameSync(a, b);
      },
    };
    assert.throws(() => replaceDatabaseWithRollback({
      targetDb,
      temporary: temp2,
      aside: aside2,
      verifyAfterReplace: () => { throw new Error('restore-target-acl-too-open'); },
      fsOps: failWalRestoreFs,
    }), (err) => err.code === 'restore-rollback-failed-recovery-required' && err.recoveryRequired === true);

    assert.equal(fs.existsSync(targetDb), false, 're-parked original DB must not sit without its WAL');
    assert.equal(fs.existsSync(`${targetDb}-wal`), false);
    assert.equal(fs.existsSync(`${targetDb}-shm`), false);
    assert.deepEqual(fs.readFileSync(aside2), originalDb);
    assert.deepEqual(fs.readFileSync(`${aside2}-wal`), originalWal);
    assert.deepEqual(fs.readFileSync(`${aside2}-shm`), originalShm);
    assert.equal(fs.existsSync(`${targetDb}${RECOVERY_MARKER_SUFFIX}`), true);

    // Case 3: even without recovery marker, orphaned WAL/SHM without primary DB blocks startup.
    fs.unlinkSync(`${targetDb}${RECOVERY_MARKER_SUFFIX}`);
    fs.renameSync(`${aside2}-wal`, `${targetDb}-wal`);
    assert.throws(() => new ConsultationStore(targetDb), /store-incomplete-sidecar-set/);
    assert.throws(() => new IntakeStore(targetDb), /intake-database-incomplete-sidecar-set/);
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-incomplete-sidecar-set/);
    await assert.rejects(() => startConnector({ databaseFile: targetDb }), /database-file-incomplete-sidecar-set/);

    // Case 4: unavailable pre-move marker refuses before touching original DB or sidecars.
    fs.renameSync(`${targetDb}-wal`, `${aside2}-wal`);
    fs.renameSync(aside2, targetDb);
    fs.renameSync(`${aside2}-wal`, `${targetDb}-wal`);
    fs.renameSync(`${aside2}-shm`, `${targetDb}-shm`);
    const temp3 = path.join(dataDir, '.restore-staged-3.sqlite');
    const aside3 = `${targetDb}.pre-restore-3`;
    fs.writeFileSync(temp3, replacementDb, { mode: 0o600 });
    assert.throws(() => replaceDatabaseWithRollback({
      targetDb,
      temporary: temp3,
      aside: aside3,
      verifyAfterReplace: () => {},
      fsOps: {
        existsSync: (p) => fs.existsSync(p),
        renameSync: (a, b) => fs.renameSync(a, b),
        unlinkSync: (p) => fs.unlinkSync(p),
        writeMarker: () => { throw new Error('EACCES: marker-unwritable'); },
      },
    }), /restore-recovery-marker-unavailable/);
    assert.deepEqual(fs.readFileSync(targetDb), originalDb);
    assert.deepEqual(fs.readFileSync(`${targetDb}-wal`), originalWal);
    assert.deepEqual(fs.readFileSync(`${targetDb}-shm`), originalShm);
    assert.equal(fs.existsSync(aside3), false);
    assert.equal(fs.existsSync(temp3), false);

    // Case 5: post-failure marker update fails while unlink fails -> pre-established marker still blocks startup.
    const temp4 = path.join(dataDir, '.restore-staged-4.sqlite');
    const aside4 = `${targetDb}.pre-restore-4`;
    fs.writeFileSync(temp4, replacementDb, { mode: 0o600 });
    let markerWrites = 0;
    assert.throws(() => replaceDatabaseWithRollback({
      targetDb,
      temporary: temp4,
      aside: aside4,
      verifyAfterReplace: () => { throw new Error('restore-target-acl-too-open'); },
      fsOps: {
        existsSync: (p) => fs.existsSync(p),
        renameSync: (a, b) => fs.renameSync(a, b),
        unlinkSync: (p) => {
          if (p === targetDb) throw new Error('EPERM: unlink-blocked');
          return fs.unlinkSync(p);
        },
        writeMarker: (file, content) => {
          markerWrites += 1;
          if (markerWrites > 1) throw new Error('EIO: post-failure-marker-update-blocked');
          fs.writeFileSync(file, content, { mode: 0o600 });
        },
      },
    }), (err) => err.code === 'restore-rollback-failed-recovery-required' && err.recoveryRequired === true);
    assert.equal(markerWrites, 2);
    assert.equal(fs.existsSync(`${targetDb}${RECOVERY_MARKER_SUFFIX}`), true);
    assert.deepEqual(fs.readFileSync(targetDb), replacementDb);
    assert.equal(fs.existsSync(`${targetDb}-wal`), false);
    assert.deepEqual(fs.readFileSync(aside4), originalDb);
    assert.throws(() => new ConsultationStore(targetDb), /store-restore-recovery-required/);
    assert.throws(() => new IntakeStore(targetDb), /intake-database-restore-recovery-required/);
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);
    await assert.rejects(() => startConnector({ databaseFile: targetDb }), /database-file-restore-recovery-required/);

    // Case 6: mid-restore interruption after pre-move marker leaves startup blocked until recovery.
    fs.unlinkSync(`${targetDb}${RECOVERY_MARKER_SUFFIX}`);
    fs.unlinkSync(targetDb);
    fs.renameSync(aside4, targetDb);
    fs.renameSync(`${aside4}-wal`, `${targetDb}-wal`);
    fs.renameSync(`${aside4}-shm`, `${targetDb}-shm`);
    const aside5 = `${targetDb}.pre-restore-5`;
    fs.writeFileSync(`${targetDb}${RECOVERY_MARKER_SUFFIX}`, JSON.stringify({ status: 'restore-in-progress' }), { mode: 0o600 });
    fs.renameSync(targetDb, aside5);
    fs.renameSync(`${targetDb}-wal`, `${aside5}-wal`);
    fs.renameSync(`${targetDb}-shm`, `${aside5}-shm`);
    fs.writeFileSync(targetDb, replacementDb, { mode: 0o600 });
    assert.throws(() => new ConsultationStore(targetDb), /store-restore-recovery-required/);
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);
    await assert.rejects(() => startConnector({ databaseFile: targetDb }), /database-file-restore-recovery-required/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two-store restore holds shared recovery markers across clinical, intake and credential retirement', async () => {
  const dir = tempDir();
  try {
    const dataDir = path.join(dir, 'data');
    const backupDir = path.join(dir, 'backups');
    const stagingDir = path.join(dataDir, '.snapshot-staging');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 'session.key');
    const backupKeyFile = path.join(dir, 'backup.key');
    const staffAccountsFile = path.join(dir, 'staff.json');
    const identityFile = path.join(dataDir, 'connector-identity.json');
    const enrollmentFile = path.join(dataDir, 'relay-credentials.json');
    fs.writeFileSync(sessionKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    buildClinical(clinicalFile);
    const intakeStore = new IntakeStore(intakeFile);
    const initialCaseId = randomUUID();
    intakeStore.insertCase({
      id: initialCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
      createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-02T00:00:00.000Z',
    });
    intakeStore.close();

    const cfgPayload = {
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
      relay: {
        origin: 'https://relay.pharmasoins.example',
        identityFile,
        enrollmentFile,
        intakeDatabaseFile: intakeFile,
        trackingTtlMs: 86_400_000,
      },
    };
    const configFile = path.join(dir, 'config.json');
    fs.writeFileSync(configFile, JSON.stringify(cfgPayload, null, 2), { mode: 0o600 });
    const config = validateConnectorConfig(cfgPayload);

    const clinicalSnap = snapshot(clinicalFile, path.join(dir, 'snap-c'), config.backupKey);
    const intakeSnap = snapshot(intakeFile, path.join(dir, 'snap-i'), config.backupKey);
    const clinicalBytesBefore = fs.readFileSync(clinicalFile);
    const intakeBytesBefore = fs.readFileSync(intakeFile);
    const clinicalMarker = `${clinicalFile}${RECOVERY_MARKER_SUFFIX}`;
    const intakeMarker = `${intakeFile}${RECOVERY_MARKER_SUFFIX}`;

    const resetTransport = () => {
      for (const f of fs.readdirSync(dataDir)) {
        if (f.includes('.revoked-')) fs.unlinkSync(path.join(dataDir, f));
      }
      fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: 'abc123' } }), { mode: 0o600 });
      fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: 'conn-1', secret: 'sec-1' }), { mode: 0o600 });
    };
    resetTransport();

    // 1. Pre-move marker write failure on the intake store aborts before touching either DB or credential.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: clinicalSnap.envelope,
      intakeSnapshot: intakeSnap.envelope,
      confirm: true,
      serviceStopped: true,
      fsOps: {
        existsSync: (p) => fs.existsSync(p),
        renameSync: (a, b) => fs.renameSync(a, b),
        unlinkSync: (p) => fs.unlinkSync(p),
        writeMarker: (file, content) => {
          if (file === intakeMarker) throw new Error('EACCES: intake-marker-unwritable');
          fs.writeFileSync(file, content, { mode: 0o600 });
        },
      },
    }), /restore-recovery-marker-unavailable/);
    assert.equal(fs.existsSync(clinicalMarker), false);
    assert.equal(fs.existsSync(intakeMarker), false);
    assert.deepEqual(fs.readFileSync(clinicalFile), clinicalBytesBefore);
    assert.deepEqual(fs.readFileSync(intakeFile), intakeBytesBefore);
    assert.equal(fs.existsSync(identityFile), true);
    assert.equal(fs.existsSync(enrollmentFile), true);

    // 2. Interruption/failure between clinical restore and intake restore keeps BOTH holds active.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: clinicalSnap.envelope,
      intakeSnapshot: intakeSnap.envelope,
      confirm: true,
      serviceStopped: true,
      restoreIntake: () => {
        assert.equal(fs.existsSync(clinicalMarker), true, 'clinical marker stays active across handoff');
        assert.equal(fs.existsSync(intakeMarker), true, 'intake marker already established before either move');
        assert.throws(() => new ConsultationStore(clinicalFile), /store-restore-recovery-required/);
        assert.throws(() => new IntakeStore(intakeFile), /intake-database-restore-recovery-required/);
        assert.throws(() => validateConnectorConfig(cfgPayload), /restore-recovery-required/);
        throw new Error('SIGINT: interrupted-between-stores');
      },
    }), (err) => err.code === 'restore-recovery-required' && err.recoveryRequired === true);
    assert.equal(fs.existsSync(clinicalMarker), true);
    assert.equal(fs.existsSync(intakeMarker), true);
    assert.throws(() => new ConsultationStore(clinicalFile), /store-restore-recovery-required/);
    assert.throws(() => new IntakeStore(intakeFile), /intake-database-restore-recovery-required/);
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);
    await assert.rejects(() => startConnector(config), /database-file-restore-recovery-required/);
    assert.throws(() => restoreConnector({
      config, clinicalSnapshot: clinicalSnap.envelope, intakeSnapshot: intakeSnap.envelope,
      confirm: true, serviceStopped: true,
    }), /restore-target-restore-recovery-required/);

    // Clear markers after operator recovery check, restore fresh transport files, test retirement failure.
    fs.unlinkSync(clinicalMarker);
    fs.unlinkSync(intakeMarker);
    resetTransport();
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: clinicalSnap.envelope,
      intakeSnapshot: intakeSnap.envelope,
      confirm: true,
      serviceStopped: true,
      retireIdentity: () => {
        assert.equal(fs.existsSync(clinicalMarker), true);
        assert.equal(fs.existsSync(intakeMarker), true);
        throw new Error('EPERM: transport-retire-blocked');
      },
    }), (err) => err.code === 'restore-recovery-required' && err.recoveryRequired === true);
    assert.equal(fs.existsSync(clinicalMarker), true);
    assert.equal(fs.existsSync(intakeMarker), true);
    assert.throws(() => new ConsultationStore(clinicalFile), /store-restore-recovery-required/);
    assert.throws(() => new IntakeStore(intakeFile), /intake-database-restore-recovery-required/);
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);

    // 3. Real CLI two-store restore succeeds end-to-end, clears both holds, and retires credentials.
    fs.unlinkSync(clinicalMarker);
    fs.unlinkSync(intakeMarker);
    const clinicalSnapFile = path.join(dir, 'snap-c', 'snapshots', clinicalSnap.filename);
    const intakeSnapFile = path.join(dir, 'snap-i', 'snapshots', intakeSnap.filename);
    const cliOut = JSON.parse(execFileSync(process.execPath, [
      path.resolve(import.meta.dirname, '../connector/cli.mjs'),
      'restore',
      '--config', configFile,
      '--snapshot', clinicalSnapFile,
      '--intake-snapshot', intakeSnapFile,
      '--confirm',
      '--service-stopped',
    ], { encoding: 'utf8' }));
    assert.equal(cliOut.ok, true);
    assert.equal(cliOut.intake?.ok, true);
    assert.equal(cliOut.transport?.retired?.length, 2);
    assert.equal(fs.existsSync(clinicalMarker), false);
    assert.equal(fs.existsSync(intakeMarker), false);
    assert.equal(fs.existsSync(enrollmentFile), false);
    assert.equal(fs.existsSync(identityFile), false);
    const postConfig = validateConnectorConfig(cfgPayload);
    assert.equal(postConfig.pharmacyId, PHARMACY);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two-store restore refuses mismatched same-pharmacy snapshot pairs and holds lock through pair check', async () => {
  const dir = tempDir();
  try {
    const dataDir = path.join(dir, 'data');
    const backupDir = path.join(dir, 'backups');
    const stagingDir = path.join(dataDir, '.snapshot-staging');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 'session.key');
    const backupKeyFile = path.join(dir, 'backup.key');
    const staffAccountsFile = path.join(dir, 'staff.json');
    const identityFile = path.join(dataDir, 'connector-identity.json');
    const enrollmentFile = path.join(dataDir, 'relay-credentials.json');
    fs.writeFileSync(sessionKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });
    fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: 'pair123' } }), { mode: 0o600 });
    fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: 'conn-pair', secret: 'sec-pair' }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    const { accountId } = buildClinical(clinicalFile);
    const intakeStore1 = new IntakeStore(intakeFile);
    intakeStore1.close();

    const cfgPayload = {
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
      relay: {
        origin: 'https://relay.pharmasoins.example',
        identityFile,
        enrollmentFile,
        intakeDatabaseFile: intakeFile,
        trackingTtlMs: 86_400_000,
      },
    };
    const config = validateConnectorConfig(cfgPayload);
    const snapClinicalT1 = snapshot(clinicalFile, path.join(dir, 'snap-c1'), config.backupKey);
    const snapIntakeT1 = snapshot(intakeFile, path.join(dir, 'snap-i1'), config.backupKey);

    // Advance BOTH stores together to T2: committed intake submission + active tracking link -> consultation C2.
    const c2Id = randomUUID();
    const case2Id = randomUUID();
    const sub2Id = `sub_pair_${randomBytes(6).toString('hex')}`;
    const cStore = new ConsultationStore(clinicalFile);
    try {
      cStore.insertConsultation({
        id: c2Id, accountId, locale: 'fr', publicAnswers: { reason: 'Suivi paire' },
        privateAnswers: { fullName: 'Patient Paire' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-01-02T00:00:00.000Z',
      });
      cStore.db.prepare('UPDATE consultations SET pharmacy_id = ?, submission_id = ?, intake_case_id = ? WHERE id = ?')
        .run(PHARMACY, sub2Id, case2Id, c2Id);
    } finally {
      cStore.close();
    }

    const iStore = new IntakeStore(intakeFile);
    try {
      iStore.insertCase({
        id: case2Id, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-01-02T00:00:00.000Z', expiresAt: '2026-01-03T00:00:00.000Z',
      });
      iStore.insertSubmission({
        caseId: case2Id, pharmacyId: PHARMACY, submissionId: sub2Id, payloadHash: 'a'.repeat(64),
        at: '2026-01-02T00:00:00.000Z',
      });
      iStore.setSubmissionState({
        caseId: case2Id, state: 'committed', consultationId: c2Id, at: '2026-01-02T00:00:00.000Z',
      });
      iStore.markCaseSubmitted({ caseId: case2Id, at: '2026-01-02T00:00:00.000Z' });
      iStore.insertTracking({
        id: randomUUID(), caseId: case2Id, pharmacyId: PHARMACY,
        tokenHash: 'b'.repeat(64), createdAt: '2026-01-02T00:00:00.000Z', expiresAt: '2026-01-09T00:00:00.000Z',
      });
    } finally {
      iStore.close();
    }
    const snapIntakeT2 = snapshot(intakeFile, path.join(dir, 'snap-i2'), config.backupKey);

    const clinicalBytesBefore = fs.readFileSync(clinicalFile);
    const intakeBytesBefore = fs.readFileSync(intakeFile);
    const clinicalMarker = `${clinicalFile}${RECOVERY_MARKER_SUFFIX}`;
    const intakeMarker = `${intakeFile}${RECOVERY_MARKER_SUFFIX}`;

    // Mismatched valid same-pharmacy pair (T1 clinical + T2 intake) is refused before moving either file.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalT1.envelope,
      intakeSnapshot: snapIntakeT2.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch');
    assert.equal(fs.existsSync(clinicalMarker), false);
    assert.equal(fs.existsSync(intakeMarker), false);
    assert.deepEqual(fs.readFileSync(clinicalFile), clinicalBytesBefore);
    assert.deepEqual(fs.readFileSync(intakeFile), intakeBytesBefore);
    assert.equal(fs.existsSync(identityFile), true);
    assert.equal(fs.existsSync(enrollmentFile), true);

    // Clinical-only restore of T1 over live T2 intake DB is also refused as a mismatched pair.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalT1.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch');
    assert.deepEqual(fs.readFileSync(clinicalFile), clinicalBytesBefore);

    // If post-install pair verification runs and fails while the hold is held, both markers stay locked.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalT1.envelope,
      intakeSnapshot: snapIntakeT1.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      verifyPair: (args) => {
        assert.equal(fs.existsSync(clinicalMarker), true);
        assert.equal(fs.existsSync(intakeMarker), true);
        assert.throws(() => new ConsultationStore(clinicalFile), /store-restore-recovery-required/);
        assert.throws(() => new IntakeStore(intakeFile), /intake-database-restore-recovery-required/);
        const verified = verifyDatabasePair(args);
        assert.equal(verified.ok, true);
        throw new Error('restore-pair-mismatch:injected-post-install-check');
      },
    }), (err) => err.code === 'restore-recovery-required' && err.failedStep === 'pair-verification');
    assert.equal(fs.existsSync(clinicalMarker), true);
    assert.equal(fs.existsSync(intakeMarker), true);
    assert.equal(fs.existsSync(identityFile), true, 'credentials are not retired if pair verification fails');
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);
  } finally {
    removeDir(dir);
  }
});

test('two-store partial rollback with companion WAL/SHM preserves per-store prefix and movedSuffixes in markers', async () => {
  const dir = tempDir();
  try {
    const dataDir = path.join(dir, 'data');
    const backupDir = path.join(dir, 'backups');
    const stagingDir = path.join(dataDir, '.snapshot-staging');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 'session.key');
    const backupKeyFile = path.join(dir, 'backup.key');
    const staffAccountsFile = path.join(dir, 'staff.json');
    const identityFile = path.join(dataDir, 'connector-identity.json');
    const enrollmentFile = path.join(dataDir, 'relay-credentials.json');
    fs.writeFileSync(sessionKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });
    fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: 'wal123' } }), { mode: 0o600 });
    fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: 'conn-wal', secret: 'sec-wal' }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    buildClinical(clinicalFile);
    const intakeStore = new IntakeStore(intakeFile);
    intakeStore.insertCase({
      id: randomUUID(), pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
      createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-02T00:00:00.000Z',
    });
    intakeStore.close();

    const cfgPayload = {
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
      relay: {
        origin: 'https://relay.pharmasoins.example',
        identityFile,
        enrollmentFile,
        intakeDatabaseFile: intakeFile,
        trackingTtlMs: 86_400_000,
      },
    };
    const config = validateConnectorConfig(cfgPayload);
    const clinicalSnap = snapshot(clinicalFile, path.join(dir, 'snap-c'), config.backupKey);
    const intakeSnap = snapshot(intakeFile, path.join(dir, 'snap-i'), config.backupKey);

    const intakeOrigWal = Buffer.from('companion-wal');
    const intakeOrigShm = Buffer.from('companion-shm');

    let errThrown = null;
    try {
      restoreConnector({
        config,
        clinicalSnapshot: clinicalSnap.envelope,
        intakeSnapshot: intakeSnap.envelope,
        confirm: true,
        serviceStopped: true,
        restoreClinical: (opts) => {
          fs.writeFileSync(`${clinicalFile}-wal`, Buffer.from('clinical-wal'), { mode: 0o600 });
          fs.writeFileSync(`${clinicalFile}-shm`, Buffer.from('clinical-shm'), { mode: 0o600 });
          return restoreDatabase(opts);
        },
        restoreIntake: (opts) => {
          fs.writeFileSync(`${intakeFile}-wal`, intakeOrigWal, { mode: 0o600 });
          fs.writeFileSync(`${intakeFile}-shm`, intakeOrigShm, { mode: 0o600 });
          const staged = path.join(dataDir, '.intake-staged.sqlite');
          fs.copyFileSync(intakeFile, staged);
          const asideIntake = `${intakeFile}.pre-restore-intake-fixture`;
          return replaceDatabaseWithRollback({
            targetDb: intakeFile,
            temporary: staged,
            aside: asideIntake,
            holdToken: opts.holdToken,
            retainRecoveryMarker: true,
            verifyAfterReplace: () => { throw new Error('restore-target-acl-too-open'); },
            fsOps: {
              existsSync: (p) => fs.existsSync(p),
              unlinkSync: (p) => fs.unlinkSync(p),
              renameSync: (a, b) => {
                if (a === `${asideIntake}-wal` && b === `${intakeFile}-wal`) {
                  throw new Error('EIO: intake-wal-rollback-blocked');
                }
                return fs.renameSync(a, b);
              },
            },
          });
        },
      });
    } catch (err) {
      errThrown = err;
    }

    assert.ok(errThrown, 'expected partial rollback error');
    assert.equal(errThrown.code, 'restore-rollback-failed-recovery-required');
    assert.equal(errThrown.recoveryRequired, true);

    const clinicalMarker = JSON.parse(fs.readFileSync(`${clinicalFile}${RECOVERY_MARKER_SUFFIX}`, 'utf8'));
    const intakeMarker = JSON.parse(fs.readFileSync(`${intakeFile}${RECOVERY_MARKER_SUFFIX}`, 'utf8'));

    // Clinical marker preserves its backup prefix and full companion suffix list.
    assert.equal(clinicalMarker.status, 'recovery-required');
    assert.match(clinicalMarker.originalSetPrefix, /^consultation\.sqlite\.pre-restore-/);
    assert.deepEqual(clinicalMarker.movedSuffixes, ['', '-wal', '-shm']);
    assert.ok(clinicalMarker.originalPreservedAs);

    // Intake marker keeps the inner failedStep, rollbackError, originalSetPrefix, and movedSuffixes.
    assert.equal(intakeMarker.status, 'recovery-required');
    assert.equal(intakeMarker.failedStep, 'restore-original-wal');
    assert.match(intakeMarker.rollbackError, /intake-wal-rollback-blocked/);
    assert.equal(intakeMarker.originalSetPrefix, 'intake.sqlite.pre-restore-intake-fixture');
    assert.deepEqual(intakeMarker.movedSuffixes, ['', '-wal', '-shm']);
    assert.ok(intakeMarker.originalPreservedAs);

    // Re-parked intake original set stays intact with companions; no orphaned companion left behind.
    const parkedPrefix = path.join(dataDir, intakeMarker.originalSetPrefix);
    assert.equal(fs.existsSync(intakeFile), false);
    assert.equal(fs.existsSync(`${intakeFile}-wal`), false);
    assert.equal(fs.existsSync(`${intakeFile}-shm`), false);
    assert.equal(fs.existsSync(parkedPrefix), true);
    assert.deepEqual(fs.readFileSync(`${parkedPrefix}-wal`), intakeOrigWal);
    assert.deepEqual(fs.readFileSync(`${parkedPrefix}-shm`), intakeOrigShm);

    assert.throws(() => new ConsultationStore(clinicalFile), /store-restore-recovery-required/);
    assert.throws(() => new IntakeStore(intakeFile), /intake-database-restore-recovery-required/);
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);
    await assert.rejects(() => startConnector(config), /database-file-restore-recovery-required/);
  } finally {
    removeDir(dir);
  }
});

test('clinical-only preflight leaves live intake database and retained WAL/SHM byte-for-byte unchanged', () => {
  const dir = tempDir();
  try {
    const dataDir = path.join(dir, 'data');
    const backupDir = path.join(dir, 'backups');
    const stagingDir = path.join(dataDir, '.snapshot-staging');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 'session.key');
    const backupKeyFile = path.join(dir, 'backup.key');
    const staffAccountsFile = path.join(dir, 'staff.json');
    const identityFile = path.join(dataDir, 'connector-identity.json');
    const enrollmentFile = path.join(dataDir, 'relay-credentials.json');
    fs.writeFileSync(sessionKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });
    fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: 'walro1' } }), { mode: 0o600 });
    fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: 'conn-ro', secret: 'sec-ro' }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    const { accountId } = buildClinical(clinicalFile);
    const iInit = new IntakeStore(intakeFile);
    iInit.close();

    const cfgPayload = {
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
      relay: {
        origin: 'https://relay.pharmasoins.example',
        identityFile,
        enrollmentFile,
        intakeDatabaseFile: intakeFile,
        trackingTtlMs: 86_400_000,
      },
    };
    const config = validateConnectorConfig(cfgPayload);
    const snapClinicalT1 = snapshot(clinicalFile, path.join(dir, 'snap-c1'), config.backupKey);

    // Advance clinical + intake to T2 and capture real uncheckpointed SQLite WAL + SHM bytes on disk.
    const c2Id = randomUUID();
    const case2Id = randomUUID();
    const sub2Id = `sub_ro_${randomBytes(6).toString('hex')}`;
    const cStore = new ConsultationStore(clinicalFile);
    try {
      cStore.insertConsultation({
        id: c2Id, accountId, locale: 'fr', publicAnswers: { reason: 'WAL retenu' },
        privateAnswers: { fullName: 'Patient WAL' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-01-02T00:00:00.000Z',
      });
      cStore.db.prepare('UPDATE consultations SET pharmacy_id = ?, submission_id = ?, intake_case_id = ? WHERE id = ?')
        .run(PHARMACY, sub2Id, case2Id, c2Id);
    } finally {
      cStore.close();
    }

    let walBytes;
    let shmBytes;
    let dbMainSnapshotBytes;
    const iWriter = new IntakeStore(intakeFile);
    try {
      iWriter.db.exec('PRAGMA wal_autocheckpoint = 0');
      iWriter.insertCase({
        id: case2Id, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-01-02T00:00:00.000Z', expiresAt: '2026-01-03T00:00:00.000Z',
      });
      iWriter.insertSubmission({
        caseId: case2Id, pharmacyId: PHARMACY, submissionId: sub2Id, payloadHash: 'c'.repeat(64),
        at: '2026-01-02T00:00:00.000Z',
      });
      iWriter.setSubmissionState({
        caseId: case2Id, state: 'committed', consultationId: c2Id, at: '2026-01-02T00:00:00.000Z',
      });
      iWriter.markCaseSubmitted({ caseId: case2Id, at: '2026-01-02T00:00:00.000Z' });
      dbMainSnapshotBytes = fs.readFileSync(intakeFile);
      walBytes = fs.readFileSync(`${intakeFile}-wal`);
      shmBytes = fs.readFileSync(`${intakeFile}-shm`);
    } finally {
      iWriter.close();
    }
    // Re-instate the exact pre-checkpoint retained DB + WAL + SHM set (simulating an uncheckpointed stop).
    fs.writeFileSync(intakeFile, dbMainSnapshotBytes, { mode: 0o600 });
    fs.writeFileSync(`${intakeFile}-wal`, walBytes, { mode: 0o600 });
    fs.writeFileSync(`${intakeFile}-shm`, shmBytes, { mode: 0o600 });

    const beforeMain = fs.readFileSync(intakeFile);
    const beforeWal = fs.readFileSync(`${intakeFile}-wal`);
    const beforeShm = fs.readFileSync(`${intakeFile}-shm`);

    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalT1.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch');

    assert.deepEqual(fs.readFileSync(intakeFile), beforeMain, 'main intake DB bytes untouched by rejected preflight');
    assert.deepEqual(fs.readFileSync(`${intakeFile}-wal`), beforeWal, 'retained intake WAL untouched and not deleted');
    assert.deepEqual(fs.readFileSync(`${intakeFile}-shm`), beforeShm, 'retained intake SHM untouched and not deleted');
    assert.equal(fs.existsSync(`${clinicalFile}${RECOVERY_MARKER_SUFFIX}`), false);
    assert.equal(fs.existsSync(`${intakeFile}${RECOVERY_MARKER_SUFFIX}`), false);
  } finally {
    removeDir(dir);
  }
});

test('pair validation checks payload fingerprints, accepts legacy/pending links, uses ID-free CLI errors, and supports retryRecovery under lock', async () => {
  const dir = tempDir();
  try {
    const dataDir = path.join(dir, 'data');
    const backupDir = path.join(dir, 'backups');
    const stagingDir = path.join(dataDir, '.snapshot-staging');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 'session.key');
    const backupKeyFile = path.join(dir, 'backup.key');
    const staffAccountsFile = path.join(dir, 'staff.json');
    const identityFile = path.join(dataDir, 'connector-identity.json');
    const enrollmentFile = path.join(dataDir, 'relay-credentials.json');
    fs.writeFileSync(sessionKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });
    fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: 'hash123' } }), { mode: 0o600 });
    fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: 'conn-hash', secret: 'sec-hash' }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    const { id: legacyId, accountId } = buildClinical(clinicalFile);

    // Valid compatible pair including: legacy minimal clinical link, pending intake receipt, and hash-bound case.
    const boundConsultId = randomUUID();
    const boundCaseId = randomUUID();
    const boundSubId = `sub_hash_${randomBytes(6).toString('hex')}`;
    const validHash = 'd'.repeat(64);
    const pendingCaseId = randomUUID();
    const pendingSubId = `sub_pend_${randomBytes(6).toString('hex')}`;

    const cs1 = new ConsultationStore(clinicalFile);
    try {
      cs1.insertConsultation({
        id: boundConsultId, accountId, locale: 'fr', publicAnswers: { reason: 'Hash exact' },
        privateAnswers: { fullName: 'Patient Hash' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-01-02T00:00:00.000Z',
      });
      cs1.db.prepare('UPDATE consultations SET pharmacy_id = ?, submission_id = ?, submission_hash = ?, intake_case_id = ? WHERE id = ?')
        .run(PHARMACY, boundSubId, validHash, boundCaseId, boundConsultId);
    } finally {
      cs1.close();
    }

    const is1 = new IntakeStore(intakeFile);
    try {
      // Legacy pre-column clinical link (no submission_id/submission_hash/intake_case_id on clinical row).
      const legacyCaseId = randomUUID();
      is1.insertCase({
        id: legacyCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-02T00:00:00.000Z',
      });
      is1.insertSubmission({
        caseId: legacyCaseId, pharmacyId: PHARMACY, submissionId: `sub_leg_${randomBytes(4).toString('hex')}`,
        payloadHash: 'e'.repeat(64), at: '2026-01-01T00:00:00.000Z',
      });
      is1.setSubmissionState({
        caseId: legacyCaseId, state: 'committed', consultationId: legacyId, at: '2026-01-01T00:00:00.000Z',
      });
      is1.markCaseSubmitted({ caseId: legacyCaseId, at: '2026-01-01T00:00:00.000Z' });

      // Modern hash-bound committed case.
      is1.insertCase({
        id: boundCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-01-02T00:00:00.000Z', expiresAt: '2026-01-03T00:00:00.000Z',
      });
      is1.insertSubmission({
        caseId: boundCaseId, pharmacyId: PHARMACY, submissionId: boundSubId, payloadHash: validHash,
        at: '2026-01-02T00:00:00.000Z',
      });
      is1.setSubmissionState({
        caseId: boundCaseId, state: 'committed', consultationId: boundConsultId, at: '2026-01-02T00:00:00.000Z',
      });
      is1.markCaseSubmitted({ caseId: boundCaseId, at: '2026-01-02T00:00:00.000Z' });

      // Pending (uncommitted) intake receipt must be accepted cleanly.
      is1.insertCase({
        id: pendingCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-01-02T00:00:00.000Z', expiresAt: '2026-01-03T00:00:00.000Z',
      });
      is1.insertSubmission({
        caseId: pendingCaseId, pharmacyId: PHARMACY, submissionId: pendingSubId, payloadHash: 'f'.repeat(64),
        at: '2026-01-02T00:00:00.000Z',
      });
    } finally {
      is1.close();
    }

    assert.equal(verifyDatabasePair({ clinicalDb: clinicalFile, intakeDb: intakeFile, pharmacyId: PHARMACY }).ok, true);

    const cfgPayload = {
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
      relay: {
        origin: 'https://relay.pharmasoins.example',
        identityFile,
        enrollmentFile,
        intakeDatabaseFile: intakeFile,
        trackingTtlMs: 86_400_000,
      },
    };
    const configFile = path.join(dir, 'config.json');
    fs.writeFileSync(configFile, JSON.stringify(cfgPayload, null, 2), { mode: 0o600 });
    const config = validateConnectorConfig(cfgPayload);
    const validClinicalSnap = snapshot(clinicalFile, path.join(dir, 'snap-valid-c'), config.backupKey);
    const validIntakeSnap = snapshot(intakeFile, path.join(dir, 'snap-valid-i'), config.backupKey);

    // Mutate only intake payload_hash while keeping pharmacy, case, submission, and consultation IDs identical.
    const isMismatch = new IntakeStore(intakeFile);
    try {
      isMismatch.db.prepare('UPDATE intake_submissions SET payload_hash = ? WHERE case_id = ?')
        .run('9'.repeat(64), boundCaseId);
    } finally {
      isMismatch.close();
    }
    const mismatchedIntakeSnap = snapshot(intakeFile, path.join(dir, 'snap-bad-i'), config.backupKey);

    let mismatchErr = null;
    try {
      restoreConnector({
        config,
        clinicalSnapshot: validClinicalSnap.envelope,
        intakeSnapshot: mismatchedIntakeSnap.envelope,
        confirm: true,
        serviceStopped: true,
        acceptNewer: true,
      });
    } catch (err) {
      mismatchErr = err;
    }
    assert.ok(mismatchErr);
    assert.equal(mismatchErr.code, 'restore-pair-mismatch');
    assert.equal(mismatchErr.message, 'restore-pair-mismatch:submission-hash-mismatch');
    assert.equal(mismatchErr.message.includes(boundCaseId), false, 'error must not contain case ID');
    assert.equal(mismatchErr.message.includes(boundConsultId), false, 'error must not contain consultation ID');
    assert.equal(mismatchErr.message.includes(boundSubId), false, 'error must not contain submission ID');

    // Simulate failed prior restore leaving markers in recovery-required; startup stays blocked throughout retryRecovery.
    const clinicalMarker = `${clinicalFile}${RECOVERY_MARKER_SUFFIX}`;
    const intakeMarker = `${intakeFile}${RECOVERY_MARKER_SUFFIX}`;
    fs.writeFileSync(clinicalMarker, JSON.stringify({ status: 'recovery-required', failedStep: 'intake-restore' }), { mode: 0o600 });
    fs.writeFileSync(intakeMarker, JSON.stringify({ status: 'recovery-required', failedStep: 'restore-original-wal' }), { mode: 0o600 });

    // A failed retry (e.g. mismatched snapshots) leaves BOTH recovery markers intact blocking startup.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: validClinicalSnap.envelope,
      intakeSnapshot: mismatchedIntakeSnap.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
    }), (err) => err.code === 'restore-pair-mismatch');
    assert.equal(fs.existsSync(clinicalMarker), true);
    assert.equal(fs.existsSync(intakeMarker), true);
    assert.throws(() => new ConsultationStore(clinicalFile), /store-restore-recovery-required/);
    assert.throws(() => validateConnectorConfig(cfgPayload), /database-file-restore-recovery-required/);

    // A retry failure inside step 1 ALSO retains pre-existing markers and keeps startup blocked.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: validClinicalSnap.envelope,
      intakeSnapshot: validIntakeSnap.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
      restoreClinical: () => { throw new Error('disk-write-error'); },
    }), /disk-write-error/);
    assert.equal(fs.existsSync(clinicalMarker), true);
    assert.equal(fs.existsSync(intakeMarker), true);
    await assert.rejects(() => startConnector(config), /database-file-restore-recovery-required/);

    // Real CLI --retry-recovery succeeds cleanly once valid matching pair + transport retirement verify.
    const cliOut = JSON.parse(execFileSync(process.execPath, [
      path.resolve(import.meta.dirname, '../connector/cli.mjs'),
      'restore',
      '--config', configFile,
      '--snapshot', path.join(dir, 'snap-valid-c', 'snapshots', validClinicalSnap.filename),
      '--intake-snapshot', path.join(dir, 'snap-valid-i', 'snapshots', validIntakeSnap.filename),
      '--confirm',
      '--service-stopped',
      '--retry-recovery',
    ], { encoding: 'utf8' }));
    assert.equal(cliOut.ok, true);
    assert.equal(cliOut.intake?.ok, true);
    assert.equal(cliOut.transport?.retired?.length, 2);
    assert.equal(fs.existsSync(clinicalMarker), false);
    assert.equal(fs.existsSync(intakeMarker), false);
    assert.equal(validateConnectorConfig(cfgPayload).pharmacyId, PHARMACY);
  } finally {
    removeDir(dir);
  }
});

test('newer-clinical/older-intake mismatch and recent missing receipts are refused while aged purges stay restorable', () => {
  const dir = tempDir();
  const key = randomBytes(32);
  try {
    const dataDir = path.join(dir, 'd');
    const backupDir = path.join(dir, 'b');
    const stagingDir = path.join(dir, 'sg');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 's.key');
    const backupKeyFile = path.join(dir, 'b.key');
    const staffAccountsFile = path.join(dir, 'st.json');
    const identityFile = path.join(dataDir, 'id.json');
    const enrollmentFile = path.join(dataDir, 'rc.json');
    fs.writeFileSync(sessionKeyFile, key.toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, key.toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });
    fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: 'nc-1' } }), { mode: 0o600 });
    fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: 'conn-nc', secret: 'sec-nc' }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    const { accountId } = buildClinical(clinicalFile);

    const agedCaseId = randomUUID();
    const agedSubId = 'sub-aged-1';
    const agedHash = '1'.repeat(64);
    const agedConsultId = randomUUID();
    const recentCaseId = randomUUID();
    const recentSubId = 'sub-recent-2';
    const recentHash = '4'.repeat(64);
    const recentConsultId = randomUUID();
    const laterActiveCaseId = randomUUID();
    const laterSubId = 'sub-draft-2';
    const laterHash = '2'.repeat(64);
    const laterConsultId = randomUUID();
    const postIntakeCaseId = randomUUID();
    const postIntakeSubId = 'sub-post-3';
    const postIntakeHash = '3'.repeat(64);
    const postIntakeConsultId = randomUUID();

    const storeOld = new ConsultationStore(clinicalFile);
    const intakeOld = new IntakeStore(intakeFile);
    try {
      // Aged committed case (61 days before T1 = 2026-10-01T09:30:00Z, well past 30-day retention).
      intakeOld.insertCase({
        id: agedCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-08-01T08:00:00.000Z', expiresAt: '2026-08-02T08:00:00.000Z',
      });
      intakeOld.insertSubmission({
        caseId: agedCaseId, pharmacyId: PHARMACY, submissionId: agedSubId, payloadHash: agedHash,
        at: '2026-08-01T08:05:00.000Z',
      });
      storeOld.insertConsultation({
        id: agedConsultId, accountId, locale: 'fr', publicAnswers: { reason: 'Ancien cas purge' },
        privateAnswers: { fullName: 'Patient Aged' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-08-01T08:06:00.000Z',
      });
      storeOld.db.prepare(
        'UPDATE consultations SET pharmacy_id = ?, submission_id = ?, submission_hash = ?, intake_case_id = ?, submitted_at = ? WHERE id = ?',
      ).run(PHARMACY, agedSubId, agedHash, agedCaseId, '2026-08-01T08:06:00.000Z', agedConsultId);
      intakeOld.setSubmissionState({
        caseId: agedCaseId, state: 'committed', consultationId: agedConsultId, at: '2026-08-01T08:06:00.000Z',
      });
      intakeOld.markCaseSubmitted({ caseId: agedCaseId, at: '2026-08-01T08:06:00.000Z' });
      intakeOld.db.prepare('UPDATE intake_submissions SET updated_at = ? WHERE case_id = ?')
        .run('2026-08-01T08:06:00.000Z', agedCaseId);

      // T1 active draft still open in intake at T1 snapshot time.
      intakeOld.insertCase({
        id: laterActiveCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-10-01T09:00:00.000Z', expiresAt: '2026-10-02T09:00:00.000Z',
      });
    } finally {
      intakeOld.close();
      storeOld.close();
    }

    const config = validateConnectorConfig({
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
      relay: {
        origin: 'https://relay.pharmasoins.example',
        identityFile,
        enrollmentFile,
        intakeDatabaseFile: intakeFile,
        trackingTtlMs: 86_400_000,
        receiptRetentionDays: 30,
      },
    });
    const t1Capture = () => new Date('2026-10-01T09:30:00.000Z');
    const t2Capture = () => new Date('2026-10-01T10:30:00.000Z');

    // T1 intake copy where only the genuinely aged case (>30d) was removed via purgeTransient.
    const cpDir = path.join(dir, 'cp');
    fs.mkdirSync(cpDir, { recursive: true });
    const t1PurgedDb = path.join(cpDir, 'i1.sqlite');
    fs.copyFileSync(intakeFile, t1PurgedDb);
    const intakeT1Purged = new IntakeStore(t1PurgedDb);
    try {
      const purged = intakeT1Purged.purgeTransient({
        at: '2026-10-01T09:30:00.000Z',
        receiptRetentionMs: 30 * 86_400_000,
      });
      assert.equal(purged.cases, 1);
    } finally {
      intakeT1Purged.close();
    }
    const snapIntakeT1Active = snapshot(t1PurgedDb, path.join(dir, 's-i1'), config.backupKey, PHARMACY, t1Capture);

    // Clean T1 intake snapshot containing only the aged purged state (no active draft).
    const t1CleanDb = path.join(cpDir, 'ip.sqlite');
    fs.copyFileSync(t1PurgedDb, t1CleanDb);
    const intakeT1Clean = new IntakeStore(t1CleanDb);
    try {
      intakeT1Clean.db.prepare('DELETE FROM intake_cases WHERE id = ?').run(laterActiveCaseId);
    } finally {
      intakeT1Clean.close();
    }
    const snapIntakeT1PurgedOnly = snapshot(t1CleanDb, path.join(dir, 's-ip'), config.backupKey, PHARMACY, t1Capture);
    // Legacy v1 intake snapshot of the purged state (capture timestamp is unverified in v1 AAD).
    const v1Bytes = decryptSnapshot(config.backupKey, PHARMACY, snapIntakeT1PurgedOnly.envelope);
    const snapIntakeV1Purged = encryptSnapshot(config.backupKey, PHARMACY, v1Bytes, {
      version: 1,
      createdAt: '2026-10-01T09:30:00.000Z',
    });

    // Tampered v2 snapshot createdAt must fail authenticated decryption.
    const tamperedCreatedAt = {
      ...snapIntakeT1PurgedOnly.envelope,
      createdAt: '2026-12-01T09:30:00.000Z',
    };
    assert.throws(() => decryptSnapshot(config.backupKey, PHARMACY, tamperedCreatedAt));

    // Clinical T2a: laterActiveCaseId committed.
    const storeT2a = new ConsultationStore(clinicalFile);
    const intakeT2 = new IntakeStore(intakeFile);
    try {
      intakeT2.insertSubmission({
        caseId: laterActiveCaseId, pharmacyId: PHARMACY, submissionId: laterSubId, payloadHash: laterHash,
        at: '2026-10-01T10:00:00.000Z',
      });
      storeT2a.insertConsultation({
        id: laterConsultId, accountId, locale: 'fr', publicAnswers: { reason: 'Cas brouillon soumis' },
        privateAnswers: { fullName: 'Patient T2' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-10-01T10:01:00.000Z',
      });
      storeT2a.db.prepare(
        'UPDATE consultations SET pharmacy_id = ?, submission_id = ?, submission_hash = ?, intake_case_id = ?, submitted_at = ? WHERE id = ?',
      ).run(PHARMACY, laterSubId, laterHash, laterActiveCaseId, '2026-10-01T10:01:00.000Z', laterConsultId);
      intakeT2.setSubmissionState({
        caseId: laterActiveCaseId, state: 'committed', consultationId: laterConsultId, at: '2026-10-01T10:01:00.000Z',
      });
      intakeT2.markCaseSubmitted({ caseId: laterActiveCaseId, at: '2026-10-01T10:01:00.000Z' });
    } finally {
      intakeT2.close();
      storeT2a.close();
    }
    const snapClinicalWithT2DraftSubmitted = snapshot(clinicalFile, path.join(dir, 's-c2'), config.backupKey, PHARMACY, t2Capture);

    // Clinical T2b: post-intakeSnapshot case created & submitted after intakeSnapshot.createdAt, absent from T1 intake.
    const clinicalT2PostOnlyDb = path.join(cpDir, 'cp.sqlite');
    fs.copyFileSync(clinicalFile, clinicalT2PostOnlyDb);
    const storeT2PostOnly = new ConsultationStore(clinicalT2PostOnlyDb);
    try {
      storeT2PostOnly.db.prepare('DELETE FROM consultations WHERE id = ?').run(laterConsultId);
      storeT2PostOnly.insertConsultation({
        id: postIntakeConsultId, accountId, locale: 'fr', publicAnswers: { reason: 'Cas post-T1' },
        privateAnswers: { fullName: 'Patient Post' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-10-01T10:15:00.000Z',
      });
      storeT2PostOnly.db.prepare(
        'UPDATE consultations SET pharmacy_id = ?, submission_id = ?, submission_hash = ?, intake_case_id = ?, submitted_at = ? WHERE id = ?',
      ).run(PHARMACY, postIntakeSubId, postIntakeHash, postIntakeCaseId, '2026-10-01T10:15:00.000Z', postIntakeConsultId);
    } finally {
      storeT2PostOnly.close();
    }
    const snapClinicalPostIntakeCase = snapshot(clinicalT2PostOnlyDb, path.join(dir, 's-cp'), config.backupKey, PHARMACY, t2Capture);

    // Clinical T2c: case submitted only 84 minutes before intakeSnapshot.createdAt (within retention floor) is missing from intake.
    const clinicalRecentMissingDb = path.join(cpDir, 'cm.sqlite');
    fs.copyFileSync(clinicalFile, clinicalRecentMissingDb);
    const storeRecentMissing = new ConsultationStore(clinicalRecentMissingDb);
    try {
      storeRecentMissing.db.prepare('DELETE FROM consultations WHERE id = ?').run(laterConsultId);
      storeRecentMissing.insertConsultation({
        id: recentConsultId, accountId, locale: 'fr', publicAnswers: { reason: 'Cas recent manquant' },
        privateAnswers: { fullName: 'Patient Recent' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-10-01T08:06:00.000Z',
      });
      storeRecentMissing.db.prepare(
        'UPDATE consultations SET pharmacy_id = ?, submission_id = ?, submission_hash = ?, intake_case_id = ?, submitted_at = ? WHERE id = ?',
      ).run(PHARMACY, recentSubId, recentHash, recentCaseId, '2026-10-01T08:06:00.000Z', recentConsultId);
    } finally {
      storeRecentMissing.close();
    }
    const snapClinicalRecentMissing = snapshot(clinicalRecentMissingDb, path.join(dir, 's-mr'), config.backupKey, PHARMACY, t1Capture);

    // Clinical T1/T2d: only aged row (>30d before intakeSnapshot.createdAt) legitimately purged from intake.
    const clinicalPurgedAllowedDb = path.join(cpDir, 'co.sqlite');
    fs.copyFileSync(clinicalFile, clinicalPurgedAllowedDb);
    const storePurgedAllowed = new ConsultationStore(clinicalPurgedAllowedDb);
    try {
      storePurgedAllowed.db.prepare('DELETE FROM consultations WHERE id = ?').run(laterConsultId);
    } finally {
      storePurgedAllowed.close();
    }
    const snapClinicalPurgedOnly = snapshot(clinicalPurgedAllowedDb, path.join(dir, 's-co'), config.backupKey, PHARMACY, t1Capture);

    // 1) (clinical T2, intake T1): draft in T1 intake was already committed in clinical T2 -> refused.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalWithT2DraftSubmitted.envelope,
      intakeSnapshot: snapIntakeT1Active.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:clinical-intake-diverged');

    // 2) (clinical T2, intake T1): case created & submitted after intakeSnapshot.createdAt -> refused.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalPostIntakeCase.envelope,
      intakeSnapshot: snapIntakeT1PurgedOnly.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:clinical-ahead-of-intake-snapshot');

    // 3) Missing recent receipt only 84 minutes before capture (inside 30d retention floor) -> refused!
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalRecentMissing.envelope,
      intakeSnapshot: snapIntakeT1PurgedOnly.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:intake-missing-recent-receipt');

    // 4) Legacy v1 envelope with unverified capture time cannot waive absent intake cases -> explicitly refused!
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalPurgedOnly.envelope,
      intakeSnapshot: snapIntakeV1Purged,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:intake-capture-time-unverified');

    // 5) Legacy v1 intake envelope where linked cases are still present still passes cleanly!
    const v1WithPresentBytes = decryptSnapshot(
      config.backupKey,
      PHARMACY,
      snapshot(intakeFile, path.join(dir, 's-i2'), config.backupKey, PHARMACY, t2Capture).envelope,
    );
    const snapIntakeV1Present = encryptSnapshot(config.backupKey, PHARMACY, v1WithPresentBytes, {
      version: 1,
      createdAt: '2026-10-01T10:30:00.000Z',
    });
    assert.equal(restoreConnector({
      config,
      clinicalSnapshot: snapClinicalWithT2DraftSubmitted.envelope,
      intakeSnapshot: snapIntakeV1Present,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }).ok, true);

    // 6) Delayed receipt finalization (old clinical submission, recent receipt update) without purge evidence -> refused!
    const delayedCaseId = randomUUID();
    const delayedConsultId = randomUUID();
    const delayedSubId = 'sub-delayed-5';
    const clinicalDelayedDb = path.join(cpDir, 'cdel.sqlite');
    fs.copyFileSync(clinicalPurgedAllowedDb, clinicalDelayedDb);
    const storeDelayed = new ConsultationStore(clinicalDelayedDb);
    try {
      storeDelayed.insertConsultation({
        id: delayedConsultId, accountId, locale: 'fr', publicAnswers: { reason: 'Finalisation tardive' },
        privateAnswers: { fullName: 'Patient Delayed' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-08-01T08:06:00.000Z',
      });
      storeDelayed.db.prepare(
        'UPDATE consultations SET pharmacy_id = ?, submission_id = ?, submission_hash = ?, intake_case_id = ?, submitted_at = ? WHERE id = ?',
      ).run(PHARMACY, delayedSubId, '5'.repeat(64), delayedCaseId, '2026-08-01T08:06:00.000Z', delayedConsultId);
    } finally {
      storeDelayed.close();
    }
    const snapClinDelayed = snapshot(clinicalDelayedDb, path.join(dir, 's-del'), config.backupKey, PHARMACY, t1Capture);
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinDelayed.envelope,
      intakeSnapshot: snapIntakeT1PurgedOnly.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:intake-missing-purge-evidence');

    // Spoofed/ineligible purge event where receipt was finalized only 6 days before purge under 30d retention -> refused!
    const badPurgeIntakeDb = path.join(cpDir, 'ibp.sqlite');
    fs.copyFileSync(t1CleanDb, badPurgeIntakeDb);
    const iBadPurge = new IntakeStore(badPurgeIntakeDb);
    try {
      iBadPurge.addEvent({
        id: `purge-${delayedCaseId}`,
        kind: 'intake-purged-committed',
        caseId: delayedCaseId,
        pharmacyId: PHARMACY,
        meta: {
          submissionId: delayedSubId,
          consultationId: delayedConsultId,
          receiptUpdatedAt: '2026-09-25T08:06:00.000Z',
          receiptRetentionMs: 30 * 86_400_000,
          purgedAt: '2026-10-01T09:30:00.000Z',
        },
        at: '2026-10-01T09:30:00.000Z',
      });
    } finally {
      iBadPurge.close();
    }
    const snapIntakeBadPurge = snapshot(badPurgeIntakeDb, path.join(dir, 's-ibp'), config.backupKey, PHARMACY, t1Capture);
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinDelayed.envelope,
      intakeSnapshot: snapIntakeBadPurge.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:intake-invalid-purge-evidence');

    // 7) Verified v2 intake snapshot + aged legitimately purged clinical row (using capture-period purge evidence)
    // still passes even when restore-time receiptRetentionDays has later changed to 365 days!
    const raisedRetentionConfig = {
      ...config,
      relay: { ...config.relay, receiptRetentionDays: 365 },
    };
    const okRes = restoreConnector({
      config: raisedRetentionConfig,
      clinicalSnapshot: snapClinicalPurgedOnly.envelope,
      intakeSnapshot: snapIntakeT1PurgedOnly.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    });
    assert.equal(okRes.ok, true);
  } finally {
    removeDir(dir);
  }
});

test('two-store clean self-rollback and fresh-path restore omit phantom originalSetPrefix on intake marker', () => {
  const dir = tempDir();
  const key = randomBytes(32);
  try {
    const buildCaseEnv = (subName, withIntakeExisting = true) => {
      const subDir = path.join(dir, subName);
      fs.mkdirSync(subDir, { recursive: true });
      protectTestDirectory(subDir);
      const dataDir = path.join(subDir, 'data');
      const backupDir = path.join(subDir, 'backups');
      const stagingDir = path.join(dataDir, '.snapshot-staging');
      fs.mkdirSync(dataDir, { recursive: true });
      fs.mkdirSync(backupDir, { recursive: true });
      const sessionKeyFile = path.join(subDir, 'session.key');
      const backupKeyFile = path.join(subDir, 'backup.key');
      const staffAccountsFile = path.join(subDir, 'staff.json');
      const identityFile = path.join(dataDir, 'connector-identity.json');
      const enrollmentFile = path.join(dataDir, 'relay-credentials.json');
      fs.writeFileSync(sessionKeyFile, key.toString('base64'), { mode: 0o600 });
      fs.writeFileSync(backupKeyFile, key.toString('base64'), { mode: 0o600 });
      fs.writeFileSync(staffAccountsFile, JSON.stringify({
        format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
      }), { mode: 0o600 });
      fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: `np-${subName}` } }), { mode: 0o600 });
      fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: `conn-${subName}`, secret: 'sec-np' }), { mode: 0o600 });

      const clinicalFile = path.join(dataDir, 'consultation.sqlite');
      const intakeFile = path.join(dataDir, 'intake.sqlite');
      buildClinical(clinicalFile);
      const iStore = new IntakeStore(intakeFile);
      try {
        iStore.insertCase({
          id: randomUUID(), pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
          createdAt: '2026-10-01T08:00:00.000Z', expiresAt: '2026-10-02T08:00:00.000Z',
        });
      } finally {
        iStore.close();
      }
      const snapC = snapshot(clinicalFile, path.join(subDir, 'snap-c'), key);
      const snapI = snapshot(intakeFile, path.join(subDir, 'snap-i'), key);
      if (!withIntakeExisting) {
        for (const suffix of ['', '-wal', '-shm']) {
          if (fs.existsSync(`${intakeFile}${suffix}`)) fs.unlinkSync(`${intakeFile}${suffix}`);
        }
      }
      const config = validateConnectorConfig({
        protectedRoot: subDir,
        pharmacyId: PHARMACY,
        pharmacyName: 'Pharmacie restauration',
        dataDir,
        backupDir,
        stagingDir,
        publicOrigin: 'https://127.0.0.1:27135',
        port: 27135,
        sessionKeyFile,
        backupKeyFile,
        staffAccountsFile,
        relay: {
          origin: 'https://relay.pharmasoins.example',
          identityFile,
          enrollmentFile,
          intakeDatabaseFile: intakeFile,
          trackingTtlMs: 86_400_000,
        },
      });
      return { config, clinicalFile, intakeFile, snapC, snapI };
    };

    // Case 1: clinical succeeds with backup, intake fails verifyAfterReplace and cleanly rolls back in place.
    const env1 = buildCaseEnv('case1', true);
    const realFs = fs;
    assert.throws(() => restoreConnector({
      config: env1.config,
      clinicalSnapshot: env1.snapC.envelope,
      intakeSnapshot: env1.snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      verifyPair: () => ({ ok: true, checkedLinks: 0 }),
      fsOps: {
        existsSync: (...a) => realFs.existsSync(...a),
        unlinkSync: (...a) => realFs.unlinkSync(...a),
        renameSync: (src, dst) => {
          if (path.basename(src).startsWith('.restore-') && path.basename(dst) === 'intake.sqlite') {
            throw new Error('injected-intake-install-error');
          }
          realFs.renameSync(src, dst);
        },
      },
    }), (err) => err.code === 'restore-recovery-required');

    const clinMarker1 = JSON.parse(fs.readFileSync(`${env1.clinicalFile}${RECOVERY_MARKER_SUFFIX}`, 'utf8'));
    const intMarker1 = JSON.parse(fs.readFileSync(`${env1.intakeFile}${RECOVERY_MARKER_SUFFIX}`, 'utf8'));
    assert.equal(clinMarker1.status, 'recovery-required');
    assert.equal(typeof clinMarker1.originalSetPrefix, 'string');
    assert.equal(clinMarker1.movedSuffixes.includes(''), true);
    assert.equal(fs.existsSync(clinMarker1.originalPreservedAs), true);

    assert.equal(intMarker1.status, 'recovery-required');
    assert.equal('originalSetPrefix' in intMarker1, false);
    assert.equal('movedSuffixes' in intMarker1, false);
    assert.equal(intMarker1.originalPreservedAs, undefined);
    assert.equal(
      fs.readdirSync(path.dirname(env1.intakeFile)).some((name) => name.startsWith('intake.sqlite.pre-restore-')),
      false,
    );
    assert.throws(() => new IntakeStore(env1.intakeFile), /intake-database-restore-recovery-required/);
    const origCopy1 = path.join(dir, 'case1-orig-intake-check.sqlite');
    fs.copyFileSync(env1.intakeFile, origCopy1);
    const verifyOriginalIntake = new IntakeStore(origCopy1);
    verifyOriginalIntake.close();

    // Case 2: fresh intake path (no existing intake DB) succeeds, then retireIdentity fails.
    const env2 = buildCaseEnv('case2', false);
    assert.throws(() => restoreConnector({
      config: env2.config,
      clinicalSnapshot: env2.snapC.envelope,
      intakeSnapshot: env2.snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retireIdentity: () => { throw new Error('retire-io-error'); },
    }), (err) => err.code === 'restore-recovery-required');

    const clinMarker2 = JSON.parse(fs.readFileSync(`${env2.clinicalFile}${RECOVERY_MARKER_SUFFIX}`, 'utf8'));
    const intMarker2 = JSON.parse(fs.readFileSync(`${env2.intakeFile}${RECOVERY_MARKER_SUFFIX}`, 'utf8'));
    assert.equal(typeof clinMarker2.originalSetPrefix, 'string');
    assert.equal('originalSetPrefix' in intMarker2, false);
    assert.equal('movedSuffixes' in intMarker2, false);
  } finally {
    removeDir(dir);
  }
});

test('retryRecovery preserves prior recovery paths on interrupted retry and refuses orphaned-intake clinical retry', () => {
  const dir = tempDir();
  const key = randomBytes(32);
  try {
    const dataDir = path.join(dir, 'd');
    const backupDir = path.join(dir, 'b');
    const stagingDir = path.join(dir, 'sg');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 's.key');
    const backupKeyFile = path.join(dir, 'b.key');
    const staffAccountsFile = path.join(dir, 'st.json');
    const identityFile = path.join(dataDir, 'id.json');
    const enrollmentFile = path.join(dataDir, 'rc.json');
    fs.writeFileSync(sessionKeyFile, key.toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, key.toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });
    fs.writeFileSync(identityFile, JSON.stringify({ current: { keyId: 'ret-1' } }), { mode: 0o600 });
    fs.writeFileSync(enrollmentFile, JSON.stringify({ connectorId: 'conn-ret', secret: 'sec-ret' }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    const intakeFile = path.join(dataDir, 'intake.sqlite');
    buildClinical(clinicalFile);
    const iStore = new IntakeStore(intakeFile);
    try {
      iStore.insertCase({
        id: randomUUID(), pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-10-01T08:00:00.000Z', expiresAt: '2026-10-02T08:00:00.000Z',
      });
    } finally {
      iStore.close();
    }
    const snapC = snapshot(clinicalFile, path.join(dir, 'sc'), key);
    const snapI = snapshot(intakeFile, path.join(dir, 'si'), key);
    const config = validateConnectorConfig({
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
      relay: {
        origin: 'https://relay.pharmasoins.example',
        identityFile,
        enrollmentFile,
        intakeDatabaseFile: intakeFile,
        trackingTtlMs: 86_400_000,
      },
    });

    const clinMarker = `${clinicalFile}${RECOVERY_MARKER_SUFFIX}`;
    const intMarker = `${intakeFile}${RECOVERY_MARKER_SUFFIX}`;
    const priorClinical = {
      status: 'recovery-required',
      failedStep: 'restore-original-db',
      initialError: 'initial-disk-fault',
      rollbackError: 'target-occupied-db',
      originalSetPrefix: 'consultation.sqlite.pre-restore-PRIOR',
      movedSuffixes: ['', '-wal'],
      originalPreservedAs: path.join(dataDir, 'consultation.sqlite.pre-restore-PRIOR'),
    };
    const priorIntake = {
      status: 'recovery-required',
      failedStep: 'intake-restore',
      initialError: 'initial-disk-fault',
      rollbackError: 'restore-original-wal-io',
      originalSetPrefix: 'intake.sqlite.pre-restore-PRIOR',
      movedSuffixes: ['', '-wal', '-shm'],
      originalPreservedAs: path.join(dataDir, 'intake.sqlite.pre-restore-PRIOR'),
    };
    fs.writeFileSync(clinMarker, `${JSON.stringify(priorClinical, null, 2)}\n`, { mode: 0o600 });
    fs.writeFileSync(intMarker, `${JSON.stringify(priorIntake, null, 2)}\n`, { mode: 0o600 });

    // 1) Failure writing second upfront hold marker restores first marker's prior recovery record verbatim.
    let markerWrites = 0;
    const realFs = fs;
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      intakeSnapshot: snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
      fsOps: {
        existsSync: (...a) => realFs.existsSync(...a),
        unlinkSync: (...a) => realFs.unlinkSync(...a),
        renameSync: (...a) => realFs.renameSync(...a),
        readFileSync: (...a) => realFs.readFileSync(...a),
        writeMarker: (file, content) => {
          markerWrites += 1;
          if (markerWrites === 2) throw new Error('second-marker-io-fail');
          realFs.writeFileSync(file, content, { mode: 0o600 });
        },
      },
    }), (err) => err.code === 'restore-recovery-marker-unavailable');
    const restoredClinAfterMarkerErr = JSON.parse(fs.readFileSync(clinMarker, 'utf8'));
    assert.equal(restoredClinAfterMarkerErr.status, 'recovery-required');
    assert.equal(restoredClinAfterMarkerErr.originalSetPrefix, priorClinical.originalSetPrefix);
    assert.deepEqual(restoredClinAfterMarkerErr.movedSuffixes, priorClinical.movedSuffixes);
    assert.equal(restoredClinAfterMarkerErr.failedStep, priorClinical.failedStep);

    // 2) Interrupted/failed retry during step 1 preserves both stores' prior backup pointers.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      intakeSnapshot: snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
      restoreClinical: () => { throw new Error('retry-step1-aborted'); },
    }), (err) => err.code === 'restore-recovery-required');
    const clinAfterRetryErr = JSON.parse(fs.readFileSync(clinMarker, 'utf8'));
    const intAfterRetryErr = JSON.parse(fs.readFileSync(intMarker, 'utf8'));
    assert.equal(clinAfterRetryErr.originalSetPrefix, priorClinical.originalSetPrefix);
    assert.deepEqual(clinAfterRetryErr.movedSuffixes, priorClinical.movedSuffixes);
    assert.equal(clinAfterRetryErr.rollbackError, priorClinical.rollbackError);
    assert.equal(intAfterRetryErr.originalSetPrefix, priorIntake.originalSetPrefix);
    assert.deepEqual(intAfterRetryErr.movedSuffixes, priorIntake.movedSuffixes);
    assert.equal(intAfterRetryErr.rollbackError, priorIntake.rollbackError);

    // 3) Clinical-only retry when intake marker exists without primary intake.sqlite is refused upfront.
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${intakeFile}${suffix}`)) fs.unlinkSync(`${intakeFile}${suffix}`);
    }
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
    }), /intake-snapshot-required-for-intake-recovery/);
    assert.equal(fs.existsSync(clinMarker), true);
    assert.equal(fs.existsSync(intMarker), true);

    // Providing BOTH snapshots on retry clears both markers cleanly once paired restore + retirement pass.
    const fullOk = restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      intakeSnapshot: snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
    });
    assert.equal(fullOk.ok, true);
    assert.equal(fs.existsSync(clinMarker), false);
    assert.equal(fs.existsSync(intMarker), false);

    // 4) Process interrupted mid-restore (actual `restore-in-progress` marker left with parked .pre-restore-* files on disk):
    // retrying must preserve the parked backup prefix across both repeated retry holds and failures until completion.
    const crashedPrefix = 'consultation.sqlite.pre-restore-CRASHED1';
    const crashedDb = path.join(dataDir, crashedPrefix);
    const crashedWal = `${crashedDb}-wal`;
    fs.copyFileSync(clinicalFile, crashedDb);
    fs.writeFileSync(crashedWal, Buffer.from('parked-wal-bytes'), { mode: 0o600 });
    fs.writeFileSync(clinMarker, `${JSON.stringify({
      status: 'restore-in-progress',
      holdToken: 'crashed-hold-token',
      originalSetPrefix: crashedPrefix,
      startedAt: '2026-10-01T11:00:00.000Z',
    }, null, 2)}\n`, { mode: 0o600 });
    fs.writeFileSync(intMarker, `${JSON.stringify({
      status: 'restore-in-progress',
      holdToken: 'crashed-hold-token',
      startedAt: '2026-10-01T11:00:00.000Z',
    }, null, 2)}\n`, { mode: 0o600 });

    // Interrupted retry #1 installs clinical (moving live clinical to retry1 prefix) and fails at intake.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      intakeSnapshot: snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
      restoreIntake: () => { throw new Error('intake-retry1-abort'); },
    }), (err) => err.code === 'restore-recovery-required');

    const clinAfterCrashedRetry1 = JSON.parse(fs.readFileSync(clinMarker, 'utf8'));
    assert.equal(clinAfterCrashedRetry1.status, 'recovery-required');
    const keptPrefixes1 = (clinAfterCrashedRetry1.preservedSets ?? []).map((s) => s.originalSetPrefix);
    assert.equal(keptPrefixes1.includes(crashedPrefix), true, 'must keep interrupted restore-in-progress backup prefix');
    assert.equal(clinAfterCrashedRetry1.priorRecovery?.originalSetPrefix, crashedPrefix);
    assert.deepEqual(clinAfterCrashedRetry1.priorRecovery?.movedSuffixes, ['', '-wal']);

    // Repeated retry #2 aborted in step 1 still retains crashedPrefix and retry #1 prefix in preservedSets.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      intakeSnapshot: snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
      restoreClinical: () => { throw new Error('retry2-abort'); },
    }), (err) => err.code === 'restore-recovery-required');
    const clinAfterCrashedRetry2 = JSON.parse(fs.readFileSync(clinMarker, 'utf8'));
    const keptPrefixes2 = (clinAfterCrashedRetry2.preservedSets ?? []).map((s) => s.originalSetPrefix);
    assert.equal(keptPrefixes2.includes(crashedPrefix), true);
    assert.equal(keptPrefixes2.length >= 2, true);

    // Final retry succeeds cleanly and removes both markers.
    assert.equal(restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      intakeSnapshot: snapI.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
      retryRecovery: true,
    }).ok, true);
    assert.equal(fs.existsSync(clinMarker), false);
    assert.equal(fs.existsSync(intMarker), false);
  } finally {
    removeDir(dir);
  }
});

test('countNewerAcceptedRows fails closed when existing live database cannot be inspected while allowing first-time restore', () => {
  const dir = tempDir();
  const key = randomBytes(32);
  try {
    const dataDir = path.join(dir, 'd');
    const backupDir = path.join(dir, 'b');
    const stagingDir = path.join(dir, 'sg');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const sessionKeyFile = path.join(dir, 's.key');
    const backupKeyFile = path.join(dir, 'b.key');
    const staffAccountsFile = path.join(dir, 'st.json');
    fs.writeFileSync(sessionKeyFile, key.toString('base64'), { mode: 0o600 });
    fs.writeFileSync(backupKeyFile, key.toString('base64'), { mode: 0o600 });
    fs.writeFileSync(staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1, accounts: [],
    }), { mode: 0o600 });

    const clinicalFile = path.join(dataDir, 'consultation.sqlite');
    buildClinical(clinicalFile);
    const snapC = snapshot(clinicalFile, path.join(dir, 'sc'), key);
    const config = validateConnectorConfig({
      protectedRoot: dir,
      pharmacyId: PHARMACY,
      pharmacyName: 'Pharmacie restauration',
      dataDir,
      backupDir,
      stagingDir,
      publicOrigin: 'https://127.0.0.1:27135',
      port: 27135,
      sessionKeyFile,
      backupKeyFile,
      staffAccountsFile,
    });

    // Absent live database (first-time restore): returns 0 and restores cleanly without --accept-newer.
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${clinicalFile}${suffix}`)) fs.unlinkSync(`${clinicalFile}${suffix}`);
    }
    assert.equal(countNewerAcceptedRows(clinicalFile, PHARMACY, snapC.envelope.createdAt, 'clinical'), 0);
    const firstRestore = restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      confirm: true,
      serviceStopped: true,
    });
    assert.equal(firstRestore.ok, true);
    assert.equal(firstRestore.newerAcceptedBeforeRestore, 0);

    // Noncanonical date strings compare cleanly via normalized epoch milliseconds (not lexicographical text).
    assert.equal(countNewerAcceptedRows(clinicalFile, PHARMACY, '2026-01-01 00:00:00Z', 'clinical'), 0);
    assert.equal(countNewerAcceptedRows(clinicalFile, PHARMACY, 'Jan 1, 2026 00:00:00 GMT', 'clinical'), 0);
    assert.equal(countNewerAcceptedRows(clinicalFile, PHARMACY, '2025-12-31T23:59:59Z', 'clinical'), 1);

    // Unverified legacy v1 snapshot with a forged future createdAt cannot bypass --accept-newer when overwriting existing DB,
    // while still working without --accept-newer on empty storage (tested above) and working with --accept-newer.
    const snapCBytes = decryptSnapshot(config.backupKey, PHARMACY, snapC.envelope);
    const legacyFutureSnap = encryptSnapshot(config.backupKey, PHARMACY, snapCBytes, {
      version: 1,
      createdAt: '2099-01-01T00:00:00.000Z',
    });
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: legacyFutureSnap,
      confirm: true,
      serviceStopped: true,
    }), /snapshot-capture-time-unverified/);
    assert.equal(restoreConnector({
      config,
      clinicalSnapshot: legacyFutureSnap,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }).ok, true);

    // Non-ENOENT / inaccessible paths at initial check and while copying MUST fail closed instead of returning 0.
    assert.throws(
      () => countNewerAcceptedRows(path.join(clinicalFile, 'impossible-child.sqlite'), PHARMACY, snapC.envelope.createdAt, 'clinical'),
      /restore-newer-row-check-unavailable/,
    );
    assert.throws(
      () => countNewerAcceptedRows(clinicalFile, PHARMACY, snapC.envelope.createdAt, 'clinical', {
        fsOps: { lstatSync: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } },
      }),
      /restore-newer-row-check-unavailable/,
    );
    assert.throws(
      () => countNewerAcceptedRows(clinicalFile, PHARMACY, snapC.envelope.createdAt, 'clinical', {
        fsOps: {
          lstatSync: (...a) => fs.lstatSync(...a),
          copyFileSync: () => { throw Object.assign(new Error('ebusy'), { code: 'EBUSY' }); },
        },
      }),
      /restore-newer-row-check-failed/,
    );

    // Existing live DB that cannot be inspected (corrupt main bytes / invalid snapshot time) MUST fail closed.
    fs.writeFileSync(clinicalFile, Buffer.from('corrupted-live-sqlite-bytes'), { mode: 0o600 });
    assert.throws(
      () => countNewerAcceptedRows(clinicalFile, PHARMACY, snapC.envelope.createdAt, 'clinical'),
      /restore-newer-row-check-failed/,
    );
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapC.envelope,
      confirm: true,
      serviceStopped: true,
    }), /restore-newer-row-check-failed/);

    // Invalid timestamp on existing DB also fails closed.
    assert.throws(
      () => countNewerAcceptedRows(clinicalFile, PHARMACY, 'not-a-date', 'clinical'),
      /restore-snapshot-timestamp-invalid/,
    );
  } finally {
    removeDir(dir);
  }
});
