// Additive store for the synthetic consultation module. It opens its own SQLite connection to the
// same file as the collecte store, so both modules share one persistent test database without
// sharing an open handle. Tables are created idempotently and `PRAGMA user_version` is raised
// monotonically. Version 6 adds case kinds, versioned new-Rx questions, invitations (QR), staff
// laboratories, review attestations, follow-up children and patient visibility. Version 8 adds the
// consultation channel, consent/clinical payloads, vitals and bounded documents. Version 9 adds the
// explicit tenant-local patient association (`patient_id`, never derived from a name or RAMQ) and the
// review digest version, so a new attestation binds vitals, documents and the clinical assessment.
// Version 10 adds the normalized RAMQ column used only to link a patient's own cases at the same
// pharmacy; it is a tenant-local association key, not an identity or a clinical fact. Version 11 adds
// the care-responsibility facts: the responsible pharmacist acknowledgement, the closure kind and the
// bounded contact-attempt log. None of them is inferred from a notification read flag. Version 12
// replaces the plaintext RAMQ lookup value with a keyed HMAC tag when an at-rest key is configured.
// Version 13 adds the tamper-evident clinical access audit (a per-pharmacy SHA-256 hash chain),
// persistent rate-limit buckets and the staff TOTP-MFA columns. Version 14 adds legal holds, the
// patient-requested correction log, a per-pharmacy retention policy and the patient-rights erasure
// path (scrub + tombstone; no audit history is deleted). Version 15 adds the `erased_at` tombstone
// timestamp, the stateful MFA challenge ledger and the staff-credential MFA envelope coverage.
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { normalizeRamq } from '../shared/ramq.mjs';

export const SCHEMA_VERSION = 16;
// The RAMQ lookup tag is a deterministic keyed HMAC: it links a patient's own cases inside one pharmacy
// without storing the health-insurance number in a plaintext, indexed column. Without the key the
// normalized value is kept instead (unencrypted local development/test mode only).
const RAMQ_TAG_CONTEXT = 'aipharmagent-ramq-lookup-v1:';
// Application-level encryption at rest for the sensitive answer/note/document/assessment columns.
// Ciphertext is self-describing, so legacy plaintext rows stay readable and are migrated only by the
// explicit re-encryption helper. This is a companion layer to OS full-disk encryption, not a substitute.
const FIELD_PREFIX = 'enc:v1:';
const FIELD_AAD = Buffer.from('aipharmagent-field-v1', 'utf8');

export function createFieldCodec(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('db-encryption-key-must-be-32-bytes');
  return {
    encrypt(value) {
      if (typeof value !== 'string' || value.startsWith(FIELD_PREFIX)) return value;
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
      cipher.setAAD(FIELD_AAD);
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return `${FIELD_PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`;
    },
    decrypt(value) {
      if (typeof value !== 'string' || !value.startsWith(FIELD_PREFIX)) return value;
      const [iv, tag, data] = value.slice(FIELD_PREFIX.length).split(':');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), { authTagLength: 16 });
      decipher.setAAD(FIELD_AAD);
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
    },
  };
}
// A callback window is 30 minutes. Derived, never stored: `ends_at = starts_at + SLOT_MS`.
export const SLOT_MS = 30 * 60 * 1000;

// ---- tamper-evident clinical access audit ----
// Every entry hashes its canonical fields together with the previous entry's hash inside the same
// pharmacy, so a deleted, reordered or edited row breaks the chain at the first affected seq. The
// genesis hash is a fixed all-zero value per pharmacy; nothing is chained across tenants.
export const AUDIT_GENESIS = '0'.repeat(64);

export function clinicalAuditHash(entry, prevHash) {
  return createHash('sha256').update(JSON.stringify([
    prevHash, entry.id, entry.at, entry.pharmacyId, entry.actor ?? null, entry.actorRole ?? null,
    entry.action, entry.objectType, entry.objectId ?? null, entry.patientId ?? null,
    entry.purpose ?? null, entry.outcome,
  ])).digest('hex');
}

export const auditEntryRow = (row) => row && {
  seq: Number(row.seq),
  id: row.id,
  at: row.at,
  pharmacyId: row.pharmacy_id,
  actor: row.actor ?? null,
  actorRole: row.actor_role ?? null,
  action: row.action,
  objectType: row.object_type,
  objectId: row.object_id ?? null,
  patientId: row.patient_id ?? null,
  purpose: row.purpose ?? null,
  outcome: row.outcome,
  prevHash: row.prev_hash,
  entryHash: row.entry_hash,
};

// Pure verification over exported or restored entries, in seq order. The first broken entry is named,
// so a truncated, reordered or edited history is reported instead of silently trusted.
export function verifyClinicalAuditRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let prev = AUDIT_GENESIS;
  let lastSeq = 0;
  for (const row of list) {
    const entry = row && row.pharmacyId ? row : auditEntryRow(row);
    if (!entry || !Number.isInteger(entry.seq) || entry.seq <= lastSeq) {
      return { ok: false, total: list.length, brokenAt: entry?.seq ?? null };
    }
    lastSeq = entry.seq;
    if (entry.prevHash !== prev || clinicalAuditHash(entry, prev) !== entry.entryHash) {
      return { ok: false, total: list.length, brokenAt: entry.seq };
    }
    prev = entry.entryHash;
  }
  return { ok: true, total: list.length, head: prev };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS patient_accounts (
  id TEXT PRIMARY KEY,
  email_normalized TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  locale TEXT NOT NULL,
  created_at TEXT NOT NULL,
  verified_at TEXT,
  disabled_at TEXT
);

CREATE TABLE IF NOT EXISTS patient_sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES patient_accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  csrf TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS patient_sessions_account ON patient_sessions(account_id);

