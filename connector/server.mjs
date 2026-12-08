// Reference pharmacy-owned connector server (synthetic profile).
// Everything clinical stays in the local SQLite file under the configured data directory. There is no
// central fallback: if this process or its local database is unavailable, the request fails; no
// patient payload is forwarded anywhere else. The public control plane is not implemented here.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { pathToFileURL } from 'node:url';
import { loadConnectorConfig, validatePublicProfile } from './config.mjs';
import { assertWindowsProtectedPaths, isWindows } from './win-security.mjs';
import { ConsultationStore, assertDatabaseSetIntact } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { mountConsultation } from '../clinical/consultation/http.mjs';
import { loadStaffAccounts } from '../clinical/consultation/staff-accounts.mjs';
import { snapshotDatabase } from './snapshot.mjs';
import { IntakeStore } from './intake-store.mjs';
import { createIntakeService } from './intake-service.mjs';
import { createOperationHandler } from './operations.mjs';
import { createRelayTransport, createRelaySocketTransport } from './relay-client.mjs';
import { loadOrCreateIdentity } from './identity.mjs';
import { loadRelayCredentials } from './enrollment.mjs';
import { createInviteGateway } from './relay-invite.mjs';
import { createStaffAuth } from '../clinical/consultation/staff-auth.mjs';
import { buildAggregate, localDayBounds, localMeasures } from './analytics.mjs';

export function createConnectorServer(config, {
  intake = null, relayStatus = null, identityInfo = null, profile = null, analytics = null,
  store: injected = null,
} = {}) {
  const store = injected ?? new ConsultationStore(config.databaseFile, { dbEncryptionKey: config.dbEncryptionKey ?? null });
  try {
    // A real pharmacy tenant row is additive and stays `connected = 0`: the public intake path binds the
    // tenant itself, while ordinary account routing to a real pharmacy remains disabled.
    store.ensurePharmacy(config.pharmacyId, config.pharmacyName);
    const staff = loadStaffAccounts(config.staffAccountsFile);
    for (const [username, account] of Object.entries(staff.accounts)) {
      if (account.pharmacyId !== config.pharmacyId) {
        throw new Error(`staff-account-tenant-mismatch:${username}`);
      }
    }
    // One local authentication authority for every staff caller: the login, the role resolver used by
    // clinical writes, and every authenticated route resolve the same current local account state.
    const staffAuth = createStaffAuth({ store, accounts: staff.accounts, verifyMiss: staff.verifyMiss });
    const service = createConsultationService({
      store, backupKey: config.backupKey, backupDir: config.backupDir,
      backupSync: config.backupSync ?? null,
      // No provider key or opt-in is configured by the connector; the static interview sequence is used.
      environment: config.environment,
      staffRoleResolver: (username, pharmacyId) => {
        const account = staffAuth.get(username);
        return account && !account.disabled && account.pharmacyId === pharmacyId ? account.role ?? null : null;
      },
    });
    const app = express();
    app.disable('x-powered-by');
    const configuredOriginHost = (() => {
      try { return new URL(config.publicOrigin).hostname.toLowerCase(); } catch { return ''; }
    })();
    const allowedHosts = new Set([
      '127.0.0.1', 'localhost', '::1', String(config.host || '').toLowerCase(), configuredOriginHost,
    ].filter(Boolean));
    app.use((req, res, next) => {
      const rawHost = String(req.headers.host || '').trim().toLowerCase();
      let hostname = '';
      if (rawHost.startsWith('[')) {
        const end = rawHost.indexOf(']');
        const tail = end > 1 ? rawHost.slice(end + 1) : '';
        if (end > 1 && (tail === '' || /^:\d+$/.test(tail))) hostname = rawHost.slice(1, end);
      } else if (rawHost) {
        const idx = rawHost.indexOf(':');
        if (idx === -1) hostname = rawHost;
        else if (/^\d+$/.test(rawHost.slice(idx + 1))) hostname = rawHost.slice(0, idx);
      }
      if (!hostname || !allowedHosts.has(hostname)) {
        return res.status(421).type('application/json').send(JSON.stringify({ ok: false, code: 'host-refused' }));
      }
      next();
    });
    mountConsultation(app, {
      store, service, staffAccounts: staff.accounts, staffVerifyMiss: staff.verifyMiss,
      sessionKey: config.sessionKey, origin: config.publicOrigin,
      // Public registration and tracking links belong to the central directory, never to this
      // pharmacy-local origin. Without a relay the local origin is the only known origin.
      relayOrigin: config.relay?.origin ?? null,
      secureCookies: config.publicOrigin.startsWith('https://'),
      intake, profile, analytics, staffAuth, environment: config.environment,
      mfaRequired: config.mfaRequired === true,
    });
    app.get('/connector/status', (_req, res) => {
      res.set({ 'cache-control': 'no-store' }).json({
        ok: true,
        mode: 'synthetic-local',
        pharmacyId: config.pharmacyId,
        storage: 'local-sqlite',
        centralFallback: false,
        transports: config.transports,
        relay: relayStatus ? relayStatus() : null,
        // Public key id and the human verification code. The private key is never exposed; the local
        // page is the trusted channel a staff member reads the code from when pairing centrally.
        identity: identityInfo ? identityInfo() : null,
        clinicalReady: false,
        realPatientData: false,
        environment: config.environment,
        authorization: 'nonclinical-only',
        clinicalEnabled: false,
        publicOrigin: config.publicOrigin,
        staffApp: {
          authAuthority: 'local',
          centralCredentialAuthority: false,
          sessions: 'host-only cookie; HttpOnly; SameSite=Strict; Secure on https',
          passwordReset: 'local single-use code issued by a pharmacist; owner recovery is local-only',
          // Optional policy: a second factor is demanded when the account enrolled one, or for every
          // account when this flag is set. A future clinical mode requires it; clinical stays refused.
          mfaRequired: config.mfaRequired === true,
        },
        // Deployment gates this process cannot measure. They stay explicitly unverified instead of
        // being promoted by a passing test suite.
        readiness: {
          tlsTermination: 'left to the pharmacy-side reverse proxy or OS; not verified here',
          tunnel: config.tunnel
            ? { provider: config.tunnel.provider, assignedHostname: config.tunnel.assignedHostname, routeIsolationVerified: false }
            : 'not-configured (physical/local access only)',
          volumeEncryption: 'not verified here; Windows data-volume encryption is a required deployment gate',
          clinicalReady: false,
          realPatientData: false,
        },
        // The reference connector does not implement TLS, a Windows service, ACL hardening, cloud sync
        // APIs or an installer. These are explicit gaps, not hidden capabilities.
        limitations: {
          tls: 'reverse-proxy-or-os-terminated; not implemented here',
          windowsService: 'not implemented (reference runtime only)',
          cloudApi: 'not-configured',
          sync: 'one-way encrypted snapshot only',
        },
      });
    });
    return { app, store, service, staff, staffAuth };
  } catch (error) {
    if (!injected) {
      try { store.close(); } catch { /* already closed */ }
    }
    throw error;
  }
}

