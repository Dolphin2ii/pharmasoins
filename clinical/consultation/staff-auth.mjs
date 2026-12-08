// Pharmacy-local staff authentication authority. The imported read-only account snapshot is a
// bootstrap: a password reset, a disabled state, a session epoch and the owner recovery credential
// live only on this pharmacy server, inside the encrypted data volume. There is no platform account
// database, no central reset endpoint and no mailer (a reset code is handed over by the pharmacy).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hashPassword, verifyPassword, verifyPasswordAsync } from './service.mjs';

const STAFF_TIMING_PARITY_HASH = `scrypt$N=32768$r=8$p=1$dkLen=64$${'00'.repeat(16)}$${'00'.repeat(64)}`;

export const STAFF_RESET_TTL_MS = 60 * 60 * 1000;
export const STAFF_PASSWORD_MIN = 10;
export const STAFF_PASSWORD_MAX = 256;
const TOKEN = /^[A-Za-z0-9_-]{40,128}$/;
const usernameOf = (value) => (typeof value === 'string' ? value.trim().slice(0, 64) : '');
const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
const fail = (code) => ({ ok: false, code });

// ---- RFC 6238 TOTP, zero dependencies ----
// SHA-1, 6 digits, a 30-second period and a ±1 step window are the interoperable default every
// authenticator app supports. The secret is 20 random bytes in RFC 4648 base32.
export const TOTP_PERIOD_S = 30;
export const TOTP_DIGITS = 6;
const B32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += B32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += B32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(text) {
  const clean = String(text ?? '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const index = B32_ALPHABET.indexOf(char);
    if (index < 0) throw new Error('totp-secret-invalid');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));
export const totpStep = (at = Date.now()) => Math.floor(at / 1000 / TOTP_PERIOD_S);

export function totpCode(secret, { at = Date.now(), step = null } = {}) {
  const counter = step ?? totpStep(at);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', base32Decode(secret)).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16)
    | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

// Returns the accepted step (so the caller can refuse a replay) or null.
export function verifyTotp(secret, token, { at = Date.now(), window = 1 } = {}) {
  const value = typeof token === 'string' ? token.trim() : '';
  if (!new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(value) || !secret) return null;
  const base = totpStep(at);
  for (let offset = -window; offset <= window; offset += 1) {
    const step = base + offset;
    if (step < 0) continue;
    const expected = totpCode(secret, { step });
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(value))) return step;
  }
  return null;
}

export const MFA_ISSUER = 'Pharmasoins';

