import { normalizePhone } from '../../clinical/shared/phone.mjs';
import { sendPasswordResetEmail, sendSignupConfirmationEmail } from './consultation-email.mjs';
import { verifyPharmacyWithPlaces } from './consultation-places.mjs';
import { matchPharmacyPhone, PHONE_FIXTURES } from './consultation-phone-source.mjs';
import { checkVerifyOtp, sendVerifyOtp, verifyConfigured } from './consultation-verify.mjs';
import { currentTerms } from './terms.mjs';
import { clientIpFromRequest, enforceTurnstileIfConfigured, normalizeRateKey } from './pages-guard.mjs';
import { constantTimeEqual, hex, isObject, json, sha256 } from './util.mjs';

export const STAFF_COOKIE = '__Host-ps_consultation_staff';
const CHALLENGE_TTL = 10 * 60 * 1000;
const SESSION_TTL = 8 * 60 * 60 * 1000;
const IDLE_TTL = 20 * 60 * 1000;
const RESET_TTL = 30 * 60 * 1000;
const RESET_COOLDOWN_MS = 60 * 1000;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND_MS = 45_000;
const MAX_OTP_ATTEMPTS = 5;
const TELNYX_VERIFY_PROOF_PREFIX = 'telnyx-verify:';
const MAX_SIGNIN_FAILURES = 5;
const MAX_SIGNIN_IP_FAILURES = 20;
const MAX_SIGNIN_GLOBAL_ACCOUNT_FAILURES = 50;
const SIGNIN_WINDOW = 15 * 60 * 1000;
const PASSWORD_KDF = 'pbkdf2-sha256-100000';
// Cloudflare Workers WebCrypto caps PBKDF2 at 100,000 iterations; kdfIterations preserves backward
// compatibility when verifying existing rows hashed under earlier iteration counts.
const PASSWORD_ITERATIONS = 100_000;
const TOKEN = /^[a-f0-9]{64}$/;
const QC_POSTAL = /^[GHJ]\d[A-Z]\s?\d[A-Z]\d$/i;
const encoder = new TextEncoder();
const token = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const refuse = (status, code, extra = {}) => json(status, { ok: false, code, ...extra });

export function isolatedPharmacyEnabled(env) {
  return env.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures';
}

export function pharmacyAccessEnabled(env) {
  return env.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures'
    || env.CONSULTATION_PHARMACY_MODE === 'live';
}

function fixtureBypassEnabled(env) {
  return env?.ALLOW_FIXTURE_BYPASS === '1'
    && isolatedPharmacyEnabled(env)
    && env?.CONSULTATION_MODE !== 'live';
}

const OTP_RANGE = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;

// Fixture-only code so tests and the local preview can display the simulated OTP without ever putting
// it in an HTTP response. It is HMAC-SHA256 keyed by the server secret, so a client that knows the
// public challenge cannot derive the code. Production keeps a cryptographically random code.
export async function fixtureOtp(keyValue, challenge) {
  const key = await crypto.subtle.importKey('raw', unhex(keyValue), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode('otp:' + String(challenge))));
  for (let offset = 0; offset + 4 <= digest.length; offset += 4) {
    const value = ((digest[offset] << 24) >>> 0) + (digest[offset + 1] << 16) + (digest[offset + 2] << 8) + digest[offset + 3];
    if (value < OTP_RANGE) return String(value % 1_000_000).padStart(6, '0');
  }
  return '000000';
}

// Rejection sampling removes the modulo bias of a raw 32-bit value.
function randomOtp() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const value = crypto.getRandomValues(new Uint32Array(1))[0];
    if (value < OTP_RANGE) return String(value % 1_000_000).padStart(6, '0');
  }
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
}

function unhex(value) {
  return Uint8Array.from(value.match(/../g), (byte) => parseInt(byte, 16));
}

async function hmac(keyValue, value) {
  const key = await crypto.subtle.importKey('raw', unhex(keyValue), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

function kdfIterations(kdf) {
  const match = typeof kdf === 'string' && /^pbkdf2-sha256-(\d+)$/.exec(kdf);
  const parsed = match ? Number(match[1]) : PASSWORD_ITERATIONS;
  return Number.isInteger(parsed) && parsed >= 100_000 && parsed <= 300_000 ? parsed : PASSWORD_ITERATIONS;
}

async function derivePassword(password, saltHex, iterations = PASSWORD_ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: unhex(saltHex), iterations, hash: 'SHA-256',
  }, key, 256);
  return hex(bits);
}

function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8) return 'password-too-short';
  if (password.length > 128) return 'password-too-long';
  const lower = password.toLowerCase();
  if (/^(.)\1+$/.test(password) || /^\d+$/.test(password)) return 'password-too-simple';
  if (lower.includes('password') || lower.includes('motdepasse') || lower.includes('123456')) return 'password-too-simple';
  const common = new Set(['pharmasoins12', 'pharmacie12', 'motdepasse12', 'passwordpassword', 'qwertyuiop12']);
  if (common.has(lower)) return 'password-too-simple';
  // Complexity is enforced for both signup and password reset: uppercase, digit and symbol.
  if (!/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9\s]/.test(password)) {
    return 'password-requirements';
  }
  return null;
}

function text(value, max) {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim().replace(/\s+/g, ' ');
  return cleaned.length <= max ? cleaned : '';
}

