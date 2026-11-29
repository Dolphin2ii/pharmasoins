import { qrMatrix } from '../../clinical/qr.mjs';
import { LOCALES, normalizeHandoff, record, standaloneDefinition } from '../../clinical/consultation/handoff-definition.mjs';
import { constantTimeEqual, hex, json, readJson, sha256 } from './util.mjs';
import { isolatedPharmacyEnabled, phoneAction, purgePharmacySessions } from './consultation-phone.mjs';
import { CASE_ACTIONS, callbackDirectory, pharmacyCaseAction } from './consultation-cases.mjs';
import { currentTerms } from './terms.mjs';

const ORIGIN = 'https://pharmasoins.ca';
const PREFIX = '/relay/v1/handoff/';
const COOKIE = '__Host-ps_consultation_owner';
const TTL_MS = 30 * 60 * 1000;
const TOKEN = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const fail = (status, code) => json(status, { ok: false, code, form: null });

export function consultationRoute(url, path) {
  return path.startsWith(PREFIX)
    || (path === '/relay/v1/directory' && url.searchParams.get('purpose') === 'consultation-callback');
}

function cutoff(env) {
  const value = env.CONSULTATION_EXPIRES_AT;
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) ? Date.parse(value) : NaN;
}

export async function purgeConsultations(env, now = Date.now()) {
  if (!env.CONSULTATION_DB) return;
  await env.CONSULTATION_DB.prepare('DELETE FROM consultation_handoffs WHERE expires_at <= ?').bind(now).run();
  if (isolatedPharmacyEnabled(env)) await purgePharmacySessions(env.CONSULTATION_DB, now);
}

function draw(ref) {
  // A fragment is used to keep the opaque reference out of server access logs and referrers.
  const url = ORIGIN + '/remise#r=' + ref;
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

async function create(owner, env, body, now, end) {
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
  const expiresAt = Math.min(end, now + TTL_MS);
  const receipt = draw(ref);
  const db = env.CONSULTATION_DB;
  const ciphertext = await crypt(env.CONSULTATION_ENCRYPTION_KEY, creationHash, serialized);
  const refCiphertext = await crypt(env.CONSULTATION_ENCRYPTION_KEY, creationHash + ':ref', ref);
  const termsHash = callbackPharmacy ? (await currentTerms()).hash : null;
  const written = await db.prepare(`
    INSERT INTO consultation_handoffs (ref_hash, creation_hash, owner_hash, payload_mac, ciphertext,
      expires_at, updated_at, pharmacy_id, status, callback_requested, ref_ciphertext)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE (SELECT count(*) FROM consultation_handoffs WHERE expires_at > ?) < 100
      AND (? IS NULL OR EXISTS (
        SELECT 1 FROM consultation_pharmacies WHERE id = ? AND callbacks = 1 AND terms_hash = ?
      ))
    ON CONFLICT(creation_hash) DO NOTHING
  `).bind(refHash, creationHash, ownerHash, payloadMac, ciphertext, expiresAt, now, callbackPharmacy ?? null,
    callbackPharmacy ? 'received' : 'prepared', Number(Boolean(callbackPharmacy)), refCiphertext, now,
    callbackPharmacy ?? null, callbackPharmacy ?? null, termsHash).run();
  const saved = await db.prepare('SELECT * FROM consultation_handoffs WHERE creation_hash = ?').bind(creationHash).first();
  if (!saved) return callbackPharmacy ? fail(409, 'callback-unavailable') : fail(429, 'rate-limited');
  if (!constantTimeEqual(saved.owner_hash, ownerHash) || saved.ref_hash !== refHash || !constantTimeEqual(saved.payload_mac, payloadMac)
      || saved.revoked || saved.expires_at <= now) return fail(409, 'request-closed');
  return json(written.meta.changes ? 201 : 200, { ok: true, ref, expiresAt: saved.expires_at, ...receipt });
}

async function replace(db, env, previous, previousHash, ownerHash, now) {
  const derive = await signer(env);
  const ref = await derive('replace', previous);
  const nextHash = await sha256(ref);
  const receipt = draw(ref);
  const current = await db.prepare(`
    SELECT creation_hash FROM consultation_handoffs WHERE ref_hash = ? AND owner_hash = ?
      AND revoked = 0 AND expires_at > ?
  `).bind(previousHash, ownerHash, now).first();
  const refCiphertext = current
    ? await crypt(env.CONSULTATION_ENCRYPTION_KEY, current.creation_hash + ':ref', ref)
    : null;
  const changed = await db.prepare(`
    UPDATE consultation_handoffs SET ref_hash = ?, prior_ref_hash = ref_hash,
      ref_ciphertext = ?, recovery_hash = NULL, recovery_until = NULL
    WHERE ref_hash = ? AND owner_hash = ? AND revoked = 0 AND expires_at > ?
  `).bind(nextHash, refCiphertext, previousHash, ownerHash, now).run();
  if (changed.meta.changes) return json(201, { ok: true, ref, ...receipt });
  // A lost response leaves the old code unreadable. Only the same owner can repeat the last change.
  const previousChange = await db.prepare(`
    SELECT 1 FROM consultation_handoffs
    WHERE ref_hash = ? AND prior_ref_hash = ? AND owner_hash = ? AND revoked = 0 AND expires_at > ?
  `).bind(nextHash, previousHash, ownerHash, now).first();
  return previousChange ? json(200, { ok: true, ref, ...receipt }) : fail(403, 'patient-access-required');
}

async function saved(db, env, ownerHash, now) {
  const rows = await db.prepare(`
    SELECT creation_hash, status, updated_at, expires_at, ref_ciphertext FROM consultation_handoffs
    WHERE owner_hash = ? AND revoked = 0 AND expires_at > ? AND ref_ciphertext IS NOT NULL ORDER BY updated_at DESC
  `).bind(ownerHash, now).all();
  const requests = await Promise.all(rows.results.map(async (row) => ({
    ref: await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash + ':ref', row.ref_ciphertext, true),
    state: row.status, updatedAt: row.updated_at, expiresAt: row.expires_at,
  })));
  return json(200, { ok: true, requests });
}

