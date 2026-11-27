// Offsite backup sync: ciphertext only, argv-only transports, fail closed when a tool is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { encryptSnapshot } from '../connector/snapshot.mjs';
import { syncSnapshot, syncStatus, validateBackupSync } from '../connector/backup-sync.mjs';

const PHARMACY = 'pharmacie-sync';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'backup-sync-'));
}

function ciphertextFile(dir) {
  const envelope = encryptSnapshot(randomBytes(32), PHARMACY, Buffer.from('SQLite format 3\u0000payload'));
  const file = path.join(dir, 'snapshot-pharmacie-sync.json');
  fs.writeFileSync(file, JSON.stringify(envelope), { mode: 0o600 });
  return file;
}

function fakeSpawn(calls, { failCode = null } = {}) {
  return (command, args) => {
    const child = new EventEmitter();
    child.kill = () => {};
    const record = { command, args, input: null };
    calls.push(record);
    child.stdin = { on: () => {}, end: (input) => { record.input = input; } };
    if (failCode === 'ENOENT') queueMicrotask(() => child.emit('error', Object.assign(new Error('missing'), { code: 'ENOENT' })));
    else queueMicrotask(() => child.emit('exit', typeof failCode === 'number' ? failCode : 0));
    return child;
  };
}

test('configuration is explicit and mode-specific', () => {
  assert.equal(validateBackupSync(undefined), null);
  const localDest = process.platform === 'win32' ? 'C:\\var\\backups\\pharmacie' : '/var/backups/pharmacie';
  assert.deepEqual(validateBackupSync({ mode: 'local', destination: localDest, intervalHours: 12 }), {
    mode: 'local', intervalHours: 12, destination: localDest,
  });
  assert.throws(() => validateBackupSync({ mode: 'local', destination: 'relative/path' }), /absolute/);
  assert.throws(() => validateBackupSync({ mode: 'ftp' }), /mode-unsupported/);
  assert.throws(() => validateBackupSync({ mode: 'scp', remote: 'not-a-remote', remotePath: '/x' }), /remote-invalid/);
  assert.throws(() => validateBackupSync({ mode: 'scp', remote: 'u@h', remotePath: 'x' }), /remote-path-invalid/);
  assert.deepEqual(syncStatus(null), { configured: false, mode: null, intervalHours: null, target: null });
  assert.equal(syncStatus(validateBackupSync({ mode: 'rclone', rcloneRemote: 'remote:', remotePath: 'p' })).configured, true);
});

test('a local target receives the exact encrypted snapshot, never a plaintext database', async () => {
  const dir = tempDir();
  try {
    const file = ciphertextFile(dir);
    const destination = path.join(dir, 'offsite');
    const result = await syncSnapshot({
      snapshotFile: file, sync: validateBackupSync({ mode: 'local', destination }),
    });
    assert.equal(result.ok, true);
    assert.deepEqual(
      fs.readFileSync(path.join(destination, path.basename(file))),
      fs.readFileSync(file),
    );
    assert.equal(fs.readFileSync(path.join(destination, path.basename(file))).includes('SQLite format 3'), false);

    const plain = path.join(dir, 'plain.sqlite');
    fs.writeFileSync(plain, 'SQLite format 3\u0000not encrypted');
    await assert.rejects(syncSnapshot({
      snapshotFile: plain, sync: validateBackupSync({ mode: 'local', destination }),
    }), /sync-not-ciphertext/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scp, sftp and rclone are spawned with argv only, and a missing tool fails closed', async () => {
  const dir = tempDir();
  try {
    const file = ciphertextFile(dir);
    const calls = [];
    const scp = validateBackupSync({ mode: 'scp', remote: 'backup@example.test', remotePath: '/srv/backup' });
    assert.equal((await syncSnapshot({ snapshotFile: file, sync: scp, spawnFn: fakeSpawn(calls) })).mode, 'scp');
    assert.deepEqual(calls[0].command, 'scp');
    assert.deepEqual(calls[0].args, ['-q', '-o', 'BatchMode=yes', file, 'backup@example.test:/srv/backup']);
    assert.equal(calls[0].input, null);

    calls.length = 0;
    const sftp = validateBackupSync({ mode: 'sftp', remote: 'backup@example.test', remotePath: '/srv/backup' });
    assert.equal((await syncSnapshot({ snapshotFile: file, sync: sftp, spawnFn: fakeSpawn(calls) })).mode, 'sftp');
    assert.deepEqual(calls[0].args, ['-q', '-b', '-', 'backup@example.test']);
    assert.match(calls[0].input, /^put .*snapshot-pharmacie-sync\.json" "\/srv\/backup"$/m);

    calls.length = 0;
    const rclone = validateBackupSync({ mode: 'rclone', rcloneRemote: 'remote:', remotePath: 'backups/pharmacie' });
    assert.equal((await syncSnapshot({ snapshotFile: file, sync: rclone, spawnFn: fakeSpawn(calls) })).mode, 'rclone');
    assert.deepEqual(calls[0].args, ['copyto', file, 'remote:backups/pharmacie']);

    await assert.rejects(syncSnapshot({
      snapshotFile: file, sync: scp, spawnFn: fakeSpawn([], { failCode: 'ENOENT' }),
    }), /sync-tool-unavailable/);
    await assert.rejects(syncSnapshot({
      snapshotFile: file, sync: scp, spawnFn: fakeSpawn([], { failCode: 1 }),
    }), /sync-failed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