function normalizeBranch(value) {
  if (!isObject(value)) return null;
  const name = text(value.name, 160);
  const street = text(value.street ?? value.address, 200);
  const city = text(value.city, 120);
  const province = text(value.province, 2).toUpperCase() === 'QC' ? 'QC' : '';
  const postalCode = String(value.postalCode ?? '').toUpperCase().replace(/\s+/g, '');
  const postal = postalCode.replace(/^(.{3})(.{3})$/, '$1 $2');
  const placeId = typeof value.placeId === 'string' && /^[A-Za-z0-9_-]{5,300}$/.test(value.placeId)
    ? value.placeId : null;
  if (!name || !street || !city || !province || !QC_POSTAL.test(postal)) return null;
  return { name, street, city, province, postalCode: postal, address: `${street}, ${city}, ${province} ${postal}`, ...(placeId ? { placeId } : {}) };
}

function demoPhones(env) {
  if (!isolatedPharmacyEnabled(env)) return new Set();
  return new Set(String(env.LOCAL_PREVIEW_DEMO_PHONES ?? '').split(',').map(normalizePhone).filter(Boolean));
}

async function sourceMatch(env, phone, branch, channel, now, fetchImpl = fetch) {
  if (!isolatedPharmacyEnabled(env)) {
    if (branch) {
      const placesMatch = await verifyPharmacyWithPlaces(env, { ...branch, phone }, fetchImpl);
      if (placesMatch) return placesMatch;
      return matchPharmacyPhone({ phone, branchId: 'live-places', address: branch.address }, { now, records: [] });
    }
    return matchPharmacyPhone({ phone, branchId: '', address: '' }, { now, records: [] });
  }
  const known = PHONE_FIXTURES.find((entry) => entry.phone === phone);
  const demo = demoPhones(env).has(phone);
  const records = demo ? [...PHONE_FIXTURES, {
    branchId: `fx-demo-${phone}`,
    chainId: '',
    address: branch?.address ?? '',
    province: 'QC',
    phone,
    line: channel === 'sms' ? 'sms' : 'location',
    sourceLocator: `runtime-demo:${phone}`,
    retrievedAt: new Date(now).toISOString().slice(0, 10),
  }] : PHONE_FIXTURES;
  const branchId = demo ? `fx-demo-${phone}` : known?.branchId;
  const address = branch?.address ?? known?.address;
  const fixtureMatch = matchPharmacyPhone({ phone, branchId, address }, { now, records });
  if (fixtureMatch.outcome === 'match' || fixtureMatch.reason !== 'unknown' || !branch) {
    return fixtureMatch;
  }
  return (await verifyPharmacyWithPlaces(env, { ...branch, phone }, fetchImpl)) ?? fixtureMatch;
}

export function sessionCookie(request, name) {
  const prefix = name + '=';
  const values = (request.headers.get('cookie') || '').split(';')
    .map((part) => part.trim()).filter((part) => part.startsWith(prefix));
  const value = values[0]?.slice(prefix.length) ?? '';
  return values.length === 1 && TOKEN.test(value) ? value : null;
}

export async function pharmacySession(request, db, now) {
  const raw = sessionCookie(request, STAFF_COOKIE);
  if (!raw) return null;
  const row = await db.prepare(`
    SELECT p.id, p.phone, p.address, p.name, p.street, p.city, p.province, p.postal_code,
      p.email, p.fax, p.applicant_name, p.verification_status, p.phone_control, s.token_hash
    FROM consultation_staff_sessions AS s
    JOIN consultation_pharmacies AS p ON p.id = s.pharmacy_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND p.eligible = 1
      AND (s.last_seen_at IS NULL OR s.last_seen_at > ?)
  `).bind(await sha256(raw), now, now - IDLE_TTL).first();
  if (row) await db.prepare(`UPDATE consultation_staff_sessions SET last_seen_at =
    CASE WHEN last_seen_at IS NULL OR last_seen_at < ? THEN ? ELSE last_seen_at END WHERE token_hash = ?`)
    .bind(now, now, row.token_hash).run();
  return row;
}

export function publicPharmacyProfile(pharmacy) {
  if (!pharmacy) return null;
  const rawPhone = String(pharmacy.phone ?? '');
  return {
    id: pharmacy.id,
    name: pharmacy.name ?? '',
    street: pharmacy.street ?? '',
    city: pharmacy.city ?? '',
    province: pharmacy.province || 'QC',
    postalCode: pharmacy.postal_code ?? pharmacy.postalCode ?? '',
    address: pharmacy.address ?? '',
    phone: /^email:/i.test(rawPhone) ? '' : rawPhone,
    fax: pharmacy.fax ?? '',
    email: pharmacy.email ?? '',
    applicantName: pharmacy.applicant_name ?? pharmacy.applicantName ?? '',
    verificationStatus: pharmacy.verification_status ?? pharmacy.verificationStatus ?? 'verified',
    phoneControl: pharmacy.phone_control ?? pharmacy.phoneControl ?? 'unverified',
  };
}

export async function purgePharmacySessions(db, now) {
  return db.batch([
    db.prepare('DELETE FROM consultation_phone_challenges WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM consultation_staff_sessions WHERE expires_at <= ? OR last_seen_at <= ?')
      .bind(now, now - IDLE_TTL),
    db.prepare('DELETE FROM consultation_signin_attempts WHERE attempted_at <= ?').bind(now - SIGNIN_WINDOW),
    db.prepare('DELETE FROM consultation_password_resets WHERE expires_at <= ? OR used_at IS NOT NULL').bind(now),
    db.prepare('DELETE FROM consultation_email_confirmations WHERE expires_at <= ? OR confirmed_at IS NOT NULL').bind(now),
  ]);
}

async function createSession(db, pharmacyId, now, end) {
  const session = token();
  const expires = Math.min(end, now + SESSION_TTL);
  await db.prepare(`INSERT INTO consultation_staff_sessions (token_hash, pharmacy_id, expires_at, last_seen_at, created_at)
    VALUES (?, ?, ?, ?, ?)`).bind(await sha256(session), pharmacyId, expires, now, now).run();
  return { session, expires };
}