// Everything that needs the pharmacy private key or the relay credential is loaded asynchronously,
// outside the synchronous app factory. Nothing is generated unless a relay block is configured.
async function createRelayRuntime(config, store) {
  if (!config.relay) return { intake: null, intakeStore: null, identity: null, credentials: null, pharmacy: null };
  const identity = await loadOrCreateIdentity(config.relay.identityFile, { pharmacyId: config.pharmacyId });
  const credentials = loadRelayCredentials(config.relay.enrollmentFile, {
    pharmacyId: config.pharmacyId, relayOrigin: config.relay.origin,
  });
  const intakeStore = new IntakeStore(config.relay.intakeDatabaseFile, {
    dbEncryptionKey: config.dbEncryptionKey ?? null,
  });
  try {
    const stored = intakeStore.getProfile();
    const base = config.profile ?? {};
    const pharmacy = {
      id: config.pharmacyId,
      name: stored?.name ?? base.name ?? config.pharmacyName,
      address: stored?.address ?? base.address ?? '',
      city: stored?.city ?? base.city ?? '',
      postalCode: stored?.postalCode ?? base.postalCode ?? '',
      phone: stored?.phone ?? base.phone ?? '',
      fax: stored?.fax ?? base.fax ?? '',
      timezone: stored?.timezone ?? base.timezone ?? 'America/Toronto',
      weeklyHours: stored?.weeklyHours ?? base.weeklyHours ?? Array(7).fill(null),
      closedDays: stored?.closedDays ?? base.closedDays ?? [],
      publish: stored?.publish ?? base.publish === true,
      acceptingIntake: stored?.acceptingIntake ?? base.acceptingIntake !== false,
    };
    const intake = createIntakeService({
      intakeStore,
      store,
      pharmacy,
      settings: {
        formTtlMs: config.relay.intakeTtlMs,
        trackingTtlMs: config.relay.trackingTtlMs,
        receiptRetentionMs: config.relay.receiptRetentionDays * 24 * 60 * 60 * 1000,
        maxExtensionMs: config.relay.maxExtensionMs,
        // The intake service refuses an unkeyed form unless this explicit synthetic flag is set.
        keyId: identity.current.keyId,
        allowSyntheticUnverifiedIntake: config.relay.allowSyntheticUnverifiedIntake === true,
      },
    });
    return { intake, intakeStore, identity, credentials, pharmacy };
  } catch (error) {
    try { intakeStore.close(); } catch { /* already closed */ }
    throw error;
  }
}

