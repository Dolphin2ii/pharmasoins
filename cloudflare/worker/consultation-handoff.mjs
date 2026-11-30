import { qrMatrix } from '../../clinical/qr.mjs';
import { LOCALES, normalizeHandoff, record, standaloneDefinition } from '../../clinical/consultation/handoff-definition.mjs';
import { constantTimeEqual, hex, json, readJson, sha256 } from './util.mjs';
import { isolatedPharmacyEnabled, phoneAction, purgePharmacySessions } from './consultation-phone.mjs';
import { CASE_ACTIONS, callbackDirectory, pharmacyCaseAction, pharmacyName } from './consultation-cases.mjs';
import { currentTerms } from './terms.mjs';

const ORIGIN = 'https://pharmasoins.ca';
const PREFIX = '/relay/v1/handoff/';
const PREVIEW_PATH = '/relay/v1/preview';
const COOKIE = '__Host-ps_consultation_owner';
// S4: the QR claim window is 48 hours. Draft and case lifetimes stay separate clocks.
const TTL_MS = 48 * 60 * 60 * 1000;
const COOKIE_MAX_AGE_S = 48 * 60 * 60;
const ADDENDUM_MAX = 2000;
const TOKEN = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const fail = (status, code) => json(status, { ok: false, code, form: null });

export function consultationRoute(url, path) {
  return path === PREVIEW_PATH || path.startsWith(PREFIX)
    || (path === '/relay/v1/directory' && url.searchParams.get('purpose') === 'consultation-callback');
}

function cutoff(env) {
  const value = env.CONSULTATION_EXPIRES_AT;
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) ? Date.parse(value) : NaN;
}

export async function purgeConsultations(env, now = Date.now()) {
  if (!env.CONSULTATION_DB) return;
  const db = env.CONSULTATION_DB;
  await db.batch([
    db.prepare('DELETE FROM consultation_handoffs WHERE COALESCE(case_expires_at, draft_expires_at) <= ?').bind(now),
    db.prepare('UPDATE consultation_handoffs SET ref_ciphertext = NULL WHERE expires_at <= ? AND ref_ciphertext IS NOT NULL').bind(now),
    db.prepare('UPDATE consultation_handoffs SET recovery_hash = NULL, recovery_until = NULL WHERE recovery_until <= ?').bind(now),
    db.prepare('DELETE FROM consultation_addenda WHERE creation_hash NOT IN (SELECT creation_hash FROM consultation_handoffs)'),
    db.prepare('DELETE FROM consultation_claim_attempts WHERE attempted_at <= ?').bind(now - 24 * 60 * 60_000),
    db.prepare('DELETE FROM consultation_preview_grants WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM consultation_preview_attempts WHERE attempted_at <= ?').bind(now - 24 * 60 * 60_000),
  ]);
  if (isolatedPharmacyEnabled(env)) await purgePharmacySessions(env.CONSULTATION_DB, now);
}

function draw(ref) {
  // A fragment is used to keep the opaque reference out of server access logs and referrers.
  const url = ORIGIN + '/remise#r=' + ref;
  return { url, matrix: qrMatrix(url).rows };
}

function drawPreview(ref, token) {
  const url = ORIGIN + '/remise#' + (ref ? 'r=' + ref + '&' : '') + 'p=' + token;
  return { url, matrix: qrMatrix(url).rows };
}

function ownerCookie(request) {
  const matches = (request.headers.get('cookie') || '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(COOKIE + '='));
  const value = matches[0]?.slice(COOKIE.length + 1) ?? '';
  return matches.length === 1 && TOKEN.test(value) ? value : null;
}

function scope(env) {
  return env.CONSULTATION_MODE === 'open'
    && typeof env.CONSULTATION_DB?.prepare === 'function'
    && TOKEN.test(env.CONSULTATION_DERIVATION_KEY || '')
    && TOKEN.test(env.CONSULTATION_ENCRYPTION_KEY || '')
    && env.CONSULTATION_DERIVATION_KEY !== env.CONSULTATION_ENCRYPTION_KEY;
}

function unhex(value) {
  return Uint8Array.from(value.match(/../g), (byte) => parseInt(byte, 16));
}

async function crypt(keyValue, creationHash, data, decrypt = false) {
  const key = await crypto.subtle.importKey('raw', unhex(keyValue), 'AES-GCM', false, [decrypt ? 'decrypt' : 'encrypt']);
  const extra = encoder.encode(creationHash);
  if (decrypt) {
    const bytes = unhex(data);
    return decoder.decode(await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: extra,
    }, key, bytes.slice(12)));
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: extra }, key, encoder.encode(data));
  return hex(iv) + hex(sealed);
}