CREATE TABLE IF NOT EXISTS patient_reset_tokens (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES patient_accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS pharmacies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  connected INTEGER NOT NULL DEFAULT 1,
  synthetic INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consultations (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES patient_accounts(id),
  pharmacy_id TEXT,
  status TEXT NOT NULL,
  locale TEXT NOT NULL,
  revision INTEGER NOT NULL,
  public_answers TEXT NOT NULL,
  private_answers TEXT NOT NULL,
  summary TEXT,
  submission_id TEXT,
  submission_hash TEXT,
  transcript_flags TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_at TEXT,
  completed_at TEXT,
  follow_up INTEGER NOT NULL DEFAULT 0,
  intake_case_id TEXT,
  patient_id TEXT
);
CREATE INDEX IF NOT EXISTS consultations_account ON consultations(account_id);
CREATE INDEX IF NOT EXISTS consultations_pharmacy ON consultations(pharmacy_id, status);
-- The stable public-intake submission id and the transient case that produced it. Rows written before
-- this column existed have NULL origin: they can be reconciled by pharmacy+payload hash but their exact
-- case is unknown, and that ambiguity is never invented or backfilled.
CREATE INDEX IF NOT EXISTS consultations_submission ON consultations(submission_id);

CREATE TABLE IF NOT EXISTS consultation_save_operations (
  consultation_id TEXT NOT NULL REFERENCES consultations(id),
  operation_id TEXT NOT NULL,
  binding_hash TEXT NOT NULL,
  base_revision INTEGER NOT NULL,
  resulting_revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (consultation_id, operation_id)
);

CREATE TABLE IF NOT EXISTS consultation_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  consultation_id TEXT NOT NULL REFERENCES consultations(id),
  role TEXT NOT NULL,
  locale TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consultation_messages_case ON consultation_messages(consultation_id, id);

CREATE TABLE IF NOT EXISTS consultation_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  consultation_id TEXT NOT NULL REFERENCES consultations(id),
  staff_user TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consultation_notes_case ON consultation_notes(consultation_id, id);

CREATE TABLE IF NOT EXISTS consultation_staff_revocations (
  sid TEXT PRIMARY KEY,
  revoked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consultation_staff_activity (
  sid TEXT PRIMARY KEY,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS consultation_staff_activity_exp ON consultation_staff_activity(expires_at);

-- Local staff authentication authority. The imported read-only snapshot is only a bootstrap: a local
-- password override, a disabled state and a session epoch live here, on the pharmacy server. A reset
-- stores only a token hash; the recovery credential is hashed and used by a local operator procedure,
-- never by an HTTP route.
CREATE TABLE IF NOT EXISTS staff_credentials (
  pharmacy_id TEXT NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT,
  role TEXT,
  disabled_at TEXT,
  session_epoch INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (pharmacy_id, username)
);

CREATE TABLE IF NOT EXISTS staff_password_resets (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  username TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  issued_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS staff_recovery (
  pharmacy_id TEXT PRIMARY KEY,
  credential_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS staff_auth_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  username TEXT,
  actor TEXT
);

-- Tamper-evident clinical access/disclosure log. Each row chains the previous entry's hash inside one
-- pharmacy; seq is monotonic and never reused, so a removal leaves a detectable gap.
CREATE TABLE IF NOT EXISTS clinical_access_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  actor TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT,
  patient_id TEXT,
  purpose TEXT,
  outcome TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS clinical_access_audit_pharmacy ON clinical_access_audit(pharmacy_id, seq);

-- Brute-force throttling must survive a process restart. The fixed one-minute window keeps the table
-- small and lets an expired bucket be pruned on every call.
CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  until INTEGER NOT NULL
);

-- A second-factor challenge is a server-side, single-use, attempt-capped record. The signed token only
-- carries an id: possession alone is never enough after use, after five failed attempts or after expiry.
CREATE TABLE IF NOT EXISTS mfa_challenges (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  username TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL DEFAULT 'mfa',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS mfa_challenges_expiry ON mfa_challenges(expires_at);

-- A legal hold freezes retention/erasure for one case or one dossier of this pharmacy. Only an explicit
-- release clears it; nothing expires it automatically.
CREATE TABLE IF NOT EXISTS legal_holds (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  consultation_id TEXT,
  patient_id TEXT,
  reason TEXT NOT NULL,
  placed_by TEXT NOT NULL,
  placed_at TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT
);
CREATE INDEX IF NOT EXISTS legal_holds_pharmacy ON legal_holds(pharmacy_id, patient_id, released_at);

-- A patient-requested correction is an annotation, not a silent overwrite of the original submission.
CREATE TABLE IF NOT EXISTS correction_log (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  consultation_id TEXT NOT NULL,
  patient_id TEXT,
  note TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS correction_log_consultation ON correction_log(consultation_id, created_at);

-- Retention is a pharmacy decision with an explicit, stored policy. No policy means the documented
-- server default applies; nothing is purged implicitly.
CREATE TABLE IF NOT EXISTS pharmacy_settings (
  pharmacy_id TEXT PRIMARY KEY,
  retention_policy_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audience TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  consultation_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS notifications_pharmacy ON notifications(pharmacy_id, read_at);

CREATE TABLE IF NOT EXISTS calendar_blocks (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  consultation_id TEXT,
  hold_expires_at INTEGER,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL
);
-- One live block per pharmacy and start time. This index is the double-booking guard: inside
-- BEGIN IMMEDIATE the loser of a race gets a UNIQUE error, never a second booking. Cancelled rows
-- are excluded so a withdrawn window can be offered again.
CREATE UNIQUE INDEX IF NOT EXISTS calendar_blocks_slot
  ON calendar_blocks(pharmacy_id, starts_at) WHERE state <> 'cancelled';
-- One active booking per consultation.
CREATE UNIQUE INDEX IF NOT EXISTS calendar_blocks_booking
  ON calendar_blocks(consultation_id) WHERE state = 'booked';
CREATE INDEX IF NOT EXISTS calendar_blocks_grid ON calendar_blocks(pharmacy_id, starts_at);

-- QR invitation: only a hash of the token is stored. It is bound to one staff-selected synthetic
-- new-Rx case and a form version, and is single-use. Invitation sessions are separate from patient
-- accounts so a scanned phone can only reach its own form, never a dossier or history.
CREATE TABLE IF NOT EXISTS consultation_invitations (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  consultation_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS consultation_invitations_case ON consultation_invitations(consultation_id);

CREATE TABLE IF NOT EXISTS invitation_sessions (
  id TEXT PRIMARY KEY,
  invitation_id TEXT NOT NULL,
  consultation_id TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT
);

-- Technician-entered laboratories. Staff-only: never in a patient payload, queue row, notification,
-- print document or graph. availability distinguishes "no result" from "normal".
CREATE TABLE IF NOT EXISTS consultation_labs (
  id TEXT PRIMARY KEY,
  consultation_id TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  analyte TEXT NOT NULL,
  value TEXT,
  unit TEXT,
  collected_on TEXT,
  reference_range TEXT,
  source TEXT NOT NULL,
  availability TEXT NOT NULL,
  note TEXT,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consultation_labs_case ON consultation_labs(consultation_id);

-- A pharmacist attestation is bound to the exact canonical case digest. Any relevant change
-- supersedes it; history is retained and nothing is retroactively approved.
CREATE TABLE IF NOT EXISTS consultation_reviews (
  id TEXT PRIMARY KEY,
  consultation_id TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  role TEXT NOT NULL,
  digest TEXT NOT NULL,
  digest_version INTEGER NOT NULL DEFAULT 2,
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  superseded_at TEXT,
  superseded_reason TEXT
);
CREATE INDEX IF NOT EXISTS consultation_reviews_case ON consultation_reviews(consultation_id);

-- Attributable staff assistance: the exact payload and actor for each technician save, with the
-- operation id that makes a lost acknowledgement replay-safe. The patient's original submission is
-- never overwritten by this table.
CREATE TABLE IF NOT EXISTS consultation_amendments (
  id TEXT PRIMARY KEY,
  consultation_id TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  base_revision INTEGER NOT NULL,
  resulting_revision INTEGER NOT NULL,
  operation_id TEXT NOT NULL,
  binding_hash TEXT NOT NULL,
  public_answers TEXT NOT NULL,
  private_answers TEXT NOT NULL,
  comment TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (consultation_id, operation_id)
);
CREATE INDEX IF NOT EXISTS consultation_amendments_case ON consultation_amendments(consultation_id);

-- Follow-up is an independent child work item of a parent encounter; completing the parent never
-- reopens it. due_on is an America/Toronto calendar date, priority is manual and independent.
CREATE TABLE IF NOT EXISTS consultation_follow_ups (
  id TEXT PRIMARY KEY,
  consultation_id TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  status TEXT NOT NULL,
  due_on TEXT,
  priority INTEGER NOT NULL DEFAULT 2,
  note TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  cancelled_at TEXT,
  legacy INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS consultation_follow_ups_pharmacy ON consultation_follow_ups(pharmacy_id, status, due_on);

-- Technician-recorded vital signs. A blood pressure row and a glycemia row are separate rows; an
-- absent value is NULL, never a sentinel. Staff-only: never in a patient payload or a graph.
CREATE TABLE IF NOT EXISTS consultation_vitals (
  id TEXT PRIMARY KEY,
  consultation_id TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  measured_on TEXT NOT NULL,
  sbp INTEGER,
  dbp INTEGER,
  pulse INTEGER,
  glycemia REAL,
  note TEXT,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consultation_vitals_case ON consultation_vitals(consultation_id);

-- Bounded local attachments (PDF/image/text only). The bytes stay on the pharmacy server; the size
-- and media type are recorded so a restore can validate every row before writing it.
CREATE TABLE IF NOT EXISTS consultation_documents (
  id TEXT PRIMARY KEY,
  consultation_id TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  context_note TEXT,
  data_base64 TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consultation_documents_case ON consultation_documents(consultation_id);
`;

export const SYNTHETIC_PHARMACIES = [
  { id: 'pharmacie-test-synthetique', name: 'Environnement de validation — 1' },
  { id: 'pharmacie-synthetique-alpha', name: 'Environnement de validation — 2' },
  { id: 'pharmacie-synthetique-beta', name: 'Environnement de validation — 3' },
];

// How the encounter reached the pharmacy. `web` is the accountless public form and the default of
// every row written before this column existed.
export const CHANNELS = Object.freeze(['counter', 'phone', 'web']);
export const URGENCIES = Object.freeze(['urgent', 'semi-urgent', 'non-urgent']);
export const WORKFLOW_STEP_IDS = Object.freeze([
  'patient_form', 'tech_confirmed', 'pharmacist_eval', 'documentation', 'follow_up', 'completed',
]);
export const VITAL_KINDS = Object.freeze(['blood-pressure', 'glycemia']);

const OPENING_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const TIME_HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const OPENING_SLOT_MINUTES = Object.freeze([10, 15, 20, 30, 45, 60]);
export const DEFAULT_OPENING_HOURS = Object.freeze({
  slotMinutes: 30,
  days: Object.freeze({
    mon: Object.freeze({ open: true, start: '09:00', end: '18:00' }),
    tue: Object.freeze({ open: true, start: '09:00', end: '18:00' }),
    wed: Object.freeze({ open: true, start: '09:00', end: '18:00' }),
    thu: Object.freeze({ open: true, start: '09:00', end: '18:00' }),
    fri: Object.freeze({ open: true, start: '09:00', end: '18:00' }),
    sat: Object.freeze({ open: true, start: '09:00', end: '17:00' }),
    sun: Object.freeze({ open: true, start: '10:00', end: '17:00' }),
  }),
});

export function cloneOpeningHours(hours = DEFAULT_OPENING_HOURS) {
  const slotMinutes = OPENING_SLOT_MINUTES.includes(Number(hours?.slotMinutes))
    ? Number(hours.slotMinutes) : DEFAULT_OPENING_HOURS.slotMinutes;
  const days = {};
  for (const day of OPENING_DAYS) {
    const fallback = DEFAULT_OPENING_HOURS.days[day];
    const source = hours?.days?.[day];
    days[day] = {
      open: typeof source?.open === 'boolean' ? source.open : fallback.open,
      start: TIME_HHMM.test(String(source?.start ?? '')) ? String(source.start) : fallback.start,
      end: TIME_HHMM.test(String(source?.end ?? '')) ? String(source.end) : fallback.end,
    };
  }
  return { slotMinutes, days };
}

export function normalizeOpeningHours(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, code: 'invalid-opening-hours' };
  }
  const slotMinutes = input.slotMinutes === undefined
    ? DEFAULT_OPENING_HOURS.slotMinutes : Number(input.slotMinutes);
  if (!OPENING_SLOT_MINUTES.includes(slotMinutes)) {
    return { ok: false, code: 'invalid-opening-hours' };
  }
  const rawDays = input.days;
  if (!rawDays || typeof rawDays !== 'object' || Array.isArray(rawDays)) {
    return { ok: false, code: 'invalid-opening-hours' };
  }
  const days = {};
  for (const day of OPENING_DAYS) {
    const entry = rawDays[day];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, code: 'invalid-opening-hours' };
    }
    const open = entry.open === true;
    const start = String(entry.start ?? '');
    const end = String(entry.end ?? '');
    if (!TIME_HHMM.test(start) || !TIME_HHMM.test(end)) {
      return { ok: false, code: 'invalid-opening-hours' };
    }
    if (open && start >= end) {
      return { ok: false, code: 'invalid-opening-hours' };
    }
    days[day] = { open, start, end };
  }
  return { ok: true, value: { slotMinutes, days } };
}

const safeJson = (value) => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
};

// A calendar day is the pharmacy's local day, never the server's UTC day.
const TORONTO_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function torontoDay(ms) {
  const parts = Object.fromEntries(TORONTO_DAY.formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// A patient dossier is an explicit, tenant-local association between cases. A matching name and date
// of birth is evidence a pharmacist may use to ASK, never proof of identity, and a RAMQ is never an
// entity identifier (and never appears in a URL): so nothing is grouped automatically. A case that no
// one associated keeps its own opaque `p_<case id>` dossier until staff confirm the association.
export const PATIENT_ID = /^p_[0-9a-f-]{36}$/;
export const newPatientId = (id) => `p_${id}`;

const accountRow = (row) => row && {
  id: row.id,
  emailNormalized: row.email_normalized,
  passwordHash: row.password_hash,
  locale: row.locale,
  createdAt: row.created_at,
  verifiedAt: row.verified_at,
  disabledAt: row.disabled_at,
  notifyEmail: row.notify_email ?? null,
  notifyEmailVerifiedAt: row.notify_email_verified_at ?? null,
};

const patientSessionRow = (row) => row && {
  id: row.id,
  accountId: row.account_id,
  tokenHash: row.token_hash,
  csrf: row.csrf,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
};

// The contact log is a bounded array of `{ outcome, note, actor, at }`; a malformed value reads as an
// empty log instead of breaking the case view.
const contactAttemptRows = (value, decode) => {
  const raw = value === null || value === undefined ? null : decode(value);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
};

const consultationRow = (row, decode = (value) => value) => row && {
  id: row.id,
  accountId: row.account_id,
  pharmacyId: row.pharmacy_id,
  status: row.status,
  locale: row.locale,
  revision: row.revision,
  publicAnswers: JSON.parse(decode(row.public_answers)),
  privateAnswers: JSON.parse(decode(row.private_answers)),
  summary: row.summary ? JSON.parse(row.summary) : null,
  submissionId: row.submission_id,
  submissionHash: row.submission_hash,
  transcriptFlags: row.transcript_flags ? JSON.parse(row.transcript_flags) : { redFlags: [], requestedHuman: false },
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  submittedAt: row.submitted_at,
  completedAt: row.completed_at,
  followUp: row.follow_up === 1,
  kind: row.kind ?? 'consultation',
  formVersion: row.form_version ?? 'consultation-v1',
  channel: CHANNELS.includes(row.channel) ? row.channel : 'web',
  urgency: URGENCIES.includes(row.urgency) ? row.urgency : 'non-urgent',
  workflowSteps: safeJson(row.workflow_steps_json) ?? {},
  consent: safeJson(row.consent_json),
  clinicalMeta: safeJson(row.clinical_meta_json === null || row.clinical_meta_json === undefined
    ? row.clinical_meta_json : decode(row.clinical_meta_json)),
  finalComment: row.final_comment ?? '',
  patientId: row.patient_id ?? `p_${row.id}`,
  ramqNormalized: row.ramq_normalized ?? null,
  // A non-sensitive flag for the workspace: the keyed tag proves a same-pharmacy RAMQ association
  // exists without exposing the health-insurance number or the plaintext lookup value.
  ramqTagged: Boolean(row.ramq_lookup_tag),
  // Care responsibility: who accepted the case and when, how it was closed, and the recorded contact
  // attempts. A notification read or an opened folder never sets any of these.
  assignedTo: row.assigned_to ?? null,
  assignedAt: row.assigned_at ?? null,
  closureKind: row.closure_kind ?? null,
  contactAttempts: contactAttemptRows(row.contact_attempts_json, decode),
  assistedBy: row.assisted_by ?? null,
  assistedAt: row.assisted_at ?? null,
  hiddenAt: row.hidden_at ?? null,
  erasedAt: row.erased_at ?? null,
  originalPublicAnswers: row.original_public_answers ? JSON.parse(decode(row.original_public_answers)) : null,
  originalPrivateAnswers: row.original_private_answers ? JSON.parse(decode(row.original_private_answers)) : null,
  originalSource: row.original_source ?? null,
  // The private halves use the same null-versus-empty rule as the public halves: a stored '{}' is an
  // empty snapshot, a NULL column is "no snapshot".
  baselinePublicAnswers: row.baseline_public_answers ? JSON.parse(decode(row.baseline_public_answers)) : null,
  baselinePrivateAnswers: row.baseline_private_answers ? JSON.parse(decode(row.baseline_private_answers)) : null,
  submittedPublicAnswers: row.submitted_public_answers ? JSON.parse(decode(row.submitted_public_answers)) : null,
  submittedPrivateAnswers: row.submitted_private_answers ? JSON.parse(decode(row.submitted_private_answers)) : null,
  // "Amended" means the current effective answers differ from the patient's own submission. Holding an
  // original copy is not by itself an amendment. Comparison happens on decoded values: two ciphertexts
  // of equal plaintext use different IVs and must never look different.
  amended: Boolean(row.original_public_answers)
    && (decode(row.public_answers) !== decode(row.original_public_answers)
      || decode(row.private_answers) !== decode(row.original_private_answers)),
};

const FOLLOW_UP_STATUSES = ['pending', 'completed', 'cancelled'];
export const followUpRow = (row, decode = (value) => value) => row && {
  id: row.id,
  consultationId: row.consultation_id,
  pharmacyId: row.pharmacy_id,
  status: FOLLOW_UP_STATUSES.includes(row.status) ? row.status : 'pending',
  dueOn: row.due_on ?? null,
  priority: Number(row.priority ?? 2),
  note: row.note ?? '',
  revision: Number(row.revision ?? 0),
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  completedAt: row.completed_at ?? null,
  cancelledAt: row.cancelled_at ?? null,
  legacy: row.legacy === 1,
  rxNumber: row.rx_number ?? null,
  rxRef: row.rx_ref ?? null,
  actType: row.act_type ?? null,
  intervalDays: row.interval_days === null || row.interval_days === undefined ? null : Number(row.interval_days),
  plannedCount: row.planned_count === null || row.planned_count === undefined ? null : Number(row.planned_count),
  occurrenceIndex: row.occurrence_index === null || row.occurrence_index === undefined ? null : Number(row.occurrence_index),
  initials: row.initials ?? null,
  patientFirstName: row.patient_first_name ? decode(row.patient_first_name) : null,
  patientLastName: row.patient_last_name ? decode(row.patient_last_name) : null,
  patientPhone: row.patient_phone ? decode(row.patient_phone) : null,
  patientRamq: row.patient_ramq ? decode(row.patient_ramq) : null,
  urgency: URGENCIES.includes(row.urgency) ? row.urgency : 'non-urgent',
  scheduledAt: row.scheduled_at === null || row.scheduled_at === undefined ? null : Number(row.scheduled_at),
};

const blockRow = (row) => row && {
  id: row.id,
  pharmacyId: row.pharmacy_id,
  startsAt: Number(row.starts_at),
  endsAt: Number(row.starts_at) + SLOT_MS,
  state: row.state,
  consultationId: row.consultation_id,
  followUpId: row.follow_up_id ?? null,
  holdExpiresAt: row.hold_expires_at === null ? null : Number(row.hold_expires_at),
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  revision: Number(row.revision),
};

// A write lock held by another connection is not a request error: nothing was written and the caller
// can retry. Tagged here, where SQLite is known, and answered as 409 at the HTTP boundary.
const isBusy = (error) => error?.code === 'SQLITE_BUSY' || /locked|busy/i.test(String(error?.message || ''));
const markBusy = (error) => {
  if (isBusy(error)) error.busy = true;
  return error;
};

export const RECOVERY_MARKER_SUFFIX = '.restore-recovery-required';

/**
 * Refuse to open or configure a SQLite database when a failed restore rollback left recovery
 * required or when WAL/SHM sidecar files exist without their primary database file.
 */
export function assertDatabaseSetIntact(
  databaseFile,
  field = 'database',
  { expectedHoldToken = null, allowRecoveryRetry = false } = {},
) {
  if (typeof databaseFile !== 'string' || !databaseFile || databaseFile === ':memory:') return;
  const markerFile = `${databaseFile}${RECOVERY_MARKER_SUFFIX}`;
  if (fs.existsSync(markerFile)) {
    let holdAllowed = allowRecoveryRetry === true;
    if (!holdAllowed && typeof expectedHoldToken === 'string' && expectedHoldToken.length > 0) {
      try {
        const parsed = JSON.parse(fs.readFileSync(markerFile, 'utf8'));
        holdAllowed = (parsed?.status === 'restore-in-progress'
          || (parsed?.status === 'recovery-required' && parsed?.retryInProgress === true))
          && parsed?.holdToken === expectedHoldToken;
      } catch {
        holdAllowed = false;
      }
    }
    if (!holdAllowed) {
      throw new Error(`${field}-restore-recovery-required`);
    }
  }
  if (!fs.existsSync(databaseFile)
    && (fs.existsSync(`${databaseFile}-wal`) || fs.existsSync(`${databaseFile}-shm`))) {
    if (!(allowRecoveryRetry === true && fs.existsSync(markerFile))) {
      throw new Error(`${field}-incomplete-sidecar-set`);
    }
  }
}

export class ConsultationStore {
  constructor(filename, { dbEncryptionKey = null } = {}) {
    if (typeof filename !== 'string' || !filename) throw new Error('Store path required');
    assertDatabaseSetIntact(filename, 'store');
    this.codec = dbEncryptionKey === null || dbEncryptionKey === undefined ? null : createFieldCodec(dbEncryptionKey);
    // Kept only for the keyed lookup tag; it is never written to a column or a log.
    this.key = this.codec ? Buffer.from(dbEncryptionKey) : null;
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filename);
    try {
      this.db.exec('PRAGMA busy_timeout = 5000');
      this.db.exec('PRAGMA synchronous = FULL');
      for (let attempt = 0; ; attempt += 1) {
        try { this.db.exec('PRAGMA journal_mode = WAL'); break; } catch (error) {
          if (attempt >= 7 || !/locked|busy/i.test(String(error?.message || ''))) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
        }
      }
      this.db.exec('PRAGMA foreign_keys = ON');
      this.db.exec(SCHEMA);
      // Opening an encrypted database without its key would silently fail on every JSON column. Refuse
      // immediately instead, so no caller can read or overwrite ciphertext as if it were plaintext.
      if (!this.codec) {
        const encrypted = this.db.prepare(`
          SELECT 1 FROM consultations WHERE public_answers LIKE 'enc:v1:%' OR private_answers LIKE 'enc:v1:%'
          LIMIT 1
        `).get() ?? (new Set(this.db.prepare('PRAGMA table_info(staff_credentials)').all().map((row) => row.name))
          .has('mfa_secret')
          ? this.db.prepare(`SELECT 1 FROM staff_credentials
              WHERE mfa_secret LIKE 'enc:v1:%' OR mfa_backup_hashes_json LIKE 'enc:v1:%' LIMIT 1`).get()
          : null);
        if (encrypted) throw new Error('db-encryption-key-required');
      }
      // Additive columns for databases created by an older version. `PRAGMA user_version` is only
      // raised, never lowered, and an old file keeps working with the same interpretation.
      const columns = (table) => new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
      const addColumn = (table, column, definition) => {
        if (!columns(table).has(column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      };
      addColumn('consultations', 'kind', "TEXT NOT NULL DEFAULT 'consultation'");
      addColumn('consultations', 'form_version', "TEXT NOT NULL DEFAULT 'consultation-v1'");
      addColumn('consultations', 'final_comment', 'TEXT');
      addColumn('consultations', 'hidden_at', 'TEXT');
      // The patient's original submission is preserved separately from the current effective answers a
      // technician may assist or correct. Both columns are additive; old rows read as "no original".
      addColumn('consultations', 'original_public_answers', 'TEXT');
      addColumn('consultations', 'original_private_answers', 'TEXT');
      // Provenance: the pre-first-assist baseline (which may be empty and is NOT a patient submission),
      // the exact payload the patient submitted, and which one is the patient-evidence source.
      addColumn('consultations', 'baseline_public_answers', 'TEXT');
      addColumn('consultations', 'baseline_private_answers', 'TEXT');
      addColumn('consultations', 'baseline_captured_at', 'TEXT');
      addColumn('consultations', 'submitted_public_answers', 'TEXT');
      addColumn('consultations', 'submitted_private_answers', 'TEXT');
      addColumn('consultations', 'original_source', 'TEXT');
      addColumn('consultations', 'intake_case_id', 'TEXT');
      addColumn('consultations', 'channel', "TEXT NOT NULL DEFAULT 'web'");
      addColumn('consultations', 'consent_json', 'TEXT');
      addColumn('consultations', 'clinical_meta_json', 'TEXT');
      addColumn('calendar_blocks', 'follow_up_id', 'TEXT');
      addColumn('consultation_amendments', 'comment', 'TEXT');
      addColumn('patient_accounts', 'notify_email', 'TEXT');
      // Explicit tenant-local patient association. An unassociated case gets its own opaque id and is
      // never merged with another case by a name or date-of-birth guess.
      addColumn('consultations', 'patient_id', 'TEXT');
      this.db.exec(`UPDATE consultations SET patient_id = 'p_' || id WHERE patient_id IS NULL OR patient_id = ''`);
      addColumn('consultation_reviews', 'digest_version', 'INTEGER NOT NULL DEFAULT 1');
      // One-time interpretation of pre-version-9 attestations: a version-1 digest signed answers, labs
      // and provenance only. It stays in history but is never "current" again, so it cannot vouch for
      // vitals, documents or the clinical assessment it never covered.
      this.db.prepare(`UPDATE consultation_reviews
        SET superseded_at = COALESCE(superseded_at, ?), superseded_reason = COALESCE(superseded_reason, 'legacy-digest-version')
        WHERE digest_version IS NULL OR digest_version < 2`).run(new Date().toISOString());
      // A staff-assisted counter/phone submission is attributable to a named staff member; the patient
      // may be unable to fill the QR form, and that must never be relabelled as patient-entered text.
      addColumn('consultations', 'assisted_by', 'TEXT');
      addColumn('consultations', 'assisted_at', 'TEXT');
      // One normalized RAMQ per case (four letters + eight digits). Used inside one tenant only, to put
      // a patient's own cases in the same dossier; it is never sent to the assistant, the queue or a
      // summary and it never crosses a pharmacy boundary.
      addColumn('consultations', 'ramq_normalized', 'TEXT');
      this.db.exec('CREATE INDEX IF NOT EXISTS consultations_pharmacy_ramq ON consultations(pharmacy_id, ramq_normalized)');
      // Version 12: a deterministic keyed tag replaces the indexed plaintext value whenever the store is
      // encrypted at rest. The tenant-scoped index stays usable for same-pharmacy dossier linking.
      addColumn('consultations', 'ramq_lookup_tag', 'TEXT');
      this.db.exec('CREATE INDEX IF NOT EXISTS consultations_pharmacy_ramq_tag ON consultations(pharmacy_id, ramq_lookup_tag)');
      // Version 11: care responsibility is an explicit staff acknowledgement, not a read timestamp.
      // `closure_kind` separates a clinical closure from a purely administrative one, and the bounded
      // contact log keeps the recorded outcome of each attempt (never shown to the patient).
      addColumn('consultations', 'assigned_to', 'TEXT');
      addColumn('consultations', 'assigned_at', 'TEXT');
      addColumn('consultations', 'closure_kind', 'TEXT');
      addColumn('consultations', 'contact_attempts_json', 'TEXT');
      addColumn('patient_accounts', 'notify_email_verified_at', 'TEXT');
      // Version 15: an erasure tombstone. A dossier whose rows were scrubbed keeps its id and this
      // timestamp, is never a retention candidate again, and never claims to hold patient data.
      addColumn('consultations', 'erased_at', 'TEXT');
      // Version 13: staff TOTP two-factor state. The secret is stored with the same at-rest envelope as
      // the clinical fields when a dbEncryptionKey is configured; only one-way backup-code hashes are kept.
      addColumn('staff_credentials', 'mfa_secret', 'TEXT');
      addColumn('staff_credentials', 'mfa_enabled', 'INTEGER NOT NULL DEFAULT 0');
      addColumn('staff_credentials', 'mfa_backup_hashes_json', 'TEXT');
      addColumn('staff_credentials', 'mfa_last_step', 'INTEGER');
      addColumn('staff_credentials', 'mfa_updated_at', 'TEXT');
      addColumn('mfa_challenges', 'purpose', "TEXT NOT NULL DEFAULT 'mfa'");
      // Version 16: configurable pharmacy opening hours, consultation urgency + 6-step workflow
      // progress overrides, and structured interval follow-up metadata.
      addColumn('pharmacy_settings', 'opening_hours_json', 'TEXT');
      addColumn('consultations', 'urgency', "TEXT NOT NULL DEFAULT 'non-urgent'");
      addColumn('consultations', 'workflow_steps_json', 'TEXT');
      addColumn('consultation_follow_ups', 'rx_number', 'TEXT');
      addColumn('consultation_follow_ups', 'rx_ref', 'TEXT');
      addColumn('consultation_follow_ups', 'act_type', 'TEXT');
      addColumn('consultation_follow_ups', 'interval_days', 'INTEGER');
      addColumn('consultation_follow_ups', 'planned_count', 'INTEGER');
      addColumn('consultation_follow_ups', 'occurrence_index', 'INTEGER');
      addColumn('consultation_follow_ups', 'initials', 'TEXT');
      addColumn('consultation_follow_ups', 'patient_first_name', 'TEXT');
      addColumn('consultation_follow_ups', 'patient_last_name', 'TEXT');
      addColumn('consultation_follow_ups', 'patient_phone', 'TEXT');
      addColumn('consultation_follow_ups', 'patient_ramq', 'TEXT');
      addColumn('consultation_follow_ups', 'urgency', "TEXT NOT NULL DEFAULT 'non-urgent'");
      addColumn('consultation_follow_ups', 'scheduled_at', 'INTEGER');
      this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS calendar_blocks_follow_up_booking ON calendar_blocks(follow_up_id) WHERE state = \'booked\' AND follow_up_id IS NOT NULL');
      const at = new Date().toISOString();
      for (const pharmacy of SYNTHETIC_PHARMACIES) {
        this.db.prepare('INSERT OR IGNORE INTO pharmacies (id, name, connected, synthetic, created_at) VALUES (?, ?, 1, 1, ?)')
          .run(pharmacy.id, pharmacy.name, at);
      }
      // Monotonic: only raise the version, never downgrade a database opened by a newer module.
      const currentVersion = Number(this.db.prepare('PRAGMA user_version').get().user_version);
      // One-time, idempotent backfill for databases created before version 10. It runs only while the
      // recorded version is older, so a later explicit "Dissocier" is never silently undone on restart.
      if (currentVersion < 10) this.#backfillRamq();
      // Version 12 migrates the plaintext lookup value to the keyed tag (and scrubs it) on the first open
      // with a configured key. Without a key the column stays as the documented development fallback.
      if (currentVersion < 12) this.#backfillRamqTag();
      if (currentVersion < SCHEMA_VERSION) {
        this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      }
      if (filename !== ':memory:') fs.chmodSync(filename, 0o600);
      this.inTransaction = false;
    } catch (error) {
      try { this.db.close(); } catch { /* already closed */ }
      throw error;
    }
  }

  // Version 10 backfill: normalize the RAMQ already present in a case's private layer and group cases
  // of the same pharmacy that share it under one dossier id. It never invents a value, never links
  // across tenants, and a case without a valid RAMQ keeps its own `p_<id>`.
  #backfillRamq() {
    const rows = this.db.prepare(`
      SELECT id, pharmacy_id, private_answers, patient_id, created_at FROM consultations
      WHERE pharmacy_id IS NOT NULL AND patient_id IS NOT NULL AND ramq_normalized IS NULL
        AND ramq_lookup_tag IS NULL
      ORDER BY created_at ASC
    `).all();
    const canonical = new Map();
    const updatePlain = this.db.prepare('UPDATE consultations SET ramq_normalized = ? WHERE id = ?');
    const updateTagged = this.db.prepare('UPDATE consultations SET ramq_lookup_tag = ? WHERE id = ?');
    const updateLinked = this.db.prepare('UPDATE consultations SET ramq_normalized = ?, ramq_lookup_tag = ?, patient_id = ? WHERE id = ?');
    for (const row of rows) {
      let answers;
      try { answers = JSON.parse(this.#decode(row.private_answers)); } catch { answers = null; }
      const ramq = normalizeRamq(answers?.ramq);
      if (!ramq) continue;
      const key = this.codec ? `${row.pharmacy_id}|${this.#ramqTag(ramq)}` : `${row.pharmacy_id}|${ramq}`;
      const patientId = canonical.get(key) ?? row.patient_id;
      canonical.set(key, patientId);
      const stored = this.codec ? null : ramq;
      const tag = this.#ramqTag(ramq);
      if (patientId === row.patient_id) {
        if (this.codec) updateTagged.run(tag, row.id);
        else updatePlain.run(ramq, row.id);
      } else {
        updateLinked.run(stored, tag, patientId, row.id);
      }
    }
  }

  // Version 12 backfill: compute the keyed tag from the decrypted private layer and scrub the plaintext
  // value. Idempotent and one-time (gated by the recorded schema version); with no key configured it
  // does nothing so the documented development fallback keeps working.
  #backfillRamqTag() {
    if (!this.codec) return;
    const rows = this.db.prepare(`
      SELECT id, private_answers FROM consultations
      WHERE ramq_normalized IS NOT NULL OR ramq_lookup_tag IS NULL
    `).all();
    const update = this.db.prepare('UPDATE consultations SET ramq_lookup_tag = ?, ramq_normalized = NULL WHERE id = ?');
    for (const row of rows) {
      let answers;
      try { answers = JSON.parse(this.#decode(row.private_answers)); } catch { answers = null; }
      const ramq = normalizeRamq(answers?.ramq);
      if (!ramq) {
        // No valid RAMQ: nothing to link, and the plaintext lookup value must not survive the migration.
        this.db.prepare('UPDATE consultations SET ramq_normalized = NULL WHERE id = ?').run(row.id);
        continue;
      }
      update.run(this.#ramqTag(ramq), row.id);
    }
  }

  // The keyed lookup value for one normalized RAMQ, or null when at-rest encryption is not configured.
  #ramqTag(ramq) {
    if (!this.key || !ramq) return null;
    return createHmac('sha256', this.key).update(`${RAMQ_TAG_CONTEXT}${ramq}`).digest('hex');
  }

  // Associate a case with the dossier of an earlier case of the SAME pharmacy that carries the same
  // valid RAMQ. The caller has already stored the private answers; nothing is derived from a name or a
  // date of birth, and an absent/invalid RAMQ leaves the case's own `p_<id>` dossier untouched.
  linkRamq({ consultationId, pharmacyId, privateAnswers = {}, at }) {
    const ramq = normalizeRamq(privateAnswers?.ramq);
    if (!ramq) return null;
    const tag = this.#ramqTag(ramq);
    const existing = tag
      ? this.db.prepare(`
        SELECT patient_id FROM consultations
        WHERE pharmacy_id = ? AND ramq_lookup_tag = ? AND id != ?
        ORDER BY created_at ASC LIMIT 1
      `).get(pharmacyId, tag, consultationId)
      : this.db.prepare(`
        SELECT patient_id FROM consultations
        WHERE pharmacy_id = ? AND ramq_normalized = ? AND id != ?
        ORDER BY created_at ASC LIMIT 1
      `).get(pharmacyId, ramq, consultationId);
    const patientId = existing?.patient_id ?? null;
    this.db.prepare(`
      UPDATE consultations SET ramq_normalized = ?, ramq_lookup_tag = ?, patient_id = COALESCE(?, patient_id), updated_at = ?
      WHERE id = ? AND pharmacy_id = ?
    `).run(tag ? null : ramq, tag, patientId, at, consultationId, pharmacyId);
    return { ramq, patientId, linked: Boolean(patientId) };
  }

  // Explicit correction for a shared/typo'd RAMQ: the case gets its own dossier again. The normalized
  // value is kept (it is what was typed) and the one-time backfill never runs again, so a restart does
  // not re-link it.
  splitPatient({ consultationId, pharmacyId, at }) {
    const changed = this.db.prepare(`
      UPDATE consultations SET patient_id = 'p_' || id, updated_at = ?
      WHERE id = ? AND pharmacy_id = ?
    `).run(at, consultationId, pharmacyId);
    return Number(changed.changes) === 1;
  }

  #encode(value) {
    return this.codec && typeof value === 'string' ? this.codec.encrypt(value) : value;
  }

  #decode(value) {
    return this.codec && typeof value === 'string' ? this.codec.decrypt(value) : value;
  }

  // Inserting a backup row: legacy plaintext is encrypted, and a value that is already ciphertext is
  // authenticated first. Ciphertext from another key therefore refuses the restore instead of becoming
  // an unreadable row.
  #recode(value) {
    return this.codec && typeof value === 'string' ? this.codec.encrypt(this.codec.decrypt(value)) : value;
  }

  // Explicit, idempotent migration for a database that still holds legacy plaintext rows. It only
  // rewrites the listed columns and reports how many rows changed; it never deletes or interprets data.
  reencryptAtRest({ at = new Date().toISOString() } = {}) {
    if (!this.codec) throw new Error('db-encryption-key-required');
    return this.tx(() => {
      let consultations = 0;
      let ramqTagged = 0;
      const rows = this.db.prepare('SELECT * FROM consultations').all();
      const update = this.db.prepare(`UPDATE consultations SET
        public_answers = ?, private_answers = ?, original_public_answers = ?, original_private_answers = ?,
        baseline_public_answers = ?, baseline_private_answers = ?, submitted_public_answers = ?,
        submitted_private_answers = ?, clinical_meta_json = ?, contact_attempts_json = ? WHERE id = ?`);
      const updateRamq = this.db.prepare('UPDATE consultations SET ramq_lookup_tag = ?, ramq_normalized = NULL WHERE id = ?');
      for (const row of rows) {
        // The keyed lookup tag is derived from the same decrypted private layer and replaces the
        // plaintext value; this keeps same-pharmacy dossier linking working on an encrypted database.
        if (row.ramq_normalized !== null && row.ramq_normalized !== undefined) {
          updateRamq.run(this.#ramqTag(row.ramq_normalized), row.id);
          ramqTagged += 1;
        }
        const next = [
          this.#encode(row.public_answers), this.#encode(row.private_answers),
          this.#encode(row.original_public_answers), this.#encode(row.original_private_answers),
          this.#encode(row.baseline_public_answers), this.#encode(row.baseline_private_answers),
          this.#encode(row.submitted_public_answers), this.#encode(row.submitted_private_answers),
          this.#encode(row.clinical_meta_json), this.#encode(row.contact_attempts_json),
        ];
        const before = [
          row.public_answers, row.private_answers, row.original_public_answers, row.original_private_answers,
          row.baseline_public_answers, row.baseline_private_answers, row.submitted_public_answers,
          row.submitted_private_answers, row.clinical_meta_json, row.contact_attempts_json,
        ];
        if (next.every((value, index) => value === before[index])) continue;
        update.run(...next, row.id);
        consultations += 1;
      }
      const notes = this.db.prepare('SELECT id, body FROM consultation_notes').all()
        .filter((row) => !String(row.body).startsWith(FIELD_PREFIX));
      const updateNote = this.db.prepare('UPDATE consultation_notes SET body = ? WHERE id = ?');
      for (const row of notes) updateNote.run(this.#encode(row.body), row.id);
      const documents = this.db.prepare('SELECT id, data_base64 FROM consultation_documents').all()
        .filter((row) => !String(row.data_base64).startsWith(FIELD_PREFIX));
      const updateDocument = this.db.prepare('UPDATE consultation_documents SET data_base64 = ? WHERE id = ?');
      for (const row of documents) updateDocument.run(this.#encode(row.data_base64), row.id);
      // The staff second-factor secret and its one-way backup-code hashes use the same envelope.
      let mfaRows = 0;
      const updateMfa = this.db.prepare(`UPDATE staff_credentials SET mfa_secret = ?, mfa_backup_hashes_json = ?
        WHERE pharmacy_id = ? AND username = ?`);
      for (const row of this.db.prepare(`SELECT pharmacy_id, username, mfa_secret, mfa_backup_hashes_json
        FROM staff_credentials WHERE mfa_secret IS NOT NULL OR mfa_backup_hashes_json IS NOT NULL`).all()) {
        const secret = this.#encode(row.mfa_secret);
        const hashes = this.#encode(row.mfa_backup_hashes_json);
        if (secret === row.mfa_secret && hashes === row.mfa_backup_hashes_json) continue;
        updateMfa.run(secret, hashes, row.pharmacy_id, row.username);
        mfaRows += 1;
      }
      return { consultations, notes: notes.length, documents: documents.length, ramqTagged, mfaRows, at };
    });
  }

  close() { this.db.close(); }

  tx(fn) {
    if (this.inTransaction) return fn();
    try {
      this.db.exec('BEGIN IMMEDIATE');
    } catch (error) {
      throw markBusy(error);
    }
    this.inTransaction = true;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw markBusy(error);
    } finally {
      this.inTransaction = false;
    }
  }

  backupTo(filename) {
    this.db.exec(`VACUUM INTO '${String(filename).replaceAll("'", "''")}'`);
    fs.chmodSync(filename, 0o600);
  }

  // ---- accounts ----
  insertAccount(account) {
    this.db.prepare(`INSERT INTO patient_accounts (id, email_normalized, password_hash, locale, created_at)
      VALUES (?, ?, ?, ?, ?)`).run(account.id, account.emailNormalized, account.passwordHash, account.locale, account.createdAt);
  }

  // A QR case needs an owning row for its foreign key, but it is not a usable patient account: the
  // password hash is random and the account is disabled, so it can never log in or hold a session.
  insertSystemAccount(account) {
    this.db.prepare(`INSERT INTO patient_accounts
      (id, email_normalized, password_hash, locale, created_at, disabled_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(
      account.id, account.emailNormalized, account.passwordHash, account.locale,
      account.createdAt, account.disabledAt,
    );
  }

  findAccountByEmail(emailNormalized) {
    return accountRow(this.db.prepare('SELECT * FROM patient_accounts WHERE email_normalized = ?').get(emailNormalized));
  }

  getAccount(id) {
    return accountRow(this.db.prepare('SELECT * FROM patient_accounts WHERE id = ?').get(id));
  }

  setAccountPassword(id, passwordHash) {
    return this.db.prepare('UPDATE patient_accounts SET password_hash = ? WHERE id = ?').run(passwordHash, id).changes === 1;
  }

  // A notification address is stored unverified and never marks delivery as configured.
  setNotifyEmail(id, email) {
    return this.db.prepare(`UPDATE patient_accounts SET notify_email = ?, notify_email_verified_at = NULL
      WHERE id = ?`).run(email, id).changes === 1;
  }

  // ---- patient sessions ----
  insertPatientSession(session) {
    this.db.prepare(`INSERT INTO patient_sessions (id, account_id, token_hash, csrf, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(session.id, session.accountId, session.tokenHash, session.csrf, session.createdAt, session.expiresAt);
  }

  findPatientSessionByHash(tokenHash) {
    return patientSessionRow(this.db.prepare('SELECT * FROM patient_sessions WHERE token_hash = ?').get(tokenHash));
  }

  revokePatientSession(id, at) {
    return this.db.prepare('UPDATE patient_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(at, id).changes === 1;
  }

  revokePatientSessionsForAccount(accountId, at) {
    this.db.prepare('UPDATE patient_sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL').run(at, accountId);
  }

  // ---- reset tokens ----
  insertResetToken(token) {
    this.db.prepare(`INSERT INTO patient_reset_tokens (id, account_id, token_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?)`).run(token.id, token.accountId, token.tokenHash, token.createdAt, token.expiresAt);
  }

  findResetTokenByHash(tokenHash) {
    const row = this.db.prepare('SELECT * FROM patient_reset_tokens WHERE token_hash = ?').get(tokenHash);
    return row && {
      id: row.id, accountId: row.account_id, tokenHash: row.token_hash,
      createdAt: row.created_at, expiresAt: row.expires_at, usedAt: row.used_at,
    };
  }

  consumeResetToken(id, at) {
    return this.db.prepare('UPDATE patient_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(at, id).changes === 1;
  }

  // ---- pharmacies ----
  listPharmacies() {
    return this.db.prepare('SELECT id, name FROM pharmacies WHERE connected = 1 ORDER BY id')
      .all().map((row) => ({ id: row.id, name: row.name }));
  }

  getPharmacy(id) {
    const row = this.db.prepare('SELECT id, name, connected FROM pharmacies WHERE id = ?').get(id);
    return row && { id: row.id, name: row.name, connected: row.connected === 1 };
  }

  // Verified Réclamacie pharmacy rows are additive and never patient-routable until real-patient use
  // is separately authorized: connected = 0 keeps them out of the patient pharmacy picker.
  ensurePharmacy(id, name) {
    this.db.prepare('INSERT OR IGNORE INTO pharmacies (id, name, connected, synthetic, created_at) VALUES (?, ?, 0, 0, ?)')
      .run(id, name, new Date().toISOString());
  }

  // ---- consultations ----
  insertConsultation(consultation) {
    this.db.prepare(`INSERT INTO consultations
      (id, account_id, pharmacy_id, status, locale, revision, public_answers, private_answers,
       created_at, updated_at, kind, form_version, channel, urgency, patient_id)
      VALUES (?, ?, NULL, 'draft', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      consultation.id, consultation.accountId, consultation.locale,
      this.#encode(JSON.stringify(consultation.publicAnswers ?? {})),
      this.#encode(JSON.stringify(consultation.privateAnswers ?? {})),
      consultation.createdAt, consultation.createdAt,
      consultation.kind ?? 'consultation', consultation.formVersion ?? 'consultation-v1',
      CHANNELS.includes(consultation.channel) ? consultation.channel : 'web',
      URGENCIES.includes(consultation.urgency) ? consultation.urgency : 'non-urgent',
      consultation.patientId ?? `p_${consultation.id}`,
    );
  }

  setConsultationUrgency({ id, pharmacyId, urgency, at }) {
    const level = URGENCIES.includes(urgency) ? urgency : 'non-urgent';
    return this.db.prepare(`UPDATE consultations SET urgency = ?, updated_at = ?
      WHERE id = ? AND pharmacy_id = ?`).run(level, at, String(id ?? ''), String(pharmacyId ?? '')).changes === 1;
  }

  setConsultationWorkflowSteps({ id, pharmacyId, workflowStepsJson, at }) {
    return this.db.prepare(`UPDATE consultations SET workflow_steps_json = ?, updated_at = ?
      WHERE id = ? AND pharmacy_id = ?`).run(workflowStepsJson ?? null, at, String(id ?? ''), String(pharmacyId ?? '')).changes === 1;
  }

  getConsultation(id) {
    return consultationRow(this.db.prepare('SELECT * FROM consultations WHERE id = ?').get(id), (value) => this.#decode(value));
  }

  getConsultationForAccount(accountId, id) {
    return consultationRow(this.db.prepare('SELECT * FROM consultations WHERE account_id = ? AND id = ?').get(accountId, id), (value) => this.#decode(value));
  }

  // The patient list hides a hidden case; the staff queue never does, so hiding is a patient-side
  // visibility preference and not a deletion of the pharmacy record.
  listConsultationsByAccount(accountId) {
    return this.db.prepare('SELECT * FROM consultations WHERE account_id = ? AND hidden_at IS NULL ORDER BY created_at DESC')
      .all(accountId).map((row) => consultationRow(row, (value) => this.#decode(value)));
  }

  listHiddenConsultationsByAccount(accountId) {
    return this.db.prepare('SELECT * FROM consultations WHERE account_id = ? AND hidden_at IS NOT NULL ORDER BY created_at DESC')
      .all(accountId).map((row) => consultationRow(row, (value) => this.#decode(value)));
  }

  hideConsultation(id, accountId, at) {
    return this.db.prepare(`UPDATE consultations SET hidden_at = ?, updated_at = ?
      WHERE id = ? AND account_id = ? AND status IN ('draft','interviewing','submitted','booked','completed','cancelled')`)
      .run(at, at, id, accountId).changes === 1;
  }

  restoreConsultation(id, accountId, at) {
    return this.db.prepare('UPDATE consultations SET hidden_at = NULL, updated_at = ? WHERE id = ? AND account_id = ? AND hidden_at IS NOT NULL')
      .run(at, id, accountId).changes === 1;
  }

  // Only an editable case can be deleted; its dependent rows go first. Submitted, booked, completed
  // and cancelled history is never hard-deleted.
  deleteDraftConsultation(id, accountId) {
    const row = this.db.prepare('SELECT * FROM consultations WHERE id = ? AND account_id = ?').get(id, accountId);
    if (!row || (row.status !== 'draft' && row.status !== 'interviewing')) return false;
    this.db.prepare('DELETE FROM consultation_messages WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_save_operations WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_labs WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_vitals WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_documents WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_amendments WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_reviews WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_follow_ups WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM consultation_invitations WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM invitation_sessions WHERE consultation_id = ?').run(id);
    this.db.prepare('DELETE FROM notifications WHERE consultation_id = ?').run(id);
    return this.db.prepare('DELETE FROM consultations WHERE id = ? AND account_id = ?').run(id, accountId).changes === 1;
  }

  // `locale` is one optional column write in the same revision-bound update, so answers and the
  // interview locale can never disagree or cost two revisions.
  updateDraftConsultation(
    id, accountId, revision, publicAnswers, privateAnswers, operationId, bindingHash, at, locale = null,
    finalComment = null,
  ) {
    return this.db.prepare(`UPDATE consultations SET revision = revision + 1, public_answers = ?,
      private_answers = ?, locale = COALESCE(?, locale), final_comment = COALESCE(?, final_comment), updated_at = ?
      WHERE id = ? AND account_id = ? AND revision = ?
      AND status IN ('draft','interviewing')`).run(
      this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)), locale, finalComment, at, id, accountId, revision,
    ).changes === 1;
  }

  submitConsultation({
    id, accountId, revision, pharmacyId, publicAnswers, privateAnswers, summary, submissionId,
    submissionHash, transcriptFlags, at, finalComment = null,
  }) {
    // The exact patient payload is snapshotted once, at the moment of submission. A later staff
    // amendment changes the effective answers but never this evidence.
    return this.db.prepare(`UPDATE consultations SET revision = revision + 1, status = 'submitted',
      pharmacy_id = ?, public_answers = ?, private_answers = ?, summary = ?, submission_id = ?,
      submission_hash = ?, transcript_flags = ?, updated_at = ?, submitted_at = ?,
      final_comment = COALESCE(?, final_comment),
      submitted_public_answers = ?,
      submitted_private_answers = ?,
      original_public_answers = CASE WHEN baseline_public_answers IS NOT NULL
        THEN baseline_public_answers ELSE ? END,
      original_private_answers = CASE WHEN baseline_private_answers IS NOT NULL
        THEN baseline_private_answers ELSE ? END,
      original_source = CASE WHEN baseline_public_answers IS NOT NULL
        THEN 'pre-assist-baseline' ELSE 'patient-submission' END
      WHERE id = ? AND account_id = ? AND revision = ? AND status IN ('draft','interviewing')`).run(
      pharmacyId, this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)),
      JSON.stringify(summary), submissionId, submissionHash, JSON.stringify(transcriptFlags), at, at, finalComment,
      this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)),
      this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)),
      id, accountId, revision,
    ).changes === 1;
  }

  // A staff-assisted counter/phone submission: the staff member entered the answers because the
  // patient could not use the QR form. It is stored as its own provenance source with the actor's
  // name and time; `original_*` stays NULL and the empty pre-entry baseline is kept, so no label ever
  // presents staff text as the patient's own words.
  submitAssistedConsultation({
    id, pharmacyId, revision, publicAnswers, privateAnswers, summary, actor, at,
  }) {
    return this.db.prepare(`UPDATE consultations SET revision = revision + 1, status = 'submitted',
      public_answers = ?, private_answers = ?, summary = ?, updated_at = ?, submitted_at = ?,
      submitted_public_answers = ?, submitted_private_answers = ?,
      original_public_answers = NULL, original_private_answers = NULL,
      original_source = 'staff-assisted-submission',
      baseline_public_answers = COALESCE(baseline_public_answers, public_answers),
      baseline_private_answers = COALESCE(baseline_private_answers, private_answers),
      baseline_captured_at = COALESCE(baseline_captured_at, ?),
      assisted_by = ?, assisted_at = ?
      WHERE id = ? AND pharmacy_id = ? AND revision = ? AND status IN ('draft','interviewing')`).run(
      this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)),
      JSON.stringify(summary), at, at,
      this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)),
      at, actor, at, id, pharmacyId, revision,
    ).changes === 1;
  }

  // Capture the exact pre-first-assist state once, atomically, before any staff mutation. An empty
  // draft is stored as an empty baseline and must never be labelled a patient submission.
  captureBaselineIfAbsent({ id, at }) {
    return this.db.prepare(`UPDATE consultations SET baseline_public_answers = public_answers,
      baseline_private_answers = private_answers, baseline_captured_at = ?
      WHERE id = ? AND baseline_public_answers IS NULL AND status IN ('draft','interviewing')`)
      .run(at, id).changes === 1;
  }

  // Staff assistance is a revision-bound update to the effective answers. Only the new-Rx workflow
  // and an owned case of the staff tenant may call it (the service enforces both).
  updateAssistedConsultation({
    id, pharmacyId, revision, publicAnswers, privateAnswers, summary, at,
  }) {
    return this.db.prepare(`UPDATE consultations SET revision = revision + 1, public_answers = ?,
      private_answers = ?, summary = ?, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND revision = ? AND status IN ('draft','interviewing','submitted','booked')`)
      .run(this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)),
        JSON.stringify(summary), at, id, pharmacyId, revision).changes === 1;
  }

  getAmendment(consultationId, operationId) {
    const row = this.db.prepare('SELECT * FROM consultation_amendments WHERE consultation_id = ? AND operation_id = ?')
      .get(String(consultationId ?? ''), String(operationId ?? ''));
    return row && {
      id: row.id, actor: row.actor, baseRevision: row.base_revision,
      resultingRevision: row.resulting_revision, bindingHash: row.binding_hash,
      comment: row.comment ?? null, createdAt: row.created_at,
    };
  }

  insertAmendment(amendment) {
    this.db.prepare(`INSERT INTO consultation_amendments
      (id, consultation_id, pharmacy_id, actor, base_revision, resulting_revision, operation_id,
       binding_hash, public_answers, private_answers, comment, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      amendment.id, amendment.consultationId, amendment.pharmacyId, amendment.actor,
      amendment.baseRevision, amendment.resultingRevision, amendment.operationId, amendment.bindingHash,
      JSON.stringify(amendment.publicAnswers), JSON.stringify(amendment.privateAnswers),
      amendment.comment ?? null, amendment.createdAt,
    );
  }

  listAmendments(consultationId) {
    return this.db.prepare('SELECT * FROM consultation_amendments WHERE consultation_id = ? ORDER BY created_at, rowid')
      .all(consultationId).map((row) => ({
        id: row.id, actor: row.actor, baseRevision: Number(row.base_revision),
        resultingRevision: Number(row.resulting_revision), comment: row.comment ?? null,
        createdAt: row.created_at,
      }));
  }

  // A draft can be withdrawn by its owner. The row is kept as cancelled history; an in-flight save,
  // a held window and a pending invitation can no longer act on it.
  cancelDraftConsultation(id, accountId, at) {
    return this.db.prepare(`UPDATE consultations SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND account_id = ? AND status IN ('draft','interviewing')`)
      .run(at, id, accountId).changes === 1;
  }

  setConsultationStatus(id, status, at) {
    return this.db.prepare('UPDATE consultations SET status = ?, updated_at = ? WHERE id = ?').run(status, at, id).changes === 1;
  }

  completeConsultation({ id, pharmacyId, at, followUp, closureKind = 'clinical' }) {
    return this.db.prepare(`UPDATE consultations SET status = 'completed', completed_at = ?,
      follow_up = ?, closure_kind = ?, updated_at = ? WHERE id = ? AND pharmacy_id = ? AND status IN ('submitted','booked')`)
      .run(at, followUp ? 1 : 0, closureKind, at, id, pharmacyId).changes === 1;
  }

  // The responsible pharmacist acknowledgement is its own fact: opening the case or reading its
  // notification does not accept it. Assigning is idempotent for the same staff member.
  assignConsultation({ id, pharmacyId, staffUser, at }) {
    return this.db.prepare(`UPDATE consultations SET assigned_to = ?, assigned_at = ?, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND status IN ('submitted','booked')`)
      .run(staffUser, at, at, id, pharmacyId).changes === 1;
  }

  // Append one bounded contact attempt inside one write transaction, so two tabs cannot lose an
  // attempt. The list keeps the newest 50 entries.
  addContactAttempt({ id, pharmacyId, attempt, at }) {
    return this.tx(() => {
      const row = this.db.prepare('SELECT contact_attempts_json FROM consultations WHERE id = ? AND pharmacy_id = ?')
        .get(id, pharmacyId);
      if (!row) return null;
      const log = contactAttemptRows(row.contact_attempts_json, (value) => this.#decode(value));
      log.push(attempt);
      const bounded = log.slice(-50);
      this.db.prepare('UPDATE consultations SET contact_attempts_json = ?, updated_at = ? WHERE id = ? AND pharmacy_id = ?')
        .run(this.#encode(JSON.stringify(bounded)), at, id, pharmacyId);
      return bounded;
    });
  }

  listConsultationsByPharmacy(pharmacyId, statuses) {
    const list = Array.isArray(statuses) && statuses.length ? statuses : null;
    if (!list) {
      return this.db.prepare('SELECT * FROM consultations WHERE pharmacy_id = ? ORDER BY submitted_at DESC')
        .all(pharmacyId).map((row) => consultationRow(row, (value) => this.#decode(value)));
    }
    const placeholders = list.map(() => '?').join(',');
    return this.db.prepare(`SELECT * FROM consultations WHERE pharmacy_id = ? AND status IN (${placeholders})
      ORDER BY submitted_at DESC`).all(pharmacyId, ...list).map((row) => consultationRow(row, (value) => this.#decode(value)));
  }

  getConsultationForPharmacy(pharmacyId, id) {
    return consultationRow(this.db.prepare('SELECT * FROM consultations WHERE pharmacy_id = ? AND id = ?')
      .get(pharmacyId, id), (value) => this.#decode(value));
  }

  // ---- patient dossiers inside ONE pharmacy ----
  // The grouping key is derived from the same private layer the staff view already shows; nothing is
  // written back, so two spellings of a name stay two dossiers rather than being merged by guess.
  patientRows(pharmacyId) {
    return this.db.prepare(`SELECT * FROM consultations WHERE pharmacy_id = ?
      ORDER BY COALESCE(submitted_at, updated_at) DESC, created_at DESC`).all(pharmacyId)
      .map((row) => consultationRow(row, (value) => this.#decode(value)));
  }

  listPatientsSummary(pharmacyId) {
    const groups = new Map();
    for (const row of this.patientRows(pharmacyId)) {
      const patientId = row.patientId;
      if (!groups.has(patientId)) {
        groups.set(patientId, {
          patientId, fullName: '', dateOfBirth: '', phone: '', caseCount: 0, latestAt: null, cases: [],
          // The dossier is a tombstone once any of its cases carries the erasure timestamp.
          erasedAt: null,
          // Every identity spelling in the dossier is searchable; the displayed one stays the latest.
          names: [], dateOfBirths: [], phones: [],
        });
      }
      const group = groups.get(patientId);
      group.caseCount += 1;
      const name = row.privateAnswers?.fullName ?? '';
      const birth = row.privateAnswers?.dateOfBirth ?? '';
      const phone = row.privateAnswers?.phone ?? '';
      if (name) group.names.push(name);
      if (birth) group.dateOfBirths.push(birth);
      if (phone) group.phones.push(phone);
      group.fullName ||= name;
      group.dateOfBirth ||= birth;
      group.phone ||= phone;
      if (row.erasedAt && !group.erasedAt) group.erasedAt = row.erasedAt;
      const at = row.submittedAt ?? row.updatedAt;
      if (!group.latestAt || String(at) > String(group.latestAt)) group.latestAt = at;
      group.cases.push({
        id: row.id, status: row.status, kind: row.kind, channel: row.channel, at,
      });
    }
    return [...groups.values()].sort((left, right) => String(right.latestAt).localeCompare(String(left.latestAt)));
  }

  listConsultationsForPatient(pharmacyId, patientId) {
    return this.patientRows(pharmacyId).filter((row) => row.patientId === patientId);
  }

  // Explicit association of one case to an existing dossier of the SAME pharmacy. There is no
  // cross-tenant move and no implicit merge: the transaction re-reads both rows.
  associatePatient({ pharmacyId, patientId, consultationId, at }) {
    if (!PATIENT_ID.test(String(patientId ?? ''))) return false;
    return this.tx(() => {
      const target = this.db.prepare('SELECT 1 FROM consultations WHERE pharmacy_id = ? AND patient_id = ? LIMIT 1')
        .get(pharmacyId, patientId);
      if (!target) return false;
      return this.db.prepare('UPDATE consultations SET patient_id = ?, updated_at = ? WHERE id = ? AND pharmacy_id = ?')
        .run(patientId, at, consultationId, pharmacyId).changes === 1;
    });
  }

  // ---- follow-up children ----
  // A follow-up is its own work item; the parent encounter is never reopened. `legacy` marks the one
  // undated row derived from the old boolean so a migration cannot invent a date or duplicate.
  listFollowUps(pharmacyId, statuses = null) {
    const list = Array.isArray(statuses) && statuses.length ? statuses : null;
    const rows = list
      ? this.db.prepare(`SELECT * FROM consultation_follow_ups WHERE pharmacy_id = ?
          AND status IN (${list.map(() => '?').join(',')})
          ORDER BY CASE WHEN due_on IS NULL THEN 1 ELSE 0 END, due_on, priority, created_at`)
        .all(pharmacyId, ...list)
      : this.db.prepare(`SELECT * FROM consultation_follow_ups WHERE pharmacy_id = ?
          ORDER BY CASE WHEN due_on IS NULL THEN 1 ELSE 0 END, due_on, priority, created_at`).all(pharmacyId);
    return rows.map((row) => followUpRow(row, (value) => this.#decode(value)));
  }

  getFollowUp(pharmacyId, id) {
    return followUpRow(this.db.prepare('SELECT * FROM consultation_follow_ups WHERE pharmacy_id = ? AND id = ?')
      .get(String(pharmacyId ?? ''), String(id ?? '')), (value) => this.#decode(value));
  }

  listFollowUpsForConsultation(pharmacyId, consultationId) {
    return this.db.prepare('SELECT * FROM consultation_follow_ups WHERE pharmacy_id = ? AND consultation_id = ? ORDER BY created_at')
      .all(pharmacyId, consultationId).map((row) => followUpRow(row, (value) => this.#decode(value)));
  }

  insertFollowUp(followUp) {
    this.db.prepare(`INSERT INTO consultation_follow_ups
      (id, consultation_id, pharmacy_id, status, due_on, priority, note, revision, created_by,
       created_at, updated_at, completed_at, cancelled_at, legacy,
       rx_number, rx_ref, act_type, interval_days, planned_count, occurrence_index, initials,
       patient_first_name, patient_last_name, patient_phone, patient_ramq, urgency, scheduled_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      followUp.id, followUp.consultationId, followUp.pharmacyId, followUp.status ?? 'pending',
      followUp.dueOn ?? null, followUp.priority ?? 2, followUp.note ?? null,
      followUp.createdBy, followUp.createdAt, followUp.createdAt, followUp.legacy ? 1 : 0,
      followUp.rxNumber ?? null, followUp.rxRef ?? null, followUp.actType ?? null,
      followUp.intervalDays ?? null, followUp.plannedCount ?? null, followUp.occurrenceIndex ?? null,
      followUp.initials ?? null,
      followUp.patientFirstName ? this.#encode(followUp.patientFirstName) : null,
      followUp.patientLastName ? this.#encode(followUp.patientLastName) : null,
      followUp.patientPhone ? this.#encode(followUp.patientPhone) : null,
      followUp.patientRamq ? this.#encode(followUp.patientRamq) : null,
      URGENCIES.includes(followUp.urgency) ? followUp.urgency : 'non-urgent',
      followUp.scheduledAt ?? null,
    );
  }

  updateFollowUp({ id, pharmacyId, revision, dueOn, priority, note, at }) {
    return this.db.prepare(`UPDATE consultation_follow_ups SET due_on = ?, priority = ?, note = ?,
      revision = revision + 1, updated_at = ? WHERE id = ? AND pharmacy_id = ? AND revision = ? AND status = 'pending'`)
      .run(dueOn ?? null, priority, note ?? null, at, id, pharmacyId, revision).changes === 1;
  }

  completeFollowUp({ id, pharmacyId, revision, note, at }) {
    return this.db.prepare(`UPDATE consultation_follow_ups SET status = 'completed', note = ?, completed_at = ?,
      revision = revision + 1, updated_at = ? WHERE id = ? AND pharmacy_id = ? AND revision = ? AND status = 'pending'`)
      .run(note ?? null, at, at, id, pharmacyId, revision).changes === 1;
  }

  cancelFollowUp({ id, pharmacyId, revision, at }) {
    return this.db.prepare(`UPDATE consultation_follow_ups SET status = 'cancelled', cancelled_at = ?,
      revision = revision + 1, updated_at = ? WHERE id = ? AND pharmacy_id = ? AND revision = ? AND status = 'pending'`)
      .run(at, at, id, pharmacyId, revision).changes === 1;
  }

  // ---- interviews: closing phase and the final bounded answer ----
  setTranscriptFlags(id, flags) {
    return this.db.prepare('UPDATE consultations SET transcript_flags = ? WHERE id = ?')
      .run(JSON.stringify(flags), id).changes === 1;
  }

  // ---- technician laboratories (staff-only) ----
  addLab(lab) {
    this.db.prepare(`INSERT INTO consultation_labs
      (id, consultation_id, pharmacy_id, analyte, value, unit, collected_on, reference_range, source,
       availability, note, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      lab.id, lab.consultationId, lab.pharmacyId, lab.analyte, lab.value ?? null, lab.unit ?? null,
      lab.collectedOn ?? null, lab.referenceRange ?? null, lab.source, lab.availability,
      lab.note ?? null, lab.actor, lab.createdAt,
    );
  }

  listLabs(consultationId) {
    return this.db.prepare('SELECT * FROM consultation_labs WHERE consultation_id = ? ORDER BY created_at, id')
      .all(consultationId).map((row) => ({
        id: row.id, consultationId: row.consultation_id, analyte: row.analyte, value: row.value,
        unit: row.unit, collectedOn: row.collected_on, referenceRange: row.reference_range,
        source: row.source, availability: row.availability, note: row.note, actor: row.actor,
        createdAt: row.created_at,
      }));
  }

  removeLab(consultationId, pharmacyId, labId) {
    return this.db.prepare('DELETE FROM consultation_labs WHERE id = ? AND consultation_id = ? AND pharmacy_id = ?')
      .run(String(labId ?? ''), consultationId, pharmacyId).changes === 1;
  }

  purgeLabs(pharmacyId) {
    this.db.prepare('DELETE FROM consultation_labs WHERE pharmacy_id = ?').run(pharmacyId);
  }

  // ---- vital signs (staff-only) ----
  addVital(vital) {
    this.db.prepare(`INSERT INTO consultation_vitals
      (id, consultation_id, pharmacy_id, kind, measured_on, sbp, dbp, pulse, glycemia, note, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      vital.id, vital.consultationId, vital.pharmacyId, vital.kind, vital.measuredOn,
      vital.sbp ?? null, vital.dbp ?? null, vital.pulse ?? null, vital.glycemia ?? null,
      vital.note ?? null, vital.actor, vital.createdAt,
    );
  }

  listVitals(consultationId) {
    return this.db.prepare(`SELECT * FROM consultation_vitals WHERE consultation_id = ?
      ORDER BY measured_on DESC, created_at DESC`).all(consultationId).map((row) => ({
      id: row.id, consultationId: row.consultation_id, kind: row.kind, measuredOn: row.measured_on,
      sbp: row.sbp, dbp: row.dbp, pulse: row.pulse, glycemia: row.glycemia,
      note: row.note, actor: row.actor, createdAt: row.created_at,
    }));
  }

  removeVital(consultationId, pharmacyId, vitalId) {
    return this.db.prepare('DELETE FROM consultation_vitals WHERE id = ? AND consultation_id = ? AND pharmacy_id = ?')
      .run(String(vitalId ?? ''), consultationId, pharmacyId).changes === 1;
  }

  // ---- bounded local documents (staff-only) ----
  countDocuments(consultationId) {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM consultation_documents WHERE consultation_id = ?')
      .get(consultationId).n);
  }

  addDocument(document) {
    this.db.prepare(`INSERT INTO consultation_documents
      (id, consultation_id, pharmacy_id, filename, mime_type, size_bytes, context_note, data_base64,
       actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      document.id, document.consultationId, document.pharmacyId, document.filename, document.mimeType,
      document.sizeBytes, document.contextNote ?? null, this.#encode(document.dataBase64), document.actor,
      document.createdAt,
    );
  }

  // Metadata only: the queue, the case view and a backup listing never carry the bytes.
  listDocuments(consultationId) {
    return this.db.prepare(`SELECT id, consultation_id, filename, mime_type, size_bytes, context_note,
      actor, created_at FROM consultation_documents WHERE consultation_id = ? ORDER BY created_at, id`)
      .all(consultationId).map((row) => ({
        id: row.id, consultationId: row.consultation_id, filename: row.filename,
        mimeType: row.mime_type, sizeBytes: Number(row.size_bytes), contextNote: row.context_note,
        actor: row.actor, createdAt: row.created_at,
      }));
  }

  // Content-level rows for the review digest: the file bytes are hashed, never exported.
  documentsForDigest(consultationId) {
    return this.db.prepare(`SELECT id, filename, mime_type, size_bytes, context_note, data_base64
      FROM consultation_documents WHERE consultation_id = ? ORDER BY created_at, id`)
      .all(String(consultationId ?? '')).map((row) => ({
        id: row.id, filename: row.filename, mimeType: row.mime_type, sizeBytes: Number(row.size_bytes),
        contextNote: row.context_note, dataBase64: this.#decode(row.data_base64),
      }));
  }

  // Bounded recovery: the upload route refuses a document that would push this tenant past the
  // configured total, so an accepted document always fits a supported encrypted export.
  totalDocumentBytes(pharmacyId) {
    return Number(this.db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM consultation_documents WHERE pharmacy_id = ?')
      .get(String(pharmacyId ?? '')).total ?? 0);
  }

  getDocument(consultationId, pharmacyId, documentId) {
    const row = this.db.prepare(`SELECT * FROM consultation_documents
      WHERE id = ? AND consultation_id = ? AND pharmacy_id = ?`)
      .get(String(documentId ?? ''), consultationId, pharmacyId);
    return row && {
      id: row.id, consultationId: row.consultation_id, filename: row.filename,
      mimeType: row.mime_type, sizeBytes: Number(row.size_bytes), contextNote: row.context_note,
      dataBase64: this.#decode(row.data_base64), actor: row.actor, createdAt: row.created_at,
    };
  }

  removeDocument(consultationId, pharmacyId, documentId) {
    return this.db.prepare('DELETE FROM consultation_documents WHERE id = ? AND consultation_id = ? AND pharmacy_id = ?')
      .run(String(documentId ?? ''), consultationId, pharmacyId).changes === 1;
  }

  // One revision-bound write for the channel and the two bounded JSON payloads. A NULL argument
  // leaves the stored value untouched, so consent and the clinical assessment can be written
  // independently without a read-modify-write race.
  updateConsultationMeta({ id, pharmacyId, channel, consentJson, clinicalMetaJson, at }) {
    // Consent stays in clear (it is a short structured statement); the clinical assessment is a
    // sensitive answer payload and is encrypted like the answer columns.
    const meta = clinicalMetaJson === null || clinicalMetaJson === undefined
      ? clinicalMetaJson : this.#encode(clinicalMetaJson);
    return this.db.prepare(`UPDATE consultations SET
      channel = COALESCE(?, channel),
      consent_json = CASE WHEN ? IS NULL THEN consent_json ELSE ? END,
      clinical_meta_json = CASE WHEN ? IS NULL THEN clinical_meta_json ELSE ? END,
      updated_at = ? WHERE id = ? AND pharmacy_id = ?`).run(
      channel ?? null, consentJson ?? null, consentJson ?? null,
      meta ?? null, meta ?? null, at, id, pharmacyId,
    ).changes === 1;
  }

  setConsultationChannel({ id, pharmacyId, channel, at }) {
    return this.db.prepare('UPDATE consultations SET channel = ?, updated_at = ? WHERE id = ? AND pharmacy_id = ?')
      .run(channel, at, id, pharmacyId).changes === 1;
  }

  // A confirmed encounter (submitted or booked) can be withdrawn by staff without deleting the
  // pharmacy record; a booked window is released in the same transaction by the caller.
  cancelConsultation({ id, pharmacyId, at }) {
    return this.db.prepare(`UPDATE consultations SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND status IN ('submitted','booked')`)
      .run(at, id, pharmacyId).changes === 1;
  }

  // ---- review attestations ----
  addReview(review) {
    this.db.prepare(`INSERT INTO consultation_reviews
      (id, consultation_id, pharmacy_id, reviewer, role, digest, digest_version, revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      review.id, review.consultationId, review.pharmacyId, review.reviewer, review.role,
      review.digest, review.digestVersion ?? 2, review.revision, review.createdAt,
    );
  }

  listReviews(consultationId) {
    return this.db.prepare('SELECT * FROM consultation_reviews WHERE consultation_id = ? ORDER BY created_at, id')
      .all(consultationId).map((row) => ({
        id: row.id, reviewer: row.reviewer, role: row.role, digest: row.digest,
        digestVersion: Number(row.digest_version ?? 1),
        revision: Number(row.revision), createdAt: row.created_at,
        supersededAt: row.superseded_at, supersededReason: row.superseded_reason,
      }));
  }

  currentReview(consultationId) {
    const row = this.db.prepare(`SELECT * FROM consultation_reviews WHERE consultation_id = ? AND superseded_at IS NULL
      ORDER BY created_at DESC, id DESC LIMIT 1`).get(consultationId);
    if (!row) return null;
    return {
      id: row.id, reviewer: row.reviewer, role: row.role, digest: row.digest,
      digestVersion: Number(row.digest_version ?? 1),
      revision: Number(row.revision), createdAt: row.created_at,
    };
  }

  // Every relevant change returns the case to "not reviewed"; the earlier attestations are kept as
  // history with their reason instead of being deleted or silently rewritten.
  supersedeReviews(consultationId, at, reason) {
    return this.db.prepare(`UPDATE consultation_reviews SET superseded_at = ?, superseded_reason = ?
      WHERE consultation_id = ? AND superseded_at IS NULL`).run(at, reason, consultationId).changes;
  }

  // ---- QR invitations ----
  insertInvitation(invitation) {
    this.db.prepare(`INSERT INTO consultation_invitations
      (id, pharmacy_id, consultation_id, token_hash, created_by, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      invitation.id, invitation.pharmacyId, invitation.consultationId, invitation.tokenHash,
      invitation.createdBy, invitation.createdAt, invitation.expiresAt,
    );
  }

  findInvitationByHash(tokenHash) {
    const row = this.db.prepare('SELECT * FROM consultation_invitations WHERE token_hash = ?').get(tokenHash);
    return row && {
      id: row.id, pharmacyId: row.pharmacy_id, consultationId: row.consultation_id,
      tokenHash: row.token_hash, createdBy: row.created_by, createdAt: row.created_at,
      expiresAt: row.expires_at, redeemedAt: row.redeemed_at, revokedAt: row.revoked_at,
    };
  }

  listInvitations(pharmacyId, consultationId) {
    return this.db.prepare(`SELECT id, consultation_id, created_by, created_at, expires_at, redeemed_at, revoked_at
      FROM consultation_invitations WHERE pharmacy_id = ? AND consultation_id = ? ORDER BY created_at DESC`)
      .all(pharmacyId, consultationId).map((row) => ({
        id: row.id, consultationId: row.consultation_id, createdBy: row.created_by,
        createdAt: row.created_at, expiresAt: row.expires_at,
        redeemedAt: row.redeemed_at, revokedAt: row.revoked_at,
      }));
  }

  revokePendingInvitations(pharmacyId, consultationId, at) {
    this.db.prepare(`UPDATE consultation_invitations SET revoked_at = ?
      WHERE pharmacy_id = ? AND consultation_id = ? AND redeemed_at IS NULL AND revoked_at IS NULL`)
      .run(at, pharmacyId, consultationId);
    this.db.prepare(`UPDATE invitation_sessions SET ended_at = ?
      WHERE pharmacy_id = ? AND consultation_id = ? AND ended_at IS NULL`).run(at, pharmacyId, consultationId);
  }

  // Single atomic redemption: the conditional update is the only way an invitation becomes usable.
  redeemInvitation({ id, at }) {
    return this.db.prepare(`UPDATE consultation_invitations SET redeemed_at = ?
      WHERE id = ? AND redeemed_at IS NULL AND revoked_at IS NULL`).run(at, id).changes === 1;
  }

  insertInvitationSession(session) {
    this.db.prepare(`INSERT INTO invitation_sessions
      (id, invitation_id, consultation_id, pharmacy_id, token_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      session.id, session.invitationId, session.consultationId, session.pharmacyId,
      session.tokenHash, session.createdAt, session.expiresAt,
    );
  }

  findInvitationSessionByHash(tokenHash) {
    const row = this.db.prepare('SELECT * FROM invitation_sessions WHERE token_hash = ?').get(tokenHash);
    return row && {
      id: row.id, invitationId: row.invitation_id, consultationId: row.consultation_id,
      pharmacyId: row.pharmacy_id, createdAt: row.created_at, expiresAt: row.expires_at, endedAt: row.ended_at,
    };
  }

  endInvitationSessions(consultationId, at) {
    this.db.prepare('UPDATE invitation_sessions SET ended_at = ? WHERE consultation_id = ? AND ended_at IS NULL')
      .run(at, consultationId);
  }

  // A completed or cancelled invitation flow leaves no capability behind after the form is submitted.
  expireInvitationSessionsForPharmacy(pharmacyId, at) {
    this.db.prepare('UPDATE invitation_sessions SET ended_at = ? WHERE pharmacy_id = ? AND ended_at IS NULL')
      .run(at, pharmacyId);
  }

  // ---- save ledger ----
  getSaveOperation(consultationId, operationId) {
    const row = this.db.prepare('SELECT * FROM consultation_save_operations WHERE consultation_id = ? AND operation_id = ?')
      .get(consultationId, operationId);
    return row && {
      consultationId: row.consultation_id, operationId: row.operation_id, bindingHash: row.binding_hash,
      baseRevision: row.base_revision, resultingRevision: row.resulting_revision, createdAt: row.created_at,
    };
  }

  insertSaveOperation(operation) {
    this.db.prepare(`INSERT INTO consultation_save_operations
      (consultation_id, operation_id, binding_hash, base_revision, resulting_revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(
      operation.consultationId, operation.operationId, operation.bindingHash,
      operation.baseRevision, operation.resultingRevision, operation.createdAt,
    );
  }

  // ---- messages / notes ----
  addMessage(message) {
    const result = this.db.prepare(`INSERT INTO consultation_messages (consultation_id, role, locale, content, created_at)
      VALUES (?, ?, ?, ?, ?)`).run(message.consultationId, message.role, message.locale, message.content, message.createdAt);
    return Number(result.lastInsertRowid);
  }

  listMessages(consultationId) {
    return this.db.prepare('SELECT role, locale, content, created_at FROM consultation_messages WHERE consultation_id = ? ORDER BY id')
      .all(consultationId).map((row) => ({
        role: row.role, locale: row.locale, content: row.content, createdAt: row.created_at,
      }));
  }

  addNote(note) {
    const result = this.db.prepare(`INSERT INTO consultation_notes (consultation_id, staff_user, pharmacy_id, body, created_at)
      VALUES (?, ?, ?, ?, ?)`).run(note.consultationId, note.staffUser, note.pharmacyId, this.#encode(note.body), note.createdAt);
    return Number(result.lastInsertRowid);
  }

  listNotes(consultationId) {
    return this.db.prepare('SELECT staff_user, body, created_at FROM consultation_notes WHERE consultation_id = ? ORDER BY id')
      .all(consultationId).map((row) => ({ staffUser: row.staff_user, body: this.#decode(row.body), createdAt: row.created_at }));
  }

  // ---- staff session revocation & idle activity ----
  revokeStaffSession(sid, at) {
    this.db.prepare('INSERT OR REPLACE INTO consultation_staff_revocations (sid, revoked_at) VALUES (?, ?)').run(sid, at);
    this.db.prepare('DELETE FROM consultation_staff_activity WHERE sid = ?').run(String(sid));
  }

  isStaffSessionRevoked(sid) {
    return Boolean(this.db.prepare('SELECT 1 FROM consultation_staff_revocations WHERE sid = ?').get(sid));
  }

  recordStaffSession(sid, atMs, expiresAtMs) {
    const at = Number(atMs);
    const exp = Number(expiresAtMs);
    return this.tx(() => {
      this.db.prepare('DELETE FROM consultation_staff_activity WHERE expires_at <= ?').run(at);
      this.db.prepare(`INSERT INTO consultation_staff_activity (sid, last_seen_at, expires_at)
        VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET last_seen_at = excluded.last_seen_at, expires_at = excluded.expires_at`)
        .run(String(sid), at, exp);
    });
  }

  touchStaffSession(sid, atMs, idleTtlMs, expiresAtMs) {
    const id = String(sid ?? '');
    const at = Number(atMs);
    const idle = Number(idleTtlMs);
    const exp = Number(expiresAtMs);
    if (!id || !Number.isFinite(at) || !Number.isFinite(exp)) return false;
    return this.tx(() => {
      const row = this.db.prepare('SELECT last_seen_at, expires_at FROM consultation_staff_activity WHERE sid = ?').get(id);
      if (row) {
        if ((Number.isFinite(idle) && idle > 0 && Number(row.last_seen_at) + idle <= at) || Number(row.expires_at) <= at) {
          this.db.prepare('DELETE FROM consultation_staff_activity WHERE sid = ?').run(id);
          return false;
        }
      }
      this.db.prepare(`INSERT INTO consultation_staff_activity (sid, last_seen_at, expires_at)
        VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET last_seen_at = excluded.last_seen_at, expires_at = excluded.expires_at`)
        .run(id, at, exp);
      return true;
    });
  }

  // ---- local staff authentication ----
  // The imported snapshot is a bootstrap only. A local row owns any password override, the disabled
  // state, the role and a monotonically raised session epoch; a stale signed cookie is refused when
  // its epoch no longer matches, so a reset or disable also ends live sessions.
  staffCredentialByUsername(username) {
    const row = this.db.prepare('SELECT * FROM staff_credentials WHERE username = ?').get(String(username ?? ''));
    return row && {
      pharmacyId: row.pharmacy_id, username: row.username, passwordHash: row.password_hash,
      role: row.role, disabledAt: row.disabled_at,
      sessionEpoch: Number(row.session_epoch), updatedAt: row.updated_at,
    };
  }

  setStaffPassword({ pharmacyId, username, passwordHash, role = null, at = new Date().toISOString() }) {
    this.db.prepare(`INSERT INTO staff_credentials (pharmacy_id, username, password_hash, role, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(pharmacy_id, username) DO UPDATE SET password_hash = excluded.password_hash,
        role = COALESCE(staff_credentials.role, excluded.role), updated_at = excluded.updated_at,
        session_epoch = staff_credentials.session_epoch + 1`).run(pharmacyId, username, passwordHash, role, at);
    return this.staffCredentialByUsername(username);
  }

  setStaffDisabled({ pharmacyId, username, disabled, at = new Date().toISOString() }) {
    const current = this.staffCredentialByUsername(username);
    if (current && current.pharmacyId !== pharmacyId) return null;
    this.db.prepare(`INSERT INTO staff_credentials (pharmacy_id, username, disabled_at, session_epoch, updated_at)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(pharmacy_id, username) DO UPDATE SET disabled_at = excluded.disabled_at,
        session_epoch = staff_credentials.session_epoch + 1, updated_at = excluded.updated_at`)
      .run(pharmacyId, username, disabled ? at : null, at);
    return this.staffCredentialByUsername(username);
  }

  // Local rows of one pharmacy, for listing and for the last-pharmacist guard. Imported bootstrap
  // accounts have no row here; the caller merges both sources through the auth authority.
  listStaffCredentials(pharmacyId) {
    return this.db.prepare(`SELECT username, role, disabled_at, session_epoch, updated_at, mfa_enabled
      FROM staff_credentials WHERE pharmacy_id = ? ORDER BY username`).all(String(pharmacyId)).map((row) => ({
      username: row.username, role: row.role, disabledAt: row.disabled_at,
      sessionEpoch: Number(row.session_epoch), updatedAt: row.updated_at,
      mfaEnabled: Number(row.mfa_enabled) === 1,
    }));
  }

  // A role change is read live on every request, so no session epoch bump is needed (and existing
  // sessions of the target are not silently killed by an administrative role correction).
  setStaffRole({ pharmacyId, username, role, at = new Date().toISOString() }) {
    const current = this.staffCredentialByUsername(username);
    if (current && current.pharmacyId !== pharmacyId) return null;
    this.db.prepare(`INSERT INTO staff_credentials (pharmacy_id, username, role, session_epoch, updated_at)
      VALUES (?, ?, ?, 0, ?)
      ON CONFLICT(pharmacy_id, username) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at`)
      .run(pharmacyId, username, role, at);
    return this.staffCredentialByUsername(username);
  }

  insertStaffReset({ id, pharmacyId, username, tokenHash, issuedBy, createdAt, expiresAt }) {
    this.db.prepare(`INSERT INTO staff_password_resets
      (id, pharmacy_id, username, token_hash, issued_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, pharmacyId, username, tokenHash, issuedBy, createdAt, expiresAt);
  }

  // Expiry and single use are decided after the write lock is acquired, against the clock sampled
  // inside this transaction, so a request that waited behind another writer cannot consume an
  // expired token or backdate the change.
  redeemStaffReset({ tokenHash, passwordHash, clock }) {
    return this.tx(() => {
      const at = clock().toISOString();
      const row = this.db.prepare('SELECT * FROM staff_password_resets WHERE token_hash = ?').get(String(tokenHash));
      if (!row || row.used_at || Date.parse(row.expires_at) <= Date.parse(at)) return { ok: false };
      const changed = this.db.prepare('UPDATE staff_password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL')
        .run(at, row.id);
      if (Number(changed.changes) !== 1) return { ok: false };
      this.db.prepare(`INSERT INTO staff_credentials (pharmacy_id, username, password_hash, session_epoch, updated_at)
        VALUES (?, ?, ?, 1, ?)
        ON CONFLICT(pharmacy_id, username) DO UPDATE SET password_hash = excluded.password_hash,
          session_epoch = staff_credentials.session_epoch + 1, updated_at = excluded.updated_at`)
        .run(row.pharmacy_id, row.username, passwordHash, at);
      return { ok: true, pharmacyId: row.pharmacy_id, username: row.username };
    });
  }

  getStaffRecovery(pharmacyId) {
    const row = this.db.prepare('SELECT * FROM staff_recovery WHERE pharmacy_id = ?').get(String(pharmacyId));
    return row && {
      pharmacyId: row.pharmacy_id, credentialHash: row.credential_hash,
      createdAt: row.created_at, usedAt: row.used_at,
    };
  }

  setStaffRecovery({ pharmacyId, credentialHash, at = new Date().toISOString() }) {
    this.db.prepare(`INSERT INTO staff_recovery (pharmacy_id, credential_hash, created_at)
      VALUES (?, ?, ?) ON CONFLICT(pharmacy_id) DO UPDATE SET
        credential_hash = excluded.credential_hash, created_at = excluded.created_at, used_at = NULL`)
      .run(pharmacyId, credentialHash, at);
    return this.getStaffRecovery(pharmacyId);
  }

  // One local owner recovery use: the credential is single-use, so a copied value cannot be replayed.
  // The caller verifies the credential hash inside this transaction before this write.
  markStaffRecoveryUsed(pharmacyId, at) {
    return Number(this.db.prepare('UPDATE staff_recovery SET used_at = ? WHERE pharmacy_id = ? AND used_at IS NULL')
      .run(at, pharmacyId).changes) === 1;
  }

  auditStaffAuth({ at, action, pharmacyId, username = null, actor = null }) {
    this.db.prepare('INSERT INTO staff_auth_audit (at, action, pharmacy_id, username, actor) VALUES (?, ?, ?, ?, ?)')
      .run(at, String(action).slice(0, 40), pharmacyId, username, actor);
  }

  listStaffAuthAudit(pharmacyId, limit = 50) {
    return this.db.prepare(`SELECT at, action, username, actor FROM staff_auth_audit
      WHERE pharmacy_id = ? ORDER BY id DESC LIMIT ?`).all(pharmacyId, limit);
  }

  // ---- clinical access audit (hash-chained) ----
  // The chain head is read and the new entry inserted inside one write transaction, so two concurrent
  // writers cannot fork the chain on the same previous hash.
  insertClinicalAudit({
    id, at, pharmacyId, actor = null, actorRole = null, action, objectType,
    objectId = null, patientId = null, purpose = null, outcome = 'success',
  }) {
    const entry = {
      id, at, pharmacyId, actor, actorRole,
      action: String(action).slice(0, 60),
      objectType: String(objectType).slice(0, 40),
      objectId: objectId === null ? null : String(objectId).slice(0, 120),
      patientId: patientId === null ? null : String(patientId).slice(0, 80),
      purpose: purpose === null ? null : String(purpose).slice(0, 60),
      outcome: String(outcome).slice(0, 60),
    };
    return this.tx(() => {
      const head = this.db.prepare(`SELECT entry_hash FROM clinical_access_audit
        WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1`).get(pharmacyId);
      const prevHash = head?.entry_hash ?? AUDIT_GENESIS;
      const entryHash = clinicalAuditHash(entry, prevHash);
      this.db.prepare(`INSERT INTO clinical_access_audit
        (id, at, pharmacy_id, actor, actor_role, action, object_type, object_id, patient_id, purpose,
         outcome, prev_hash, entry_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        entry.id, entry.at, entry.pharmacyId, entry.actor, entry.actorRole, entry.action,
        entry.objectType, entry.objectId, entry.patientId, entry.purpose, entry.outcome,
        prevHash, entryHash,
      );
      return { ...entry, prevHash, entryHash };
    });
  }

  listClinicalAudit({ pharmacyId, limit = 50, offset = 0 } = {}) {
    const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const start = Math.max(Number(offset) || 0, 0);
    return this.db.prepare(`SELECT * FROM clinical_access_audit WHERE pharmacy_id = ?
      ORDER BY seq DESC LIMIT ? OFFSET ?`).all(pharmacyId, size, start).map(auditEntryRow);
  }

  countClinicalAudit(pharmacyId) {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM clinical_access_audit WHERE pharmacy_id = ?')
      .get(pharmacyId).n);
  }

  // Full re-computation against the stored chain, oldest first.
  verifyClinicalAuditChain(pharmacyId) {
    const rows = this.db.prepare('SELECT * FROM clinical_access_audit WHERE pharmacy_id = ? ORDER BY seq ASC')
      .all(pharmacyId).map(auditEntryRow);
    return verifyClinicalAuditRows(rows);
  }

  // ---- persistent rate limiting ----
  // Returns true when the caller is over the limit. A fixed one-minute window keeps the table bounded;
  // an expired bucket is pruned on every call. Callers fall back to an in-memory map if the write fails
  // (read-only volume), so throttling never silently disappears.
  rateLimited({ key, limit, windowMs = 60_000, atMs }) {
    const at = Number(atMs);
    // The cleanup and the check-and-increment share one BEGIN IMMEDIATE transaction: a concurrent
    // request or cleanup cannot see a half-applied bucket, and SQLITE_BUSY stays retryable (`markBusy`).
    return this.tx(() => {
      this.db.prepare('DELETE FROM rate_limit_buckets WHERE until <= ?').run(at);
      const row = this.db.prepare('SELECT count, until FROM rate_limit_buckets WHERE key = ?').get(String(key));
      const slot = !row || Number(row.until) <= at
        ? { count: 0, until: at + windowMs }
        : { count: Number(row.count), until: Number(row.until) };
      if (slot.count >= limit) return true;
      this.db.prepare(`INSERT INTO rate_limit_buckets (key, count, until) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET count = excluded.count, until = excluded.until`)
        .run(String(key), slot.count + 1, slot.until);
      return false;
    });
  }

  // ---- stateful MFA challenges ----
  // The signed token names a row; the row is the authority for single use, the attempt cap and expiry.
  insertMfaChallenge({
    id, pharmacyId, username, tokenHash, purpose = 'mfa', createdAt, expiresAt, maxAttempts = 5,
  }) {
    return this.tx(() => {
      this.db.prepare('DELETE FROM mfa_challenges WHERE expires_at <= ? OR used_at IS NOT NULL').run(createdAt);
      this.db.prepare(`UPDATE mfa_challenges SET used_at = ?
        WHERE pharmacy_id = ? AND username = ? AND purpose = ? AND used_at IS NULL`)
        .run(createdAt, pharmacyId, username, purpose);
      this.db.prepare(`INSERT INTO mfa_challenges
        (id, pharmacy_id, username, token_hash, purpose, attempts, max_attempts, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`).run(
        id, pharmacyId, username, tokenHash, purpose, maxAttempts, createdAt, expiresAt,
      );
      return { id };
    });
  }

  findMfaChallenge(tokenHash) {
    return this.db.prepare('SELECT * FROM mfa_challenges WHERE token_hash = ?').get(String(tokenHash)) ?? null;
  }

  // Marks one challenge used after a successful second factor. Returns false when another request won
  // the race or the record is no longer usable, so a token can never open two sessions.
  consumeMfaChallenge({ tokenHash, purpose = null, at }) {
    return this.tx(() => this.db.prepare(`UPDATE mfa_challenges SET used_at = ?
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? AND (? IS NULL OR purpose = ?)`)
      .run(at, String(tokenHash), at, purpose, purpose).changes === 1);
  }

  // Counts a failed attempt and locks the challenge after its cap. Returns the remaining attempts (0 =
  // locked) so the caller can answer a bounded refusal without disclosing anything else.
  failMfaChallenge({ tokenHash, at }) {
    return this.tx(() => {
      const row = this.db.prepare('SELECT attempts, max_attempts, used_at, expires_at FROM mfa_challenges WHERE token_hash = ?')
        .get(String(tokenHash));
      if (!row || row.used_at || String(row.expires_at) <= String(at)) return { remaining: 0, locked: true };
      const attempts = Number(row.attempts) + 1;
      const locked = attempts >= Number(row.max_attempts);
      this.db.prepare('UPDATE mfa_challenges SET attempts = ?, used_at = ? WHERE token_hash = ?')
        .run(attempts, locked ? at : null, String(tokenHash));
      return { remaining: Math.max(Number(row.max_attempts) - attempts, 0), locked };
    });
  }

  // ---- staff TOTP MFA ----
  // A locally-owned row is required to store an MFA secret; an imported bootstrap account gets one here
  // with an untouched password hash, so it can enroll without changing its password.
  ensureStaffCredential({ pharmacyId, username, at = new Date().toISOString() }) {
    this.db.prepare(`INSERT INTO staff_credentials (pharmacy_id, username, session_epoch, updated_at)
      VALUES (?, ?, 0, ?) ON CONFLICT(pharmacy_id, username) DO NOTHING`).run(pharmacyId, username, at);
    return true;
  }

  getStaffMfa(pharmacyId, username) {
    const row = this.db.prepare(`SELECT mfa_secret, mfa_enabled, mfa_backup_hashes_json, mfa_last_step
      FROM staff_credentials WHERE pharmacy_id = ? AND username = ?`).get(pharmacyId, username);
    if (!row) return null;
    let backupHashes = [];
    try { backupHashes = row.mfa_backup_hashes_json ? JSON.parse(this.#decode(row.mfa_backup_hashes_json)) : []; } catch { backupHashes = []; }
    return {
      secret: row.mfa_secret === null || row.mfa_secret === undefined ? null : this.#decode(row.mfa_secret),
      enabled: Number(row.mfa_enabled) === 1,
      backupHashes: Array.isArray(backupHashes) ? backupHashes : [],
      lastStep: row.mfa_last_step === null || row.mfa_last_step === undefined ? null : Number(row.mfa_last_step),
    };
  }

  // A pending enrollment stores the secret and the backup-code hashes; `enabled` flips only after a
  // valid TOTP code proves the authenticator works. The secret uses the at-rest envelope when configured.
  setStaffMfa({ pharmacyId, username, secret, enabled, backupHashes = null, at = new Date().toISOString() }) {
    return this.db.prepare(`UPDATE staff_credentials SET mfa_secret = ?, mfa_enabled = ?,
      mfa_backup_hashes_json = COALESCE(?, mfa_backup_hashes_json), mfa_updated_at = ?
      WHERE pharmacy_id = ? AND username = ?`).run(
      secret === null ? null : this.#encode(String(secret)), enabled ? 1 : 0,
      backupHashes === null ? null : this.#encode(JSON.stringify(backupHashes)), at, pharmacyId, username,
    ).changes === 1;
  }

  // One-time backup code: the consumed hash is removed, so a replay is refused.
  consumeStaffBackupCode({ pharmacyId, username, remainingHashes, at = new Date().toISOString() }) {
    return this.db.prepare(`UPDATE staff_credentials SET mfa_backup_hashes_json = ?, mfa_updated_at = ?
      WHERE pharmacy_id = ? AND username = ?`).run(
      this.#encode(JSON.stringify(remainingHashes)), at, pharmacyId, username,
    ).changes === 1;
  }

  // A TOTP step can be used once: a replayed code within the ±1 window is refused.
  setStaffMfaStep({ pharmacyId, username, step }) {
    return this.db.prepare(`UPDATE staff_credentials SET mfa_last_step = ?
      WHERE pharmacy_id = ? AND username = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)`)
      .run(step, pharmacyId, username, step).changes === 1;
  }

  clearStaffMfa({ pharmacyId, username, at = new Date().toISOString() }) {
    return this.db.prepare(`UPDATE staff_credentials SET mfa_secret = NULL, mfa_enabled = 0,
      mfa_backup_hashes_json = NULL, mfa_last_step = NULL, mfa_updated_at = ?
      WHERE pharmacy_id = ? AND username = ?`).run(at, pharmacyId, username).changes === 1;
  }

  // ---- legal holds, corrections, retention policy ----
  placeLegalHold({ id, pharmacyId, consultationId = null, patientId = null, reason, placedBy, at }) {
    this.db.prepare(`INSERT INTO legal_holds
      (id, pharmacy_id, consultation_id, patient_id, reason, placed_by, placed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, pharmacyId, consultationId, patientId, reason, placedBy, at);
    return { id, pharmacyId, consultationId, patientId, reason, placedBy, placedAt: at };
  }

  releaseLegalHold({ pharmacyId, holdId, releasedBy, at }) {
    return this.db.prepare(`UPDATE legal_holds SET released_at = ?, released_by = ?
      WHERE id = ? AND pharmacy_id = ? AND released_at IS NULL`).run(at, releasedBy, holdId, pharmacyId).changes === 1;
  }

  listLegalHolds({ pharmacyId, patientId = null, consultationId = null, activeOnly = false } = {}) {
    const clauses = ['pharmacy_id = ?'];
    const params = [pharmacyId];
    if (patientId) { clauses.push('(patient_id = ? OR consultation_id IN (SELECT id FROM consultations WHERE pharmacy_id = ? AND patient_id = ?))'); params.push(patientId, pharmacyId, patientId); }
    if (consultationId) { clauses.push('consultation_id = ?'); params.push(consultationId); }
    if (activeOnly) clauses.push('released_at IS NULL');
    return this.db.prepare(`SELECT * FROM legal_holds WHERE ${clauses.join(' AND ')} ORDER BY placed_at DESC`)
      .all(...params).map((row) => ({
        id: row.id, pharmacyId: row.pharmacy_id, consultationId: row.consultation_id,
        patientId: row.patient_id, reason: row.reason, placedBy: row.placed_by,
        placedAt: row.placed_at, releasedAt: row.released_at, releasedBy: row.released_by,
      }));
  }

  hasActiveLegalHold({ pharmacyId, patientId = null, consultationId = null } = {}) {
    return this.listLegalHolds({ pharmacyId, patientId, consultationId, activeOnly: true }).length > 0;
  }

  addCorrection({ id, pharmacyId, consultationId, patientId = null, note, actor, at }) {
    this.db.prepare(`INSERT INTO correction_log (id, pharmacy_id, consultation_id, patient_id, note, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, pharmacyId, consultationId, patientId, note, actor, at);
    return { id, note, actor, at };
  }

  listCorrections({ pharmacyId, consultationId }) {
    return this.db.prepare(`SELECT * FROM correction_log WHERE pharmacy_id = ? AND consultation_id = ?
      ORDER BY created_at DESC`).all(pharmacyId, consultationId).map((row) => ({
      id: row.id, consultationId: row.consultation_id, patientId: row.patient_id,
      note: row.note, actor: row.actor, at: row.created_at,
    }));
  }

  getRetentionPolicy(pharmacyId) {
    const row = this.db.prepare('SELECT retention_policy_json, updated_at FROM pharmacy_settings WHERE pharmacy_id = ?')
      .get(pharmacyId);
    if (!row?.retention_policy_json) return null;
    try { return JSON.parse(row.retention_policy_json); } catch { return null; }
  }

  setRetentionPolicy({ pharmacyId, policy, at = new Date().toISOString() }) {
    this.db.prepare(`INSERT INTO pharmacy_settings (pharmacy_id, retention_policy_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(pharmacy_id) DO UPDATE SET retention_policy_json = excluded.retention_policy_json,
        updated_at = excluded.updated_at`).run(pharmacyId, JSON.stringify(policy), at);
    return policy;
  }

  getOpeningHours(pharmacyId) {
    const row = this.db.prepare('SELECT opening_hours_json FROM pharmacy_settings WHERE pharmacy_id = ?')
      .get(pharmacyId);
    if (!row?.opening_hours_json) return cloneOpeningHours();
    try { return cloneOpeningHours(JSON.parse(row.opening_hours_json)); } catch { return cloneOpeningHours(); }
  }

  getStoredOpeningHours(pharmacyId) {
    const row = this.db.prepare('SELECT opening_hours_json FROM pharmacy_settings WHERE pharmacy_id = ?')
      .get(pharmacyId);
    if (!row?.opening_hours_json) return null;
    try { return cloneOpeningHours(JSON.parse(row.opening_hours_json)); } catch { return null; }
  }

  setOpeningHours({ pharmacyId, hours, at = new Date().toISOString() }) {
    const saved = cloneOpeningHours(hours);
    this.db.prepare(`INSERT INTO pharmacy_settings (pharmacy_id, opening_hours_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(pharmacy_id) DO UPDATE SET opening_hours_json = excluded.opening_hours_json,
        updated_at = excluded.updated_at`).run(pharmacyId, JSON.stringify(saved), at);
    return saved;
  }

  // Erasure scrub for one tenant-local dossier: answers, notes, documents, vitals, labs and interview
  // text are removed, the case row and its professional review history stay as a tombstone, and the
  // encrypted access log is never touched. Counts are returned for the tombstone entry.
  erasePatientData({ pharmacyId, patientId, at }) {
    return this.tx(() => {
      // The hold is re-read after BEGIN IMMEDIATE: a hold placed between the caller's check and this
      // write must still freeze the dossier. Nothing is mutated when it is active.
      const hold = this.db.prepare(`SELECT 1 FROM legal_holds WHERE pharmacy_id = ? AND released_at IS NULL AND (
          patient_id = ? OR consultation_id IN (SELECT id FROM consultations WHERE pharmacy_id = ? AND patient_id = ?)
        ) LIMIT 1`).get(pharmacyId, patientId, pharmacyId, patientId);
      if (hold) return { ok: false, code: 'legal-hold-active' };
      const cases = this.db.prepare('SELECT id FROM consultations WHERE pharmacy_id = ? AND patient_id = ?')
        .all(pharmacyId, patientId);
      // `erased_at` is a coalesced tombstone: a repeated request keeps the original erasure time.
      const scrub = this.db.prepare(`UPDATE consultations SET public_answers = '{}', private_answers = '{}',
        summary = NULL, transcript_flags = NULL, final_comment = NULL,
        original_public_answers = NULL, original_private_answers = NULL, original_source = NULL,
        baseline_public_answers = NULL, baseline_private_answers = NULL, baseline_captured_at = NULL,
        submitted_public_answers = NULL, submitted_private_answers = NULL,
        clinical_meta_json = NULL, contact_attempts_json = NULL,
        ramq_normalized = NULL, ramq_lookup_tag = NULL, erased_at = COALESCE(erased_at, ?), updated_at = ?
        WHERE id = ? AND pharmacy_id = ?`);
      const counts = {
        cases: 0, notes: 0, documents: 0, vitals: 0, labs: 0, messages: 0, amendments: 0,
        followUps: 0, invitations: 0, invitationSessions: 0,
      };
      for (const row of cases) {
        scrub.run(at, at, row.id, pharmacyId);
        counts.cases += 1;
        counts.notes += Number(this.db.prepare('DELETE FROM consultation_notes WHERE consultation_id = ? AND pharmacy_id = ?')
          .run(row.id, pharmacyId).changes);
        counts.documents += Number(this.db.prepare('DELETE FROM consultation_documents WHERE consultation_id = ? AND pharmacy_id = ?')
          .run(row.id, pharmacyId).changes);
        counts.vitals += Number(this.db.prepare('DELETE FROM consultation_vitals WHERE consultation_id = ? AND pharmacy_id = ?')
          .run(row.id, pharmacyId).changes);
        counts.labs += Number(this.db.prepare('DELETE FROM consultation_labs WHERE consultation_id = ? AND pharmacy_id = ?')
          .run(row.id, pharmacyId).changes);
        counts.messages += Number(this.db.prepare('DELETE FROM consultation_messages WHERE consultation_id = ?')
          .run(row.id).changes);
        counts.amendments += Number(this.db.prepare('DELETE FROM consultation_amendments WHERE consultation_id = ? AND pharmacy_id = ?')
          .run(row.id, pharmacyId).changes);
        // Follow-ups stay as work items, but any free-text note or patient identity is scrubbed.
        counts.followUps += Number(this.db.prepare(`UPDATE consultation_follow_ups SET note = NULL,
          rx_number = NULL, rx_ref = NULL, act_type = NULL, initials = NULL,
          patient_first_name = NULL, patient_last_name = NULL, patient_phone = NULL, patient_ramq = NULL
          WHERE consultation_id = ? AND pharmacy_id = ?
            AND (note IS NOT NULL OR patient_first_name IS NOT NULL OR patient_last_name IS NOT NULL
              OR patient_phone IS NOT NULL OR patient_ramq IS NOT NULL)`).run(row.id, pharmacyId).changes);
        // Any still-usable QR capability on an erased case is revoked: the form must not reopen it.
        counts.invitations += Number(this.db.prepare(`UPDATE consultation_invitations SET revoked_at = ?
          WHERE consultation_id = ? AND pharmacy_id = ? AND revoked_at IS NULL`).run(at, row.id, pharmacyId).changes);
        counts.invitationSessions += Number(this.db.prepare(`UPDATE invitation_sessions SET ended_at = ?
          WHERE consultation_id = ? AND pharmacy_id = ? AND ended_at IS NULL`).run(at, row.id, pharmacyId).changes);
      }
      // The dossier id itself is kept (an opaque tombstone): the access log and review history still
      // name the case, and nothing is re-linked to another patient by a scrubbed RAMQ.
      return { ok: true, erased: counts, erasedAt: at };
    });
  }


  // ---- notifications ----
  addNotification(notification) {
    const result = this.db.prepare(`INSERT INTO notifications
      (audience, pharmacy_id, consultation_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
      notification.audience, notification.pharmacyId, notification.consultationId,
      notification.kind, JSON.stringify(notification.payload ?? {}), notification.createdAt,
    );
    return Number(result.lastInsertRowid);
  }

  countUnreadNotifications(pharmacyId) {
    return Number(this.db.prepare(`SELECT COUNT(*) AS n FROM notifications
      WHERE pharmacy_id = ? AND audience = 'staff' AND read_at IS NULL`).get(pharmacyId).n);
  }

  listNotifications(pharmacyId, limit = 50) {
    return this.db.prepare(`SELECT id, consultation_id, kind, payload_json, created_at, read_at
      FROM notifications WHERE pharmacy_id = ? AND audience = 'staff' ORDER BY id DESC LIMIT ?`).all(pharmacyId, limit).map((row) => ({
      id: row.id, consultationId: row.consultation_id, kind: row.kind,
      payload: JSON.parse(row.payload_json), createdAt: row.created_at, readAt: row.read_at,
    }));
  }

  // Staff only: the patient's row for the same booking belongs to the patient's badge and must
  // survive a staff "mark read". A consultation id acknowledges only that case, so opening one
  // folder cannot clear a colleague's new request.
  markNotificationsRead(pharmacyId, at, consultationId = null) {
    if (consultationId) {
      return this.db.prepare(`UPDATE notifications SET read_at = ? WHERE pharmacy_id = ?
        AND audience = 'staff' AND consultation_id = ? AND read_at IS NULL`)
        .run(at, pharmacyId, String(consultationId)).changes;
    }
    return this.db.prepare(`UPDATE notifications SET read_at = ? WHERE pharmacy_id = ?
      AND audience = 'staff' AND read_at IS NULL`).run(at, pharmacyId).changes;
  }

  // Which cases of this tenant have at least one unread staff notification. One query per worklist
  // read, so a queue row can show an honest unread badge without a per-row query.
  unreadConsultationIds(pharmacyId) {
    return this.db.prepare(`SELECT DISTINCT consultation_id FROM notifications
      WHERE pharmacy_id = ? AND audience = 'staff' AND read_at IS NULL`).all(pharmacyId)
      .map((row) => row.consultation_id);
  }

  // Patient notifications are keyed by the consultation's account; the table keeps one shape and
  // never needs the patient id in a dedicated column.
  countUnreadPatientNotifications(accountId) {
    return Number(this.db.prepare(`SELECT COUNT(*) AS n FROM notifications n
      JOIN consultations c ON c.id = n.consultation_id
      WHERE n.audience = 'patient' AND n.read_at IS NULL AND c.account_id = ?`).get(accountId).n);
  }

  listPatientNotifications(accountId, limit = 20) {
    return this.db.prepare(`SELECT n.id, n.consultation_id, n.kind, n.payload_json, n.created_at, n.read_at
      FROM notifications n JOIN consultations c ON c.id = n.consultation_id
      WHERE n.audience = 'patient' AND c.account_id = ?
      ORDER BY n.id DESC LIMIT ?`).all(accountId, limit).map((row) => ({
      id: row.id, consultationId: row.consultation_id, kind: row.kind,
      payload: JSON.parse(row.payload_json), createdAt: row.created_at, readAt: row.read_at,
    }));
  }

  markPatientNotificationsRead(accountId, at) {
    return this.db.prepare(`UPDATE notifications SET read_at = ? WHERE audience = 'patient'
      AND read_at IS NULL AND consultation_id IN (SELECT id FROM consultations WHERE account_id = ?)`)
      .run(at, accountId).changes;
  }

  // ---- calendar blocks ----
  insertBlock(block) {    this.db.prepare(`INSERT INTO calendar_blocks
      (id, pharmacy_id, starts_at, state, consultation_id, hold_expires_at, created_by, created_at, updated_at, revision)
      VALUES (?, ?, ?, 'open', NULL, NULL, ?, ?, ?, 0)`).run(
      block.id, block.pharmacyId, block.startsAt, block.createdBy, block.createdAt, block.updatedAt,
    );
  }

  getBlock(id) {
    return blockRow(this.db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(String(id ?? '')));
  }

  getBlockForPharmacy(pharmacyId, id) {
    return blockRow(this.db.prepare('SELECT * FROM calendar_blocks WHERE pharmacy_id = ? AND id = ?')
      .get(String(pharmacyId ?? ''), String(id ?? '')));
  }

  getLiveBlockAt(pharmacyId, startsAt) {
    return blockRow(this.db.prepare(`SELECT * FROM calendar_blocks
      WHERE pharmacy_id = ? AND starts_at = ? AND state <> 'cancelled'`)
      .get(String(pharmacyId ?? ''), Number(startsAt)));
  }

  listBlocks(pharmacyId, { from, to } = {}) {
    return this.db.prepare(`SELECT * FROM calendar_blocks WHERE pharmacy_id = ? AND state <> 'cancelled'
      AND starts_at >= ? AND starts_at <= ? ORDER BY starts_at`).all(pharmacyId, from, to).map(blockRow);
  }

  // The public-facing shape only: a window id and its start. No patient, staff or booking identity.
  listOpenBlocks(pharmacyId, fromMs, limit = 48) {
    return this.db.prepare(`SELECT id, starts_at FROM calendar_blocks
      WHERE pharmacy_id = ? AND state = 'open' AND starts_at > ? ORDER BY starts_at LIMIT ?`)
      .all(pharmacyId, fromMs, limit)
      .map((row) => ({ id: row.id, startsAt: Number(row.starts_at) }));
  }

  // Booked appointments + pending scheduled follow-ups per Toronto day, for the staff month
  // calendar. Cancelled windows are excluded and follow-ups with a booked block are counted once.
  listMonthBlockCounts(pharmacyId, startMs, endMs) {
    const rows = this.db.prepare(`SELECT starts_at, follow_up_id FROM calendar_blocks
      WHERE pharmacy_id = ? AND state = 'booked' AND starts_at >= ? AND starts_at <= ?`)
      .all(pharmacyId, startMs, endMs);
    const counts = new Map();
    const bookedFollowUpIds = new Set();
    for (const row of rows) {
      const day = torontoDay(Number(row.starts_at));
      counts.set(day, (counts.get(day) ?? 0) + 1);
      if (row.follow_up_id) bookedFollowUpIds.add(row.follow_up_id);
    }
    const minDay = torontoDay(startMs);
    const maxDay = torontoDay(endMs);
    const followUps = this.db.prepare(`SELECT id, due_on FROM consultation_follow_ups
      WHERE pharmacy_id = ? AND status = 'pending' AND due_on IS NOT NULL AND due_on >= ? AND due_on <= ?`)
      .all(pharmacyId, minDay, maxDay);
    for (const item of followUps) {
      if (bookedFollowUpIds.has(item.id)) continue;
      counts.set(item.due_on, (counts.get(item.due_on) ?? 0) + 1);
    }
    return [...counts.entries()].map(([day, count]) => ({ day, count })).sort((a, b) => a.day.localeCompare(b.day));
  }

  // One atomic claim of a still-open, still-future window. The conditional update is the guard: the
  // loser of a race changes no row and is told the window is gone, never double-booked.
  bookOpenBlock({ pharmacyId, blockId, consultationId, at, nowMs }) {
    const current = Number.isSafeInteger(nowMs) ? nowMs : Date.parse(at);
    if (!Number.isFinite(current)) return false;
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'booked', consultation_id = ?,
      hold_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND state = 'open' AND starts_at > ?`)
      .run(consultationId, at, String(blockId ?? ''), pharmacyId, current).changes === 1;
  }

  // Lazy hold expiry: the only mechanism, there is no sweep timer. Called on every calendar read
  // and inside every booking transaction, so an expired hold is never observed as a live one.
  // shortcut: lazy hold expiry, upgrade to a scheduled sweep if hold churn ever matters.
  releaseExpiredHolds(nowMs) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'open', consultation_id = NULL,
      hold_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE state = 'held' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?`)
      .run(new Date(nowMs).toISOString(), nowMs).changes;
  }

  holdBlock({ id, pharmacyId, consultationId, holdExpiresAt, at }) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'held', consultation_id = ?,
      hold_expires_at = ?, revision = revision + 1, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND state = 'open'`)
      .run(consultationId, holdExpiresAt, at, id, pharmacyId).changes === 1;
  }

  bookBlock({ id, pharmacyId, consultationId, at }) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'booked', hold_expires_at = NULL,
      revision = revision + 1, updated_at = ? WHERE id = ? AND pharmacy_id = ?
      AND state = 'held' AND consultation_id = ?`)
      .run(at, id, pharmacyId, consultationId).changes === 1;
  }

  // A move books a different open window in one step; the old row is released first in the same
  // transaction, so the partial unique index never sees two bookings.
  assignBlock({ id, pharmacyId, consultationId, at }) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'booked', consultation_id = ?,
      hold_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND state = 'open'`)
      .run(consultationId, at, id, pharmacyId).changes === 1;
  }

  releaseBlock({ id, pharmacyId, at }) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'open', consultation_id = NULL, follow_up_id = NULL,
      hold_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND state IN ('held','booked')`)
      .run(at, id, pharmacyId).changes === 1;
  }

  // One live hold per consultation: picking another window releases the previous one instead of
  // leaving two windows blocked for the same patient for ten minutes.
  releaseHeldBlocks({ consultationId, keepId, at }) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'open', consultation_id = NULL,
      hold_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE state = 'held' AND consultation_id = ? AND id <> ?`)
      .run(at, consultationId, keepId).changes;
  }

  cancelBlock({ id, pharmacyId, at }) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'cancelled', consultation_id = NULL,
      hold_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND state IN ('open','held')`)
      .run(at, id, pharmacyId).changes === 1;
  }

  bookedBlockForConsultation(consultationId) {
    return blockRow(this.db.prepare(`SELECT * FROM calendar_blocks WHERE consultation_id = ? AND state = 'booked'`)
      .get(String(consultationId ?? '')));
  }

  // A follow-up appointment is a staff booking of an open window, with the same one-booking
  // guarantees as a consultation booking (partial unique indexes on both targets).
  assignBlockToFollowUp({ id, pharmacyId, followUpId, at }) {
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'booked', follow_up_id = ?, consultation_id = NULL,
      hold_expires_at = NULL, revision = revision + 1, updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND state = 'open'`)
      .run(followUpId, at, id, pharmacyId).changes === 1;
  }

  bookedBlockForFollowUp(followUpId) {
    return blockRow(this.db.prepare(`SELECT * FROM calendar_blocks WHERE follow_up_id = ? AND state = 'booked'`)
      .get(String(followUpId ?? '')));
  }

  // Consultation side of a booking. Guarded transitions, so a completed or cancelled consultation
  // can never be booked or moved and the block update in the same transaction is rolled back.
  bookConsultation({ id, accountId, pharmacyId, at }) {
    return this.db.prepare(`UPDATE consultations SET status = 'booked', updated_at = ?
      WHERE id = ? AND account_id = ? AND pharmacy_id = ? AND status = 'submitted'`)
      .run(at, id, accountId, pharmacyId).changes === 1;
  }

  reopenConsultation({ id, pharmacyId, at }) {
    return this.db.prepare(`UPDATE consultations SET status = 'submitted', updated_at = ?
      WHERE id = ? AND pharmacy_id = ? AND status = 'booked'`)
      .run(at, id, pharmacyId).changes === 1;
  }

  // ---- pharmacy-scoped backup ----
  // Auth tables, patient sessions, other tenants and service secrets are never part of this scope.
  exportPharmacyScope(pharmacyId) {
    const plain = (row) => (row ? { ...row } : row);
    // The backup envelope has its own AES-256-GCM key, so the rows inside it are plaintext: a backup
    // stays restorable after the at-rest key is rotated, and the file itself never holds ciphertext the
    // pharmacy cannot read back.
    const decodeFields = (row, fields) => {
      const copy = { ...row };
      for (const field of fields) {
        if (copy[field] !== null && copy[field] !== undefined) copy[field] = this.#decode(copy[field]);
      }
      return copy;
    };
    const consultations = this.db.prepare(`SELECT id, account_id, pharmacy_id, status, locale, revision,
      public_answers, private_answers, summary, submission_id, submission_hash, transcript_flags,
      created_at, updated_at, submitted_at, completed_at, follow_up, kind, form_version,
      final_comment, hidden_at, original_public_answers, original_private_answers, original_source,
      baseline_public_answers, baseline_private_answers, baseline_captured_at,
      submitted_public_answers, submitted_private_answers, intake_case_id, channel, urgency,
      workflow_steps_json, consent_json, clinical_meta_json, patient_id, assisted_by, assisted_at,
      assigned_to, assigned_at, closure_kind, contact_attempts_json, ramq_normalized,
      ramq_lookup_tag, erased_at
      FROM consultations WHERE pharmacy_id = ? ORDER BY created_at`).all(pharmacyId)
      .map((row) => decodeFields(row, [
        'public_answers', 'private_answers', 'original_public_answers', 'original_private_answers',
        'baseline_public_answers', 'baseline_private_answers', 'submitted_public_answers',
        'submitted_private_answers', 'clinical_meta_json', 'contact_attempts_json',
      ]));
    const messages = this.db.prepare(`SELECT m.consultation_id, m.role, m.locale, m.content, m.created_at
      FROM consultation_messages m JOIN consultations c ON c.id = m.consultation_id
      WHERE c.pharmacy_id = ? ORDER BY m.id`).all(pharmacyId).map(plain);
    const notes = this.db.prepare(`SELECT consultation_id, staff_user, pharmacy_id, body, created_at
      FROM consultation_notes WHERE pharmacy_id = ? ORDER BY id`).all(pharmacyId)
      .map((row) => decodeFields(row, ['body']));
    const notifications = this.db.prepare(`SELECT audience, pharmacy_id, consultation_id, kind, payload_json,
      created_at, read_at FROM notifications WHERE pharmacy_id = ? ORDER BY id`).all(pharmacyId).map(plain);
    const blocks = this.db.prepare(`SELECT id, pharmacy_id, starts_at, state, consultation_id, follow_up_id,
      hold_expires_at, created_by, created_at, updated_at, revision
      FROM calendar_blocks WHERE pharmacy_id = ? ORDER BY starts_at`).all(pharmacyId).map(plain);
    const labs = this.db.prepare(`SELECT id, consultation_id, pharmacy_id, analyte, value, unit, collected_on,
      reference_range, source, availability, note, actor, created_at
      FROM consultation_labs WHERE pharmacy_id = ? ORDER BY created_at, id`).all(pharmacyId).map(plain);
    const reviews = this.db.prepare(`SELECT id, consultation_id, pharmacy_id, reviewer, role, digest,
      digest_version, revision, created_at, superseded_at, superseded_reason
      FROM consultation_reviews WHERE pharmacy_id = ? ORDER BY created_at, id`).all(pharmacyId).map(plain);
    const followUps = this.db.prepare(`SELECT id, consultation_id, pharmacy_id, status, due_on, priority, note,
      revision, created_by, created_at, updated_at, completed_at, cancelled_at, legacy,
      rx_number, rx_ref, act_type, interval_days, planned_count, occurrence_index, initials,
      patient_first_name, patient_last_name, patient_phone, patient_ramq, urgency, scheduled_at
      FROM consultation_follow_ups WHERE pharmacy_id = ? ORDER BY created_at, id`).all(pharmacyId)
      .map((row) => decodeFields(row, ['patient_first_name', 'patient_last_name', 'patient_phone', 'patient_ramq']));
    const amendments = this.db.prepare(`SELECT id, consultation_id, pharmacy_id, actor, base_revision,
      resulting_revision, operation_id, binding_hash, public_answers, private_answers, comment, created_at
      FROM consultation_amendments WHERE pharmacy_id = ? ORDER BY created_at, rowid`).all(pharmacyId)
      .map((row) => decodeFields(row, ['public_answers', 'private_answers']));
    // Same order as `listVitals`: the digest is canonicalised by id below, but a backup must still
    // reproduce the rows a reader sees, so the two queries never disagree.
    const vitals = this.db.prepare(`SELECT id, consultation_id, pharmacy_id, kind, measured_on, sbp, dbp,
      pulse, glycemia, note, actor, created_at FROM consultation_vitals WHERE pharmacy_id = ?
      ORDER BY measured_on DESC, created_at DESC, id DESC`).all(pharmacyId).map(plain);
    const documents = this.db.prepare(`SELECT id, consultation_id, pharmacy_id, filename, mime_type,
      size_bytes, context_note, data_base64, actor, created_at FROM consultation_documents
      WHERE pharmacy_id = ? ORDER BY created_at, id`).all(pharmacyId)
      .map((row) => decodeFields(row, ['data_base64']));
    // Staff authentication is pharmacy-local state, not a central account. It is backed up encrypted
    // so a restore returns the same login authority (hashes only) without any platform escrow.
    const staff = {
      credentials: this.db.prepare(`SELECT username, password_hash, role, disabled_at, session_epoch, updated_at
        FROM staff_credentials WHERE pharmacy_id = ? ORDER BY username`).all(pharmacyId).map((row) => ({
        username: row.username, password_hash: row.password_hash, role: row.role,
        disabled_at: row.disabled_at, session_epoch: Number(row.session_epoch), updated_at: row.updated_at,
      })),
      recovery: (() => {
        const row = this.db.prepare('SELECT credential_hash, created_at, used_at FROM staff_recovery WHERE pharmacy_id = ?')
          .get(pharmacyId);
        return row ? { credential_hash: row.credential_hash, created_at: row.created_at, used_at: row.used_at } : null;
      })(),
    };
    // Legal holds and correction annotations travel with the backup: a restore must not silently drop a
    // hold that blocks erasure. An older backup without them leaves the current rows untouched.
    const legalHolds = this.db.prepare(`SELECT id, pharmacy_id, consultation_id, patient_id, reason,
      placed_by, placed_at, released_at, released_by FROM legal_holds WHERE pharmacy_id = ? ORDER BY placed_at`)
      .all(pharmacyId).map((row) => ({
        id: row.id, pharmacy_id: row.pharmacy_id, consultation_id: row.consultation_id,
        patient_id: row.patient_id, reason: row.reason, placed_by: row.placed_by,
        placed_at: row.placed_at, released_at: row.released_at, released_by: row.released_by,
      }));
    const corrections = this.db.prepare(`SELECT id, pharmacy_id, consultation_id, patient_id, note, actor, created_at
      FROM correction_log WHERE pharmacy_id = ? ORDER BY created_at`).all(pharmacyId).map((row) => ({
      id: row.id, pharmacy_id: row.pharmacy_id, consultation_id: row.consultation_id,
      patient_id: row.patient_id, note: row.note, actor: row.actor, created_at: row.created_at,
    }));
    // The access log is part of this pharmacy's encrypted backup; the chain is re-verified on restore.
    const clinicalAudit = this.db.prepare(`SELECT seq, id, at, pharmacy_id, actor, actor_role, action,
      object_type, object_id, patient_id, purpose, outcome, prev_hash, entry_hash
      FROM clinical_access_audit WHERE pharmacy_id = ? ORDER BY seq`).all(pharmacyId).map(auditEntryRow);
    const openingHours = this.getStoredOpeningHours(pharmacyId);
    return {
      consultations, messages, notes, notifications, blocks, labs, reviews, followUps, amendments,
      vitals, documents, staff, clinicalAudit, legalHolds, corrections,
      ...(openingHours ? { openingHours } : {}),
    };
  }

  // Restore replaces one pharmacy's operational rows inside one transaction. Foreign keys are
  // suspended for that transaction because the backup deliberately omits patient auth rows; the
  // previous value is restored in `finally` even when the transaction is refused.
  restorePharmacyScope(pharmacyId, data) {
    const lists = {
      labs: Array.isArray(data.labs) ? data.labs : [],
      reviews: Array.isArray(data.reviews) ? data.reviews : [],
      followUps: Array.isArray(data.followUps) ? data.followUps : [],
      amendments: Array.isArray(data.amendments) ? data.amendments : [],
      vitals: Array.isArray(data.vitals) ? data.vitals : [],
      documents: Array.isArray(data.documents) ? data.documents : [],
    };
    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      return this.tx(() => {
        this.db.prepare(`DELETE FROM consultation_messages WHERE consultation_id IN
          (SELECT id FROM consultations WHERE pharmacy_id = ?)`).run(pharmacyId);
        this.db.prepare(`DELETE FROM consultation_save_operations WHERE consultation_id IN
          (SELECT id FROM consultations WHERE pharmacy_id = ?)`).run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_notes WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM notifications WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM calendar_blocks WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_labs WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_vitals WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_documents WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_reviews WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_amendments WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_follow_ups WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM invitation_sessions WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultation_invitations WHERE pharmacy_id = ?').run(pharmacyId);
        this.db.prepare('DELETE FROM consultations WHERE pharmacy_id = ?').run(pharmacyId);
        // Auth is restored only when the backup carries it; an older backup without this block leaves
        // the pharmacy's current local accounts untouched instead of silently deleting login access.
        if (data.staff && Array.isArray(data.staff.credentials)) {
          this.db.prepare('DELETE FROM staff_credentials WHERE pharmacy_id = ?').run(pharmacyId);
          // A pending reset code from before the restore must not outlive it, and every restored
          // session epoch is raised so a cookie signed before the backup cannot be revived.
          this.db.prepare('DELETE FROM staff_password_resets WHERE pharmacy_id = ?').run(pharmacyId);
          const insertStaff = this.db.prepare(`INSERT INTO staff_credentials
            (pharmacy_id, username, password_hash, role, disabled_at, session_epoch, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`);
          for (const row of data.staff.credentials) {
            insertStaff.run(pharmacyId, row.username, row.password_hash ?? null, row.role ?? null,
              row.disabled_at ?? null, row.session_epoch + 1, row.updated_at);
          }
          if (data.staff.recovery) {
            // A restore forces recovery rotation: the restored hash is kept for audit but marked used, so
            // a credential that was consumed after the backup was taken cannot be replayed by restoring it.
            this.db.prepare(`INSERT INTO staff_recovery (pharmacy_id, credential_hash, created_at, used_at)
              VALUES (?, ?, ?, ?) ON CONFLICT(pharmacy_id) DO UPDATE SET
                credential_hash = excluded.credential_hash, created_at = excluded.created_at, used_at = excluded.used_at`)
              .run(pharmacyId, data.staff.recovery.credential_hash, data.staff.recovery.created_at,
                new Date().toISOString());
          }
        }
        const insertConsultation = this.db.prepare(`INSERT INTO consultations
          (id, account_id, pharmacy_id, status, locale, revision, public_answers, private_answers, summary,
           submission_id, submission_hash, transcript_flags, created_at, updated_at, submitted_at,
           completed_at, follow_up, kind, form_version, final_comment, hidden_at,
           original_public_answers, original_private_answers, original_source,
           baseline_public_answers, baseline_private_answers, baseline_captured_at,
           submitted_public_answers, submitted_private_answers, intake_case_id,
           channel, urgency, workflow_steps_json, consent_json, clinical_meta_json, patient_id, assisted_by, assisted_at,
           assigned_to, assigned_at, closure_kind, contact_attempts_json,
           ramq_normalized, ramq_lookup_tag, erased_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of data.consultations) {
          // The lookup value is rebuilt for THIS database: the keyed tag is recomputed from the plaintext
          // private layer inside the encrypted envelope, so a rotated at-rest key still links dossiers.
          let ramq = null;
          try { ramq = normalizeRamq(JSON.parse(row.private_answers ?? '{}')?.ramq); } catch { ramq = null; }
          const ramqTag = this.#ramqTag(ramq);
          insertConsultation.run(row.id, row.account_id, row.pharmacy_id, row.status, row.locale, row.revision,
            this.#recode(row.public_answers), this.#recode(row.private_answers), row.summary,
            row.submission_id, row.submission_hash,
            row.transcript_flags, row.created_at, row.updated_at, row.submitted_at, row.completed_at,
            row.follow_up, row.kind ?? 'consultation', row.form_version ?? 'consultation-v1',
            row.final_comment ?? null, row.hidden_at ?? null,
            this.#recode(row.original_public_answers ?? null), this.#recode(row.original_private_answers ?? null),
            row.original_source ?? null, this.#recode(row.baseline_public_answers ?? null),
            this.#recode(row.baseline_private_answers ?? null), row.baseline_captured_at ?? null,
            this.#recode(row.submitted_public_answers ?? null), this.#recode(row.submitted_private_answers ?? null),
            row.intake_case_id ?? null, row.channel ?? 'web', row.urgency ?? 'non-urgent',
            row.workflow_steps_json ?? null, row.consent_json ?? null,
            this.#recode(row.clinical_meta_json ?? null), row.patient_id ?? `p_${row.id}`,
            row.assisted_by ?? null, row.assisted_at ?? null,
            row.assigned_to ?? null, row.assigned_at ?? null, row.closure_kind ?? null,
            this.#recode(row.contact_attempts_json ?? null),
            this.codec ? null : (ramq ?? row.ramq_normalized ?? null), ramqTag,
            row.erased_at ?? null);
        }
        const insertMessage = this.db.prepare(`INSERT INTO consultation_messages
          (consultation_id, role, locale, content, created_at) VALUES (?, ?, ?, ?, ?)`);
        for (const row of data.messages) {
          insertMessage.run(row.consultation_id, row.role, row.locale, row.content, row.created_at);
        }
        const insertNote = this.db.prepare(`INSERT INTO consultation_notes
          (consultation_id, staff_user, pharmacy_id, body, created_at) VALUES (?, ?, ?, ?, ?)`);
        for (const row of data.notes) {
          insertNote.run(row.consultation_id, row.staff_user, row.pharmacy_id, this.#recode(row.body), row.created_at);
        }
        const insertNotification = this.db.prepare(`INSERT INTO notifications
          (audience, pharmacy_id, consultation_id, kind, payload_json, created_at, read_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`);
        for (const row of data.notifications) {
          insertNotification.run(row.audience, row.pharmacy_id, row.consultation_id, row.kind,
            row.payload_json, row.created_at, row.read_at);
        }
        const insertBlock = this.db.prepare(`INSERT INTO calendar_blocks
          (id, pharmacy_id, starts_at, state, consultation_id, follow_up_id, hold_expires_at, created_by,
           created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of data.blocks) {
          insertBlock.run(row.id, row.pharmacy_id, row.starts_at, row.state, row.consultation_id,
            row.follow_up_id ?? null, row.hold_expires_at, row.created_by, row.created_at, row.updated_at,
            row.revision);
        }
        const insertLab = this.db.prepare(`INSERT INTO consultation_labs
          (id, consultation_id, pharmacy_id, analyte, value, unit, collected_on, reference_range, source,
           availability, note, actor, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of lists.labs) {
          insertLab.run(row.id, row.consultation_id, row.pharmacy_id, row.analyte, row.value ?? null,
            row.unit ?? null, row.collected_on ?? null, row.reference_range ?? null, row.source,
            row.availability, row.note ?? null, row.actor, row.created_at);
        }
        const insertReview = this.db.prepare(`INSERT INTO consultation_reviews
          (id, consultation_id, pharmacy_id, reviewer, role, digest, digest_version, revision, created_at,
           superseded_at, superseded_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of lists.reviews) {
          insertReview.run(row.id, row.consultation_id, row.pharmacy_id, row.reviewer, row.role,
            row.digest, row.digest_version ?? 1, row.revision, row.created_at, row.superseded_at ?? null,
            row.superseded_reason ?? null);
        }
        const insertFollowUp = this.db.prepare(`INSERT INTO consultation_follow_ups
          (id, consultation_id, pharmacy_id, status, due_on, priority, note, revision, created_by,
           created_at, updated_at, completed_at, cancelled_at, legacy,
           rx_number, rx_ref, act_type, interval_days, planned_count, occurrence_index, initials,
           patient_first_name, patient_last_name, patient_phone, patient_ramq, urgency, scheduled_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of lists.followUps) {
          insertFollowUp.run(row.id, row.consultation_id, row.pharmacy_id, row.status, row.due_on ?? null,
            row.priority ?? 2, row.note ?? null, row.revision ?? 0, row.created_by, row.created_at,
            row.updated_at, row.completed_at ?? null, row.cancelled_at ?? null, row.legacy ? 1 : 0,
            row.rx_number ?? null, row.rx_ref ?? null, row.act_type ?? null,
            row.interval_days ?? null, row.planned_count ?? null, row.occurrence_index ?? null,
            row.initials ?? null,
            this.#recode(row.patient_first_name ?? null), this.#recode(row.patient_last_name ?? null),
            this.#recode(row.patient_phone ?? null), this.#recode(row.patient_ramq ?? null),
            row.urgency ?? 'non-urgent', row.scheduled_at ?? null);
        }
        const insertAmendment = this.db.prepare(`INSERT INTO consultation_amendments
          (id, consultation_id, pharmacy_id, actor, base_revision, resulting_revision, operation_id,
           binding_hash, public_answers, private_answers, comment, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of lists.amendments) {
          insertAmendment.run(row.id, row.consultation_id, row.pharmacy_id, row.actor,
            row.base_revision, row.resulting_revision, row.operation_id, row.binding_hash,
            this.#recode(row.public_answers), this.#recode(row.private_answers), row.comment ?? null,
            row.created_at);
        }
        const insertVital = this.db.prepare(`INSERT INTO consultation_vitals
          (id, consultation_id, pharmacy_id, kind, measured_on, sbp, dbp, pulse, glycemia, note, actor,
           created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of lists.vitals) {
          insertVital.run(row.id, row.consultation_id, row.pharmacy_id, row.kind, row.measured_on,
            row.sbp ?? null, row.dbp ?? null, row.pulse ?? null, row.glycemia ?? null, row.note ?? null,
            row.actor, row.created_at);
        }
        const insertDocument = this.db.prepare(`INSERT INTO consultation_documents
          (id, consultation_id, pharmacy_id, filename, mime_type, size_bytes, context_note, data_base64,
           actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of lists.documents) {
          insertDocument.run(row.id, row.consultation_id, row.pharmacy_id, row.filename, row.mime_type,
            row.size_bytes, row.context_note ?? null, this.#recode(row.data_base64), row.actor, row.created_at);
        }
        if (Array.isArray(data.legalHolds)) {
          this.db.prepare('DELETE FROM legal_holds WHERE pharmacy_id = ?').run(pharmacyId);
          const insertHold = this.db.prepare(`INSERT INTO legal_holds
            (id, pharmacy_id, consultation_id, patient_id, reason, placed_by, placed_at, released_at, released_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
          for (const row of data.legalHolds) {
            insertHold.run(row.id, pharmacyId, row.consultation_id ?? null, row.patient_id ?? null,
              row.reason, row.placed_by, row.placed_at, row.released_at ?? null, row.released_by ?? null);
          }
        }
        if (Array.isArray(data.corrections)) {
          this.db.prepare('DELETE FROM correction_log WHERE pharmacy_id = ?').run(pharmacyId);
          const insertCorrection = this.db.prepare(`INSERT INTO correction_log
            (id, pharmacy_id, consultation_id, patient_id, note, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
          for (const row of data.corrections) {
            insertCorrection.run(row.id, pharmacyId, row.consultation_id, row.patient_id ?? null,
              row.note, row.actor, row.created_at);
          }
        }
        // The audit chain is restored verbatim once its integrity has been verified by the caller; an
        // older backup without this block leaves the pharmacy's current access log untouched.
        if (Array.isArray(data.clinicalAudit)) {
          this.db.prepare('DELETE FROM clinical_access_audit WHERE pharmacy_id = ?').run(pharmacyId);
          const insertAudit = this.db.prepare(`INSERT INTO clinical_access_audit
            (seq, id, at, pharmacy_id, actor, actor_role, action, object_type, object_id, patient_id,
             purpose, outcome, prev_hash, entry_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
          for (const row of data.clinicalAudit) {
            insertAudit.run(row.seq, row.id, row.at, pharmacyId, row.actor ?? null, row.actorRole ?? null,
              row.action, row.objectType, row.objectId ?? null, row.patientId ?? null,
              row.purpose ?? null, row.outcome, row.prevHash, row.entryHash);
          }
        }
        if (data.openingHours !== undefined && data.openingHours !== null) {
          this.setOpeningHours({ pharmacyId, hours: data.openingHours, at: new Date().toISOString() });
        }
        return {
          consultations: data.consultations.length, messages: data.messages.length,
          notes: data.notes.length, notifications: data.notifications.length, blocks: data.blocks.length,
          labs: lists.labs.length, reviews: lists.reviews.length, followUps: lists.followUps.length,
          amendments: lists.amendments.length, vitals: lists.vitals.length,
          documents: lists.documents.length,
          clinicalAudit: Array.isArray(data.clinicalAudit) ? data.clinicalAudit.length : 0,
          legalHolds: Array.isArray(data.legalHolds) ? data.legalHolds.length : 0,
          corrections: Array.isArray(data.corrections) ? data.corrections.length : 0,
        };
      });
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
  }
}
