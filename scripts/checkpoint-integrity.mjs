import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { verifySourceReceipt } from './source-integrity.mjs';

export async function verifyIntakeCheckpoint({ inbox, slug }) {
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,199}$/.test(slug)) throw new Error('Invalid intake checkpoint slug');
  const dir = path.join(inbox, slug);
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Invalid intake checkpoint directory');
  const maxBytes = 32 * 1024 * 1024;
  const handle = await fs.open(path.join(dir, `${slug}.jsonld`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let payload;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Invalid intake checkpoint payload');
    const bytes = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > maxBytes) throw new Error('Invalid intake checkpoint payload');
    payload = JSON.parse(bytes.subarray(0, size).toString('utf8'));
  } finally { await handle.close(); }
  return verifySourceReceipt({ dir, slug, payload });
}
