import { pharmacySession } from './consultation-phone.mjs';
import { currentTerms } from './terms.mjs';
import { json, sha256 } from './util.mjs';

const STATES = ['received', 'callback', 'done', 'cancelled', 'unreachable'];
const TOKEN = /^[a-f0-9]{64}$/;
const refuse = (status, code) => json(status, { ok: false, code });
const CLAIM_WINDOW_MS = 15 * 60_000;
const CLAIM_LIMIT = 10;

export const CASE_ACTIONS = [
  'pharmacy-cases', 'pharmacy-case', 'pharmacy-claim', 'pharmacy-state', 'pharmacy-settings', 'pharmacy-terms',
  'pharmacy-appointment',
];

export function pharmacyName(id) {
  return {
    'fx-qc-founder': 'Pharmacie du Centre',
    'fx-qc-nord': 'Pharmacie du Nord',
    'fx-qc-sud': 'Pharmacie du Sud',
  }[id] ?? 'Pharmacie';
}

export async function callbackDirectory(db) {
  const terms = await currentTerms();
  const rows = await db.prepare(`
    SELECT id, address FROM consultation_pharmacies WHERE callbacks = 1 AND eligible = 1 AND terms_hash = ? ORDER BY address, id
  `).bind(terms.hash).all();
  return rows.results.map((row) => ({ ...row, name: pharmacyName(row.id) }));
}