// Only public pharmacy fields leave the Worker. Sign-in used to pass the raw account row through and
// would have returned password_hash and password_salt to the browser.
function sessionResponse(pharmacy, session, expires, now, extra = {}) {
  const rawPhone = String(pharmacy.phone ?? '');
  const publicPharmacy = {
    id: pharmacy.id,
    phone: /^email:/i.test(rawPhone) ? '' : rawPhone,
    address: pharmacy.address ?? '',
    name: pharmacy.name ?? '',
    verification_status: pharmacy.verification_status,
    phone_control: pharmacy.phone_control,
  };
  return json(200, { ok: true, pharmacy: publicPharmacy, ...extra }, {
    'set-cookie': STAFF_COOKIE + '=' + session + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='
      + Math.ceil((expires - now) / 1000),
  });
}

function shouldUseTelnyxVerify(env, phone) {
  if (!verifyConfigured(env)) return false;
  // Built-in synthetic fixtures always stay offline so test suites never call external APIs on 555 numbers.
  if (isolatedPharmacyEnabled(env) && PHONE_FIXTURES.some((entry) => entry.phone === phone)) return false;
  return true;
}

function challengeErrorStatus(code) {
  if (code === 'wait-before-resend') return 429;
  if (code === 'verify-unavailable') return 503;
  if (code === 'phone-invalid') return 400;
  return 502;
}

async function issueChallenge(env, db, phone, flow, match, channel, now, end, fetchImpl = fetch) {
  const challenge = token();
  const challengeHash = await sha256(challenge);
  const expiresAt = Math.min(end, now + CHALLENGE_TTL);

  if (shouldUseTelnyxVerify(env, phone)) {
    const reserved = await db.prepare(`
      INSERT INTO consultation_phone_challenges (
        phone, flow, challenge_hash, proof_hash, branch_id, address, issued_at, expires_at, channel, sent_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(phone, flow) DO UPDATE SET
        challenge_hash = excluded.challenge_hash, proof_hash = excluded.proof_hash,
        issued_at = excluded.issued_at, expires_at = excluded.expires_at, channel = excluded.channel,
        sent_at = excluded.sent_at, attempts = 0, confirmed_by = NULL
      WHERE consultation_phone_challenges.issued_at <= ?
    `).bind(phone, flow, challengeHash, `${TELNYX_VERIFY_PROOF_PREFIX}pending`, match.branchId, match.address,
      now, expiresAt, channel, now, now - RESEND_MS).run();
    if (!reserved.meta.changes) return null;

    const sent = await sendVerifyOtp(env, { phone, channel }, fetchImpl);
    if (!sent.ok) {
      await db.prepare('DELETE FROM consultation_phone_challenges WHERE challenge_hash = ?').bind(challengeHash).run();
      return { error: sent.code };
    }
    const storedProof = `${TELNYX_VERIFY_PROOF_PREFIX}${sent.verificationId || 'active'}`;
    await db.prepare('UPDATE consultation_phone_challenges SET proof_hash = ? WHERE challenge_hash = ?')
      .bind(storedProof, challengeHash).run();
    return {
      challenge,
      channel: sent.channel,
      expiresAt,
      provider: 'telnyx-verify',
      simulated: false,
      branch: { name: '', address: match.address },
    };
  }

  if (!isolatedPharmacyEnabled(env)) return { error: 'verify-unavailable' };
  const code = await fixtureOtp(env.CONSULTATION_DERIVATION_KEY, challenge);
  const proofHash = await hmac(env.CONSULTATION_DERIVATION_KEY, challenge + ':' + code);
  const result = await db.prepare(`
    INSERT INTO consultation_phone_challenges (
      phone, flow, challenge_hash, proof_hash, branch_id, address, issued_at, expires_at, channel, sent_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(phone, flow) DO UPDATE SET
      challenge_hash = excluded.challenge_hash, proof_hash = excluded.proof_hash,
      issued_at = excluded.issued_at, expires_at = excluded.expires_at, channel = excluded.channel,
      sent_at = excluded.sent_at, attempts = 0, confirmed_by = NULL
    WHERE consultation_phone_challenges.issued_at <= ?
  `).bind(phone, flow, challengeHash, proofHash, match.branchId, match.address,
    now, expiresAt, channel, now, now - RESEND_MS).run();
  if (!result.meta.changes) return null;
  return { challenge, channel, expiresAt, branch: { name: '', address: match.address } };
}

async function ensureFixtureAccount(db, phone, now) {
  const fixture = PHONE_FIXTURES.find((entry) => entry.phone === phone);
  if (!fixture) return null;
  await db.prepare(`INSERT INTO consultation_pharmacies
    (id, phone, address, created_at, eligible, verification_status, name, province)
    VALUES (?, ?, ?, ?, 1, 'verified', ?, ?)
    ON CONFLICT(phone) DO UPDATE SET eligible = 1, verification_status = 'verified'`)
    .bind(fixture.branchId, phone, fixture.address, now, 'Pharmacie du Centre', 'QC').run();
  return db.prepare('SELECT id, phone, address, name, verification_status, phone_control FROM consultation_pharmacies WHERE phone = ?')
    .bind(phone).first();
}

