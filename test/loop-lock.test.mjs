import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { acquireLoopLock, releaseLoopLock } from '../scripts/loop-lock.mjs';

test('OS loop lock excludes a second owner and release never unlinks the lock file', async (t) => {
  const dir = await fs.mkdtemp('/tmp/opencode/loop-lock-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lock = path.join(dir, 'loop.lock');
  const token = await acquireLoopLock(lock);
  await assert.rejects(acquireLoopLock(lock), /Another bounded loop is running/);
  await fs.writeFile(lock, 'operator marker\n');
  assert.equal(await releaseLoopLock(lock, token), true);
  assert.equal(await fs.readFile(lock, 'utf8'), 'operator marker\n');
  const again = await acquireLoopLock(lock);
  assert.equal(await releaseLoopLock(lock, again), true);
  assert.equal((await fs.stat(lock)).isFile(), true);
});

test('separate processes cannot both own the loop lock', async (t) => {
  const dir = await fs.mkdtemp('/tmp/opencode/loop-lock-process-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lock = path.join(dir, 'loop.lock');
  const script = 'import { acquireLoopLock, releaseLoopLock } from "./scripts/loop-lock.mjs"; try { const token = await acquireLoopLock(process.argv[1]); console.log("acquired"); await new Promise(r => setTimeout(r, 250)); await releaseLoopLock(process.argv[1], token); } catch (error) { console.log(`refused:${error.message}`); }';
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, lock], { cwd: path.resolve(import.meta.dirname, '..') });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('error', reject);
    child.on('close', () => resolve(out.trim()));
  });
  const outcomes = await Promise.all([run(), run()]);
  assert.equal(outcomes.filter((outcome) => outcome === 'acquired').length, 1);
  assert.equal(outcomes.filter((outcome) => outcome.startsWith('refused:')).length, 1);
});
