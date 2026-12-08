import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { once } from 'node:events';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import {
  STAFF_FILE_FORMAT, STAFF_FILE_VERSION, loadStaffAccounts, verifyImportedPassword,
} from '../clinical/consultation/staff-accounts.mjs';

const RECLAMATIE_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PASSWORD = 'synthetic-imported-pass';
const PHARMACY = 'pharmacie-test-synthetique';
const ORIGIN = 'https://aipharmagent.com';

// Same derivation the source service performs (clinical-auth/auth-db.js): 16-byte salt, 32-byte
// scrypt key with N=32768, r=8, p=1.
function sourceHash(password, salt = randomBytes(16)) {
  return { salt, hash: scryptSync(password, salt, 32, RECLAMATIE_PARAMS) };
}

function writeAccounts(file, entries) {
  fs.writeFileSync(file, JSON.stringify({
    format: STAFF_FILE_FORMAT, version: STAFF_FILE_VERSION,
    source: 'reclamacie-clinical-auth', importedAt: new Date().toISOString(),
    accounts: entries.map((entry) => ({
      username: entry.username, pharmacyId: entry.pharmacyId, pharmacyName: entry.pharmacyName,
      salt: entry.salt.toString('hex'), hash: entry.hash.toString('hex'),
    })),
  }), { mode: 0o600 });
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-staff-test-'));
}

test('the imported verifier matches the source scrypt parameters and refuses other parameters', () => {
  const salt = randomBytes(16);
  const hash = scryptSync(PASSWORD, salt, 32, RECLAMATIE_PARAMS);
  assert.equal(verifyImportedPassword(PASSWORD, salt.toString('hex'), hash.toString('hex')), true);
  assert.equal(verifyImportedPassword('wrong-password', salt.toString('hex'), hash.toString('hex')), false);

  // A hash produced with Node's default scrypt parameters (the local test-account format) must not
  // be accepted: the imported verifier is pinned to the source parameters.
  const defaultHash = scryptSync(PASSWORD, salt, 32).toString('hex');
  assert.equal(verifyImportedPassword(PASSWORD, salt.toString('hex'), defaultHash), false);
  assert.equal(verifyImportedPassword(PASSWORD, 'zz', hash.toString('hex')), false);
});