async function begin(env, db, body, now, end, fetchImpl = fetch) {
  const allowed = new Set(['phone', 'flow', 'channel', 'branch', 'email', 'fax', 'password', 'applicantName', 'termsVersion', 'authority', 'turnstileToken']);
  if (!isObject(body) || !['signin', 'signup'].includes(body.flow)
      || !Object.keys(body).every((key) => allowed.has(key))) return refuse(400, 'request-invalid');
  const phone = normalizePhone(body.phone);
  if (!phone) return refuse(400, 'request-invalid');
  const channel = body.channel === 'sms' ? 'sms' : 'voice';
  const branch = normalizeBranch(body.branch);
  const account = await db.prepare(`SELECT id, phone, address, name, eligible, verification_status, password_hash, password_salt, password_kdf
    FROM consultation_pharmacies WHERE phone = ?`).bind(phone).first();

  if (body.flow === 'signup' && branch) {
    // Isolated local bypass for the signed-up demo account, only when ALLOW_FIXTURE_BYPASS=1 is explicit.
    if (fixtureBypassEnabled(env) && phone === '5141111111') {
      const fixture = await ensureFixtureAccount(db, phone, now);
      const session = await createSession(db, fixture.id, now, end);
      return sessionResponse(fixture, session.session, session.expires, now, { bypass: true });
    }
    const problem = passwordProblem(body.password);
    if (problem) return refuse(400, problem);
    if (body.authority !== true || !text(body.applicantName, 160) || !text(body.email, 254)) return refuse(400, 'request-invalid');
    const match = await sourceMatch(env, phone, branch, channel, now, fetchImpl);
    if (match.outcome !== 'match') return refuse(422, 'manual-review', { evidence: match });
    if (account?.eligible) return refuse(409, 'pharmacy-exists');
    if (account && account.password_hash) {
      const candidate = await derivePassword(body.password, account.password_salt, kdfIterations(account.password_kdf));
      if (!constantTimeEqual(candidate, account.password_hash)) return refuse(409, 'pharmacy-exists');
    }
    const email = text(body.email, 254);
    const emailTaken = await db.prepare(`SELECT id FROM consultation_pharmacies
      WHERE lower(email) = lower(?) AND phone <> ?`).bind(email, phone).first();
    if (emailTaken) return refuse(409, 'email-in-use');
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const passwordHash = await derivePassword(body.password, salt);
    const evidence = JSON.stringify({
      branchId: match.branchId, address: match.address, phone, sourceLocator: match.sourceLocator,
      permission: match.permission, verifiedAt: now, outcome: match.outcome, rule: match.rule || 's5a-fixture-v1',
      authority: true,
    });
    try {
      await db.prepare(`
        INSERT INTO consultation_pharmacies
          (id, phone, address, created_at, eligible, name, street, city, province, postal_code, email, fax,
           applicant_name, password_hash, password_salt, password_kdf, verification_status, evidence_json,
           phone_control, terms_version)
        VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 'unverified', ?)
        ON CONFLICT(phone) DO UPDATE SET
          name = excluded.name, street = excluded.street, city = excluded.city, province = excluded.province,
          postal_code = excluded.postal_code, email = excluded.email, fax = excluded.fax,
          applicant_name = excluded.applicant_name, password_hash = excluded.password_hash,
          password_salt = excluded.password_salt, password_kdf = excluded.password_kdf,
          verification_status = 'pending', evidence_json = excluded.evidence_json, terms_version = excluded.terms_version
        WHERE consultation_pharmacies.eligible = 0
      `).bind(match.branchId, phone, match.address, now, branch.name, branch.street, branch.city, branch.province,
        branch.postalCode, email, text(body.fax, 40) || null, text(body.applicantName, 160),
        passwordHash, salt, PASSWORD_KDF, evidence, text(body.termsVersion, 80) || null).run();
    } catch (error) {
      if (/unique/i.test(String(error?.message ?? ''))) return refuse(409, 'email-in-use');
      throw error;
    }
    const channelUsed = channel === 'sms' && (match.line === 'sms' || match.rule === 'google-places-pharmacy-v1') ? 'sms' : 'voice';
    const challenge = await issueChallenge(env, db, phone, 'signup', match, channelUsed, now, end, fetchImpl);
    if (!challenge) return refuse(429, 'wait-before-resend');
    if (challenge.error) return refuse(challengeErrorStatus(challenge.error), challenge.error);
    return json(200, { ok: true, ...challenge, branch: { name: branch.name, address: match.address }, phone });
  }

  const match = await sourceMatch(env, phone, branch, channel, now, fetchImpl);
  if (match.outcome !== 'match') return refuse(422, 'manual-review', { evidence: match });
  if (account && !account.eligible && body.flow === 'signin') return refuse(403, 'pharmacy-signin-required');
  if (Boolean(account) !== (body.flow === 'signin')) return refuse(409, account ? 'pharmacy-exists' : 'signup-required');
  const channelUsed = channel === 'sms' && match.line === 'sms' ? 'sms' : 'voice';
  const issue = await issueChallenge(env, db, phone, body.flow, { branchId: match.branchId, address: match.address }, channelUsed, now, end, fetchImpl);
  if (!issue) return refuse(429, 'wait-before-resend');
  if (issue.error) return refuse(challengeErrorStatus(issue.error), issue.error);
  return json(200, { ok: true, ...issue, address: match.address, phone });
}