async function signer(env) {
  const key = await crypto.subtle.importKey('raw', unhex(env.CONSULTATION_DERIVATION_KEY),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return async (label, value) => hex(await crypto.subtle.sign('HMAC', key, encoder.encode(label + ':' + value)));
}

function fixtureMinutes(value, min, max) {
  return /^\d+$/.test(value ?? '') && Number(value) >= min && Number(value) <= max ? Number(value) : null;
}

async function create(owner, env, body, now, qrExpiresAt, draftExpiresAt, caseExpiresAt) {
  if (!record(body)) return fail(400, 'request-invalid');
  const { callbackPharmacy, ...answers } = body;
  if (callbackPharmacy !== undefined && (!isolatedPharmacyEnabled(env)
      || typeof callbackPharmacy !== 'string' || !/^[a-z0-9-]{1,63}$/.test(callbackPharmacy))) {
    return fail(400, 'request-invalid');
  }
  const form = normalizeHandoff(answers);
  if (!form || typeof body.attempt !== 'string' || !TOKEN.test(body.attempt)) return fail(400, 'request-invalid');
  const derive = await signer(env);
  const ref = await derive('ref', body.attempt);
  const refHash = await sha256(ref);
  const creationHash = await sha256(body.attempt);
  const ownerHash = await sha256(owner);
  const serialized = JSON.stringify(form);
  const payloadMac = await derive('form', creationHash + ':' + serialized + (callbackPharmacy ? ':' + callbackPharmacy : ''));
  const receipt = draw(ref);
  const db = env.CONSULTATION_DB;
  const ciphertext = await crypt(env.CONSULTATION_ENCRYPTION_KEY, creationHash, serialized);
  const refCiphertext = await crypt(env.CONSULTATION_ENCRYPTION_KEY, creationHash + ':ref', ref);
  const termsHash = callbackPharmacy ? (await currentTerms()).hash : null;
  const written = await db.prepare(`
    INSERT INTO consultation_handoffs (ref_hash, creation_hash, owner_hash, payload_mac, ciphertext,
      expires_at, updated_at, pharmacy_id, status, callback_requested, ref_ciphertext,
      created_at, shared_at, draft_expires_at, case_expires_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE (SELECT count(*) FROM consultation_handoffs WHERE COALESCE(case_expires_at, draft_expires_at) > ?) < 100
      AND (? IS NULL OR EXISTS (
        SELECT 1 FROM consultation_pharmacies WHERE id = ? AND eligible = 1 AND callbacks = 1 AND terms_hash = ?
      ))
    ON CONFLICT(creation_hash) DO NOTHING
  `).bind(refHash, creationHash, ownerHash, payloadMac, ciphertext, qrExpiresAt, now, callbackPharmacy ?? null,
    callbackPharmacy ? 'received' : 'prepared', Number(Boolean(callbackPharmacy)), refCiphertext, now, now,
    draftExpiresAt, callbackPharmacy ? caseExpiresAt : null, now,
    callbackPharmacy ?? null, callbackPharmacy ?? null, termsHash).run();
  const saved = await db.prepare('SELECT * FROM consultation_handoffs WHERE creation_hash = ?').bind(creationHash).first();
  if (!saved) return callbackPharmacy ? fail(409, 'callback-unavailable') : fail(429, 'rate-limited');
  if (!saved.ciphertext || !constantTimeEqual(saved.owner_hash, ownerHash) || saved.ref_hash !== refHash || !constantTimeEqual(saved.payload_mac, payloadMac)
      || saved.revoked || saved.expires_at <= now) return fail(409, 'request-closed');
  return json(written.meta.changes ? 201 : 200, {
    ok: true, ref, caseId: saved.creation_hash, expiresAt: saved.expires_at, ...receipt,
    callback: saved.callback_requested ? await receivedPharmacy(db, saved.pharmacy_id) : null,
  });
}

async function replace(db, env, previous, previousHash, ownerHash, now) {
  const derive = await signer(env);
  const ref = await derive('replace', previous);
  const nextHash = await sha256(ref);
  const receipt = draw(ref);
  const current = await db.prepare(`
    SELECT creation_hash FROM consultation_handoffs WHERE ref_hash = ? AND owner_hash = ?
      AND revoked = 0 AND expires_at > ? AND ciphertext IS NOT NULL
  `).bind(previousHash, ownerHash, now).first();
  const refCiphertext = current
    ? await crypt(env.CONSULTATION_ENCRYPTION_KEY, current.creation_hash + ':ref', ref)
    : null;
  const changed = await db.prepare(`
    UPDATE consultation_handoffs SET ref_hash = ?, prior_ref_hash = ref_hash,
      ref_ciphertext = ?
    WHERE ref_hash = ? AND owner_hash = ? AND revoked = 0 AND expires_at > ? AND ciphertext IS NOT NULL
  `).bind(nextHash, refCiphertext, previousHash, ownerHash, now).run();
  if (changed.meta.changes) {
    if (current) await closePreviewGrants(env, current.creation_hash, now);
    return json(201, { ok: true, ref, ...receipt });
  }
  // A lost response leaves the old code unreadable. Only the same owner can repeat the last change.
  const previousChange = await db.prepare(`
    SELECT 1 FROM consultation_handoffs
    WHERE ref_hash = ? AND prior_ref_hash = ? AND owner_hash = ? AND revoked = 0 AND expires_at > ?
      AND ciphertext IS NOT NULL
  `).bind(nextHash, previousHash, ownerHash, now).first();
  if (previousChange) return json(200, { ok: true, ref, ...receipt });
  return fail(403, 'patient-access-required');
}

async function saved(db, env, ownerHash, now) {
  const rows = await db.prepare(`
    SELECT creation_hash, status, created_at, updated_at, expires_at, ref_ciphertext, revoked,
      case_expires_at, draft_expires_at, pharmacy_id
    FROM consultation_handoffs
    WHERE owner_hash = ? AND COALESCE(case_expires_at, draft_expires_at) > ? AND ciphertext IS NOT NULL
    ORDER BY created_at DESC, creation_hash
  `).bind(ownerHash, now).all();
  const requests = await Promise.all(rows.results.map(async (row) => ({
    caseId: row.creation_hash,
    ref: !row.revoked && row.expires_at > now && row.ref_ciphertext
      ? await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash + ':ref', row.ref_ciphertext, true) : null,
    state: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    claimed: Boolean(row.pharmacy_id),
    qrExpiresAt: row.expires_at, availableUntil: row.case_expires_at ?? row.draft_expires_at,
    pharmacy: await receivedPharmacy(db, row.pharmacy_id),
  })));
  return json(200, { ok: true, requests });
}

