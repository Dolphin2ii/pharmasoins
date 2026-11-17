// Public, accountless intake handled by one pharmacy connector. The browser holds a short-lived
// form capability (15 minutes by default, explicit staff extension only) and the answers live in the
// transient intake store until the patient presses "Send to the pharmacy". The final action binds the
// exact payload to a stable submission id, writes one case into the authoritative consultation
// database and keeps a durable receipt so a crash or a lost answer can never produce a false success
// or a duplicate case. The read-only tracking capability is issued separately and never permits edits.
import { createHash, randomBytes as nodeRandomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import {
  CONSULTATION_QUESTIONS, PRIVATE_FIELDS, FORM_VERSIONS, LOCALES, buildSummary, isLocale,
  normalizeConsultationAnswers, normalizePrivateAnswers, normalizeFinalComment,
} from '../clinical/consultation/schema.mjs';
import { INTAKE_COPY } from '../clinical/consultation/intake-copy.mjs';
import { buildPrivateMatchers, redactPrivate } from '../clinical/consultation/privacy.mjs';
import { canonicalJson } from '../clinical/shared/envelope.mjs';

const OPERATION = /^[A-Za-z0-9_-]{8,128}$/;
const SUBMISSION = /^[A-Za-z0-9_-]{16,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{40,128}$/;
const FORM_VERSION = FORM_VERSIONS.consultation;
// Identification needed to call the patient back. The public flow requires a name and a callback
// number; every other field is optional and none is derived from the RAMQ.
const PUBLIC_PRIVATE_FIELDS = ['fullName', 'dateOfBirth', 'ramq', 'phone', 'phoneAlt', 'allergies', 'pregnant', 'breastfeeding', 'limitations'];
const PUBLIC_PRIVATE_REQUIRED = ['fullName', 'phone'];
const MAX_ACTIVE_CASES = 200;
const sha256 = (value) => createHash('sha256').update(String(value)).digest('hex');
const fail = (code) => ({ ok: false, code });

function definitionFor(locale) {
  const catalog = CATALOG[locale];
  const copy = INTAKE_COPY[locale];
  const questions = CONSULTATION_QUESTIONS.map((question) => ({
    id: question.id,
    kind: question.kind,
    required: Boolean(question.required),
    max: question.max,
    min: question.min,
    label: catalog.questions?.[question.id]?.q ?? question.id,
    hint: catalog.questions?.[question.id]?.hint ?? '',
    values: question.kind === 'enum'
      ? question.values.map((value) => ({ value, label: catalog.enum?.[question.id]?.[value] ?? value }))
      : undefined,
  }));
  const identity = PUBLIC_PRIVATE_FIELDS.map((id) => ({
    id, kind: PRIVATE_FIELDS[id].kind, max: PRIVATE_FIELDS[id].max, min: PRIVATE_FIELDS[id].min,
    required: PUBLIC_PRIVATE_REQUIRED.includes(id),
    label: catalog.fields?.[id] ?? id,
    values: PRIVATE_FIELDS[id].kind === 'enum'
      ? PRIVATE_FIELDS[id].values.map((value) => ({ value, label: catalog.enum?.[id]?.[value] ?? value }))
      : undefined,
  }));
  return { formVersion: FORM_VERSION, locale, translation: copy.translation, copy, questions, identity };
}

export function createIntakeService({
  intakeStore, store, pharmacy, settings = {},
  now = () => new Date(), randomBytes = nodeRandomBytes,
} = {}) {
  if (!intakeStore || typeof intakeStore.tx !== 'function') throw new Error('Intake store required');
  if (!store || typeof store.tx !== 'function') throw new Error('Consultation store required');
  if (!pharmacy?.id) throw new Error('Pharmacy profile required');
  if (typeof settings.keyId !== 'string' || !/^[a-f0-9]{16,64}$/.test(settings.keyId)) {
    throw new Error('intake-key-id-required');
  }
  const keyId = settings.keyId;
  // The synthetic unverified mode exists only for explicit loopback tests. Configuration validates
  // that it cannot be enabled for a production origin; the connector still refuses to create a public
  // form without a verified key token unless this explicit flag is set.
  const allowSyntheticUnverified = settings.allowSyntheticUnverifiedIntake === true;
  const verificationAttempts = { count: 0, until: 0 };
  const formTtlMs = settings.formTtlMs ?? 15 * 60 * 1000;
  const trackingTtlMs = settings.trackingTtlMs ?? null;
  const receiptRetentionMs = settings.receiptRetentionMs ?? 30 * 24 * 60 * 60 * 1000;
  const maxExtensionMs = settings.maxExtensionMs ?? 2 * 60 * 60 * 1000;
  if (!Number.isInteger(formTtlMs) || formTtlMs < 60_000 || formTtlMs > 60 * 60 * 1000) throw new Error('invalid-intake-ttl');
  if (trackingTtlMs !== null && (!Number.isInteger(trackingTtlMs) || trackingTtlMs < 60 * 60 * 1000 || trackingTtlMs > 365 * 24 * 60 * 60 * 1000)) {
    throw new Error('invalid-tracking-ttl');
  }

  const stamp = () => now().toISOString();
  const secret = () => randomBytes(32).toString('base64url');
  const after = (ms) => new Date(now().getTime() + ms).toISOString();

  function event(kind, { caseId = '', meta = {} } = {}) {
    intakeStore.addEvent({
      id: randomUUID(), kind, caseId, pharmacyId: pharmacy.id, meta, at: stamp(),
    });
  }

  function issueCapability(caseId, scope, ttlMs) {
    const token = secret();
    intakeStore.insertCapability({
      id: randomUUID(), caseId, scope, tokenHash: sha256(token),
      createdAt: stamp(), expiresAt: after(ttlMs),
    });
    return { token, expiresAt: after(ttlMs) };
  }

  // Resolution deliberately returns an expired-but-unrevoked capability so the caller can report the
  // exact `intake-expired` state (and the case is marked expired once). Revoked capabilities are gone.
  function resolveCapability(token, scope = 'form') {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null;
    const capability = intakeStore.findCapabilityByHash(sha256(token));
    if (!capability || capability.scope !== scope || capability.revoked_at) return null;
    const row = intakeStore.getCase(capability.case_id);
    if (!row || row.pharmacy_id !== pharmacy.id) return null;
    return { capability, row, capabilityExpired: Date.parse(capability.expires_at) <= now().getTime() };
  }

  function caseView(row) {
    return {
      revision: row.revision,
      publicAnswers: JSON.parse(row.public_answers),
      privateAnswers: JSON.parse(row.private_answers),
      expiresAt: row.expires_at,
      extendedAt: row.extended_at,
      status: row.status,
      serverTime: stamp(),
    };
  }

  function openCase(row) {
    if (row.status === 'revoked') return fail('intake-revoked');
    if (row.status === 'submitted') return fail('already-submitted');
    if (row.status === 'expired') return fail('intake-expired');
    if (row.status !== 'active') return fail('intake-invalid');
    if (Date.parse(row.expires_at) <= now().getTime()) {
      // Expiry is recorded once, not silently extended: staff extension is an explicit action.
      intakeStore.setCaseStatus({ caseId: row.id, status: 'expired', at: stamp() });
      event('intake-expired', { caseId: row.id });
      return fail('intake-expired');
    }
    return null;
  }

  // A patient obtains this only by entering the full public-key fingerprint supplied by the pharmacy
  // out of band. Copying a code shown by the central page is not verification and is not offered.
  function verifyKey({ code } = {}) {
    const at = now().getTime();
    if (verificationAttempts.until <= at) {
      verificationAttempts.count = 0;
      verificationAttempts.until = at + 60_000;
    }
    if (verificationAttempts.count >= 10) return fail('rate-limited');
    verificationAttempts.count += 1;
    const entered = typeof code === 'string' ? code.toUpperCase().replace(/[^0-9A-F]/g, '') : '';
    const expected = keyId.toUpperCase();
    const left = Buffer.from(entered);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) return fail('key-code-invalid');
    const token = secret();
    const expiresAt = after(30 * 60 * 1000);
    intakeStore.insertKeyVerification({ tokenHash: sha256(token), createdAt: stamp(), expiresAt });
    event('key-verified');
    return { ok: true, keyVerification: token, expiresAt };
  }

  function keyVerificationValid(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return false;
    return intakeStore.hasKeyVerification(sha256(token), stamp());
  }

  function createIntake({ locale, keyVerification } = {}) {
    if (!isLocale(locale)) return fail('invalid-locale');
    const active = Number(intakeStore.db.prepare(
      "SELECT COUNT(*) AS count FROM intake_cases WHERE pharmacy_id = ? AND status = 'active' AND expires_at > ?",
    ).get(pharmacy.id, stamp()).count);
    if (active >= MAX_ACTIVE_CASES) return fail('pharmacy-busy');
    const caseId = randomUUID();
    const createdAt = stamp();
    const expiresAt = after(formTtlMs);
    let issued;
    let syntheticUnverified = false;
    try {
      intakeStore.tx(() => {
        if (keyVerification !== undefined && keyVerification !== null) {
          if (!keyVerificationValid(keyVerification)) throw new Error('key-verification-required');
        } else if (!allowSyntheticUnverified) {
          throw new Error('key-verification-required');
        } else {
          syntheticUnverified = true;
        }
        intakeStore.insertCase({
        id: caseId, pharmacyId: pharmacy.id, locale, formVersion: FORM_VERSION,
        createdAt, expiresAt,
      });
        issued = issueCapability(caseId, 'form', formTtlMs);
      });
    } catch (error) {
      if (error?.message === 'key-verification-required') return fail('key-verification-required');
      throw error;
    }
    event('intake-created', { caseId, meta: { locale, syntheticUnverified } });
    return {
      ok: true,
      capability: issued.token,
      syntheticUnverified,
      caseRef: caseId.slice(0, 8),
      expiresAt,
      definition: {
        ...definitionFor(locale),
        caseRef: caseId.slice(0, 8),
        expiresAt,
        serverTime: createdAt,
        pharmacy: {
          name: pharmacy.name, address: pharmacy.address ?? '', city: pharmacy.city ?? '',
          phone: pharmacy.phone, timezone: pharmacy.timezone ?? 'America/Toronto',
          weeklyHours: pharmacy.weeklyHours ?? [], closedDays: pharmacy.closedDays ?? [],
        },
        trackingAvailable: trackingTtlMs !== null,
      },
    };
  }

  function load({ capability } = {}) {
    const resolved = resolveCapability(capability);
    if (!resolved) return fail('intake-invalid');
    const blocked = openCase(resolved.row);
    if (blocked) return blocked;
    return {
      ok: true, ...caseView(resolved.row),
      definition: { ...definitionFor(resolved.row.locale), caseRef: resolved.row.id.slice(0, 8), expiresAt: resolved.row.expires_at, serverTime: stamp(), pharmacy: {
        name: pharmacy.name, address: pharmacy.address ?? '', city: pharmacy.city ?? '',
        phone: pharmacy.phone, timezone: pharmacy.timezone ?? 'America/Toronto',
        weeklyHours: pharmacy.weeklyHours ?? [], closedDays: pharmacy.closedDays ?? [],
      } },
    };
  }

  function normalizeLayers(publicAnswers, privateAnswers) {
    const publicLayer = normalizeConsultationAnswers(publicAnswers);
    if (!publicLayer.ok) return publicLayer;
    const privateLayer = normalizePrivateAnswers(privateAnswers);
    if (!privateLayer.ok) return privateLayer;
    return { ok: true, public: publicLayer.answers, private: privateLayer.answers };
  }

  function save({ capability, revision, publicAnswers, privateAnswers, operationId } = {}) {
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (typeof operationId !== 'string' || !OPERATION.test(operationId)) return fail('invalid-operation');
    const resolved = resolveCapability(capability);
    if (!resolved) return fail('intake-invalid');
    const blocked = openCase(resolved.row);
    if (blocked) return blocked;
    const layers = normalizeLayers(publicAnswers, privateAnswers);
    if (!layers.ok) return fail(layers.code);
    const binding = sha256(canonicalJson({
      caseId: resolved.row.id, pharmacyId: pharmacy.id, revision,
      public: layers.public, private: layers.private,
    }));
    return intakeStore.tx(() => {
      const current = intakeStore.getCase(resolved.row.id);
      if (!current || current.status !== 'active' || current.pharmacy_id !== pharmacy.id) return fail('intake-invalid');
      if (Date.parse(current.expires_at) <= now().getTime()) return fail('intake-expired');
      const existing = intakeStore.getOperation(current.id, operationId);
      if (existing) {
        if (existing.binding_hash !== binding) return fail('operation-conflict');
        return { ok: true, revision: existing.resulting_revision, idempotent: true, expiresAt: current.expires_at };
      }
      if (current.revision !== revision) return fail('revision-conflict');
      const at = stamp();
      if (!intakeStore.updateCaseAnswers({
        caseId: current.id, baseRevision: revision,
        publicAnswers: layers.public, privateAnswers: layers.private, at,
      })) return fail('revision-conflict');
      intakeStore.insertOperation({
        caseId: current.id, operationId, bindingHash: binding,
        baseRevision: revision, resultingRevision: revision + 1, at,
      });
      return { ok: true, revision: revision + 1, expiresAt: current.expires_at, serverTime: at };
    });
  }

  // Commit the exact payload into the authoritative local consultation database. Idempotent on the
  // stable submission id: a crash after the clinical commit is reconciled by finding the same case,
  // so a retry can never create a second one.
  function commitToClinical({ payload, submissionId, submissionHash }) {
    return store.tx(() => {
      const existing = store.db.prepare('SELECT id FROM consultations WHERE submission_id = ?').get(submissionId);
      if (existing) return { ok: true, consultationId: existing.id, idempotent: true };
      const accountId = randomUUID();
      const consultationId = randomUUID();
      const at = stamp();
      store.insertSystemAccount({
        id: accountId, emailNormalized: `intake+${accountId}@invalid.local`,
        passwordHash: `disabled:${sha256(accountId)}`, locale: payload.locale, createdAt: at, disabledAt: at,
      });
      store.insertConsultation({
        id: consultationId, accountId, locale: payload.locale,
        publicAnswers: payload.publicAnswers, privateAnswers: payload.privateAnswers,
        kind: 'consultation', formVersion: FORM_VERSION, createdAt: at,
      });
      store.db.prepare('UPDATE consultations SET pharmacy_id = ? WHERE id = ?').run(pharmacy.id, consultationId);
      const summary = buildSummary(payload.publicAnswers, { locale: payload.locale });
      const submitted = store.submitConsultation({
        id: consultationId, accountId, revision: 0, pharmacyId: pharmacy.id,
        publicAnswers: payload.publicAnswers, privateAnswers: payload.privateAnswers, summary,
        submissionId, submissionHash, transcriptFlags: { redFlags: [], requestedHuman: false }, at,
        finalComment: payload.finalComment ?? null,
      });
      if (!submitted) throw new Error('intake-commit-failed');
      // Distinct from an account submission: the record states that it arrived through the
      // accountless public intake, and restore trust validation knows that value.
      store.db.prepare("UPDATE consultations SET original_source = 'public-intake' WHERE id = ?").run(consultationId);
      store.addNotification({
        audience: 'staff', pharmacyId: pharmacy.id, consultationId,
        kind: 'consultation-submitted',
        payload: { consultationId, locale: payload.locale, kind: 'consultation' },
        createdAt: at,
      });
      return { ok: true, consultationId, idempotent: false };
    });
  }

  function issueTracking(caseId) {
    if (trackingTtlMs === null) return null;
    const at = stamp();
    intakeStore.revokeTracking({ caseId, at });
    const token = secret();
    const expiresAt = after(trackingTtlMs);
    intakeStore.insertTracking({
      id: randomUUID(), caseId, pharmacyId: pharmacy.id, tokenHash: sha256(token),
      createdAt: at, expiresAt,
    });
    return { token, expiresAt };
  }

  function submit({
    capability, revision, publicAnswers, privateAnswers, submissionId, finalComment, consent,
  } = {}) {
    if (consent !== true) return fail('consent-required');
    if (typeof submissionId !== 'string' || !SUBMISSION.test(submissionId)) return fail('invalid-submission');
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    const commentLayer = normalizeFinalComment(finalComment);
    if (!commentLayer.ok) return fail(commentLayer.code);
    const publicLayer = normalizeConsultationAnswers(publicAnswers, { requireComplete: true });
    if (!publicLayer.ok) return fail(publicLayer.code);
    const privateLayer = normalizePrivateAnswers(privateAnswers);
    if (!privateLayer.ok) return fail(privateLayer.code);
    for (const field of PUBLIC_PRIVATE_REQUIRED) {
      if (!privateLayer.answers[field]) return fail('private-layer-incomplete');
    }
    const matchers = buildPrivateMatchers(privateLayer.answers);
    const comment = commentLayer.value === null ? null : redactPrivate(commentLayer.value, matchers);
    const submissionHash = sha256(canonicalJson({
      public: publicLayer.answers, private: privateLayer.answers, comment: comment ?? undefined,
    }));

    // A lost success response must not look like a failure. If the form capability was already revoked
    // after a confirmed commit, an exact replay of the same submission id and payload may only re-read
    // that receipt and receive a fresh tracking link; it can never create or alter a case.
    let resolved = resolveCapability(capability);
    if (!resolved) {
      const capabilityRow = typeof capability === 'string' && TOKEN.test(capability)
        ? intakeStore.findCapabilityByHash(sha256(capability)) : null;
      if (!capabilityRow || capabilityRow.scope !== 'form' || !capabilityRow.revoked_at) return fail('intake-invalid');
      const row = intakeStore.getCase(capabilityRow.case_id);
      const existing = row && row.pharmacy_id === pharmacy.id ? intakeStore.getSubmissionByCase(row.id) : null;
      if (!existing || existing.state !== 'committed' || existing.submission_id !== submissionId) return fail('intake-invalid');
      if (existing.payload_hash !== submissionHash) return fail('submission-conflict');
      resolved = { capability: capabilityRow, row, capabilityExpired: false };
    }
    const payload = {
      locale: resolved.row.locale,
      publicAnswers: publicLayer.answers,
      privateAnswers: privateLayer.answers,
      finalComment: comment,
    };

    // Step 1: durable intent. A receipt row is written before the clinical write, so a crash at any
    // later point leaves evidence that this exact submission id was accepted.
    const prepared = intakeStore.tx(() => {
      const current = intakeStore.getCase(resolved.row.id);
      if (!current || current.pharmacy_id !== pharmacy.id) return { code: 'intake-invalid' };
      const existing = intakeStore.getSubmissionByCase(current.id);
      if (existing) {
        if (existing.submission_id !== submissionId) return { code: 'already-submitted' };
        if (existing.payload_hash !== submissionHash) return { code: 'submission-conflict' };
        if (existing.state === 'committed' && existing.consultation_id) {
          // Same client, same exact payload, same capability: reissue a fresh tracking link instead
          // of storing a plaintext token to replay.
          const tracking = issueTracking(current.id);
          event('intake-submit-replayed', { caseId: current.id });
          return { replay: true, consultationId: existing.consultation_id, tracking, current };
        }
        return { existing, current };
      }
      const blocked = openCase(current);
      if (blocked) return { code: blocked.code };
      if (current.revision !== revision) return { code: 'revision-conflict' };
      intakeStore.insertSubmission({
        caseId: current.id, pharmacyId: pharmacy.id, submissionId,
        payloadHash: submissionHash, payload, at: stamp(),
      });
      return { existing: intakeStore.getSubmissionByCase(current.id), current, fresh: true };
    });
    if (prepared.code) return fail(prepared.code);
    if (prepared.replay) {
      return {
        ok: true, status: 'submitted', idempotent: true, submittedAt: prepared.current.submitted_at ?? stamp(),
        tracking: prepared.tracking,
      };
    }

    // Step 2: the authoritative commit. It is safe to retry the exact same operation.
    intakeStore.setSubmissionState({ caseId: prepared.current.id, state: 'committing', at: stamp() });
    let committed;
    try {
      committed = commitToClinical({ payload, submissionId, submissionHash });
    } catch (error) {
      intakeStore.setSubmissionState({
        caseId: prepared.current.id, state: 'failed', error: String(error?.message ?? 'commit-failed').slice(0, 200), at: stamp(),
      });
      event('intake-submit-failed', { caseId: prepared.current.id });
      return fail('intake-unavailable');
    }

    // Step 3: the receipt is confirmed and the temporary form stops being editable.
    const tracking = intakeStore.tx(() => {
      const at = stamp();
      intakeStore.setSubmissionState({
        caseId: prepared.current.id, state: 'committed', consultationId: committed.consultationId, at,
      });
      intakeStore.markCaseSubmitted({ caseId: prepared.current.id, at });
      intakeStore.revokeCapabilities({ caseId: prepared.current.id, at });
      // A retried handoff after a crash is recorded as reconciliation, not as a second submission.
      if (committed.idempotent === true) {
        event('intake-submit-reconciled', { caseId: prepared.current.id });
      } else {
        event('intake-submitted', { caseId: prepared.current.id });
      }
      return issueTracking(prepared.current.id);
    });
    return {
      ok: true, status: 'submitted', submittedAt: stamp(), tracking,
      trackingUnavailable: trackingTtlMs === null,
      idempotent: false,
    };
  }

  // Read-only tracking: no name, no answers, no consultation id. Unknown, expired and revoked tokens
  // are indistinguishable, so the page cannot be used to enumerate requests.
  function trackingStatus({ token } = {}) {
    if (trackingTtlMs === null) return fail('tracking-unavailable');
    if (typeof token !== 'string' || !TOKEN.test(token)) return fail('tracking-invalid');
    const record = intakeStore.findTrackingByHash(sha256(token));
    if (!record || record.pharmacy_id !== pharmacy.id || record.revoked_at) return fail('tracking-invalid');
    if (Date.parse(record.expires_at) <= now().getTime()) return fail('tracking-invalid');
    const row = intakeStore.getCase(record.case_id);
    const submission = row ? intakeStore.getSubmissionByCase(row.id) : null;
    if (!row || !submission || submission.state !== 'committed' || !submission.consultation_id) {
      return fail('tracking-invalid');
    }
    const consultation = store.getConsultation(submission.consultation_id);
    if (!consultation || consultation.pharmacyId !== pharmacy.id) return fail('tracking-invalid');
    const booking = store.bookedBlockForConsultation(consultation.id);
    let status = 'unavailable';
    if (consultation.status === 'submitted') status = 'received';
    else if (consultation.status === 'booked') status = 'scheduled';
    else if (consultation.status === 'completed') status = 'completed';
    else if (consultation.status === 'cancelled') status = 'cancelled';
    return {
      ok: true,
      status,
      updatedAt: consultation.updatedAt,
      callback: booking ? { startsAt: booking.startsAt, endsAt: booking.endsAt, timezone: pharmacy.timezone ?? 'America/Toronto' } : null,
      pharmacy: { name: pharmacy.name, phone: pharmacy.phone },
      locale: row.locale,
      copy: INTAKE_COPY[row.locale],
      trackingExpiresAt: record.expires_at,
      // Deliberately absent: name, RAMQ, answers, notes, consultation id, staff identity.
    };
  }

  // Staff routes use the short reference shown in the list; a full internal id is also accepted.
  // A prefix must resolve to exactly one case of this pharmacy.
  function staffCase(pharmacyId, caseId) {
    if (String(pharmacyId) !== pharmacy.id) return null;
    const value = String(caseId ?? '');
    if (!/^[0-9a-f-]{8,36}$/.test(value)) return null;
    const exact = intakeStore.getCase(value);
    if (exact) return exact.pharmacy_id === pharmacy.id ? exact : null;
    const matches = intakeStore.db.prepare(
      'SELECT * FROM intake_cases WHERE pharmacy_id = ? AND id LIKE ? LIMIT 2',
    ).all(pharmacy.id, `${value}%`);
    return matches.length === 1 ? matches[0] : null;
  }

  function staffList({ pharmacyId } = {}) {
    if (String(pharmacyId) !== pharmacy.id) return fail('pharmacy-unavailable');
    const rows = intakeStore.db.prepare(`
      SELECT id, status, locale, revision, created_at, updated_at, expires_at FROM intake_cases
      WHERE pharmacy_id = ? AND status IN ('active','submitted') ORDER BY created_at DESC LIMIT 50
    `).all(pharmacy.id);
    return {
      ok: true,
      cases: rows.map((row) => ({
        ref: row.id.slice(0, 8), status: row.status, locale: row.locale, revision: row.revision,
        createdAt: row.created_at, updatedAt: row.updated_at, expiresAt: row.expires_at,
      })),
    };
  }

  // Explicit staff extension: the old form capability is revoked and exactly one new one is issued.
  function staffExtend({ pharmacyId, caseId, ttlMs } = {}) {
    const row = staffCase(pharmacyId, caseId);
    if (!row) return fail('intake-not-found');
    if (row.status !== 'active') return fail('intake-invalid');
    const bounded = ttlMs === undefined ? formTtlMs : Number(ttlMs);
    if (!Number.isInteger(bounded) || bounded < 60_000 || bounded > 60 * 60 * 1000) return fail('invalid-expiry');
    const createdAt = Date.parse(row.created_at);
    if (now().getTime() + bounded > createdAt + Math.max(maxExtensionMs, formTtlMs)) return fail('extension-limit');
    const at = stamp();
    const expiresAt = after(bounded);
    const issued = intakeStore.tx(() => {
      intakeStore.revokeCapabilities({ caseId: row.id, scope: 'form', at });
      if (!intakeStore.extendCase({ caseId: row.id, expiresAt, at })) throw new Error('extension-failed');
      return issueCapability(row.id, 'form', bounded);
    });
    event('intake-extended', { caseId: row.id });
    return { ok: true, ref: row.id.slice(0, 8), capability: issued.token, expiresAt };
  }

  function staffRevoke({ pharmacyId, caseId } = {}) {
    const row = staffCase(pharmacyId, caseId);
    if (!row) return fail('intake-not-found');
    if (row.status !== 'active') return fail('intake-invalid');
    const at = stamp();
    intakeStore.tx(() => {
      intakeStore.revokeCapabilities({ caseId: row.id, at });
      intakeStore.setCaseStatus({ caseId: row.id, status: 'revoked', at });
    });
    event('intake-revoked', { caseId: row.id });
    return { ok: true, ref: row.id.slice(0, 8), status: 'revoked' };
  }

  function staffReissueTracking({ pharmacyId, caseId } = {}) {
    const row = staffCase(pharmacyId, caseId);
    if (!row) return fail('intake-not-found');
    const submission = intakeStore.getSubmissionByCase(row.id);
    if (!submission || submission.state !== 'committed') return fail('intake-invalid');
    const tracking = intakeStore.tx(() => issueTracking(row.id));
    if (!tracking) return fail('tracking-unavailable');
    event('tracking-reissued', { caseId: row.id });
    return { ok: true, ref: row.id.slice(0, 8), tracking };
  }

  // Housekeeping must never delete an unconfirmed handoff.
  function purge() {
    return intakeStore.purgeTransient({ at: stamp(), receiptRetentionMs });
  }

  return {
    createIntake, verifyKey, keyVerificationValid, load, save, submit, trackingStatus,
    staffList, staffExtend, staffRevoke, staffReissueTracking,
    purge, definitionFor,
    supportedLocales: LOCALES.filter((locale) => INTAKE_COPY[locale]),
  };
}
