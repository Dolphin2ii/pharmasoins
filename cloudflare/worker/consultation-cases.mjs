import { pharmacySession } from './consultation-phone.mjs';
import { currentTerms } from './terms.mjs';
import { json, sha256 } from './util.mjs';

const STATES = ['received', 'callback', 'done', 'cancelled', 'unreachable'];
const TOKEN = /^[a-f0-9]{64}$/;
const refuse = (status, code) => json(status, { ok: false, code });

export const CASE_ACTIONS = [
  'pharmacy-cases', 'pharmacy-case', 'pharmacy-claim', 'pharmacy-state', 'pharmacy-settings', 'pharmacy-terms',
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

export async function pharmacyCaseAction(action, env, request, body, now, caseExpiresAt, openForm) {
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
    const liveSharedRef = `
      ref_hash = ? AND revoked = 0 AND expires_at > ? AND shared_at IS NOT NULL AND ciphertext IS NOT NULL
      AND EXISTS (SELECT 1 FROM consultation_pharmacies WHERE id = ? AND eligible = 1 AND terms_hash = ?)
    `;
    const refAccess = [await sha256(body.ref), now, pharmacy.id, terms.hash];
    const changed = await db.prepare(`
      UPDATE consultation_handoffs SET pharmacy_id = ?, status = 'received', updated_at = ?, case_expires_at = ?,
        claimed_ref_hash = ref_hash
      WHERE ${liveSharedRef} AND pharmacy_id IS NULL AND draft_expires_at > ?
      RETURNING creation_hash
    `).bind(pharmacy.id, now, caseExpiresAt, ...refAccess, now).first();
    // A lost response can be retried on the same active code without writing another status event.
    const claimed = changed ?? await db.prepare(`
      SELECT creation_hash FROM consultation_handoffs
      WHERE ${liveSharedRef} AND pharmacy_id = ? AND claimed_ref_hash = ref_hash AND case_expires_at > ?
    `).bind(...refAccess, pharmacy.id, now).first();
    return claimed ? json(200, { ok: true, id: claimed.creation_hash }) : refuse(409, 'request-closed');
  }
  if (action === 'pharmacy-cases') {
    const rows = await db.prepare(`
      SELECT creation_hash AS id, status, updated_at AS updatedAt, callback_requested AS callback
      FROM consultation_handoffs WHERE pharmacy_id = ? AND case_expires_at > ?
      ORDER BY updated_at DESC, creation_hash LIMIT 100
    `).bind(pharmacy.id, now).all();
    return json(200, { ok: true, cases: rows.results });
  }
  if (typeof body?.id !== 'string' || !TOKEN.test(body.id)) return refuse(400, 'request-invalid');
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
  return row ? json(200, { ok: true, form: await openForm(row), status: row.status, callback: Boolean(row.callback_requested) })
    : refuse(404, 'request-unavailable');
}
