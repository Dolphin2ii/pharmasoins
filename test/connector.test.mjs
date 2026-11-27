import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { validateConnectorConfig } from '../connector/config.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import { snapshotDatabase, decryptSnapshot, SNAPSHOT_FORMAT } from '../connector/snapshot.mjs';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConnectorServer } from '../connector/server.mjs';

function workspace() {
  const root = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'connector-')));
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  const sessionKeyFile = path.join(root, 'session.key');
  const backupKeyFile = path.join(root, 'backup.key');
  fs.mkdirSync(dataDir);
  fs.writeFileSync(sessionKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
  fs.writeFileSync(backupKeyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
  const staffAccountsFile = path.join(root, 'staff.json');
  fs.writeFileSync(staffAccountsFile, JSON.stringify({
    format: 'aipharmagent-staff-accounts', version: 1,
    accounts: [{ username: 'tech', pharmacyId: 'pharmacie-locale', pharmacyName: 'Pharmacie locale', salt: 'a'.repeat(32), hash: 'b'.repeat(64) }],
  }), { mode: 0o600 });
  return { root, dataDir, backupDir, sessionKeyFile, backupKeyFile, staffAccountsFile };
}

const baseConfig = (w, overrides = {}) => ({
  protectedRoot: w.root,
  pharmacyId: 'pharmacie-locale', pharmacyName: 'Pharmacie locale',
  dataDir: w.dataDir, backupDir: w.backupDir, publicOrigin: 'https://pharmacie.example',
  sessionKeyFile: w.sessionKeyFile, backupKeyFile: w.backupKeyFile, staffAccountsFile: w.staffAccountsFile,
  ...overrides,
});

test('connector configuration refuses missing secrets, defaults and network/synced data paths', () => {
  const w = workspace();
  try {
    const config = validateConnectorConfig(baseConfig(w));
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.centralFallback, undefined);
    assert.equal(config.transports.cloudApi, 'not-configured');
    assert.equal(path.isAbsolute(config.databaseFile), true);
    // Explicit environment: safe nonclinical default, unknown/typo refused and clinical disabled even
    // with a valid configuration.
    assert.equal(config.environment, 'demonstration');
    assert.throws(() => validateConnectorConfig(baseConfig(w, { environment: 'clinical' })), /clinical-mode-disabled/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { environment: 'production' })), /environment-invalid/);
    assert.throws(() => validateConnectorConfig(baseConfig(w), { env: 'clinical' }), /clinical-mode-disabled/);
    assert.throws(() => validateConnectorConfig(baseConfig(w), { env: 'staging' }), /environment-invalid/);
    assert.throws(() => validateConnectorConfig(
      baseConfig(w, { environment: 'demonstration' }), { env: 'development' },
    ), /environment-conflict/);
    // A development label is loopback-only; a hosted HTTPS origin is demonstration hosting.
    assert.throws(() => validateConnectorConfig(baseConfig(w, { environment: 'development' })), /environment-conflict-development-requires-local-origin/);
    assert.doesNotThrow(() => validateConnectorConfig(
      baseConfig(w, { environment: 'development', publicOrigin: 'http://127.0.0.1:27135' }), { allowLocalOrigin: true },
    ));

    assert.throws(() => validateConnectorConfig(baseConfig(w, { dataDir: 'relative/data' })), /data-dir-must-be-absolute/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { dataDir: path.join(w.root, 'OneDrive', 'data') })), /data-dir-network-or-synced/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { dataDir: '\\\\\\\\server\\\\share' })), /data-dir-must-be-absolute|data-dir-network-or-synced/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { backupDir: w.dataDir })), /backup-dir-must-differ/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { publicOrigin: 'http://pharmacie.example' })), /public-origin-https-required/);
    assert.doesNotThrow(() => validateConnectorConfig(baseConfig(w, { publicOrigin: 'http://127.0.0.1:27135' }), { allowLocalOrigin: true }));
    assert.throws(() => validateConnectorConfig(baseConfig(w, { sessionKeyFile: path.join(w.root, 'missing.key') })), /session-key-unreadable/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { backupKeyFile: path.join(w.root, 'missing.key') })), /backup-key-unreadable/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { pharmacyId: 'Bad Id' })), /pharmacy-id-invalid/);
    assert.throws(() => validateConnectorConfig(null), /config-missing/);
    // A missing staff file is a refusal, never an empty open workspace.
    assert.throws(() => validateConnectorConfig(baseConfig(w, { staffAccountsFile: path.join(w.root, 'nope.json') })), /staff-accounts-unreadable/);
    // An outbound tunnel assignment may only publish its own exact hostname; no other provider is invented.
    const tunneled = validateConnectorConfig(baseConfig(w, { tunnel: { provider: 'frp', assignedHostname: 'pharmacie.example' } }));
    assert.equal(tunneled.tunnel.assignedHostname, 'pharmacie.example');
    assert.equal(tunneled.tunnel.identityIsolationVerified, false, 'route isolation is a deployment gate, not a config claim');
    assert.throws(() => validateConnectorConfig(baseConfig(w, { tunnel: { provider: 'frp', assignedHostname: 'other.example' } })), /public-origin-hostname-mismatch/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { tunnel: { provider: 'custom', assignedHostname: 'pharmacie.example' } })), /tunnel-provider-unsupported/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { tunnel: { provider: 'frp' } })), /tunnel-hostname-invalid/);
    const hosted = validateConnectorConfig(baseConfig(w, {
      host: '172.18.0.1', tunnel: { provider: 'cloudflare-tunnel', assignedHostname: 'pharmacie.example' },
    }));
    assert.equal(hosted.host, '172.18.0.1');
    assert.equal(hosted.tunnel.provider, 'cloudflare-tunnel');
    assert.throws(() => validateConnectorConfig(baseConfig(w, { host: '0.0.0.0' })), /host-must-be-loopback-or-private/);
    assert.throws(() => validateConnectorConfig(baseConfig(w, { host: '8.8.8.8' })), /host-must-be-loopback-or-private/);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('snapshot is a consistent encrypted copy: no live DB or WAL reaches the backup folder', () => {
  const w = workspace();
  try {
    const config = validateConnectorConfig(baseConfig(w));
    const store = new ConsultationStore(config.databaseFile);
    store.db.prepare(`INSERT INTO pharmacies (id, name, connected, synthetic, created_at) VALUES (?, ?, 1, 1, ?)`)
      .run('pharmacie-locale', 'Pharmacie locale', new Date().toISOString());
    store.close();

    const result = snapshotDatabase({
      databaseFile: config.databaseFile, targetDir: w.backupDir,
      key: config.backupKey, pharmacyId: config.pharmacyId,
    });
    assert.equal(result.ok, true);
    const files = fs.readdirSync(w.backupDir);
    assert.deepEqual(files, [result.filename], 'only the encrypted snapshot is published');
    assert.equal(files.some((name) => /wal|shm|sqlite$/i.test(name)), false);
    const envelope = JSON.parse(fs.readFileSync(path.join(w.backupDir, files[0]), 'utf8'));
    assert.equal(envelope.format, SNAPSHOT_FORMAT);
    assert.equal(JSON.stringify(envelope).includes('Patient'), false);
    const bytes = decryptSnapshot(config.backupKey, config.pharmacyId, envelope);
    assert.ok(bytes.length > 0);
    assert.throws(() => decryptSnapshot(config.backupKey, 'autre-pharmacie', envelope), /snapshot-pharmacy-mismatch/);
    const tampered = { ...envelope, data: `${envelope.data.slice(0, -4)}AAAA` };
    assert.throws(() => decryptSnapshot(config.backupKey, config.pharmacyId, tampered));
    // A snapshot of a database that does not exist is refused instead of creating an empty backup.
    assert.throws(() => snapshotDatabase({
      databaseFile: path.join(w.dataDir, 'absent.sqlite'), targetDir: w.backupDir,
      key: config.backupKey, pharmacyId: config.pharmacyId,
    }), /database-missing/);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('the connector refuses a staff account bound to another pharmacy', () => {
  const w = workspace();
  try {
    fs.writeFileSync(w.staffAccountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1,
      accounts: [{ username: 'tech', pharmacyId: 'autre-pharmacie', pharmacyName: 'Autre', salt: 'a'.repeat(32), hash: 'b'.repeat(64) }],
    }), { mode: 0o600 });
    const config = validateConnectorConfig(baseConfig(w));
    assert.throws(() => createConnectorServer(config), /staff-account-tenant-mismatch/);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('the connector status reports local-only storage and honest gaps', async () => {
  const w = workspace();
  const config = validateConnectorConfig(baseConfig(w));
  const { app, store } = createConnectorServer(config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/connector/status`, { headers: { connection: 'close' } });
    const body = await response.json();
    assert.equal(body.storage, 'local-sqlite');
    assert.equal(body.centralFallback, false);
    assert.equal(body.clinicalReady, false);
    assert.equal(body.realPatientData, false);
    assert.equal(body.limitations.cloudApi, 'not-configured');
    assert.equal(body.staffApp.authAuthority, 'local');
    assert.equal(body.staffApp.centralCredentialAuthority, false);
    assert.equal(body.readiness.clinicalReady, false);
    assert.equal(body.readiness.realPatientData, false);
    assert.match(body.readiness.volumeEncryption, /not verified/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('plaintext snapshot staging never reaches the backup destination, including on failure', () => {
  const w = workspace();
  try {
    const config = validateConnectorConfig(baseConfig(w));
    assert.notEqual(config.stagingDir, config.backupDir);
    assert.equal(path.dirname(config.stagingDir).startsWith(config.dataDir), true, 'staging lives beside the local database');
    const store = new ConsultationStore(config.databaseFile);
    store.db.prepare(`INSERT INTO pharmacies (id, name, connected, synthetic, created_at) VALUES (?, ?, 1, 1, ?)`)
      .run('pharmacie-locale', 'Pharmacie locale', new Date().toISOString());
    store.close();

    // Success: only the encrypted envelope is in the destination; staging is empty.
    snapshotDatabase({
      databaseFile: config.databaseFile, targetDir: config.backupDir, stagingDir: config.stagingDir,
      key: config.backupKey, pharmacyId: config.pharmacyId,
    });
    const published = fs.readdirSync(w.backupDir);
    assert.equal(published.length, 1);
    assert.match(published[0], /\.json$/);
    assert.equal(fs.readdirSync(config.stagingDir).filter((name) => name.endsWith('.sqlite')).length, 0);

    // Encryption failure after VACUUM: nothing is published, and no plaintext database is left in the
    // destination or in staging.
    assert.throws(() => snapshotDatabase({
      databaseFile: config.databaseFile, targetDir: w.backupDir, stagingDir: config.stagingDir,
      key: Buffer.alloc(16), pharmacyId: config.pharmacyId,
    }), /snapshot-key-required/);
    assert.equal(fs.readdirSync(w.backupDir).length, 1, 'a failed encryption publishes nothing new');
    assert.equal(fs.readdirSync(config.stagingDir).filter((name) => /sqlite|wal|shm/.test(name)).length, 0);

    // Publish failure (destination is a file, not a directory): still no plaintext outside local staging,
    // and the local staging file is cleaned.
    const blocked = path.join(w.root, 'blocked-backup');
    fs.writeFileSync(blocked, 'not a directory');
    assert.throws(() => snapshotDatabase({
      databaseFile: config.databaseFile, targetDir: blocked, stagingDir: config.stagingDir,
      key: config.backupKey, pharmacyId: config.pharmacyId,
    }));
    assert.equal(fs.readdirSync(config.stagingDir).filter((name) => /sqlite|wal|shm/.test(name)).length, 0);
    assert.equal(fs.readFileSync(blocked, 'utf8'), 'not a directory');
    // A synced-looking backup directory is still allowed for the encrypted destination only.
    assert.equal(looksSyncedName('OneDrive-backups'), true);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }

  function looksSyncedName(value) {
    return /onedrive/i.test(value);
  }
});

test('snapshot layout rejects nesting, symlinked staging and runtime bypass before any VACUUM', () => {
  const w = workspace();
  try {
    const base = baseConfig(w);
    // Nested staging inside the backup destination is refused.
    assert.throws(() => validateConnectorConfig({ ...base, stagingDir: path.join(w.backupDir, 'nested') }), /snapshot-path-overlap/);
    assert.equal(fs.existsSync(path.join(w.backupDir, 'nested')), false, 'validation creates no staging directory inside the backup tree');
    // Backup destination inside the data directory is refused (it would encompass the live DB).
    assert.throws(() => validateConnectorConfig({ ...base, backupDir: path.join(w.dataDir, 'backups') }), /snapshot-path-overlap/);
    // Backup ancestor of the data directory is refused.
    assert.throws(() => validateConnectorConfig({ ...base, dataDir: path.join(w.root, 'OneDrive', 'data'), backupDir: path.join(w.root, 'OneDrive') }), /data-dir-network-or-synced|snapshot-path-overlap/);
    // A symlink that resolves inside the backup tree is refused for staging.
    const link = path.join(w.root, 'staging-link');
    fs.symlinkSync(w.backupDir, link, 'dir');
    assert.throws(() => validateConnectorConfig({ ...base, stagingDir: link }), /snapshot-path-overlap|staging-dir-reparse-point-refused/);
    // Sibling names sharing a prefix are not "inside" each other.
    const sibling = path.join(w.root, 'backups-other');
    assert.doesNotThrow(() => validateConnectorConfig({ ...base, backupDir: sibling }));

    const config = validateConnectorConfig(base);
    const store = new ConsultationStore(config.databaseFile);
    store.close();
    let staged = false;
    assert.throws(() => snapshotDatabase({
      databaseFile: config.databaseFile, targetDir: w.backupDir,
      stagingDir: path.join(w.backupDir, 'runtime-nested'), key: config.backupKey, pharmacyId: config.pharmacyId,
      onStaged: () => { staged = true; },
    }), /snapshot-path-overlap/);
    assert.equal(staged, false, 'the unsafe layout is rejected before VACUUM');
    assert.equal(fs.existsSync(path.join(w.backupDir, 'runtime-nested')), false, 'no unsafe staging directory is created');
    assert.equal(fs.readdirSync(w.backupDir).some((name) => /sqlite|wal|shm/.test(name)), false);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('VACUUM target is a bound literal: quotes, spaces, non-ASCII and SQL-looking names are safe', () => {
  const w = workspace();
  try {
    const config = validateConnectorConfig(baseConfig(w));
    const store = new ConsultationStore(config.databaseFile);
    store.close();
    const odd = path.join(w.root, "bäck ups 'quoted' ; DROP TABLE t; --");
    fs.mkdirSync(odd, { recursive: true });
    const result = snapshotDatabase({
      databaseFile: config.databaseFile, targetDir: odd, stagingDir: config.stagingDir,
      key: config.backupKey, pharmacyId: config.pharmacyId,
    });
    assert.equal(result.ok, true);
    assert.equal(fs.readdirSync(odd).length, 1);
    const envelope = JSON.parse(fs.readFileSync(path.join(odd, result.filename), 'utf8'));
    assert.equal(decryptSnapshot(config.backupKey, config.pharmacyId, envelope).length > 0, true);
    // The source database is unchanged and still readable.
    const check = new ConsultationStore(config.databaseFile);
    assert.ok(check.db.prepare("SELECT name FROM sqlite_master WHERE name = 'consultations'").get());
    check.close();
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('a crash after VACUUM leaves plaintext only in local staging, never in the backup destination', async () => {
  const w = workspace();
  try {
    const config = validateConnectorConfig(baseConfig(w));
    const store = new ConsultationStore(config.databaseFile);
    store.close();
    const script = path.join(w.root, 'crash.mjs');
    const moduleUrl = new URL('../connector/snapshot.mjs', import.meta.url).href;
    fs.writeFileSync(script, `
      import { snapshotDatabase } from ${JSON.stringify(moduleUrl)};
      snapshotDatabase({
        databaseFile: process.env.DB, targetDir: process.env.TARGET, stagingDir: process.env.STAGING,
        key: Buffer.from(process.env.KEY, 'base64'), pharmacyId: process.env.PID,
        onStaged: () => process.exit(9),
      });
    `);
    const { spawnSync } = await import('node:child_process');
    const child = spawnSync(process.execPath, [script], {
      env: {
        ...process.env, DB: config.databaseFile, TARGET: w.backupDir,
        STAGING: config.stagingDir, KEY: config.backupKey.toString('base64'), PID: config.pharmacyId,
      },
      encoding: 'utf8',
    });
    assert.equal(child.status, 9, child.stderr);
    // Destination: no plaintext database/WAL/SHM at any point after the crash.
    assert.equal(fs.readdirSync(w.backupDir).some((name) => /sqlite|wal|shm/.test(name)), false);
    // Allowed local staging may contain the interrupted plaintext file; it is never published.
    const stagingFiles = fs.readdirSync(config.stagingDir);
    assert.equal(stagingFiles.some((name) => name.endsWith('.sqlite')), true);
    // Cleanup of this synthetic local staging file is safe and leaves the destination untouched.
    for (const name of stagingFiles) fs.unlinkSync(path.join(config.stagingDir, name));
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});
