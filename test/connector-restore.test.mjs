import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { snapshotDatabase, encryptSnapshot } from '../connector/snapshot.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import { restoreDatabase } from '../connector/restore.mjs';

const PHARMACY = 'pharmacie-fictive';

function workspace() {
  const root = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'restore-')));
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  fs.mkdirSync(data, { recursive: true });
  const key = randomBytes(32);
  const databaseFile = path.join(data, 'consultation.sqlite');
  const store = new ConsultationStore(databaseFile);
  store.ensurePharmacy(PHARMACY, 'Pharmacie fictive');
  store.insertSystemAccount({
    id: '00000000-0000-4000-8000-000000000001', emailNormalized: 'synthetic+restore@invalid.local',
    passwordHash: 'disabled:synthetic', locale: 'fr', createdAt: new Date().toISOString(),
    disabledAt: new Date().toISOString(),
  });
  store.insertConsultation({
    id: '11111111-1111-4111-8111-111111111111',
    accountId: '00000000-0000-4000-8000-000000000001',
    locale: 'fr', publicAnswers: { reason: 'Motif fictif restauré' }, privateAnswers: {},
    kind: 'consultation', formVersion: 'consultation-v1', createdAt: new Date().toISOString(),
  });
  store.db.prepare('UPDATE consultations SET pharmacy_id = ? WHERE id = ?')
    .run(PHARMACY, '11111111-1111-4111-8111-111111111111');
  store.close();
  return { root, data, backups, key, databaseFile };
}

test('a consistent snapshot restores into a new database and preserves the original', () => {
  const w = workspace();
  try {
    const snapshot = snapshotDatabase({
      databaseFile: w.databaseFile, targetDir: w.backups, key: w.key, pharmacyId: PHARMACY,
    });
    const envelope = JSON.parse(fs.readFileSync(path.join(w.backups, snapshot.filename), 'utf8'));
    const target = path.join(w.data, 'restored.sqlite');
    const result = restoreDatabase({
      snapshot: envelope, key: w.key, pharmacyId: PHARMACY, databaseFile: target, confirm: true,
    });
    assert.equal(result.ok, true);
    assert.equal(result.verified.integrity, 'ok');
    const store = new ConsultationStore(target);
    try {
      const row = store.db.prepare('SELECT public_answers FROM consultations WHERE id = ?')
        .get('11111111-1111-4111-8111-111111111111');
      assert.match(row.public_answers, /Motif fictif restauré/);
    } finally {
      store.close();
    }
    // The live file is untouched by a restore into a different path, and no temporary file remains.
    assert.equal(fs.existsSync(w.databaseFile), true);
    assert.deepEqual(fs.readdirSync(w.data).filter((name) => name.startsWith('.restore-')), []);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('wrong key, wrong pharmacy, tampered bytes and a live connector are refused without a write', () => {
  const w = workspace();
  try {
    const snapshot = snapshotDatabase({
      databaseFile: w.databaseFile, targetDir: w.backups, key: w.key, pharmacyId: PHARMACY,
    });
    const envelope = JSON.parse(fs.readFileSync(path.join(w.backups, snapshot.filename), 'utf8'));
    const before = fs.readFileSync(w.databaseFile);
    assert.throws(() => restoreDatabase({
      snapshot: envelope, key: randomBytes(32), pharmacyId: PHARMACY, databaseFile: w.databaseFile, confirm: true,
    }), /snapshot|Unsupported|bad decrypt|integrity/i);
    assert.throws(() => restoreDatabase({
      snapshot: envelope, key: w.key, pharmacyId: 'autre-pharmacie', databaseFile: w.databaseFile, confirm: true,
    }), /snapshot-pharmacy-mismatch/);
    const tampered = { ...envelope, sha256: 'f'.repeat(64) };
    assert.throws(() => restoreDatabase({
      snapshot: tampered, key: w.key, pharmacyId: PHARMACY, databaseFile: w.databaseFile, confirm: true,
    }), /snapshot-integrity/);
    assert.throws(() => restoreDatabase({
      snapshot: envelope, key: w.key, pharmacyId: PHARMACY, databaseFile: w.databaseFile, confirm: false,
    }), /restore-unconfirmed/);
    assert.throws(() => restoreDatabase({
      snapshot: envelope, key: w.key, pharmacyId: PHARMACY, databaseFile: w.databaseFile, confirm: true,
      isRunning: () => true,
    }), /restore-connector-running/);
    assert.deepEqual(fs.readFileSync(w.databaseFile), before, 'the live database was never modified');
    // A valid restore over an existing database keeps the previous file beside it.
    const result = restoreDatabase({
      snapshot: envelope, key: w.key, pharmacyId: PHARMACY, databaseFile: w.databaseFile, confirm: true,
    });
    assert.equal(result.ok, true);
    assert.ok(result.originalPreservedAs);
    assert.equal(fs.existsSync(result.originalPreservedAs), true);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('a snapshot of another tenant or with a foreign case is refused', () => {
  const w = workspace();
  try {
    const bytes = fs.readFileSync(w.databaseFile);
    const foreign = encryptSnapshot(w.key, PHARMACY, bytes);
    // The tenant id in the envelope is authenticated; a wrong id fails before verification.
    assert.throws(() => restoreDatabase({
      snapshot: foreign, key: w.key, pharmacyId: 'autre-pharmacie', databaseFile: path.join(w.data, 'x.sqlite'), confirm: true,
    }), /snapshot-pharmacy-mismatch/);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});
