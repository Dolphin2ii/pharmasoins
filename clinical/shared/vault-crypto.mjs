// Zero-import WebCrypto engine for the zero-install Pharmacy Vault, encrypted backups/restores,
// encrypted kiosk inbox envelopes, and offline compressed encrypted QR codes (PSQ1 / PSV1).
// Works identically in modern browsers and Node 22+ without any bundler or external dependency.
export const VAULT_FORMAT_VERSION = 1;
export const DEFAULT_KDF_ITERATIONS = 600_000;
export const MIN_KDF_ITERATIONS = 10_000;
export const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const TOKEN_64 = /^[a-f0-9]{64}$/;
const TOKEN_32 = /^[a-f0-9]{32}$/;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

export function toBase64Url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value) {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error('vault-encoding-invalid');
  }
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function hex(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return [...view].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function unhex(value) {
  if (typeof value !== 'string' || value.length % 2 !== 0 || !/^[a-f0-9]*$/i.test(value)) {
    throw new Error('vault-hex-invalid');
  }
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function sha256Hex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return hex(digest);
}

function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

function publicCoordinate(jwk, name) {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new Error('vault-key-invalid');
  if (typeof jwk[name] !== 'string' || jwk[name].length < 20) throw new Error('vault-key-invalid');
  return jwk[name];
}

export function publicJwk(jwk) {
  return { kty: 'EC', crv: 'P-256', x: publicCoordinate(jwk, 'x'), y: publicCoordinate(jwk, 'y') };
}

export async function keyIdFor(jwk) {
  return (await sha256Hex(canonicalJson(publicJwk(jwk)))).slice(0, 32);
}

export function encodePublicKeyCompact(jwk) {
  const pub = publicJwk(jwk);
  return `${pub.x}.${pub.y}`;
}

export function decodePublicKeyCompact(value) {
  if (typeof value !== 'string') throw new Error('vault-key-invalid');
  const parts = value.trim().split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]{30,64}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{30,64}$/.test(parts[1])) {
    throw new Error('vault-key-invalid');
  }
  return { kty: 'EC', crv: 'P-256', x: parts[0], y: parts[1] };
}

/** Generate a human-readable 140-bit recovery key (PS-XXXX-...). */
export function generateRecoveryKey() {
  const bytes = randomBytes(28);
  let chars = '';
  for (let i = 0; i < bytes.length; i += 1) chars += RECOVERY_ALPHABET[bytes[i] & 31];
  return `PS-${chars.match(/.{1,4}/g).join('-')}`;
}

export function normalizeRecoveryKey(value) {
  if (typeof value !== 'string') return '';
  let clean = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.startsWith('PS')) clean = clean.slice(2);
  if (clean.length !== 28) return '';
  for (const ch of clean) if (!RECOVERY_ALPHABET.includes(ch)) return '';
  return `PS-${clean.match(/.{1,4}/g).join('-')}`;
}

async function derivePbkdf2AesKey(secret, saltBytes, iterations, usages = ['encrypt', 'decrypt']) {
  if (!Number.isInteger(iterations) || iterations < MIN_KDF_ITERATIONS || iterations > 5_000_000) {
    throw new Error('vault-kdf-invalid');
  }
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(String(secret)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  );
}

export async function wrapBytesWithSecret(rawBytes, secret, aad, iterations = DEFAULT_KDF_ITERATIONS) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await derivePbkdf2AesKey(secret, salt, iterations, ['encrypt']);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(String(aad)) },
    key,
    rawBytes,
  );
  return {
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64Url(salt) },
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(ct)),
  };
}

export async function unwrapBytesWithSecret(wrap, secret, aad) {
  if (!wrap || !wrap.kdf || typeof wrap.iv !== 'string' || typeof wrap.ct !== 'string') {
    throw new Error('vault-wrap-invalid');
  }
  const iterations = Number(wrap.kdf.iterations);
  const salt = fromBase64Url(wrap.kdf.salt);
  const iv = fromBase64Url(wrap.iv);
  const key = await derivePbkdf2AesKey(secret, salt, iterations, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(String(aad)) },
    key,
    fromBase64Url(wrap.ct),
  );
  return new Uint8Array(plain);
}

export async function importAesGcmKey(rawBytes) {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.length !== 32) throw new Error('vault-key-invalid');
  return crypto.subtle.importKey('raw', rawBytes, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptAesGcm(aesKey, aad, plaintextBytes) {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(String(aad)) },
    aesKey,
    plaintextBytes,
  );
  return { iv: toBase64Url(iv), ct: toBase64Url(new Uint8Array(ct)) };
}

