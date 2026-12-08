#!/usr/bin/env node
// Separate, narrowly bound test service for the AI PharmAgent collecte module. It does not import
// or mount the evidence MCP, the knowledge graph, the writer intake or any Réclamacie service.
import { createHmac } from 'node:crypto';

// Test DB, WAL and sidecars stay 0600 even under a permissive system umask.
process.umask(0o077);
import { CollecteStore } from './collecte-store.mjs';
import { createCollecteService } from './collecte.mjs';
import { createCollecteApp } from './collecte-http.mjs';
// Additive: the consultation module mounts on the same app/unit and opens its own connection to
// the same SQLite file. It never changes the /collecte/ routes.
import { ConsultationStore } from './consultation/store.mjs';
import { createConsultationService } from './consultation/service.mjs';
import { mountConsultation } from './consultation/http.mjs';
import { loadStaffAccounts } from './consultation/staff-accounts.mjs';
import { createStaffAuth } from './consultation/staff-auth.mjs';
import { parseBackupKey } from './consultation/backup.mjs';
import { resolveNonclinicalEnvironment } from './shared/environment.mjs';

// The legacy test mount is development/demonstration only. There is no clinical mode: a clinical label
// is refused here, and the shared test hash account cannot be promoted to real-patient authority.
let ENVIRONMENT;
try {
  ENVIRONMENT = resolveNonclinicalEnvironment({ fromEnv: process.env.AIPHARM_ENV });
} catch (error) {
  console.error(`aipharmagent collecte test service refused: ${error.message}`);
  process.exit(1);
}

const PORT = Number(process.env.AIPHARM_COLLECTE_PORT || 27134);
const HOST = process.env.AIPHARM_COLLECTE_HOST || '127.0.0.1';
const DB = process.env.AIPHARM_COLLECTE_DB || '/var/lib/aipharmagent-collecte/collecte-test.sqlite';
const PHARMACY_ID = (process.env.AIPHARM_COLLECTE_PHARMACY_ID || 'pharmacie-test-synthetique').trim();
const PHARMACY_NAME = (process.env.AIPHARM_COLLECTE_PHARMACY_NAME || 'Pharmacie Pharmasoins').trim();
const STAFF_HASH = (process.env.AIPHARM_COLLECTE_STAFF_HASH || '').trim();
const STAFF_USER = (process.env.AIPHARM_COLLECTE_STAFF_USER || 'owner').trim();
// Independent signing secret. Never derive this from the MCP owner token or any other service.
const SECRET = (process.env.AIPHARM_COLLECTE_SESSION_SECRET || '').trim();
const ORIGIN = (process.env.AIPHARM_COLLECTE_ORIGIN || 'https://pharmasoins.ca').replace(/\/$/, '');
const BASE_URL = (process.env.AIPHARM_COLLECTE_BASE_URL || `${ORIGIN}/collecte/p`).trim();
// Optional protected snapshot of the Réclamacie staff accounts. Without it the consultation
// workspace keeps its single local test account; with it every login is bound to its verified
// pharmacy by the imported mapping, never by a request header.
const STAFF_FILE = (process.env.AIPHARM_CONSULTATION_STAFF_FILE || '').trim();
const BACKUP_DIR = (process.env.AIPHARM_CONSULTATION_BACKUP_DIR || '/var/lib/aipharmagent-collecte/backups').trim();

if (!STAFF_HASH) {
  console.error('AIPHARM_COLLECTE_STAFF_HASH is required');
  process.exit(1);
}
if (SECRET.length < 43) {
  console.error('AIPHARM_COLLECTE_SESSION_SECRET must be an independent secret of at least 43 characters');
  process.exit(1);
}
// The cookie escape exists only for a loopback development run; a demonstration must use Secure cookies.
const INSECURE_COOKIE = process.env.AIPHARM_COLLECTE_INSECURE_COOKIE === '1';
if (INSECURE_COOKIE && ENVIRONMENT !== 'development') {
  console.error('AIPHARM_COLLECTE_INSECURE_COOKIE is a development-only loopback escape');
  process.exit(1);
}

const sessionKey = createHmac('sha256', SECRET).update('aipharmagent-collecte-session-v1').digest();
const store = new CollecteStore(DB);
const service = createCollecteService({
  pharmacyId: PHARMACY_ID, name: PHARMACY_NAME, displayBaseUrl: BASE_URL, store,
});
const consultationStore = new ConsultationStore(DB);
// Imported accounts are additive; the local test hash stays available for development only.
let staffAccounts = { [STAFF_USER]: { pharmacyId: PHARMACY_ID, hash: STAFF_HASH, role: 'pharmacist' } };
let staffVerifyMiss = null;
let staffVerifyMissAsync = null;
if (STAFF_FILE) {
  const staff = loadStaffAccounts(STAFF_FILE);
  staffAccounts = staff.accounts;
  staffVerifyMiss = staff.verifyMiss;
  staffVerifyMissAsync = staff.verifyMissAsync;
  for (const [id, name] of staff.pharmacies) consultationStore.ensurePharmacy(id, name);
}
let backupKey = null;
try {
  backupKey = parseBackupKey(process.env.AIPHARM_CONSULTATION_BACKUP_KEY);
} catch (error) {
  console.error(`AIPHARM_CONSULTATION_BACKUP_KEY refused: ${error.message}`);
  process.exit(1);
}
const consultationService = createConsultationService({
  store: consultationStore, backupKey, backupDir: backupKey ? BACKUP_DIR : null,
  environment: ENVIRONMENT,
  // Restore trust uses the same protected staff mapping as login; imported logins have no role.
  staffRoleResolver: (username, pharmacyId) => {
    const account = staffAccounts?.[username];
    return account && account.pharmacyId === pharmacyId ? account.role ?? null : null;
  },
});
const app = createCollecteApp({
  services: { [PHARMACY_ID]: service },
  staffAccounts: { [STAFF_USER]: { pharmacyId: PHARMACY_ID, hash: STAFF_HASH } },
  staffSessionRevocation: {
    isRevoked: (sid) => store.isStaffSessionRevoked(sid),
    revoke: (sid, at) => store.revokeStaffSession(sid, at),
  },
  sessionKey, origin: ORIGIN, secureCookies: !INSECURE_COOKIE,
  // AIPHARM_COLLECTE_INSECURE_COOKIE is a loopback-test escape only; never set it in deployment.
});

const staffAuth = createStaffAuth({
  store: consultationStore, accounts: staffAccounts,
  verifyMiss: staffVerifyMiss, verifyMissAsync: staffVerifyMissAsync,
});

mountConsultation(app, {
  store: consultationStore, service: consultationService,
  staffAccounts, staffVerifyMiss, staffAuth,
  sessionKey, origin: ORIGIN, secureCookies: !INSECURE_COOKIE,
  environment: ENVIRONMENT,
});

const server = app.listen(PORT, HOST, () => {
  console.log(`aipharmagent collecte test service ${HOST}:${PORT} pharmacy ${PHARMACY_ID}`);
});

function shutdown() {
  server.close(() => {
    try { store.close(); } catch { /* already closed */ }
    try { consultationStore.close(); } catch { /* already closed */ }
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