async function readAddenda(env, creationHash) {
  const rows = await env.CONSULTATION_DB.prepare(`
    SELECT id, author, ciphertext, created_at FROM consultation_addenda
    WHERE creation_hash = ? ORDER BY created_at, id LIMIT 50
  `).bind(creationHash).all();
  return Promise.all(rows.results.map(async (row) => ({
    author: row.author,
    createdAt: row.created_at,
    text: JSON.parse(await crypt(env.CONSULTATION_ENCRYPTION_KEY, creationHash + ':addendum', row.ciphertext, true)).text,
  })));
}

async function edit(ownerHash, env, body, now) {
  const { caseId, attempt } = body;
  if (!TOKEN.test(caseId ?? '') || !TOKEN.test(attempt ?? '')) return fail(400, 'request-invalid');
  const { caseId: _caseId, ...requestBody } = body;
  const form = normalizeHandoff(requestBody);
  if (!form) return fail(400, 'request-invalid');
  const db = env.CONSULTATION_DB;
  const row = await db.prepare(`
    SELECT creation_hash, ref_hash, expires_at, draft_expires_at, pharmacy_id, revoked
    FROM consultation_handoffs WHERE creation_hash = ? AND owner_hash = ? AND ciphertext IS NOT NULL
  `).bind(caseId, ownerHash).first();
  if (!row) return fail(403, 'patient-access-required');
  if (row.pharmacy_id) return fail(409, 'claimed-immutable');
  if (row.revoked) return fail(410, 'revoked');
  if (row.expires_at <= now || row.draft_expires_at <= now) return fail(410, 'expired');
  const derive = await signer(env);
  const ref = await derive('edit', caseId + ':' + attempt);
  const refHash = await sha256(ref);
  const serialized = JSON.stringify(form);
  const payloadMac = await derive('form', row.creation_hash + ':' + serialized);
  const ciphertext = await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash, serialized);
  const refCiphertext = await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash + ':ref', ref);
  const changed = await db.prepare(`
    UPDATE consultation_handoffs SET ref_hash = ?, prior_ref_hash = ref_hash, payload_mac = ?, ciphertext = ?,
      ref_ciphertext = ?, updated_at = ?
    WHERE creation_hash = ? AND owner_hash = ? AND pharmacy_id IS NULL AND revoked = 0
      AND expires_at > ? AND draft_expires_at > ?
  `).bind(refHash, payloadMac, ciphertext, refCiphertext, now, caseId, ownerHash, now, now).run();
  if (!changed.meta.changes) return fail(409, 'request-closed');
  await closePreviewGrants(env, caseId, now);
  return json(200, { ok: true, ref, expiresAt: row.expires_at, ...draw(ref) });
}

