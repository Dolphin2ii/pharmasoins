import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { STAFF_FILE_FORMAT, STAFF_FILE_VERSION } from '../clinical/consultation/staff-accounts.mjs';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { validateConnectorConfig, loadConnectorConfig } from '../connector/config.mjs';
import { CREDENTIALS_FORMAT, loadRelayCredentials } from '../connector/enrollment.mjs';
import { loadOrCreateIdentity, rotateIdentity } from '../connector/identity.mjs';
import { IntakeStore } from '../connector/intake-store.mjs';
import { decryptSnapshot, snapshotDatabase } from '../connector/snapshot.mjs';
import { restoreDatabase } from '../connector/restore.mjs';
import { startConnector } from '../connector/server.mjs';
import {
  assertPrivateFileAccess,
  assertSafeRawPath,
  assertWindowsProtectedPaths,
  ensureProtectedDirectory,
  isWindows,
  protectTestDirectory,
  writePrivateFileAtomic,
} from '../connector/win-security.mjs';

const IS_WIN = isWindows();

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function makeStaffAccounts(pharmacyId) {
  const salt = randomBytes(16);
  const hash = scryptSync('Fictif-Pass-1234!', salt, 32);
  return {
    format: STAFF_FILE_FORMAT,
    version: STAFF_FILE_VERSION,
    accounts: [{
      username: 'pharmacien-demo',
      pharmacyId,
      pharmacyName: 'Pharmacie Win Guard (fictive)',
      salt: salt.toString('hex'),
      hash: hash.toString('hex'),
      role: 'pharmacist',
    }],
  };
}

function setupFixture(prefix = 'win-sec-') {
  const root = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  const stagingDir = path.join(root, 'staging');
  const sessionKeyFile = path.join(root, 'session.key');
  const backupKeyFile = path.join(root, 'backup.key');
  const staffAccountsFile = path.join(root, 'staff.json');
  const pharmacyId = 'pharmacie-win-guard';

  writePrivateFileAtomic(sessionKeyFile, `${randomBytes(32).toString('base64')}\n`, { field: 'session-key' });
  writePrivateFileAtomic(backupKeyFile, `${randomBytes(32).toString('base64')}\n`, { field: 'backup-key' });
  writePrivateFileAtomic(staffAccountsFile, `${JSON.stringify(makeStaffAccounts(pharmacyId), null, 2)}\n`, { field: 'staff' });

  return {
    root,
    pharmacyId,
    dataDir,
    backupDir,
    stagingDir,
    sessionKeyFile,
    backupKeyFile,
    staffAccountsFile,
  };
}

function baseInput(fixture, port, overrides = {}) {
  return {
    pharmacyId: fixture.pharmacyId,
    pharmacyName: 'Pharmacie Win Guard (fictive)',
    protectedRoot: fixture.root,
    dataDir: fixture.dataDir,
    backupDir: fixture.backupDir,
    stagingDir: fixture.stagingDir,
    publicOrigin: `http://127.0.0.1:${port}`,
    port,
    sessionKeyFile: fixture.sessionKeyFile,
    backupKeyFile: fixture.backupKeyFile,
    staffAccountsFile: fixture.staffAccountsFile,
    profile: { phone: '5145550199', address: '1 rue Fictive', city: 'Montréal', publish: false },
    ...overrides,
  };
}

