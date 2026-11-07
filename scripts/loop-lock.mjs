import fs from 'node:fs/promises';

// Reclaim only a lock whose recorded process is gone; a live or unreadable lock stays fail-closed.
export async function acquireLoopLock(lock) {
  try {
    await fs.writeFile(lock, `${process.pid}\n`, { flag: 'wx', mode: 0o600 });
    return;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  let pid;
  try { pid = Number((await fs.readFile(lock, 'utf8')).trim()); }
  catch { throw new Error('Loop lock unreadable; manual review required'); }
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Loop lock invalid; manual review required');
  try {
    process.kill(pid, 0);
    throw new Error('Another bounded loop is running');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  await fs.rm(lock, { force: true });
  try { await fs.writeFile(lock, `${process.pid}\n`, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another bounded loop acquired the lock');
    throw error;
  }
}