async function verify(env, db, body, now, end, fetchImpl = fetch) {
  if (!isObject(body) || !TOKEN.test(body.challenge ?? '') || typeof body.code !== 'string'
      || !/^[0-9]{4,10}$/.test(body.code) || body.authorized !== true) return refuse(400, 'verification-required');
  const challengeHash = await sha256(body.challenge);
  // Pre-increment attempts atomically before remote/HMAC verification so concurrent requests cannot race past MAX_OTP_ATTEMPTS.
  const row = await db.prepare(`
    UPDATE consultation_phone_challenges
    SET attempts = attempts + 1
    WHERE challenge_hash = ? AND confirmed_by IS NULL AND attempts < ? AND expires_at > ?
    RETURNING branch_id, phone, flow, channel, proof_hash, attempts, expires_at
  `).bind(challengeHash, MAX_OTP_ATTEMPTS, now).first();
  if (!row) return refuse(403, 'verification-refused');
  let matched = false;
  if (typeof row.proof_hash === 'string' && row.proof_hash.startsWith(TELNYX_VERIFY_PROOF_PREFIX)) {
    const checked = await checkVerifyOtp(env, { phone: row.phone, code: body.code }, fetchImpl);
    if (!checked.ok) {
      await db.prepare(`
        UPDATE consultation_phone_challenges
        SET attempts = MAX(0, attempts - 1)
        WHERE challenge_hash = ? AND confirmed_by IS NULL
      `).bind(challengeHash).run();
      return refuse(checked.code === 'verify-unavailable' ? 503 : 502, checked.code);
    }
    matched = checked.accepted === true;
  } else {
    const proofHash = await hmac(env.CONSULTATION_DERIVATION_KEY, body.challenge + ':' + body.code);
    matched = constantTimeEqual(proofHash, row.proof_hash);
  }
  if (!matched) return refuse(403, 'verification-refused');
  const session = token();
  const sessionHash = await sha256(session);
  const changed = await db.prepare(`UPDATE consultation_phone_challenges
    SET confirmed_by = ? WHERE challenge_hash = ? AND confirmed_by IS NULL AND expires_at > ?`)
    .bind(sessionHash, challengeHash, now).run();
  if (!changed.meta.changes) return refuse(403, 'verification-refused');
  const expires = Math.min(end, now + SESSION_TTL);
  if (row.flow === 'signup') {
    await db.prepare(`INSERT INTO consultation_pharmacies (id, phone, address, created_at, eligible, verification_status, phone_verified_at, authority_confirmed_at, phone_channel, phone_control)
      VALUES (?, ?, (SELECT address FROM consultation_phone_challenges WHERE challenge_hash = ?), ?, 1, 'verified', ?, ?, ?, 'verified')
      ON CONFLICT(phone) DO UPDATE SET eligible = 1, verification_status = 'verified',
        phone_verified_at = excluded.phone_verified_at, authority_confirmed_at = excluded.authority_confirmed_at,
        phone_channel = excluded.phone_channel, phone_control = 'verified'`)
      .bind(row.branch_id, row.phone, challengeHash, now, now, now, row.channel || 'voice').run();
  }
  const pharmacy = await db.prepare('SELECT id, phone, address, name, verification_status, phone_control FROM consultation_pharmacies WHERE phone = ?')
    .bind(row.phone).first();
  if (!pharmacy) return refuse(403, 'verification-refused');
  await db.prepare(`INSERT INTO consultation_staff_sessions (token_hash, pharmacy_id, expires_at, last_seen_at, created_at)
    VALUES (?, ?, ?, ?, ?)`).bind(sessionHash, pharmacy.id, expires, now, now).run();
  return sessionResponse(pharmacy, session, expires, now);
}

async function signin(env, db, body, request, now, end) {
  if (!isObject(body) || typeof body.phone !== 'string' || typeof body.password !== 'string') return refuse(400, 'request-invalid');
  const raw = body.phone.trim();
  const phone = normalizePhone(raw);
  const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw) ? raw.toLowerCase() : null;
  if (!phone && !email) return refuse(400, 'request-invalid');
  if (fixtureBypassEnabled(env) && phone === '5141111111') {
    const fixture = await ensureFixtureAccount(db, phone, now);
    const session = await createSession(db, fixture.id, now, end);
    return sessionResponse(fixture, session.session, session.expires, now, { bypass: true });
  }
  const columns = `id, phone, address, name, eligible, verification_status, phone_control, password_hash, password_salt, password_kdf`;
  const account = phone
    ? await db.prepare(`SELECT ${columns} FROM consultation_pharmacies WHERE phone = ? AND eligible = 1`).bind(phone).first()
    : await db.prepare(`SELECT ${columns} FROM consultation_pharmacies WHERE lower(email) = ? AND eligible = 1`).bind(email).first();
  // Lockout is scoped by (account, ipHash) plus a cross-account IP cap so an attacker on one IP
  // cannot lock out a legitimate pharmacy signing in from a different network.
  const identifier = account?.id ?? 'unknown:' + await sha256(phone ? 'phone:' + phone : 'email:' + email);
  const ipHash = await sha256('signin-ip:' + (request ? normalizeRateKey(clientIpFromRequest(request)) : 'unknown'));
  const windowStart = now - SIGNIN_WINDOW;
  const accountIpFailures = await db.prepare(`
    SELECT count(*) AS n FROM consultation_signin_attempts
    WHERE pharmacy_id = ? AND ip_hash = ? AND attempted_at > ?
  `).bind(identifier, ipHash, windowStart).first();
  if (Number(accountIpFailures?.n ?? 0) >= MAX_SIGNIN_FAILURES) return refuse(429, 'signin-locked');
  const ipFailures = await db.prepare(`
    SELECT count(*) AS n FROM consultation_signin_attempts
    WHERE ip_hash = ? AND attempted_at > ?
  `).bind(ipHash, windowStart).first();
  if (Number(ipFailures?.n ?? 0) >= MAX_SIGNIN_IP_FAILURES) return refuse(429, 'signin-locked');
  const globalAccountFailures = await db.prepare(`
    SELECT count(*) AS n FROM consultation_signin_attempts
    WHERE pharmacy_id = ? AND attempted_at > ?
  `).bind(identifier, windowStart).first();
  if (Number(globalAccountFailures?.n ?? 0) >= MAX_SIGNIN_GLOBAL_ACCOUNT_FAILURES) {
    const hasTurnstileSecret = typeof env?.TURNSTILE_SECRET_KEY === 'string' && Boolean(env.TURNSTILE_SECRET_KEY.trim());
    if (!hasTurnstileSecret) return refuse(429, 'signin-locked');
    const turnstile = await enforceTurnstileIfConfigured(request, env, body.turnstileToken);
    if (!turnstile.ok) return refuse(429, 'signin-locked');
  }
  let matched = false;
  if (account?.password_hash) {
    const candidate = await derivePassword(body.password, account.password_salt, kdfIterations(account.password_kdf));
    matched = constantTimeEqual(candidate, account.password_hash);
  } else {
    // Equalize the response time with a real derivation when no eligible account matches.
    await derivePassword(body.password, '0'.repeat(32));
  }
  if (!matched) {
    await db.prepare(`INSERT INTO consultation_signin_attempts (pharmacy_id, ip_hash, attempted_at)
      SELECT ?, ?, ? WHERE (SELECT count(*) FROM consultation_signin_attempts
        WHERE pharmacy_id = ? AND ip_hash = ? AND attempted_at > ?) < ?`)
      .bind(identifier, ipHash, now, identifier, ipHash, windowStart, MAX_SIGNIN_FAILURES).run();
    return refuse(401, 'credentials-invalid');
  }
  await db.prepare('DELETE FROM consultation_signin_attempts WHERE pharmacy_id = ? AND ip_hash = ?').bind(account.id, ipHash).run();
  const session = await createSession(db, account.id, now, end);
  return sessionResponse(account, session.session, session.expires, now);
}