async function decryptAesGcm(aesKey, aad, ivStr, ctStr) {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64Url(ivStr), additionalData: enc.encode(String(aad)) },
    aesKey,
    fromBase64Url(ctStr),
  );
  return new Uint8Array(plain);
}

async function streamTransform(bytes, TransformCtor) {
  const stream = new TransformStream();
  const writer = stream.writable.getWriter();
  const reader = stream.readable.pipeThrough(new TransformCtor()).getReader();
  const writePromise = writer.write(bytes).then(() => writer.close());
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function compressBytes(bytes) {
  if (typeof CompressionStream === 'function') {
    return streamTransform(bytes, CompressionStream.bind(null, 'deflate-raw'));
  }
  return bytes;
}

export async function decompressBytes(bytes) {
  if (typeof DecompressionStream === 'function') {
    return streamTransform(bytes, DecompressionStream.bind(null, 'deflate-raw'));
  }
  return bytes;
}

function validatePassphrase(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 12) throw new Error('vault-passphrase-too-short');
  if (passphrase.length > 256) throw new Error('vault-passphrase-too-long');
}

/**
 * Initialize a brand-new encrypted pharmacy vault metadata document along with an unlocked VMK,
 * ECDH P-256 inbox identity (for iPad/QR submissions), and a single-display recovery key.
 */
export async function createVaultMeta({ pharmacy, passphrase, iterations = DEFAULT_KDF_ITERATIONS }) {
  validatePassphrase(passphrase);
  if (!pharmacy || typeof pharmacy.name !== 'string' || !pharmacy.name.trim()) {
    throw new Error('vault-pharmacy-invalid');
  }
  const vaultId = hex(randomBytes(16));
  const rawVmk = randomBytes(32);
  const vmk = await importAesGcmKey(rawVmk);
  const recoveryKey = generateRecoveryKey();

  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const inboxPrivateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const inboxPublicJwk = publicJwk(await crypto.subtle.exportKey('jwk', pair.publicKey));
  const keyId = await keyIdFor(inboxPublicJwk);

  const wrappedPrivate = await encryptAesGcm(
    vmk,
    `inbox-key|${vaultId}|${keyId}`,
    enc.encode(JSON.stringify(inboxPrivateJwk)),
  );
  const passphraseWrap = await wrapBytesWithSecret(rawVmk, passphrase, `vmk|passphrase|${vaultId}`, iterations);
  const recoveryWrap = await wrapBytesWithSecret(rawVmk, recoveryKey, `vmk|recovery|${vaultId}`, iterations);
  const rawVmkCopy = new Uint8Array(rawVmk);
  rawVmk.fill(0);
  rawVmkCopy.fill(0);

  const meta = {
    format: 'pharmasoins-vault-meta',
    version: VAULT_FORMAT_VERSION,
    vaultId,
    createdAt: new Date().toISOString(),
    pharmacy: {
      name: pharmacy.name.trim().slice(0, 120),
      ...(pharmacy.street ? { street: String(pharmacy.street).trim().slice(0, 200) } : {}),
      ...(pharmacy.city ? { city: String(pharmacy.city).trim().slice(0, 120) } : {}),
      ...(pharmacy.province ? { province: String(pharmacy.province).trim().slice(0, 2).toUpperCase() } : {}),
      ...(pharmacy.postalCode ? { postalCode: String(pharmacy.postalCode).trim().slice(0, 12).toUpperCase() } : {}),
      address: String(pharmacy.address ?? '').trim().slice(0, 240),
      phone: String(pharmacy.phone ?? '').trim().slice(0, 40),
      fax: String(pharmacy.fax ?? '').trim().slice(0, 40),
      email: String(pharmacy.email ?? '').trim().slice(0, 120),
      applicantName: String(pharmacy.applicantName ?? '').trim().slice(0, 120),
      termsVersion: String(pharmacy.termsVersion ?? '').trim().slice(0, 40),
    },
    passphraseWrap,
    recoveryWrap,
    inboxIdentity: {
      keyId,
      publicJwk: inboxPublicJwk,
      wrappedPrivateJwk: wrappedPrivate,
    },
    kiosk: {
      enabled: false,
      mode: 'qr',
      pairingTokenHash: null,
      updatedAt: null,
    },
  };
  return { meta, vmk, inboxPrivateJwk, recoveryKey };
}

