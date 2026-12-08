// Pharmacy-owned Windows connector — configuration validation.
// Reference implementation only: it validates an explicit local layout, refuses defaults and proves
// nothing about Windows service installation, ACLs or TLS provisioning. No central fallback exists:
// a missing or invalid config stops the process instead of storing patient data centrally.
import fs from 'node:fs';
import path from 'node:path';
import { normalizePhone } from '../clinical/shared/phone.mjs';
import { validateBackupSync } from './backup-sync.mjs';
import { assertClinicalPrerequisites, resolveNonclinicalEnvironment } from '../clinical/shared/environment.mjs';
import { assertDatabaseSetIntact } from '../clinical/consultation/store.mjs';
import {
  assertSafeRawPath, assertWindowsProtectedPaths, ensureProtectedDirectory, isWindows, looksNetworkOrSynced,
} from './win-security.mjs';

export const CONNECTOR_CONFIG_VERSION = 1;
export { assertSafeRawPath, looksNetworkOrSynced };

const PHARMACY = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i;
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/;

// Path-aware containment: a naive string prefix would treat `/backup-other` as inside `/backup`.
// Platform comparison follows Windows case-insensitivity while separators come from `path`.
function comparable(value) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isPathInside(parent, child) {
  const from = comparable(parent);
  const to = comparable(child);
  const relative = path.relative(from, to);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function pathExistsOrSymlink(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function resolveProtectedTarget(target, field) {
  try {
    return realpathNearest(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return path.resolve(target);
    throw new Error(`${field}-unreadable`);
  }
}

function assertInsideProtectedRoot(protectedRoot, entries) {
  if (!protectedRoot) return;
  for (const [field, target] of entries) {
    if (!isPathInside(protectedRoot, resolveProtectedTarget(target, field))) {
      throw new Error(`${field}-outside-protected-root`);
    }
  }
}
// location, including symlinked parents and dangling symlinks, instead of by its spelling.
export function realpathNearest(target, depth = 0) {
  let current = path.resolve(target);
  const suffix = [];
  while (!pathExistsOrSymlink(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    suffix.unshift(path.basename(current));
    current = parent;
  }
  let base;
  try {
    base = fs.realpathSync(current);
  } catch (error) {
    if (depth < 8 && fs.lstatSync(current).isSymbolicLink()) {
      const linked = path.resolve(path.dirname(current), fs.readlinkSync(current));
      base = realpathNearest(linked, depth + 1);
    } else {
      throw error;
    }
  }
  return suffix.length ? path.join(base, ...suffix) : base;
}

/**
 * Reject any layout where plaintext could be created inside the backup destination. The staging
 * directory, the live database directory and the backup destination must be disjoint (equal, nested
 * either way, or symlink-resolved overlap). This runs from configuration and again at snapshot time,
 * before any temporary database is created.
 */
export function assertSnapshotLayout({ databaseFile, targetDir, stagingDir, dataDir }) {
  const target = realpathNearest(targetDir);
  const staging = realpathNearest(stagingDir);
  const dbDir = realpathNearest(path.dirname(databaseFile));
  const data = dataDir ? realpathNearest(dataDir) : dbDir;
  const overlap = (a, b) => comparable(a) === comparable(b) || isPathInside(a, b) || isPathInside(b, a);
  if (overlap(target, staging)) throw new Error('snapshot-path-overlap');
  if (overlap(target, dbDir) || overlap(target, data)) throw new Error('snapshot-path-overlap');
  if (overlap(staging, dbDir) && comparable(staging) !== comparable(path.join(data, '.snapshot-staging'))) {
    // A custom staging directory may not contain or sit inside the live database directory.
    throw new Error('snapshot-path-overlap');
  }
  return { target, staging, dbDir, data };
}

function requireAbsolute(directory, field, options) {
  return assertSafeRawPath(directory, field, options);
}

function ensureWritable(directory, field, options) {
  const resolved = ensureProtectedDirectory(directory, field, options);
  const probe = path.join(resolved, `.write-probe-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(probe, 'probe', { flag: 'wx', mode: 0o600 });
  } catch {
    throw new Error(`${field}-not-writable`);
  } finally {
    try { fs.unlinkSync(probe); } catch { /* best effort */ }
  }
  return resolved;
}

function keyBytes(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field}-missing`);
  const bytes = Buffer.from(value.trim(), 'base64');
  if (bytes.length !== 32) throw new Error(`${field}-must-be-32-bytes`);
  return bytes;
}

function readKeyFile(file, field) {
  if (typeof file !== 'string' || !file) throw new Error(`${field}-missing`);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8').trim(); } catch { throw new Error(`${field}-unreadable`); }
  return keyBytes(raw, field);
}

const CLOCK = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

// The pharmacy's own public profile. It stays local except the explicit directory fields needed to
// match a caller by telephone number; a self-entered profile is never a verification of the pharmacy
// or an approval to process real patients (that is the relay's `active`/`verified` decision).
export function validatePublicProfile(raw, { pharmacyId, pharmacyName } = {}) {
  if (raw === undefined) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('profile-invalid');
  const name = typeof pharmacyName === 'string' ? pharmacyName.normalize('NFC').trim().slice(0, 200) : '';
  if (!name) throw new Error('profile-name-required');
  const phone = normalizePhone(String(raw.phone ?? ''));
  if (!phone) throw new Error('profile-phone-invalid');
  const timezone = typeof raw.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim() : 'America/Toronto';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
  } catch {
    throw new Error('profile-timezone-invalid');
  }
  const hours = raw.weeklyHours === undefined ? Array(7).fill(null) : raw.weeklyHours;
  if (!Array.isArray(hours) || hours.length !== 7) throw new Error('profile-hours-invalid');
  const weeklyHours = hours.map((day) => {
    if (day === null || day === undefined) return null;
    if (typeof day !== 'object' || !CLOCK.test(String(day.open ?? '')) || !CLOCK.test(String(day.close ?? ''))) {
      throw new Error('profile-hours-invalid');
    }
    if (String(day.open) >= String(day.close)) throw new Error('profile-hours-invalid');
    return { open: String(day.open), close: String(day.close) };
  });
  const closedDays = raw.closedDays === undefined ? [] : raw.closedDays;
  if (!Array.isArray(closedDays) || closedDays.length > 7
    || closedDays.some((value) => !Number.isInteger(value) || value < 0 || value > 6)
    || new Set(closedDays).size !== closedDays.length) {
    throw new Error('profile-closed-days-invalid');
  }
  const fax = typeof raw.fax === 'string' ? raw.fax.trim().slice(0, 40) : '';
  if (fax && /[\u0000-\u001f\u007f]/.test(fax)) throw new Error('profile-fax-invalid');
  return {
    pharmacyId,
    name,
    address: typeof raw.address === 'string' ? raw.address.trim().slice(0, 200) : '',
    city: typeof raw.city === 'string' ? raw.city.trim().slice(0, 120) : '',
    postalCode: typeof raw.postalCode === 'string' ? raw.postalCode.trim().slice(0, 12) : '',
    phone,
    fax,
    timezone,
    weeklyHours,
    closedDays: [...closedDays].sort((a, b) => a - b),
    publish: raw.publish === true,
    // Independent of directory publication: a pharmacy may stay listed while refusing new public forms.
    acceptingIntake: raw.acceptingIntake !== false,
  };
}

// Outbound relay enrollment. No inbound endpoint is required: the connector authenticates out and
// long-polls. Present only when this deployment takes public intake through a relay.
function relayBlock(raw, { pharmacyId, databaseFile, dataDir, allowLocalOrigin }) {
  if (raw === undefined) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('relay-invalid');
  const origin = String(raw.origin ?? '').replace(/\/+$/, '');
  if (!ORIGIN.test(origin) && !(allowLocalOrigin && LOCAL_ORIGIN.test(origin))) {
    throw new Error('relay-origin-https-required');
  }
  const identityFile = requireAbsolute(raw.identityFile, 'identity-file');
  const enrollmentFile = requireAbsolute(raw.enrollmentFile, 'enrollment-file');
  const intakeDatabaseFile = raw.intakeDatabaseFile === undefined
    ? path.join(dataDir, 'intake.sqlite')
    : requireAbsolute(raw.intakeDatabaseFile, 'intake-database-file');
  if (looksNetworkOrSynced(intakeDatabaseFile)) throw new Error('intake-database-network-or-synced');
  if (path.resolve(intakeDatabaseFile) === path.resolve(databaseFile)) throw new Error('intake-database-must-differ');
  // Bounded form lifetime. The 15-minute proposal is the default; a deployment may choose another
  // 1–60 minute value. Tracking retention has NO default: the deployment must state it, because a
  // public read-only health-related status link needs an explicit decision, not a hidden default.
  const intakeTtlMs = raw.intakeTtlMs === undefined ? 15 * 60 * 1000 : Number(raw.intakeTtlMs);
  if (!Number.isInteger(intakeTtlMs) || intakeTtlMs < 60_000 || intakeTtlMs > 60 * 60 * 1000) {
    throw new Error('intake-ttl-invalid');
  }
  const trackingTtlMs = Number(raw.trackingTtlMs);
  if (!Number.isInteger(trackingTtlMs) || trackingTtlMs < 60 * 60 * 1000 || trackingTtlMs > 365 * 24 * 60 * 60 * 1000) {
    throw new Error('tracking-ttl-required');
  }
  const receiptRetentionDays = raw.receiptRetentionDays === undefined ? 30 : Number(raw.receiptRetentionDays);
  if (!Number.isInteger(receiptRetentionDays) || receiptRetentionDays < 1 || receiptRetentionDays > 365) {
    throw new Error('receipt-retention-invalid');
  }
  // The unverified public intake path exists only for synthetic loopback tests. It is an explicit
  // flag, refused unless the relay origin is loopback, so it cannot be enabled for a production HTTPS
  // deployment by configuration drift.
  const allowSyntheticUnverifiedIntake = raw.allowSyntheticUnverifiedIntake === true;
  if (allowSyntheticUnverifiedIntake && !LOCAL_ORIGIN.test(origin)) {
    throw new Error('synthetic-intake-requires-loopback');
  }
  // Transport is an explicit deployment choice. No default fallback: an operator who selects
  // WebSocket gets the hibernating socket or a bounded error, never a silent switch to long polling.
  const transport = raw.transport === undefined ? 'http' : String(raw.transport);
  if (!['http', 'websocket'].includes(transport)) throw new Error('relay-transport-invalid');
  return {
    origin,
    identityFile,
    enrollmentFile,
    intakeDatabaseFile,
    pharmacyId,
    intakeTtlMs,
    trackingTtlMs,
    receiptRetentionDays,
    allowSyntheticUnverifiedIntake,
    transport,
    maxExtensionMs: Math.max(intakeTtlMs, 2 * 60 * 60 * 1000),
  };
}

// The outbound tunnel is an external component (for example frp), not something this process
// implements. The configuration records the provider and the exact hostname assigned to this
// pharmacy, and refuses a public origin that is not that hostname, so one installation cannot claim
// another pharmacy's route. Whether the chosen component actually isolates routes per pharmacy is a
// deployment gate this reference runtime cannot verify.
function tunnelBlock(raw, publicOrigin) {
  if (raw === undefined) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('tunnel-invalid');
  if (!['frp', 'cloudflare-tunnel'].includes(raw.provider)) throw new Error('tunnel-provider-unsupported');
  const assignedHostname = String(raw.assignedHostname ?? '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(assignedHostname)) throw new Error('tunnel-hostname-invalid');
  let host;
  try { host = new URL(publicOrigin).hostname.toLowerCase(); } catch { throw new Error('public-origin-https-required'); }
  if (host !== assignedHostname) throw new Error('public-origin-hostname-mismatch');
  return { provider: raw.provider, assignedHostname, identityIsolationVerified: false };
}

/**
 * Validate and normalize an explicit connector configuration object.
 * Required: pharmacyId, pharmacyName, dataDir, backupDir, publicOrigin, sessionKeyFile,
 * staffAccountsFile, backupKeyFile. The active data directory must be local and non-synced; the backup
 * directory may be a user-controlled synced folder, but only an encrypted snapshot is written there.
 */
export function validateConnectorConfig(raw, {
  allowLocalOrigin = false, env = process.env.AIPHARM_ENV, configFile = null, allowRecoveryRetry = false,
} = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('config-missing');
  const pharmacyId = String(raw.pharmacyId ?? '');
  if (!PHARMACY.test(pharmacyId)) throw new Error('pharmacy-id-invalid');
  const pharmacyName = typeof raw.pharmacyName === 'string' ? raw.pharmacyName.trim().slice(0, 200) : '';
  if (!pharmacyName) throw new Error('pharmacy-name-missing');

  if (isWindows() && raw.protectedRoot === undefined) {
    throw new Error('protected-root-required');
  }
  const protectedRoot = raw.protectedRoot === undefined
    ? null : requireAbsolute(raw.protectedRoot, 'protected-root');
  if (protectedRoot) {
    if (!isWindows()) {
      let stat;
      try {
        stat = fs.lstatSync(protectedRoot);
      } catch {
        throw new Error('protected-root-unreadable');
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error('protected-root-not-directory');
      }
    } else {
      assertWindowsProtectedPaths([{
        target: protectedRoot, field: 'protected-root', kind: 'dir', access: 'write',
        mustExist: true, requireProtectedRoot: true,
      }]);
    }
  }
  const resolvedProtectedRoot = protectedRoot ? fs.realpathSync(protectedRoot) : null;
  const rawConfigFile = configFile == null ? null : requireAbsolute(configFile, 'config-file');

  const dataDir = requireAbsolute(raw.dataDir, 'data-dir');
  const backupDir = requireAbsolute(raw.backupDir, 'backup-dir', {
    allowSyncedName: !resolvedProtectedRoot && !isWindows(),
  });
  if (looksNetworkOrSynced(dataDir)) throw new Error('data-dir-network-or-synced');
  if (dataDir === backupDir) throw new Error('backup-dir-must-differ');

  // Pre-validate all secret, relay, database, and runtime fields before creating any directory or probing disk.
  const rawSessionKeyFile = requireAbsolute(raw.sessionKeyFile, 'session-key');
  const rawBackupKeyFile = requireAbsolute(raw.backupKeyFile, 'backup-key');
  const rawDbKeyFile = raw.dbEncryptionKeyFile === undefined
    ? null : requireAbsolute(raw.dbEncryptionKeyFile, 'db-encryption-key');
  const rawStaffAccountsFile = requireAbsolute(raw.staffAccountsFile, 'staff-accounts');
  const rawStagingDir = raw.stagingDir === undefined
    ? path.join(dataDir, '.snapshot-staging')
    : requireAbsolute(raw.stagingDir, 'staging-dir');
  if (looksNetworkOrSynced(rawStagingDir)) throw new Error('staging-dir-network-or-synced');
  if (path.resolve(rawStagingDir) === path.resolve(backupDir)) throw new Error('staging-dir-must-differ-from-backup');

  const publicOrigin = String(raw.publicOrigin ?? '').replace(/\/+$/, '');
  if (!ORIGIN.test(publicOrigin) && !(allowLocalOrigin && LOCAL_ORIGIN.test(publicOrigin))) {
    throw new Error('public-origin-https-required');
  }

  // Explicit environment with deterministic precedence and a safe nonclinical default. `clinical` is
  // declared but refused in this slice even with a valid HTTPS origin and every other setting correct.
  const environment = resolveNonclinicalEnvironment({ configured: raw.environment, fromEnv: env });
  // Staff second-factor policy. It cannot unlock clinical processing (that stays refused) but the gate
  // states the requirement explicitly instead of inventing an implicit default.
  const mfaRequired = raw.mfaRequired === true;
  if (raw.mfaRequired !== undefined && typeof raw.mfaRequired !== 'boolean') throw new Error('mfa-required-invalid');
  assertClinicalPrerequisites({ environment, mfaRequired });
  // A `development` label means a loopback test runtime; a hosted HTTPS origin is demonstration hosting
  // (production infrastructure serving nonclinical data), never clinical authorization.
  if (environment === 'development' && !LOCAL_ORIGIN.test(publicOrigin)) {
    throw new Error('environment-conflict-development-requires-local-origin');
  }

  const preDataDir = resolveProtectedTarget(dataDir, 'data-dir');
  const preDatabaseFile = path.join(preDataDir, 'consultation.sqlite');
  const profile = raw.profile === undefined ? null : validatePublicProfile(raw.profile, { pharmacyId, pharmacyName });
  const preRelay = relayBlock(raw.relay, {
    pharmacyId, databaseFile: preDatabaseFile, dataDir: preDataDir, allowLocalOrigin,
  });
  const tunnel = tunnelBlock(raw.tunnel, publicOrigin);
  const port = raw.port === undefined ? 27135 : Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port-invalid');
  // The default is loopback. A colocated reverse proxy on a private bridge may be given an explicit
  // private address; a wildcard or public bind is refused.
  const host = raw.host === undefined ? '127.0.0.1' : String(raw.host);
  const privateHost = /^(127\.0\.0\.1|::1)$/.test(host)
    || /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host);
  if (!privateHost) throw new Error('host-must-be-loopback-or-private');
  if (!/^(127\.0\.0\.1|::1)$/.test(host) && !ORIGIN.test(publicOrigin)) {
    throw new Error('public-origin-https-required');
  }

  // Optional, explicit authorization for the owner-facing aggregate export. No authorization means
  // the export is refused; removing it revokes the capability. No patient data is involved either way.
  let analyticsAuthorization = null;
  if (raw.analytics !== undefined) {
    const auth = raw.analytics?.authorization;
    if (!auth || auth.approved !== true || typeof auth.contractRef !== 'string' || !auth.contractRef.trim()) {
      throw new Error('analytics-authorization-invalid');
    }
    analyticsAuthorization = {
      approved: true,
      contractRef: auth.contractRef.trim().slice(0, 200),
      approvedAt: typeof auth.approvedAt === 'string' ? auth.approvedAt.slice(0, 40) : '',
      retentionDays: Number.isInteger(auth.retentionDays) ? auth.retentionDays : null,
    };
  }
  const backupSync = raw.backupSync === undefined ? null : validateBackupSync(raw.backupSync);

  // Read-only Windows preflight across every configured root, directory, key, config, database, and relay path
  // before any directory creation or write probe occurs.
  assertInsideProtectedRoot(resolvedProtectedRoot, [
    ...(rawConfigFile ? [['config-file', rawConfigFile]] : []),
    ['data-dir', dataDir],
    ['backup-dir', backupDir],
    ['staging-dir', rawStagingDir],
    ['database-file', preDatabaseFile],
    ['session-key', rawSessionKeyFile],
    ['backup-key', rawBackupKeyFile],
    ['staff-accounts', rawStaffAccountsFile],
    ...(rawDbKeyFile ? [['db-encryption-key', rawDbKeyFile]] : []),
    ...(preRelay ? [
      ['identity-file', preRelay.identityFile],
      ['enrollment-file', preRelay.enrollmentFile],
      ['intake-database-file', preRelay.intakeDatabaseFile],
    ] : []),
  ]);
  const staticAclChecks = [
    ...(rawConfigFile ? [{ target: rawConfigFile, field: 'config-file', kind: 'file', access: 'read', mustExist: true }] : []),
    { target: rawSessionKeyFile, field: 'session-key', kind: 'file', access: 'read', mustExist: true },
    { target: rawBackupKeyFile, field: 'backup-key', kind: 'file', access: 'read', mustExist: true },
    { target: rawStaffAccountsFile, field: 'staff-accounts', kind: 'file', access: 'read', mustExist: true },
    ...(rawDbKeyFile
      ? [{ target: rawDbKeyFile, field: 'db-encryption-key', kind: 'file', access: 'read', mustExist: true }]
      : []),
  ];
  const preflightAclChecks = [
    { target: dataDir, field: 'data-dir', kind: 'dir', access: 'write', mustExist: false },
    {
      target: backupDir,
      field: 'backup-dir',
      kind: 'dir',
      access: 'write',
      mustExist: false,
      allowSyncedName: !resolvedProtectedRoot && !isWindows(),
    },
    { target: rawStagingDir, field: 'staging-dir', kind: 'dir', access: 'write', mustExist: false },
    ...staticAclChecks,
    { target: preDatabaseFile, field: 'database-file', kind: 'file', access: 'write', mustExist: fs.existsSync(preDatabaseFile) },
    ...['-wal', '-shm']
      .map((suffix) => `${preDatabaseFile}${suffix}`)
      .filter((file) => fs.existsSync(file))
      .map((file) => ({ target: file, field: 'database-file', kind: 'file', access: 'write', mustExist: true })),
    ...(preRelay
      ? [
        {
          target: preRelay.identityFile,
          field: 'identity-file',
          kind: 'file',
          access: 'write',
          mustExist: fs.existsSync(preRelay.identityFile),
        },
        {
          target: preRelay.enrollmentFile,
          field: 'enrollment-file',
          kind: 'file',
          access: 'write',
          mustExist: fs.existsSync(preRelay.enrollmentFile),
        },
        {
          target: preRelay.intakeDatabaseFile,
          field: 'intake-database-file',
          kind: 'file',
          access: 'write',
          mustExist: fs.existsSync(preRelay.intakeDatabaseFile),
        },
        ...['-wal', '-shm']
          .map((suffix) => `${preRelay.intakeDatabaseFile}${suffix}`)
          .filter((file) => fs.existsSync(file))
          .map((file) => ({ target: file, field: 'intake-database-file', kind: 'file', access: 'write', mustExist: true })),
      ]
      : []),
  ];
  assertWindowsProtectedPaths(preflightAclChecks);
  assertDatabaseSetIntact(preDatabaseFile, 'database-file', { allowRecoveryRetry });
  if (preRelay) assertDatabaseSetIntact(preRelay.intakeDatabaseFile, 'intake-database-file', { allowRecoveryRetry });
  assertSnapshotLayout({
    databaseFile: preDatabaseFile,
    targetDir: backupDir, stagingDir: rawStagingDir, dataDir,
  });

  const sessionKey = readKeyFile(rawSessionKeyFile, 'session-key');
  if (sessionKey.length < 32) throw new Error('session-key-too-short');
  const backupKey = readKeyFile(rawBackupKeyFile, 'backup-key');
  // Optional application-level encryption at rest for the sensitive answer/note/document columns. This
  // is a companion to OS full-disk encryption (BitLocker/LUKS), not a replacement for it.
  const dbEncryptionKey = rawDbKeyFile === null
    ? null : readKeyFile(rawDbKeyFile, 'db-encryption-key');
  const staffAccountsFile = rawStaffAccountsFile;
  if (!fs.existsSync(staffAccountsFile)) throw new Error('staff-accounts-unreadable');

  const resolvedData = ensureWritable(dataDir, 'data-dir');
  const resolvedBackup = ensureWritable(backupDir, 'backup-dir', {
    allowSyncedName: !resolvedProtectedRoot && !isWindows(),
  });
  if (resolvedData === resolvedBackup) throw new Error('backup-dir-must-differ');
  // Plaintext snapshot staging belongs beside the live database, never in the (possibly synced)
  // backup destination. It is an explicit local path and is validated like the data directory.
  const stagingDir = raw.stagingDir === undefined
    ? path.join(resolvedData, '.snapshot-staging')
    : requireAbsolute(raw.stagingDir, 'staging-dir');
  if (looksNetworkOrSynced(stagingDir)) throw new Error('staging-dir-network-or-synced');
  if (path.resolve(stagingDir) === resolvedBackup) throw new Error('staging-dir-must-differ-from-backup');
  // Reject containment before creating the staging directory, then verify the real resolved path.
  assertSnapshotLayout({
    databaseFile: path.join(resolvedData, 'consultation.sqlite'),
    targetDir: resolvedBackup, stagingDir, dataDir: resolvedData,
  });
  const resolvedStaging = ensureWritable(stagingDir, 'staging-dir');
  const databaseFile = path.join(resolvedData, 'consultation.sqlite');
  assertSnapshotLayout({
    databaseFile,
    targetDir: resolvedBackup, stagingDir: resolvedStaging, dataDir: resolvedData,
  });

  const relay = relayBlock(raw.relay, { pharmacyId, databaseFile, dataDir: resolvedData, allowLocalOrigin });
  const aclChecks = [
    ...staticAclChecks,
    ...['', '-wal', '-shm']
      .map((suffix) => `${databaseFile}${suffix}`)
      .filter((file) => fs.existsSync(file))
      .map((file) => ({ target: file, field: 'database-file', kind: 'file', access: 'write', mustExist: true })),
    ...(relay
      ? [
        { target: relay.identityFile, field: 'identity-file', kind: 'file', access: 'write', mustExist: false },
        { target: relay.enrollmentFile, field: 'enrollment-file', kind: 'file', access: 'write', mustExist: false },
        { target: relay.intakeDatabaseFile, field: 'intake-database-file', kind: 'file', access: 'write', mustExist: false },
        ...['-wal', '-shm']
          .map((suffix) => `${relay.intakeDatabaseFile}${suffix}`)
          .filter((file) => fs.existsSync(file))
          .map((file) => ({ target: file, field: 'intake-database-file', kind: 'file', access: 'write', mustExist: true })),
      ]
      : []),
  ];
  assertWindowsProtectedPaths(aclChecks);
  assertDatabaseSetIntact(databaseFile, 'database-file', { allowRecoveryRetry });
  if (relay) assertDatabaseSetIntact(relay.intakeDatabaseFile, 'intake-database-file', { allowRecoveryRetry });

  const resolvedConfigFile = rawConfigFile ? resolveProtectedTarget(rawConfigFile, 'config-file') : null;
  assertInsideProtectedRoot(resolvedProtectedRoot, [
    ...(resolvedConfigFile ? [['config-file', resolvedConfigFile]] : []),
    ['data-dir', resolvedData],
    ['backup-dir', resolvedBackup],
    ['staging-dir', resolvedStaging],
    ['database-file', databaseFile],
    ['session-key', rawSessionKeyFile],
    ['backup-key', rawBackupKeyFile],
    ['staff-accounts', staffAccountsFile],
    ...(rawDbKeyFile ? [['db-encryption-key', rawDbKeyFile]] : []),
    ...(relay ? [
      ['identity-file', relay.identityFile],
      ['enrollment-file', relay.enrollmentFile],
      ['intake-database-file', relay.intakeDatabaseFile],
    ] : []),
  ]);

  return {
    version: CONNECTOR_CONFIG_VERSION,
    protectedRoot: resolvedProtectedRoot,
    configFile: resolvedConfigFile,
    environment,
    mfaRequired,
    pharmacyId,
    pharmacyName,
    dataDir: resolvedData,
    databaseFile,
    backupDir: resolvedBackup,
    stagingDir: resolvedStaging,
    publicOrigin,
    port,
    host,
    sessionKey,
    backupKey,
    dbEncryptionKey,
    backupSync,
    staffAccountsFile,
    profile,
    relay,
    tunnel,
    analyticsAuthorization,
    // Honest capability states: the reference connector does not implement these transports.
    transports: {
      local: true,
      relay: relay ? (relay.transport === 'websocket' ? 'outbound-hibernating-websocket' : 'outbound-long-poll') : 'not-configured',
      sftp: backupSync?.mode === 'sftp' ? 'configured' : 'not-configured',
      ssh: backupSync?.mode === 'scp' ? 'configured' : 'not-configured',
      cloudApi: backupSync?.mode === 'rclone' ? 'configured' : 'not-configured',
    },
  };
}

export function loadConnectorConfig(file, options = {}) {
  const normalized = requireAbsolute(file, 'config-file');
  assertWindowsProtectedPaths([{ target: normalized, field: 'config-file', kind: 'file', access: 'read', mustExist: true }]);
  const raw = JSON.parse(fs.readFileSync(normalized, 'utf8'));
  return validateConnectorConfig(raw, { ...options, configFile: normalized });
}