function resetOriginFor(value, env) {
  if (typeof value !== 'string' || !value) return 'https://pharmasoins.ca';
  if (value === 'https://pharmasoins.ca') return value;
  if (isolatedPharmacyEnabled(env)) {
    if (/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(value)) return value;
    if (/^https:\/\/192\.168\.\d{1,3}\.\d{1,3}:\d{1,5}$/.test(value)) return value;
  }
  return null;
}

export async function requestPasswordReset(env, db, body, now, fetchImpl = fetch) {
  const allowed = new Set(['identifier', 'origin', 'locale', 'turnstileToken']);
  if (!isObject(body) || !Object.keys(body).every((key) => allowed.has(key)) || typeof body.identifier !== 'string') {
    return refuse(400, 'request-invalid');
  }
  const raw = body.identifier.trim().slice(0, 254);
  if (!raw) return refuse(400, 'request-invalid');
  const origin = body.origin === undefined || body.origin === null
    ? 'https://pharmasoins.ca' : resetOriginFor(body.origin, env);
  if (!origin) return refuse(400, 'request-invalid');

  const phone = normalizePhone(raw);
  const emailLookup = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw) ? raw.toLowerCase() : null;
  if (!phone && !emailLookup) return json(200, { ok: true });

  const account = phone
    ? await db.prepare(`SELECT id, name, email FROM consultation_pharmacies WHERE phone = ? AND eligible = 1`).bind(phone).first()
    : await db.prepare(`SELECT id, name, email FROM consultation_pharmacies WHERE lower(email) = ? AND eligible = 1`).bind(emailLookup).first();
  if (!account || typeof account.email !== 'string' || !EMAIL_SHAPE.test(account.email.trim())) {
    return json(200, { ok: true });
  }

  const recent = await db.prepare(`
    SELECT max(issued_at) AS last FROM consultation_password_resets WHERE pharmacy_id = ? AND used_at IS NULL
  `).bind(account.id).first();
  if (Number(recent?.last ?? 0) > now - RESET_COOLDOWN_MS) {
    return json(200, { ok: true });
  }

  const resetToken = token();
  const tokenHash = await sha256(resetToken);
  await db.prepare('DELETE FROM consultation_password_resets WHERE pharmacy_id = ? AND used_at IS NULL').bind(account.id).run();
  await db.prepare(`
    INSERT INTO consultation_password_resets (token_hash, pharmacy_id, issued_at, expires_at, used_at)
    VALUES (?, ?, ?, ?, NULL)
  `).bind(tokenHash, account.id, now, now + RESET_TTL).run();

  const sent = await sendPasswordResetEmail(env, {
    to: account.email.trim(),
    url: `${origin}/connexion#reset=${resetToken}`,
    pharmacyName: account.name ?? null,
    locale: body.locale === 'en' ? 'en' : 'fr',
  }, fetchImpl);
  if (!sent.ok) {
    await db.prepare('DELETE FROM consultation_password_resets WHERE token_hash = ?').bind(tokenHash).run();
    return refuse(sent.code === 'email-unavailable' ? 503 : 502, sent.code);
  }
  return json(200, { ok: true, simulated: sent.simulated === true });
}