test('the account file loads a verified username-to-pharmacy mapping and refuses unsafe shapes', () => {
  const dir = tempDir();
  try {
    const alpha = sourceHash(PASSWORD);
    const beta = sourceHash(PASSWORD);
    const file = path.join(dir, 'accounts.json');
    writeAccounts(file, [
      { username: 'pharmalpha', pharmacyId: 'pharmacie-alpha', pharmacyName: 'Pharmacie Alpha', ...alpha },
      { username: 'pharmbeta', pharmacyId: 'pharmacie-beta', pharmacyName: 'Pharmacie Beta', ...beta },
    ]);
    const loaded = loadStaffAccounts(file);
    assert.deepEqual(Object.keys(loaded.accounts).sort(), ['pharmalpha', 'pharmbeta']);
    assert.equal(loaded.accounts.pharmalpha.pharmacyId, 'pharmacie-alpha');
    assert.equal(loaded.accounts.pharmalpha.verify(PASSWORD), true);
    assert.equal(loaded.accounts.pharmalpha.verify('another-pass'), false);
    assert.equal(loaded.verifyMiss('anything'), false);
    assert.equal(loaded.pharmacies.get('pharmacie-beta'), 'Pharmacie Beta');

    const duplicate = path.join(dir, 'duplicate.json');
    writeAccounts(duplicate, [
      { username: 'same', pharmacyId: 'pharmacie-alpha', pharmacyName: 'A', ...sourceHash(PASSWORD) },
      { username: 'same', pharmacyId: 'pharmacie-beta', pharmacyName: 'B', ...sourceHash(PASSWORD) },
    ]);
    assert.throws(() => loadStaffAccounts(duplicate), /Duplicate/);

    const sharedTenant = path.join(dir, 'tenant.json');
    writeAccounts(sharedTenant, [
      { username: 'one', pharmacyId: 'pharmacie-alpha', pharmacyName: 'A', ...sourceHash(PASSWORD) },
      { username: 'two', pharmacyId: 'pharmacie-alpha', pharmacyName: 'A', ...sourceHash(PASSWORD) },
    ]);
    // Several accounts may share one pharmacy; the tenant mapping still comes from the file only.
    const shared = loadStaffAccounts(sharedTenant);
    assert.deepEqual(Object.keys(shared.accounts).sort(), ['one', 'two']);
    assert.equal(shared.accounts.one.pharmacyId, 'pharmacie-alpha');
    assert.equal(shared.accounts.two.pharmacyId, 'pharmacie-alpha');

    const badHex = path.join(dir, 'bad.json');
    const broken = JSON.parse(fs.readFileSync(file, 'utf8'));
    broken.accounts[0].hash = '00';
    fs.writeFileSync(badHex, JSON.stringify(broken));
    assert.throws(() => loadStaffAccounts(badHex), /credential format/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the import script copies only auth identifiers and hashes, is idempotent and leaves the source untouched', () => {
  const dir = tempDir();
  const source = path.join(dir, 'auth.sqlite');
  const out = path.join(dir, 'accounts.json');
  try {
    const db = new DatabaseSync(source);
    db.exec(`
      CREATE TABLE pharmacies (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE accounts (id INTEGER PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id), password_salt BLOB NOT NULL,
        password_hash BLOB NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE sessions (token_hash BLOB PRIMARY KEY, account_id INTEGER NOT NULL);
      CREATE TABLE patients (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    `);
    const alpha = sourceHash(PASSWORD);
    const beta = sourceHash('another-imported-pass');
    db.prepare('INSERT INTO pharmacies VALUES (?, ?, ?)').run('pharmacie-alpha', 'Pharmacie Alpha', Date.now());
    db.prepare('INSERT INTO pharmacies VALUES (?, ?, ?)').run('pharmacie-beta', 'Pharmacie Beta', Date.now());
    db.prepare('INSERT INTO accounts VALUES (1, ?, ?, ?, ?, ?)')
      .run('pharmalpha', 'pharmacie-alpha', alpha.salt, alpha.hash, Date.now());
    db.prepare('INSERT INTO accounts VALUES (2, ?, ?, ?, ?, ?)')
      .run('pharmbeta', 'pharmacie-beta', beta.salt, beta.hash, Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, 1)').run(randomBytes(32));
    db.prepare('INSERT INTO patients VALUES (1, ?)').run('SENTINEL-PATIENT-NAME');
    db.close();

    const script = fileURLToPath(new URL('../scripts/import-staff-accounts.mjs', import.meta.url));
    const before = fs.readFileSync(source);
    const names = path.join(dir, 'names.json');
    fs.writeFileSync(names, JSON.stringify({ 'pharmacie-alpha': 'Pharmacie Alpha confirmée' }));
    const first = execFileSync(process.execPath, [script, '--source', source, '--out', out, '--names', names], { encoding: 'utf8' });
    assert.match(first, /imported: 2 accounts \/ 2 pharmacies; source unchanged/);
    assert.equal(fs.readFileSync(source).equals(before), true);
    const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(saved.format, STAFF_FILE_FORMAT);
    assert.equal(saved.accounts.length, 2);
    // A display-name override replaces only the label; the source tenant id stays the binding.
    const verified = saved.accounts.find((entry) => entry.pharmacyId === 'pharmacie-alpha');
    assert.equal(verified.pharmacyName, 'Pharmacie Alpha confirmée');
    assert.equal(saved.accounts.find((entry) => entry.pharmacyId === 'pharmacie-beta').pharmacyName, 'Pharmacie Beta');
    assert.equal(JSON.stringify(saved).includes('SENTINEL-PATIENT-NAME'), false);
    assert.equal(JSON.stringify(saved).includes('token'), false);
    for (const entry of saved.accounts) {
      assert.match(entry.salt, /^[a-f0-9]{32}$/);
      assert.match(entry.hash, /^[a-f0-9]{64}$/);
      assert.equal(verifyImportedPassword(entry.username === 'pharmalpha' ? PASSWORD : 'another-imported-pass',
        entry.salt, entry.hash), true);
    }
    // The active source override pins the owner-confirmed label for the placeholder `default` tenant.
    const repoNames = JSON.parse(fs.readFileSync(new URL('../deploy/consultation/pharmacy-names.json', import.meta.url), 'utf8'));
    assert.equal(repoNames.default, 'Pharmacie Exemple Centre');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(out).mode & 0o777, 0o600);
    }

    // Idempotent account-only import: a second run replaces the snapshot without touching sessions,
    // patients or the source database.
    const second = execFileSync(process.execPath, [script, '--source', source, '--out', out, '--names', names], { encoding: 'utf8' });
    assert.match(second, /source unchanged/);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).accounts.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP staff login verifies imported hashes and keeps the mapping server-side', async (t) => {
  const dir = tempDir();
  const file = path.join(dir, 'accounts.json');
  const alpha = sourceHash(PASSWORD);
  const beta = sourceHash('beta-imported-pass');
  writeAccounts(file, [
    { username: 'pharmalpha', pharmacyId: 'pharmacie-alpha', pharmacyName: 'Pharmacie Alpha', ...alpha },
    { username: 'pharmbeta', pharmacyId: 'pharmacie-beta', pharmacyName: 'Pharmacie Beta', ...beta },
  ]);
  const loaded = loadStaffAccounts(file);
  const store = new ConsultationStore(':memory:');
  for (const id of ['pharmacie-alpha', 'pharmacie-beta']) store.ensurePharmacy(id, id);
  const service = createConsultationService({ store });
  const routerApp = express();
  const { createConsultationApp } = await import('../clinical/consultation/http.mjs');
  const { createStaffAuth } = await import('../clinical/consultation/staff-auth.mjs');
  routerApp.use('/consultation', createConsultationApp({
    store, service, staffAccounts: loaded.accounts,
    staffVerifyMiss: loaded.verifyMiss,
    staffAuth: createStaffAuth({
      store, accounts: loaded.accounts,
      verifyMiss: loaded.verifyMiss, verifyMissAsync: loaded.verifyMissAsync,
    }),
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  }));
  const server = routerApp.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const login = (body) => fetch(`${base}/consultation/api/staff/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body),
  });
  const accepted = await login({ username: 'PharmAlpha', password: PASSWORD });
  assert.equal(accepted.status, 200);
  const data = await accepted.json();
  assert.equal(data.pharmacyId, 'pharmacie-alpha');
  assert.equal(data.pharmacyName, 'Pharmacie Alpha');
  const cookie = accepted.headers.get('set-cookie').split(';')[0];

  const queue = await fetch(`${base}/consultation/api/staff/queue?status=submitted`, { headers: { cookie } });
  assert.equal(queue.status, 200);
  assert.deepEqual((await queue.json()).consultations, []);

  assert.equal((await login({ username: 'pharmalpha', password: 'wrong-password' })).status, 401);
  assert.equal((await login({ username: 'unknown', password: PASSWORD })).status, 401);
  assert.equal((await login({ username: 'pharmbeta', password: PASSWORD })).status, 401);
  assert.equal((await login({ username: 'pharmalpha', password: PASSWORD })).status, 200);
});