export function otpauthUri({ secret, username, issuer = MFA_ISSUER }) {
  const label = encodeURIComponent(`${issuer}:${username ?? ''}`);
  const params = new URLSearchParams({
    secret: String(secret ?? ''), issuer, algorithm: 'SHA1',
    digits: String(TOTP_DIGITS), period: String(TOTP_PERIOD_S),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// Eight single-use recovery codes; only their SHA-256 is stored. Case, spaces and dashes are ignored
// when a code is entered, so a hand-written copy still works.
export const normalizeBackupCode = (code) => String(code ?? '').toLowerCase().replace(/[\s-]/g, '');
export const hashBackupCode = (code) => createHash('sha256').update(normalizeBackupCode(code)).digest('hex');

export function newBackupCodes(count = 8) {
  return Array.from({ length: count }, () => {
    const raw = randomBytes(5).toString('hex');
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

/**
 * @param {object} options
 * @param {object} options.store ConsultationStore with the staff_* methods.
 * @param {object} options.accounts Imported bootstrap accounts (`verify`, `pharmacyId`, `role`).
 * @param {function} [options.now] Injectable clock used for every timestamp and expiry decision.
 */
export function createStaffAuth({ store, accounts, verifyMiss = null, verifyMissAsync = null, now = () => new Date() } = {}) {
  if (!store || typeof store.staffCredentialByUsername !== 'function') throw new Error('staff-auth-store-required');
  if (!accounts || typeof accounts !== 'object') throw new Error('staff-auth-accounts-required');

  function get(username) {
    const entered = usernameOf(username);
    // Imported usernames are lowercase; accept the same case-insensitive entry as the login form
    // without ever deriving the pharmacy from the request.
    const name = entered && !Object.hasOwn(accounts, entered)
      && Object.hasOwn(accounts, entered.toLowerCase()) ? entered.toLowerCase() : entered;
    if (!name) return null;
    const imported = Object.hasOwn(accounts, name) ? accounts[name] : null;
    const local = store.staffCredentialByUsername(name);
    if (!imported && !local) return null;
    if (imported && local && imported.pharmacyId !== local.pharmacyId) return null;
    const pharmacyId = imported?.pharmacyId ?? local.pharmacyId;
    return {
      username: name,
      pharmacyId,
      pharmacyName: imported?.pharmacyName ?? pharmacyId,
      role: local?.role ?? imported?.role ?? null,
      disabled: Boolean(local?.disabledAt),
      epoch: local?.sessionEpoch ?? 0,
      verify: (password) => {
        if (local?.passwordHash) return verifyPassword(password, local.passwordHash);
        if (imported && typeof imported.verify === 'function') return imported.verify(password);
        if (imported && typeof imported.hash === 'string') return verifyPassword(password, imported.hash);
        return false;
      },
      verifyAsync: async (password) => {
        if (local?.passwordHash) return verifyPasswordAsync(password, local.passwordHash);
        if (imported && typeof imported.verifyAsync === 'function') return imported.verifyAsync(password);
        if (imported && typeof imported.verify === 'function') return imported.verify(password);
        if (imported && typeof imported.hash === 'string') return verifyPasswordAsync(password, imported.hash);
        return false;
      },
    };
  }

  function verify(password) {
    // Unknown usernames pay the same scrypt cost as a real verification.
    if (typeof verifyMiss === 'function') verifyMiss(password);
    else verifyPassword(typeof password === 'string' ? password : '', STAFF_TIMING_PARITY_HASH);
    return false;
  }

  async function verifyCandidateMissAsync(password) {
    if (typeof verifyMissAsync === 'function') await verifyMissAsync(password);
    else if (typeof verifyMiss === 'function') verifyMiss(password);
    else await verifyPasswordAsync(typeof password === 'string' ? password : '', STAFF_TIMING_PARITY_HASH);
    return false;
  }

  function verifyAccount(account, password) {
    if (!account || account.disabled) {
      verify(password);
      return false;
    }
    return account.verify(password);
  }

  async function verifyAccountAsync(account, password) {
    if (!account || account.disabled) {
      await verifyCandidateMissAsync(password);
      return false;
    }
    return account.verifyAsync(password);
  }

  function issueReset({ actor, target, ttlMs = STAFF_RESET_TTL_MS } = {}) {
    const actorAccount = get(actor);
    const targetAccount = get(target);
    // One refusal code for unknown, self, foreign-pharmacy and non-admin attempts: an authenticated
    // admin learns nothing about another pharmacy's accounts, and there is no remote enumeration.
    if (!actorAccount || actorAccount.role !== 'pharmacist' || actorAccount.disabled) return fail('reset-refused');
    if (!targetAccount || targetAccount.pharmacyId !== actorAccount.pharmacyId
      || targetAccount.username === actorAccount.username || targetAccount.disabled) return fail('reset-refused');
    const token = randomBytes(32).toString('base64url');
    const at = now();
    const expiresAt = new Date(at.getTime() + ttlMs).toISOString();
    store.insertStaffReset({
      id: randomBytes(12).toString('base64url'), pharmacyId: actorAccount.pharmacyId,
      username: targetAccount.username, tokenHash: hashToken(token),
      issuedBy: actorAccount.username, createdAt: at.toISOString(), expiresAt,
    });
    store.auditStaffAuth({
      at: at.toISOString(), action: 'reset-issued', pharmacyId: actorAccount.pharmacyId,
      username: targetAccount.username, actor: actorAccount.username,
    });
    return { ok: true, token, expiresAt, username: targetAccount.username };
  }

  function redeemReset({ token, password } = {}) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return fail('reset-invalid');
    if (typeof password !== 'string' || password.length < STAFF_PASSWORD_MIN || password.length > STAFF_PASSWORD_MAX) {
      return fail('weak-password');
    }
    const passwordHash = hashPassword(password);
    // Expiry, single use and the resulting epoch bump are decided inside the store transaction, after
    // the write lock is held and against the injected clock.
    const result = store.redeemStaffReset({ tokenHash: hashToken(token), passwordHash, clock: now });
    if (!result.ok) return fail('reset-invalid');
    store.auditStaffAuth({
      at: now().toISOString(), action: 'reset-redeemed', pharmacyId: result.pharmacyId,
      username: result.username, actor: result.username,
    });
    // The password and its sessions are now consistent: a live cookie issued before the bump is
    // refused by the epoch check on the next request.
    return { ok: true };
  }

  function setDisabled({ actor, target, disabled } = {}) {
    const actorAccount = get(actor);
    const targetAccount = get(target);
    if (!actorAccount || actorAccount.role !== 'pharmacist' || actorAccount.disabled) return fail('account-refused');
    if (!targetAccount || targetAccount.pharmacyId !== actorAccount.pharmacyId
      || targetAccount.username === actorAccount.username) return fail('account-refused');
    // Disabling the last enabled pharmacist would remove every local administrator; refused.
    if (disabled === true && targetAccount.role === 'pharmacist' && !targetAccount.disabled
      && activePharmacists(targetAccount.pharmacyId).length <= 1) return fail('last-pharmacist-required');
    store.setStaffDisabled({
      pharmacyId: targetAccount.pharmacyId, username: targetAccount.username,
      disabled: disabled === true, at: now().toISOString(),
    });
    store.auditStaffAuth({
      at: now().toISOString(), action: disabled === true ? 'account-disabled' : 'account-enabled',
      pharmacyId: actorAccount.pharmacyId, username: targetAccount.username, actor: actorAccount.username,
    });
    return { ok: true };
  }

  function listAccounts(pharmacyId) {
    // Imported bootstrap accounts and locally created accounts of this pharmacy are one list. A
    // local-only username is a real staff member, not an external identity.
    const names = new Set(Object.keys(accounts).filter((name) => accounts[name].pharmacyId === pharmacyId));
    for (const row of typeof store.listStaffCredentials === 'function' ? store.listStaffCredentials(pharmacyId) : []) {
      names.add(row.username);
    }
    return [...names].sort().map((name) => {
      const account = get(name);
      return {
        username: name, role: account?.role ?? null, disabled: Boolean(account?.disabled),
        mfaEnabled: Boolean(mfaState(name)?.enabled),
      };
    });
  }

  // A pharmacy must always keep one enabled pharmacist who can administer it; otherwise a single
  // mistaken action removes every local way back in (recovery stays a separate CLI procedure).
  function activePharmacists(pharmacyId) {
    return listAccounts(pharmacyId).filter((account) => account.role === 'pharmacist' && !account.disabled);
  }

  // Own-password change: the current password is verified, the new one is bounded, and the store
  // raises the session epoch so every previously issued cookie is refused. The caller re-issues the
  // current browser's cookie at the new epoch.
  function changeOwnPassword({ username, currentPassword, newPassword } = {}) {
    const account = get(username);
    if (!account || account.disabled) return fail('account-refused');
    if (typeof newPassword !== 'string' || newPassword.length < STAFF_PASSWORD_MIN
      || newPassword.length > STAFF_PASSWORD_MAX) return fail('weak-password');
    if (typeof currentPassword !== 'string' || !account.verify(currentPassword)) return fail('current-password-invalid');
    store.setStaffPassword({
      pharmacyId: account.pharmacyId, username: account.username,
      passwordHash: hashPassword(newPassword), at: now().toISOString(),
    });
    store.auditStaffAuth({
      at: now().toISOString(), action: 'password-changed', pharmacyId: account.pharmacyId,
      username: account.username, actor: account.username,
    });
    return { ok: true, username: account.username, pharmacyId: account.pharmacyId };
  }

  const ACCOUNT_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
  const STAFF_ROLES = ['pharmacist', 'technician'];

  function createAccount({ actor, username, role, password } = {}) {
    const actorAccount = get(actor);
    if (!actorAccount || actorAccount.role !== 'pharmacist' || actorAccount.disabled) return fail('account-refused');
    const name = usernameOf(username).toLowerCase();
    if (!ACCOUNT_NAME.test(name) || !STAFF_ROLES.includes(role)) return fail('account-invalid');
    // A username is globally unique among imported and local accounts; an existing one is never
    // silently taken over, in this pharmacy or another.
    if (get(name)) return fail('account-exists');
    if (typeof password !== 'string' || password.length < STAFF_PASSWORD_MIN
      || password.length > STAFF_PASSWORD_MAX) return fail('weak-password');
    const passwordHash = hashPassword(password);
    store.tx(() => {
      store.setStaffPassword({
        pharmacyId: actorAccount.pharmacyId, username: name, passwordHash,
        role, at: now().toISOString(),
      });
      store.auditStaffAuth({
        at: now().toISOString(), action: 'account-created', pharmacyId: actorAccount.pharmacyId,
        username: name, actor: actorAccount.username,
      });
    });
    return { ok: true, account: { username: name, role, disabled: false } };
  }

  function setRole({ actor, target, role } = {}) {
    const actorAccount = get(actor);
    const targetAccount = get(target);
    if (!actorAccount || actorAccount.role !== 'pharmacist' || actorAccount.disabled) return fail('account-refused');
    if (!STAFF_ROLES.includes(role)) return fail('account-invalid');
    if (!targetAccount || targetAccount.pharmacyId !== actorAccount.pharmacyId) return fail('account-refused');
    if (targetAccount.role === role) return { ok: true, unchanged: true };
    if (targetAccount.role === 'pharmacist' && !targetAccount.disabled
      && activePharmacists(targetAccount.pharmacyId).length <= 1) return fail('last-pharmacist-required');
    store.setStaffRole({
      pharmacyId: targetAccount.pharmacyId, username: targetAccount.username, role, at: now().toISOString(),
    });
    store.auditStaffAuth({
      at: now().toISOString(), action: 'role-changed', pharmacyId: actorAccount.pharmacyId,
      username: targetAccount.username, actor: actorAccount.username,
    });
    return { ok: true, account: { username: targetAccount.username, role, disabled: targetAccount.disabled } };
  }

  // ---- staff TOTP MFA ----
  // Enrollment is self-service and proves the authenticator before it is enforced: a pending secret and
  // its one-way backup-code hashes are stored, `enabled` flips only after a valid TOTP code. A recovery
  // code is accepted once and removed, so it cannot be replayed.
  function mfaState(username) {
    const account = get(username);
    if (!account) return null;
    const row = store.getStaffMfa(account.pharmacyId, account.username);
    return {
      account,
      enabled: Boolean(row?.enabled) && Boolean(row?.secret),
      secret: row?.secret ?? null,
      backupHashes: row?.backupHashes ?? [],
    };
  }

  function beginMfaSetup({ username } = {}) {
    const state = mfaState(username);
    if (!state || state.account.disabled) return fail('account-refused');
    // An authenticated (CSRF-bearing) request must never be able to silently replace a working factor
    // and switch it off: disabling is its own action with its own proof.
    if (state.enabled) return fail('mfa-already-enabled');
    const secret = newTotpSecret();
    const backupCodes = newBackupCodes();
    // An imported bootstrap account has no local row yet; enrollment creates one without touching its
    // password hash or session epoch.
    if (typeof store.ensureStaffCredential === 'function') {
      store.ensureStaffCredential({ pharmacyId: state.account.pharmacyId, username: state.account.username, at: now().toISOString() });
    }
    store.setStaffMfa({
      pharmacyId: state.account.pharmacyId, username: state.account.username, secret, enabled: false,
      backupHashes: backupCodes.map(hashBackupCode), at: now().toISOString(),
    });
    store.auditStaffAuth({
      at: now().toISOString(), action: 'mfa-setup', pharmacyId: state.account.pharmacyId,
      username: state.account.username, actor: state.account.username,
    });
    return {
      ok: true, secret, backupCodes,
      otpauth: otpauthUri({ secret, username: state.account.username }),
    };
  }

  function enableMfa({ username, code } = {}) {
    const state = mfaState(username);
    if (!state || state.account.disabled) return fail('account-refused');
    if (state.enabled) return fail('mfa-already-enabled');
    if (!state.secret) return fail('mfa-not-enrolled');
    const step = verifyTotp(state.secret, code, { at: now().getTime() });
    if (step === null) return fail('mfa-invalid');
    store.setStaffMfa({
      pharmacyId: state.account.pharmacyId, username: state.account.username,
      secret: state.secret, enabled: true, at: now().toISOString(),
    });
    // The enabling code is a proof of possession, not a login: the step is not consumed here, so the
    // staff member is not told their fresh code is already spent when they sign in a moment later.
    store.auditStaffAuth({
      at: now().toISOString(), action: 'mfa-enabled', pharmacyId: state.account.pharmacyId,
      username: state.account.username, actor: state.account.username,
    });
    return { ok: true, mfaEnabled: true };
  }

  // A TOTP code or a single-use backup code. Returns null when neither matches, and `{ replay: true }`
  // when a code for an already-used time step is presented again.
  function verifyMfaCode(state, code) {
    if (!state || !state.enabled) return null;
    const value = typeof code === 'string' ? code.trim() : '';
    if (new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(value)) {
      if (!state.secret) return null;
      const step = verifyTotp(state.secret, value, { at: now().getTime() });
      if (step === null) return null;
      const fresh = store.setStaffMfaStep({
        pharmacyId: state.account.pharmacyId, username: state.account.username, step,
      });
      return fresh ? { method: 'totp' } : { replay: true };
    }
    const hash = hashBackupCode(value);
    // Read, verify and remove inside one write transaction: two concurrent requests must never both
    // redeem the same single-use code.
    const consumed = store.tx(() => {
      const fresh = store.getStaffMfa(state.account.pharmacyId, state.account.username);
      const hashes = fresh?.backupHashes ?? [];
      if (!hashes.includes(hash)) return null;
      const remaining = hashes.filter((entry) => entry !== hash);
      store.consumeStaffBackupCode({
        pharmacyId: state.account.pharmacyId, username: state.account.username,
        remainingHashes: remaining, at: now().toISOString(),
      });
      return { method: 'backup-code', remaining: remaining.length };
    });
    return consumed;
  }

  // Returns `{ ok: true }` for a valid second factor, `mfa-replay` for a reused time step.
  function verifyMfa({ username, code } = {}) {
    const state = mfaState(username);
    if (!state || state.account.disabled) return fail('mfa-invalid');
    const result = verifyMfaCode(state, code);
    if (!result) return fail('mfa-invalid');
    if (result.replay) return fail('mfa-replay');
    return { ok: true, method: result.method, remaining: result.remaining ?? null };
  }

  function disableMfa({ username, password, code } = {}) {
    const state = mfaState(username);
    if (!state || state.account.disabled) return fail('account-refused');
    const passwordOk = typeof password === 'string' && password.length > 0 && state.account.verify(password);
    if (!passwordOk) return fail('mfa-invalid');
    const verified = state.secret ? verifyMfaCode(state, code) : null;
    // Disabling MFA requires both the current password and a fresh unused second factor.
    const codeOk = Boolean(verified) && verified.replay !== true;
    if (!codeOk) return fail('mfa-invalid');
    store.clearStaffMfa({
      pharmacyId: state.account.pharmacyId, username: state.account.username, at: now().toISOString(),
    });
    store.auditStaffAuth({
      at: now().toISOString(), action: 'mfa-disabled', pharmacyId: state.account.pharmacyId,
      username: state.account.username, actor: state.account.username,
    });
    return { ok: true, mfaEnabled: false };
  }

  // Local operator reset: the recovery path that guarantees nobody is locked out because a phone was
  // lost. It is never reachable over HTTP (staff-cli only) and it is recorded in the local auth audit.
  function resetMfa({ pharmacyId, username } = {}) {
    const account = get(username);
    if (!account || account.pharmacyId !== String(pharmacyId ?? '')) return fail('mfa-reset-refused');
    store.clearStaffMfa({ pharmacyId: account.pharmacyId, username: account.username, at: now().toISOString() });
    store.auditStaffAuth({
      at: now().toISOString(), action: 'mfa-reset', pharmacyId: account.pharmacyId,
      username: account.username, actor: 'local-operator',
    });
    return { ok: true };
  }

  // Owner recovery is a local-only operator procedure (see staff-cli.mjs). The credential is
  // independent of any password and of the backup key, is single use, and is never accepted by an
  // HTTP route.
  function issueRecovery({ pharmacyId } = {}) {
    const id = String(pharmacyId ?? '');
    if (!id) return fail('recovery-refused');
    const credential = randomBytes(32).toString('base64url');
    store.setStaffRecovery({ pharmacyId: id, credentialHash: hashPassword(credential), at: now().toISOString() });
    store.auditStaffAuth({
      at: now().toISOString(), action: 'recovery-issued', pharmacyId: id, actor: 'local-operator',
    });
    return { ok: true, credential };
  }

  function recoverPassword({ pharmacyId, credential, username, password } = {}) {
    const id = String(pharmacyId ?? '');
    const target = get(username);
    if (!id || !target || target.pharmacyId !== id) return fail('recovery-refused');
    if (typeof credential !== 'string' || credential.length < 32) return fail('recovery-refused');
    if (typeof password !== 'string' || password.length < STAFF_PASSWORD_MIN || password.length > STAFF_PASSWORD_MAX) {
      return fail('weak-password');
    }
    const passwordHash = hashPassword(password);
    const result = store.tx(() => {
      const at = now().toISOString();
      const row = store.getStaffRecovery(id);
      if (!row || row.usedAt) return { ok: false };
      if (!verifyPassword(credential, row.credentialHash)) return { ok: false };
      if (!store.markStaffRecoveryUsed(id, at)) return { ok: false };
      store.setStaffPassword({ pharmacyId: id, username: target.username, passwordHash, at });
      store.auditStaffAuth({ at, action: 'recovery-used', pharmacyId: id, username: target.username, actor: 'local-operator' });
      return { ok: true };
    });
    return result.ok ? { ok: true } : fail('recovery-refused');
  }

  // Bootstrap of a locally-owned password for an account already mapped to this pharmacy. It writes
  // the same one-way hash and raises the session epoch; it never copies another project's credential.
  function bootstrapPassword({ pharmacyId, username, password } = {}) {
    const target = get(username);
    if (!target || target.pharmacyId !== String(pharmacyId ?? '')) return fail('bootstrap-refused');
    if (typeof password !== 'string' || password.length < STAFF_PASSWORD_MIN || password.length > STAFF_PASSWORD_MAX) {
      return fail('weak-password');
    }
    store.setStaffPassword({
      pharmacyId: target.pharmacyId, username: target.username, passwordHash: hashPassword(password),
      at: now().toISOString(),
    });
    store.auditStaffAuth({
      at: now().toISOString(), action: 'password-set', pharmacyId: target.pharmacyId,
      username: target.username, actor: 'local-operator',
    });
    return { ok: true };
  }

  return {
    get, verifyAccount, verifyAccountAsync, issueReset, redeemReset, setDisabled, listAccounts,
    changeOwnPassword, createAccount, setRole,
    issueRecovery, recoverPassword, bootstrapPassword,
    mfaState, beginMfaSetup, enableMfa, verifyMfa, disableMfa, resetMfa,
    recoveryAvailable: (pharmacyId) => Boolean(store.getStaffRecovery(pharmacyId)),
  };
}

export { hashToken };