/**
 * Unlock `vault.meta.json` using either the staff passphrase or the offline recovery key.
 */
export async function unlockVaultMeta(meta, secret) {
  if (!meta || meta.format !== 'pharmasoins-vault-meta' || meta.version !== VAULT_FORMAT_VERSION || !TOKEN_32.test(meta.vaultId ?? '')) {
    throw new Error('vault-meta-invalid');
  }
  const value = String(secret ?? '');
  if (!value) throw new Error('vault-unlock-failed');

  let rawVmk = null;
  let unlockedWith = 'passphrase';
  try {
    rawVmk = await unwrapBytesWithSecret(meta.passphraseWrap, value, `vmk|passphrase|${meta.vaultId}`);
  } catch {
    const normalizedRecovery = normalizeRecoveryKey(value);
    if (normalizedRecovery) {
      try {
        rawVmk = await unwrapBytesWithSecret(meta.recoveryWrap, normalizedRecovery, `vmk|recovery|${meta.vaultId}`);
        unlockedWith = 'recovery';
      } catch {
        rawVmk = null;
      }
    }
  }
  if (!rawVmk) throw new Error('vault-unlock-failed');

  let vmk;
  let inboxPrivateJwk;
  try {
    vmk = await importAesGcmKey(rawVmk);
    const id = meta.inboxIdentity;
    if (!id || typeof id.keyId !== 'string' || !id.wrappedPrivateJwk) throw new Error('vault-meta-invalid');
    const privBytes = await decryptAesGcm(
      vmk,
      `inbox-key|${meta.vaultId}|${id.keyId}`,
      id.wrappedPrivateJwk.iv,
      id.wrappedPrivateJwk.ct,
    );
    inboxPrivateJwk = JSON.parse(dec.decode(privBytes));
  } catch {
    throw new Error('vault-unlock-failed');
  } finally {
    rawVmk.fill(0);
  }
  return { vmk, inboxPrivateJwk, unlockedWith };
}

/**
 * Re-wrap the vault master key under a new passphrase (accepting either the current passphrase
 * or the offline recovery key so an admin recovering access can rotate the passphrase).
 */
export async function changeVaultPassphrase(meta, currentSecret, newPassphrase, iterations = DEFAULT_KDF_ITERATIONS) {
  validatePassphrase(newPassphrase);
  if (!meta || meta.format !== 'pharmasoins-vault-meta') throw new Error('vault-meta-invalid');
  const secret = String(currentSecret ?? '');
  let rawVmk = null;
  try {
    rawVmk = await unwrapBytesWithSecret(meta.passphraseWrap, secret, `vmk|passphrase|${meta.vaultId}`);
  } catch {
    const normalizedRecovery = normalizeRecoveryKey(secret);
    if (normalizedRecovery) {
      try {
        rawVmk = await unwrapBytesWithSecret(meta.recoveryWrap, normalizedRecovery, `vmk|recovery|${meta.vaultId}`);
      } catch {
        rawVmk = null;
      }
    }
  }
  if (!rawVmk) throw new Error('vault-unlock-failed');
  try {
    const passphraseWrap = await wrapBytesWithSecret(rawVmk, newPassphrase, `vmk|passphrase|${meta.vaultId}`, iterations);
    return { ...meta, passphraseWrap };
  } finally {
    rawVmk.fill(0);
  }
}

export async function sealEvent(vmk, vaultId, event) {
  if (!TOKEN_32.test(vaultId ?? '') || !event || typeof event.id !== 'string' || !Number.isFinite(event.ts)) {
    throw new Error('vault-event-invalid');
  }
  const aad = `event|${vaultId}|${event.id}|${event.ts}`;
  const sealed = await encryptAesGcm(vmk, aad, enc.encode(canonicalJson(event)));
  return { v: VAULT_FORMAT_VERSION, id: event.id, ts: event.ts, ...sealed };
}

export async function openEvent(vmk, vaultId, sealed) {
  if (!TOKEN_32.test(vaultId ?? '') || !sealed || sealed.v !== VAULT_FORMAT_VERSION
      || typeof sealed.id !== 'string' || !Number.isFinite(sealed.ts)) {
    throw new Error('vault-event-invalid');
  }
  const aad = `event|${vaultId}|${sealed.id}|${sealed.ts}`;
  const plain = await decryptAesGcm(vmk, aad, sealed.iv, sealed.ct);
  const event = JSON.parse(dec.decode(plain));
  if (event.id !== sealed.id || event.ts !== sealed.ts) throw new Error('vault-event-tampered');
  return event;
}

