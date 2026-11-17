// Synthetic consultation service: patient accounts, two-layer consultations, payload-bound
// submission, notifications and the pharmacist read model. No graph, no provider unless configured,
// no mailer. Every method takes the account or pharmacy from a verified session supplied by HTTP.
import { createHash, randomBytes as nodeRandomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fail } from '../identity.mjs';
import {
  LOCALES, isLocale, normalizeEmail, normalizePrivateAnswers, normalizeConsultationAnswers,
  buildSummary, presenceFlags, STATUSES, CASE_KINDS, FORM_VERSIONS, NEW_RX_FORM_VERSION,
  questionsFor, normalizeAnswersFor, buildNewRxSummary, normalizeFinalComment, missingQuestionsFor,
  FOLLOW_UP_PRIORITIES,
} from './schema.mjs';
import { buildPrivateMatchers, redactPrivate as redactPrivateValue } from './privacy.mjs';
import { SLOT_MS } from './store.mjs';
import { assistantStatus, runAssistantTurn, staticTurn, openingQuestion, closingQuestion } from './assistant.mjs';
import { catalogFor } from './i18n.mjs';
import { encryptBackup, decryptBackup, MAX_BACKUP_BYTES } from './backup.mjs';
import { isSubmissionId, isSubmissionHash } from '../shared/submission-id.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Fixed throwaway hash used to pay the scrypt cost on an unknown account. This is timing parity for
// the 401 body, not a security guarantee.
const TIMING_PARITY_HASH = `${'00'.repeat(16)}:${'00'.repeat(64)}`;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const OPERATION = /^[A-Za-z0-9-]{8,64}$/;
const PASSWORD_MIN = 10;
const PASSWORD_MAX = 256;
const MESSAGE_MAX = 2000;
const NOTE_MAX = 4000;
const SESSION_TTL = 8 * 60 * 60 * 1000;
const RESET_TTL = 30 * 60 * 1000;
const HOLD_MS = 10 * 60 * 1000;
const MAX_RANGE = 16;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// A callback window is a 30-minute step aligned to :00/:30 in America/Toronto. Toronto is UTC-4/-5,
// but the check reads the real local clock so a future offset change cannot silently pass.
const TORONTO_CLOCK = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function isAlignedSlot(startsAt) {
  if (!Number.isSafeInteger(startsAt) || startsAt % 1000 !== 0) return false;
  if (startsAt % 60_000 !== 0) return false;
  const parts = Object.fromEntries(TORONTO_CLOCK.formatToParts(new Date(startsAt)).map((part) => [part.type, part.value]));
  return parts.second === '00' && (parts.minute === '00' || parts.minute === '30');
}

// A refused transition must roll back anything already written in the same transaction, so refusals
// inside store.tx are thrown and converted back to codes-only responses at the boundary.
class Refusal extends Error {}

function attempt(fn) {
  try {
    return fn();
  } catch (error) {
    if (error instanceof Refusal) return fail(error.message);
    throw error;
  }
}

// One operation contract for staff assistance, used by the write path and by restore verification.
// It binds the case, tenant, verified actor, base revision and the exact normalized payload/comment,
// so a replayed identity cannot mean a different operation.
function amendmentBinding({
  consultationId, pharmacyId, actor, baseRevision, publicAnswers, privateAnswers, comment,
}) {
  return sha256(canonicalJson({
    caseId: consultationId, pharmacyId, actor, baseRevision,
    public: publicAnswers, private: privateAnswers, comment: comment ?? null,
  }));
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function hashPassword(password, salt = nodeRandomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyPassword(password, encoded) {
  const [salt, hex] = String(encoded || '').split(':');
  if (!salt || !/^[a-f0-9]{128}$/.test(hex || '') || typeof password !== 'string' || password.length > PASSWORD_MAX) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, expected);
}

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').trim();
  if (!text || text.length > max) return null;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text)) return null;
  return text;
}

// A restore payload is untrusted even after decryption: it is validated field by field and bounded
// before any row is written.
const BACKUP_LIMITS = Object.freeze({
  consultations: 5000, messages: 20000, notes: 20000, notifications: 20000, blocks: 10000,
  labs: 20000, reviews: 20000, followUps: 20000, amendments: 20000,
});
const BLOCK_STATES = new Set(['open', 'held', 'booked', 'cancelled']);
const LAB_SOURCES = new Set(['dsq', 'manual']);
const LAB_AVAILABILITY = new Set(['available', 'not-available', 'not-checked']);
const FOLLOW_UP_STATE = new Set(['pending', 'completed', 'cancelled']);
const asString = (value, max) => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : null);
const asTimestamp = (value) => (typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value)) ? value : null);
const asDateOnly = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? value : null;
};
const asJsonObject = (value, max) => {
  if (typeof value !== 'string' || value.length > max) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? value : null;
  } catch { return null; }
};

