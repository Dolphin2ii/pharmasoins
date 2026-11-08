import { acquireOwnerLock, releaseOwnerLock } from './owner-lock.mjs';

// The OS releases this advisory lock when the holder exits. The lock file is not
// deleted or rewritten, so there is no token read/unlink race.
export async function acquireLoopLock(lock) {
  return acquireOwnerLock(lock, { busyError: 'Another bounded loop is running' });
}

export async function releaseLoopLock(lock, token) {
  return releaseOwnerLock(lock, token);
}