function icacls(args) {
  execFileSync('icacls.exe', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('pre-normalization path guard rejects UNC, device, rooted-without-drive, drive-relative, and synced paths with zero writes', async () => {
  const fixture = setupFixture();
  try {
    const port = await freePort();
    const rawHost = process.platform === 'win32'
      ? [
          ['UNC path', '\\\\fileserver\\share\\pharmasoins-never-create', /network-or-synced/],
          ['forward UNC path', '//fileserver/share/pharmasoins-never-create', /network-or-synced/],
          ['device extended path', '\\\\?\\C:\\pharmasoins-never-create', /device-path-refused/],
          ['device namespace path', '\\\\.\\pipe\\pharmasoins-never-create', /device-path-refused/],
          ['rooted without drive', '\\pharmasoins-never-create', /must-be-absolute/],
          ['forward rooted without drive', '/pharmasoins-never-create', /must-be-absolute/],
          ['drive-relative path', 'C:pharmasoins-relative-never-create', /must-be-absolute/],
          ['OneDrive synced path', path.join(fixture.root, 'OneDrive', 'data'), /network-or-synced/],
          ['Dropbox synced path', path.join(fixture.root, 'Dropbox', 'data'), /network-or-synced/],
        ]
      : [
          ['double-slash network path', '//fileserver/share/pharmasoins-never-create', /network-or-synced/],
          ['relative path', 'pharmasoins-relative-never-create', /must-be-absolute/],
          ['OneDrive synced path', path.join(fixture.root, 'OneDrive', 'data'), /network-or-synced/],
          ['Dropbox synced path', path.join(fixture.root, 'Dropbox', 'data'), /network-or-synced/],
        ];

    for (const [label, candidate, pattern] of rawHost) {
      assert.throws(() => assertSafeRawPath(candidate, 'dataDir'), pattern, `${label} rejected pre-normalization`);
      assert.throws(() => ensureProtectedDirectory(candidate, 'dataDir'), pattern, `${label} creates no dir`);
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, { dataDir: candidate }), { allowLocalOrigin: true }),
        pattern,
        `${label} rejected by validateConnectorConfig`,
      );
      if (candidate.startsWith(fixture.root)) {
        assert.equal(fs.existsSync(candidate), false, `${label} left zero filesystem artifacts`);
      }
    }

    // Outside protectedRoot containment enforcement
    const outsideDir = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'win-outside-')));
    try {
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, { backupDir: path.join(outsideDir, 'backups') }), { allowLocalOrigin: true }),
        /backup-dir-outside-protected-root/,
      );
      assert.equal(fs.existsSync(path.join(outsideDir, 'backups')), false);

      // Symlink/junction escape from inside protectedRoot to outside secret leaves zero dirs created
      const outsideKey = path.join(outsideDir, 'outside.key');
      writePrivateFileAtomic(outsideKey, `${randomBytes(32).toString('base64')}\n`, { field: 'session-key' });
      const escapeDir = path.join(fixture.root, 'escape-dir');
      fs.symlinkSync(outsideDir, escapeDir, IS_WIN ? 'junction' : 'dir');
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, {
          sessionKeyFile: path.join(escapeDir, 'outside.key'),
        }), { allowLocalOrigin: true }),
        /session-key-outside-protected-root/,
      );
      assert.equal(fs.existsSync(fixture.dataDir), false);
      assert.equal(fs.existsSync(fixture.backupDir), false);

      if (!IS_WIN) {
        const escapeFileLink = path.join(fixture.root, 'escape-key.lnk');
        fs.symlinkSync(outsideKey, escapeFileLink);
        assert.throws(
          () => validateConnectorConfig(baseInput(fixture, port, {
            sessionKeyFile: escapeFileLink,
          }), { allowLocalOrigin: true }),
          /session-key-outside-protected-root/,
        );
        assert.equal(fs.existsSync(fixture.dataDir), false);
      }
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

