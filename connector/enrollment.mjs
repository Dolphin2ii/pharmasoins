// Outbound enrollment with the central relay. The pharmacy administrator issues a one-time token for
// exactly one pharmacy; the connector exchanges it for its own connector id and secret. The secret is
// stored 0600 on the pharmacy server and never appears in logs, the directory or a backup.
import fs from 'node:fs';
import path from 'node:path';

export const CREDENTIALS_FORMAT = 'aipharmagent-relay-credentials';

const TIMEOUT_MS = 15_000;

function writePrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(temporary, 0o600);
  fs.renameSync(temporary, file);
  fs.chmodSync(file, 0o600);
}

export function loadRelayCredentials(file, { pharmacyId, relayOrigin } = {}) {
  if (typeof file !== 'string' || !file) throw new Error('enrollment-file-required');
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error('enrollment-unreadable');
  }
  const stat = fs.statSync(file);
  if ((stat.mode & 0o077) !== 0) throw new Error('enrollment-permissions-too-open');
  if (!value || value.format !== CREDENTIALS_FORMAT || value.version !== 1) throw new Error('enrollment-invalid');
  if (typeof value.connectorId !== 'string' || !/^[0-9a-f-]{36}$/.test(value.connectorId)) throw new Error('enrollment-invalid');
  if (typeof value.secret !== 'string' || value.secret.length < 32) throw new Error('enrollment-invalid');
  if (pharmacyId && value.pharmacyId !== pharmacyId) throw new Error('enrollment-tenant-mismatch');
  if (relayOrigin && value.relayOrigin !== relayOrigin) throw new Error('enrollment-relay-mismatch');
  return value;
}

async function postJson(url, body, { fetchImpl = fetch, authorization = null, timeoutMs = TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let parsed = null;
    try { parsed = await response.json(); } catch { parsed = null; }
    return { status: response.status, body: parsed };
  } finally {
    clearTimeout(timer);
  }
}

export function bearerFor(credentials) {
  return `Bearer ${credentials.connectorId}.${credentials.secret}`;
}

export async function publishConnectorKey({ relayOrigin, credentials, identity, fetchImpl = fetch }) {
  const result = await postJson(`${relayOrigin}/relay/v1/connector/key`, {
    keyId: identity.current.keyId,
    publicJwk: identity.current.publicJwk,
  }, { fetchImpl, authorization: bearerFor(credentials) });
  if (result.status !== 200 || result.body?.ok !== true) throw new Error(`relay-key-refused:${result.status}`);
  return result.body;
}

/** Exchange a one-time enrollment token. Never retries: a consumed token is not reusable. */
export async function enrollConnector({ relayOrigin, token, identity, file, fetchImpl = fetch }) {
  const origin = String(relayOrigin ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(origin)) throw new Error('relay-origin-invalid');
  if (typeof token !== 'string' || token.length < 32) throw new Error('enrollment-token-invalid');
  if (!identity?.current) throw new Error('identity-required');
  const result = await postJson(`${origin}/relay/v1/enroll`, {
    token, keyId: identity.current.keyId, publicJwk: identity.current.publicJwk,
  }, { fetchImpl });
  if (result.status !== 201 || result.body?.ok !== true) throw new Error(`enrollment-refused:${result.status}`);
  const credentials = {
    format: CREDENTIALS_FORMAT,
    version: 1,
    relayOrigin: origin,
    pharmacyId: result.body.pharmacyId,
    connectorId: result.body.connectorId,
    secret: result.body.secret,
    enrolledAt: new Date().toISOString(),
  };
  if (file) writePrivate(file, credentials);
  return credentials;
}
