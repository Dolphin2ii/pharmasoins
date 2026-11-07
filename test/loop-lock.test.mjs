import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { acquireLoopLock } from '../scripts/loop-lock.mjs';

test('bounded loop lock reclaims a dead owner but refuses a live or malformed lock', async (t) => {
  const dir = await fs.mkdtemp('/tmp/opencode/loop-lock-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lock = path.join(dir, 'loop.lock');
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');

  await fs.writeFile(lock, `${child.pid}\n`);
  await acquireLoopLock(lock);
  assert.equal(await fs.readFile(lock, 'utf8'), `${process.pid}\n`);

  await fs.rm(lock);
  await fs.writeFile(lock, `${process.pid}\n`);
  await assert.rejects(acquireLoopLock(lock), /Another bounded loop is running/);

  await fs.rm(lock);
  await fs.writeFile(lock, 'not-a-pid\n');
  await assert.rejects(acquireLoopLock(lock), /Loop lock invalid/);
});