if (!IS_WIN) {
  test('POSIX supports synced backupDir snapshots, redacts missing/invalid protectedRoot, and allows symlinked ancestors', async () => {
    const fixture = setupFixture('posix-prot-');
    const aliasBase = fs.mkdtempSync(path.join(os.tmpdir(), 'posix-alias-'));
    try {
      const port = await freePort();
      // 1. Missing, file, and symlink protectedRoot redact errors cleanly
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, {
          protectedRoot: path.join(fixture.root, 'missing-root'),
        }), { allowLocalOrigin: true }),
        /protected-root-unreadable/,
      );
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, {
          protectedRoot: fixture.sessionKeyFile,
        }), { allowLocalOrigin: true }),
        /protected-root-not-directory/,
      );
      const rootSymlink = path.join(aliasBase, 'sym-root');
      fs.symlinkSync(fixture.root, rootSymlink);
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, {
          protectedRoot: rootSymlink,
        }), { allowLocalOrigin: true }),
        /protected-root-not-directory/,
      );

      // 2. Valid config under a symlinked ancestor (like /var -> /private/var) is accepted
      const ancestorLink = path.join(aliasBase, 'var-alias');
      fs.symlinkSync(fixture.root, ancestorLink);
      const realChild = protectTestDirectory(path.join(fixture.root, 'nested-root'));
      const aliasedRoot = path.join(ancestorLink, 'nested-root');
      const aliasedSessionKey = path.join(aliasedRoot, 'session.key');
      const aliasedBackupKey = path.join(aliasedRoot, 'backup.key');
      const aliasedStaff = path.join(aliasedRoot, 'staff.json');
      writePrivateFileAtomic(aliasedSessionKey, `${randomBytes(32).toString('base64')}\n`, { field: 'session-key' });
      writePrivateFileAtomic(aliasedBackupKey, `${randomBytes(32).toString('base64')}\n`, { field: 'backup-key' });
      writePrivateFileAtomic(aliasedStaff, `${JSON.stringify(makeStaffAccounts(fixture.pharmacyId), null, 2)}\n`, { field: 'staff' });
      const aliasedConfig = validateConnectorConfig({
        ...baseInput(fixture, port),
        protectedRoot: realChild,
        dataDir: path.join(aliasedRoot, 'data'),
        backupDir: path.join(aliasedRoot, 'backups'),
        stagingDir: path.join(aliasedRoot, 'staging'),
        sessionKeyFile: aliasedSessionKey,
        backupKeyFile: aliasedBackupKey,
        staffAccountsFile: aliasedStaff,
      }, { allowLocalOrigin: true });
      assert.equal(fs.realpathSync(aliasedConfig.dataDir).startsWith(fs.realpathSync(realChild)), true);

      // 3. Synced backupDir on POSIX works end-to-end across validateConnectorConfig and snapshotDatabase
      const syncedBackupDir = path.join(fixture.root, 'OneDrive', 'backups');
      const syncConfig = validateConnectorConfig({
        ...baseInput(fixture, port),
        protectedRoot: undefined,
        dataDir: path.join(fixture.root, 'sync-data'),
        stagingDir: path.join(fixture.root, 'sync-staging'),
        backupDir: syncedBackupDir,
      }, { allowLocalOrigin: true });
      const store = new ConsultationStore(syncConfig.databaseFile);
      store.ensurePharmacy(syncConfig.pharmacyId, 'Pharmacie POSIX Sync');
      store.close();
      const snap = snapshotDatabase({
        databaseFile: syncConfig.databaseFile,
        targetDir: syncConfig.backupDir,
        stagingDir: syncConfig.stagingDir,
        key: syncConfig.backupKey,
        pharmacyId: syncConfig.pharmacyId,
      });
      assert.equal(snap.ok, true);
      const envJson = JSON.parse(fs.readFileSync(path.join(syncConfig.backupDir, snap.filename), 'utf8'));
      assert.equal(decryptSnapshot(syncConfig.backupKey, syncConfig.pharmacyId, envJson).length > 0, true);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
      fs.rmSync(aliasBase, { recursive: true, force: true });
    }
  });
}