export async function sealSnapshot(vmk, vaultId, snapshot) {
  if (!TOKEN_32.test(vaultId ?? '') || !snapshot || !Number.isInteger(snapshot.revision)) {
    throw new Error('vault-snapshot-invalid');
  }
  const aad = `snapshot|${vaultId}|${snapshot.revision}`;
  const sealed = await encryptAesGcm(vmk, aad, enc.encode(canonicalJson(snapshot)));
  return { v: VAULT_FORMAT_VERSION, revision: snapshot.revision, createdAt: snapshot.createdAt ?? new Date().toISOString(), ...sealed };
}

export async function openSnapshot(vmk, vaultId, sealed) {
  if (!TOKEN_32.test(vaultId ?? '') || !sealed || sealed.v !== VAULT_FORMAT_VERSION || !Number.isInteger(sealed.revision)) {
    throw new Error('vault-snapshot-invalid');
  }
  const aad = `snapshot|${vaultId}|${sealed.revision}`;
  const plain = await decryptAesGcm(vmk, aad, sealed.iv, sealed.ct);
  const snapshot = JSON.parse(dec.decode(plain));
  if (snapshot.revision !== sealed.revision) throw new Error('vault-snapshot-tampered');
  return snapshot;
}

function buildBackupHeader(state, meta, sha256, extra) {
  return {
    format: 'pharmasoins-vault-backup',
    version: extra.version,
    ...(extra.authMode ? { authMode: extra.authMode } : {}),
    ...(extra.compression ? { compression: extra.compression } : {}),
    vaultId: meta.vaultId,
    pharmacy: meta.pharmacy,
    exportedAt: new Date().toISOString(),
    revision: Number.isInteger(state.revision) ? state.revision : 0,
    counts: {
      cases: Array.isArray(state.cases) ? state.cases.length : 0,
      followUps: Array.isArray(state.followUps) ? state.followUps.length : 0,
    },
    ...(extra.kdf ? { kdf: extra.kdf } : {}),
    ...(extra.vaultMeta ? { vaultMeta: extra.vaultMeta } : {}),
    ...(extra.vmkWrap ? { vmkWrap: extra.vmkWrap } : {}),
    sha256,
  };
}

export async function exportEncryptedBackup(state, meta, backupPassphrase, iterations = DEFAULT_KDF_ITERATIONS) {
  validatePassphrase(backupPassphrase);
  if (!meta || !TOKEN_32.test(meta.vaultId ?? '')) throw new Error('vault-meta-invalid');
  const payload = canonicalJson(state);
  const sha256 = await sha256Hex(payload);
  const salt = randomBytes(16);
  const header = buildBackupHeader(state, meta, sha256, {
    version: VAULT_FORMAT_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64Url(salt) },
  });
  const key = await derivePbkdf2AesKey(backupPassphrase, salt, iterations, ['encrypt']);
  const sealed = await encryptAesGcm(key, canonicalJson(header), enc.encode(payload));
  return { ...header, ...sealed };
}

/**
 * Create a self-contained v2 encrypted backup bound to the pharmacy's Vault Master Key.
 * Allows instant automatic/1-click backups without asking for a second passphrase and restores
 * seamlessly using either the vault passphrase, offline recovery key, or an unlocked VMK.
 */
export async function exportVaultKeyBackup(state, meta, vmk) {
  if (!meta || !TOKEN_32.test(meta.vaultId ?? '') || !vmk || !meta.passphraseWrap || !meta.recoveryWrap) {
    throw new Error('vault-meta-invalid');
  }
  const payload = canonicalJson(state);
  const sha256 = await sha256Hex(payload);
  const rawDataKey = randomBytes(32);
  let header;
  let sealed;
  try {
    const dataKey = await importAesGcmKey(rawDataKey);
    const vmkWrap = await encryptAesGcm(vmk, `backup-vmk|${meta.vaultId}|${sha256}`, rawDataKey);
    const compression = typeof CompressionStream === 'function' ? 'deflate-raw' : 'none';
    const compressed = compression === 'deflate-raw' ? await compressBytes(enc.encode(payload)) : enc.encode(payload);
    header = buildBackupHeader(state, meta, sha256, {
      version: 2,
      authMode: 'vault-key',
      compression,
      vaultMeta: meta,
      vmkWrap,
    });
    sealed = await encryptAesGcm(dataKey, canonicalJson(header), compressed);
  } finally {
    rawDataKey.fill(0);
  }
  return { ...header, ...sealed };
}

