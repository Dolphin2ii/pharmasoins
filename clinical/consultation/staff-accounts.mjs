// Pharmacy staff accounts imported from Réclamacie's clinical-auth database. The imported file is a
// protected runtime secret (salt + one-way scrypt hash only, no plaintext, no source sessions). The
// hash parameters are the ones the source verifier actually uses (clinical-auth/auth-db.js):
// scrypt N=32768, r=8, p=1, 32-byte key, 16-byte salt. A password change in Réclamacie is not picked
// up until the import is re-run and the service restarted; this is a snapshot, not single sign-on.
import fs from 'node:fs';
import { scrypt as nodeScrypt, scryptSync, timingSafeEqual } from 'node:crypto';

export const STAFF_FILE_FORMAT = 'aipharmagent-staff-accounts';
export const STAFF_FILE_VERSION = 1;
const PARAMS = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const USERNAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const PHARMACY = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HEX_SALT = /^[a-f0-9]{32}$/;
const HEX_HASH = /^[a-f0-9]{64}$/;
const DUMMY_SALT = Buffer.alloc(SALT_BYTES).toString('hex');
const DUMMY_HASH = Buffer.alloc(KEY_BYTES).toString('hex');

const MAX_SCRYPT_CONCURRENCY = 4;

let activeStaffScryptOps = 0;
const pendingStaffScryptOps = [];
function withStaffScryptSlot(fn) {
  return new Promise((resolve, reject) => {
    const start = () => {
      activeStaffScryptOps += 1;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        activeStaffScryptOps -= 1;
        const next = pendingStaffScryptOps.shift();
        if (next) next();
      });
    };
    if (activeStaffScryptOps < MAX_SCRYPT_CONCURRENCY) start();
    else pendingStaffScryptOps.push(start);
  });
}

function scryptStaffAsync(password, salt) {
  return withStaffScryptSlot(() => new Promise((resolve, reject) => {
    nodeScrypt(password, salt, KEY_BYTES, PARAMS, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  }));
}

export function verifyImportedPassword(password, saltHex, hashHex) {
  if (typeof password !== 'string' || password.length > 1024) return false;
  if (!HEX_SALT.test(String(saltHex ?? '')) || !HEX_HASH.test(String(hashHex ?? ''))) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, salt, KEY_BYTES, PARAMS);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function verifyImportedPasswordAsync(password, saltHex, hashHex) {
  if (typeof password !== 'string' || password.length > 1024) return false;
  if (!HEX_SALT.test(String(saltHex ?? '')) || !HEX_HASH.test(String(hashHex ?? ''))) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptStaffAsync(password, salt);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Pay the same scrypt cost for an unknown username so a miss and a wrong password look alike.
export function verifyStaffMiss(password) {
  try {
    verifyImportedPassword(typeof password === 'string' ? password : '', DUMMY_SALT, DUMMY_HASH);
  } catch { /* a verifier crash is still a refusal */ }
  return false;
}

export async function verifyStaffMissAsync(password) {
  try {
    await verifyImportedPasswordAsync(typeof password === 'string' ? password : '', DUMMY_SALT, DUMMY_HASH);
  } catch { /* a verifier crash is still a refusal */ }
  return false;
}

export function loadStaffAccounts(file) {
  if (typeof file !== 'string' || !file) throw new Error('Staff account file required');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!raw || raw.format !== STAFF_FILE_FORMAT || raw.version !== STAFF_FILE_VERSION) {
    throw new Error('Staff account file format refused');
  }
  if (!Array.isArray(raw.accounts) || raw.accounts.length === 0 || raw.accounts.length > 500) {
    throw new Error('Staff account list refused');
  }
  const accounts = {};
  const pharmacies = new Map();
  for (const entry of raw.accounts) {
    const username = String(entry?.username ?? '');
    const pharmacyId = String(entry?.pharmacyId ?? '');
    const salt = String(entry?.salt ?? '');
    const hash = String(entry?.hash ?? '');
    if (!USERNAME.test(username) || !PHARMACY.test(pharmacyId)) throw new Error('Staff account entry refused');
    if (!HEX_SALT.test(salt) || !HEX_HASH.test(hash)) throw new Error('Staff credential format refused');
    if (Object.hasOwn(accounts, username)) throw new Error('Duplicate staff username refused');
    // Several staff members legitimately belong to one pharmacy (a pharmacist can reset another
    // member's password). The username stays globally unique; the pharmacy label is one tenant name.
    const name = String(entry.pharmacyName ?? '').slice(0, 200);
    if (pharmacies.has(pharmacyId) && name && pharmacies.get(pharmacyId) !== name) {
      throw new Error('Staff pharmacy name conflict');
    }
    if (!pharmacies.has(pharmacyId)) pharmacies.set(pharmacyId, name || pharmacyId);
    // A clinical role is operator-managed and deliberately absent on import. Only the exact
    // allowlisted value is accepted; a typo must fail closed instead of silently qualifying a login.
    const role = entry.role === undefined || entry.role === null ? null
      : entry.role === 'pharmacist' ? 'pharmacist' : (() => { throw new Error('Staff role refused'); })();
    // The tenant comes from this verified mapping only; a request never selects it.
    accounts[username] = {
      pharmacyId,
      pharmacyName: String(entry.pharmacyName ?? '').slice(0, 200),
      role,
      verify: (password) => verifyImportedPassword(password, salt, hash),
      verifyAsync: (password) => verifyImportedPasswordAsync(password, salt, hash),
    };
  }
  return {
    accounts,
    pharmacies,
    verifyMiss: verifyStaffMiss,
    verifyMissAsync: verifyStaffMissAsync,
    importedAt: typeof raw.importedAt === 'string' ? raw.importedAt : null,
    source: typeof raw.source === 'string' ? raw.source : null,
  };
}
