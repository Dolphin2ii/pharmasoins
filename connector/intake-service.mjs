// Public, accountless intake handled by one pharmacy connector. The browser holds a short-lived
// form capability (15 minutes by default, explicit staff extension only) and the answers live in the
// transient intake store until the patient presses "Send to the pharmacy". The final action binds the
// exact payload to a stable submission id, writes one case into the authoritative consultation
// database and keeps a durable receipt so a crash or a lost answer can never produce a false success
// or a duplicate case. The read-only tracking capability is issued separately and never permits edits.
import { createHash, randomBytes as nodeRandomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isSubmissionId } from '../clinical/shared/submission-id.mjs';
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import {
  CONSULTATION_QUESTIONS, PRIVATE_FIELDS, FORM_VERSIONS, LOCALES, buildSummary, isLocale,
  normalizeConsultationAnswers, normalizePrivateAnswers, normalizeFinalComment,
} from '../clinical/consultation/schema.mjs';

// Optional patient-selected reason categories. Codes only; labels stay in the patient catalogs.
const PL67_INTENTS = [
  'symptoms', 'prevention', 'chronic-followup', 'renewal', 'adverse-effect', 'administration', 'other', 'unknown',
];
import { INTAKE_COPY } from '../clinical/consultation/intake-copy.mjs';
import { emptyPl67 } from '../clinical/consultation/pl67.mjs';
import { normalizeClinicalMetaInput } from '../clinical/consultation/service.mjs';
import { buildPrivateMatchers, redactPrivate } from '../clinical/consultation/privacy.mjs';
import { canonicalJson } from '../clinical/shared/envelope.mjs';
import { SLOT_MS } from '../clinical/consultation/store.mjs';

