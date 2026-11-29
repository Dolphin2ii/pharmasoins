import { normalizePhone } from '../../clinical/shared/phone.mjs';
import { matchPharmacyPhone, PHONE_FIXTURES } from './consultation-phone-source.mjs';
import { hex, isObject, json, sha256 } from './util.mjs';

export const STAFF_COOKIE = '__Host-ps_consultation_staff';
const CHALLENGE_TTL = 10 * 60 * 1000;
const SESSION_TTL = 60 * 60 * 1000;
const TOKEN = /^[a-f0-9]{64}$/;
const token = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const refuse = (status, code) => json(status, { ok: false, code });

export function isolatedPharmacyEnabled(env) {
  return env.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures';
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
  return db.prepare(`
    SELECT p.id, p.phone, p.address, s.token_hash
    FROM consultation_staff_sessions AS s
    JOIN consultation_pharmacies AS p ON p.id = s.pharmacy_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND p.eligible = 1
  `).bind(await sha256(raw), now).first();
}

export async function purgePharmacySessions(db, now) {
  return db.batch([
    db.prepare('DELETE FROM consultation_phone_challenges WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM consultation_staff_sessions WHERE expires_at <= ?').bind(now),
  ]);
}

function validKeys(body, expected) {
  return isObject(body) && Object.keys(body).length === expected.length
    && expected.every((key) => Object.hasOwn(body, key));
}

async function begin(db, body, now, end) {
  if (!validKeys(body, ['phone', 'flow']) || !['signin', 'signup'].includes(body.flow)) {
    return refuse(400, 'request-invalid');
  }
  const phone = normalizePhone(body.phone);
  const known = PHONE_FIXTURES.find((entry) => entry.phone === phone);
  const match = matchPharmacyPhone({ phone, branchId: known?.branchId, address: known?.address }, { now });
  if (match.outcome !== 'match') return refuse(422, 'manual-review');
  const account = await db.prepare('SELECT id, eligible FROM consultation_pharmacies WHERE phone = ?').bind(phone).first();
  if (account && !account.eligible) return refuse(403, 'pharmacy-signin-required');
  if (Boolean(account) !== (body.flow === 'signin')) return refuse(409, account ? 'pharmacy-exists' : 'signup-required');
  const challenge = token();
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  const expiresAt = Math.min(end, now + CHALLENGE_TTL);
  const result = await db.prepare(`
    INSERT INTO consultation_phone_challenges (
      phone, flow, challenge_hash, proof_hash, branch_id, address, issued_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(phone, flow) DO UPDATE SET
      challenge_hash = excluded.challenge_hash, proof_hash = excluded.proof_hash,
      issued_at = excluded.issued_at, expires_at = excluded.expires_at, attempts = 0, confirmed_by = NULL
    WHERE consultation_phone_challenges.issued_at <= ?
  `).bind(phone, body.flow, await sha256(challenge), await sha256(challenge + ':' + code),
    match.branchId, match.address, now, expiresAt, now - 30_000).run();
  if (!result.meta.changes) return refuse(429, 'wait-before-resend');
  // Only the isolated fixture route returns a simulated code. There is no delivery provider.
  return json(200, { ok: true, challenge, code, address: match.address });
}

async function verify(db, body, now, end) {
  if (!validKeys(body, ['challenge', 'code', 'authorized'])
      || !TOKEN.test(body.challenge || '') || typeof body.code !== 'string'
      || !/^[0-9]{6}$/.test(body.code) || body.authorized !== true) return refuse(400, 'verification-required');
  const challengeHash = await sha256(body.challenge);
  const proofHash = await sha256(body.challenge + ':' + body.code);
  const session = token();
  const sessionHash = await sha256(session);
  const expires = Math.min(end, now + SESSION_TTL);
  const [attempt, , opened] = await db.batch([
    db.prepare(`
      UPDATE consultation_phone_challenges
      SET attempts = attempts + 1, confirmed_by = CASE WHEN proof_hash = ? THEN ? ELSE NULL END
      WHERE challenge_hash = ? AND confirmed_by IS NULL AND attempts < 3 AND expires_at > ?
    `).bind(proofHash, sessionHash, challengeHash, now),
    db.prepare(`
      INSERT INTO consultation_pharmacies (id, phone, address, created_at)
      SELECT branch_id, phone, address, ? FROM consultation_phone_challenges
      WHERE challenge_hash = ? AND confirmed_by = ? AND flow = 'signup'
      ON CONFLICT DO NOTHING
    `).bind(now, challengeHash, sessionHash),
    db.prepare(`
      INSERT INTO consultation_staff_sessions (token_hash, pharmacy_id, expires_at)
      SELECT ?, p.id, ? FROM consultation_phone_challenges AS c
      JOIN consultation_pharmacies AS p ON p.id = c.branch_id AND p.phone = c.phone AND p.eligible = 1
      WHERE c.challenge_hash = ? AND c.confirmed_by = ?
    `).bind(sessionHash, expires, challengeHash, sessionHash),
  ]);
  if (!attempt.meta.changes || !opened.meta.changes) return refuse(403, 'verification-refused');
  return json(200, { ok: true }, {
    'set-cookie': STAFF_COOKIE + '=' + session + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='
      + Math.ceil((expires - now) / 1000),
  });
}

export async function phoneAction(action, db, body, request, now, end) {
  if (action === 'pharmacy-start') return begin(db, body, now, end);
  if (action === 'pharmacy-verify') return verify(db, body, now, end);
  const pharmacy = await pharmacySession(request, db, now);
  if (!pharmacy) return refuse(401, 'pharmacy-signin-required');
  if (action === 'pharmacy-self') {
    return json(200, { ok: true, pharmacy: { id: pharmacy.id, address: pharmacy.address, phone: pharmacy.phone } });
  }
  if (!validKeys(body, [])) return refuse(400, 'request-invalid');
  await db.prepare('DELETE FROM consultation_staff_sessions WHERE token_hash = ?').bind(pharmacy.token_hash).run();
  return json(200, { ok: true }, {
    'set-cookie': STAFF_COOKIE + '=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
  });
}