export async function inspectAndOpenBackup(backupObj, backupPassphrase = '', opts = {}) {
  if (!backupObj || backupObj.format !== 'pharmasoins-vault-backup' || !TOKEN_64.test(backupObj.sha256 ?? '')) {
    throw new Error('backup-invalid');
  }
  if (backupObj.version === 2 && backupObj.authMode === 'vault-key') {
    if (!TOKEN_32.test(backupObj.vaultId ?? '') || !backupObj.vaultMeta || !backupObj.vmkWrap) {
      throw new Error('backup-invalid');
    }
    const header = {
      format: backupObj.format,
      version: backupObj.version,
      authMode: backupObj.authMode,
      compression: backupObj.compression,
      vaultId: backupObj.vaultId,
      pharmacy: backupObj.pharmacy,
      exportedAt: backupObj.exportedAt,
      revision: backupObj.revision,
      counts: backupObj.counts,
      vaultMeta: backupObj.vaultMeta,
      vmkWrap: backupObj.vmkWrap,
      sha256: backupObj.sha256,
    };
    const aadVmk = `backup-vmk|${backupObj.vaultId}|${backupObj.sha256}`;
    let rawDataKey = null;
    if (opts?.vmk && (!opts.expectedVaultId || opts.expectedVaultId === backupObj.vaultId)) {
      try {
        rawDataKey = await decryptAesGcm(opts.vmk, aadVmk, backupObj.vmkWrap.iv, backupObj.vmkWrap.ct);
      } catch {
        rawDataKey = null;
      }
    }
    if (!rawDataKey && String(backupPassphrase ?? '')) {
      try {
        const unlocked = await unlockVaultMeta(backupObj.vaultMeta, backupPassphrase);
        rawDataKey = await decryptAesGcm(unlocked.vmk, aadVmk, backupObj.vmkWrap.iv, backupObj.vmkWrap.ct);
      } catch {
        rawDataKey = null;
      }
    }
    if (!rawDataKey) throw new Error('backup-decrypt-failed');
    let plainText;
    try {
      const dataKey = await importAesGcmKey(rawDataKey);
      const rawBytes = await decryptAesGcm(dataKey, canonicalJson(header), backupObj.iv, backupObj.ct);
      const outBytes = backupObj.compression === 'deflate-raw' ? await decompressBytes(rawBytes) : rawBytes;
      plainText = dec.decode(outBytes);
    } catch {
      throw new Error('backup-decrypt-failed');
    } finally {
      rawDataKey.fill(0);
    }
    if ((await sha256Hex(plainText)) !== backupObj.sha256) throw new Error('backup-corrupted');
    return { header, state: JSON.parse(plainText) };
  }
  if (backupObj.version !== VAULT_FORMAT_VERSION || !backupObj.kdf) {
    throw new Error('backup-invalid');
  }
  const header = {
    format: backupObj.format,
    version: backupObj.version,
    vaultId: backupObj.vaultId,
    pharmacy: backupObj.pharmacy,
    exportedAt: backupObj.exportedAt,
    revision: backupObj.revision,
    counts: backupObj.counts,
    kdf: backupObj.kdf,
    sha256: backupObj.sha256,
  };
  let plainText;
  try {
    const key = await derivePbkdf2AesKey(
      String(backupPassphrase ?? ''),
      fromBase64Url(backupObj.kdf.salt),
      Number(backupObj.kdf.iterations),
      ['decrypt'],
    );
    const plainBytes = await decryptAesGcm(key, canonicalJson(header), backupObj.iv, backupObj.ct);
    plainText = dec.decode(plainBytes);
  } catch {
    throw new Error('backup-decrypt-failed');
  }
  if ((await sha256Hex(plainText)) !== backupObj.sha256) throw new Error('backup-corrupted');
  return { header, state: JSON.parse(plainText) };
}

async function deriveInboxKey(privateJwk, peerPublicJwk, { submissionId, vaultId, ephemeralPublic, staticPublic }) {
  const privKey = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pubKey = await crypto.subtle.importKey('jwk', publicJwk(peerPublicJwk), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pubKey }, privKey, 256);
  const salt = await crypto.subtle.digest('SHA-256', enc.encode(`${submissionId}|${vaultId}|${ephemeralPublic.x}|${staticPublic.x}`));
  const hkdfBase = await crypto.subtle.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('pharmasoins-vault-inbox-v1') },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Seal a tablet/kiosk consultation submission to a pharmacy's P-256 public key.
 * No server holds the decryption key; only the unlocked pharmacy vault can open it.
 */