async function remove(ownerHash, env, body, now) {
  const ref = typeof body.ref === 'string' && TOKEN.test(body.ref) ? body.ref : null;
  const caseId = typeof body.caseId === 'string' && TOKEN.test(body.caseId) ? body.caseId : null;
  if (!ref && !caseId) return fail(400, 'request-invalid');
  const db = env.CONSULTATION_DB;
  const row = await db.prepare(`SELECT creation_hash, pharmacy_id FROM consultation_handoffs
    WHERE ${ref ? 'ref_hash' : 'creation_hash'} = ? AND owner_hash = ?`).bind(ref ? await sha256(ref) : caseId, ownerHash).first();
  if (!row) return fail(403, 'patient-access-required');
  // A claimed case belongs to the pharmacy now. Its received copy is immutable; only the pharmacy
  // can close it, so the patient is told to contact the pharmacy instead of erasing it.
  if (row.pharmacy_id) return fail(409, 'claimed-locked');
  // Guard the delete itself: a concurrent claim can win after the read above. Rely on ON DELETE
  // CASCADE for addenda; deleting them first would erase a copy a claim may just have acquired.
  await closePreviewGrants(env, row.creation_hash, now);
  const deleted = await db.prepare(`
    DELETE FROM consultation_handoffs WHERE creation_hash = ? AND owner_hash = ? AND pharmacy_id IS NULL
    RETURNING creation_hash
  `).bind(row.creation_hash, ownerHash).first();
  if (deleted) return json(200, { ok: true, code: 'deleted' });
  const current = await db.prepare('SELECT pharmacy_id FROM consultation_handoffs WHERE creation_hash = ? AND owner_hash = ?')
    .bind(row.creation_hash, ownerHash).first();
  return current?.pharmacy_id ? fail(409, 'claimed-locked') : fail(403, 'patient-access-required');
}

async function addendum(ownerHash, env, body, now) {
  const ref = typeof body.ref === 'string' && TOKEN.test(body.ref) ? body.ref : null;
  const caseId = typeof body.caseId === 'string' && TOKEN.test(body.caseId) ? body.caseId : null;
  const text = typeof body.text === 'string' ? body.text.normalize('NFC').trim() : '';
  if ((!ref && !caseId) || !text || text.length > ADDENDUM_MAX) return fail(400, 'request-invalid');
  const db = env.CONSULTATION_DB;
  const row = await db.prepare(`SELECT creation_hash, pharmacy_id, case_expires_at FROM consultation_handoffs
    WHERE ${ref ? 'ref_hash' : 'creation_hash'} = ? AND owner_hash = ? AND ciphertext IS NOT NULL`)
    .bind(ref ? await sha256(ref) : caseId, ownerHash).first();
  if (!row) return fail(403, 'patient-access-required');
  if (!row.pharmacy_id) return fail(409, 'not-claimed');
  if ((row.case_expires_at ?? 0) <= now) return fail(410, 'expired');
  const count = await db.prepare('SELECT count(*) AS n FROM consultation_addenda WHERE creation_hash = ?')
    .bind(row.creation_hash).first();
  if (count.n >= 20) return fail(429, 'addendum-limit');
  const sealed = await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash + ':addendum', JSON.stringify({ text }));
  await db.prepare(`INSERT INTO consultation_addenda (creation_hash, author, ciphertext, created_at)
    VALUES (?, 'patient', ?, ?)`).bind(row.creation_hash, sealed, now).run();
  return json(200, { ok: true, addenda: await readAddenda(env, row.creation_hash) });
}

// Lets the owner reopen an expired or revoked request long enough to start a fresh code with the same
// answers. It returns the decrypted form only to the owner cookie and never revives the old reference.
// Retention is enforced here: an expired QR or a revoked code may be reopened while the case/draft
// clock still allows it, but once that clock has passed no ciphertext is decrypted.
async function archive(env, ownerHash, body, now) {
  const ref = typeof body.ref === 'string' && TOKEN.test(body.ref) ? body.ref : null;
  const caseId = typeof body.caseId === 'string' && TOKEN.test(body.caseId) ? body.caseId : null;
  if (!ref && !caseId) return fail(400, 'request-invalid');
  const row = await env.CONSULTATION_DB.prepare(`SELECT * FROM consultation_handoffs
    WHERE ${ref ? 'ref_hash' : 'creation_hash'} = ?`).bind(ref ? await sha256(ref) : caseId).first();
  if (!row?.ciphertext || !constantTimeEqual(row.owner_hash, ownerHash)) return fail(403, 'patient-access-required');
  // A claimed copy is immutable: never reopen it to mint a new code. The patient may create a new
  // request or a dated addendum through the normal post-claim views.
  if (row.pharmacy_id) return fail(409, 'claimed-immutable');
  if ((row.case_expires_at ?? row.draft_expires_at) <= now) return fail(410, 'expired');
  return json(200, { ok: true, state: row.status,
    expired: row.expires_at <= now || Boolean(row.revoked), revoked: Boolean(row.revoked) });
}

