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

const PORT = Number(process.env.AIPHARM_COLLECTE_PORT || 27134);
const HOST = process.env.AIPHARM_COLLECTE_HOST || '172.18.0.1';
const DB = process.env.AIPHARM_COLLECTE_DB || '/var/lib/aipharmagent-collecte/collecte-test.sqlite';
const PHARMACY_ID = (process.env.AIPHARM_COLLECTE_PHARMACY_ID || 'pharmacie-test-synthetique').trim();
const PHARMACY_NAME = (process.env.AIPHARM_COLLECTE_PHARMACY_NAME || 'Pharmacie de test — données fictives').trim();
const STAFF_HASH = (process.env.AIPHARM_COLLECTE_STAFF_HASH || '').trim();
const STAFF_USER = (process.env.AIPHARM_COLLECTE_STAFF_USER || 'owner').trim();
// Independent signing secret. Never derive this from the MCP owner token or any other service.
const SECRET = (process.env.AIPHARM_COLLECTE_SESSION_SECRET || '').trim();
const ORIGIN = (process.env.AIPHARM_COLLECTE_ORIGIN || 'https://aipharmagent.com').replace(/\/$/, '');
const BASE_URL = (process.env.AIPHARM_COLLECTE_BASE_URL || `${ORIGIN}/collecte/p`).trim();

if (!STAFF_HASH) {
  console.error('AIPHARM_COLLECTE_STAFF_HASH is required');
  process.exit(1);
}
if (SECRET.length < 43) {
  console.error('AIPHARM_COLLECTE_SESSION_SECRET must be an independent secret of at least 43 characters');
  process.exit(1);
}

const sessionKey = createHmac('sha256', SECRET).update('aipharmagent-collecte-session-v1').digest();
const store = new CollecteStore(DB);
const service = createCollecteService({
  pharmacyId: PHARMACY_ID, name: PHARMACY_NAME, displayBaseUrl: BASE_URL, store,
});
const consultationStore = new ConsultationStore(DB);
const consultationService = createConsultationService({ store: consultationStore });
const app = createCollecteApp({
  services: { [PHARMACY_ID]: service },
  staffAccounts: { [STAFF_USER]: { pharmacyId: PHARMACY_ID, hash: STAFF_HASH } },
  staffSessionRevocation: {
    isRevoked: (sid) => store.isStaffSessionRevoked(sid),
    revoke: (sid, at) => store.revokeStaffSession(sid, at),
  },
  sessionKey, origin: ORIGIN, secureCookies: process.env.AIPHARM_COLLECTE_INSECURE_COOKIE !== '1',
  // AIPHARM_COLLECTE_INSECURE_COOKIE is a loopback-test escape only; never set it in deployment.
});

mountConsultation(app, {
  store: consultationStore, service: consultationService,
  staffAccounts: { [STAFF_USER]: { pharmacyId: PHARMACY_ID, hash: STAFF_HASH } },
  sessionKey, origin: ORIGIN, secureCookies: process.env.AIPHARM_COLLECTE_INSECURE_COOKIE !== '1',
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