export async function sealInboxSubmission(recipientPublicJwk, vaultId, submission) {
  if (!TOKEN_32.test(vaultId ?? '') || !submission || typeof submission !== 'object') {
    throw new Error('inbox-submission-invalid');
  }
  const recipient = publicJwk(recipientPublicJwk);
  const keyId = await keyIdFor(recipient);
  const submissionId = typeof submission.submissionId === 'string' && /^[a-f0-9]{16,64}$/.test(submission.submissionId)
    ? submission.submissionId
    : hex(randomBytes(16));
  const sentAt = submission.sentAt ?? new Date().toISOString();
  const payloadObj = { ...submission, submissionId, sentAt };

  const ephPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephPriv = await crypto.subtle.exportKey('jwk', ephPair.privateKey);
  const ephPub = publicJwk(await crypto.subtle.exportKey('jwk', ephPair.publicKey));
  const key = await deriveInboxKey(ephPriv, recipient, {
    submissionId, vaultId, ephemeralPublic: ephPub, staticPublic: recipient,
  });
  const sealed = await encryptAesGcm(key, `inbox|${vaultId}|${submissionId}|${keyId}`, enc.encode(canonicalJson(payloadObj)));
  return {
    v: VAULT_FORMAT_VERSION,
    alg: 'P-256+HKDF-SHA256+AES-256-GCM',
    vaultId,
    submissionId,
    keyId,
    sentAt,
    ephemeral: ephPub,
    ...sealed,
  };
}

export async function openInboxSubmission(privateJwk, vaultId, sealed) {
  if (!TOKEN_32.test(vaultId ?? '') || !sealed || sealed.v !== VAULT_FORMAT_VERSION
      || sealed.alg !== 'P-256+HKDF-SHA256+AES-256-GCM' || sealed.vaultId !== vaultId
      || typeof sealed.submissionId !== 'string' || !sealed.ephemeral) {
    throw new Error('inbox-envelope-invalid');
  }
  const recipient = publicJwk(privateJwk);
  const keyId = await keyIdFor(recipient);
  if (sealed.keyId !== keyId) throw new Error('inbox-key-mismatch');
  const ephPub = publicJwk(sealed.ephemeral);
  const key = await deriveInboxKey(privateJwk, ephPub, {
    submissionId: sealed.submissionId, vaultId, ephemeralPublic: ephPub, staticPublic: recipient,
  });
  try {
    const plain = await decryptAesGcm(key, `inbox|${vaultId}|${sealed.submissionId}|${keyId}`, sealed.iv, sealed.ct);
    const parsed = JSON.parse(dec.decode(plain));
    if (parsed.submissionId !== sealed.submissionId) throw new Error('inbox-tampered');
    return parsed;
  } catch {
    throw new Error('inbox-open-failed');
  }
}

const PIN_RANGE = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
function randomSixDigitPin() {
  for (let i = 0; i < 8; i += 1) {
    const val = crypto.getRandomValues(new Uint32Array(1))[0];
    if (val < PIN_RANGE) return String(val % 1_000_000).padStart(6, '0');
  }
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
}

/**
 * Self-contained compressed + PIN-encrypted QR payload (`PSQ1:...`) requiring zero server storage.
 */
export async function encodePinQr(form, { pin, iterations = 100_000 } = {}) {
  const chosenPin = pin === undefined ? randomSixDigitPin() : String(pin).trim();
  if (!/^\d{4,12}$/.test(chosenPin)) throw new Error('pin-qr-pin-invalid');
  if (!Number.isInteger(iterations) || iterations < MIN_KDF_ITERATIONS) throw new Error('vault-kdf-invalid');

  const rawJson = enc.encode(canonicalJson({ v: 1, createdAt: new Date().toISOString(), form }));
  const compressed = await compressBytes(rawJson);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await derivePbkdf2AesKey(chosenPin, salt, iterations, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`PSQ1|${iterations}`) },
    key,
    compressed,
  ));
  const packed = new Uint8Array(1 + 4 + 16 + 12 + ct.length);
  packed[0] = 1;
  new DataView(packed.buffer).setUint32(1, iterations, false);
  packed.set(salt, 5);
  packed.set(iv, 21);
  packed.set(ct, 33);
  return { payload: `PSQ1:${toBase64Url(packed)}`, pin: chosenPin };
}

