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
import { snapshotDatabase } from '../connector/snapshot.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import {
  preflightSnapshot, replaceDatabaseWithRollback, restoreConnector, restoreDatabase, verifyDatabasePair,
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

function snapshot(file, dir, key, pharmacyId = PHARMACY) {
  const result = snapshotDatabase({
    databaseFile: file, targetDir: path.join(dir, 'snapshots'),
    stagingDir: path.join(dir, 'staging'), key, pharmacyId,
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

test('newer-clinical/older-intake mismatch is refused while legitimately purged older clinical rows stay restorable', () => {
  const dir = tempDir();
  const key = randomBytes(32);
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

    const oldCaseId = randomUUID();
    const oldSubId = 'sub-old-1';
    const oldHash = '1'.repeat(64);
    const oldConsultId = randomUUID();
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
      intakeOld.insertCase({
        id: oldCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-10-01T08:00:00.000Z', expiresAt: '2026-10-02T08:00:00.000Z',
      });
      intakeOld.insertSubmission({
        caseId: oldCaseId, pharmacyId: PHARMACY, submissionId: oldSubId, payloadHash: oldHash,
        at: '2026-10-01T08:05:00.000Z',
      });
      storeOld.insertConsultation({
        id: oldConsultId, accountId, locale: 'fr', publicAnswers: { reason: 'Ancien cas' },
        privateAnswers: { fullName: 'Patient Ancien' }, kind: 'consultation', channel: 'web',
        createdAt: '2026-10-01T08:06:00.000Z',
      });
      storeOld.db.prepare(
        'UPDATE consultations SET pharmacy_id = ?, submission_id = ?, submission_hash = ?, intake_case_id = ?, submitted_at = ? WHERE id = ?',
      ).run(PHARMACY, oldSubId, oldHash, oldCaseId, '2026-10-01T08:06:00.000Z', oldConsultId);
      intakeOld.setSubmissionState({
        caseId: oldCaseId, state: 'committed', consultationId: oldConsultId, at: '2026-10-01T08:06:00.000Z',
      });
      intakeOld.markCaseSubmitted({ caseId: oldCaseId, at: '2026-10-01T08:06:00.000Z' });

      // T1 active draft still open in intake at T1 snapshot time.
      intakeOld.insertCase({
        id: laterActiveCaseId, pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
        createdAt: '2026-10-01T09:00:00.000Z', expiresAt: '2026-10-02T09:00:00.000Z',
      });
    } finally {
      intakeOld.close();
      storeOld.close();
    }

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

    // T1 intake copy where the older committed case has been legitimately purged, while laterActiveCaseId is still an active draft.
    const copiesDir = path.join(dir, 'copies');
    fs.mkdirSync(copiesDir, { recursive: true });
    const t1PurgedIntakeDb = path.join(copiesDir, 't1-purged-intake.sqlite');
    fs.copyFileSync(intakeFile, t1PurgedIntakeDb);
    const intakeT1Purged = new IntakeStore(t1PurgedIntakeDb);
    try {
      intakeT1Purged.db.prepare('DELETE FROM intake_tracking WHERE case_id = ?').run(oldCaseId);
      intakeT1Purged.db.prepare('DELETE FROM intake_submissions WHERE case_id = ?').run(oldCaseId);
      intakeT1Purged.db.prepare('DELETE FROM intake_cases WHERE id = ?').run(oldCaseId);
    } finally {
      intakeT1Purged.close();
    }
    const snapIntakeT1ActiveRaw = snapshot(t1PurgedIntakeDb, path.join(dir, 'snap-i-t1-active'), config.backupKey);
    const snapIntakeT1Active = {
      ...snapIntakeT1ActiveRaw,
      envelope: { ...snapIntakeT1ActiveRaw.envelope, createdAt: '2026-10-01T09:30:00.000Z' },
    };

    // Clean T1 intake snapshot containing only the purged older state (no active draft).
    const t1CleanIntakeDb = path.join(copiesDir, 't1-clean-intake.sqlite');
    fs.copyFileSync(t1PurgedIntakeDb, t1CleanIntakeDb);
    const intakeT1Clean = new IntakeStore(t1CleanIntakeDb);
    try {
      intakeT1Clean.db.prepare('DELETE FROM intake_tracking WHERE case_id = ?').run(laterActiveCaseId);
      intakeT1Clean.db.prepare('DELETE FROM intake_submissions WHERE case_id = ?').run(laterActiveCaseId);
      intakeT1Clean.db.prepare('DELETE FROM intake_cases WHERE id = ?').run(laterActiveCaseId);
    } finally {
      intakeT1Clean.close();
    }
    const snapIntakeT1PurgedOnlyRaw = snapshot(t1CleanIntakeDb, path.join(dir, 'snap-i-t1-purged'), config.backupKey);
    const snapIntakeT1PurgedOnly = {
      ...snapIntakeT1PurgedOnlyRaw,
      envelope: { ...snapIntakeT1PurgedOnlyRaw.envelope, createdAt: '2026-10-01T09:30:00.000Z' },
    };

    // Clinical T2a: laterActiveCaseId has already been committed.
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
    const snapClinicalWithT2DraftSubmitted = snapshot(clinicalFile, path.join(dir, 'snap-c-t2-draft'), config.backupKey);

    // Clinical T2b: post-intakeSnapshot case created & submitted after intakeSnapshot.createdAt, absent from T1 intake.
    const clinicalT2PostOnlyDb = path.join(copiesDir, 'c-t2-post-only.sqlite');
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
    const snapClinicalPostIntakeCase = snapshot(clinicalT2PostOnlyDb, path.join(dir, 'snap-c-t2-post'), config.backupKey);

    // Clinical T1/T2c: only older row (<= intakeSnapshot.createdAt) legitimately purged from intake.
    const clinicalPurgedAllowedDb = path.join(copiesDir, 'c-purged-allowed.sqlite');
    fs.copyFileSync(clinicalFile, clinicalPurgedAllowedDb);
    const storePurgedAllowed = new ConsultationStore(clinicalPurgedAllowedDb);
    try {
      storePurgedAllowed.db.prepare('DELETE FROM consultations WHERE id = ?').run(laterConsultId);
    } finally {
      storePurgedAllowed.close();
    }
    const snapClinicalPurgedOnly = snapshot(clinicalPurgedAllowedDb, path.join(dir, 'snap-c-purged-only'), config.backupKey);

    // (clinical T2, intake T1): draft in T1 intake was already committed in clinical T2 -> refused without touching live files.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalWithT2DraftSubmitted.envelope,
      intakeSnapshot: snapIntakeT1Active.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:clinical-intake-diverged');

    // (clinical T2, intake T1): case created & submitted after intakeSnapshot.createdAt is absent from T1 -> refused.
    assert.throws(() => restoreConnector({
      config,
      clinicalSnapshot: snapClinicalPostIntakeCase.envelope,
      intakeSnapshot: snapIntakeT1PurgedOnly.envelope,
      confirm: true,
      serviceStopped: true,
      acceptNewer: true,
    }), (err) => err.code === 'restore-pair-mismatch' && err.message === 'restore-pair-mismatch:clinical-ahead-of-intake-snapshot');

    // Older clinical row (<= intakeSnapshot.createdAt) legitimately purged from intake -> restore succeeds cleanly.
    const okRes = restoreConnector({
      config,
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