export async function confirmPasswordReset(env, db, body, now) {
  const allowed = new Set(['token', 'password']);
  if (!isObject(body) || !Object.keys(body).every((key) => allowed.has(key)) || !TOKEN.test(body.token ?? '')) {
    return refuse(400, 'request-invalid');
  }
  const problem = passwordProblem(body.password);
  if (problem) return refuse(400, problem);

  const tokenHash = await sha256(body.token);
  const row = await db.prepare(`
    SELECT token_hash, pharmacy_id FROM consultation_password_resets
    WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
  `).bind(tokenHash, now).first();
  if (!row) return refuse(403, 'reset-invalid');

  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const passwordHash = await derivePassword(body.password, salt);
  const claimNonce = token();
  const results = await db.batch([
    db.prepare(`
      UPDATE consultation_password_resets SET used_at = ?, used_nonce = ?
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
    `).bind(now, claimNonce, tokenHash, now),
    db.prepare(`
      UPDATE consultation_pharmacies SET password_hash = ?, password_salt = ?, password_kdf = ?
      WHERE id = ? AND EXISTS (
        SELECT 1 FROM consultation_password_resets WHERE token_hash = ? AND used_nonce = ?
      )
    `).bind(passwordHash, salt, PASSWORD_KDF, row.pharmacy_id, tokenHash, claimNonce),
    db.prepare(`
      DELETE FROM consultation_staff_sessions
      WHERE pharmacy_id = ? AND EXISTS (
        SELECT 1 FROM consultation_password_resets WHERE token_hash = ? AND used_nonce = ?
      )
    `).bind(row.pharmacy_id, tokenHash, claimNonce),
    db.prepare(`
      DELETE FROM consultation_signin_attempts
      WHERE pharmacy_id = ? AND EXISTS (
        SELECT 1 FROM consultation_password_resets WHERE token_hash = ? AND used_nonce = ?
      )
    `).bind(row.pharmacy_id, tokenHash, claimNonce),
  ]);
  if (!results[0]?.meta?.changes) return refuse(403, 'reset-invalid');
  return json(200, { ok: true });
}

const EMAIL_CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;

function formatPendingQueryParam(pendingRef) {
  const val = String(pendingRef ?? '').trim();
  if (!val) return '';
  if (/^[a-f0-9]{64}$/.test(val)) return '&r=' + val;
  if (val.startsWith('PSQ1:')) return '&q=' + encodeURIComponent(val);
  if (val.startsWith('PSV1:')) return '&v=' + encodeURIComponent(val);
  return '';
}

export async function signupByEmail(env, db, body, now, end, fetchImpl = fetch) {
  const allowed = new Set(['email', 'password', 'pharmacyName', 'termsVersion', 'authority', 'origin', 'pendingRef', 'locale',
    'address', 'street', 'city', 'postalCode', 'placeId', 'phone', 'fax', 'turnstileToken']);
  if (!isObject(body) || !Object.keys(body).every((k) => allowed.has(k))) return refuse(400, 'request-invalid');
  const email = text(body.email, 254).toLowerCase();
  if (!email || !EMAIL_SHAPE.test(email)) return refuse(400, 'email-invalid');
  const problem = passwordProblem(body.password);
  if (problem) return refuse(400, problem);
  const origin = body.origin === undefined || body.origin === null ? 'https://pharmasoins.ca' : resetOriginFor(body.origin, env);
  if (!origin) return refuse(400, 'request-invalid');
  const pharmacyName = text(body.pharmacyName ?? '', 160) || 'Ma pharmacie';
  const termsVersion = text(body.termsVersion ?? '', 80) || null;
  const authorityConfirmedAt = body.authority === true ? now : null;
  const locale = body.locale === 'en' ? 'en' : 'fr';

  // Optional pharmacy coordinates captured at email signup. The current schema has no place_id
  // column, so the Places identifier is validated and kept as evidence rather than in its own column.
  const street = text(body.street, 200);
  const city = text(body.city, 120);
  const compactPostal = text(body.postalCode, 12).toUpperCase().replace(/\s+/g, '');
  const postalCode = QC_POSTAL.test(compactPostal) ? compactPostal.replace(/^(.{3})(.{3})$/, '$1 $2') : '';
  const address = street && city
    ? `${street}, ${city}, QC ${postalCode}`.trim()
    : text(body.address, 240);
  const placeId = typeof body.placeId === 'string' && /^[A-Za-z0-9_-]{5,300}$/.test(body.placeId) ? body.placeId : null;
  const placeEvidence = placeId ? JSON.stringify({ placeId }) : null;
  const fax = text(body.fax, 40) || null;
  const normalizedPhone = normalizePhone(body.phone ?? '');
  const placeholderPhone = `email:${email}`;

  const existing = await db.prepare(`
    SELECT id, eligible, name FROM consultation_pharmacies WHERE lower(email) = lower(?)
  `).bind(email).first();
  if (existing?.eligible) return refuse(409, 'email-in-use');

  const pharmacyId = existing?.id || ('ph-' + token().slice(0, 16));
  const effectivePharmacyName = existing?.id ? (existing.name || 'Ma pharmacie') : pharmacyName;
  if (existing?.id) {
    // Pending account exists: only resend the confirmation link after cooldown; never overwrite password or profile.
    const recent = await db.prepare(`
      SELECT max(issued_at) AS last FROM consultation_email_confirmations
      WHERE pharmacy_id = ? AND confirmed_at IS NULL
    `).bind(existing.id).first();
    if (Number(recent?.last ?? 0) > now - RESEND_MS) return refuse(429, 'wait-before-resend');
  } else {
    if (normalizedPhone) {
      const existingPhone = await db.prepare(`
        SELECT id FROM consultation_pharmacies WHERE phone = ? AND eligible = 1
      `).bind(normalizedPhone).first();
      if (existingPhone) return refuse(409, 'phone-in-use');
    }
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const passwordHash = await derivePassword(body.password, salt);
    try {
      await db.prepare(`
        INSERT INTO consultation_pharmacies
          (id, phone, pending_phone, address, created_at, eligible, name, street, city, province, postal_code, email, fax,
           password_hash, password_salt, password_kdf, verification_status, phone_control, terms_version,
           authority_confirmed_at, evidence_json)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'QC', ?, ?, ?, ?, ?, ?, 'email-pending', 'unverified', ?, ?, ?)
      `).bind(pharmacyId, placeholderPhone, normalizedPhone || null, address, now, pharmacyName, street, city, postalCode, email, fax,
        passwordHash, salt, PASSWORD_KDF, termsVersion, authorityConfirmedAt, placeEvidence).run();
    } catch (error) {
      const message = String(error?.message ?? '');
      if (/unique/i.test(message)) return refuse(409, /phone/i.test(message) ? 'phone-in-use' : 'email-in-use');
      throw error;
    }
  }

  const confirmToken = token();
  const tokenHash = await sha256(confirmToken);
  const expiresAt = Math.min(end, now + EMAIL_CONFIRM_TTL_MS);
  await db.prepare('DELETE FROM consultation_email_confirmations WHERE pharmacy_id = ? AND confirmed_at IS NULL').bind(pharmacyId).run();
  await db.prepare(`
    INSERT INTO consultation_email_confirmations (token_hash, pharmacy_id, email, issued_at, expires_at, confirmed_at)
    VALUES (?, ?, ?, ?, ?, NULL)
  `).bind(tokenHash, pharmacyId, email, now, expiresAt).run();

  const confirmUrl = `${origin}/inscription#confirm=${confirmToken}${formatPendingQueryParam(body.pendingRef)}`;
  const sent = await sendSignupConfirmationEmail(env, {
    to: email,
    url: confirmUrl,
    pharmacyName: effectivePharmacyName,
    locale,
  }, fetchImpl);
  if (!sent.ok) {
    await db.prepare('DELETE FROM consultation_email_confirmations WHERE token_hash = ?').bind(tokenHash).run();
    return refuse(sent.code === 'email-unavailable' ? 503 : 502, sent.code);
  }
  return json(200, {
    ok: true,
    pendingConfirmation: true,
    email,
    pharmacyId,
    simulated: sent.simulated === true,
    ...(sent.simulated === true ? { devConfirmUrl: confirmUrl } : {}),
  });
}