function validateBackupRows(data, pharmacyId) {
  const refuse = () => { throw new Error('backup-invalid'); };
  if (!data || typeof data !== 'object' || Array.isArray(data)) refuse();
  const { consultations, messages, notes, notifications, blocks } = data;
  // Version-1 backups predate the new rows; an absent collection is read as empty, never invented.
  const labs = data.labs ?? [];
  const reviews = data.reviews ?? [];
  const followUps = data.followUps ?? [];
  const amendments = data.amendments ?? [];
  if (![consultations, messages, notes, notifications, blocks, labs, reviews, followUps, amendments].every(Array.isArray)) refuse();
  if (consultations.length > BACKUP_LIMITS.consultations || messages.length > BACKUP_LIMITS.messages
    || notes.length > BACKUP_LIMITS.notes || notifications.length > BACKUP_LIMITS.notifications
    || blocks.length > BACKUP_LIMITS.blocks || labs.length > BACKUP_LIMITS.labs
    || reviews.length > BACKUP_LIMITS.reviews || followUps.length > BACKUP_LIMITS.followUps
    || amendments.length > BACKUP_LIMITS.amendments) refuse();
  const ids = new Set();
  const rows = consultations.map((row) => {
    if (!row || typeof row !== 'object') refuse();
    const id = asString(row.id, 64);
    if (!id || ids.has(id)) refuse();
    ids.add(id);
    if (row.pharmacy_id !== pharmacyId || !STATUSES.includes(row.status) || !isLocale(row.locale)) refuse();
    if (!asString(row.account_id, 64) || !Number.isInteger(row.revision) || row.revision < 0) refuse();
    if (row.follow_up !== 0 && row.follow_up !== 1) refuse();
    const kind = row.kind ?? 'consultation';
    if (!CASE_KINDS.includes(kind)) refuse();
    const formVersion = row.form_version ?? FORM_VERSIONS[kind];
    if (formVersion !== FORM_VERSIONS[kind]) refuse();
    const publicAnswers = asJsonObject(row.public_answers, 65536);
    const privateAnswers = asJsonObject(row.private_answers, 65536);
    const summary = row.summary === null ? null : asJsonObject(row.summary, 65536);
    const transcriptFlags = row.transcript_flags === null ? null : asJsonObject(row.transcript_flags, 16384);
    if (!publicAnswers || !privateAnswers) refuse();
    if ((summary === null && row.summary !== null) || (transcriptFlags === null && row.transcript_flags !== null)) refuse();
    if (!asTimestamp(row.created_at) || !asTimestamp(row.updated_at)) refuse();
    const finalComment = row.final_comment === null || row.final_comment === undefined
      ? null : asString(row.final_comment, 1000);
    if (finalComment === null && row.final_comment !== null && row.final_comment !== undefined) refuse();
    const originalPublic = row.original_public_answers === null || row.original_public_answers === undefined
      ? null : asJsonObject(row.original_public_answers, 65536);
    const originalPrivate = row.original_private_answers === null || row.original_private_answers === undefined
      ? null : asJsonObject(row.original_private_answers, 65536);
    const baselinePublic = row.baseline_public_answers === null || row.baseline_public_answers === undefined
      ? null : asJsonObject(row.baseline_public_answers, 65536);
    const baselinePrivate = row.baseline_private_answers === null || row.baseline_private_answers === undefined
      ? null : asJsonObject(row.baseline_private_answers, 65536);
    const submittedPublic = row.submitted_public_answers === null || row.submitted_public_answers === undefined
      ? null : asJsonObject(row.submitted_public_answers, 65536);
    const submittedPrivate = row.submitted_private_answers === null || row.submitted_private_answers === undefined
      ? null : asJsonObject(row.submitted_private_answers, 65536);
    if (row.original_public_answers != null && !originalPublic) refuse();
    if (row.original_private_answers != null && !originalPrivate) refuse();
    if ((originalPublic === null) !== (originalPrivate === null)) refuse();
    if ((baselinePublic === null) !== (baselinePrivate === null)) refuse();
    if ((submittedPublic === null) !== (submittedPrivate === null)) refuse();
    const originalSource = row.original_source ?? null;
    if (originalSource !== null && !['patient-submission', 'pre-assist-baseline', 'public-intake'].includes(originalSource)) refuse();
    // The submission ledger identity is one exact operation. A present value must match the canonical
    // contract exactly: silently coercing or nulling an accepted id would let a restore and a replay
    // commit the same operation twice. Missing/null stays a genuine legacy ambiguity.
    const submissionId = row.submission_id === null || row.submission_id === undefined
      ? null : (isSubmissionId(row.submission_id) ? row.submission_id : null);
    if (submissionId === null && row.submission_id !== null && row.submission_id !== undefined) refuse();
    const submissionHash = row.submission_hash === null || row.submission_hash === undefined
      ? null : (isSubmissionHash(row.submission_hash) ? row.submission_hash : null);
    if (submissionHash === null && row.submission_hash !== null && row.submission_hash !== undefined) refuse();
    // The ledger always records the id and its canonical payload hash together.
    if ((submissionId === null) !== (submissionHash === null)) refuse();
    // The originating public-intake case binds that exact operation to one case. It is only meaningful
    // on a recorded public-intake submission; an origin without one is a corrupt binding, not a legacy
    // row, and is refused rather than restored as a guessing surface.
    const intakeCaseId = row.intake_case_id === null || row.intake_case_id === undefined
      ? null : (typeof row.intake_case_id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(row.intake_case_id)
        ? row.intake_case_id : null);
    if (intakeCaseId === null && row.intake_case_id !== null && row.intake_case_id !== undefined) refuse();
    if (intakeCaseId !== null && (originalSource !== 'public-intake' || submissionId === null)) refuse();
    return {
      id, account_id: row.account_id, pharmacy_id: pharmacyId, status: row.status, locale: row.locale,
      revision: row.revision, public_answers: publicAnswers, private_answers: privateAnswers,
      summary, submission_id: submissionId,
      submission_hash: submissionHash, transcript_flags: transcriptFlags,
      created_at: row.created_at, updated_at: row.updated_at,
      submitted_at: row.submitted_at === null ? null : asTimestamp(row.submitted_at),
      completed_at: row.completed_at === null ? null : asTimestamp(row.completed_at),
      follow_up: row.follow_up, kind, form_version: formVersion, final_comment: finalComment,
      hidden_at: row.hidden_at === null || row.hidden_at === undefined ? null : asTimestamp(row.hidden_at),
      original_public_answers: originalPublic, original_private_answers: originalPrivate,
      original_source: originalSource,
      baseline_public_answers: baselinePublic, baseline_private_answers: baselinePrivate,
      baseline_captured_at: row.baseline_captured_at === null || row.baseline_captured_at === undefined
        ? null : asTimestamp(row.baseline_captured_at),
      submitted_public_answers: submittedPublic, submitted_private_answers: submittedPrivate,
      intake_case_id: intakeCaseId,
    };
  });
  const messageRows = messages.map((row) => {
    if (!row || typeof row !== 'object' || !ids.has(row.consultation_id)) refuse();
    if (row.role !== 'assistant' && row.role !== 'patient') refuse();
    if (!isLocale(row.locale) || !asString(row.content, 8000) || !asTimestamp(row.created_at)) refuse();
    return {
      consultation_id: row.consultation_id, role: row.role, locale: row.locale,
      content: row.content, created_at: row.created_at,
    };
  });
  const noteRows = notes.map((row) => {
    if (!row || typeof row !== 'object' || row.pharmacy_id !== pharmacyId || !ids.has(row.consultation_id)) refuse();
    if (!asString(row.staff_user, 60) || !asString(row.body, 4000) || !asTimestamp(row.created_at)) refuse();
    return {
      consultation_id: row.consultation_id, staff_user: row.staff_user,
      pharmacy_id: pharmacyId, body: row.body, created_at: row.created_at,
    };
  });
  const notificationRows = notifications.map((row) => {
    if (!row || typeof row !== 'object' || row.pharmacy_id !== pharmacyId || !ids.has(row.consultation_id)) refuse();
    if (row.audience !== 'staff' && row.audience !== 'patient') refuse();
    if (!asString(row.kind, 40) || !asJsonObject(row.payload_json, 16384) || !asTimestamp(row.created_at)) refuse();
    if (row.read_at !== null && !asTimestamp(row.read_at)) refuse();
    return {
      audience: row.audience, pharmacy_id: pharmacyId, consultation_id: row.consultation_id,
      kind: row.kind, payload_json: row.payload_json, created_at: row.created_at, read_at: row.read_at,
    };
  });
  const followUpIds = new Set();
  const followUpRows = followUps.map((row) => {
    if (!row || typeof row !== 'object' || row.pharmacy_id !== pharmacyId || !ids.has(row.consultation_id)) refuse();
    const id = asString(row.id, 64);
    if (!id || followUpIds.has(id) || !FOLLOW_UP_STATE.has(row.status)) refuse();
    followUpIds.add(id);
    if (!Number.isInteger(row.revision) || row.revision < 0) refuse();
    if (!FOLLOW_UP_PRIORITIES.includes(row.priority)) refuse();
    if (row.due_on !== null && row.due_on !== undefined && !asDateOnly(row.due_on)) refuse();
    if (!asString(row.created_by, 60) || !asTimestamp(row.created_at) || !asTimestamp(row.updated_at)) refuse();
    if (row.note !== null && row.note !== undefined && typeof row.note !== 'string') refuse();
    if (row.note && row.note.length > 4000) refuse();
    return {
      id, consultation_id: row.consultation_id, pharmacy_id: pharmacyId, status: row.status,
      due_on: row.due_on ?? null, priority: row.priority, note: row.note ?? null, revision: row.revision,
      created_by: row.created_by, created_at: row.created_at, updated_at: row.updated_at,
      completed_at: row.completed_at ?? null, cancelled_at: row.cancelled_at ?? null,
      legacy: row.legacy ? 1 : 0,
    };
  });
  const labIds = new Set();
  const labRows = labs.map((row) => {
    if (!row || typeof row !== 'object' || row.pharmacy_id !== pharmacyId || !ids.has(row.consultation_id)) refuse();
    const id = asString(row.id, 64);
    if (!id || labIds.has(id)) refuse();
    labIds.add(id);
    if (!asString(row.analyte, 80) || !LAB_SOURCES.has(row.source) || !LAB_AVAILABILITY.has(row.availability)) refuse();
    if (row.availability === 'available' ? !asString(row.value, 80) : !(row.value === null || row.value === undefined)) refuse();
    if (row.value && row.value.length > 80) refuse();
    if (row.unit !== null && row.unit !== undefined && (typeof row.unit !== 'string' || row.unit.length > 20)) refuse();
    if (row.collected_on !== null && row.collected_on !== undefined && !asDateOnly(row.collected_on)) refuse();
    if (row.reference_range !== null && row.reference_range !== undefined
      && (typeof row.reference_range !== 'string' || row.reference_range.length > 80)) refuse();
    if (row.note !== null && row.note !== undefined && (typeof row.note !== 'string' || row.note.length > 2000)) refuse();
    if (!asString(row.actor, 60) || !asTimestamp(row.created_at)) refuse();
    return {
      id, consultation_id: row.consultation_id, pharmacy_id: pharmacyId, analyte: row.analyte,
      value: row.value ?? null, unit: row.unit ?? null, collected_on: row.collected_on ?? null,
      reference_range: row.reference_range ?? null, source: row.source, availability: row.availability,
      note: row.note ?? null, actor: row.actor, created_at: row.created_at,
    };
  });
  const reviewIds = new Set();
  const reviewRows = reviews.map((row) => {
    if (!row || typeof row !== 'object' || row.pharmacy_id !== pharmacyId || !ids.has(row.consultation_id)) refuse();
    const id = asString(row.id, 64);
    if (!id || reviewIds.has(id)) refuse();
    reviewIds.add(id);
    if (!asString(row.reviewer, 60) || row.role !== 'pharmacist' || !/^[a-f0-9]{64}$/.test(String(row.digest ?? ''))) refuse();
    if (!Number.isInteger(row.revision) || row.revision < 0 || !asTimestamp(row.created_at)) refuse();
    if (row.superseded_at !== null && row.superseded_at !== undefined && !asTimestamp(row.superseded_at)) refuse();
    return {
      id, consultation_id: row.consultation_id, pharmacy_id: pharmacyId, reviewer: row.reviewer,
      role: row.role, digest: row.digest, revision: row.revision, created_at: row.created_at,
      superseded_at: row.superseded_at ?? null, superseded_reason: row.superseded_reason ?? null,
    };
  });
  const blockIds = new Set();
  const blockRows = blocks.map((row) => {
    if (!row || typeof row !== 'object' || row.pharmacy_id !== pharmacyId) refuse();
    const id = asString(row.id, 64);
    if (!id || blockIds.has(id) || !BLOCK_STATES.has(row.state)) refuse();
    blockIds.add(id);
    if (!Number.isSafeInteger(row.starts_at) || !Number.isInteger(row.revision)) refuse();
    if (row.consultation_id !== null && !ids.has(row.consultation_id)) refuse();
    if (row.follow_up_id !== null && row.follow_up_id !== undefined && !followUpIds.has(row.follow_up_id)) refuse();
    if (row.consultation_id && row.follow_up_id) refuse();
    if (!asString(row.created_by, 60) || !asTimestamp(row.created_at) || !asTimestamp(row.updated_at)) refuse();
    if (row.hold_expires_at !== null && !Number.isSafeInteger(row.hold_expires_at)) refuse();
    return {
      id, pharmacy_id: pharmacyId, starts_at: row.starts_at, state: row.state,
      consultation_id: row.consultation_id, follow_up_id: row.follow_up_id ?? null,
      hold_expires_at: row.hold_expires_at,
      created_by: row.created_by, created_at: row.created_at, updated_at: row.updated_at,
      revision: row.revision,
    };
  });
  const amendmentIds = new Set();
  const amendmentRows = amendments.map((row) => {
    if (!row || typeof row !== 'object' || row.pharmacy_id !== pharmacyId || !ids.has(row.consultation_id)) refuse();
    const id = asString(row.id, 64);
    if (!id || amendmentIds.has(id)) refuse();
    amendmentIds.add(id);
    if (!asString(row.actor, 60) || !asString(row.operation_id, 64) || !/^[a-f0-9]{64}$/.test(String(row.binding_hash ?? ''))) refuse();
    if (!Number.isInteger(row.base_revision) || !Number.isInteger(row.resulting_revision)
      || row.resulting_revision <= row.base_revision) refuse();
    if (!asJsonObject(row.public_answers, 65536) || !asJsonObject(row.private_answers, 65536)) refuse();
    if (row.comment !== null && row.comment !== undefined
      && (typeof row.comment !== 'string' || row.comment.length > 1000)) refuse();
    if (!asTimestamp(row.created_at)) refuse();
    return {
      id, consultation_id: row.consultation_id, pharmacy_id: pharmacyId, actor: row.actor,
      comment: row.comment ?? null,
      base_revision: row.base_revision, resulting_revision: row.resulting_revision,
      operation_id: row.operation_id, binding_hash: row.binding_hash,
      public_answers: row.public_answers, private_answers: row.private_answers, created_at: row.created_at,
    };
  });
  // Local staff authentication travels with the pharmacy's encrypted backup so a restore returns a
  // usable, correctly scoped auth state without a central service. An absent block is a backup made
  // before this field existed: existing local auth is left untouched, never invented or cleared.
  let staffRows = null;
  if (data.staff !== undefined && data.staff !== null) {
    const staff = data.staff;
    if (!staff || typeof staff !== 'object' || Array.isArray(staff)) refuse();
    if (!Array.isArray(staff.credentials) || staff.credentials.length > 500) refuse();
    const names = new Set();
    const credentials = staff.credentials.map((row) => {
      if (!row || typeof row !== 'object') refuse();
      const username = asString(row.username, 60);
      if (!username || names.has(username)) refuse();
      names.add(username);
      if (row.password_hash !== null && row.password_hash !== undefined
        && !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(String(row.password_hash))) refuse();
      if (row.role !== null && row.role !== undefined && row.role !== 'pharmacist') refuse();
      if (row.disabled_at !== null && row.disabled_at !== undefined && !asTimestamp(row.disabled_at)) refuse();
      if (!Number.isInteger(row.session_epoch) || row.session_epoch < 0) refuse();
      if (!asTimestamp(row.updated_at)) refuse();
      return {
        username, password_hash: row.password_hash ?? null, role: row.role ?? null,
        disabled_at: row.disabled_at ?? null, session_epoch: row.session_epoch, updated_at: row.updated_at,
      };
    });
    let recovery = null;
    if (staff.recovery !== null && staff.recovery !== undefined) {
      if (!staff.recovery || typeof staff.recovery !== 'object' || Array.isArray(staff.recovery)) refuse();
      if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(String(staff.recovery.credential_hash ?? ''))) refuse();
      if (!asTimestamp(staff.recovery.created_at)) refuse();
      if (staff.recovery.used_at !== null && staff.recovery.used_at !== undefined
        && !asTimestamp(staff.recovery.used_at)) refuse();
      recovery = {
        credential_hash: staff.recovery.credential_hash,
        created_at: staff.recovery.created_at,
        used_at: staff.recovery.used_at ?? null,
      };
    }
    staffRows = { credentials, recovery };
  }
  return {
    consultations: rows, messages: messageRows, notes: noteRows,
    notifications: notificationRows, blocks: blockRows,
    labs: labRows, reviews: reviewRows, followUps: followUpRows, amendments: amendmentRows,
    staff: staffRows,
  };
}


