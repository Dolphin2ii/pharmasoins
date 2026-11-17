// Operator-run snapshot command. Not an HTTP endpoint: without an authenticated local admin surface,
// exposing file writes over the web would be an unauthenticated local API. Run with the Node binary
// that runs the connector service.
import path from 'node:path';
import { loadConnectorConfig } from './config.mjs';
import { snapshotDatabase, decryptSnapshot } from './snapshot.mjs';
import fs from 'node:fs';

const args = process.argv.slice(2);
const configIndex = args.indexOf('--config');
if (configIndex < 0 || !args[configIndex + 1]) {
  console.error('snapshot: --config <file> is required');
  process.exit(2);
}
try {
  const config = loadConnectorConfig(args[configIndex + 1], {
    allowLocalOrigin: process.env.AIPHARM_CONNECTOR_ALLOW_LOCAL === '1',
  });
  const result = snapshotDatabase({
    databaseFile: config.databaseFile, targetDir: config.backupDir, stagingDir: config.stagingDir,
    key: config.backupKey, pharmacyId: config.pharmacyId,
  });
  // Read the published file back and decrypt it, so a corrupt or truncated write is not reported as
  // a successful snapshot.
  const envelope = JSON.parse(fs.readFileSync(path.join(config.backupDir, result.filename), 'utf8'));
  decryptSnapshot(config.backupKey, config.pharmacyId, envelope);
  console.log(`snapshot: ${result.filename} (${result.bytes} bytes, sha256 ${result.sha256})`);
} catch (error) {
  console.error(`snapshot: refused: ${error?.message || 'snapshot-failed'}`);
  process.exit(2);
}
