import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { acquireOwnerLock, assertOwnerLock, releaseOwnerLock } from '../scripts/owner-lock.mjs';

test('owner lock requires a functioning holder and detects missing or exited holders', async (t) => {
  const dir = await fs.mkdtemp('/tmp/opencode/owner-lock-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lock = path.join(dir, 'lock');

  await assert.rejects(acquireOwnerLock(lock, { holder: '/nonexistent/holder' }), /Lock holder failed/);
  await assert.rejects(acquireOwnerLock(lock, { holder: '/bin/true' }), /Lock holder failed/);

  const token = await acquireOwnerLock(lock);
  assert.doesNotThrow(() => assertOwnerLock(token));
  assert.equal(await releaseOwnerLock(lock, token), true);

  const holder = path.join(dir, 'holder.sh');
  await fs.writeFile(holder, '#!/bin/sh\nread line\nprintf "%s\\n" "$line"\nsleep 0.2\n', { mode: 0o700 });
  const dying = await acquireOwnerLock(lock, { holder });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.throws(() => assertOwnerLock(dying), /ownership lost/);
  assert.equal(await releaseOwnerLock(lock, dying), true);
  const replacement = await acquireOwnerLock(lock);
  assert.equal(await releaseOwnerLock(lock, replacement), true);
});