const OPERATION = /^[A-Za-z0-9_-]{8,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{40,128}$/;
const BLOCK_ID = /^[A-Za-z0-9-]{6,64}$/;
const FORM_VERSION = FORM_VERSIONS.consultation;
// Open-slot discovery is bounded to two weeks and 48 proposals: enough for a real choice, not a
// schedule dump.
const SLOT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_SLOTS = 48;
const CONSENT_KEYS = ['collection', 'recordRetention', 'deidentifiedAiHelp'];
// Identification needed to call the patient back. The public flow requires a name and a callback
// number; every other field is optional and none is derived from the RAMQ.
const PUBLIC_PRIVATE_FIELDS = ['fullName', 'dateOfBirth', 'ramq', 'sex', 'phone', 'phoneAlt', 'allergies', 'pregnant', 'breastfeeding', 'limitations'];
const PUBLIC_PRIVATE_REQUIRED = ['fullName', 'phone'];
const PRIVATE_HINTS = {
  fr: { dateOfBirth: 'Format : AAAA-MM-JJ.', ramq: 'Facultatif. Quatre lettres, puis huit chiffres.' },
  en: { dateOfBirth: 'Format: YYYY-MM-DD.', ramq: 'Optional. Four letters, then eight digits.' },
  vi: { dateOfBirth: 'Định dạng: YYYY-MM-DD.', ramq: 'Không bắt buộc. Bốn chữ cái rồi tám chữ số.' },
  es: { dateOfBirth: 'Formato: AAAA-MM-DD.', ramq: 'Facultativo. Cuatro letras y luego ocho dígitos.' },
  el: { dateOfBirth: 'Μορφή: YYYY-MM-DD.', ramq: 'Προαιρετικό. Τέσσερα γράμματα και οκτώ ψηφία.' },
  it: { dateOfBirth: 'Formato: AAAA-MM-DD.', ramq: 'Facoltativo. Quattro lettere e poi otto cifre.' },
  'zh-Hans': { dateOfBirth: '格式：YYYY-MM-DD。', ramq: '选填。四个字母加八位数字。' },
  'zh-Hant': { dateOfBirth: '格式：YYYY-MM-DD。', ramq: '選填。四個字母加八位數字。' },
};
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
    hint: PRIVATE_HINTS[locale]?.[id] ?? '',
    values: PRIVATE_FIELDS[id].kind === 'enum'
      ? PRIVATE_FIELDS[id].values.map((value) => ({ value, label: catalog.enum?.[id]?.[value] ?? value }))
      : undefined,
  }));
  return { formVersion: FORM_VERSION, locale, translation: copy.translation, copy, questions, identity,
    // Optional, patient-selected reason category. It travels outside `publicAnswers`, so an older
    // connector that does not know it still accepts the exact same answer payload.
    intent: {
      label: copy.intent?.label ?? 'Motif indiqué par le patient',
      blank: copy.intent?.blank ?? '',
      hint: copy.intent?.hint ?? '',
      values: PL67_INTENTS.map((value) => ({ value, label: copy.intent?.values?.[value] ?? value })),
    },
  };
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
      reportedIntent: row.reported_intent ?? null,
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
    // Stopping new intake is a live pharmacy decision: it gates new public forms only. Existing
    // accepted cases, staff work and tracking keep working (load/save/submit/status are untouched).
    const accepting = intakeStore.getProfile?.()?.acceptingIntake ?? pharmacy.acceptingIntake;
    if (accepting === false) return fail('pharmacy-not-accepting');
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

  function load({ capability, locale } = {}) {
    const resolved = resolveCapability(capability);
    if (!resolved) return fail('intake-invalid');
    const blocked = openCase(resolved.row);
    if (blocked) return blocked;
    // An explicit, valid locale updates the case language and returns the localized strings. Any other
    // value keeps the stored language, so a stale client cannot blank the labels.
    let row = resolved.row;
    if (isLocale(locale) && locale !== row.locale) {
      intakeStore.setCaseLocale({ caseId: row.id, locale, at: stamp() });
      row = intakeStore.getCase(row.id) ?? row;
    }
    return {
      ok: true, ...caseView(row),
      definition: { ...definitionFor(row.locale), caseRef: row.id.slice(0, 8), expiresAt: row.expires_at, serverTime: stamp(), pharmacy: {
        name: pharmacy.name, address: pharmacy.address ?? '', city: pharmacy.city ?? '',
        phone: pharmacy.phone, timezone: pharmacy.timezone ?? 'America/Toronto',
        weeklyHours: pharmacy.weeklyHours ?? [], closedDays: pharmacy.closedDays ?? [],
      } },
    };
  }

  // Open pharmacist windows for the patient's own form. The capability is required: an anonymous
  // crawler cannot read the pharmacy's schedule, and the answer carries no patient or staff data.
  function slots({ capability } = {}) {
    const resolved = resolveCapability(capability);
    if (!resolved) return fail('intake-invalid');
    const blocked = openCase(resolved.row);
    if (blocked) return blocked;
    const nowMs = now().getTime();
    const stepMs = (store.getOpeningHours?.(pharmacy.id)?.slotMinutes ?? 30) * 60_000;
    const open = store.listOpenBlocks(pharmacy.id, nowMs, MAX_SLOTS)
      .filter((slot) => slot.startsAt <= nowMs + SLOT_WINDOW_MS);
    return {
      ok: true,
      timezone: pharmacy.timezone ?? 'America/Toronto',
      slots: open.map((slot) => ({ id: slot.id, startsAt: slot.startsAt, endsAt: slot.startsAt + stepMs })),
    };
  }

  function normalizeLayers(publicAnswers, privateAnswers) {
    const publicLayer = normalizeConsultationAnswers(publicAnswers);
    if (!publicLayer.ok) return publicLayer;
    const privateLayer = normalizePrivateAnswers(privateAnswers);
    if (!privateLayer.ok) return privateLayer;
    return { ok: true, public: publicLayer.answers, private: privateLayer.answers };
  }

  function save({ capability, revision, publicAnswers, privateAnswers, operationId, intent } = {}) {
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (typeof operationId !== 'string' || !OPERATION.test(operationId)) return fail('invalid-operation');
    const intentProvided = intent !== undefined;
    const reportedIntent = intent === undefined || intent === null || intent === '' ? null : intent;
    if (reportedIntent !== null && !PL67_INTENTS.includes(reportedIntent)) return fail('invalid-intent');
    const resolved = resolveCapability(capability);
    if (!resolved) return fail('intake-invalid');
    const blocked = openCase(resolved.row);
    if (blocked) return blocked;
    const layers = normalizeLayers(publicAnswers, privateAnswers);
    if (!layers.ok) return fail(layers.code);
    const binding = sha256(canonicalJson({
      caseId: resolved.row.id, pharmacyId: pharmacy.id, revision,
      public: layers.public, private: layers.private,
      ...(intentProvided ? { intent: reportedIntent } : {}),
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
        publicAnswers: layers.public, privateAnswers: layers.private,
        reportedIntent, intentProvided, at,
      })) return fail('revision-conflict');
      intakeStore.insertOperation({
        caseId: current.id, operationId, bindingHash: binding,
        baseRevision: revision, resultingRevision: revision + 1, at,
      });
      return {
        ok: true, revision: revision + 1, expiresAt: current.expires_at, serverTime: at,
        reportedIntent: intentProvided ? reportedIntent : (current.reported_intent ?? null),
      };
    });
  }

  // The clinical ledger is authoritative for "was this exact operation committed?". A submission id may
  // only be replayed by the same pharmacy with the same canonical payload hash and — when both sides know
  // it — the same originating intake case. Rows written before `intake_case_id` existed (legacy NULL) can
  // be reconciled by pharmacy+hash but their exact case is unknown; that ambiguity is never invented or
  // backfilled.
  function clinicalBinding(submissionId) {
    return store.db.prepare(
      'SELECT id, pharmacy_id, submission_hash, intake_case_id FROM consultations WHERE submission_id = ?',
    ).get(submissionId) ?? null;
  }

  function operationOutcome(submissionId, submissionHash, caseId = null) {
    const row = clinicalBinding(submissionId);
    if (!row) return { state: 'absent' };
    if (row.pharmacy_id !== pharmacy.id || row.submission_hash !== submissionHash) return { state: 'conflict' };
    if (row.intake_case_id) {
      if (caseId && row.intake_case_id !== caseId) return { state: 'conflict' };
      return {
        state: 'bound', consultationId: row.id,
        sameCase: Boolean(caseId), legacyOrigin: false, provenByReceipt: false,
      };
    }
    // A legacy clinical row has no recorded origin. It is trusted only when the durable intake receipt for
    // this exact case, payload and consultation proves the same operation; otherwise this is an ambiguity
    // that must fail closed to manual pharmacy resolution. A missing origin is never a wildcard and is
    // never backfilled or guessed.
    if (caseId) {
      const receipt = intakeStore.getSubmissionByCase(caseId);
      if (receipt
        && receipt.submission_id === submissionId
        && receipt.pharmacy_id === pharmacy.id
        && receipt.payload_hash === submissionHash
        && receipt.state === 'committed'
        && receipt.consultation_id === row.id) {
        return {
          state: 'bound', consultationId: row.id,
          sameCase: true, legacyOrigin: true, provenByReceipt: true,
        };
      }
    }
    return { state: 'legacy-ambiguous' };
  }

  // The originating case this request can prove even when its capability is expired or revoked. An
  // unknown capability proves no case at all.
  function capabilityProof(capability) {
    if (typeof capability !== 'string' || !TOKEN.test(capability)) return null;
    const row = intakeStore.findCapabilityByHash(sha256(capability));
    if (!row || row.scope !== 'form') return null;
    const caseRow = intakeStore.getCase(row.case_id);
    if (!caseRow || caseRow.pharmacy_id !== pharmacy.id) return null;
    return { capabilityRow: row, caseRow, caseId: row.case_id };
  }

  // The durable acceptance record, independent of the clinical commit. Its presence means an operation
  // was accepted and may still commit, so it can never be replaced by a new case.
  function durableIntent(submissionId) {
    return intakeStore.db.prepare('SELECT * FROM intake_submissions WHERE submission_id = ?')
      .get(String(submissionId)) ?? null;
  }

  // Finalizes a case whose exact operation is already in the clinical ledger: no second commit, one
  // receipt. A revoked case is not resurrected; it gets a read-only receipt and no tracking.
  function finalizeKnownCase({ caseRow, submissionId, submissionHash, payload, outcome, preferredBlockId = null }) {
    return intakeStore.tx(() => {
      const current = intakeStore.getCase(caseRow.id);
      if (!current || current.pharmacy_id !== pharmacy.id) return fail('intake-reconcile-required');
      let receipt = intakeStore.getSubmissionByCase(current.id);
      if (receipt) {
        if (receipt.submission_id !== submissionId) return fail('already-submitted');
        if (receipt.payload_hash !== submissionHash) return fail('submission-conflict');
        if (receipt.state === 'committed' && receipt.consultation_id !== outcome.consultationId) {
          return fail('submission-conflict');
        }
      } else {
        try {
          intakeStore.insertSubmission({
            caseId: current.id, pharmacyId: pharmacy.id, submissionId,
            payloadHash: submissionHash, at: stamp(),
          });
        } catch (error) {
          if (/UNIQUE/i.test(String(error?.message ?? ''))) return fail('submission-conflict');
          throw error;
        }
        receipt = intakeStore.getSubmissionByCase(current.id);
      }
      const at = stamp();
      if (current.status === 'revoked') {
        intakeStore.setSubmissionState({
          caseId: current.id, state: 'committed', consultationId: outcome.consultationId, at,
        });
        intakeStore.revokeTracking({ caseId: current.id, at });
        event('intake-submit-recovered-revoked', { caseId: current.id });
        return {
          ok: true, status: 'submitted', idempotent: true, submittedAt: at,
          tracking: null, trackingUnavailable: true, recovered: true,
          consultationId: outcome.consultationId,
          booking: bookingReceipt(store.bookedBlockForConsultation(outcome.consultationId), preferredBlockId),
        };
      }
      intakeStore.setSubmissionState({
        caseId: current.id, state: 'committed', consultationId: outcome.consultationId, at,
      });
      intakeStore.markCaseSubmitted({ caseId: current.id, at });
      intakeStore.revokeCapabilities({ caseId: current.id, at });
      event('intake-submit-recovered-bound', { caseId: current.id, legacyOrigin: outcome.legacyOrigin });
      // Same rule as the live finalization: the receipt is kept for every accepted operation, but only
      // a case that actually reached `submitted` may carry a usable tracking capability.
      const tracking = issueTracking(current.id);
      return {
        ok: true, status: 'submitted', idempotent: true, submittedAt: at,
        tracking, trackingUnavailable: tracking === null, recovered: true,
        consultationId: outcome.consultationId,
        booking: bookingReceipt(store.bookedBlockForConsultation(outcome.consultationId), preferredBlockId),
      };
    });
  }

  // "Unsent" is a terminal statement about one exact operation, so it is decided only for a capability
  // that proves its own case, only when that case can no longer accept any submission (revoked or
  // expired), and only when both ledgers show nothing for this id. It writes nothing: an unauthenticated
  // id alone can no longer allocate durable state, pre-empt another operation or cancel it.
  function closedCaseOutcome({ caseRow, submissionId, submissionHash }) {
    return intakeStore.tx(() => {
      const current = intakeStore.getCase(caseRow.id);
      if (!current || current.pharmacy_id !== pharmacy.id) return fail('intake-reconcile-required');
      const outcome = operationOutcome(submissionId, submissionHash, current.id);
      if (outcome.state !== 'absent') return fail('intake-reconcile-required');
      if (durableIntent(submissionId)) return fail('intake-reconcile-required');
      if (current.status !== 'revoked' && current.status !== 'expired') return fail('intake-reconcile-required');
      event('intake-submit-unsent-verified', { caseId: current.id });
      return fail('intake-unsent');
    });
  }

  // A booking receipt is derived from the stored window, never from the request: a replay after a
  // lost acknowledgement reports what is actually booked, and a refused window is reported as a
  // conflict instead of a silent success.
  const bookingReceipt = (block, preferredBlockId) => (block
    ? { booked: true, startsAt: block.startsAt, endsAt: block.endsAt, conflict: false }
    : { booked: false, startsAt: null, endsAt: null, conflict: Boolean(preferredBlockId) });

  // Commit the exact payload into the authoritative local consultation database. Idempotent only for the
  // same operation: an existing row with a different payload, pharmacy or originating case is a bounded
  // conflict, never a silent success over an unrelated clinical record.
  function commitToClinical({ payload, submissionId, submissionHash, caseId }) {
    return store.tx(() => {
      const existing = clinicalBinding(submissionId);
      if (existing) {
        if (existing.pharmacy_id !== pharmacy.id || existing.submission_hash !== submissionHash) {
          return { conflict: true };
        }
        if (existing.intake_case_id && existing.intake_case_id !== caseId) return { conflict: true };
        return {
          ok: true, consultationId: existing.id, idempotent: true, legacyOrigin: !existing.intake_case_id,
          booking: bookingReceipt(store.bookedBlockForConsultation(existing.id), payload.preferredBlockId),
        };
      }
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
        kind: 'consultation', formVersion: FORM_VERSION, channel: 'web', createdAt: at,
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
      // accountless public intake, and restore trust validation knows that value. The originating
      // transient case is recorded so a later replay cannot claim it from a different case.
      store.db.prepare("UPDATE consultations SET original_source = 'public-intake', intake_case_id = ? WHERE id = ?")
        .run(caseId, consultationId);
      // Same-pharmacy dossier linking by exact normalized RAMQ; never across tenants.
      store.linkRamq({
        consultationId, pharmacyId: pharmacy.id, privateAnswers: payload.privateAnswers, at,
      });
      if (payload.consent) {
        store.updateConsultationMeta({
          id: consultationId, pharmacyId: pharmacy.id, consentJson: JSON.stringify(payload.consent), at,
        });
      }
      // The optional patient reason category is the patient's own evidence, stored separately from the
      // pharmacist's assessed activity in the local worksheet.
      if (payload.reportedIntent) {
        const metaLayer = normalizeClinicalMetaInput({ pl67: emptyPl67(payload.reportedIntent) });
        if (!metaLayer.ok) throw new Error('intake-commit-failed');
        store.updateConsultationMeta({
          id: consultationId, pharmacyId: pharmacy.id, at,
          clinicalMetaJson: JSON.stringify(metaLayer.value),
        });
      }
      // The preferred window is claimed in the same transaction as the submission: it must still be
      // open and in the future, or the case stays a clean `submitted` request with a booking conflict.
      let booking = bookingReceipt(null, payload.preferredBlockId);
      if (payload.preferredBlockId) {
        const block = store.getBlockForPharmacy(pharmacy.id, payload.preferredBlockId);
        if (block && store.bookOpenBlock({
          pharmacyId: pharmacy.id, blockId: block.id, consultationId, at, nowMs: now().getTime(),
        })) {
          if (!store.setConsultationStatus(consultationId, 'booked', at)) throw new Error('intake-commit-failed');
          const stepMs = (store.getOpeningHours?.(pharmacy.id)?.slotMinutes ?? 30) * 60_000;
          booking = { booked: true, startsAt: block.startsAt, endsAt: block.startsAt + stepMs, conflict: false };
        }
      }
      store.addNotification({
        audience: 'staff', pharmacyId: pharmacy.id, consultationId,
        kind: 'consultation-submitted',
        payload: { consultationId, locale: payload.locale, kind: 'consultation' },
        createdAt: at,
      });
      return { ok: true, consultationId, idempotent: false, legacyOrigin: false, booking };
    });
  }

  function issueTracking(caseId) {
    if (trackingTtlMs === null) return null;
    // Only a case that actually reached `submitted` may carry tracking. A revoked or expired case keeps
    // its accepted clinical record and receipt, but never a usable read-only capability, no matter which
    // helper finalizes it.
    const current = intakeStore.getCase(caseId);
    if (!current || current.status !== 'submitted') return null;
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
    preferredBlockId, consentDetails, locale, intent,
  } = {}) {
    if (consent !== true) return fail('consent-required');
    if (!isSubmissionId(submissionId)) return fail('invalid-submission');
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    const intentProvided = intent !== undefined;
    const reportedIntent = intent === undefined || intent === null || intent === '' ? null : intent;
    if (reportedIntent !== null && !PL67_INTENTS.includes(reportedIntent)) return fail('invalid-intent');
    const preferred = preferredBlockId === undefined || preferredBlockId === null || preferredBlockId === ''
      ? null : String(preferredBlockId);
    if (preferred !== null && !BLOCK_ID.test(preferred)) return fail('invalid-block');
    let consentRecord = null;
    if (consentDetails !== undefined && consentDetails !== null) {
      if (typeof consentDetails !== 'object' || Array.isArray(consentDetails)) return fail('invalid-consent');
      for (const key of Object.keys(consentDetails)) if (!CONSENT_KEYS.includes(key)) return fail('invalid-consent');
      for (const key of CONSENT_KEYS) {
        if (consentDetails[key] !== undefined && typeof consentDetails[key] !== 'boolean') return fail('invalid-consent');
      }
      consentRecord = {
        collection: consentDetails.collection === true,
        recordRetention: consentDetails.recordRetention === true,
        deidentifiedAiHelp: consentDetails.deidentifiedAiHelp === true,
        consentedAt: stamp(),
        channel: 'web',
      };
    }
    const commentLayer = normalizeFinalComment(finalComment);
    if (!commentLayer.ok) return fail(commentLayer.code);
    const publicLayer = normalizeConsultationAnswers(publicAnswers, { requireComplete: true });
    if (!publicLayer.ok) return fail(publicLayer.code);
    const privateLayer = normalizePrivateAnswers(privateAnswers);
    if (!privateLayer.ok) return fail(privateLayer.code);
    for (const field of PUBLIC_PRIVATE_REQUIRED) {
      if (!privateLayer.answers[field]) return fail('private-layer-incomplete');
    }
    // The prior-file answer is required evidence on a public self-start submission: the patient must
    // state whether this pharmacy already holds a file. Staff-created and QR cases have their own paths.
    if (!['yes', 'no', 'unsure'].includes(privateLayer.answers.priorFile)) return fail('prior-file-required');
    const matchers = buildPrivateMatchers(privateLayer.answers);
    const comment = commentLayer.value === null ? null : redactPrivate(commentLayer.value, matchers);
    // The originating case this request can prove: a live or expired capability resolves, and a revoked
    // capability still identifies its case. Unknown capabilities prove none and can never bypass the case
    // or authorization of a known one.
    const resolved = resolveCapability(capability);
    const proof = resolved ? null : capabilityProof(capability);
    const caseRow = resolved ? resolved.row : proof?.caseRow ?? null;
    const caseId = caseRow?.id ?? null;
    // An older client that never sends the optional field keeps whatever the draft already holds.
    const effectiveIntent = intentProvided
      ? reportedIntent
      : (PL67_INTENTS.includes(caseRow?.reported_intent) ? caseRow.reported_intent : null);
    // The preferred window is part of the operation identity: the same submission id with a different
    // window is a different operation and is refused as a conflict rather than silently rebooked. The
    // consent record is written once at commit and is not part of the hash, so a replay from an older
    // client that predates consentDetails still reconciles to its own operation.
    const submissionHash = sha256(canonicalJson({
      public: publicLayer.answers, private: privateLayer.answers, comment: comment ?? undefined,
      ...(preferred ? { preferredBlockId: preferred } : {}),
      ...(effectiveIntent ? { reportedIntent: effectiveIntent }
        : (intentProvided ? { reportedIntent: null } : {})),
    }));

    // The language the patient reviewed in is the language of the committed record. It is metadata only
    // and is not part of the payload hash, so a replay with the same operation still reconciles.
    let caseLocale = caseRow?.locale ?? null;
    if (caseRow && isLocale(locale) && locale !== caseRow.locale) {
      intakeStore.setCaseLocale({ caseId: caseRow.id, locale, at: stamp() });
      caseRow.locale = locale;
      caseLocale = locale;
    }

    // One reconciliation over both stores before any success, receipt or status change.
    const outcome = operationOutcome(submissionId, submissionHash, caseId);
    if (!caseId) {
      // No capability proves any case. The only answer an unauthenticated caller can receive about a
      // foreign operation is its own exact receipt (same pharmacy, same canonical payload and a bound
      // origin); every mismatch is the same bounded reconciliation, so id alone reveals nothing and
      // allocates nothing.
      if (outcome.state !== 'bound' || outcome.legacyOrigin) return fail('intake-reconcile-required');
      event('intake-submit-recovered-from-ledger');
      return {
        ok: true, status: 'submitted', idempotent: true, submittedAt: stamp(),
        tracking: null, trackingUnavailable: true, recovered: true, booking: null,
      };
    }
    if (outcome.state === 'conflict') return fail('submission-conflict');
    if (outcome.state === 'legacy-ambiguous') return fail('intake-reconcile-required');
    const priorIntent = durableIntent(submissionId);
    if (priorIntent) {
      if (priorIntent.pharmacy_id !== pharmacy.id || priorIntent.payload_hash !== submissionHash
        || priorIntent.case_id !== caseId) return fail('submission-conflict');
    }
    if (outcome.state === 'bound') {
      return finalizeKnownCase({
        caseRow,
        submissionId,
        submissionHash,
        payload: {
          locale: caseRow.locale,
          publicAnswers: publicLayer.answers,
          privateAnswers: privateLayer.answers,
          finalComment: comment,
          reportedIntent: effectiveIntent,
        },        outcome,
        preferredBlockId: preferred,
      });
    }
    if (!resolved) {
      // The form capability is revoked or expired. An accepted intent may still commit under its own
      // case, so it is never called unsent; a case that is still active may get a new capability from
      // staff, so only a terminal case can answer unsent.
      if (priorIntent) return fail('intake-reconcile-required');
      return closedCaseOutcome({ caseRow, submissionId, submissionHash });
    }

    const payload = {
      locale: caseLocale ?? resolved.row.locale,
      publicAnswers: publicLayer.answers,
      privateAnswers: privateLayer.answers,
      finalComment: comment,
      preferredBlockId: preferred,
      consent: consentRecord,
      reportedIntent: effectiveIntent,
    };

    // Step 1: durable intent. The checks are repeated inside this write transaction, because another
    // process may have accepted or committed the same submission id since the read above.
    const prepared = intakeStore.tx(() => {
      const recheck = operationOutcome(submissionId, submissionHash, caseId);
      if (recheck.state === 'conflict') return { code: 'submission-conflict' };
      if (recheck.state === 'legacy-ambiguous') return { code: 'intake-reconcile-required' };
      if (recheck.state === 'bound') return { bound: recheck };
      const otherIntent = durableIntent(submissionId);
      if (otherIntent) {
        if (otherIntent.pharmacy_id !== pharmacy.id || otherIntent.payload_hash !== submissionHash
          || otherIntent.case_id !== caseId) return { code: 'submission-conflict' };
      }
      const current = intakeStore.getCase(caseId);
      if (!current || current.pharmacy_id !== pharmacy.id) return { code: 'intake-reconcile-required' };
      const existing = intakeStore.getSubmissionByCase(current.id);
      if (existing) {
        if (existing.submission_id !== submissionId) return { code: 'already-submitted' };
        if (existing.payload_hash !== submissionHash) return { code: 'submission-conflict' };
        if (existing.state === 'committed') return { code: 'intake-reconcile-required' };
        return { existing, current };
      }
      // A terminal case (expired/revoked) with no receipt and no intent is routed through the same
      // read-only reconciliation as a closedCaseOutcome: only the exact capability proof, the terminal
      // case and both empty ledgers may answer intake-unsent. Other lifecycle blocks keep their code.
      // This also covers the FIRST expiry transition (openCase just marked it) and every exact retry.
      const blocked = openCase(current);
      if (blocked) {
        if (blocked.code === 'intake-expired' || blocked.code === 'intake-revoked') return { closed: true };
        return { code: blocked.code };
      }
      if (current.revision !== revision) return { code: 'revision-conflict' };
      if (intentProvided) intakeStore.setCaseIntent({ caseId: current.id, reportedIntent: effectiveIntent, at: stamp() });
      try {
        intakeStore.insertSubmission({
          caseId: current.id, pharmacyId: pharmacy.id, submissionId,
          payloadHash: submissionHash, at: stamp(),
        });
      } catch (error) {
        if (/UNIQUE/i.test(String(error?.message ?? ''))) return { code: 'submission-conflict' };
        throw error;
      }
      return { existing: intakeStore.getSubmissionByCase(current.id), current, fresh: true };
    });
    if (prepared.code) return fail(prepared.code);
    if (prepared.closed) {
      const closedCase = intakeStore.getCase(caseId);
      if (!closedCase) return fail('intake-reconcile-required');
      return closedCaseOutcome({ caseRow: closedCase, submissionId, submissionHash });
    }
    if (prepared.bound) {
      return finalizeKnownCase({
        caseRow: intakeStore.getCase(caseId), submissionId, submissionHash, payload, outcome: prepared.bound,
        preferredBlockId: preferred,
      });
    }

    // Step 2: the authoritative commit. It is safe to retry the exact same operation.
    intakeStore.setSubmissionState({ caseId: prepared.current.id, state: 'committing', at: stamp() });
    let committed;
    try {
      committed = commitToClinical({ payload, submissionId, submissionHash, caseId: prepared.current.id });
    } catch (error) {
      intakeStore.setSubmissionState({
        caseId: prepared.current.id, state: 'failed', error: String(error?.message ?? 'commit-failed').slice(0, 200), at: stamp(),
      });
      event('intake-submit-failed', { caseId: prepared.current.id });
      return fail('intake-unavailable');
    }
    if (committed.conflict) {
      // The clinical ledger already holds this submission id for a different operation. Never mark this
      // unrelated case submitted, issue tracking or alter the clinical record.
      intakeStore.setSubmissionState({
        caseId: prepared.current.id, state: 'failed', error: 'submission-conflict', at: stamp(),
      });
      event('intake-submit-conflict', { caseId: prepared.current.id });
      return fail('submission-conflict');
    }
    const verified = operationOutcome(submissionId, submissionHash, prepared.current.id);
    if (verified.state !== 'bound' || verified.consultationId !== committed.consultationId) {
      return fail('intake-reconcile-required');
    }

    // Step 3: the receipt is confirmed and the temporary form stops being editable. A failure here is
    // NOT "unsent": the clinical case exists, so the caller must keep the exact pending operation and
    // replay it. The retry finds the consulting row (idempotent by submission id) and finalizes it.
    let tracking;
    try {
      tracking = intakeStore.tx(() => {
        const at = stamp();
        // Re-read the case inside the same write transaction that confirms the receipt: an operator can
        // revoke the case while the clinical write is blocked on its own lock. The accepted clinical
        // record and receipt stay, but a revoked case is not resurrected and gets no tracking capability.
        const current = intakeStore.getCase(prepared.current.id);
        if (!current || current.pharmacy_id !== pharmacy.id) throw new Error('case-missing');
        intakeStore.setSubmissionState({
          caseId: current.id, state: 'committed', consultationId: committed.consultationId, at,
        });
        if (current.status === 'revoked') {
          intakeStore.revokeTracking({ caseId: current.id, at });
          event('intake-submit-receipt-revoked', { caseId: current.id });
          return null;
        }
        if (intakeStore.markCaseSubmitted({ caseId: current.id, at }) === false) {
          // A terminal transition (expired) won the race: keep the receipt, claim no submitted case and
          // issue no usable capability.
          intakeStore.revokeTracking({ caseId: current.id, at });
          event('intake-submit-receipt-closed', { caseId: current.id });
          return null;
        }
        intakeStore.revokeCapabilities({ caseId: current.id, at });
        if (committed.idempotent === true) {
          event('intake-submit-reconciled', { caseId: current.id });
        } else {
          event('intake-submitted', { caseId: current.id });
        }
        return issueTracking(current.id);
      });
    } catch (error) {
      event('intake-receipt-failed', { caseId: prepared.current.id, consultationId: committed.consultationId });
      return fail('intake-reconcile-required');
    }
    return {
      ok: true, status: 'submitted', submittedAt: stamp(), tracking,
      trackingUnavailable: tracking === null,
      idempotent: false,
      booking: committed.booking ?? null,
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
    const attempts = Array.isArray(consultation.contactAttempts) ? consultation.contactAttempts : [];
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
      // Patient-safe contact state: a count and the last recorded outcome. No staff name, note,
      // timestamp or internal id travels with it.
      contactAttemptCount: attempts.length,
      lastContactOutcome: attempts.length ? attempts[attempts.length - 1].outcome : null,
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
    // The transition is the gate: if another process finalized the case first, nothing is revoked and
    // no tracking link is destroyed for a case that already reached `submitted`.
    const revoked = intakeStore.tx(() => {
      if (intakeStore.setCaseStatus({ caseId: row.id, status: 'revoked', at }) !== true) return false;
      intakeStore.revokeCapabilities({ caseId: row.id, at });
      intakeStore.revokeTracking({ caseId: row.id, at });
      return true;
    });
    if (!revoked) return fail('intake-invalid');
    event('intake-revoked', { caseId: row.id });
    return { ok: true, ref: row.id.slice(0, 8), status: 'revoked' };
  }

  function staffReissueTracking({ pharmacyId, caseId } = {}) {
    const row = staffCase(pharmacyId, caseId);
    if (!row) return fail('intake-not-found');
    if (row.status === 'revoked') return fail('intake-revoked');
    const submission = intakeStore.getSubmissionByCase(row.id);
    if (!submission || submission.state !== 'committed') return fail('intake-invalid');
    const tracking = intakeStore.tx(() => issueTracking(row.id));
    if (!tracking) return fail('tracking-unavailable');
    event('tracking-reissued', { caseId: row.id });
    // The read-only link must carry the key its issuer authenticated, or the public page cannot tell a
    // substituted directory key from the pharmacy's own. The fingerprint is public.
    return { ok: true, ref: row.id.slice(0, 8), keyId, tracking };
  }

  // Housekeeping must never delete an unconfirmed handoff.
  function purge() {
    return intakeStore.purgeTransient({ at: stamp(), receiptRetentionMs });
  }

  return {
    createIntake, verifyKey, keyVerificationValid, load, save, submit, slots, trackingStatus,
    staffList, staffExtend, staffRevoke, staffReissueTracking,
    purge, definitionFor,
    supportedLocales: LOCALES.filter((locale) => INTAKE_COPY[locale]),
  };
}
