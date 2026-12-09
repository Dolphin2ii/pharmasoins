// Test helper: start a real Miniflare/workerd instance for the Cloudflare relay Worker, apply the D1
// migration and expose the service, D1 and Durable Object namespaces. No mocked Express layer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';

const ROOT = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));

export function migrationSql() {
  const dir = path.join(ROOT, 'cloudflare/migrations');
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), 'utf8'))
    .join('\n')
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
}

export async function startRelay(overrides = {}) {
  const bindings = {
    PUBLIC_ORIGIN: 'http://localhost',
    OPERATOR_TOKEN: 'test-operator-token-0123456789abcdef',
    REGISTRATION_REQUESTS_MODE: 'synthetic-fixtures',
    FIXTURE_WRITE_KEY: 'test-fixture-write-key-0123456789abcdef',
    PUBLIC_INBOX_NOTIFY_TOKEN: 'test-public-inbox-notify-token-0123456789abcdef',
    REQUEST_TTL_MS: '120000',
    BODY_LIMIT_BYTES: '131072',
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) delete bindings[key];
    else bindings[key] = value;
  }
  const options = {
    modules: true,
    scriptPath: path.join(ROOT, 'cloudflare/worker/index.mjs'),
    compatibilityDate: '2026-08-06',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { DB: 'pharmasoins-relay-test' },
    durableObjects: {
      PHARMACY: { className: 'PharmacyRelay', useSQLite: true },
      PUBLIC_INBOX: { className: 'PublicInboxHub', useSQLite: true },
    },
    bindings,
  };
  const mf = new Miniflare(options);
  const db = await mf.getD1Database('DB');
  for (const statement of migrationStatements()) await db.prepare(statement).run();
  return {
    mf, db, dispatcher: mf,
    setBindings: (changes) => mf.setOptions({ ...options, bindings: { ...bindings, ...changes } }),
  };
}

export function migrationStatements() {
  return migrationSql()
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => `${statement};`);
}

export async function stopRelay(mf) {
  await mf.dispose();
}