export function createConsultationService({
  store, now = () => new Date(), randomBytes = nodeRandomBytes,
  sessionTtlMs = SESSION_TTL, resetTtlMs = RESET_TTL,
  assistantTransport = null, apiKey = process.env.DEEPSEEK_API_KEY,
  backupKey = null, backupDir = null,
  // Trusted clinical-role mapping for restoring attestations: (username, pharmacyId) => role|null.
  // Imported logins are not qualified by default; tests inject a synthetic mapping.
  staffRoleResolver = () => null,
} = {}) {
  if (!store || typeof store.tx !== 'function') throw new Error('Persistent store required');
  if (!Number.isInteger(sessionTtlMs) || sessionTtlMs < 60_000) throw new Error('Invalid session TTL');
  if (!Number.isInteger(resetTtlMs) || resetTtlMs < 60_000) throw new Error('Invalid reset TTL');
  if (backupKey !== null && (!Buffer.isBuffer(backupKey) || backupKey.length !== 32)) {
    throw new Error('Invalid consultation backup key');
  }
  if (backupKey !== null && (typeof backupDir !== 'string' || !backupDir)) {
    throw new Error('Consultation backup directory required with a key');
  }

  const stamp = () => now().toISOString();
  const secret = () => randomBytes(32).toString('base64url');
  const expires = (ms) => new Date(now().getTime() + ms).toISOString();
  const status = () => assistantStatus({ apiKey });

  function validatePassword(password) {
    if (typeof password !== 'string') return 'weak-password';
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) return 'weak-password';
    return null;
  }

  function accountView(account) {
    return {
      locale: account.locale, email: account.emailNormalized,
      notifyEmail: account.notifyEmail ?? null,
      notifyEmailVerified: Boolean(account.notifyEmailVerifiedAt),
      // No mailer exists: this is a capability state, never a "sent" claim.
      emailDelivery: 'unconfigured',
    };
  }

  function setNotifyEmail({ accountId, email } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    const normalized = normalizeEmail(email);
    if (!normalized) return fail('invalid-email');
    if (!store.setNotifyEmail(accountId, normalized)) return fail('account-not-found');
    return {
      ok: true, notifyEmail: normalized, notifyEmailVerified: false, emailDelivery: 'unconfigured',
    };
  }

  function openSession(account) {
    const token = secret();
    const session = {
      id: randomUUID(), accountId: account.id, tokenHash: sha256(token),
      csrf: randomBytes(18).toString('base64url'), createdAt: stamp(), expiresAt: expires(sessionTtlMs),
    };
    store.insertPatientSession(session);
    return { ok: true, token, csrf: session.csrf, account: accountView(account) };
  }

  // ---- accounts ----
  function register({ email, password, locale } = {}) {
    const normalized = normalizeEmail(email);
    if (!normalized) return fail('invalid-email');
    const weak = validatePassword(password);
    if (weak) return fail(weak);
    if (!isLocale(locale)) return fail('invalid-locale');
    if (store.findAccountByEmail(normalized)) return fail('account-exists');
    const account = {
      id: randomUUID(), emailNormalized: normalized, passwordHash: hashPassword(password),
      locale, createdAt: stamp(),
    };
    return store.tx(() => {
      try {
        store.insertAccount(account);
      } catch (error) {
        if (/UNIQUE/i.test(String(error?.message || ''))) return fail('account-exists');
        throw error;
      }
      return openSession(account);
    });
  }

  function login({ email, password } = {}) {
    const normalized = normalizeEmail(email);
    if (!normalized) return fail('invalid-credentials');
    if (typeof password !== 'string' || password.length > PASSWORD_MAX) return fail('invalid-credentials');
    const account = store.findAccountByEmail(normalized);
    // Timing parity: a miss runs the same scrypt verification as a wrong password, so the identical
    // 401 does not reveal whether the account exists.
    if (!account || account.disabledAt) {
      verifyPassword(password, TIMING_PARITY_HASH);
      return fail('invalid-credentials');
    }
    if (!verifyPassword(password, account.passwordHash)) return fail('invalid-credentials');
    return openSession(account);
  }

  function sessionFromToken(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null;
    const session = store.findPatientSessionByHash(sha256(token));
    if (!session || session.revokedAt || now().getTime() >= Date.parse(session.expiresAt)) return null;
    const account = store.getAccount(session.accountId);
    if (!account || account.disabledAt) return null;
    return { session, account };
  }

  function logout({ session } = {}) {
    if (!session) return fail('unauthenticated');
    store.revokePatientSession(session.id, stamp());
    return { ok: true };
  }

  // No mailer is configured. The HTTP endpoint refuses explicitly and never creates or echoes a token.
  function requestReset() {
    return fail('mail-unavailable');
  }

  // Used by tests and by a future mailer integration; never exposed over HTTP while mail is absent.
  function issueResetToken({ accountId } = {}) {
    const account = store.getAccount(String(accountId ?? ''));
    if (!account || account.disabledAt) return fail('account-not-found');
    const token = secret();
    const record = {
      id: randomUUID(), accountId: account.id, tokenHash: sha256(token),
      createdAt: stamp(), expiresAt: expires(resetTtlMs),
    };
    store.insertResetToken(record);
    return { ok: true, token, expiresAt: record.expiresAt };
  }

  function resetPassword({ token, password } = {}) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return fail('reset-invalid');
    const weak = validatePassword(password);
    if (weak) return fail(weak);
    return store.tx(() => {
      const record = store.findResetTokenByHash(sha256(token));
      if (!record || record.usedAt || now().getTime() >= Date.parse(record.expiresAt)) return fail('reset-invalid');
      if (!store.consumeResetToken(record.id, stamp())) return fail('reset-invalid');
      store.setAccountPassword(record.accountId, hashPassword(password));
      // A password reset invalidates every existing patient session for that account.
      store.revokePatientSessionsForAccount(record.accountId, stamp());
      return { ok: true };
    });
  }

  // ---- consultations ----
  function listPharmacies() {
    return { ok: true, pharmacies: store.listPharmacies() };
  }

  function patientConsultationView(consultation, { booking = null, unread = 0 } = {}) {
    return {
      id: consultation.id, status: consultation.status, locale: consultation.locale,
      revision: consultation.revision, pharmacyId: consultation.pharmacyId,
      kind: consultation.kind, formVersion: consultation.formVersion,
      publicAnswers: consultation.publicAnswers, privateAnswers: consultation.privateAnswers,
      summary: consultation.summary, submittedAt: consultation.submittedAt,
      completedAt: consultation.completedAt, followUp: consultation.followUp,
      finalComment: consultation.finalComment ?? '',
      amended: Boolean(consultation.originalPublicAnswers),
      updatedAt: consultation.updatedAt,
      redFlags: consultation.transcriptFlags?.redFlags ?? [],
      complete: consultation.transcriptFlags?.complete === true,
      phase: consultation.transcriptFlags?.phase ?? 'questioning',
      requestedHuman: Boolean(consultation.transcriptFlags?.requestedHuman),
      booking: booking ? blockView(booking) : null,
      unread,
      submissionId: consultation.status === 'submitted' || consultation.status === 'completed'
        ? consultation.submissionId : null,
    };
  }

  // A bounded, single-line patient identity for the authenticated staff worklist. This is staff-only
  // data on a tenant-scoped endpoint: the display name and a short description of the request, never
  // answers, the transcript, laboratories or a RAMQ value. The public/patient payloads are untouched.
  function listText(value, max = 120) {
    if (typeof value !== 'string') return null;
    const text = value.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  function queueItem(consultation) {
    return {
      id: consultation.id, status: consultation.status, locale: consultation.locale,
      submittedAt: consultation.submittedAt, followUp: consultation.followUp,
      kind: consultation.kind, createdAt: consultation.createdAt, updatedAt: consultation.updatedAt,
    };
  }

  // The staff worklist adds the bounded identity/description; patient-facing lists never do.
  function worklistItem(consultation) {
    return {
      ...queueItem(consultation),
      patientName: listText(consultation.privateAnswers?.fullName, 80),
      patientDescription: listText(consultation.publicAnswers?.reason, 120)
        ?? listText(consultation.publicAnswers?.medication, 120),
    };
  }

  function createConsultation({ accountId, locale } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    if (!isLocale(locale)) return fail('invalid-locale');
    const consultation = {
      id: randomUUID(), accountId, locale, publicAnswers: {}, privateAnswers: {},
      kind: 'consultation', formVersion: FORM_VERSIONS.consultation, createdAt: stamp(),
    };
    store.insertConsultation(consultation);
    const saved = store.getConsultation(consultation.id);
    return { ok: true, consultation: patientConsultationView(saved) };
  }

  // A new-Rx case is created by an authenticated staff member for a technician-assisted QR intake.
  // The owning account is a disabled internal row: no login, no session, no dossier access.
  function staffCreateCase({ pharmacyId, staffUser, locale } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    if (!isLocale(locale)) return fail('invalid-locale');
    const accountId = randomUUID();
    const consultationId = randomUUID();
    const at = stamp();
    return store.tx(() => {
      store.insertSystemAccount({
        id: accountId, emailNormalized: `invitation+${accountId}@invalid.local`,
        passwordHash: `disabled:${sha256(accountId)}`, locale, createdAt: at,
        disabledAt: at,
      });
      store.insertConsultation({
        id: consultationId, accountId, locale, publicAnswers: {}, privateAnswers: {},
        kind: 'new-rx', formVersion: NEW_RX_FORM_VERSION, createdAt: at,
      });
      // The case belongs to the staff member's pharmacy from creation; the patient never chooses a
      // tenant, and routing is never derived from a scanned code.
      store.db.prepare('UPDATE consultations SET pharmacy_id = ? WHERE id = ?').run(pharmacy.id, consultationId);
      return { ok: true, consultation: patientConsultationView(store.getConsultation(consultationId)) };
    });
  }

  function listConsultations({ accountId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return { ok: true, consultations: store.listConsultationsByAccount(accountId).map(queueItem) };
  }

  function getConsultation({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    return {
      ok: true,
      consultation: patientConsultationView(consultation, {
        booking: store.bookedBlockForConsultation(consultation.id),
        unread: store.countUnreadPatientNotifications(accountId),
      }),
      assistant: status(),
    };
  }

  function editable(consultation) {
    return consultation.status === 'draft' || consultation.status === 'interviewing';
  }

  function saveConsultation({
    accountId, consultationId, revision, publicAnswers, privateAnswers, operationId, locale,
    finalComment,
  } = {}) {
    const isNew = publicAnswers === undefined && privateAnswers === undefined;
    if (!isNew && (publicAnswers === undefined || privateAnswers === undefined)) return fail('invalid-input');
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    // The form version is immutable per case, so a pre-read chooses the exact normalizer; the write
    // transaction still re-reads ownership, revision and status before anything is stored.
    const preview = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
    if (!preview) return fail('consultation-not-found');
    const formVersion = preview.formVersion;
    const commentLayer = normalizeFinalComment(finalComment);
    if (!commentLayer.ok) return fail(commentLayer.code);
    // The locale is optional. An omitted-locale caller keeps the legacy binding hash and its exact
    // replay behaviour; a locale-aware caller binds the locale into the same operation and revision.
    const hasLocale = locale !== undefined;
    if (hasLocale && !isLocale(locale)) return fail('invalid-locale');
    const publicLayer = isNew ? { ok: true, answers: undefined } : normalizeAnswersFor(formVersion, publicAnswers);
    if (!publicLayer.ok) return fail(publicLayer.code);
    const privateLayer = isNew ? { ok: true, answers: undefined } : normalizePrivateAnswers(privateAnswers);
    if (!privateLayer.ok) return fail(privateLayer.code);
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (typeof operationId !== 'string' || !OPERATION.test(operationId)) return fail('invalid-operation');
    return store.tx(() => {
      const current = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!current) return fail('consultation-not-found');
      if (current.formVersion !== formVersion) return fail('invalid-input');
      const nextPublic = publicLayer.answers ?? current.publicAnswers;
      const nextPrivate = privateLayer.answers ?? current.privateAnswers;
      // The closing comment is patient prose: it is redacted with the same private-value matchers as
      // the transcript before it is stored, so it cannot leak an identifier into the case or print.
      const matchers = buildPrivateMatchers(nextPrivate);
      const nextComment = commentLayer.value === null ? null : redact(commentLayer.value, matchers);
      const hasComment = commentLayer.value !== null;
      const binding = sha256(canonicalJson(hasLocale
        ? { revision, public: nextPublic, private: nextPrivate, locale, comment: hasComment ? nextComment : undefined }
        : { revision, public: nextPublic, private: nextPrivate, comment: hasComment ? nextComment : undefined }));
      const existing = store.getSaveOperation(current.id, operationId);
      if (existing) {
        if (existing.bindingHash !== binding) return fail('operation-conflict');
        if (current.revision === existing.resultingRevision && editable(current)) {
          return {
            ok: true, revision: current.revision, status: current.status, locale: current.locale,
            idempotent: true, updatedAt: current.updatedAt,
          };
        }
        return fail('operation-already-used');
      }
      if (!editable(current)) return fail('already-submitted');
      // A locale write is serialized with the interview turn: a provider reply produced in the old
      // language can never be appended after the locale already changed. Refusal is retryable.
      if (hasLocale && turnsInFlight.has(current.id)) return fail('turn-in-progress');
      if (current.revision !== revision) return fail('revision-conflict');
      const at = stamp();
      if (!store.updateDraftConsultation(
        current.id, accountId, revision, nextPublic, nextPrivate, operationId, binding, at,
        hasLocale ? locale : null, hasComment ? nextComment : null,
      )) {
        const latest = store.getConsultationForAccount(accountId, current.id);
        return fail(latest && !editable(latest) ? 'already-submitted' : 'revision-conflict');
      }
      store.insertSaveOperation({
        consultationId: current.id, operationId, bindingHash: binding,
        baseRevision: revision, resultingRevision: revision + 1, createdAt: at,
      });
      store.supersedeReviews(current.id, at, 'case-edited');
      return {
        ok: true, revision: revision + 1, status: 'draft',
        locale: hasLocale ? locale : current.locale, updatedAt: at,
      };
    });
  }

  function submitConsultation({
    accountId, consultationId, revision, pharmacyId, publicAnswers, privateAnswers, submissionId,
    finalComment,
  } = {}) {
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (!isSubmissionId(submissionId)) return fail('invalid-submission');
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    // The form version is read before normalization because the rules differ; the transaction below
    // re-checks ownership, revision and status, so this read is never the authorization.
    const preview = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
    if (!preview) return fail('consultation-not-found');
    const publicLayer = normalizeAnswersFor(preview.formVersion, publicAnswers, { requireComplete: true });
    if (!publicLayer.ok) return fail(publicLayer.code);
    // A new-Rx QR form is filled in person with a technician; identification is optional there and
    // must not be a submission gate. The ordinary consultation keeps its documented required name.
    const privateLayer = normalizePrivateAnswers(privateAnswers, { requireComplete: preview.kind !== 'new-rx' });
    if (!privateLayer.ok) return fail(privateLayer.code);
    const commentLayer = normalizeFinalComment(finalComment);
    if (!commentLayer.ok) return fail(commentLayer.code);
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    // Ordinary patient routing needs a connected tenant. A new-Rx QR case was created by staff for
    // their own pharmacy and its target is already fixed: submitting it to that same tenant is local
    // staff work, not real-patient routing, so `connected` is not the gate there.
    const alreadyOwned = preview.kind === 'new-rx' && preview.pharmacyId === pharmacy.id;
    if (!pharmacy.connected && !alreadyOwned) return fail('pharmacy-unavailable');
    return store.tx(() => {
      const current = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!current) return fail('consultation-not-found');
      if (current.formVersion !== preview.formVersion) return fail('invalid-input');
      if (!alreadyOwned && current.pharmacyId && current.pharmacyId !== pharmacy.id) return fail('pharmacy-unavailable');
      const matchers = buildPrivateMatchers(privateLayer.answers);
      const nextComment = commentLayer.value === null ? null : redact(commentLayer.value, matchers);
      const binding = sha256(canonicalJson({
        public: publicLayer.answers, private: privateLayer.answers, comment: nextComment ?? undefined,
      }));
      if (!editable(current)) {
        if (current.submissionId !== submissionId) return fail('already-submitted');
        if (current.submissionHash !== binding) return fail('submission-conflict');
        return {
          ok: true, status: current.status, idempotent: true, revision: current.revision,
          submittedAt: current.submittedAt,
        };
      }
      const transcriptFlags = current.transcriptFlags ?? { redFlags: [], requestedHuman: false };
      const summary = current.kind === 'new-rx'
        ? buildNewRxSummary(publicLayer.answers, { locale: current.locale })
        : buildSummary(publicLayer.answers, { redFlags: transcriptFlags.redFlags, locale: current.locale });
      const at = stamp();
      if (!store.submitConsultation({
        id: current.id, accountId, revision, pharmacyId: pharmacy.id,
        publicAnswers: publicLayer.answers, privateAnswers: privateLayer.answers, summary,
        submissionId, submissionHash: binding, transcriptFlags, at, finalComment: nextComment,
      })) {
        const latest = store.getConsultationForAccount(accountId, current.id);
        if (latest && !editable(latest)) {
          if (latest.submissionId !== submissionId) return fail('already-submitted');
          if (latest.submissionHash !== binding) return fail('submission-conflict');
          return { ok: true, status: latest.status, idempotent: true, revision: latest.revision, submittedAt: latest.submittedAt };
        }
        return fail('revision-conflict');
      }
      // A submitted case has no live QR capability left; an unanswered phone form cannot mutate it.
      store.endInvitationSessions(current.id, at);
      store.addNotification({
        audience: 'staff', pharmacyId: pharmacy.id, consultationId: current.id,
        kind: current.kind === 'new-rx' ? 'new-rx-submitted' : 'consultation-submitted',
        payload: { consultationId: current.id, locale: current.locale, kind: current.kind },
        createdAt: at,
      });
      return { ok: true, status: 'submitted', revision: revision + 1, submittedAt: at };
    });
  }

  // ---- assistant transcript ----
  function history(consultation) {
    return store.listMessages(consultation.id);
  }

  // Defence in depth: one normalizer removes reformatted private values before the text is stored
  // or handed to the provider.
  function redact(text, matchers) {
    return redactPrivateValue(text, matchers);
  }

  function transcriptState(consultation, messages) {
    const assistantTurns = messages.filter((entry) => entry.role === 'assistant').length;
    const answeredCount = messages.filter((entry) => entry.role === 'patient').length;
    const last = messages.at(-1);
    return { assistantTurns, answeredCount, lastRole: last?.role ?? null, lastContent: last?.content ?? '' };
  }

  function startInterview({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return store.tx(() => {
      const current = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!current) return fail('consultation-not-found');
      if (!editable(current)) return fail('already-submitted');
      const messages = history(current);
      if (messages.length === 0) {
        store.addMessage({
          consultationId: current.id, role: 'assistant', locale: current.locale,
          content: openingQuestion(current.locale), createdAt: stamp(),
        });
        store.setConsultationStatus(current.id, 'interviewing', stamp());
      }
      return { ok: true, messages: history(current), assistant: status() };
    });
  }

  // Fixed patient-facing emergency text. The provider never supplies it, so a red flag cannot be
  // softened, mistranslated or hidden by model prose.
  function emergencyMessage(locale) {
    return catalogFor(locale).draft.redFlag;
  }

  // One turn at a time per consultation: overlapping turns would call the provider twice and store
  // two replies. In-process only; a second concurrent turn is refused without touching the provider.
  const turnsInFlight = new Set();

  // Interview phases are persisted, never inferred from prose: `questioning` collects answers,
  // `closing-awaiting-answer` accepts exactly one bounded final patient message, `complete` is
  // closed. A red flag or a human request closes immediately with the fixed safety text.
  function phaseOf(consultation, messages) {
    const flags = consultation.transcriptFlags ?? {};
    if (typeof flags.phase === 'string'
      && ['questioning', 'closing-awaiting-answer', 'complete'].includes(flags.phase)) return flags.phase;
    // Legacy rows predate `phase`. They recover only on recognized server closing text with no later
    // patient line and no safety/human stop; arbitrary model prose is never treated as recoverable.
    if (flags.complete !== true) return 'questioning';
    if ((Array.isArray(flags.redFlags) && flags.redFlags.length) || flags.requestedHuman) return 'complete';
    const last = messages.at(-1);
    if (last && last.role === 'assistant' && last.content === closingQuestion(last.locale)) {
      return 'closing-awaiting-answer';
    }
    return 'complete';
  }

  // The turn is computed outside the write transaction: a configured provider is an async call.
  async function assistantTurn({ accountId, consultationId, message, operationId } = {}) {
    const text = cleanText(message, MESSAGE_MAX);
    if (!text) return fail('invalid-message');
    if (operationId !== undefined && (typeof operationId !== 'string' || !OPERATION.test(operationId))) {
      return fail('invalid-operation');
    }
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    const key = String(consultationId ?? '');
    if (turnsInFlight.has(key)) return fail('turn-in-progress');
    turnsInFlight.add(key);
    try {
      return await runTurn();
    } finally {
      turnsInFlight.delete(key);
    }

    async function runTurn() {
      const prepared = store.tx(() => {
        const current = store.getConsultationForAccount(accountId, key);
        if (!current) return fail('consultation-not-found');
        if (!editable(current)) return fail('already-submitted');
        const existing = history(current);
        const state = transcriptState(current, existing);
        const matchers = buildPrivateMatchers(current.privateAnswers);
        const flags = current.transcriptFlags ?? {};
        // A stored red flag freezes the interview completely: no provider call, nothing new stored.
        const storedFlags = Array.isArray(flags.redFlags) ? flags.redFlags : [];
        if (storedFlags.length) {
          return { ok: true, emergency: true, redFlags: storedFlags, consultation: current, messages: existing };
        }
        const phase = phaseOf(current, existing);
        const redacted = redact(text, matchers);
        // The replay binding covers the exact patient text only: the phase itself changes when the
        // answer is accepted, and binding it would make a legitimate replay look like a conflict.
        const binding = operationId ? sha256(canonicalJson({ message: redacted })) : null;
        // A lost acknowledgement replays the exact same final answer without appending it again; the
        // check comes before the closed branch because the stored phase is already `complete` then.
        if (flags.finalOperationId && operationId && flags.finalOperationId === operationId
          && flags.finalBindingHash === binding) {
          return {
            ok: true, terminal: true, phase, replay: true, consultation: current,
            messages: existing, requestedHuman: Boolean(flags.requestedHuman),
          };
        }
        if (phase === 'complete') {
          // Closed means closed: no later message is appended, even by the patient's own client.
          return fail('interview-complete');
        }
        if (phase === 'closing-awaiting-answer') {
          if (flags.finalOperationId) return fail('interview-complete');
          const at = stamp();
          store.addMessage({
            consultationId: current.id, role: 'patient', locale: current.locale,
            content: redacted, createdAt: at,
          });
          const nextFlags = {
            ...flags, phase: 'complete', complete: true,
            finalOperationId: operationId ?? null, finalBindingHash: binding, finalAt: at,
          };
          store.setTranscriptFlags(current.id, nextFlags);
          store.supersedeReviews(current.id, at, 'interview-finalized');
          return {
            ok: true, terminal: true, phase: 'complete', consultation: current,
            messages: history(current), requestedHuman: Boolean(flags.requestedHuman),
          };
        }
        store.addMessage({
          consultationId: current.id, role: 'patient', locale: current.locale,
          content: redacted, createdAt: stamp(),
        });
        const messages = history(current);
        return {
          ok: true, consultation: current, messages, matchers,
          assistantTurns: state.assistantTurns, answeredCount: state.answeredCount,
        };
      });
      if (!prepared.ok) return prepared;
      if (prepared.emergency) {
        return {
          ok: true, complete: true, phase: 'complete', requestedHuman: false,
          nextQuestion: emergencyMessage(prepared.consultation.locale),
          redFlags: prepared.redFlags, closing: null, messages: prepared.messages, assistant: status(),
        };
      }
      if (prepared.terminal) {
        return {
          ok: true, complete: true, phase: 'complete', replay: prepared.replay === true,
          requestedHuman: prepared.requestedHuman, nextQuestion: '',
          redFlags: [], closing: closingQuestion(prepared.consultation.locale),
          messages: prepared.messages, assistant: status(),
        };
      }
      const consultation = prepared.consultation;
      const transcript = prepared.messages.map((entry) => ({ role: entry.role, content: entry.content }));
      let turn;
      try {
        turn = await runAssistantTurn({
          locale: consultation.locale,
          presence: presenceFlags(consultation.privateAnswers),
          transcript,
          collected: consultation.publicAnswers,
          answered: Object.keys(consultation.publicAnswers),
          assistantTurns: prepared.assistantTurns,
          answeredCount: prepared.answeredCount,
          // The full normalized private matcher set is checked against every provider string before
          // anything is stored or summarized.
          privateMatchers: prepared.matchers,
        }, { transport: assistantTransport, apiKey });
      } catch {
        turn = { ...staticTurn({
          locale: consultation.locale, assistantTurns: prepared.assistantTurns, answeredCount: prepared.answeredCount,
        }), fallback: 'static', fallbackReason: 'transport-error' };
      }
      // Terminal conditions: a red flag, the closing question (provider or turn cap), or a request
      // for a human. A red flag and a human request are closed immediately; a normal closing leaves
      // exactly one final patient answer, then closes.
      const redFlags = Array.isArray(turn.redFlags) ? turn.redFlags : [];
      const emergency = redFlags.length > 0;
      const requestedHuman = Boolean(turn.requestedHuman);
      const closing = !emergency && !requestedHuman && Boolean(turn.complete);
      const phase = emergency || requestedHuman ? 'complete' : closing ? 'closing-awaiting-answer' : 'questioning';
      return store.tx(() => {
        // Re-read inside the write transaction: a submit that landed during the provider call must
        // not gain an assistant line.
        const fresh = store.getConsultationForAccount(accountId, consultation.id);
        if (!fresh || !editable(fresh)) return fail('already-submitted');
        // The model's question is discarded for a red flag and for a human request; the fixed catalog
        // text is the only assistant reply in the emergency case. A locale change that slipped past
        // the in-flight guard replaces the reply with the static question at the same position, so no
        // old-language text is ever appended after the locale changed.
        let content = emergency ? emergencyMessage(fresh.locale) : (requestedHuman ? '' : (turn.nextQuestion ?? ''));
        if (fresh.locale !== consultation.locale && !emergency && !requestedHuman) {
          const current = history(fresh);
          content = staticTurn({
            locale: fresh.locale,
            assistantTurns: current.filter((entry) => entry.role === 'assistant').length,
            answeredCount: current.filter((entry) => entry.role === 'patient').length,
          }).nextQuestion;
        }
        if (content) {
          store.addMessage({
            consultationId: consultation.id, role: 'assistant', locale: fresh.locale,
            content, createdAt: stamp(),
          });
        }
        // The closing phase is persisted so the interview cannot reopen and exactly one final answer
        // is accepted, surviving the patient's next answer and any reload.
        store.setTranscriptFlags(consultation.id, {
          redFlags, requestedHuman, complete: phase === 'complete', phase,
        });
        return {
          ok: true, complete: phase === 'complete', phase, requestedHuman, nextQuestion: content,
          redFlags, closing: emergency || requestedHuman ? null : (turn.closing ?? null),
          messages: history(consultation), assistant: turn.status ?? status(),
        };
      });
    }
  }

  // ---- pharmacist side (pharmacyId comes from the verified staff session) ----
  const TORONTO_DAY = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  function torontoToday() {
    const parts = Object.fromEntries(TORONTO_DAY.formatToParts(now()).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  // The old `follow_up` boolean had no work item. Each completed flagged case gets exactly one
  // undated pending child, idempotently, so an old record is represented without inventing a date.
  function ensureLegacyFollowUps(pharmacyId) {
    const at = stamp();
    const rows = store.db.prepare(`SELECT id FROM consultations c WHERE c.pharmacy_id = ? AND c.status = 'completed'
      AND c.follow_up = 1 AND NOT EXISTS (SELECT 1 FROM consultation_follow_ups f WHERE f.consultation_id = c.id)`)
      .all(pharmacyId);
    for (const row of rows) {
      store.insertFollowUp({
        id: randomUUID(), consultationId: row.id, pharmacyId, status: 'pending',
        dueOn: null, priority: 2, note: null, createdBy: 'legacy-import', createdAt: at, legacy: true,
      });
    }
    return rows.length;
  }

  // Follow-up children have their own safe projection: reference, due date, manual priority and
  // parent kind. Notes and patient answers are deliberately not searchable.
  function matchesFollowUpSearch(item, q) {
    const needle = String(q ?? '').trim().toLowerCase().slice(0, 40);
    if (!needle) return true;
    // The staff search text is free local input, so the priority is matched by every catalogue label
    // the child can be displayed with, not only by the English internal word.
    const priorityLabels = LOCALES
      .map((locale) => catalogFor(locale).followUp[`p${item.priority}`] ?? '').join(' ');
    // Reference means the short case reference the staff already sees in the case heading, plus the
    // child id. The note stays out of the haystack on purpose.
    const haystack = [
      item.consultationId ?? '', String(item.consultationId ?? '').slice(0, 8),
      item.id, item.id.slice(0, 8), item.dueOn ?? '', String(item.priority), priorityLabels,
      item.status, item.parentKind ?? '', item.parentStatus ?? '',
    ].join(' ').toLowerCase();
    return haystack.includes(needle);
  }

  const SAFE_SEARCH = /^[a-z0-9-]{1,40}$/i;
  function matchesSearch(consultation, q) {
    if (!q) return true;
    const needle = String(q).trim().toLowerCase().slice(0, 40);
    if (!needle) return true;
    // Only non-sensitive identity the queue already carries: reference prefix, state, kind, language,
    // submission date. A name, RAMQ or an answer never reaches this function.
    const haystack = [
      consultation.id.slice(0, 8), consultation.id, consultation.status, consultation.kind,
      consultation.locale, consultation.submittedAt ? consultation.submittedAt.slice(0, 10) : '',
    ].join(' ').toLowerCase();
    return haystack.includes(needle);
  }

  function staffQueue({ pharmacyId, statuses, followUp = false, kind = null, q = '' } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    if (followUp === true) ensureLegacyFollowUps(pharmacy.id);
    const kindFilter = CASE_KINDS.includes(kind) ? kind : null;
    const query = typeof q === 'string' ? q : '';
    // The waiting list is `submitted`: a confirmed callback window moves the case to `booked`, so a
    // submitted case has no confirmed date or time yet.
    // The new-Rx workflow lists its own draft/interviewing cases plus later states, because a case is
    // created before the phone ever opens it. This branch is scoped to `kind === 'new-rx'` and to the
    // verified staff tenant, so an ordinary patient draft is never exposed.
    const newRxWorklist = kindFilter === 'new-rx' && !Array.isArray(statuses);
    const list = followUp === true
      ? store.listFollowUps(pharmacy.id, ['pending']).map((item) => {
        const parent = store.getConsultationForPharmacy(pharmacy.id, item.consultationId);
        return {
          ...followUpView(item, store.bookedBlockForFollowUp(item.id)),
          parentKind: parent?.kind ?? 'consultation', parentStatus: parent?.status ?? 'completed',
        };
      }).filter((item) => matchesFollowUpSearch(item, query))
      : store.listConsultationsByPharmacy(pharmacy.id, Array.isArray(statuses)
        ? statuses.filter((value) => STATUSES.includes(value))
        : newRxWorklist ? ['draft', 'interviewing', 'submitted', 'booked', 'completed'] : ['submitted', 'booked'])
        .filter((row) => (kindFilter ? row.kind === kindFilter : true))
        .filter((row) => matchesSearch(row, query))
        .map(worklistItem);
    const all = store.listConsultationsByPharmacy(pharmacy.id, ['submitted', 'booked', 'completed']);
    const pendingFollowUps = store.listFollowUps(pharmacy.id, ['pending']);
    const today = torontoToday();
    return {
      ok: true,
      consultations: followUp === true ? [] : list,
      followUps: followUp === true ? list : [],
      counts: {
        waiting: all.filter((row) => row.status === 'submitted').length,
        booked: all.filter((row) => row.status === 'booked').length,
        completed: all.filter((row) => row.status === 'completed').length,
        followUps: pendingFollowUps.length,
        overdue: pendingFollowUps.filter((item) => item.dueOn && item.dueOn < today).length,
        newRx: all.filter((row) => row.kind === 'new-rx' && (row.status === 'submitted' || row.status === 'booked')).length,
        consultations: all.filter((row) => row.kind === 'consultation' && (row.status === 'submitted' || row.status === 'booked')).length,
      },
      today,
    };
  }

  function followUpView(item, booking = null) {
    return {
      id: item.id, consultationId: item.consultationId, status: item.status, dueOn: item.dueOn,
      priority: item.priority, note: item.note, revision: item.revision,
      createdAt: item.createdAt, updatedAt: item.updatedAt, completedAt: item.completedAt,
      cancelledAt: item.cancelledAt, legacy: item.legacy, booking: blockView(booking),
    };
  }

  // The review digest binds the exact case payload a pharmacist attested, including the
  // technician-entered laboratories. It is a hash, so it can be stored without storing a second copy
  // of the private layer.
  function caseDigest(consultation) {
    const messages = store.listMessages(consultation.id)
      .filter((entry) => entry.role === 'patient').map((entry) => entry.content);
    const labs = store.listLabs(consultation.id).map((lab) => ({
      id: lab.id, analyte: lab.analyte, value: lab.value, unit: lab.unit, collectedOn: lab.collectedOn,
      referenceRange: lab.referenceRange, source: lab.source, availability: lab.availability,
    }));
    return sha256(canonicalJson({
      id: consultation.id, kind: consultation.kind, formVersion: consultation.formVersion,
      revision: consultation.revision, locale: consultation.locale,
      publicAnswers: consultation.publicAnswers, privateAnswers: consultation.privateAnswers,
      finalComment: consultation.finalComment ?? '', patientMessages: messages, labs,
      // The exact provenance is part of what a pharmacist attests: changing which payload is labelled
      // the patient's evidence invalidates the current review instead of preserving it.
      provenance: {
        source: consultation.originalSource ?? null,
        originalPublic: consultation.originalPublicAnswers,
        originalPrivate: consultation.originalPrivateAnswers,
        baselinePublic: consultation.baselinePublicAnswers,
        baselinePrivate: consultation.baselinePrivateAnswers,
        submittedPublic: consultation.submittedPublicAnswers,
        submittedPrivate: consultation.submittedPrivateAnswers,
      },
    }));
  }

  // Recompute the exact review digest from a restored backup payload before it can be trusted as a
  // CURRENT human attestation. The digest contract is the same one the live review uses.
  function restoredCaseDigest(row, messages, labs) {
    const publicAnswers = JSON.parse(row.public_answers);
    const privateAnswers = JSON.parse(row.private_answers);
    const patientMessages = messages.filter((entry) => entry.consultation_id === row.id && entry.role === 'patient')
      .map((entry) => entry.content);
    const caseLabs = labs.filter((lab) => lab.consultation_id === row.id).map((lab) => ({
      id: lab.id, analyte: lab.analyte, value: lab.value, unit: lab.unit, collectedOn: lab.collected_on,
      referenceRange: lab.reference_range, source: lab.source, availability: lab.availability,
    }));
    const snapshot = (value) => (value === null || value === undefined ? null : JSON.parse(value));
    return sha256(canonicalJson({
      id: row.id, kind: row.kind ?? 'consultation', formVersion: row.form_version ?? 'consultation-v1',
      revision: row.revision, locale: row.locale, publicAnswers, privateAnswers,
      finalComment: row.final_comment ?? '', patientMessages, labs: caseLabs,
      provenance: {
        source: row.original_source ?? null,
        originalPublic: snapshot(row.original_public_answers),
        originalPrivate: snapshot(row.original_private_answers),
        baselinePublic: snapshot(row.baseline_public_answers),
        baselinePrivate: snapshot(row.baseline_private_answers),
        submittedPublic: snapshot(row.submitted_public_answers),
        submittedPrivate: snapshot(row.submitted_private_answers),
      },
    }));
  }

  // A decrypted backup is untrusted input. Staff assistance must recompute to its exact operation
  // binding, and a current pharmacist review must match a trusted role mapping and the restored case
  // digest; otherwise the restore is refused before any write. Superseded reviews stay historical and
  // are never promoted to current.
  // A restored snapshot must be internally consistent before it can be trusted: the declared source
  // selects an exact snapshot, and no row is labelled patient-submission unless the original equals
  // the submitted payload (both layers). Inconsistent provenance refuses the whole restore; nothing is
  // inferred or silently repaired.
  function provenanceIsConsistent(row) {
    const parse = (value) => (value === null || value === undefined ? null : JSON.parse(value));
    const source = row.original_source ?? null;
    if (source !== null && !['patient-submission', 'pre-assist-baseline', 'public-intake'].includes(source)) return false;
    const originalPublic = parse(row.original_public_answers);
    const originalPrivate = parse(row.original_private_answers);
    // A recorded original without a declared source is unverifiable provenance: nobody can say whose
    // evidence it is, so it is refused rather than shown as patient testimony.
    if (source === null && (originalPublic !== null || originalPrivate !== null)) return false;
    const baselinePublic = parse(row.baseline_public_answers);
    const baselinePrivate = parse(row.baseline_private_answers);
    const submittedPublic = parse(row.submitted_public_answers);
    const submittedPrivate = parse(row.submitted_private_answers);
    const same = (a, b) => canonicalJson(a) === canonicalJson(b);
    const submitted = submittedPublic !== null;
    const terminal = ['submitted', 'booked', 'completed'].includes(row.status);
    // A submitted snapshot exists only after a real submission.
    if (submitted && !terminal) return false;
    if (source !== null && (!submitted || !terminal)) return false;
    if (source === 'patient-submission' || source === 'public-intake') {
      // Nobody assisted before submission: the original is the submitted payload, not a baseline.
      // `public-intake` states that the case arrived through the accountless central form.
      if (originalPublic === null || baselinePublic !== null) return false;
      if (!same(originalPublic, submittedPublic)) return false;
      if (!same(originalPrivate ?? {}, submittedPrivate ?? {})) return false;
    }
    if (source === 'pre-assist-baseline') {
      if (originalPublic === null || baselinePublic === null) return false;
      if (!same(originalPublic, baselinePublic)) return false;
      if (!same(originalPrivate ?? {}, baselinePrivate ?? {})) return false;
    }
    // Legacy/unknown attribution (source null) keeps its stored defaults and is never labelled a
    // patient submission; a current review for such a row is refused by the review loop below.
    return true;
  }

  function verifyRestoredProvenance(data, pharmacyId) {
    const byId = new Map(data.consultations.map((row) => [row.id, row]));
    for (const row of data.consultations) {
      if (!provenanceIsConsistent(row)) return false;
    }
    for (const row of data.amendments) {
      const caseRow = byId.get(row.consultation_id);
      if (!caseRow) return false;
      const expected = amendmentBinding({
        consultationId: row.consultation_id, pharmacyId, actor: row.actor,
        baseRevision: row.base_revision,
        publicAnswers: JSON.parse(row.public_answers), privateAnswers: JSON.parse(row.private_answers),
        comment: row.comment ?? null,
      });
      if (expected !== row.binding_hash) return false;
    }
    const currentByCase = new Map();
    for (const review of data.reviews) {
      if (review.superseded_at !== null) continue;
      if (currentByCase.has(review.consultation_id)) return false;
      currentByCase.set(review.consultation_id, review);
    }
    for (const [caseId, review] of currentByCase) {
      const caseRow = byId.get(caseId);
      if (!caseRow) return false;
      if (staffRoleResolver(review.reviewer, pharmacyId) !== 'pharmacist') return false;
      // A current attestation needs a declared, verifiable evidence source; an unknown legacy origin
      // cannot become a current human review.
      if ((caseRow.original_source ?? null) === null || caseRow.submitted_public_answers == null) return false;
      const digest = restoredCaseDigest(caseRow, data.messages, data.labs);
      if (digest !== review.digest) return false;
    }
    // A historical row can only claim history if its actor is still a trusted pharmacist of the same
    // tenant; it is never used as current verification.
    for (const review of data.reviews) {
      if (review.superseded_at === null) continue;
      if (staffRoleResolver(review.reviewer, pharmacyId) !== 'pharmacist') return false;
    }
    return true;
  }

  function staffCase({ pharmacyId, consultationId } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const consultation = store.getConsultationForPharmacy(pharmacy.id, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    ensureLegacyFollowUps(pharmacy.id);
    const followUps = store.listFollowUpsForConsultation(pharmacy.id, consultation.id)
      .map((item) => followUpView(item, store.bookedBlockForFollowUp(item.id)));
    const reviews = store.listReviews(consultation.id);
    return {
      ok: true,
      consultation: {
        id: consultation.id, kind: consultation.kind, formVersion: consultation.formVersion,
        status: consultation.status, locale: consultation.locale,
        revision: consultation.revision, submittedAt: consultation.submittedAt,
        completedAt: consultation.completedAt, followUp: consultation.followUp,
        hiddenAt: consultation.hiddenAt, finalComment: consultation.finalComment ?? '',
        privateAnswers: consultation.privateAnswers, publicAnswers: consultation.publicAnswers,
        summary: consultation.summary, amended: consultation.amended,
      },
      // The patient's own evidence is shown separately from the effective, staff-assisted answers.
      originalAnswers: consultation.originalPublicAnswers
        ? {
          publicAnswers: consultation.originalPublicAnswers,
          privateAnswers: consultation.originalPrivateAnswers,
          source: consultation.originalSource ?? null,
          // "Empty" covers both layers: an empty baseline is not a patient submission, and private
          // values alone are still patient evidence.
          empty: Object.keys(consultation.originalPublicAnswers).length === 0
            && Object.keys(consultation.originalPrivateAnswers ?? {}).length === 0,
        }
        : null,
      submittedAnswers: consultation.submittedPublicAnswers
        ? {
          publicAnswers: consultation.submittedPublicAnswers,
          privateAnswers: consultation.submittedPrivateAnswers,
        }
        : null,
      amendments: store.listAmendments(consultation.id),
      messages: store.listMessages(consultation.id),
      notes: store.listNotes(consultation.id),
      labs: store.listLabs(consultation.id),
      reviews,
      currentReview: store.currentReview(consultation.id),
      followUps,
      booking: blockView(store.bookedBlockForConsultation(consultation.id)),
      invitations: store.listInvitations(pharmacy.id, consultation.id),
      assistant: status(),
    };
  }

  // ---- technician laboratories (staff only) ----
  const LAB_MAX = { analyte: 80, value: 80, unit: 20, referenceRange: 80, note: 2000 };
  function staffAddLab({
    pharmacyId, consultationId, actor, analyte, value, unit, collectedOn, referenceRange, source,
    availability, note,
  } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const consultation = store.getConsultationForPharmacy(pharmacy.id, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    if (consultation.kind !== 'new-rx') return fail('not-supported');
    const analyser = cleanText(analyte, LAB_MAX.analyte);
    if (!analyser) return fail('invalid-lab');
    if (!['dsq', 'manual'].includes(source)) return fail('invalid-lab');
    if (!['available', 'not-available', 'not-checked'].includes(availability)) return fail('invalid-lab');
    const val = availability === 'available' ? cleanText(value, LAB_MAX.value) : null;
    if (availability === 'available' && !val) return fail('invalid-lab');
    const unitText = unit === undefined || unit === null || unit === '' ? null : cleanText(unit, LAB_MAX.unit);
    if (unit && !unitText) return fail('invalid-lab');
    const date = collectedOn === undefined || collectedOn === null || collectedOn === ''
      ? null : String(collectedOn);
    if (date && !asDateOnly(date)) return fail('invalid-lab');
    const range = referenceRange === undefined || referenceRange === null || referenceRange === ''
      ? null : cleanText(referenceRange, LAB_MAX.referenceRange);
    if (referenceRange && !range) return fail('invalid-lab');
    const noteText = note === undefined || note === null || note === '' ? null : cleanText(note, LAB_MAX.note);
    if (note && !noteText) return fail('invalid-lab');
    const at = stamp();
    store.addLab({
      id: randomUUID(), consultationId: consultation.id, pharmacyId: pharmacy.id, analyte: analyser,
      value: val, unit: unitText, collectedOn: date, referenceRange: range, source, availability,
      note: noteText, actor: String(actor ?? '').slice(0, 60), createdAt: at,
    });
    store.supersedeReviews(consultation.id, at, 'labs-changed');
    return {
      ok: true, labs: store.listLabs(consultation.id), currentReview: store.currentReview(consultation.id),
    };
  }

  function staffRemoveLab({ pharmacyId, consultationId, labId } = {}) {
    const consultation = store.getConsultationForPharmacy(String(pharmacyId ?? ''), String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    if (!store.removeLab(consultation.id, String(pharmacyId), String(labId ?? ''))) return fail('lab-not-found');
    const at = stamp();
    store.supersedeReviews(consultation.id, at, 'labs-changed');
    return {
      ok: true, labs: store.listLabs(consultation.id), currentReview: store.currentReview(consultation.id),
    };
  }

  // ---- pharmacist review attestation ----
  // The role is not inferred from a login: HTTP supplies it from the protected staff-account mapping.
  // An imported Réclamacie login has no clinical role by default, so it cannot attest.
  function staffAttestReview({ pharmacyId, consultationId, staffUser, role } = {}) {
    if (role !== 'pharmacist') return fail('role-unverified');
    const consultation = store.getConsultationForPharmacy(String(pharmacyId ?? ''), String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    if (!['submitted', 'booked', 'completed'].includes(consultation.status)) return fail('not-submittable');
    // The write side of the restore rule: a current review exists only with the evidence the restore
    // can re-verify. Attesting a legacy row without a declared source and submitted snapshot would
    // create a review no backup could ever prove, refusing every later restore of this tenant.
    if ((consultation.originalSource ?? null) === null || consultation.submittedPublicAnswers === null) {
      return fail('review-evidence-missing');
    }
    const digest = caseDigest(consultation);
    const current = store.currentReview(consultation.id);
    if (current && current.digest === digest) return { ok: true, review: current, idempotent: true };
    if (current) return fail('review-stale');
    const review = {
      id: randomUUID(), consultationId: consultation.id, pharmacyId, reviewer: String(staffUser ?? '').slice(0, 60),
      role, digest, revision: consultation.revision, createdAt: stamp(),
    };
    store.addReview(review);
    return { ok: true, review: store.currentReview(consultation.id) };
  }

  // ---- follow-up children ----
  function followUpInput({ dueOn, priority, note } = {}) {
    const due = dueOn === undefined || dueOn === null || dueOn === '' ? null : String(dueOn);
    if (due && !asDateOnly(due)) return fail('invalid-due-date');
    const level = priority === undefined || priority === null ? 2 : Number(priority);
    if (!FOLLOW_UP_PRIORITIES.includes(level)) return fail('invalid-priority');
    const text = note === undefined || note === null || note === '' ? null : cleanText(note, NOTE_MAX);
    if (note && !text) return fail('invalid-note');
    return { ok: true, dueOn: due, priority: level, note: text };
  }

  function staffCreateFollowUp({ pharmacyId, consultationId, staffUser, dueOn, priority, note } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const consultation = store.getConsultationForPharmacy(pharmacy.id, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    const input = followUpInput({ dueOn, priority, note });
    if (!input.ok) return fail(input.code);
    const item = {
      id: randomUUID(), consultationId: consultation.id, pharmacyId: pharmacy.id, status: 'pending',
      dueOn: input.dueOn, priority: input.priority, note: input.note,
      createdBy: String(staffUser ?? '').slice(0, 60), createdAt: stamp(),
    };
    store.insertFollowUp(item);
    return { ok: true, followUps: store.listFollowUpsForConsultation(pharmacy.id, consultation.id).map((row) => followUpView(row)) };
  }

  function staffUpdateFollowUp({ pharmacyId, followUpId, revision, dueOn, priority, note } = {}) {
    const item = store.getFollowUp(String(pharmacyId ?? ''), String(followUpId ?? ''));
    if (!item) return fail('follow-up-not-found');
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    const input = followUpInput({ dueOn, priority, note });
    if (!input.ok) return fail(input.code);
    const at = stamp();
    if (!store.updateFollowUp({
      id: item.id, pharmacyId: item.pharmacyId, revision, dueOn: input.dueOn,
      priority: input.priority, note: input.note, at,
    })) return fail('revision-conflict');
    return { ok: true, followUp: followUpView(store.getFollowUp(item.pharmacyId, item.id)) };
  }

  function staffCompleteFollowUp({ pharmacyId, followUpId, revision, note } = {}) {
    const item = store.getFollowUp(String(pharmacyId ?? ''), String(followUpId ?? ''));
    if (!item) return fail('follow-up-not-found');
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    const text = cleanText(note, NOTE_MAX);
    if (!text) return fail('note-required');
    const at = stamp();
    if (!store.completeFollowUp({ id: item.id, pharmacyId: item.pharmacyId, revision, note: text, at })) {
      return fail('revision-conflict');
    }
    return { ok: true, followUp: followUpView(store.getFollowUp(item.pharmacyId, item.id)) };
  }

  function staffCancelFollowUp({ pharmacyId, followUpId, revision } = {}) {
    const item = store.getFollowUp(String(pharmacyId ?? ''), String(followUpId ?? ''));
    if (!item) return fail('follow-up-not-found');
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    const at = stamp();
    const block = store.bookedBlockForFollowUp(item.id);
    if (block) store.releaseBlock({ id: block.id, pharmacyId: item.pharmacyId, at });
    if (!store.cancelFollowUp({ id: item.id, pharmacyId: item.pharmacyId, revision, at })) return fail('revision-conflict');
    return { ok: true, followUp: followUpView(store.getFollowUp(item.pharmacyId, item.id)) };
  }

  // A follow-up appointment is a staff booking of an open window. The follow-up stays pending until
  // its work is explicitly completed; the appointment is separate from the work state.
  function staffBookFollowUp({ pharmacyId, followUpId, blockId } = {}) {
    const item = store.getFollowUp(String(pharmacyId ?? ''), String(followUpId ?? ''));
    if (!item || item.status !== 'pending') return fail('follow-up-not-found');
    return attempt(() => store.tx(() => {
      store.releaseExpiredHolds(now().getTime());
      const target = store.getBlockForPharmacy(item.pharmacyId, String(blockId ?? ''));
      if (!target) return fail('slot-not-found');
      const existing = store.bookedBlockForFollowUp(item.id);
      if (existing && existing.id === target.id) {
        return { ok: true, booking: blockView(existing), unchanged: true, followUp: followUpView(item, existing) };
      }
      if (target.state !== 'open') return fail('slot-taken');
      const at = stamp();
      if (existing && !store.releaseBlock({ id: existing.id, pharmacyId: item.pharmacyId, at })) throw new Refusal('slot-taken');
      if (!store.assignBlockToFollowUp({
        id: target.id, pharmacyId: item.pharmacyId, followUpId: item.id, at,
      })) throw new Refusal('slot-taken');
      return {
        ok: true, booking: blockView(store.getBlock(target.id)),
        followUp: followUpView(item, store.getBlock(target.id)),
      };
    }));
  }

  // A staff booking of a submitted case: the same one-booking guarantee as a patient confirmation,
  // without the patient hold step.
  function staffBookConsultation({ pharmacyId, consultationId, blockId } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    return attempt(() => store.tx(() => {
      const consultation = store.getConsultationForPharmacy(pharmacy.id, String(consultationId ?? ''));
      if (!consultation) return fail('consultation-not-found');
      store.releaseExpiredHolds(now().getTime());
      const target = store.getBlockForPharmacy(pharmacy.id, String(blockId ?? ''));
      if (!target) return fail('slot-not-found');
      const existing = store.bookedBlockForConsultation(consultation.id);
      if (existing && existing.id === target.id) {
        return { ok: true, booking: blockView(existing), unchanged: true, status: consultation.status };
      }
      if (consultation.status !== 'submitted') return fail('not-bookable');
      if (target.state !== 'open') return fail('slot-taken');
      const at = stamp();
      if (!store.bookConsultation({ id: consultation.id, accountId: consultation.accountId, pharmacyId: pharmacy.id, at })) {
        throw new Refusal('not-bookable');
      }
      if (!store.assignBlock({ id: target.id, pharmacyId: pharmacy.id, consultationId: consultation.id, at })) {
        throw new Refusal('slot-taken');
      }
      const payload = { consultationId: consultation.id, ...windowPayload(target) };
      notify({ audience: 'staff', pharmacyId: pharmacy.id, consultationId: consultation.id, kind: 'booking-confirmed', payload, at });
      notify({ audience: 'patient', pharmacyId: pharmacy.id, consultationId: consultation.id, kind: 'booking-confirmed', payload, at });
      return { ok: true, status: 'booked', booking: blockView(store.getBlock(target.id)) };
    }));
  }

  // ---- QR invitations (staff-created new-Rx case only) ----
  const INVITATION_TTL = 30 * 60 * 1000;
  const INVITATION_SESSION_TTL = 2 * 60 * 60 * 1000;

  function staffCreateInvitation({ pharmacyId, consultationId, staffUser, ttlMs = INVITATION_TTL } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const consultation = store.getConsultationForPharmacy(pharmacy.id, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    if (consultation.kind !== 'new-rx') return fail('not-supported');
    if (!editable(consultation)) return fail('already-submitted');
    if (!Number.isInteger(ttlMs) || ttlMs < 60_000 || ttlMs > 60 * 60 * 1000) return fail('invalid-expiry');
    const token = secret();
    const at = stamp();
    return store.tx(() => {
      store.revokePendingInvitations(pharmacy.id, consultation.id, at);
      store.insertInvitation({
        id: randomUUID(), pharmacyId: pharmacy.id, consultationId: consultation.id,
        tokenHash: sha256(token), createdBy: String(staffUser ?? '').slice(0, 60),
        createdAt: at, expiresAt: new Date(now().getTime() + ttlMs).toISOString(),
      });
      return {
        ok: true, token, expiresAt: new Date(now().getTime() + ttlMs).toISOString(),
        consultationId: consultation.id,
      };
    });
  }

  function staffRevokeInvitation({ pharmacyId, consultationId } = {}) {
    const consultation = store.getConsultationForPharmacy(String(pharmacyId ?? ''), String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    store.revokePendingInvitations(consultation.pharmacyId, consultation.id, stamp());
    return { ok: true, invitations: store.listInvitations(consultation.pharmacyId, consultation.id) };
  }

  function findInvitation(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null;
    return store.findInvitationByHash(sha256(token));
  }

  function redeemInvitation({ token } = {}) {
    const invitation = findInvitation(token);
    if (!invitation) return fail('invitation-invalid');
    if (invitation.revokedAt || invitation.redeemedAt) return fail('invitation-invalid');
    if (now().getTime() >= Date.parse(invitation.expiresAt)) return fail('invitation-expired');
    const consultation = store.getConsultation(invitation.consultationId);
    if (!consultation || !editable(consultation) || consultation.pharmacyId !== invitation.pharmacyId) {
      return fail('invitation-invalid');
    }
    return attempt(() => store.tx(() => {
      if (!store.redeemInvitation({ id: invitation.id, at: stamp() })) throw new Refusal('invitation-invalid');
      const sessionToken = secret();
      const created = stamp();
      store.insertInvitationSession({
        id: randomUUID(), invitationId: invitation.id, consultationId: consultation.id,
        pharmacyId: invitation.pharmacyId, tokenHash: sha256(sessionToken), createdAt: created,
        expiresAt: new Date(now().getTime() + INVITATION_SESSION_TTL).toISOString(),
      });
      return {
        ok: true, sessionToken, expiresAt: new Date(now().getTime() + INVITATION_SESSION_TTL).toISOString(),
        consultation: patientConsultationView(store.getConsultation(consultation.id)),
        pharmacyName: store.getPharmacy(invitation.pharmacyId)?.name ?? '',
      };
    }));
  }

  function invitationSession(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null;
    const session = store.findInvitationSessionByHash(sha256(token));
    if (!session || session.endedAt || now().getTime() >= Date.parse(session.expiresAt)) return null;
    return session;
  }

  function invitationCase({ sessionToken } = {}) {
    const session = invitationSession(sessionToken);
    if (!session) return fail('invitation-invalid');
    const consultation = store.getConsultation(session.consultationId);
    if (!consultation || consultation.pharmacyId !== session.pharmacyId) return fail('invitation-invalid');
    if (!editable(consultation)) return fail('already-submitted');
    return {
      ok: true, consultation: patientConsultationView(consultation),
      pharmacyName: store.getPharmacy(session.pharmacyId)?.name ?? '',
    };
  }

  function invitationSave({ sessionToken, ...rest } = {}) {
    const session = invitationSession(sessionToken);
    if (!session) return fail('invitation-invalid');
    const consultation = store.getConsultation(session.consultationId);
    if (!consultation || !editable(consultation)) return fail('already-submitted');
    return saveConsultation({ ...rest, accountId: consultation.accountId, consultationId: consultation.id });
  }

  function invitationSubmit({ sessionToken, ...rest } = {}) {
    const session = invitationSession(sessionToken);
    if (!session) return fail('invitation-invalid');
    const consultation = store.getConsultation(session.consultationId);
    if (!consultation || !editable(consultation)) return fail('already-submitted');
    return submitConsultation({
      ...rest, accountId: consultation.accountId, consultationId: consultation.id,
      pharmacyId: consultation.pharmacyId,
    });
  }

  // ---- patient lifecycle (own cases only) ----
  function patientHide({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    if (!store.getConsultationForAccount(accountId, String(consultationId ?? ''))) return fail('consultation-not-found');
    return { ok: true, hidden: store.hideConsultation(String(consultationId), accountId, stamp()) };
  }

  function patientRestore({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    if (!store.getConsultationForAccount(accountId, String(consultationId ?? ''))) return fail('consultation-not-found');
    return { ok: true, restored: store.restoreConsultation(String(consultationId), accountId, stamp()) };
  }

  function patientDeleteDraft({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    if (!editable(consultation)) return fail('delete-not-allowed');
    return store.tx(() => {
      if (!store.deleteDraftConsultation(consultation.id, accountId)) throw new Refusal('delete-not-allowed');
      return { ok: true, deleted: true };
    });
  }

  function patientCancelDraft({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return store.tx(() => {
      const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!consultation) return fail('consultation-not-found');
      if (!editable(consultation)) return fail('cancel-not-allowed');
      const at = stamp();
      if (!store.cancelDraftConsultation(consultation.id, accountId, at)) throw new Refusal('cancel-not-allowed');
      store.revokePendingInvitations(consultation.pharmacyId, consultation.id, at);
      store.endInvitationSessions(consultation.id, at);
      return { ok: true, status: 'cancelled' };
    });
  }

  function listHiddenConsultations({ accountId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return { ok: true, consultations: store.listHiddenConsultationsByAccount(accountId).map(queueItem) };
  }


  function staffAddNote({ pharmacyId, consultationId, staffUser, body } = {}) {
    const text = cleanText(body, NOTE_MAX);
    if (!text) return fail('invalid-note');
    const consultation = store.getConsultationForPharmacy(String(pharmacyId ?? ''), String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    const note = {
      consultationId: consultation.id, staffUser: String(staffUser ?? '').slice(0, 60),
      pharmacyId, body: text, createdAt: stamp(),
    };
    store.addNote(note);
    return { ok: true, notes: store.listNotes(consultation.id) };
  }

  // A technician may assist or correct the same versioned form. This is a staff-authorised,
  // staff-attributed write; it never uses the phone capability, never changes the patient's original
  // submission, and any relevant change invalidates the pharmacist review that attested it.
  function staffAssist({
    pharmacyId, consultationId, staffUser, revision, publicAnswers, privateAnswers, operationId,
    finalComment,
  } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const current = store.getConsultationForPharmacy(pharmacy.id, String(consultationId ?? ''));
    if (!current) return fail('consultation-not-found');
    if (current.kind !== 'new-rx') return fail('not-supported');
    if (!editable(current) && !['submitted', 'booked'].includes(current.status)) return fail('already-submitted');
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (typeof operationId !== 'string' || !OPERATION.test(operationId)) return fail('invalid-operation');
    const publicLayer = publicAnswers === undefined
      ? { ok: true, answers: current.publicAnswers }
      : normalizeAnswersFor(NEW_RX_FORM_VERSION, publicAnswers);
    if (!publicLayer.ok) return fail(publicLayer.code);
    const privateLayer = privateAnswers === undefined
      ? { ok: true, answers: current.privateAnswers }
      : normalizePrivateAnswers(privateAnswers, { requireComplete: false });
    if (!privateLayer.ok) return fail(privateLayer.code);
    const commentLayer = normalizeFinalComment(finalComment);
    if (!commentLayer.ok) return fail(commentLayer.code);
    const actor = String(staffUser ?? '').slice(0, 60);
    // The binding uses the exact comment that is stored: redaction happens once, before the hash, so a
    // replay and a restore recompute the same canonical value (the patient-save path does the same).
    const matchers = buildPrivateMatchers(privateLayer.answers);
    const comment = commentLayer.value === null ? null : redact(commentLayer.value, matchers);
    const binding = amendmentBinding({
      consultationId: current.id, pharmacyId: pharmacy.id, actor, baseRevision: revision,
      publicAnswers: publicLayer.answers, privateAnswers: privateLayer.answers, comment,
    });
    const replay = (stored) => ({
      ok: true, idempotent: true, revision: stored.resultingRevision, amended: true,
      reviewInvalidated: true, operationCreatedAt: stored.createdAt,
    });
    try {
      return store.tx(() => {
        const fresh = store.getConsultationForPharmacy(pharmacy.id, current.id);
        if (!fresh) return fail('consultation-not-found');
        if (!editable(fresh) && !['submitted', 'booked'].includes(fresh.status)) return fail('already-submitted');
        const existing = store.getAmendment(fresh.id, operationId);
        if (existing) {
          if (existing.bindingHash !== binding) return fail('operation-conflict');
          return replay(existing);
        }
        if (fresh.revision !== revision) return fail('revision-conflict');
        const at = stamp();
        // The pre-assist baseline is captured before the first staff mutation, once, in the same
        // transaction. An empty draft baseline is stored as empty and is never presented as a patient
        // submission; `original_source` records which evidence is the patient's.
        if (editable(fresh)) store.captureBaselineIfAbsent({ id: fresh.id, at });
        const summary = buildNewRxSummary(publicLayer.answers, { locale: fresh.locale });
        if (!store.updateAssistedConsultation({
          id: fresh.id, pharmacyId: pharmacy.id, revision, publicAnswers: publicLayer.answers,
          privateAnswers: privateLayer.answers, summary, at,
        })) return fail('revision-conflict');
        store.insertAmendment({
          id: randomUUID(), consultationId: fresh.id, pharmacyId: pharmacy.id, actor,
          baseRevision: revision, resultingRevision: revision + 1, operationId, bindingHash: binding,
          publicAnswers: publicLayer.answers, privateAnswers: privateLayer.answers,
          comment: comment ?? null, createdAt: at,
        });
        store.supersedeReviews(fresh.id, at, 'staff-amended');
        if (comment !== null) {
          store.db.prepare('UPDATE consultations SET final_comment = ? WHERE id = ?').run(comment, fresh.id);
        }
        return { ok: true, revision: revision + 1, amended: true, reviewInvalidated: true };
      });
    } catch (error) {
      // Two service instances can race the same operation; the UNIQUE constraint is the arbiter.
      if (/UNIQUE/i.test(String(error?.message || ''))) {
        const stored = store.getAmendment(current.id, operationId);
        if (stored && stored.bindingHash === binding) return replay(stored);
        return fail('operation-conflict');
      }
      if (error?.busy === true) return fail('busy');
      throw error;
    }
  }


  // Completion requires a documented note supplied in the same request. The transition is checked
  // inside the write transaction and a refusal throws, so the inserted note is rolled back and a
  // refused completion never leaves a note behind.
  function staffComplete({ pharmacyId, consultationId, staffUser, note, followUp = false } = {}) {
    const consultation = store.getConsultationForPharmacy(String(pharmacyId ?? ''), String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    const text = cleanText(note, NOTE_MAX);
    if (!text) return fail('note-required');
    const completable = (row) => Boolean(row) && (row.status === 'submitted' || row.status === 'booked');
    if (!completable(consultation)) return fail('not-submittable');
    const refused = new Error('completion-refused');
    try {
      return store.tx(() => {
        const fresh = store.getConsultationForPharmacy(String(pharmacyId ?? ''), consultation.id);
        if (!completable(fresh)) throw refused;
        const at = stamp();
        store.addNote({
          consultationId: consultation.id, staffUser: String(staffUser ?? '').slice(0, 60),
          pharmacyId, body: text, createdAt: at,
        });
        if (!store.completeConsultation({
          id: consultation.id, pharmacyId, at, followUp: followUp === true,
        })) throw refused;
        if (followUp === true) {
          store.insertFollowUp({
            id: randomUUID(), consultationId: consultation.id, pharmacyId, status: 'pending',
            dueOn: null, priority: 2, note: null,
            createdBy: String(staffUser ?? '').slice(0, 60), createdAt: at,
          });
        }
        return { ok: true, status: 'completed', notes: store.listNotes(consultation.id) };
      });
    } catch (error) {
      if (error === refused) return fail('not-submittable');
      throw error;
    }
  }

  // ---- callback calendar (P4) ----
  // 30-minute blocks, hold-then-confirm. Every mutation re-reads its rows inside the write
  // transaction, so exactly one of two concurrent confirms wins and the loser gets `slot-taken`.
  // Holds expire lazily on read; no timer.
  function blockView(block) {
    if (!block) return null;
    return {
      id: block.id, startsAt: block.startsAt, endsAt: block.endsAt,
      state: block.state, holdExpiresAt: block.holdExpiresAt,
    };
  }

  const staffBlockView = (block) => ({
    ...blockView(block), consultationId: block.consultationId, followUpId: block.followUpId ?? null,
  });

  function windowPayload(block) {
    return { startsAt: block.startsAt, endsAt: block.endsAt };
  }

  function notify({ audience, pharmacyId, consultationId, kind, payload, at }) {
    store.addNotification({ audience, pharmacyId, consultationId, kind, payload, createdAt: at });
  }

  // Bounds are optional: a grid shows every window from the current one onwards unless the caller
  // narrows it. `from` starts one window back so a window in progress is still visible.
  function rangeBounds(from, to) {
    const start = Number.isSafeInteger(from) ? from : now().getTime() - SLOT_MS;
    const end = Number.isSafeInteger(to) ? to : Number.MAX_SAFE_INTEGER;
    return { from: start, to: Math.max(start, end) };
  }

  function staffCreateBlocks({ pharmacyId, staffUser, startsAt, count = 1 } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const start = Number(startsAt);
    const total = Number(count ?? 1);
    if (!isAlignedSlot(start)) return fail('slot-invalid');
    if (!Number.isInteger(total) || total < 1 || total > MAX_RANGE) return fail('slot-invalid');
    // A window whose 30 minutes have elapsed can no longer be a callback; one still in progress is
    // legal, so the bound is the window's end, not its start.
    if (start + SLOT_MS <= now().getTime()) return fail('slot-invalid');
    const at = stamp();
    return attempt(() => store.tx(() => {
      const blocks = [];
      for (let index = 0; index < total; index += 1) {
        const id = randomUUID();
        try {
          store.insertBlock({
            id, pharmacyId: pharmacy.id, startsAt: start + index * SLOT_MS,
            createdBy: String(staffUser ?? '').slice(0, 60), createdAt: at, updatedAt: at,
          });
        } catch (error) {
          // The partial unique index, not a read-then-write, is what refuses a duplicate slot.
          if (/UNIQUE/i.test(String(error?.message || ''))) throw new Refusal('slot-exists');
          throw error;
        }
        blocks.push(store.getBlock(id));
      }
      return { ok: true, blocks: blocks.map(staffBlockView), now: now().getTime() };
    }));
  }

  function staffBlocks({ pharmacyId, from, to } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const bounds = rangeBounds(Number(from), Number(to));
    store.releaseExpiredHolds(now().getTime());
    return {
      ok: true,
      blocks: store.listBlocks(pharmacy.id, bounds).map(staffBlockView),
      now: now().getTime(),
      ...bounds,
    };
  }

  // An open or held window is withdrawn; a booked one also cancels the booking, because a staff
  // "cancel" on a booked slot must leave the patient informed rather than silently dropped.
  function staffCancelBlock({ pharmacyId, blockId } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    return attempt(() => store.tx(() => {
      store.releaseExpiredHolds(now().getTime());
      const block = store.getBlockForPharmacy(pharmacy.id, String(blockId ?? ''));
      if (!block || block.state === 'cancelled') return fail('slot-not-found');
      const at = stamp();
      if (block.state === 'booked' && block.followUpId) {
        // Cancelling a follow-up appointment releases the window and notifies the patient; the
        // follow-up work item itself stays pending, so the care task cannot silently disappear.
        const followUp = store.getFollowUp(pharmacy.id, block.followUpId);
        if (!followUp || !store.releaseBlock({ id: block.id, pharmacyId: pharmacy.id, at })) {
          throw new Refusal('slot-taken');
        }
        return {
          ok: true, block: staffBlockView(store.getBlock(block.id)),
          cancelledBooking: true, followUp: followUpView(followUp), now: now().getTime(),
        };
      }
      if (block.state === 'booked') {
        const consultation = store.getConsultationForPharmacy(pharmacy.id, block.consultationId);
        if (!consultation || !store.reopenConsultation({ id: consultation.id, pharmacyId: pharmacy.id, at })) {
          throw new Refusal('not-bookable');
        }
        if (!store.releaseBlock({ id: block.id, pharmacyId: pharmacy.id, at })) throw new Refusal('slot-taken');
        notify({
          audience: 'patient', pharmacyId: pharmacy.id, consultationId: consultation.id,
          kind: 'booking-cancelled', payload: { consultationId: consultation.id, ...windowPayload(block) }, at,
        });
        return { ok: true, block: staffBlockView(store.getBlock(block.id)), cancelledBooking: true, now: now().getTime() };
      }
      if (!store.cancelBlock({ id: block.id, pharmacyId: pharmacy.id, at })) throw new Refusal('slot-taken');
      return { ok: true, block: staffBlockView(store.getBlock(block.id)), cancelledBooking: false, now: now().getTime() };
    }));
  }

  // One transaction: release the old window, take the new one, notify the affected patient once.
  function staffMoveBooking({ pharmacyId, consultationId, blockId } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    return attempt(() => store.tx(() => {
      const consultation = store.getConsultationForPharmacy(pharmacy.id, String(consultationId ?? ''));
      if (!consultation) return fail('consultation-not-found');
      if (consultation.status !== 'booked') return fail('not-bookable');
      store.releaseExpiredHolds(now().getTime());
      const current = store.bookedBlockForConsultation(consultation.id);
      if (!current) return fail('not-bookable');
      const target = store.getBlockForPharmacy(pharmacy.id, String(blockId ?? ''));
      if (!target) return fail('slot-not-found');
      if (target.id === current.id) {
        return { ok: true, booking: blockView(current), unchanged: true, now: now().getTime() };
      }
      if (target.state !== 'open') return fail('slot-taken');
      const at = stamp();
      if (!store.releaseBlock({ id: current.id, pharmacyId: pharmacy.id, at })) throw new Refusal('slot-taken');
      if (!store.assignBlock({
        id: target.id, pharmacyId: pharmacy.id, consultationId: consultation.id, at,
      })) throw new Refusal('slot-taken');
      notify({
        audience: 'patient', pharmacyId: pharmacy.id, consultationId: consultation.id,
        kind: 'booking-moved', payload: { consultationId: consultation.id, from: windowPayload(current), to: windowPayload(target) }, at,
      });
      return { ok: true, booking: blockView(store.getBlock(target.id)), now: now().getTime() };
    }));
  }

  function patientCalendar({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    if (!consultation.pharmacyId) return fail('not-bookable');
    store.releaseExpiredHolds(now().getTime());
    const bounds = rangeBounds(null, null);
    const blocks = store.listBlocks(consultation.pharmacyId, bounds);
    return {
      ok: true,
      consultationId: consultation.id,
      status: consultation.status,
      booking: blockView(store.bookedBlockForConsultation(consultation.id)),
      // Every live window of that pharmacy: taken ones stay visible as disabled options with their
      // state label. `mine` marks the caller's own hold, never another patient's consultation.
      blocks: blocks.map((block) => ({ ...blockView(block), mine: block.consultationId === consultation.id })),
      now: now().getTime(),
      ...bounds,
    };
  }

  function patientHoldBlock({ accountId, consultationId, blockId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return attempt(() => store.tx(() => {
      const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!consultation) return fail('consultation-not-found');
      if (consultation.status !== 'submitted') return fail('not-bookable');
      const at = stamp();
      const nowMs = now().getTime();
      store.releaseExpiredHolds(nowMs);
      const block = store.getBlockForPharmacy(consultation.pharmacyId, String(blockId ?? ''));
      if (!block) return fail('slot-not-found');
      if (block.state === 'held' && block.consultationId === consultation.id) {
        return { ok: true, block: blockView(block), holdExpiresAt: block.holdExpiresAt, now: nowMs };
      }
      if (block.state !== 'open') return fail('slot-taken');
      const holdExpiresAt = nowMs + HOLD_MS;
      store.releaseHeldBlocks({ consultationId: consultation.id, keepId: block.id, at });
      if (!store.holdBlock({
        id: block.id, pharmacyId: consultation.pharmacyId, consultationId: consultation.id, holdExpiresAt, at,
      })) throw new Refusal('slot-taken');
      return {
        ok: true, block: blockView(store.getBlock(block.id)), holdExpiresAt, holdMs: HOLD_MS, now: nowMs,
      };
    }));
  }

  function patientConfirmBlock({ accountId, consultationId, blockId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return attempt(() => store.tx(() => {
      const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!consultation) return fail('consultation-not-found');
      const nowMs = now().getTime();
      const block = store.getBlockForPharmacy(consultation.pharmacyId, String(blockId ?? ''));
      if (!block) return fail('slot-not-found');
      // Expiry is judged on the pre-release row: the lazy release below clears `consultation_id`, so
      // reading after it would report a patient's own lapsed hold as a window someone else took.
      const own = block.state === 'held' && block.consultationId === consultation.id;
      const expired = own && block.holdExpiresAt !== null && block.holdExpiresAt <= nowMs;
      store.releaseExpiredHolds(nowMs);
      if (expired) return fail('hold-expired');
      // The window is checked before the consultation status, so the loser of a concurrent confirm
      // reports `slot-taken` about the window it lost rather than a generic refusal.
      if (!own) return fail('slot-taken');
      if (consultation.status !== 'submitted') return fail('not-bookable');
      const at = stamp();
      if (!store.bookConsultation({
        id: consultation.id, accountId, pharmacyId: consultation.pharmacyId, at,
      })) throw new Refusal('not-bookable');
      if (!store.bookBlock({
        id: block.id, pharmacyId: consultation.pharmacyId, consultationId: consultation.id, at,
      })) throw new Refusal('slot-taken');
      const payload = { consultationId: consultation.id, ...windowPayload(block) };
      notify({ audience: 'staff', pharmacyId: consultation.pharmacyId, consultationId: consultation.id, kind: 'booking-confirmed', payload, at });
      notify({ audience: 'patient', pharmacyId: consultation.pharmacyId, consultationId: consultation.id, kind: 'booking-confirmed', payload, at });
      return {
        ok: true, status: 'booked', booking: blockView(store.getBlock(block.id)),
        unread: store.countUnreadPatientNotifications(accountId), now: nowMs,
      };
    }));
  }

  function patientCancelBooking({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return attempt(() => store.tx(() => {
      const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!consultation) return fail('consultation-not-found');
      if (consultation.status !== 'booked') return fail('not-bookable');
      const block = store.bookedBlockForConsultation(consultation.id);
      if (!block) return fail('not-bookable');
      const at = stamp();
      if (!store.reopenConsultation({
        id: consultation.id, pharmacyId: consultation.pharmacyId, at,
      })) throw new Refusal('not-bookable');
      if (!store.releaseBlock({ id: block.id, pharmacyId: consultation.pharmacyId, at })) throw new Refusal('not-bookable');
      notify({
        audience: 'staff', pharmacyId: consultation.pharmacyId, consultationId: consultation.id,
        kind: 'booking-cancelled', payload: { consultationId: consultation.id, ...windowPayload(block) }, at,
      });
      return { ok: true, status: 'submitted', booking: null, now: now().getTime() };
    }));
  }

  function patientNotifications({ accountId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return {
      ok: true,
      count: store.countUnreadPatientNotifications(accountId),
      notifications: store.listPatientNotifications(accountId),
    };
  }

  function markPatientNotificationsRead({ accountId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return { ok: true, marked: store.markPatientNotificationsRead(accountId, stamp()) };
  }

  function notificationCount({ pharmacyId } = {}) {
    return { ok: true, count: store.countUnreadNotifications(String(pharmacyId ?? '')) };
  }

  function markNotificationsRead({ pharmacyId, consultationId = null } = {}) {
    return {
      ok: true,
      marked: store.markNotificationsRead(
        String(pharmacyId ?? ''), stamp(), consultationId ? String(consultationId) : null,
      ),
    };
  }

  // ---- encrypted local backup (pharmacy scope only) ----
  // The key lives in the service environment, never in this database, the export or the webroot, so
  // a downloaded file alone cannot be decrypted. A missing key disables the feature honestly rather
  // than producing an unencrypted or dummy success.
  const backupAvailable = () => backupKey !== null;
  const safeName = (value) => String(value ?? '').replace(/[^a-z0-9-]/gi, '').slice(0, 64) || 'pharmacie';

  function snapshotFiles() {
    try {
      return fs.readdirSync(backupDir).filter((name) => /^pre-restore-[A-Za-z0-9-]+\.json$/.test(name));
    } catch { return []; }
  }

  function backupStatus() {
    if (!backupAvailable()) {
      return { ok: true, available: false, keyConfigured: false, snapshotCount: 0, lastSnapshotAt: null };
    }
    const files = snapshotFiles();
    let lastSnapshotAt = null;
    for (const name of files) {
      try {
        const at = fs.statSync(path.join(backupDir, name)).mtime.toISOString();
        if (!lastSnapshotAt || at > lastSnapshotAt) lastSnapshotAt = at;
      } catch { /* a vanished snapshot is not an error */ }
    }
    return { ok: true, available: true, keyConfigured: true, snapshotCount: files.length, lastSnapshotAt };
  }

  function writeSnapshot(pharmacyId) {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(backupDir, 0o700); } catch { /* existing directory */ }
    const createdAt = stamp();
    ensureLegacyFollowUps(pharmacyId);
    const data = store.exportPharmacyScope(pharmacyId);
    const envelope = encryptBackup(backupKey, pharmacyId, {
      kind: 'pharmacy-data', version: 2, pharmacyId, createdAt, data,
    });
    const name = `pre-restore-${createdAt.replace(/[:.]/g, '-')}-${safeName(pharmacyId)}.json`;
    const target = path.join(backupDir, name);
    const temporary = path.join(backupDir, `.${name}.tmp`);
    fs.writeFileSync(temporary, JSON.stringify(envelope), { mode: 0o600 });
    fs.renameSync(temporary, target);
    fs.chmodSync(target, 0o600);
    return name;
  }

  function createBackup({ pharmacyId } = {}) {
    if (!backupAvailable()) return fail('backup-unavailable');
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const createdAt = stamp();
    ensureLegacyFollowUps(pharmacy.id);
    const payload = {
      kind: 'pharmacy-data', version: 3, pharmacyId: pharmacy.id, createdAt,
      data: store.exportPharmacyScope(pharmacy.id),
    };
    const envelope = encryptBackup(backupKey, pharmacy.id, payload);
    return {
      ok: true, filename: `consultations-${safeName(pharmacy.id)}-${createdAt.replace(/[:.]/g, '-')}.json`,
      envelope,
    };
  }

  function restoreBackup({ pharmacyId, envelope, confirm, preview = false } = {}) {
    if (!backupAvailable()) return fail('backup-unavailable');
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    if (preview !== true && confirm !== true) return fail('restore-unconfirmed');
    let payload;
    try {
      payload = decryptBackup(backupKey, pharmacy.id, envelope);
    } catch { return fail('backup-invalid'); }
    // Version 1 envelopes predate laboratories, reviews and follow-up children; version 3 adds the
    // pharmacy-local staff authentication block. A future version is refused rather than guessed.
    if (payload.kind !== 'pharmacy-data' || ![1, 2, 3].includes(payload.version) || payload.pharmacyId !== pharmacy.id) {
      return fail('backup-invalid');
    }
    let data;
    try {
      data = validateBackupRows(payload.data, pharmacy.id);
    } catch { return fail('backup-invalid'); }
    // Provenance/trust verification happens before preview or any mutation.
    if (!verifyRestoredProvenance(data, pharmacy.id)) return fail('backup-invalid');
    const createdAt = typeof payload.createdAt === 'string' ? payload.createdAt : null;
    // A preview decrypts, authenticates and validates the payload but writes nothing; the UI shows
    // these counts before the destructive confirmation.
    if (preview === true) {
      return {
        ok: true, preview: {
          consultations: data.consultations.length, messages: data.messages.length,
          notes: data.notes.length, notifications: data.notifications.length, blocks: data.blocks.length,
          labs: data.labs.length, reviews: data.reviews.length, followUps: data.followUps.length,
          amendments: data.amendments.length,
        }, createdAt, version: payload.version,
      };
    }
    let snapshot;
    try {
      snapshot = writeSnapshot(pharmacy.id);
    } catch { return fail('backup-unavailable'); }
    const restored = store.restorePharmacyScope(pharmacy.id, data);
    return { ok: true, restored, snapshot, createdAt, version: payload.version };
  }

  function assistantStatusView() {
    return { ok: true, ...status(), opening: openingQuestion('fr') };
  }

  return {
    register, login, sessionFromToken, logout, requestReset, issueResetToken, resetPassword, setNotifyEmail,
    listPharmacies, createConsultation, listConsultations, getConsultation, saveConsultation,
    submitConsultation, startInterview, assistantTurn, assistantStatus: assistantStatusView,
    staffQueue, staffCase, staffAddNote, staffAssist, staffComplete, notificationCount, markNotificationsRead,
    staffCreateCase, staffAddLab, staffRemoveLab, staffAttestReview,
    staffCreateFollowUp, staffUpdateFollowUp, staffCompleteFollowUp, staffCancelFollowUp,
    staffBookFollowUp, staffBookConsultation,
    staffCreateInvitation, staffRevokeInvitation, redeemInvitation, invitationCase,
    invitationSave, invitationSubmit,
    patientHide, patientRestore, patientDeleteDraft, patientCancelDraft, listHiddenConsultations,
    staffCreateBlocks, staffBlocks, staffCancelBlock, staffMoveBooking,
    backupStatus, createBackup, restoreBackup,
    patientCalendar, patientHoldBlock, patientConfirmBlock, patientCancelBooking,
    patientNotifications, markPatientNotificationsRead,
    hashPassword, verifyPassword,
  };
}

export { LOCALES };