export async function pharmacyCaseAction(action, env, request, body, now, caseExpiresAt, openForm, readAddenda) {
  const db = env.CONSULTATION_DB;
  const pharmacy = await pharmacySession(request, db, now);
  if (!pharmacy) return refuse(401, 'pharmacy-signin-required');
  const terms = await currentTerms();
  const settings = await db.prepare('SELECT callbacks, terms_hash FROM consultation_pharmacies WHERE id = ?')
    .bind(pharmacy.id).first();
  if (action === 'pharmacy-terms') return json(200, { ok: true, version: terms.version, hash: terms.hash,
    accepted: settings.terms_hash === terms.hash, callbacks: settings.callbacks === 1, address: pharmacy.address });
  if (action === 'pharmacy-settings') {
    if (typeof body?.callbacks !== 'boolean' || (body.accept !== undefined && body.accept !== terms.hash)) {
      return refuse(400, 'request-invalid');
    }
    const accepted = body.accept === terms.hash ? terms.hash : settings.terms_hash;
    if (body.callbacks && accepted !== terms.hash) return refuse(409, 'terms-required');
    await db.prepare('UPDATE consultation_pharmacies SET callbacks = ?, terms_hash = ? WHERE id = ?')
      .bind(Number(body.callbacks), accepted, pharmacy.id).run();
    return json(200, { ok: true });
  }
  if (action === 'pharmacy-claim') {
    if (typeof body?.ref !== 'string' || !TOKEN.test(body.ref) || body.confirm !== true) return refuse(400, 'request-invalid');
    if (settings.terms_hash !== terms.hash) return refuse(409, 'terms-required');
    const refHash = await sha256(body.ref);
    // A lost response must be retryable by the pharmacy that already owns this active code, before the
    // failure limiter can ever turn a legitimate idempotent retry into a 429.
    const owned = await db.prepare(`
      SELECT creation_hash FROM consultation_handoffs
      WHERE ref_hash = ? AND pharmacy_id = ? AND claimed_ref_hash = ref_hash AND case_expires_at > ?
        AND ciphertext IS NOT NULL AND revoked = 0
    `).bind(refHash, pharmacy.id, now).first();
    if (owned) return json(200, { ok: true, id: owned.creation_hash });
    const attempts = await db.prepare(`
      SELECT count(*) AS n FROM consultation_claim_attempts WHERE pharmacy_id = ? AND attempted_at > ?
    `).bind(pharmacy.id, now - CLAIM_WINDOW_MS).first();
    if (attempts.n >= CLAIM_LIMIT) return refuse(429, 'rate-limited');
    const liveSharedRef = `
      ref_hash = ? AND revoked = 0 AND expires_at > ? AND shared_at IS NOT NULL AND ciphertext IS NOT NULL
      AND EXISTS (SELECT 1 FROM consultation_pharmacies WHERE id = ? AND eligible = 1 AND terms_hash = ?)
    `;
    const refAccess = [refHash, now, pharmacy.id, terms.hash];
    const changed = await db.prepare(`
      UPDATE consultation_handoffs SET pharmacy_id = ?, status = 'received', updated_at = ?, case_expires_at = ?,
        claimed_ref_hash = ref_hash
      WHERE ${liveSharedRef} AND pharmacy_id IS NULL AND draft_expires_at > ?
      RETURNING creation_hash
    `).bind(pharmacy.id, now, caseExpiresAt, ...refAccess, now).first();
    if (changed) {
      return json(200, { ok: true, id: changed.creation_hash });
    }
    // A concurrent claim can win between the UPDATE and this point. If it was the same pharmacy,
    // this is a legitimate idempotent retry: return success and do not count a failure.
    const ownedAfter = await db.prepare(`
      SELECT creation_hash FROM consultation_handoffs
      WHERE ref_hash = ? AND pharmacy_id = ? AND claimed_ref_hash = ref_hash AND case_expires_at > ?
        AND ciphertext IS NOT NULL AND revoked = 0
    `).bind(refHash, pharmacy.id, now).first();
    if (ownedAfter) return json(200, { ok: true, id: ownedAfter.creation_hash });
    // Check and insert the failure in one statement so concurrent misses cannot both pass a stale
    // count and exceed the limit.
    const recorded = await db.prepare(`
      INSERT INTO consultation_claim_attempts (pharmacy_id, attempted_at)
      SELECT ?, ? WHERE (
        SELECT count(*) FROM consultation_claim_attempts WHERE pharmacy_id = ? AND attempted_at > ?
      ) < ?
    `).bind(pharmacy.id, now, pharmacy.id, now - CLAIM_WINDOW_MS, CLAIM_LIMIT).run();
    if (!recorded.meta.changes) return refuse(429, 'rate-limited');
    return refuse(409, 'request-closed');
  }
  if (action === 'pharmacy-cases') {
    const rows = await db.prepare(`
      SELECT creation_hash AS id, status, created_at AS createdAt, updated_at AS updatedAt, callback_requested AS callback,
        appointment_at AS appointmentAt
      FROM consultation_handoffs WHERE pharmacy_id = ? AND case_expires_at > ?
      ORDER BY updated_at DESC, creation_hash LIMIT 100
    `).bind(pharmacy.id, now).all();
    return json(200, { ok: true, cases: rows.results });
  }
  if (typeof body?.id !== 'string' || !TOKEN.test(body.id)) return refuse(400, 'request-invalid');
  if (action === 'pharmacy-appointment') {
    const value = body.appointmentAt;
    // A pharmacy can set or clear only its own case. Keep the date in a plausible window so a typo
    // cannot push the calendar into an arbitrary year; the case itself remains the privacy boundary.
    if (value !== null && (!Number.isSafeInteger(value) || value < now - 366 * 86_400_000
        || value > now + 2 * 366 * 86_400_000)) return refuse(400, 'request-invalid');
    const updated = await db.prepare(`
      UPDATE consultation_handoffs SET appointment_at = ?
      WHERE creation_hash = ? AND pharmacy_id = ? AND case_expires_at > ?
    `).bind(value, body.id, pharmacy.id, now).run();
    return updated.meta.changes
      ? json(200, { ok: true, appointmentAt: value })
      : refuse(404, 'request-unavailable');
  }
  if (action === 'pharmacy-state') {
    if (!STATES.includes(body.status)) return refuse(400, 'request-invalid');
    const updated = await db.prepare(`
      UPDATE consultation_handoffs SET status = ?, updated_at = CASE WHEN status <> ? THEN ? ELSE updated_at END
      WHERE creation_hash = ? AND pharmacy_id = ? AND case_expires_at > ?
    `).bind(body.status, body.status, now, body.id, pharmacy.id, now).run();
    return updated.meta.changes ? json(200, { ok: true }) : refuse(404, 'request-unavailable');
  }
  const row = await db.prepare(`
    SELECT * FROM consultation_handoffs WHERE creation_hash = ? AND pharmacy_id = ? AND case_expires_at > ?
  `).bind(body.id, pharmacy.id, now).first();
  return row ? json(200, { ok: true, form: await openForm(row), status: row.status, callback: Boolean(row.callback_requested),
    appointmentAt: row.appointment_at ?? null, addenda: readAddenda ? await readAddenda(row) : [] })
    : refuse(404, 'request-unavailable');
}
