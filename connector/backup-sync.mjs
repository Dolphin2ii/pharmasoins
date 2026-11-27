// Offsite backup synchronisation. Only an already-encrypted connector snapshot is ever copied: this
// module refuses anything that is not the exact encrypted envelope, never reads a live database or its
// WAL, and spawns no shell (argv only). A missing transport binary fails closed instead of silently
// skipping the copy. Scheduling is left to the operator's OS timer/service, which calls the CLI.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { SNAPSHOT_FORMAT, SUPPORTED_SNAPSHOT_VERSIONS } from './snapshot.mjs';

export const SYNC_MODES = ['local', 'scp', 'sftp', 'rclone'];
const REMOTE = /^[a-z0-9._-]{1,64}@[a-z0-9.-]{1,253}$/i;
const RCLONE_REMOTE = /^[A-Za-z0-9._-]{1,64}:/;

function requiredText(value, label, max = 255) {
  const text = String(value ?? '').trim();
  if (!text || text.length > max) throw new Error(`${label}-invalid`);
  return text;
}

export function validateBackupSync(raw) {
  if (raw === undefined || raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('backup-sync-invalid');
  const mode = String(raw.mode ?? '');
  if (!SYNC_MODES.includes(mode)) throw new Error('backup-sync-mode-unsupported');
  const intervalHours = Number(raw.intervalHours ?? 24);
  if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 168) {
    throw new Error('backup-sync-interval-invalid');
  }
  if (mode === 'local') {
    const destination = requiredText(raw.destination, 'backup-sync-destination', 1024);
    if (!path.isAbsolute(destination)) throw new Error('backup-sync-destination-must-be-absolute');
    return { mode, intervalHours, destination: path.normalize(destination) };
  }
  if (mode === 'scp' || mode === 'sftp') {
    const remote = requiredText(raw.remote, 'backup-sync-remote');
    if (!REMOTE.test(remote)) throw new Error('backup-sync-remote-invalid');
    const remotePath = requiredText(raw.remotePath, 'backup-sync-remote-path', 1024);
    if (!remotePath.startsWith('/') || remotePath.includes('..')) throw new Error('backup-sync-remote-path-invalid');
    return { mode, intervalHours, remote, remotePath };
  }
  const rcloneRemote = requiredText(raw.rcloneRemote, 'backup-sync-rclone-remote');
  if (!RCLONE_REMOTE.test(rcloneRemote)) throw new Error('backup-sync-rclone-remote-invalid');
  const remotePath = requiredText(raw.remotePath, 'backup-sync-remote-path', 1024);
  if (remotePath.startsWith('/')) throw new Error('backup-sync-remote-path-invalid');
  return { mode, intervalHours, rcloneRemote, remotePath };
}

// Sanitized status for the staff settings view: mode and target only, never a credential.
export function syncStatus(sync) {
  if (!sync) return { configured: false, mode: null, intervalHours: null, target: null };
  const target = sync.mode === 'local'
    ? sync.destination
    : sync.mode === 'rclone' ? `${sync.rcloneRemote}${sync.remotePath}` : `${sync.remote}:${sync.remotePath}`;
  return { configured: true, mode: sync.mode, intervalHours: sync.intervalHours, target };
}

function assertCiphertextSnapshot(file) {
  let envelope;
  try {
    envelope = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error('sync-not-ciphertext');
  }
  if (!envelope || envelope.format !== SNAPSHOT_FORMAT || !SUPPORTED_SNAPSHOT_VERSIONS.has(envelope.version)
    || typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string' || typeof envelope.data !== 'string') {
    throw new Error('sync-not-ciphertext');
  }
  return envelope;
}

function runSpawn(spawnFn, command, args, { input = null, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnFn(command, args, { shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    } catch {
      reject(new Error('sync-tool-unavailable'));
      return;
    }
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve();
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      finish(new Error('sync-timeout'));
    }, timeoutMs);
    child.on('error', (error) => finish(new Error(error?.code === 'ENOENT' ? 'sync-tool-unavailable' : 'sync-failed')));
    child.on('exit', (code) => {
      if (code === 0) finish();
      else finish(new Error('sync-failed'));
    });
    if (input !== null && child.stdin) {
      child.stdin.on('error', () => { /* the exit code reports the real outcome */ });
      child.stdin.end(input);
    }
  });
}

/**
 * Copy one encrypted snapshot to its configured offsite target. `spawnFn` is injectable for tests.
 */
export async function syncSnapshot({ snapshotFile, sync, spawnFn = spawn, now = () => new Date() }) {
  if (!sync) throw new Error('sync-not-configured');
  const file = path.resolve(String(snapshotFile ?? ''));
  if (!fs.existsSync(file)) throw new Error('sync-snapshot-missing');
  assertCiphertextSnapshot(file);
  const bytes = fs.statSync(file).size;
  if (sync.mode === 'local') {
    fs.mkdirSync(sync.destination, { recursive: true, mode: 0o700 });
    const target = path.join(sync.destination, path.basename(file));
    fs.copyFileSync(file, target);
    fs.chmodSync(target, 0o600);
    return { ok: true, mode: 'local', target, bytes, at: now().toISOString() };
  }
  if (sync.mode === 'scp') {
    await runSpawn(spawnFn, 'scp', ['-q', '-o', 'BatchMode=yes', file, `${sync.remote}:${sync.remotePath}`]);
    return { ok: true, mode: 'scp', target: `${sync.remote}:${sync.remotePath}`, bytes, at: now().toISOString() };
  }
  if (sync.mode === 'sftp') {
    // Batch mode over stdin: no interactive prompt and no shell interpolation of the filename.
    const batch = `put "${file.replace(/"/g, '')}" "${sync.remotePath.replace(/"/g, '')}"\n`;
    await runSpawn(spawnFn, 'sftp', ['-q', '-b', '-', sync.remote], { input: batch });
    return { ok: true, mode: 'sftp', target: `${sync.remote}:${sync.remotePath}`, bytes, at: now().toISOString() };
  }
  await runSpawn(spawnFn, 'rclone', ['copyto', file, `${sync.rcloneRemote}${sync.remotePath}`]);
  return {
    ok: true, mode: 'rclone', target: `${sync.rcloneRemote}${sync.remotePath}`, bytes,
    at: now().toISOString(),
  };
}