export async function decodePinQr(text, pin) {
  if (typeof text !== 'string' || !text.trim().startsWith('PSQ1:')) throw new Error('pin-qr-invalid');
  const packed = fromBase64Url(text.trim().slice(5));
  if (packed.length < 33 + 16 || packed[0] !== 1) throw new Error('pin-qr-invalid');
  const iterations = new DataView(packed.buffer, packed.byteOffset, packed.byteLength).getUint32(1, false);
  if (iterations < MIN_KDF_ITERATIONS || iterations > 5_000_000) throw new Error('pin-qr-invalid');
  const salt = packed.slice(5, 21);
  const iv = packed.slice(21, 33);
  const ct = packed.slice(33);
  let decompressed;
  try {
    const key = await derivePbkdf2AesKey(String(pin ?? '').trim(), salt, iterations, ['decrypt']);
    const plain = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(`PSQ1|${iterations}`) },
      key,
      ct,
    ));
    decompressed = await decompressBytes(plain);
  } catch {
    throw new Error('pin-qr-decrypt-failed');
  }
  return JSON.parse(dec.decode(decompressed));
}

function padP256Coordinate(bytes) {
  if (bytes.length > 32) throw new Error('vault-key-invalid');
  if (bytes.length === 32) return bytes;
  const out = new Uint8Array(32);
  out.set(bytes, 32 - bytes.length);
  return out;
}

function swapAsciiCase(value) {
  return String(value).replace(/[A-Za-z]/g, (ch) => (ch <= 'Z' ? ch.toLowerCase() : ch.toUpperCase()));
}

/**
 * Self-contained compressed + ECDH-encrypted QR payload (`PSV1:...`) addressed to a specific pharmacy vault.
 * Uses compact binary v2 framing (109-byte header + ciphertext) to avoid double base64url overhead.
 */
export async function encodeVaultQr(form, recipientPublicJwk, vaultId) {
  if (!TOKEN_32.test(vaultId ?? '')) throw new Error('vault-qr-invalid');
  const compressed = await compressBytes(enc.encode(canonicalJson({ v: 1, createdAt: new Date().toISOString(), form })));
  const recipient = publicJwk(recipientPublicJwk);
  const kid = await keyIdFor(recipient);
  const sidBytes = randomBytes(16);
  const sid = hex(sidBytes);
  const kidBytes = unhex(kid);
  const ephPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephPriv = await crypto.subtle.exportKey('jwk', ephPair.privateKey);
  const ephPub = publicJwk(await crypto.subtle.exportKey('jwk', ephPair.publicKey));
  const ephX = padP256Coordinate(fromBase64Url(ephPub.x));
  const ephY = padP256Coordinate(fromBase64Url(ephPub.y));
  const key = await deriveInboxKey(ephPriv, recipient, {
    submissionId: sid, vaultId, ephemeralPublic: ephPub, staticPublic: recipient,
  });
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`PSV1|${vaultId}|${sid}|${kid}`) },
    key,
    compressed,
  ));
  const packed = new Uint8Array(109 + ct.length);
  packed[0] = 2;
  packed.set(sidBytes, 1);
  packed.set(kidBytes, 17);
  packed.set(ephX, 33);
  packed.set(ephY, 65);
  packed.set(iv, 97);
  packed.set(ct, 109);
  return `PSV1:${toBase64Url(packed)}`;
}

