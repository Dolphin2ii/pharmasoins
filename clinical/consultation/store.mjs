// Additive store for the synthetic consultation module. It opens its own SQLite connection to the
// same file as the collecte store, so both modules share one persistent test database without
// sharing an open handle. Tables are created idempotently and `PRAGMA user_version` is raised to 5.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 5;
// A callback window is 30 minutes. Derived, never stored: `ends_at = starts_at + SLOT_MS`.
export const SLOT_MS = 30 * 60 * 1000;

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
  follow_up INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS consultations_account ON consultations(account_id);
CREATE INDEX IF NOT EXISTS consultations_pharmacy ON consultations(pharmacy_id, status);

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
`;

export const SYNTHETIC_PHARMACIES = [
  { id: 'pharmacie-test-synthetique', name: 'Pharmacie de test — données fictives' },
  { id: 'pharmacie-synthetique-alpha', name: 'Pharmacie synthétique Alpha' },
  { id: 'pharmacie-synthetique-beta', name: 'Pharmacie synthétique Bêta' },
];

const accountRow = (row) => row && {
  id: row.id,
  emailNormalized: row.email_normalized,
  passwordHash: row.password_hash,
  locale: row.locale,
  createdAt: row.created_at,
  verifiedAt: row.verified_at,
  disabledAt: row.disabled_at,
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

const consultationRow = (row) => row && {
  id: row.id,
  accountId: row.account_id,
  pharmacyId: row.pharmacy_id,
  status: row.status,
  locale: row.locale,
  revision: row.revision,
  publicAnswers: JSON.parse(row.public_answers),
  privateAnswers: JSON.parse(row.private_answers),
  summary: row.summary ? JSON.parse(row.summary) : null,
  submissionId: row.submission_id,
  submissionHash: row.submission_hash,
  transcriptFlags: row.transcript_flags ? JSON.parse(row.transcript_flags) : { redFlags: [], requestedHuman: false },
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  submittedAt: row.submitted_at,
  completedAt: row.completed_at,
  followUp: row.follow_up === 1,
};

const blockRow = (row) => row && {
  id: row.id,
  pharmacyId: row.pharmacy_id,
  startsAt: Number(row.starts_at),
  endsAt: Number(row.starts_at) + SLOT_MS,
  state: row.state,
  consultationId: row.consultation_id,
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

export class ConsultationStore {
  constructor(filename) {
    if (typeof filename !== 'string' || !filename) throw new Error('Store path required');
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filename);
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
    const at = new Date().toISOString();
    for (const pharmacy of SYNTHETIC_PHARMACIES) {
      this.db.prepare('INSERT OR IGNORE INTO pharmacies (id, name, connected, synthetic, created_at) VALUES (?, ?, 1, 1, ?)')
        .run(pharmacy.id, pharmacy.name, at);
    }
    // Monotonic: only raise the version, never downgrade a database opened by a newer module.
    if (Number(this.db.prepare('PRAGMA user_version').get().user_version) < SCHEMA_VERSION) {
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    }
    if (filename !== ':memory:') fs.chmodSync(filename, 0o600);
    this.inTransaction = false;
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

  findAccountByEmail(emailNormalized) {
    return accountRow(this.db.prepare('SELECT * FROM patient_accounts WHERE email_normalized = ?').get(emailNormalized));
  }

  getAccount(id) {
    return accountRow(this.db.prepare('SELECT * FROM patient_accounts WHERE id = ?').get(id));
  }

  setAccountPassword(id, passwordHash) {
    return this.db.prepare('UPDATE patient_accounts SET password_hash = ? WHERE id = ?').run(passwordHash, id).changes === 1;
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

  // ---- consultations ----
  insertConsultation(consultation) {
    this.db.prepare(`INSERT INTO consultations
      (id, account_id, pharmacy_id, status, locale, revision, public_answers, private_answers, created_at, updated_at)
      VALUES (?, ?, NULL, 'draft', ?, 0, ?, ?, ?, ?)`).run(
      consultation.id, consultation.accountId, consultation.locale,
      JSON.stringify(consultation.publicAnswers ?? {}), JSON.stringify(consultation.privateAnswers ?? {}),
      consultation.createdAt, consultation.createdAt,
    );
  }

  getConsultation(id) {
    return consultationRow(this.db.prepare('SELECT * FROM consultations WHERE id = ?').get(id));
  }

  getConsultationForAccount(accountId, id) {
    return consultationRow(this.db.prepare('SELECT * FROM consultations WHERE account_id = ? AND id = ?').get(accountId, id));
  }

  listConsultationsByAccount(accountId) {
    return this.db.prepare('SELECT * FROM consultations WHERE account_id = ? ORDER BY created_at DESC')
      .all(accountId).map(consultationRow);
  }

  updateDraftConsultation(id, accountId, revision, publicAnswers, privateAnswers, operationId, bindingHash, at) {
    return this.db.prepare(`UPDATE consultations SET revision = revision + 1, public_answers = ?,
      private_answers = ?, updated_at = ? WHERE id = ? AND account_id = ? AND revision = ?
      AND status IN ('draft','interviewing')`).run(
      JSON.stringify(publicAnswers), JSON.stringify(privateAnswers), at, id, accountId, revision,
    ).changes === 1;
  }

  submitConsultation({
    id, accountId, revision, pharmacyId, publicAnswers, privateAnswers, summary, submissionId,
    submissionHash, transcriptFlags, at,
  }) {
    return this.db.prepare(`UPDATE consultations SET revision = revision + 1, status = 'submitted',
      pharmacy_id = ?, public_answers = ?, private_answers = ?, summary = ?, submission_id = ?,
      submission_hash = ?, transcript_flags = ?, updated_at = ?, submitted_at = ?
      WHERE id = ? AND account_id = ? AND revision = ? AND status IN ('draft','interviewing')`).run(
      pharmacyId, JSON.stringify(publicAnswers), JSON.stringify(privateAnswers), JSON.stringify(summary),
      submissionId, submissionHash, JSON.stringify(transcriptFlags), at, at, id, accountId, revision,
    ).changes === 1;
  }

  setConsultationStatus(id, status, at) {
    return this.db.prepare('UPDATE consultations SET status = ?, updated_at = ? WHERE id = ?').run(status, at, id).changes === 1;
  }

  completeConsultation({ id, pharmacyId, at, followUp }) {
    return this.db.prepare(`UPDATE consultations SET status = 'completed', completed_at = ?,
      follow_up = ?, updated_at = ? WHERE id = ? AND pharmacy_id = ? AND status IN ('submitted','booked')`)
      .run(at, followUp ? 1 : 0, at, id, pharmacyId).changes === 1;
  }

  listConsultationsByPharmacy(pharmacyId, statuses) {
    const list = Array.isArray(statuses) && statuses.length ? statuses : null;
    if (!list) {
      return this.db.prepare('SELECT * FROM consultations WHERE pharmacy_id = ? ORDER BY submitted_at DESC')
        .all(pharmacyId).map(consultationRow);
    }
    const placeholders = list.map(() => '?').join(',');
    return this.db.prepare(`SELECT * FROM consultations WHERE pharmacy_id = ? AND status IN (${placeholders})
      ORDER BY submitted_at DESC`).all(pharmacyId, ...list).map(consultationRow);
  }

  getConsultationForPharmacy(pharmacyId, id) {
    return consultationRow(this.db.prepare('SELECT * FROM consultations WHERE pharmacy_id = ? AND id = ?')
      .get(pharmacyId, id));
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
      VALUES (?, ?, ?, ?, ?)`).run(note.consultationId, note.staffUser, note.pharmacyId, note.body, note.createdAt);
    return Number(result.lastInsertRowid);
  }

  listNotes(consultationId) {
    return this.db.prepare('SELECT staff_user, body, created_at FROM consultation_notes WHERE consultation_id = ? ORDER BY id')
      .all(consultationId).map((row) => ({ staffUser: row.staff_user, body: row.body, createdAt: row.created_at }));
  }

  // ---- staff session revocation ----
  revokeStaffSession(sid, at) {
    this.db.prepare('INSERT OR REPLACE INTO consultation_staff_revocations (sid, revoked_at) VALUES (?, ?)').run(sid, at);
  }

  isStaffSessionRevoked(sid) {
    return Boolean(this.db.prepare('SELECT 1 FROM consultation_staff_revocations WHERE sid = ?').get(sid));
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
  // survive a staff "mark read".
  markNotificationsRead(pharmacyId, at) {
    return this.db.prepare(`UPDATE notifications SET read_at = ? WHERE pharmacy_id = ?
      AND audience = 'staff' AND read_at IS NULL`).run(at, pharmacyId).changes;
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
  insertBlock(block) {
    this.db.prepare(`INSERT INTO calendar_blocks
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

  listBlocks(pharmacyId, { from, to } = {}) {
    return this.db.prepare(`SELECT * FROM calendar_blocks WHERE pharmacy_id = ? AND state <> 'cancelled'
      AND starts_at >= ? AND starts_at <= ? ORDER BY starts_at`).all(pharmacyId, from, to).map(blockRow);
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
    return this.db.prepare(`UPDATE calendar_blocks SET state = 'open', consultation_id = NULL,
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
}
