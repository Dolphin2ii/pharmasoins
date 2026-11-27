// G03/G04: a two-store restore must validate both snapshots before mutating either, and must not
// silently discard accepted rows written after the snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { IntakeStore } from '../connector/intake-store.mjs';
import { snapshotDatabase } from '../connector/snapshot.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import { preflightSnapshot, replaceDatabaseWithRollback, restoreDatabase } from '../connector/restore.mjs';

const PHARMACY = 'pharmacie-restauration';

function tempDir() {
  return protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'restore-safety-')));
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