async function redeem(db, body, ownerHash, now) {
  if (!record(body) || Object.keys(body).length !== 1
      || typeof body.proof !== 'string' || !TOKEN.test(body.proof)) return fail(400, 'request-invalid');
  const changed = await db.prepare(`
    UPDATE consultation_handoffs SET owner_hash = ?, recovery_hash = NULL, recovery_until = NULL
    WHERE recovery_hash = ? AND recovery_until > ? AND expires_at > ? AND revoked = 0
    RETURNING creation_hash
  `).bind(ownerHash, await sha256(body.proof), now, now).first();
  return changed ? json(200, { ok: true }) : fail(410, 'recovery-unavailable');
}

async function recover(db, row, form, ownerHash, now) {
  if (!/^[^@]+@[^@]+\.(?:example|invalid|test)$/i.test(form.identity.email ?? '')) {
    return fail(409, 'fixture-email-required');
  }
  const proof = hex(crypto.getRandomValues(new Uint8Array(32)));
  const changed = await db.prepare(`
    UPDATE consultation_handoffs SET recovery_hash = ?, recovery_until = ?
    WHERE ref_hash = ? AND owner_hash = ? AND revoked = 0 AND expires_at > ?
  `).bind(await sha256(proof), Math.min(row.expires_at, now + 15 * 60_000), row.ref_hash, ownerHash, now).run();
  return changed.meta.changes ? json(200, { ok: true, proof }) : fail(409, 'recovery-unavailable');
}

