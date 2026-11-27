// D1 authority for the central relay. D1 is the single canonical place for pharmacy identity,
// registration decisions, connector credentials, key approval/retirement and revocation. The
// per-pharmacy Durable Object is the single canonical place for envelope state; the D1 request index
// is routing only. Every multi-write operation uses db.batch(), which D1 documents as an atomic
// transaction, plus guarded conditional statements so a concurrent revoke/replace cannot be
// overwritten by a stale preflight.
import { keyIdFor, publicJwk } from '../../clinical/shared/envelope.mjs';
import { normalizePhone } from '../../clinical/shared/phone.mjs';
import {
  CONNECTOR_INTENTS, approvalBlockers, activationBlockers, keyApprovalBlockers,
  compareClaimToEvidence, establishmentMismatches,
} from '../../relay/registration-core.mjs';
import { sha256, constantTimeEqual } from './util.mjs';

const normalizeName = (value) => String(value ?? '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const KEY_SUBQUERY = `
  (SELECT json_object('keyId', k.key_id, 'jwk', json(k.public_jwk), 'publishedAt', k.published_at)
   FROM relay_connector_keys k JOIN relay_connectors c ON c.id = k.connector_id
   WHERE c.pharmacy_id = p.id AND c.revoked_at IS NULL AND k.retired_at IS NULL
     AND k.approved_at IS NOT NULL
   ORDER BY k.approved_at DESC LIMIT 1)`;

function pharmacyView(row) {
  if (!row) return null;
  let key = null;
  if (row.live_key_json) {
    try {
      const parsed = JSON.parse(row.live_key_json);
      key = { keyId: parsed.keyId, jwk: parsed.jwk, publishedAt: parsed.publishedAt };
    } catch { key = null; }
  }
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    city: row.city,
    postalCode: row.postal_code,
    phone: row.phone,
    timezone: row.timezone,
    staffOrigin: row.staff_origin || '',
    published: row.published !== 0,
    active: row.active === 1,
    verifiedAt: row.verified_at,
    updatedAt: row.updated_at,
    key,
  };
}

function registrationView(row) {
  if (!row) return null;
  return {
    reference: row.reference,
    status: row.status,
    phone: row.phone,
    facilityId: row.facility_id || null,
    pharmacyId: row.pharmacy_id || null,
    claim: JSON.parse(row.claim_json),
    evidence: row.evidence_json ? JSON.parse(row.evidence_json) : null,
    decision: row.decision_json ? JSON.parse(row.decision_json) : null,
    mismatches: JSON.parse(row.mismatches_json || '[]'),
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
    phoneControl: row.phone_control ?? 'unverified',
    phoneVerifiedAt: row.phone_verified_at ?? null,
    geo: row.geo_json ? JSON.parse(row.geo_json) : null,
    termsVersion: row.terms_version || '',
    termsHash: row.terms_hash || '',
    termsStatus: row.terms_status || 'missing',
  };
}

export async function listPharmacies(db) {
  const rows = await db.prepare(`SELECT p.*, ${KEY_SUBQUERY} AS live_key_json FROM relay_pharmacies p ORDER BY p.name`).all();
  return (rows.results ?? []).map(pharmacyView);
}

export async function getPharmacy(db, id) {
  const row = await db.prepare(`SELECT p.*, ${KEY_SUBQUERY} AS live_key_json FROM relay_pharmacies p WHERE p.id = ?`).bind(String(id)).first();
  return pharmacyView(row);
}

export async function findPharmaciesByPhone(db, phone) {
  const rows = await db.prepare(`SELECT p.*, ${KEY_SUBQUERY} AS live_key_json FROM relay_pharmacies p WHERE p.phone = ? ORDER BY p.name`).bind(String(phone)).all();
  return (rows.results ?? []).map(pharmacyView);
}

export async function currentKeyBinding(db, pharmacyId) {
  const row = await db.prepare(`
    SELECT k.connector_id, k.key_id, k.public_jwk
    FROM relay_connector_keys k JOIN relay_connectors c ON c.id = k.connector_id
    WHERE c.pharmacy_id = ? AND c.revoked_at IS NULL AND k.retired_at IS NULL AND k.approved_at IS NOT NULL
    ORDER BY k.approved_at DESC LIMIT 1
  `).bind(String(pharmacyId)).first();
  return row ? { connectorId: row.connector_id, keyId: row.key_id, publicJwk: JSON.parse(row.public_jwk) } : null;
}

export async function connectorActive(db, connectorId) {
  return db.prepare('SELECT id, pharmacy_id, secret_hash FROM relay_connectors WHERE id = ? AND revoked_at IS NULL')
    .bind(String(connectorId)).first();
}

export async function authenticateConnector(env, request) {
  const header = String(request.headers.get('authorization') ?? '');
  const match = /^Bearer ([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_-]{16,128})$/.exec(header);
  if (!match) return null;
  const secretHash = await sha256(match[2]);
  const row = await env.DB.prepare(`
    SELECT c.id, c.pharmacy_id, c.secret_hash, c.revoked_at, c.last_seen_at, p.published
    FROM relay_connectors c JOIN relay_pharmacies p ON p.id = c.pharmacy_id
    WHERE c.secret_hash = ?
  `).bind(secretHash).first();
  if (!row || row.id !== match[1] || row.revoked_at) return null;
  // A revoked credential cannot record activity. Touch at most once a minute to keep authoritative
  // checks cheap without turning every poll into a write.
  const at = new Date().toISOString();
  if (!row.last_seen_at || Date.parse(row.last_seen_at) < Date.now() - 60_000) {
    try {
      await env.DB.prepare('UPDATE relay_connectors SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL')
        .bind(at, row.id).run();
    } catch { /* status only; never delays a valid request */ }
  }
  return { id: row.id, pharmacyId: row.pharmacy_id, secretHash: row.secret_hash };
}

export async function verifyOperator(env, request) {
  const expected = String(env.OPERATOR_TOKEN ?? '');
  if (expected.length < 32) return false;
  const header = String(request.headers.get('authorization') ?? '');
  if (!header.startsWith('Bearer ')) return false;
  const supplied = header.slice(7);
  if (supplied.length < 32) return false;
  return constantTimeEqual(await sha256(supplied), await sha256(expected));
}

export async function upsertPharmacy(db, {
  id, name, address = '', city = '', postalCode = '', phone, timezone = 'America/Toronto', at = new Date().toISOString(),
}) {
  const existing = await getPharmacy(db, id);
  if (existing?.verifiedAt && (
    normalizeName(existing.name) !== normalizeName(name)
    || normalizeName(existing.address) !== normalizeName(address)
    || normalizeName(existing.city) !== normalizeName(city)
    || normalizeName(existing.postalCode) !== normalizeName(postalCode)
    || normalizePhone(existing.phone) !== normalizePhone(phone)
  )) throw new Error('pharmacy-identity-review-required');
  await db.prepare(`
    INSERT INTO relay_pharmacies (id, name, address, city, postal_code, phone, timezone, active, verified_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, address = excluded.address, city = excluded.city,
      postal_code = excluded.postal_code, phone = excluded.phone, timezone = excluded.timezone,
      updated_at = excluded.updated_at
  `).bind(id, name, address, city, postalCode, phone, timezone, at, at).run();
  return getPharmacy(db, id);
}

export async function operatorUpdateIdentity(db, { id, name, address, city, postalCode, phone, at = new Date().toISOString() }) {
  const existing = await getPharmacy(db, id);
  if (!existing) throw new Error('pharmacy-not-found');
  await db.prepare(`UPDATE relay_pharmacies SET name = ?, address = ?, city = ?, postal_code = ?, phone = ?, updated_at = ? WHERE id = ?`)
    .bind(name, address, city, postalCode, phone, at, id).run();
  return getPharmacy(db, id);
}

export async function updatePublicProfile(db, { pharmacyId, name, address, city, postalCode, phone, timezone, at = new Date().toISOString() }) {
  const current = await getPharmacy(db, pharmacyId);
  if (!current) return { ok: false, code: 'pharmacy-unavailable' };
  if (current.verifiedAt && (
    normalizeName(current.name) !== normalizeName(name)
    || normalizeName(current.address) !== normalizeName(address)
    || normalizeName(current.city) !== normalizeName(city)
    || normalizeName(current.postalCode) !== normalizeName(postalCode)
    || normalizePhone(current.phone) !== normalizePhone(phone)
  )) return { ok: false, code: 'profile-identity-review-required' };
  const result = await db.prepare(`
    UPDATE relay_pharmacies SET name = ?, address = ?, city = ?, postal_code = ?, phone = ?, timezone = ?, updated_at = ?
    WHERE id = ? AND (verified_at IS NULL OR (
      name = ? AND address = ? AND city = ? AND postal_code = ? AND phone = ?
    ))
  `).bind(name, address, city, postalCode, phone, timezone, at, pharmacyId, current.name, current.address, current.city, current.postalCode, current.phone).run();
  return Number(result.meta?.changes ?? 0) === 1 ? { ok: true } : { ok: false, code: 'profile-identity-review-required' };
}

export async function setPublished(db, { pharmacyId, published, at = new Date().toISOString() }) {
  const result = await db.prepare('UPDATE relay_pharmacies SET published = ?, updated_at = ? WHERE id = ?')
    .bind(published ? 1 : 0, at, pharmacyId).run();
  return Number(result.meta?.changes ?? 0) === 1 ? { ok: true, published: Boolean(published) } : { ok: false, code: 'pharmacy-unavailable' };
}

export async function setStaffOrigin(db, { pharmacyId, origin, at = new Date().toISOString() }) {
  const pharmacy = await getPharmacy(db, pharmacyId);
  if (!pharmacy) return { ok: false, code: 'pharmacy-unavailable' };
  if (origin) {
    const hostname = new URL(origin).hostname;
    const others = await db.prepare("SELECT id, staff_origin FROM relay_pharmacies WHERE staff_origin != '' AND id != ?").bind(pharmacyId).all();
    const clash = (others.results ?? []).some((row) => {
      try { return new URL(row.staff_origin).hostname === hostname; } catch { return false; }
    });
    if (clash) return { ok: false, code: 'staff-origin-assigned' };
  }
  await db.prepare('UPDATE relay_pharmacies SET staff_origin = ?, updated_at = ? WHERE id = ?').bind(origin, at, pharmacyId).run();
  return { ok: true, pharmacy: await getPharmacy(db, pharmacyId) };
}

export async function createEnrollment(db, { id, pharmacyId, tokenHash, expiresAt, createdBy = '', at = new Date().toISOString() }) {
  await db.prepare(`INSERT INTO relay_enrollments (id, pharmacy_id, token_hash, created_by, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(id, pharmacyId, tokenHash, createdBy, at, expiresAt).run();
}

export async function consumeEnrollment(db, tokenHash, at = new Date().toISOString()) {
  const row = await db.prepare('SELECT * FROM relay_enrollments WHERE token_hash = ?').bind(tokenHash).first();
  if (!row || row.used_at || row.revoked_at || Date.parse(row.expires_at) <= Date.parse(at)) return null;
  const changed = await db.prepare('UPDATE relay_enrollments SET used_at = ? WHERE id = ? AND used_at IS NULL')
    .bind(at, row.id).run();
  return Number(changed.meta?.changes ?? 0) === 1 ? row : null;
}

export async function enrollConnector(db, { connectorId, pharmacyId, secretHash, keyId, jwk, at = new Date().toISOString() }) {
  await db.batch([
    db.prepare('INSERT INTO relay_connectors (id, pharmacy_id, secret_hash, created_at) VALUES (?, ?, ?, ?)')
      .bind(connectorId, pharmacyId, secretHash, at),
    db.prepare(`INSERT INTO relay_connector_keys (connector_id, key_id, public_jwk, published_at)
      VALUES (?, ?, ?, ?)`).bind(connectorId, keyId, JSON.stringify(publicJwk(jwk)), at),
    db.prepare('INSERT INTO relay_events (id, at, kind, pharmacy_id, meta_json) VALUES (?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), at, 'connector-enrolled', pharmacyId, JSON.stringify({ connectorId, keyId })),
  ]);
}

export async function publishKey(db, { connectorId, keyId, jwk, at = new Date().toISOString() }) {
  const normalized = publicJwk(jwk);
  const existing = await db.prepare('SELECT approved_at, retired_at FROM relay_connector_keys WHERE connector_id = ? AND key_id = ?')
    .bind(connectorId, keyId).first();
  const approvedAt = existing && existing.retired_at === null ? existing.approved_at : null;
  try {
    const inserted = await db.prepare(`
      INSERT INTO relay_connector_keys (connector_id, key_id, public_jwk, published_at, approved_at)
      SELECT ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM relay_connectors WHERE id = ? AND revoked_at IS NULL)
      ON CONFLICT(connector_id, key_id) DO UPDATE SET public_jwk = excluded.public_jwk,
        published_at = excluded.published_at,
        approved_at = CASE WHEN relay_connector_keys.retired_at IS NULL THEN relay_connector_keys.approved_at ELSE NULL END,
        retired_at = NULL
    `).bind(connectorId, keyId, JSON.stringify(normalized), at, approvedAt, connectorId).run();
    if (Number(inserted.meta?.changes ?? 0) !== 1) return null;
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) throw new Error('duplicate-connector-key');
    throw error;
  }
  const row = await db.prepare('SELECT approved_at FROM relay_connector_keys WHERE connector_id = ? AND key_id = ?')
    .bind(connectorId, keyId).first();
  if (!row) return null;
  return { keyId, publicJwk: normalized, publishedAt: at, approved: Boolean(row.approved_at) };
}

export async function revokeConnector(db, { connectorId, at = new Date().toISOString() }) {
  const connector = await db.prepare('SELECT id, pharmacy_id FROM relay_connectors WHERE id = ?').bind(connectorId).first();
  if (!connector) return false;
  const results = await db.batch([
    db.prepare('UPDATE relay_connectors SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(at, connectorId),
    db.prepare('UPDATE relay_connector_keys SET retired_at = ? WHERE connector_id = ? AND retired_at IS NULL').bind(at, connectorId),
  ]);
  return Number(results[0]?.meta?.changes ?? 0) === 1;
}

async function hasEverApprovedKey(db, pharmacyId) {
  const row = await db.prepare(`
    SELECT 1 AS present FROM relay_connector_keys k JOIN relay_connectors c ON c.id = k.connector_id
    WHERE c.pharmacy_id = ? AND k.approved_at IS NOT NULL LIMIT 1
  `).bind(pharmacyId).first();
  return Boolean(row);
}

export async function getPendingKey(db, connectorId, keyId) {
  const row = await db.prepare(`SELECT connector_id, key_id, public_jwk, published_at
    FROM relay_connector_keys WHERE connector_id = ? AND key_id = ? AND approved_at IS NULL AND retired_at IS NULL`)
    .bind(connectorId, keyId).first();
  return row ? { connectorId: row.connector_id, keyId: row.key_id, publicJwk: JSON.parse(row.public_jwk), publishedAt: row.published_at } : null;
}

export async function approveKey(db, { connectorId, keyId, reference, approvedBy = '', at = new Date().toISOString() }) {
  const connector = await db.prepare('SELECT * FROM relay_connectors WHERE id = ?').bind(connectorId).first();
  if (!connector || connector.revoked_at) return { ok: false, code: 'connector-unavailable' };
  const key = await db.prepare('SELECT * FROM relay_connector_keys WHERE connector_id = ? AND key_id = ? AND retired_at IS NULL')
    .bind(connectorId, keyId).first();
  if (!key) return { ok: false, code: 'connector-key-not-found' };
  const pharmacy = await getPharmacy(db, connector.pharmacy_id);
  const registration = await getRegistration(db, reference);
  if (!pharmacy || !registration) return { ok: false, code: 'registration-not-found' };
  const blocker = keyApprovalBlockers({
    registration, pharmacy, connector, keyId, approvedKeyExists: await hasEverApprovedKey(db, pharmacy.id),
  })[0];
  if (blocker) return { ok: false, code: blocker };
  const approvedDecision = JSON.stringify({
    ...(registration.decision ?? {}), consumedAt: at, consumedConnectorId: connectorId, consumedKeyId: keyId,
  });
  const results = await db.batch([
    db.prepare(`UPDATE relay_connector_keys SET approved_at = ?
      WHERE connector_id = ? AND key_id = ? AND retired_at IS NULL AND approved_at IS NULL
        AND EXISTS (SELECT 1 FROM relay_connectors WHERE id = ? AND revoked_at IS NULL)
        AND EXISTS (SELECT 1 FROM relay_registrations WHERE reference = ? AND status = 'approved'
          AND json_extract(decision_json, '$.consumedAt') IS NULL)`)
      .bind(at, connectorId, keyId, connectorId, reference),
    db.prepare(`UPDATE relay_connector_keys SET retired_at = ?
      WHERE retired_at IS NULL AND approved_at IS NOT NULL AND NOT (connector_id = ? AND key_id = ?)
        AND connector_id IN (SELECT id FROM relay_connectors WHERE pharmacy_id = ?)
        AND EXISTS (SELECT 1 FROM relay_connector_keys WHERE connector_id = ? AND key_id = ? AND approved_at = ?)`)
      .bind(at, connectorId, keyId, pharmacy.id, connectorId, keyId, at),
    db.prepare(`UPDATE relay_connectors SET revoked_at = ?
      WHERE pharmacy_id = ? AND id != ? AND revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM relay_connector_keys WHERE connector_id = ? AND key_id = ? AND approved_at = ?)`)
      .bind(at, pharmacy.id, connectorId, connectorId, keyId, at),
    db.prepare(`UPDATE relay_registrations SET decision_json = ?, updated_at = ?
      WHERE reference = ? AND status = 'approved' AND json_extract(decision_json, '$.consumedAt') IS NULL
        AND EXISTS (SELECT 1 FROM relay_connector_keys WHERE connector_id = ? AND key_id = ? AND approved_at = ?)`)
      .bind(approvedDecision, at, reference, connectorId, keyId, at),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) return { ok: false, code: 'connector-key-approval-failed' };
  await addEvent(db, {
    kind: 'connector-key-approved', pharmacyId: pharmacy.id,
    meta: { connectorId, keyId, reference, approvedBy }, at,
  });
  return { ok: true, keyId, approvedAt: at, reference };
}

export async function activationBinding(db, { pharmacyId, reference }) {
  const registration = reference ? await getRegistration(db, reference) : null;
  const pharmacy = await getPharmacy(db, pharmacyId);
  if (!registration || !pharmacy) return { ok: false, blockers: ['registration-approval-required'], binding: null };
  const blockers = [...activationBlockers(registration, pharmacy)];
  const decision = registration.decision ?? {};
  if (!decision.consumedAt || !decision.consumedConnectorId || !decision.consumedKeyId) blockers.push('registration-key-approval-required');
  if (!CONNECTOR_INTENTS.includes(decision.connectorIntent)) blockers.push('connector-intent-invalid');
  const live = await currentKeyBinding(db, pharmacyId);
  if (!live) blockers.push('connector-key-required');
  if (live) {
    if (decision.consumedKeyId !== live.keyId) blockers.push('connector-key-approval-mismatch');
    if (decision.consumedConnectorId !== live.connectorId) blockers.push('connector-approval-mismatch');
    const derived = await keyIdFor(live.publicJwk).catch(() => null);
    if (derived !== live.keyId) blockers.push('connector-key-fingerprint-mismatch');
  }
  return { ok: blockers.length === 0, blockers, binding: blockers.length === 0 ? live : null };
}

export async function activateVerified(db, { pharmacyId, reference, expected, at = new Date().toISOString() }) {
  const registration = reference ? await getRegistration(db, reference) : null;
  const pharmacy = await getPharmacy(db, pharmacyId);
  if (!registration || !pharmacy) return { ok: false, blockers: ['registration-approval-required'] };
  const preflight = await activationBinding(db, { pharmacyId, reference });
  if (!preflight.ok) return { ok: false, blockers: preflight.blockers };
  if (expected && (expected.connectorId !== preflight.binding.connectorId
    || expected.keyId !== preflight.binding.keyId
    || JSON.stringify(expected.publicJwk) !== JSON.stringify(preflight.binding.publicJwk))) {
    return { ok: false, blockers: ['connector-key-fingerprint-mismatch'] };
  }
  const evidence = registration.evidence?.establishment ?? {};
  const results = await db.batch([
    db.prepare(`UPDATE relay_pharmacies SET active = 1, verified_at = ?, updated_at = ?
      WHERE id = ? AND name = ? AND address = ? AND city = ? AND postal_code = ? AND phone = ?
        AND EXISTS (SELECT 1 FROM relay_registrations WHERE reference = ? AND status = 'approved'
          AND pharmacy_id = ? AND json_extract(decision_json, '$.consumedConnectorId') = ?
          AND json_extract(decision_json, '$.consumedKeyId') = ?)
        AND EXISTS (SELECT 1 FROM relay_connectors c JOIN relay_connector_keys k ON k.connector_id = c.id
          WHERE c.id = ? AND c.pharmacy_id = ? AND c.revoked_at IS NULL
            AND k.key_id = ? AND k.retired_at IS NULL AND k.approved_at IS NOT NULL)`)
      .bind(at, at, pharmacyId, evidence.name, evidence.address, evidence.city, evidence.postalCode ?? '', evidence.phone,
        reference, pharmacyId, preflight.binding.connectorId, preflight.binding.keyId,
        preflight.binding.connectorId, pharmacyId, preflight.binding.keyId),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) return { ok: false, blockers: ['activation-guarded-refusal'] };
  await addEvent(db, {
    kind: 'pharmacy-activated', pharmacyId,
    meta: { reference, connectorId: preflight.binding.connectorId, keyId: preflight.binding.keyId }, at,
  });
  return { ok: true, blockers: [], pharmacy: await getPharmacy(db, pharmacyId) };
}

export async function deactivatePharmacy(db, { pharmacyId, at = new Date().toISOString() }) {
  const result = await db.prepare('UPDATE relay_pharmacies SET active = 0, verified_at = NULL, updated_at = ? WHERE id = ?')
    .bind(at, pharmacyId).run();
  return Number(result.meta?.changes ?? 0) === 1;
}

export async function getRegistration(db, reference) {
  const row = await db.prepare('SELECT * FROM relay_registrations WHERE reference = ?').bind(String(reference)).first();
  return registrationView(row);
}

export async function listRegistrations(db, status = null, limit = 100) {
  const rows = status
    ? await db.prepare('SELECT * FROM relay_registrations WHERE status = ? ORDER BY submitted_at DESC LIMIT ?').bind(status, limit).all()
    : await db.prepare('SELECT * FROM relay_registrations ORDER BY submitted_at DESC LIMIT ?').bind(limit).all();
  return (rows.results ?? []).map(registrationView);
}

export async function findPendingRegistrationByPhone(db, phone) {
  const row = await db.prepare("SELECT * FROM relay_registrations WHERE phone = ? AND status = 'pending' ORDER BY submitted_at DESC LIMIT 1")
    .bind(String(phone)).first();
  return registrationView(row);
}

export async function createRegistration(db, { reference, claim, terms, geo = null, at = new Date().toISOString() }) {
  const acceptanceId = crypto.randomUUID();
  try {
    await db.batch([
      db.prepare(`INSERT INTO relay_registrations
        (reference, status, phone, facility_id, pharmacy_id, claim_json, submitted_at, updated_at,
         phone_control, terms_version, terms_hash, terms_status)
        VALUES (?, 'pending', ?, ?, '', ?, ?, ?, 'unverified', ?, ?, ?)`)
        .bind(reference, claim.phone, claim.facilityId ?? '', JSON.stringify(claim), at, at,
          terms.termsVersion, terms.termsHash, terms.termsStatus),
      db.prepare(`INSERT INTO relay_terms_acceptances
        (id, reference, pharmacy_id, terms_version, terms_hash, terms_status, representative,
         declared_authority, fallback_acknowledged, accepted_at, request_meta_json)
        VALUES (?, ?, '', ?, ?, ?, ?, ?, 1, ?, ?)`)
        .bind(acceptanceId, reference, terms.termsVersion, terms.termsHash, terms.termsStatus,
          terms.representative, terms.declaredAuthority, at, JSON.stringify({ geoCaptured: Boolean(geo) })),
      db.prepare('INSERT INTO relay_events (id, at, kind, meta_json) VALUES (?, ?, ?, ?)')
        .bind(crypto.randomUUID(), at, 'registration-requested', JSON.stringify({ reference, termsVersion: terms.termsVersion })),
    ]);
    return getRegistration(db, reference);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) throw new Error('registration-duplicate');
    throw error;
  }
}

export async function reviewRegistration(db, { reference, evidence, mismatches = [], at = new Date().toISOString() }) {
  const results = await db.batch([
    db.prepare(`UPDATE relay_registrations SET evidence_json = ?, mismatches_json = ?, facility_id = ?, updated_at = ?
      WHERE reference = ? AND status = 'pending'`)
      .bind(JSON.stringify(evidence), JSON.stringify(mismatches), evidence.establishment.facilityId, at, reference),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) return null;
  await addEvent(db, { kind: 'registration-reviewed', meta: { reference, mismatches }, at });
  return getRegistration(db, reference);
}

export async function approveRegistration(db, { reference, pharmacyId, decision, expectedKey, reason = '', at = new Date().toISOString() }) {
  const registration = await getRegistration(db, reference);
  const pharmacy = await getPharmacy(db, pharmacyId);
  if (!registration) return { ok: false, code: 'registration-not-found' };
  if (registration.status !== 'pending') return { ok: false, code: 'registration-not-pending' };
  if (!registration.evidence) return { ok: false, code: 'registration-review-required' };
  const blockers = [...approvalBlockers(registration, decision, pharmacy)];
  const connector = decision?.connectorId
    ? await db.prepare('SELECT * FROM relay_connectors WHERE id = ?').bind(decision.connectorId).first() : null;
  if (!connector || connector.pharmacy_id !== pharmacyId) blockers.push('connector-pharmacy-mismatch');
  const pendingKey = connector && decision?.keyId ? await getPendingKey(db, connector.id, decision.keyId) : null;
  if (!pendingKey) blockers.push('connector-key-not-found');
  if (pendingKey) {
    const evidenceMatches = expectedKey
      && expectedKey.connectorId === connector.id
      && expectedKey.keyId === pendingKey.keyId
      && expectedKey.fingerprint === pendingKey.keyId
      && JSON.stringify(expectedKey.publicJwk) === JSON.stringify(pendingKey.publicJwk);
    if (!evidenceMatches) blockers.push('connector-key-mismatch');
  }
  if (blockers.length) return { ok: false, code: blockers[0], blockers };
  const results = await db.batch([
    db.prepare(`UPDATE relay_registrations SET status = 'approved', decision_json = ?, pharmacy_id = ?, updated_at = ?
      WHERE reference = ? AND status = 'pending' AND evidence_json IS NOT NULL
        AND EXISTS (SELECT 1 FROM relay_connector_keys WHERE connector_id = ? AND key_id = ? AND retired_at IS NULL AND approved_at IS NULL)`)
      .bind(JSON.stringify({ ...decision, reason }), pharmacyId, at, reference, connector.id, pendingKey.keyId),
    // Bind the exact acceptance to the reviewed pharmacy without changing its version, hash, text,
    // representative, fallback acknowledgement or server time. No backfill is created for other rows.
    db.prepare(`UPDATE relay_terms_acceptances SET pharmacy_id = ?
      WHERE reference = ? AND pharmacy_id = ''
        AND EXISTS (SELECT 1 FROM relay_registrations WHERE reference = ? AND status = 'approved')`)
      .bind(pharmacyId, reference, reference),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) return { ok: false, code: 'registration-not-pending' };
  await addEvent(db, {
    kind: 'registration-approved', pharmacyId, meta: { reference, authority: decision.authority }, at,
  });
  return { ok: true, registration: await getRegistration(db, reference) };
}

export async function denyRegistration(db, { reference, reason = '', at = new Date().toISOString() }) {
  const results = await db.batch([
    db.prepare(`UPDATE relay_registrations SET status = 'denied', decision_json = ?, updated_at = ?
      WHERE reference = ? AND status = 'pending'`)
      .bind(JSON.stringify({ reason }), at, reference),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) !== 1) return null;
  await addEvent(db, { kind: 'registration-denied', meta: { reference }, at });
  return getRegistration(db, reference);
}

export async function listConnectors(db, { pharmacyId = null, limit = 100 } = {}) {
  const rows = pharmacyId
    ? await db.prepare(`SELECT c.id, c.pharmacy_id, c.created_at, c.revoked_at, c.last_seen_at,
        k.key_id, k.published_at, k.approved_at, k.retired_at
        FROM relay_connectors c LEFT JOIN relay_connector_keys k ON k.connector_id = c.id
        WHERE c.pharmacy_id = ? ORDER BY c.created_at DESC, k.published_at DESC LIMIT ?`).bind(pharmacyId, limit).all()
    : await db.prepare(`SELECT c.id, c.pharmacy_id, c.created_at, c.revoked_at, c.last_seen_at,
        k.key_id, k.published_at, k.approved_at, k.retired_at
        FROM relay_connectors c LEFT JOIN relay_connector_keys k ON k.connector_id = c.id
        ORDER BY c.created_at DESC, k.published_at DESC LIMIT ?`).bind(limit).all();
  return rows.results ?? [];
}

export async function addEvent(db, { kind, pharmacyId = '', meta = {}, at = new Date().toISOString() }) {
  await db.prepare('INSERT INTO relay_events (id, at, kind, pharmacy_id, meta_json) VALUES (?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), at, kind, pharmacyId, JSON.stringify(meta)).run();
}

export async function listEvents(db, { pharmacyId = '', limit = 100 }) {
  const rows = pharmacyId
    ? await db.prepare('SELECT * FROM relay_events WHERE pharmacy_id = ? ORDER BY at DESC LIMIT ?').bind(pharmacyId, limit).all()
    : await db.prepare('SELECT * FROM relay_events ORDER BY at DESC LIMIT ?').bind(limit).all();
  return (rows.results ?? []).map((row) => ({ ...row, meta: JSON.parse(row.meta_json || '{}') }));
}

export async function listTermsAcceptances(db, { reference = null, pharmacyId = null, limit = 100 } = {}) {
  let statement;
  if (reference) statement = db.prepare('SELECT * FROM relay_terms_acceptances WHERE reference = ? ORDER BY accepted_at DESC LIMIT ?').bind(reference, limit);
  else if (pharmacyId) statement = db.prepare('SELECT * FROM relay_terms_acceptances WHERE pharmacy_id = ? ORDER BY accepted_at DESC LIMIT ?').bind(pharmacyId, limit);
  else statement = db.prepare('SELECT * FROM relay_terms_acceptances ORDER BY accepted_at DESC LIMIT ?').bind(limit);
  const rows = await statement.all();
  return rows.results ?? [];
}

export function demoTenant(env) {
  return String(env?.DEMO_TENANT ?? '').trim();
}

export function isDemoTenant(env, pharmacyId) {
  const tenant = demoTenant(env);
  return Boolean(tenant) && String(pharmacyId) === tenant;
}

export function demoWindowActive(env, now = Date.now()) {
  const expected = String(env?.DEMO_ACCESS_TOKEN ?? '');
  const tenant = demoTenant(env);
  const expiresAt = Date.parse(String(env?.DEMO_EXPIRES_AT ?? ''));
  return Boolean(tenant) && expected.length >= 32 && Number.isFinite(expiresAt) && now <= expiresAt;
}

export function demoCookieEntry(request) {
  const raw = String(request?.headers?.get('cookie') ?? '');
  if (!raw) return { present: false, token: '' };
  const parts = raw.split(';').map((part) => part.trim()).filter((part) => part.startsWith('ps_demo='));
  if (!parts.length) return { present: false, token: '' };
  // Fail closed if multiple ps_demo cookies are supplied so cookie-smuggling cannot shadow an invalid cookie.
  if (parts.length > 1) return { present: true, token: '' };
  return { present: true, token: parts[0].slice('ps_demo='.length).trim() };
}

export async function resolveDemoScope(request, env, now = Date.now()) {
  const cookie = demoCookieEntry(request);
  const hasDemoHeader = request.headers.has('x-demo-access');
  const expected = String(env?.DEMO_ACCESS_TOKEN ?? '');
  const header = String(request.headers.get('authorization') ?? '');
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
  const suppliedBootstrap = expected.length >= 32 && bearer.length >= 32 && constantTimeEqual(bearer, expected);
  if (!cookie.present && !hasDemoHeader && !suppliedBootstrap) {
    return { status: 'none', tenant: null, tokenHash: null };
  }
  // Bootstrap secrets and custom demo headers never authorize data routes or fall back to public traffic.
  if (hasDemoHeader || suppliedBootstrap || !cookie.present || cookie.token.length < 32) {
    return { status: 'invalid', tenant: null, tokenHash: null };
  }
  if (!demoWindowActive(env, now)) {
    return { status: 'invalid', tenant: null, tokenHash: null };
  }
  const tenant = demoTenant(env);
  const tokenHash = await sha256(cookie.token);
  try {
    const row = await env.DB.prepare(`SELECT tenant FROM relay_demo_sessions
      WHERE token_hash = ? AND tenant = ? AND revoked_at IS NULL AND expires_at > ?`)
      .bind(tokenHash, tenant, new Date(now).toISOString()).first();
    if (!row) return { status: 'invalid', tenant: null, tokenHash: null };
    return { status: 'valid', tenant, tokenHash };
  } catch {
    return { status: 'invalid', tenant: null, tokenHash: null };
  }
}

export async function checkPollAuthority(env, pharmacyId, demoTokenHash = null, now = Date.now()) {
  if (!env?.DB) return { ok: false, status: 503, code: 'relay-unavailable' };
  let pharmacy;
  try {
    pharmacy = await env.DB.prepare('SELECT active, verified_at, published FROM relay_pharmacies WHERE id = ?')
      .bind(String(pharmacyId)).first();
  } catch {
    return { ok: false, status: 503, code: 'relay-unavailable' };
  }
  if (!pharmacy || pharmacy.active !== 1 || !pharmacy.verified_at) {
    return { ok: false, status: 404, code: 'request-unavailable' };
  }
  const published = pharmacy.published !== 0;
  const targetIsDemo = isDemoTenant(env, pharmacyId);
  if (demoTokenHash) {
    if (!targetIsDemo) return { ok: false, status: 404, code: 'request-unavailable' };
    if (!demoWindowActive(env, now)) return { ok: false, status: 401, code: 'demo-session-invalid' };
    try {
      const row = await env.DB.prepare(`SELECT tenant FROM relay_demo_sessions
        WHERE token_hash = ? AND tenant = ? AND revoked_at IS NULL AND expires_at > ?`)
        .bind(demoTokenHash, String(pharmacyId), new Date(now).toISOString()).first();
      if (!row) return { ok: false, status: 401, code: 'demo-session-invalid' };
      return { ok: true };
    } catch {
      return { ok: false, status: 503, code: 'relay-unavailable' };
    }
  }
  if (!published || targetIsDemo) return { ok: false, status: 404, code: 'request-unavailable' };
  return { ok: true };
}

export { compareClaimToEvidence, establishmentMismatches, publicJwk };