function assertDatabaseSidecarAcls(databaseFile, field) {
  assertDatabaseSetIntact(databaseFile, field);
  if (!isWindows()) return;
  const targets = ['', '-wal', '-shm']
    .map((suffix) => `${databaseFile}${suffix}`)
    .filter((file) => fs.existsSync(file))
    .map((file) => ({ target: file, field, kind: 'file', access: 'write', mustExist: true }));
  if (targets.length) assertWindowsProtectedPaths(targets);
}

export async function startConnector(config) {
  assertDatabaseSidecarAcls(config.databaseFile, 'database-file');
  if (config.relay?.intakeDatabaseFile) {
    assertDatabaseSidecarAcls(config.relay.intakeDatabaseFile, 'intake-database-file');
  }
  // The clinical store may be encrypted at rest: the same configured key must open it here, or the
  // service fails closed instead of reading ciphertext as plaintext.
  const store = new ConsultationStore(config.databaseFile, {
    dbEncryptionKey: config.dbEncryptionKey ?? null,
  });
  let runtime = null;
  let transport = null;
  let server = null;
  try {
    // The relay runtime must use the same open store the HTTP app will use, so identity/credentials are
    // loaded before the app is built and the intake commit path shares one connection.
    runtime = await createRelayRuntime(config, store);
    const relayStatus = () => (transport ? transport.status() : null);
    const identityInfo = runtime.identity
      ? () => {
        const keyId = runtime.identity.current.keyId;
        // The full 32-hex key id is the out-of-band verification value: it is a truncated public-key
        // fingerprint, not a signature or a protocol proof. Only the first 12 hex were shown before;
        // comparison now covers the whole displayed value.
        return { keyId, keyCode: keyId.toUpperCase().match(/.{1,4}/g)?.join('-') ?? '' };
      }
      : null;
    let gateway = null;
    let staffAuthView = null;
    // The local staff application owns profile and report surfaces; no central gateway supplies them.
    const localProfile = {
      get: (session) => ({
        ok: true,
        profile: runtime.intakeStore?.getProfile?.() ?? config.profile ?? null,
        editable: Boolean(runtime.intakeStore) && staffAuthView?.get(session.uid)?.role === 'pharmacist',
        keyCode: identityInfo?.().keyCode ?? null,
      }),
      update: (session, next) => {
        if (staffAuthView?.get(session.uid)?.role !== 'pharmacist') return { ok: false, code: 'role-unverified' };
        if (!runtime.intakeStore) return { ok: false, code: 'profile-unavailable' };
        try {
          const validated = validatePublicProfile(next, {
            pharmacyId: config.pharmacyId, pharmacyName: config.pharmacyName,
          });
          // The reviewed public identity (name/address/city/postal/phone) is not editable through this
          // local route; a change needs a fresh registration review and activation at the relay.
          const current = runtime.intakeStore?.getProfile?.() ?? config.profile;
          if (!current) {
            // Initial onboarding may create the profile; a later protected change still goes through a
            // fresh registration review rather than this route.
            runtime.intakeStore?.setProfile?.(validated, new Date().toISOString());
            return { ok: true, profile: validated };
          }
          const norm = (value) => String(value ?? '').toLowerCase().normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
          const phone = (value) => String(value ?? '').replace(/\D/g, '');
          if (norm(current.name) !== norm(validated.name)
            || norm(current.address) !== norm(validated.address)
            || norm(current.city) !== norm(validated.city)
            || norm(current.postalCode) !== norm(validated.postalCode)
            || phone(current.phone) !== phone(validated.phone)) {
            return { ok: false, code: 'profile-identity-review-required' };
          }
          runtime.intakeStore?.setProfile?.(validated, new Date().toISOString());
          // Directory contact fields only; verification and activation remain relay operator decisions.
          transport?.publishProfile(validated).catch(() => { /* reported by status */ });
          return { ok: true, profile: validated };
        } catch { return { ok: false, code: 'profile-invalid' }; }
      },
    };
    const localAnalytics = {
      report: (session, query) => {
        const timezone = config.profile?.timezone ?? 'America/Toronto';
        const bounds = typeof query?.day === 'string' && query.day
          ? localDayBounds(query.day, timezone)
          : { from: query?.from, to: query?.to };
        return localMeasures({ store, intake: null, pharmacyId: config.pharmacyId, from: bounds.from, to: bounds.to });
      },
      export: (session, payload) => buildAggregate({
        store, intake: null, pharmacyId: config.pharmacyId,
        from: payload.from, to: payload.to, timeZone: config.profile?.timezone ?? 'America/Toronto',
        authorization: config.analyticsAuthorization,
        batchId: payload.batchId, revision: Number(payload.revision ?? 1), supersedes: payload.supersedes ?? null,
      }),
    };
    const built = createConnectorServer(config, {
      intake: runtime.intake, relayStatus, identityInfo, store,
      profile: localProfile, analytics: localAnalytics,
    });
    const { app, service } = built;
    const staff = built.staff;
    staffAuthView = built.staffAuth;
    if (runtime.intake && runtime.identity) {
      // Only the QR invite capabilities still cross the relay. Staff login, sessions, profile, reports
      // and backups are local-only.
      gateway = createInviteGateway({ service });
      transport = (config.relay.transport === 'websocket' ? createRelaySocketTransport : createRelayTransport)({
        relayOrigin: config.relay.origin,
        credentials: runtime.credentials,
        identity: runtime.identity,
        profile: runtime.pharmacy,
        // Only unauthenticated intake/tracking and the in-pharmacy QR capabilities cross the relay.
        // Staff authentication and all staff operations are served by the local application.
        handler: createOperationHandler({ intake: runtime.intake, invite: gateway }),
        claims: runtime.intakeStore,
      });
    }
    server = await new Promise((resolve, reject) => {
      const instance = app.listen(config.port, config.host, () => resolve(instance));
      instance.on('error', reject);
    });
    assertDatabaseSidecarAcls(config.databaseFile, 'database-file');
    if (config.relay?.intakeDatabaseFile) {
      assertDatabaseSidecarAcls(config.relay.intakeDatabaseFile, 'intake-database-file');
    }
    // Transient-form housekeeping runs locally; a failure only delays cleanup, never deletes an
    // unconfirmed submission.
    const purge = runtime.intake
      ? setInterval(() => {
        try { runtime.intake.purge(); } catch { /* reported by the next run */ }
      }, 10 * 60_000)
      : null;
    purge?.unref?.();
    transport?.start().catch(() => { /* bounded retry loop; revocation stops it and status reports it */ });
    return {
      server,
      store,
      intake: runtime.intake,
      staff: gateway,
      relay: transport,
      close: () => new Promise((resolve) => {
        if (purge) clearInterval(purge);
        transport?.stop();
        server.close(() => {
          try { runtime.intakeStore?.close(); } catch { /* already closed */ }
          store.close();
          resolve();
        });
      }),
    };
  } catch (error) {
    try { transport?.stop(); } catch { /* ignore */ }
    if (server) {
      try { await new Promise((resolve) => server.close(resolve)); } catch { /* ignore */ }
    }
    try { runtime?.intakeStore?.close(); } catch { /* already closed */ }
    try { store.close(); } catch { /* already closed */ }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = process.argv.indexOf('--config');
  const file = index > 0 ? process.argv[index + 1] : null;
  if (!file) {
    console.error('connector: --config <file> is required; no default configuration exists');
    process.exit(2);
  }
  let started = null;
  try {
    const config = loadConnectorConfig(file, { allowLocalOrigin: process.env.AIPHARM_CONNECTOR_ALLOW_LOCAL === '1' });
    started = await startConnector(config);
    console.log(`connector: local synthetic profile for ${config.pharmacyId} on http://${config.host}:${config.port}`);
    console.log(`connector: data ${path.dirname(config.databaseFile)} · snapshots ${config.backupDir}`);
    console.log('connector: clinicalReady=false realPatientData=false centralFallback=false');
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      await started.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    if (!fs.existsSync(config.backupDir)) fs.mkdirSync(config.backupDir, { recursive: true, mode: 0o700 });
    if (process.env.AIPHARM_CONNECTOR_SNAPSHOT_ON_START === '1') {
      const snapshot = snapshotDatabase({
        databaseFile: config.databaseFile, targetDir: config.backupDir, stagingDir: config.stagingDir,
        key: config.backupKey, pharmacyId: config.pharmacyId,
      });
      console.log(`connector: startup snapshot ${snapshot.filename}`);
    }
  } catch (error) {
    if (started) {
      try { await started.close(); } catch { /* ignore */ }
    }
    console.error(`connector: refused: ${error?.message || 'invalid-configuration'}`);
    process.exit(2);
  }
}