test('SQLite handles close cleanly on error across ConsultationStore, IntakeStore, and startConnector', async () => {
  const fixture = setupFixture('win-handle-');
  try {
    // 1. ConsultationStore constructor failure on corrupt SQLite file closes handle cleanly
    const corruptConsult = path.join(fixture.root, 'consult-corrupt.sqlite');
    fs.writeFileSync(corruptConsult, 'NOT A SQLITE DATABASE', { mode: 0o600 });
    assert.throws(() => new ConsultationStore(corruptConsult));

    // 2. IntakeStore constructor failure on corrupt SQLite file closes handle cleanly
    const corruptIntake = path.join(fixture.root, 'intake-corrupt.sqlite');
    fs.writeFileSync(corruptIntake, 'NOT A SQLITE DATABASE', { mode: 0o600 });
    assert.throws(() => new IntakeStore(corruptIntake));

    // 3. startConnector failure after opening both ConsultationStore and IntakeStore closes both handles
    const port = await freePort();
    const dataDir = ensureProtectedDirectory(fixture.dataDir, 'data-dir');
    const identityFile = path.join(dataDir, 'identity.json');
    await loadOrCreateIdentity(identityFile, { pharmacyId: fixture.pharmacyId });
    const enrollmentFile = path.join(dataDir, 'enrollment.json');
    writePrivateFileAtomic(enrollmentFile, `${JSON.stringify({
      format: CREDENTIALS_FORMAT,
      version: 1,
      relayOrigin: 'http://127.0.0.1:4444',
      pharmacyId: fixture.pharmacyId,
      connectorId: '33333333-3333-4333-8333-333333333333',
      secret: randomBytes(32).toString('base64url'),
      enrolledAt: new Date().toISOString(),
    }, null, 2)}\n`, { field: 'enrollment' });
    // Corrupt staffAccountsFile passes validateConnectorConfig (file ACL/existence) and throws inside createConnectorServer after DB open
    writePrivateFileAtomic(fixture.staffAccountsFile, '{corrupt-json', { field: 'staff-accounts' });
    const config = validateConnectorConfig(baseInput(fixture, port, {
      relay: {
        origin: 'http://127.0.0.1:4444',
        identityFile,
        enrollmentFile,
        trackingTtlMs: 7 * 24 * 60 * 60 * 1000,
      },
    }), { allowLocalOrigin: true });
    await assert.rejects(() => startConnector(config));
  } finally {
    // On Windows this fails with EPERM/EBUSY if any SQLite handle remained open.
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('protected connector startup, restart, key rotation, credentials, and config load work cleanly', async () => {
  const fixture = setupFixture('win-boot-');
  try {
    const port = await freePort();
    const configPath = path.join(fixture.root, 'connector.json');
    const rawConfig = baseInput(fixture, port);
    writePrivateFileAtomic(configPath, `${JSON.stringify(rawConfig, null, 2)}\n`, { field: 'config' });

    const loaded = loadConnectorConfig(configPath, { allowLocalOrigin: true });
    assert.equal(loaded.pharmacyId, fixture.pharmacyId);

    const started = await startConnector(loaded);
    await started.close();

    // Restart on the same protected directories and existing SQLite/WAL files
    const restarted = await startConnector(loaded);
    await restarted.close();

    // Identity creation + rotation + enrollment credentials verify ACLs on create and replace
    const identityFile = path.join(loaded.dataDir, 'identity.json');
    const first = await loadOrCreateIdentity(identityFile, { pharmacyId: fixture.pharmacyId });
    const rotated = await rotateIdentity(identityFile, { pharmacyId: fixture.pharmacyId });
    assert.notEqual(rotated.current.keyId, first.current.keyId);
    assert.equal(rotated.previous.length, 1);

    const enrollmentFile = path.join(loaded.dataDir, 'enrollment.json');
    writePrivateFileAtomic(enrollmentFile, `${JSON.stringify({
      format: CREDENTIALS_FORMAT,
      version: 1,
      relayOrigin: 'http://127.0.0.1:4444',
      pharmacyId: fixture.pharmacyId,
      connectorId: '11111111-1111-4111-8111-111111111111',
      secret: randomBytes(32).toString('base64url'),
      enrolledAt: new Date().toISOString(),
    }, null, 2)}\n`, { field: 'enrollment' });
    const creds = loadRelayCredentials(enrollmentFile, { pharmacyId: fixture.pharmacyId });
    assert.equal(creds.pharmacyId, fixture.pharmacyId);

    // Encrypted snapshot & restore also keep protected ACLs throughout
    const snap = snapshotDatabase({
      databaseFile: loaded.databaseFile,
      targetDir: loaded.backupDir,
      stagingDir: loaded.stagingDir,
      key: loaded.backupKey,
      pharmacyId: fixture.pharmacyId,
    });
    assert.equal(snap.ok, true);
    const envelope = JSON.parse(fs.readFileSync(path.join(loaded.backupDir, snap.filename), 'utf8'));
    assert.equal(decryptSnapshot(loaded.backupKey, fixture.pharmacyId, envelope).length > 0, true);
    const restoredPath = path.join(fixture.root, 'restored-clinical.sqlite');
    restoreDatabase({
      snapshot: envelope,
      key: loaded.backupKey,
      pharmacyId: fixture.pharmacyId,
      databaseFile: restoredPath,
      confirm: true,
    });
    assert.equal(fs.existsSync(restoredPath), true);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

if (IS_WIN) {
  test('Windows ACL enforcement refuses permissive ACLs, open inheritance, untrusted parent rights, missing runtime access, and reparse points', async () => {
    const fixture = setupFixture('win-acl-');
    const outsideTarget = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'win-reparse-target-')));
    const parentRoot = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'win-parent-bad-')));
    try {
      const port = await freePort();
      // Static secret ACL failure runs before creating dataDir, backupDir, or stagingDir
      icacls([fixture.sessionKeyFile, '/grant', '*S-1-5-32-545:R']);
      assert.throws(() => validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true }), /session-key-acl-too-open/);
      assert.equal(fs.existsSync(fixture.dataDir), false);
      assert.equal(fs.existsSync(fixture.backupDir), false);
      assert.equal(fs.existsSync(fixture.stagingDir), false);
      icacls([fixture.sessionKeyFile, '/remove', '*S-1-5-32-545']);

      const config = validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true });
      const store = new ConsultationStore(config.databaseFile, { dbEncryptionKey: randomBytes(32) });
      store.ensurePharmacy(fixture.pharmacyId, 'Pharmacie ACL');
      // Leave an explicit WAL file to test SQLite sidecar ACL verification
      const walFile = `${config.databaseFile}-wal`;
      store.close();
      writePrivateFileAtomic(walFile, Buffer.alloc(0), { field: 'database-wal' });

      const identityFile = path.join(config.dataDir, 'identity.json');
      await loadOrCreateIdentity(identityFile, { pharmacyId: fixture.pharmacyId });
      const enrollmentFile = path.join(config.dataDir, 'enrollment.json');
      writePrivateFileAtomic(enrollmentFile, `${JSON.stringify({
        format: CREDENTIALS_FORMAT,
        version: 1,
        relayOrigin: 'http://127.0.0.1:4444',
        pharmacyId: fixture.pharmacyId,
        connectorId: '22222222-2222-4222-8222-222222222222',
        secret: randomBytes(32).toString('base64url'),
        enrolledAt: new Date().toISOString(),
      }, null, 2)}\n`, { field: 'enrollment' });

      // 1. Permissive numeric SID (BUILTIN\Users S-1-5-32-545) on key file, staff file, identity, enrollment, DB & WAL
      icacls([fixture.sessionKeyFile, '/grant', '*S-1-5-32-545:R']);
      assert.throws(() => validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true }), /session-key-acl-too-open/);
      icacls([fixture.sessionKeyFile, '/remove', '*S-1-5-32-545']);

      icacls([fixture.staffAccountsFile, '/grant', '*S-1-5-32-545:R']);
      assert.throws(() => validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true }), /staff-accounts-acl-too-open/);
      icacls([fixture.staffAccountsFile, '/remove', '*S-1-5-32-545']);

      icacls([identityFile, '/grant', '*S-1-5-32-545:R']);
      await assert.rejects(() => loadOrCreateIdentity(identityFile, { pharmacyId: fixture.pharmacyId }), /identity-acl-too-open/);
      icacls([identityFile, '/remove', '*S-1-5-32-545']);

      icacls([enrollmentFile, '/grant', '*S-1-5-32-545:R']);
      assert.throws(() => loadRelayCredentials(enrollmentFile, { pharmacyId: fixture.pharmacyId }), /enrollment-acl-too-open/);
      icacls([enrollmentFile, '/remove', '*S-1-5-32-545']);

      icacls([config.databaseFile, '/grant', '*S-1-1-0:R']);
      assert.throws(() => validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true }), /database-file-acl-too-open/);
      icacls([config.databaseFile, '/remove', '*S-1-1-0']);

      icacls([walFile, '/grant', '*S-1-1-0:R']);
      assert.throws(() => validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true }), /database-file-acl-too-open/);
      icacls([walFile, '/remove', '*S-1-1-0']);

      // 2. Permissive SID on protected dirs (dataDir / stagingDir / backupDir)
      icacls([config.stagingDir, '/grant', '*S-1-5-32-545:(OI)(CI)(R)']);
      assert.throws(() => validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true }), /staging-dir-acl-too-open/);
      icacls([config.stagingDir, '/remove', '*S-1-5-32-545']);

      // 3. Unblocked inheritance on protectedRoot (both with permissive parent SIDs and clean trusted parent)
      icacls([fixture.root, '/inheritance:e']);
      assert.throws(() => validateConnectorConfig(baseInput(fixture, port), { allowLocalOrigin: true }), /protected-root-acl-(too-open|inheritance-not-blocked)/);
      protectTestDirectory(fixture.root);
      const unblockedSubroot = path.join(fixture.root, 'unblocked-subroot');
      fs.mkdirSync(unblockedSubroot);
      assert.throws(
        () => assertWindowsProtectedPaths([{ target: unblockedSubroot, field: 'protected-root', kind: 'dir', access: 'write', requireProtectedRoot: true }]),
        /protected-root-acl-inheritance-not-blocked/,
      );

      // 4. Untrusted parent directory with FILE_DELETE_CHILD / Modify above an otherwise-protected child dir
      const protectedChild = protectTestDirectory(path.join(parentRoot, 'protected-child'));
      icacls([parentRoot, '/grant', '*S-1-5-32-545:(M)']);
      assert.throws(
        () => assertWindowsProtectedPaths([{ target: protectedChild, field: 'childDir', kind: 'dir', access: 'write' }]),
        /childDir-parent-acl-too-open/,
      );
      protectTestDirectory(parentRoot);

      // 5. Missing runtime SID write access on directory fails closed
      const roDir = protectTestDirectory(path.join(fixture.root, 'ro-dir'));
      execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `$p='${roDir.replace(/'/g, "''")}'; $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; $ds=[System.IO.DirectoryInfo]::new($p).GetAccessControl(); $ds.PurgeAccessRules($sid); $ds.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($sid, [System.Security.AccessControl.FileSystemRights]::ReadAndExecute, 'ContainerInherit,ObjectInherit', 'None', 'Allow')); [System.IO.DirectoryInfo]::new($p).SetAccessControl($ds)`,
      ], { stdio: 'ignore' });
      assert.throws(
        () => assertWindowsProtectedPaths([{ target: roDir, field: 'roDir', kind: 'dir', access: 'write' }]),
        /roDir-acl-runtime-access-missing/,
      );
      protectTestDirectory(roDir);

      // 6. Reparse-point redirection (junction and symlink) refused with zero writes into target
      const junctionPath = path.join(fixture.root, 'junction-backup');
      fs.symlinkSync(outsideTarget, junctionPath, 'junction');
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, { backupDir: junctionPath }), { allowLocalOrigin: true }),
        /backup-dir-outside-protected-root/,
      );
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, port, { protectedRoot: undefined, backupDir: junctionPath }), { allowLocalOrigin: true }),
        /protected-root-required/,
      );
      assert.throws(
        () => assertWindowsProtectedPaths([{ target: junctionPath, field: 'backup-dir', kind: 'dir', access: 'write' }]),
        /backup-dir-reparse-point-refused/,
      );
      assert.equal(fs.readdirSync(outsideTarget).length, 0);

      const symPath = path.join(fixture.root, 'symlink-staging');
      fs.symlinkSync(outsideTarget, symPath, 'dir');
      assert.throws(
        () => ensureProtectedDirectory(path.join(symPath, 'nested'), 'staging-dir'),
        /staging-dir-reparse-point-refused/,
      );
      assert.equal(fs.readdirSync(outsideTarget).length, 0);

      // 7. Missing/unavailable drive fails closed
      assert.throws(
        () => assertWindowsProtectedPaths([{ target: 'Q:\\pharmasoins-missing\\data', field: 'data-dir', kind: 'dir', access: 'write', mustExist: false }]),
        /data-dir-(volume-unavailable|network-or-nonfixed-drive)/,
      );
    } finally {
      try { protectTestDirectory(fixture.root); } catch { /* best effort */ }
      try { protectTestDirectory(parentRoot); } catch { /* best effort */ }
      fs.rmSync(fixture.root, { recursive: true, force: true });
      fs.rmSync(outsideTarget, { recursive: true, force: true });
      fs.rmSync(parentRoot, { recursive: true, force: true });
    }
  });

  test('Windows preflight refuses weak relay, WAL, and config paths before first write and requires protectedRoot', () => {
    const fixture = setupFixture('win-preflight-');
    const outsideConfigDir = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'outside-cfg-')));
    try {
      const freshData = path.join(fixture.root, 'fresh-data');
      const freshBackup = path.join(fixture.root, 'fresh-backups');
      const freshStaging = path.join(fixture.root, 'fresh-staging');
      const relayDir = protectTestDirectory(path.join(fixture.root, 'relay-files'));
      const identityFile = path.join(relayDir, 'identity.json');
      const enrollmentFile = path.join(relayDir, 'enrollment.json');
      fs.writeFileSync(identityFile, '{}', { mode: 0o600 });
      fs.writeFileSync(enrollmentFile, '{}', { mode: 0o600 });

      const freshInput = {
        ...baseInput(fixture, 27491, {
          protectedRoot: undefined,
          dataDir: freshData,
          backupDir: freshBackup,
          stagingDir: freshStaging,
        }),
      };
      assert.throws(
        () => validateConnectorConfig(freshInput, { allowLocalOrigin: true }),
        /protected-root-required/,
      );
      assert.equal(fs.existsSync(freshData), false);
      assert.equal(fs.existsSync(freshBackup), false);
      assert.equal(fs.existsSync(freshStaging), false);

      // Weak relay identity ACL must reject BEFORE creating or probing freshData/freshBackup/freshStaging.
      icacls([identityFile, '/grant', '*S-1-5-32-545:R']);
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, 27491, {
          dataDir: freshData,
          backupDir: freshBackup,
          stagingDir: freshStaging,
          relay: {
            origin: 'https://pharmasoins.ca',
            identityFile,
            enrollmentFile,
            intakeDatabaseFile: path.join(freshData, 'intake.sqlite'),
            trackingTtlMs: 86_400_000,
          },
        }), { allowLocalOrigin: true }),
        /identity-file-acl-too-open/,
      );
      assert.equal(fs.existsSync(freshData), false);
      assert.equal(fs.existsSync(freshBackup), false);
      assert.equal(fs.existsSync(freshStaging), false);
      icacls([identityFile, '/remove', '*S-1-5-32-545']);

      // Weak existing SQLite WAL ACL rejects before creating freshBackup or freshStaging.
      protectTestDirectory(freshData);
      const dbFile = path.join(freshData, 'consultation.sqlite');
      const walFile = `${dbFile}-wal`;
      fs.writeFileSync(dbFile, '', { mode: 0o600 });
      fs.writeFileSync(walFile, '', { mode: 0o600 });
      icacls([walFile, '/grant', '*S-1-5-32-545:R']);
      assert.throws(
        () => validateConnectorConfig(baseInput(fixture, 27491, {
          dataDir: freshData,
          backupDir: freshBackup,
          stagingDir: freshStaging,
        }), { allowLocalOrigin: true }),
        /database-file-acl-too-open/,
      );
      assert.equal(fs.existsSync(freshBackup), false);
      assert.equal(fs.existsSync(freshStaging), false);
      icacls([walFile, '/remove', '*S-1-5-32-545']);

      // Config file outside protectedRoot is refused before creating backup/staging directories.
      const cfgPayload = baseInput(fixture, 27491, {
        dataDir: freshData,
        backupDir: freshBackup,
        stagingDir: freshStaging,
      });
      const outsideCfg = path.join(outsideConfigDir, 'connector.json');
      fs.writeFileSync(outsideCfg, JSON.stringify(cfgPayload), { mode: 0o600 });
      assert.throws(
        () => loadConnectorConfig(outsideCfg, { allowLocalOrigin: true }),
        /config-file-outside-protected-root/,
      );
      assert.equal(fs.existsSync(freshBackup), false);
      assert.equal(fs.existsSync(freshStaging), false);

      // Valid config file inside protectedRoot succeeds and reports redacted effective paths via CLI status.
      const insideCfg = path.join(fixture.root, 'connector.json');
      fs.writeFileSync(insideCfg, JSON.stringify(cfgPayload), { mode: 0o600 });
      const loaded = loadConnectorConfig(insideCfg, { allowLocalOrigin: true });
      assert.equal(loaded.protectedRoot, fs.realpathSync(fixture.root));
      assert.equal(loaded.configFile, fs.realpathSync(insideCfg));

      const cliPath = path.join(process.cwd(), 'connector', 'cli.mjs');
      const statusOut = execFileSync(process.execPath, [cliPath, 'status', '--config', insideCfg], {
        env: { ...process.env, AIPHARM_CONNECTOR_ALLOW_LOCAL: '1' },
        encoding: 'utf8',
      });
      const status = JSON.parse(statusOut);
      assert.equal(status.ok, true);
      assert.equal(status.protectedRoot, fs.realpathSync(fixture.root));
      assert.equal(status.configFile, fs.realpathSync(insideCfg));
      assert.equal(status.environment, 'demonstration');
      assert.equal(status.dbEncryptionConfigured, false);
    } finally {
      try { protectTestDirectory(fixture.root); } catch { /* best effort */ }
      fs.rmSync(fixture.root, { recursive: true, force: true });
      fs.rmSync(outsideConfigDir, { recursive: true, force: true });
    }
  });
}
