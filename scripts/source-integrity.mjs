import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Intake receipts prove local payload consistency, not source authority or clinical approval.
export async function verifySourceReceipt({ dir, slug, payload }) {
  const handle = await fs.open(path.join(dir, 'intake.receipt.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let receipt;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16384) throw new Error('Invalid intake receipt');
    const bytes = Buffer.alloc(16385);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > 16384) throw new Error('Invalid intake receipt');
    receipt = JSON.parse(bytes.subarray(0, size).toString('utf8'));
  } finally { await handle.close(); }
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  if (receipt.status !== 'written' || receipt.contextGraphId !== 'aipharmagent' || receipt.slug !== slug
    || receipt.layer !== 'working-memory' || receipt.shared !== false || receipt.payloadHash !== digest) {
    throw new Error('Source does not match completed private intake receipt');
  }
  return receipt;
}