export async function decodeVaultQr(text, privateJwk, vaultId) {
  if (typeof text !== 'string' || !text.trim().startsWith('PSV1:') || !TOKEN_32.test(vaultId ?? '')) {
    throw new Error('vault-qr-invalid');
  }
  let raw;
  try {
    raw = fromBase64Url(text.trim().slice(5));
  } catch {
    throw new Error('vault-qr-invalid');
  }
  let sid;
  let kid;
  let ephPub;
  let ivBytes;
  let ctBytes;
  if (raw[0] === 2) {
    if (raw.length < 109 + 16) throw new Error('vault-qr-invalid');
    sid = hex(raw.subarray(1, 17));
    kid = hex(raw.subarray(17, 33));
    ephPub = {
      kty: 'EC',
      crv: 'P-256',
      x: toBase64Url(raw.subarray(33, 65)),
      y: toBase64Url(raw.subarray(65, 97)),
    };
    ivBytes = raw.subarray(97, 109);
    ctBytes = raw.subarray(109);
  } else if (raw[0] === 0x7b) {
    let envObj;
    try {
      envObj = JSON.parse(dec.decode(raw));
    } catch {
      throw new Error('vault-qr-invalid');
    }
    if (!envObj || envObj.v !== 1 || typeof envObj.sid !== 'string'
        || !Array.isArray(envObj.e) || envObj.e.length !== 2
        || typeof envObj.iv !== 'string' || typeof envObj.ct !== 'string') {
      throw new Error('vault-qr-invalid');
    }
    sid = envObj.sid;
    kid = envObj.kid;
    ephPub = { kty: 'EC', crv: 'P-256', x: envObj.e[0], y: envObj.e[1] };
    try {
      ivBytes = fromBase64Url(envObj.iv);
      ctBytes = fromBase64Url(envObj.ct);
    } catch {
      throw new Error('vault-qr-invalid');
    }
  } else {
    throw new Error('vault-qr-invalid');
  }
  const recipient = publicJwk(privateJwk);
  const expectedKid = await keyIdFor(recipient);
  if (kid !== expectedKid) throw new Error('vault-qr-wrong-pharmacy');
  const key = await deriveInboxKey(privateJwk, ephPub, {
    submissionId: sid, vaultId, ephemeralPublic: ephPub, staticPublic: recipient,
  });
  let decompressed;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes, additionalData: enc.encode(`PSV1|${vaultId}|${sid}|${kid}`) },
      key,
      ctBytes,
    );
    decompressed = await decompressBytes(new Uint8Array(plain));
  } catch {
    throw new Error('vault-qr-decrypt-failed');
  }
  const parsed = JSON.parse(dec.decode(decompressed));
  return { submissionId: sid, ...parsed };
}

export function extractQrPayload(text) {
  const value = String(text ?? '').trim();
  if (!value) return '';
  if (/^PS(?:Q1|V1):[A-Za-z0-9_-]+$/.test(value)) return value;
  if (TOKEN_64.test(value)) return value;
  const fromParams = (rawQuery) => {
    const clean = String(rawQuery ?? '').replace(/^[?#]/, '');
    if (!clean) return '';
    const params = new URLSearchParams(clean);
    const q = (params.get('q') ?? '').trim();
    if (/^PSQ1:[A-Za-z0-9_-]+$/.test(q)) return q;
    const v = (params.get('v') ?? '').trim();
    if (/^PSV1:[A-Za-z0-9_-]+$/.test(v)) return v;
    const r = (params.get('r') ?? '').trim();
    if (TOKEN_64.test(r)) return r;
    return '';
  };
  if (value.startsWith('#') || value.startsWith('q=') || value.startsWith('v=') || value.startsWith('r=')) {
    const found = fromParams(value);
    if (found) return found;
  }
  try {
    const parsed = new URL(value);
    const found = fromParams(parsed.hash) || fromParams(parsed.search);
    if (found) return found;
  } catch { /* ignore non-URL */ }
  // Recover payloads from USB HID barcode wedges with mismatched keyboard layouts (e.g. Windows fr-CA `É`/`é`) or Caps Lock.
  const directToken = value.match(/(?:^|[^A-Za-z0-9_-])(PS(?:Q1|V1))(?::|%3[Aa])([A-Za-z0-9_-]{16,})(?=$|[\s&#])/);
  if (directToken) return `${directToken[1]}:${directToken[2]}`;
  const capsToken = value.match(/(?:^|[^A-Za-z0-9_-])(ps(?:q1|v1))(?::|%3[Aa])([A-Za-z0-9_-]{16,})(?=$|[\s&#])/);
  if (capsToken) return `${capsToken[1].toUpperCase()}:${swapAsciiCase(capsToken[2])}`;
  const relayMatch = value.match(/(?:^|[^A-Za-z0-9_-])(?:r|case|R|CASE)=([a-fA-F0-9]{64})(?=$|[\s&#])/);
  if (relayMatch) return relayMatch[1].toLowerCase();
  if (/^[A-F0-9]{64}$/.test(value)) return value.toLowerCase();
  return '';
}

export function parseQrPayloadKind(text) {
  const value = extractQrPayload(text);
  if (!value) return 'unknown';
  if (value.startsWith('PSQ1:')) return 'pin-qr';
  if (value.startsWith('PSV1:')) return 'vault-qr';
  if (TOKEN_64.test(value)) return 'relay-ref';
  return 'unknown';
}
