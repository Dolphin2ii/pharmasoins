#!/usr/bin/env node
// Connector operator CLI: enrollment, key rotation, snapshot, restore and the authorized aggregate
// export. Everything runs on the pharmacy server against local files; nothing here is an HTTP API.
import fs from 'node:fs';
import path from 'node:path';
import { loadConnectorConfig } from './config.mjs';
import { loadOrCreateIdentity, rotateIdentity, publicIdentity } from './identity.mjs';
import { enrollConnector, loadRelayCredentials, publishConnectorKey } from './enrollment.mjs';
import { snapshotDatabase } from './snapshot.mjs';
import { restoreDatabase, retireTransportIdentity, inspectRestoredCredential } from './restore.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { IntakeStore } from './intake-store.mjs';
import { buildAggregate, localDayBounds } from './analytics.mjs';

const args = process.argv.slice(2);
const command = args.shift();
const option = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const required = (name) => {
  const value = option(name);
  if (!value) throw new Error(`--${name} is required`);
  return value;
};

if (!command) {
  console.error('usage: connector/cli.mjs <status|enroll|rotate-key|snapshot|restore|aggregate> --config <file>');
  process.exit(2);
}

const config = loadConnectorConfig(required('config'), {
  allowLocalOrigin: process.env.AIPHARM_CONNECTOR_ALLOW_LOCAL === '1',
});

try {
  if (command === 'status') {
    console.log(JSON.stringify({
      ok: true,
      pharmacyId: config.pharmacyId,
      databaseFile: config.databaseFile,
      relay: config.relay ? { origin: config.relay.origin, ...inspectRestoredCredential(config) } : { relay: 'not-configured' },
      intake: config.relay ? { databaseFile: config.relay.intakeDatabaseFile, ttlMinutes: config.relay.intakeTtlMs / 60_000 } : null,
      profile: config.profile ? { phone: config.profile.phone, publish: config.profile.publish } : null,
    }, null, 2));
  } else if (command === 'enroll') {
    if (!config.relay) throw new Error('relay-not-configured');
    const identity = await loadOrCreateIdentity(config.relay.identityFile, { pharmacyId: config.pharmacyId });
    const credentials = await enrollConnector({
      relayOrigin: config.relay.origin, token: required('token'), identity, file: config.relay.enrollmentFile,
    });
    console.log(JSON.stringify({
      ok: true, pharmacyId: credentials.pharmacyId, connectorId: credentials.connectorId,
      keyId: identity.current.keyId, publicKey: publicIdentity(identity).publicJwk,
    }, null, 2));
  } else if (command === 'rotate-key') {
    if (!config.relay) throw new Error('relay-not-configured');
    const credentials = loadRelayCredentials(config.relay.enrollmentFile, {
      pharmacyId: config.pharmacyId, relayOrigin: config.relay.origin,
    });
    const before = await loadOrCreateIdentity(config.relay.identityFile, { pharmacyId: config.pharmacyId });
    const identity = await rotateIdentity(config.relay.identityFile, { pharmacyId: config.pharmacyId });
    await publishConnectorKey({ relayOrigin: config.relay.origin, credentials, identity });
    console.log(JSON.stringify({
      ok: true, previousKeyId: before.current.keyId, keyId: identity.current.keyId,
      note: 'Browsers that pinned the previous code will require the patient to verify the new code with the pharmacy.',
    }, null, 2));
  } else if (command === 'snapshot') {
    const result = snapshotDatabase({
      databaseFile: config.databaseFile, targetDir: config.backupDir, stagingDir: config.stagingDir,
      key: config.backupKey, pharmacyId: config.pharmacyId,
    });
    const intakeFile = config.relay?.intakeDatabaseFile;
    const extra = intakeFile && fs.existsSync(intakeFile)
      ? {
        intake: snapshotDatabase({
          databaseFile: intakeFile, targetDir: config.backupDir,
          stagingDir: path.join(path.dirname(intakeFile), '.snapshot-staging'),
          key: config.backupKey, pharmacyId: config.pharmacyId,
        }).filename,
      }
      : {};
    console.log(JSON.stringify({ ok: true, ...result, ...extra }, null, 2));
  } else if (command === 'restore') {
    if (!flag('confirm')) throw new Error('--confirm is required');
    const snapshotFile = required('snapshot');
    const snapshot = JSON.parse(fs.readFileSync(path.resolve(snapshotFile), 'utf8'));
    const result = restoreDatabase({
      snapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
      databaseFile: config.databaseFile, confirm: true,
    });
    const intakeSnapshot = option('intake-snapshot');
    const intakeResult = intakeSnapshot
      ? restoreDatabase({
        snapshot: JSON.parse(fs.readFileSync(path.resolve(intakeSnapshot), 'utf8')),
        key: config.backupKey, pharmacyId: config.pharmacyId,
        databaseFile: config.relay.intakeDatabaseFile, confirm: true,
      })
      : null;
    const retired = retireTransportIdentity({ config });
    console.log(JSON.stringify({
      ok: true, ...result, intake: intakeResult, transport: retired,
      next: 'Start the connector normally, then re-enroll with a fresh one-time token from the relay operator.',
    }, null, 2));
  } else if (command === 'aggregate') {
    if (!config.relay) throw new Error('relay-not-configured');
    const day = option('day');
    const period = day
      ? localDayBounds(day, config.profile?.timezone ?? 'America/Toronto')
      : { from: required('from'), to: required('to'), timeZone: config.profile?.timezone ?? 'America/Toronto' };
    const store = new ConsultationStore(config.databaseFile);
    const intakeStore = fs.existsSync(config.relay.intakeDatabaseFile) ? new IntakeStore(config.relay.intakeDatabaseFile) : null;
    try {
      const authorization = {
        approved: flag('authorized'),
        contractRef: option('contract', ''),
        approvedAt: option('approved-at', ''),
        retentionDays: Number(option('retention-days', '0')) || null,
      };
      const result = buildAggregate({
        store, intake: intakeStore, pharmacyId: config.pharmacyId,
        from: period.from, to: period.to, timeZone: period.timeZone,
        authorization, batchId: required('batch'), revision: Number(option('revision', '1')),
        supersedes: option('supersedes'),
      });
      if (!result.ok) {
        console.error(JSON.stringify(result));
        process.exitCode = 1;
      } else {
        const out = option('out');
        if (out) fs.writeFileSync(path.resolve(out), `${JSON.stringify(result.batch, null, 2)}\n`, { mode: 0o600 });
        console.log(JSON.stringify(result.batch, null, 2));
      }
    } finally {
      intakeStore?.close();
      store.close();
    }
  } else {
    console.error(`unknown command: ${command}`);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`connector: ${error?.message || 'failed'}`);
  process.exitCode = 1;
}