export async function confirmSignupEmail(env, db, body, now, end) {
  const allowed = new Set(['token']);
  if (!isObject(body) || !Object.keys(body).every((k) => allowed.has(k)) || !TOKEN.test(body.token ?? '')) {
    return refuse(400, 'request-invalid');
  }
  const tokenHash = await sha256(body.token);
  const row = await db.prepare(`
    SELECT token_hash, pharmacy_id, email FROM consultation_email_confirmations
    WHERE token_hash = ? AND confirmed_at IS NULL AND expires_at > ?
  `).bind(tokenHash, now).first();
  if (!row) return refuse(403, 'confirmation-invalid');

  const terms = await currentTerms();
  const session = token();
  const sessionHash = await sha256(session);
  const expires = Math.min(end, now + SESSION_TTL);
  const claimNonce = token();
  const results = await db.batch([
    db.prepare(`
      UPDATE consultation_email_confirmations SET confirmed_at = ?, used_nonce = ?
      WHERE token_hash = ? AND confirmed_at IS NULL AND expires_at > ?
    `).bind(now, claimNonce, tokenHash, now),
    db.prepare(`
      UPDATE consultation_pharmacies
      SET eligible = 1, verification_status = 'email-verified', terms_hash = COALESCE(terms_hash, ?)
      WHERE id = ? AND EXISTS (
        SELECT 1 FROM consultation_email_confirmations WHERE token_hash = ? AND used_nonce = ?
      )
    `).bind(terms.hash, row.pharmacy_id, tokenHash, claimNonce),
    db.prepare(`
      INSERT INTO consultation_staff_sessions (token_hash, pharmacy_id, expires_at, last_seen_at, created_at)
      SELECT ?, ?, ?, ?, ? WHERE EXISTS (
        SELECT 1 FROM consultation_email_confirmations WHERE token_hash = ? AND used_nonce = ?
      )
    `).bind(sessionHash, row.pharmacy_id, expires, now, now, tokenHash, claimNonce),
  ]);
  if (!results[0]?.meta?.changes) return refuse(403, 'confirmation-invalid');

  const pharmacy = await db.prepare(`
    SELECT id, phone, address, name, email, verification_status, phone_control
    FROM consultation_pharmacies WHERE id = ? AND eligible = 1
  `).bind(row.pharmacy_id).first();
  if (!pharmacy) return refuse(403, 'confirmation-invalid');

  return sessionResponse(pharmacy, session, expires, now, { confirmed: true });
}

export async function phoneAction(action, env, db, body, request, now, end, fetchImpl = fetch) {
  if (action === 'pharmacy-start') return begin(env, db, body, now, end, fetchImpl);
  if (action === 'pharmacy-verify') return verify(env, db, body, now, end, fetchImpl);
  if (action === 'pharmacy-signup-email') return signupByEmail(env, db, body, now, end, fetchImpl);
  if (action === 'pharmacy-confirm-email') return confirmSignupEmail(env, db, body, now, end);
  if (action === 'pharmacy-signin') return signin(env, db, body, request, now, end);
  if (action === 'pharmacy-password-reset-request') return requestPasswordReset(env, db, body, now, fetchImpl);
  if (action === 'pharmacy-password-reset-confirm') return confirmPasswordReset(env, db, body, now);
  const pharmacy = await pharmacySession(request, db, now);
  if (!pharmacy) return refuse(401, 'pharmacy-signin-required');
  if (action === 'pharmacy-self') {
    return json(200, { ok: true, pharmacy: publicPharmacyProfile(pharmacy) });
  }
  if (!isObject(body) || Object.keys(body).length) return refuse(400, 'request-invalid');
  await db.prepare('DELETE FROM consultation_staff_sessions WHERE token_hash = ?').bind(pharmacy.token_hash).run();
  return json(200, { ok: true }, {
    'set-cookie': STAFF_COOKIE + '=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
  });
}
