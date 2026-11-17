// The connector's own encryption identity. The private half never leaves the pharmacy server: it is
// stored in a 0600 file under the local data directory and is not part of any backup envelope or
// directory publication. Rotation keeps the previous public keys as history (a browser that pinned
// them sees a key change and refuses instead of silently trusting a new key).
import fs from 'node:fs';
import path from 'node:path';
import { generateIdentity, keyIdFor, publicJwk } from '../clinical/shared/envelope.mjs';

export const IDENTITY_FORMAT = 'aipharmagent-connector-identity';
const MAX_HISTORY = 3;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function privateDir(file) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function assertMode(file) {
  const stat = fs.statSync(file);
  if ((stat.mode & 0o077) !== 0) throw new Error('identity-permissions-too-open');
  if (!stat.isFile()) throw new Error('identity-invalid');
}

function writeAtomic(file, value) {
  privateDir(file);
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(temporary, 0o600);
  fs.renameSync(temporary, file);
  fs.chmodSync(file, 0o600);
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
  if (typeof file !== 'string' || !file) throw new Error('identity-file-required');
  if (fs.existsSync(file)) {
    assertMode(file);
    return validate(readJson(file), pharmacyId);
  }
  const fresh = await generateIdentity();
  const identity = {
    format: IDENTITY_FORMAT, version: 1, pharmacyId,
    current: { ...fresh, createdAt: new Date().toISOString() },
    previous: [],
  };
  writeAtomic(file, identity);
  return identity;
}

export async function rotateIdentity(file, { pharmacyId } = {}) {
  const existing = await loadOrCreateIdentity(file, { pharmacyId });
  const fresh = await generateIdentity();
  const previous = [...(existing.previous ?? []), existing.current].slice(-MAX_HISTORY);
  const identity = {
    format: IDENTITY_FORMAT, version: 1, pharmacyId,
    current: { ...fresh, createdAt: new Date().toISOString() },
    previous,
  };
  writeAtomic(file, identity);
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