export async function handleConsultation(request, env, url, path) {
  const now = Date.now();
  const end = cutoff(env);
  if (!scope(env) || url.origin !== ORIGIN || now >= end || !Number.isFinite(end)
      || end - now > 7 * 24 * 60 * 60_000) return fail(404, 'handoff-disabled');

  const directory = path === '/relay/v1/directory';
  const action = path.slice(PREFIX.length);
  const cases = CASE_ACTIONS.includes(action);
  const pharmacy = cases || ['pharmacy-config', 'pharmacy-self', 'pharmacy-start', 'pharmacy-verify', 'pharmacy-signout'].includes(action);
  const recovery = action === 'recover' || action === 'redeem';
  if ((pharmacy || recovery) && !isolatedPharmacyEnabled(env)) return fail(404, 'handoff-disabled');
  const db = env.CONSULTATION_DB;
  const openForm = async (row) => JSON.parse(await crypt(env.CONSULTATION_ENCRYPTION_KEY, row.creation_hash, row.ciphertext, true));
  if (request.method === 'GET') {
    if (directory) return json(200, { ok: true, pharmacies: isolatedPharmacyEnabled(env) ? await callbackDirectory(db) : [] });
    if (action === 'pharmacy-config') return json(200, { ok: true });
    if (action === 'pharmacy-self') return phoneAction(action, env.CONSULTATION_DB, null, request, now, end);
    if (action === 'pharmacy-terms' || action === 'pharmacy-cases') {
      return pharmacyCaseAction(action, env, request, null, now, openForm);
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
  const pharmacyWrite = ['pharmacy-start', 'pharmacy-verify', 'pharmacy-signout'].includes(action);
  const caseWrite = cases && action !== 'pharmacy-terms' && action !== 'pharmacy-cases';
  if (!pharmacyWrite && !caseWrite && !recovery
      && !['session', 'requests', 'patient', 'revoke', 'replace', 'saved'].includes(action)) return fail(404, 'not-found');
  const body = await readJson(request, 32 * 1024);
  if (pharmacyWrite) return phoneAction(action, env.CONSULTATION_DB, body, request, now, end);
  if (caseWrite) return pharmacyCaseAction(action, env, request, body, now, openForm);
  const owner = ownerCookie(request);
  if (action === 'session') {
    if (!record(body) || Object.keys(body).length) return fail(400, 'request-invalid');
    const token = owner ?? hex(crypto.getRandomValues(new Uint8Array(32)));
    const maxAge = Math.ceil(Math.min(end - now, 2 * TTL_MS) / 1000);
    return json(200, { ok: true }, {
      'set-cookie': COOKIE + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + maxAge,
    });
  }
  if (!owner) return fail(403, 'patient-access-required');
  if (action === 'requests') return create(owner, env, body, now, end);
  const ownerHash = await sha256(owner);
  if (action === 'saved') return record(body) && !Object.keys(body).length
    ? saved(db, env, ownerHash, now) : fail(400, 'request-invalid');
  if (action === 'redeem') return redeem(db, body, ownerHash, now);
  if (!record(body) || Object.keys(body).length !== 1 || typeof body.ref !== 'string' || !TOKEN.test(body.ref)) {
    return fail(400, 'request-invalid');
  }
  const hash = await sha256(body.ref);
  if (action === 'replace') return replace(db, env, body.ref, hash, ownerHash, now);
  const row = await db.prepare('SELECT * FROM consultation_handoffs WHERE ref_hash = ?').bind(hash).first();
  // Even cases that have expired or been revoked disclose their state only to the owner.
  if (!row || !constantTimeEqual(row.owner_hash, ownerHash)) return fail(403, 'patient-access-required');
  if (row.expires_at <= now || row.revoked) return fail(410, row.revoked ? 'revoked' : 'expired');
  if (action === 'recover') return recover(db, row, await openForm(row), ownerHash, now);
  if (action === 'patient') {
    const form = await openForm(row);
    const history = await db.prepare(`
      SELECT status AS state, updated_at AS updatedAt FROM consultation_status_history
      WHERE creation_hash = ? ORDER BY id
    `).bind(row.creation_hash).all();
    return json(200, { ok: true, status: { state: row.status, updatedAt: row.updated_at }, history: history.results, form });
  }
  const result = await db.prepare(`
    UPDATE consultation_handoffs SET revoked = 1, ciphertext = NULL,
      ref_ciphertext = NULL, recovery_hash = NULL, recovery_until = NULL
    WHERE ref_hash = ? AND owner_hash = ? AND revoked = 0 AND expires_at > ?
  `).bind(hash, ownerHash, now).run();
  return result.meta.changes ? json(200, { ok: true, code: 'revoked' }) : fail(409, 'request-closed');
}
