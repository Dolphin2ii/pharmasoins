import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { onRequest } from '../../functions/relay/v1/[[path]].js';
import { fixtureOtp } from '../../cloudflare/worker/consultation-phone.mjs';

export { fixtureOtp };

export const origin = 'https://pharmasoins.ca';
export const prefix = '/relay/v1/handoff/';
export const derivationKey = 'a'.repeat(64);
export const expires = new Date(Date.now() + 6 * 24 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export async function consultationWorker({ beforeMigration } = {}) {
  const bindings = {
    CONSULTATION_MODE: 'open',
    CONSULTATION_FIXTURE_DRAFT_MINUTES: '45',
    CONSULTATION_FIXTURE_CASE_MINUTES: '60',
    CONSULTATION_FIXTURE_RECOVERY_MINUTES: '15',
    CONSULTATION_EXPIRES_AT: expires,
    CONSULTATION_DERIVATION_KEY: 'a'.repeat(64),
    CONSULTATION_ENCRYPTION_KEY: 'b'.repeat(64),
  };
  const options = {
    modules: true,
    scriptPath: fileURLToPath(new URL('../../cloudflare/worker/consultation.mjs', import.meta.url)),
    compatibilityDate: '2026-08-06',
    d1Databases: { CONSULTATION_DB: 'isolated-consultation-test' },
    bindings,
  };
  const mf = new Miniflare(options);
  let db = await mf.getD1Database('CONSULTATION_DB');
  const migrations = new URL('../../cloudflare/consultation-migrations/', import.meta.url);
  for (const file of (await fs.readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
    await beforeMigration?.(file, db);
    const sql = await fs.readFile(new URL(file, migrations), 'utf8');
    const statements = sql.split(/;\r?\n(?:\r?\n)*(?=(?:CREATE|ALTER|INSERT|DROP|UPDATE|DELETE|PRAGMA)\b)|;\s*$/);
    for (const statement of statements.map((part) => part.trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  const proxy = (request) => onRequest({
    request,
    env: {
      CONSULTATION: { fetch: async (req) => mf.dispatchFetch(req.url, {
        method: req.method, headers: Object.fromEntries(req.headers),
        body: req.body ? await req.text() : undefined,
      }) },
      CONSULTATION_CLOUD_ENABLED: 'true',
      RELAY: { fetch: () => Response.json({ ok: true }) },
    },
  });
  return {
    mf, get db() { return db; }, proxy,
    async set(overrides) {
      await mf.setOptions({ ...options, bindings: { ...bindings, ...overrides } });
      db = await mf.getD1Database('CONSULTATION_DB');
    },
  };
}
