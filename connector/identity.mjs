// The connector's own encryption identity. The private half never leaves the pharmacy server: it is
// stored in a 0600 file under the local data directory and is not part of any backup envelope or
// directory publication. Rotation keeps the previous public keys as history (a browser that pinned
// them sees a key change and refuses instead of silently trusting a new key).
import fs from 'node:fs';
import { generateIdentity, keyIdFor, publicJwk } from '../clinical/shared/envelope.mjs';
import { assertPrivateFileAccess, assertSafeRawPath, writePrivateFileAtomic } from './win-security.mjs';

export const IDENTITY_FORMAT = 'aipharmagent-connector-identity';
const MAX_HISTORY = 3;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function validate(identity, pharmacyId) {
  if (!identity || identity.format !== IDENTITY_FORMAT || identity.version !== 1) throw new Error('identity-invalid');
  if (identity.pharmacyId !== pharmacyId) throw new Error('identity-tenant-mismatch');
  const current = identity.current;
  if (!current || typeof current.privateJwk !== 'object' || typeof current.publicJwk !== 'object') throw new Error('identity-invalid');
  const derived = await keyIdFor(current.publicJwk);
  if (derived !== current.keyId) throw new Error('identity-invalid');
  return identity;
}

export async function loadOrCreateIdentity(file, { pharmacyId } = {}) {
  const normalized = assertSafeRawPath(file, 'identity');
  if (fs.existsSync(normalized)) {
    assertPrivateFileAccess(normalized, { field: 'identity', access: 'read' });
    return validate(readJson(normalized), pharmacyId);
  }
  const fresh = await generateIdentity();
  const identity = {
    format: IDENTITY_FORMAT, version: 1, pharmacyId,
    current: { ...fresh, createdAt: new Date().toISOString() },
    previous: [],
  };
  writePrivateFileAtomic(normalized, `${JSON.stringify(identity, null, 2)}\n`, { field: 'identity' });
  return identity;
}

export async function rotateIdentity(file, { pharmacyId } = {}) {
  const normalized = assertSafeRawPath(file, 'identity');
  const existing = await loadOrCreateIdentity(normalized, { pharmacyId });
  assertPrivateFileAccess(normalized, { field: 'identity', access: 'write' });
  const fresh = await generateIdentity();
  const previous = [...(existing.previous ?? []), existing.current].slice(-MAX_HISTORY);
  const identity = {
    format: IDENTITY_FORMAT, version: 1, pharmacyId,
    current: { ...fresh, createdAt: new Date().toISOString() },
    previous,
  };
  writePrivateFileAtomic(normalized, `${JSON.stringify(identity, null, 2)}\n`, { field: 'identity' });
  return identity;
}

export function publicIdentity(identity) {
  return {
    pharmacyId: identity.pharmacyId,
    keyId: identity.current.keyId,
    publicJwk: publicJwk(identity.current.publicJwk),
    createdAt: identity.current.createdAt,
    previousKeyIds: (identity.previous ?? []).map((entry) => entry.keyId),
  };
}
