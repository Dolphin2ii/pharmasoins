#!/usr/bin/env node
// Connector operator CLI: enrollment, key rotation, snapshot, restore, at-rest encryption migration,
// offsite backup sync and the authorized aggregate export. Everything runs on the pharmacy server
// against local files; nothing here is an HTTP API.
import fs from 'node:fs';
import path from 'node:path';
import { loadConnectorConfig } from './config.mjs';
import { loadOrCreateIdentity, rotateIdentity, publicIdentity } from './identity.mjs';
import { enrollConnector, loadRelayCredentials, publishConnectorKey } from './enrollment.mjs';
import { snapshotDatabase } from './snapshot.mjs';
import { restoreDatabase, retireTransportIdentity, inspectRestoredCredential, preflightSnapshot } from './restore.mjs';
import { syncSnapshot } from './backup-sync.mjs';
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
  console.error('usage: connector/cli.mjs <status|enroll|rotate-key|snapshot|restore|encrypt-at-rest|backup-sync|set-profile|aggregate> --config <file>');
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
      environment: config.environment,
      protectedRoot: config.protectedRoot,
      configFile: config.configFile,
      host: config.host,
      port: config.port,
      publicOrigin: config.publicOrigin,
      mfaRequired: config.mfaRequired,
      dbEncryptionConfigured: Boolean(config.dbEncryptionKey),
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
    // The connector must be stopped: this CLI cannot prove the service is down, so the operator states
    // it explicitly and the restore route also refuses a live process when a caller supplies a check.
    if (!flag('service-stopped')) throw new Error('stop-the-connector-and-pass---service-stopped');
    const lockFile = path.join(path.dirname(config.databaseFile), 'connector.lock');
    if (fs.existsSync(lockFile) && !flag('ignore-lock')) throw new Error('restore-connector-running');
    const snapshotFile = required('snapshot');
    const clinicalSnapshot = JSON.parse(fs.readFileSync(path.resolve(snapshotFile), 'utf8'));
    const intakeSnapshot = option('intake-snapshot')
      ? JSON.parse(fs.readFileSync(path.resolve(option('intake-snapshot')), 'utf8'))
      : null;
    // Pre-validate BOTH stores before mutating either: a bad intake snapshot must not leave the clinical
    // database already replaced by a half-completed restore.
    const clinicalPre = preflightSnapshot({
      snapshot: clinicalSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
      databaseFile: config.databaseFile, kind: 'clinical',
    });
    const intakePre = intakeSnapshot
      ? preflightSnapshot({
        snapshot: intakeSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
        databaseFile: config.relay.intakeDatabaseFile, kind: 'intake',
      })
      : null;
    const newerAccepted = clinicalPre.newerAccepted + (intakePre?.newerAccepted ?? 0);
    if (newerAccepted > 0 && !flag('accept-newer')) {
      throw new Error(`active-database-has-newer-accepted-rows:${newerAccepted}:pass---accept-newer-to-discard-them`);
    }
    const result = restoreDatabase({
      snapshot: clinicalSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
      databaseFile: config.databaseFile, confirm: true,
    });
    const intakeResult = intakeSnapshot
      ? restoreDatabase({
        snapshot: intakeSnapshot, key: config.backupKey, pharmacyId: config.pharmacyId,
        databaseFile: config.relay.intakeDatabaseFile, confirm: true, kind: 'intake',
      })
      : null;
    const retired = retireTransportIdentity({ config });
    console.log(JSON.stringify({
      ok: true, ...result, intake: intakeResult, transport: retired,
      newerAcceptedBeforeRestore: newerAccepted,
      next: 'Start the connector normally, then re-enroll with a fresh one-time token from the relay operator.',
    }, null, 2));
  } else if (command === 'encrypt-at-rest') {
    // Explicit, idempotent migration of a database that already holds plaintext rows. It requires the
    // configured db encryption key and refuses to run without it. The transient intake store holds the
    // same answer payloads, so it is migrated in the same operator step.
    if (!config.dbEncryptionKey) throw new Error('db-encryption-key-not-configured');
    const store = new ConsultationStore(config.databaseFile, { dbEncryptionKey: config.dbEncryptionKey });
    const result = {};
    try {
      Object.assign(result, store.reencryptAtRest());
    } finally {
      store.close();
    }
    const intakeFile = config.relay?.intakeDatabaseFile;
    if (intakeFile && fs.existsSync(intakeFile)) {
      const intakeStore = new IntakeStore(intakeFile, { dbEncryptionKey: config.dbEncryptionKey });
      try {
        result.intake = intakeStore.reencryptAtRest();
      } finally {
        intakeStore.close();
      }
    }
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  } else if (command === 'backup-sync') {
    if (!config.backupSync) throw new Error('backup-sync-not-configured');
    const snapshotFile = required('snapshot');
    const result = await syncSnapshot({ snapshotFile: path.resolve(snapshotFile), sync: config.backupSync });
    console.log(JSON.stringify(result, null, 2));
  } else if (command === 'set-profile') {
    // Owner-authorized display identity for the hosted deployment. Writes only the connector's own
    // public-intake profile; clinical rows, staff accounts and the relay record are untouched.
    if (!flag('confirm')) throw new Error('--confirm is required');
    if (!config.relay) throw new Error('relay-not-configured');
    const name = required('name');
    const intakeStore = new IntakeStore(config.relay.intakeDatabaseFile, {
      dbEncryptionKey: config.dbEncryptionKey ?? null,
    });
    try {
      const stored = intakeStore.getProfile() ?? {};
      const base = config.profile ?? {};
      const next = {
        ...base,
        ...stored,
        name,
        address: option('address', stored.address || base.address || ''),
        city: option('city', stored.city || base.city || ''),
        postalCode: option('postal', stored.postalCode || base.postalCode || ''),
        phone: option('phone', stored.phone || base.phone || ''),
        timezone: stored.timezone ?? base.timezone ?? 'America/Toronto',
        // An empty stored schedule falls back to the configured one instead of erasing it.
        weeklyHours: Array.isArray(stored.weeklyHours) && stored.weeklyHours.some(Boolean)
          ? stored.weeklyHours : (base.weeklyHours ?? Array(7).fill(null)),
        closedDays: Array.isArray(stored.closedDays) && stored.closedDays.length
          ? stored.closedDays : (base.closedDays ?? []),
        publish: stored.publish !== false,
      };
      intakeStore.setProfile(next, new Date().toISOString());
      console.log(JSON.stringify({ ok: true, profile: next }, null, 2));
    } finally {
      intakeStore.close();
    }
  } else if (command === 'aggregate') {
    if (!config.relay) throw new Error('relay-not-configured');
    const day = option('day');
    const period = day
      ? localDayBounds(day, config.profile?.timezone ?? 'America/Toronto')
      : { from: required('from'), to: required('to'), timeZone: config.profile?.timezone ?? 'America/Toronto' };
    const store = new ConsultationStore(config.databaseFile, { dbEncryptionKey: config.dbEncryptionKey ?? null });
    const intakeStore = fs.existsSync(config.relay.intakeDatabaseFile)
      ? new IntakeStore(config.relay.intakeDatabaseFile, { dbEncryptionKey: config.dbEncryptionKey ?? null })
      : null;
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
