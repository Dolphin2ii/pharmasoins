import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';

const holders = new Map();
const FLOCK = '/usr/bin/flock';
const HOLDER = '/bin/cat';

// Use the OS advisory lock already used by the deployed units. The lock file is never
// unlinked or replaced by this module; the kernel releases it when the holder exits.
// The holder must echo a readiness sentinel, proving it started and is waiting on our pipe.
export async function acquireOwnerLock(lock, { timeoutMs = 0, intervalMs = 100, busyError = 'Lock is busy; retry later', flock = FLOCK, holder = HOLDER } = {}) {
  const token = `${process.pid}-${randomUUID()}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const child = spawn(flock, ['-n', '-E', '75', lock, holder], { stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdin.on('error', () => {});
    const sentinel = `READY-${randomUUID()}\n`;
    let exitCode;
    let output = '';
    let timer;
    const ready = await new Promise((resolve, reject) => {
      timer = setTimeout(() => resolve(false), 1000);
      child.stdout.on('data', (chunk) => {
        output += chunk.toString('utf8');
        if (output.includes(sentinel)) resolve(true);
      });
      child.once('exit', (code) => { exitCode = code; resolve(false); });
      child.once('error', reject);
      child.stdin.write(sentinel);
    });
    clearTimeout(timer);
    child.stdout.removeAllListeners('data');
    child.stdout.resume();
    if (ready) {
      holders.set(token, child);
      return token;
    }
    child.stdout.destroy();
    try { child.kill('SIGKILL'); } catch { /* Already exited. */ }
    if (exitCode === 75) {
      if (Date.now() >= deadline) throw new Error(busyError);
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      continue;
    }
    throw new Error('Lock holder failed to start; aborting locked operation');
  }
}

export function assertOwnerLock(token) {
  const child = holders.get(token);
  if (!child || child.exitCode !== null || child.signalCode !== null) throw new Error('Lock ownership lost; aborting locked operation');
}

export async function releaseOwnerLock(lock, token) {
  const child = holders.get(token);
  if (!child) return false;
  holders.delete(token);
  if (child.exitCode !== null || child.signalCode !== null) return true;
  const exited = once(child, 'exit').then(() => true).catch(() => true);
  try { child.stdin.end(); } catch { /* Child already exited. */ }
  const done = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve(false), 500))]);
  if (!done) child.kill('SIGKILL');
  return true;
}
