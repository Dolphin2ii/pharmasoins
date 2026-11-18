// Pharmacy-local staff authentication authority. The imported read-only account snapshot is a
// bootstrap: a password reset, a disabled state, a session epoch and the owner recovery credential
// live only on this pharmacy server, inside the encrypted data volume. There is no platform account
// database, no central reset endpoint and no mailer (a reset code is handed over by the pharmacy).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hashPassword, verifyPassword } from './service.mjs';

export const STAFF_RESET_TTL_MS = 60 * 60 * 1000;
export const STAFF_PASSWORD_MIN = 10;
export const STAFF_PASSWORD_MAX = 256;
const TOKEN = /^[A-Za-z0-9_-]{40,128}$/;
const usernameOf = (value) => (typeof value === 'string' ? value.trim().slice(0, 64) : '');
const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
const fail = (code) => ({ ok: false, code });

/**
 * @param {object} options
 * @param {object} options.store ConsultationStore with the staff_* methods.
 * @param {object} options.accounts Imported bootstrap accounts (`verify`, `pharmacyId`, `role`).
 * @param {function} [options.now] Injectable clock used for every timestamp and expiry decision.
 */
export function createStaffAuth({ store, accounts, verifyMiss = null, now = () => new Date() } = {}) {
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
        return imported && typeof imported.verify === 'function' ? imported.verify(password) : false;
      },
    };
  }

  function verify(password) {
    // Unknown usernames pay the same scrypt cost as a real verification.
    if (typeof verifyMiss === 'function') verifyMiss(password);
    return false;
  }

  function verifyAccount(account, password) {
    if (!account || account.disabled) {
      verify(password);
      return false;
    }
    return account.verify(password);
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
      return { username: name, role: account?.role ?? null, disabled: Boolean(account?.disabled) };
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
    store.tx(() => {
      store.setStaffPassword({
        pharmacyId: actorAccount.pharmacyId, username: name, passwordHash: hashPassword(password),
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
    get, verifyAccount, issueReset, redeemReset, setDisabled, listAccounts,
    changeOwnPassword, createAccount, setRole,
    issueRecovery, recoverPassword, bootstrapPassword,
    recoveryAvailable: (pharmacyId) => Boolean(store.getStaffRecovery(pharmacyId)),
  };
}

export { hashToken };