async function archiveForm(env, row) {
  return JSON.parse(await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash, row.ciphertext, true));
}

async function closePreviewGrants(env, creationHash, now) {
  await env.CONSULTATION_DB.prepare(`UPDATE consultation_preview_grants SET revoked_at = ?
    WHERE creation_hash = ? AND consumed_at IS NULL AND revoked_at IS NULL`).bind(now, creationHash).run();
}

function previewUnavailable() {
  return json(404, { ok: false, code: 'preview-unavailable' }, { 'x-robots-tag': 'noindex' });
}

async function previewEnable(env, ownerHash, body, now) {
  if (!record(body)) return fail(400, 'request-invalid');
  const ref = typeof body.ref === 'string' && TOKEN.test(body.ref) ? body.ref : null;
  const caseId = typeof body.caseId === 'string' && TOKEN.test(body.caseId) ? body.caseId : null;
  if ((!ref && !caseId) || (ref && caseId) || body.consent !== true
      || !Object.keys(body).every((key) => ['ref', 'caseId', 'consent'].includes(key))) {
    return fail(400, 'request-invalid');
  }
  const db = env.CONSULTATION_DB;
  const row = await db.prepare(`SELECT creation_hash, expires_at, draft_expires_at FROM consultation_handoffs
    WHERE ${ref ? 'ref_hash' : 'creation_hash'} = ? AND owner_hash = ? AND ciphertext IS NOT NULL
      AND pharmacy_id IS NULL AND revoked = 0 AND expires_at > ? AND draft_expires_at > ?`)
    .bind(ref ? await sha256(ref) : caseId, ownerHash, now, now).first();
  if (!row) return fail(409, 'preview-unavailable');
  const previewToken = hex(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt = Math.min(row.expires_at, row.draft_expires_at, now + 5 * 60_000);
  await closePreviewGrants(env, row.creation_hash, now);
  await db.prepare(`INSERT INTO consultation_preview_grants
    (token_hash, creation_hash, granted_at, expires_at, consent_version)
    VALUES (?, ?, ?, ?, 'preview-v1')`).bind(await sha256(previewToken), row.creation_hash, now, expiresAt).run();
  const receipt = drawPreview(ref ?? '', previewToken);
  return json(200, { ok: true, previewUrl: receipt.url, previewMatrix: receipt.matrix, expiresAt });
}

async function previewClose(env, ownerHash, body, now) {
  if (!record(body)) return fail(400, 'request-invalid');
  const ref = typeof body.ref === 'string' && TOKEN.test(body.ref) ? body.ref : null;
  const caseId = typeof body.caseId === 'string' && TOKEN.test(body.caseId) ? body.caseId : null;
  if ((!ref && !caseId) || (ref && caseId)) return fail(400, 'request-invalid');
  const db = env.CONSULTATION_DB;
  const row = await db.prepare(`SELECT creation_hash FROM consultation_handoffs
    WHERE ${ref ? 'ref_hash' : 'creation_hash'} = ? AND owner_hash = ?`).bind(ref ? await sha256(ref) : caseId, ownerHash).first();
  if (!row) return fail(403, 'patient-access-required');
  await closePreviewGrants(env, row.creation_hash, now);
  return json(200, { ok: true, closed: true });
}

async function previewRead(env, body, request, now) {
  if (!record(body) || !TOKEN.test(body.previewToken ?? '')) return previewUnavailable();
  const db = env.CONSULTATION_DB;
  const tokenHash = await sha256(body.previewToken);
  // Only the platform-set header is trusted; a caller-supplied X-Forwarded-For is never read.
  const source = request.headers.get('cf-connecting-ip') || 'loopback';
  const sourceHash = await sha256('preview:' + source);
  const windowStart = now - 15 * 60_000;
  // One guarded insert enforces both windows and records the attempt atomically.
  const attempt = await db.prepare(`
    INSERT INTO consultation_preview_attempts (grant_hash, source_hash, attempted_at)
    SELECT ?, ?, ?
    WHERE (SELECT count(*) FROM consultation_preview_attempts WHERE grant_hash = ? AND attempted_at > ?) < 5
      AND (SELECT count(*) FROM consultation_preview_attempts WHERE source_hash = ? AND attempted_at > ?) < 60
    RETURNING id
  `).bind(tokenHash, sourceHash, now, tokenHash, windowStart, sourceHash, windowStart).first();
  if (!attempt) return previewUnavailable();
  // Consumption and every live case check run in one statement, so a replay, claim, close, revoke or
  // expiry that wins the race cannot read the preview.
  const grant = await db.prepare(`
    UPDATE consultation_preview_grants SET consumed_at = ?
    WHERE token_hash = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
      AND EXISTS (SELECT 1 FROM consultation_handoffs h
        WHERE h.creation_hash = consultation_preview_grants.creation_hash
          AND h.ciphertext IS NOT NULL AND h.pharmacy_id IS NULL AND h.revoked = 0
          AND h.expires_at > ? AND h.draft_expires_at > ?)
    RETURNING creation_hash, expires_at
  `).bind(now, tokenHash, now, now, now).first();
  if (!grant) return previewUnavailable();
  const row = await db.prepare(`SELECT * FROM consultation_handoffs
    WHERE creation_hash = ? AND ciphertext IS NOT NULL AND pharmacy_id IS NULL AND revoked = 0
      AND expires_at > ? AND draft_expires_at > ?`).bind(grant.creation_hash, now, now).first();
  if (!row) return previewUnavailable();
  const form = await archiveForm(env, row);
  const definition = standaloneDefinition(form.locale ?? 'fr');
  const preview = {};
  const category = definition.intent.values.find((option) => option.value === form.intent);
  if (category) { preview.category = form.intent; preview.categoryLabel = category.label; }
  const course = form.answers?.course;
  if (course) {
    const option = definition.questions.find((question) => question.id === 'course')
      ?.values?.find((entry) => entry.value === course);
    if (option) { preview.course = course; preview.courseLabel = option.label; }
  }
  if (Number.isInteger(form.answers?.intensity)) preview.intensity = form.answers.intensity;
  return json(200, { ok: true, preview, expiresAt: grant.expires_at }, { 'x-robots-tag': 'noindex' });
}

// Renewal is deliberately server-authoritative: the client sends only the originating reference/case
// and an attempt id. The server re-reads the source row, enforces ownership, unclaimed state, retention
// and expired/revoked status, then decrypts and creates the replacement through the normal create path.
async function renew(owner, env, body, now, qrExpiresAt, draftExpiresAt, caseExpiresAt) {
  if (!record(body) || !TOKEN.test(body.attempt ?? '')) return fail(400, 'request-invalid');
  const keys = Object.keys(body);
  const ref = typeof body.ref === 'string' && TOKEN.test(body.ref) ? body.ref : null;
  const caseId = typeof body.caseId === 'string' && TOKEN.test(body.caseId) ? body.caseId : null;
  if ((!ref && !caseId) || (ref && caseId) || !keys.every((key) => ['ref', 'caseId', 'attempt'].includes(key))) {
    return fail(400, 'request-invalid');
  }
  const db = env.CONSULTATION_DB;
  const row = await db.prepare(`SELECT * FROM consultation_handoffs
    WHERE ${ref ? 'ref_hash' : 'creation_hash'} = ?`).bind(ref ? await sha256(ref) : caseId).first();
  if (!row?.ciphertext || !constantTimeEqual(row.owner_hash, await sha256(owner))) return fail(403, 'patient-access-required');
  if (row.pharmacy_id) return fail(409, 'claimed-immutable');
  if ((row.case_expires_at ?? row.draft_expires_at) <= now) return fail(410, 'expired');
  if (!(row.expires_at <= now || Boolean(row.revoked))) return fail(409, 'request-closed');
  const form = await archiveForm(env, row);
  return create(owner, env, { ...form, attempt: body.attempt }, now, qrExpiresAt, draftExpiresAt, caseExpiresAt);
}

async function redeem(db, body, ownerHash, now) {
  if (!record(body) || Object.keys(body).length !== 1
      || typeof body.proof !== 'string' || !TOKEN.test(body.proof)) return fail(400, 'request-invalid');
  const changed = await db.prepare(`
    UPDATE consultation_handoffs SET owner_hash = ?, recovery_hash = NULL, recovery_until = NULL
    WHERE recovery_hash = ? AND recovery_until > ? AND COALESCE(case_expires_at, draft_expires_at) > ?
      AND ciphertext IS NOT NULL
    RETURNING creation_hash
  `).bind(ownerHash, await sha256(body.proof), now, now).first();
  return changed ? json(200, { ok: true }) : fail(410, 'recovery-unavailable');
}

async function recover(db, row, form, ownerHash, now, recoveryMinutes) {
  if (!/^[^@]+@[^@]+\.(?:example|invalid|test)$/i.test(form.identity.email ?? '')) {
    return fail(409, 'fixture-email-required');
  }
  const proof = hex(crypto.getRandomValues(new Uint8Array(32)));
  const changed = await db.prepare(`
    UPDATE consultation_handoffs SET recovery_hash = ?, recovery_until = ?
    WHERE creation_hash = ? AND owner_hash = ? AND COALESCE(case_expires_at, draft_expires_at) > ?
      AND ciphertext IS NOT NULL
  `).bind(await sha256(proof), Math.min(row.case_expires_at ?? row.draft_expires_at, now + recoveryMinutes * 60_000),
    row.creation_hash, ownerHash, now).run();
  return changed.meta.changes ? json(200, { ok: true, proof }) : fail(409, 'recovery-unavailable');
}

async function receivedPharmacy(db, id) {
  if (!id) return null;
  const row = await db.prepare('SELECT address FROM consultation_pharmacies WHERE id = ?').bind(id).first();
  return row ? { name: pharmacyName(id), address: row.address } : null;
}

export async function handleConsultation(request, env, url, path, now = Date.now()) {
  const end = cutoff(env);
  if (!scope(env) || url.origin !== ORIGIN || now >= end || !Number.isFinite(end)
      || end - now > 7 * 24 * 60 * 60_000) return fail(404, 'handoff-disabled');

  const directory = path === '/relay/v1/directory';
  const previewAction = path === PREVIEW_PATH;
  const fixture = isolatedPharmacyEnabled(env);
  const draftMinutes = fixture ? fixtureMinutes(env.CONSULTATION_FIXTURE_DRAFT_MINUTES, 30, 2880) : 2880;
  const caseMinutes = fixture ? fixtureMinutes(env.CONSULTATION_FIXTURE_CASE_MINUTES, 31, 10080) : null;
  const recoveryMinutes = fixture ? fixtureMinutes(env.CONSULTATION_FIXTURE_RECOVERY_MINUTES, 1, 30) : 30;
  if (!draftMinutes || (fixture && (!caseMinutes || !recoveryMinutes))) return fail(404, 'handoff-disabled');
  const qrExpiresAt = Math.min(end, now + TTL_MS);
  const draftExpiresAt = Math.min(end, now + draftMinutes * 60_000);
  // A claimed case keeps its own clock. Without a fixture override it lives to the deployment cutoff,
  // never shorter than the QR window it came from.
  const caseExpiresAt = caseMinutes ? Math.min(end, now + caseMinutes * 60_000) : end;
  const action = previewAction ? 'preview' : path.slice(PREFIX.length);
  const cases = CASE_ACTIONS.includes(action);
  const pharmacy = cases || ['pharmacy-config', 'pharmacy-self', 'pharmacy-start', 'pharmacy-verify', 'pharmacy-signin', 'pharmacy-signout'].includes(action);
  const recovery = action === 'recover' || action === 'redeem';
  if ((pharmacy || recovery) && !isolatedPharmacyEnabled(env)) return fail(404, 'handoff-disabled');
  const db = env.CONSULTATION_DB;
  const openForm = async (row) => JSON.parse(await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash, row.ciphertext, true));
  if (request.method === 'GET') {
    if (directory) return json(200, { ok: true, pharmacies: isolatedPharmacyEnabled(env) ? await callbackDirectory(db) : [] });
    if (action === 'pharmacy-config') return json(200, { ok: true, fixtures: isolatedPharmacyEnabled(env) });
    if (action === 'pharmacy-self') return phoneAction(action, env, env.CONSULTATION_DB, null, request, now, end);
    if (action === 'pharmacy-terms' || action === 'pharmacy-cases') {
      return pharmacyCaseAction(action, env, request, null, now, caseExpiresAt, openForm, (row) => readAddenda(env, row.creation_hash));
    }
    if (action === 'config') {
      const requested = url.searchParams.get('lang');
      return json(200, { ok: true, definition: standaloneDefinition(LOCALES.includes(requested) ? requested : 'fr') });
    }
    return fail(404, 'not-found');
  }
  if (request.method !== 'POST' || directory) return fail(405, 'method-not-allowed');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== ORIGIN || (fetchSite && fetchSite !== 'same-origin')) return fail(403, 'origin-refused');
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail(400, 'request-invalid');
  const pharmacyWrite = ['pharmacy-start', 'pharmacy-verify', 'pharmacy-signin', 'pharmacy-signout'].includes(action);
  const caseWrite = cases && action !== 'pharmacy-terms' && action !== 'pharmacy-cases';
  if (!previewAction && !pharmacyWrite && !caseWrite && !recovery
      && !['session', 'requests', 'patient', 'revoke', 'replace', 'saved', 'followup', 'edit', 'delete',
        'addendum', 'archive', 'renew', 'preview-enable', 'preview-close'].includes(action)) return fail(404, 'not-found');
  const body = await readJson(request, 32 * 1024);
  if (previewAction) return previewRead(env, body, request, now);
  if (pharmacyWrite) return phoneAction(action, env, env.CONSULTATION_DB, body, request, now, end);
  if (caseWrite) return pharmacyCaseAction(action, env, request, body, now, caseExpiresAt, openForm, (row) => readAddenda(env, row.creation_hash));
  const owner = ownerCookie(request);
  if (action === 'session') {
    if (!record(body) || Object.keys(body).length) return fail(400, 'request-invalid');
    const token = owner ?? hex(crypto.getRandomValues(new Uint8Array(32)));
    // The owner cookie never silently outlives the 48-hour claim window, including in fixture
    // previews. Multi-clock tests advance an explicit clock instead of relying on the cookie.
    const maxAge = Math.ceil(Math.min(end - now, COOKIE_MAX_AGE_S * 1000) / 1000);
    return json(200, { ok: true }, {
      'set-cookie': COOKIE + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + maxAge,
    });
  }
  if (!owner) return fail(403, 'patient-access-required');
  if (action === 'requests') return create(owner, env, body, now, qrExpiresAt, draftExpiresAt, caseExpiresAt);
  const ownerHash = await sha256(owner);
  if (action === 'edit') return record(body) ? edit(ownerHash, env, body, now) : fail(400, 'request-invalid');
  if (action === 'delete') return record(body) ? remove(ownerHash, env, body, now) : fail(400, 'request-invalid');
  if (action === 'addendum') return record(body) ? addendum(ownerHash, env, body, now) : fail(400, 'request-invalid');
  if (action === 'archive') return record(body) ? archive(env, ownerHash, body, now) : fail(400, 'request-invalid');
  if (action === 'preview-enable') return record(body) ? previewEnable(env, ownerHash, body, now) : fail(400, 'request-invalid');
  if (action === 'preview-close') return record(body) ? previewClose(env, ownerHash, body, now) : fail(400, 'request-invalid');
  if (action === 'renew') return record(body)
    ? renew(owner, env, body, now, qrExpiresAt, draftExpiresAt, caseExpiresAt) : fail(400, 'request-invalid');
  if (action === 'saved') return record(body) && !Object.keys(body).length
    ? saved(db, env, ownerHash, now) : fail(400, 'request-invalid');
  if (action === 'redeem') return redeem(db, body, ownerHash, now);
  const byCase = action === 'followup'
    || (['recover', 'patient'].includes(action) && Object.hasOwn(body ?? {}, 'caseId'));
  const value = byCase ? body?.caseId : body?.ref;
  if (!record(body) || Object.keys(body).length !== 1 || typeof value !== 'string' || !TOKEN.test(value)) {
    return fail(400, 'request-invalid');
  }
  const hash = byCase ? value : await sha256(value);
  if (action === 'replace') return replace(db, env, value, hash, ownerHash, now);
  const row = await db.prepare(byCase
    ? 'SELECT * FROM consultation_handoffs WHERE creation_hash = ?'
    : 'SELECT * FROM consultation_handoffs WHERE ref_hash = ?').bind(hash).first();
  // Even cases that have expired or been revoked disclose their state only to the owner.
  if (!row?.ciphertext || !constantTimeEqual(row.owner_hash, ownerHash)) return fail(403, 'patient-access-required');
  if ((row.case_expires_at ?? row.draft_expires_at) <= now) return fail(410, 'expired');
  if (!byCase && (row.expires_at <= now || row.revoked)) return fail(410, row.revoked ? 'revoked' : 'expired');
  if (action === 'recover') return recover(db, row, await openForm(row), ownerHash, now, recoveryMinutes);
  if (action === 'patient' || action === 'followup') {
    const form = await openForm(row);
    const history = await db.prepare(`
      SELECT status AS state, updated_at AS updatedAt FROM consultation_status_history
      WHERE creation_hash = ? ORDER BY updated_at, status <> 'callback-requested', id
    `).bind(row.creation_hash).all();
    const activePreview = await db.prepare(`SELECT expires_at FROM consultation_preview_grants
      WHERE creation_hash = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
      ORDER BY expires_at DESC LIMIT 1`).bind(row.creation_hash, now).first();
    return json(200, { ok: true, caseId: row.creation_hash,
      status: { state: row.status, updatedAt: row.updated_at }, history: history.results, form,
      pharmacy: await receivedPharmacy(db, row.pharmacy_id),
      addenda: await readAddenda(env, row.creation_hash),
      qrExpiresAt: row.expires_at, availableUntil: row.case_expires_at ?? row.draft_expires_at,
      previewActive: Boolean(activePreview), previewExpiresAt: activePreview?.expires_at ?? null });
  }
  if (action !== 'revoke') return fail(404, 'not-found');
  const result = await db.prepare(`
    UPDATE consultation_handoffs SET revoked = 1, ref_ciphertext = NULL
    WHERE ref_hash = ? AND owner_hash = ? AND revoked = 0 AND expires_at > ?
  `).bind(hash, ownerHash, now).run();
  if (result.meta.changes) await closePreviewGrants(env, row.creation_hash, now);
  return result.meta.changes ? json(200, { ok: true, code: 'revoked' }) : fail(409, 'request-closed');
}
