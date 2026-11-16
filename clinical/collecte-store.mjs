// Isolated synthetic-test store. This database is not a production clinical store and is never
// shared with Réclamacie or the knowledge graph. Transactions use BEGIN IMMEDIATE and state
// changes are conditional UPDATEs so a second writer cannot win the same invitation or revision.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  name_display TEXT NOT NULL,
  name_key TEXT NOT NULL,
  date_of_birth TEXT,
  birth_key TEXT NOT NULL,
  ramq TEXT,
  attribution TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS patients_ramq ON patients(pharmacy_id, ramq) WHERE ramq IS NOT NULL;
CREATE INDEX IF NOT EXISTS patients_name ON patients(pharmacy_id, name_key);

CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  token_hash TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT,
  revoked_at TEXT,
  revoke_reason TEXT,
  session_id TEXT
);
CREATE INDEX IF NOT EXISTS invitations_patient ON invitations(pharmacy_id, patient_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  invitation_id TEXT NOT NULL REFERENCES invitations(id),
  secret_hash TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  ended_by TEXT
);
CREATE INDEX IF NOT EXISTS sessions_patient ON sessions(pharmacy_id, patient_id);

CREATE TABLE IF NOT EXISTS forms (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id),
  pharmacy_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  revision INTEGER NOT NULL,
  status TEXT NOT NULL,
  answers TEXT NOT NULL,
  narrative TEXT NOT NULL,
  submission_id TEXT,
  submission_hash TEXT,
  last_save_id TEXT,
  last_save_hash TEXT,
  last_save_base_revision INTEGER,
  updated_at TEXT NOT NULL,
  submitted_at TEXT
);

CREATE TABLE IF NOT EXISTS revoked_staff_sessions (
  sid TEXT PRIMARY KEY,
  revoked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS save_operations (
  session_id TEXT NOT NULL REFERENCES sessions(id),
  operation_id TEXT NOT NULL,
  binding_hash TEXT NOT NULL,
  base_revision INTEGER NOT NULL,
  resulting_revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, operation_id)
);

CREATE TABLE IF NOT EXISTS annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  pharmacy_id TEXT NOT NULL,
  author TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mismatches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  pharmacy_id TEXT NOT NULL,
  note TEXT NOT NULL,
  reported_at TEXT NOT NULL
);
`;

const patientRow = (row) => row && {
  id: row.id,
  pharmacyId: row.pharmacy_id,
  name: { display: row.name_display, key: row.name_key },
  dateOfBirth: row.date_of_birth,
  birthKey: row.birth_key,
  ramq: row.ramq,
  attribution: row.attribution,
  createdAt: row.created_at,
};

const invitationRow = (row) => row && {
  id: row.id,
  pharmacyId: row.pharmacy_id,
  patientId: row.patient_id,
  tokenHash: row.token_hash,
  state: row.state,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  redeemedAt: row.redeemed_at,
  revokedAt: row.revoked_at,
  revokeReason: row.revoke_reason,
  sessionId: row.session_id,
};

const sessionRow = (row) => row && {
  id: row.id,
  pharmacyId: row.pharmacy_id,
  patientId: row.patient_id,
  invitationId: row.invitation_id,
  secretHash: row.secret_hash,
  state: row.state,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  endedAt: row.ended_at,
  endedBy: row.ended_by,
};

const formRow = (row) => row && {
  sessionId: row.session_id,
  pharmacyId: row.pharmacy_id,
  patientId: row.patient_id,
  schemaVersion: row.schema_version,
  revision: row.revision,
  status: row.status,
  answers: JSON.parse(row.answers),
  narrative: row.narrative,
  submissionId: row.submission_id,
  submissionHash: row.submission_hash,
  lastSaveId: row.last_save_id,
  lastSaveHash: row.last_save_hash,
  lastSaveBaseRevision: row.last_save_base_revision,
  updatedAt: row.updated_at,
  submittedAt: row.submitted_at,
};

export class CollecteStore {
  constructor(filename) {
    if (typeof filename !== 'string' || !filename) throw new Error('Store path required');
    if (filename !== ':memory:') {
      fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(filename);
    // busy_timeout must be in place before the WAL transition: otherwise a second process opening
    // the same file at the same time fails immediately with SQLITE_BUSY instead of waiting.
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.db.exec('PRAGMA synchronous = FULL');
    for (let attempt = 0; ; attempt += 1) {
      try {
        this.db.exec('PRAGMA journal_mode = WAL');
        break;
      } catch (error) {
        // Bounded retry for the WAL transition only; every other error is rethrown unchanged.
        if (attempt >= 7 || !/locked|busy/i.test(String(error?.message || ''))) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
      }
    }
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec(SCHEMA);
    // Additive migration for the pre-review local test database; no production DB exists yet.
    const formColumns = this.db.prepare('PRAGMA table_info(forms)').all().map((row) => row.name);
    for (const [name, type] of [['last_save_id', 'TEXT'], ['last_save_hash', 'TEXT'], ['last_save_base_revision', 'INTEGER'], ['submission_hash', 'TEXT']]) {
      if (formColumns.includes(name)) continue;
      try {
        this.db.exec(`ALTER TABLE forms ADD COLUMN ${name} ${type}`);
      } catch (error) {
        if (!/duplicate column/i.test(String(error?.message || ''))) throw error;
      }
    }
    // Monotonic: the consultation module raises this to 4 in the same file; never downgrade it.
    if (Number(this.db.prepare('PRAGMA user_version').get().user_version) < 3) this.db.exec('PRAGMA user_version = 3');
    if (filename !== ':memory:') {
      fs.chmodSync(filename, 0o600);
    }
    this.inTransaction = false;
  }

  close() { this.db.close(); }

  tx(fn) {
    if (this.inTransaction) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw error;
    } finally {
      this.inTransaction = false;
    }
  }

  backupTo(filename) {
    this.db.exec(`VACUUM INTO '${String(filename).replaceAll("'", "''")}'`);
    fs.chmodSync(filename, 0o600);
  }

  getPatient(pharmacyId, id) {
    return patientRow(this.db.prepare('SELECT * FROM patients WHERE pharmacy_id = ? AND id = ?').get(pharmacyId, id));
  }

  findPatientByRamq(pharmacyId, ramq) {
    return patientRow(this.db.prepare('SELECT * FROM patients WHERE pharmacy_id = ? AND ramq = ?').get(pharmacyId, ramq));
  }

  patientsByName(pharmacyId, nameKey) {
    return this.db.prepare('SELECT * FROM patients WHERE pharmacy_id = ? AND name_key = ?').all(pharmacyId, nameKey).map(patientRow);
  }

  insertPatient(patient) {
    this.db.prepare(`INSERT INTO patients
      (id, pharmacy_id, name_display, name_key, date_of_birth, birth_key, ramq, attribution, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      patient.id, patient.pharmacyId, patient.name.display, patient.name.key, patient.dateOfBirth,
      patient.birthKey, patient.ramq, patient.attribution, patient.createdAt,
    );
  }

  getInvitation(pharmacyId, id) {
    return invitationRow(this.db.prepare('SELECT * FROM invitations WHERE pharmacy_id = ? AND id = ?').get(pharmacyId, id));
  }

  findInvitationByHash(tokenHash) {
    return invitationRow(this.db.prepare('SELECT * FROM invitations WHERE token_hash = ?').get(tokenHash));
  }

  listInvitations(pharmacyId, patientId) {
    return this.db.prepare('SELECT * FROM invitations WHERE pharmacy_id = ? AND patient_id = ? ORDER BY created_at').all(pharmacyId, patientId).map(invitationRow);
  }

  insertInvitation(invitation) {
    this.db.prepare(`INSERT INTO invitations
      (id, pharmacy_id, patient_id, token_hash, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      invitation.id, invitation.pharmacyId, invitation.patientId, invitation.tokenHash,
      invitation.state, invitation.createdAt, invitation.expiresAt,
    );
  }

  redeemInvitation(id, at, sessionId) {
    return this.db.prepare(`UPDATE invitations SET state = 'redeemed', redeemed_at = ?, session_id = ?
      WHERE id = ? AND state = 'pending'`).run(at, sessionId, id).changes === 1;
  }

  setInvitationState(id, state, { at = null, reason = null, from = 'pending' } = {}) {
    return this.db.prepare('UPDATE invitations SET state = ?, revoked_at = ?, revoke_reason = ? WHERE id = ? AND state = ?')
      .run(state, at, reason, id, from).changes === 1;
  }

  getSession(pharmacyId, id) {
    return sessionRow(this.db.prepare('SELECT * FROM sessions WHERE pharmacy_id = ? AND id = ?').get(pharmacyId, id));
  }

  findSessionByHash(secretHash) {
    return sessionRow(this.db.prepare('SELECT * FROM sessions WHERE secret_hash = ?').get(secretHash));
  }

  listSessions(pharmacyId, patientId) {
    return this.db.prepare('SELECT * FROM sessions WHERE pharmacy_id = ? AND patient_id = ? ORDER BY created_at').all(pharmacyId, patientId).map(sessionRow);
  }

  insertSession(session) {
    this.db.prepare(`INSERT INTO sessions
      (id, pharmacy_id, patient_id, invitation_id, secret_hash, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      session.id, session.pharmacyId, session.patientId, session.invitationId, session.secretHash,
      session.state, session.createdAt, session.expiresAt,
    );
  }

  setSessionState(id, state, { at = null, by = null } = {}) {
    return this.db.prepare('UPDATE sessions SET state = ?, ended_at = ?, ended_by = ? WHERE id = ? AND state = ?')
      .run(state, at, by, id, 'open').changes === 1;
  }

  getForm(pharmacyId, sessionId) {
    return formRow(this.db.prepare('SELECT * FROM forms WHERE pharmacy_id = ? AND session_id = ?').get(pharmacyId, sessionId));
  }

  insertForm(form) {
    this.db.prepare(`INSERT INTO forms
      (session_id, pharmacy_id, patient_id, schema_version, revision, status, answers, narrative, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      form.sessionId, form.pharmacyId, form.patientId, form.schemaVersion, form.revision,
      form.status, JSON.stringify(form.answers), form.narrative, form.updatedAt,
    );
  }

  updateDraftForm(pharmacyId, sessionId, revision, answers, narrative, operationId, bindingHash, updatedAt) {
    return this.db.prepare(`UPDATE forms SET revision = revision + 1, answers = ?, narrative = ?,
      last_save_id = ?, last_save_hash = ?, last_save_base_revision = ?, updated_at = ?
      WHERE pharmacy_id = ? AND session_id = ? AND revision = ? AND status = 'draft'`).run(
      JSON.stringify(answers), narrative, operationId, bindingHash, revision, updatedAt,
      pharmacyId, sessionId, revision,
    ).changes === 1;
  }

  revokeStaffSession(sid, at) {
    this.db.prepare('INSERT OR REPLACE INTO revoked_staff_sessions (sid, revoked_at) VALUES (?, ?)').run(sid, at);
  }

  isStaffSessionRevoked(sid) {
    return Boolean(this.db.prepare('SELECT 1 FROM revoked_staff_sessions WHERE sid = ?').get(sid));
  }

  getSaveOperation(sessionId, operationId) {
    const row = this.db.prepare('SELECT * FROM save_operations WHERE session_id = ? AND operation_id = ?')
      .get(sessionId, operationId);
    return row && {
      sessionId: row.session_id, operationId: row.operation_id, bindingHash: row.binding_hash,
      baseRevision: row.base_revision, resultingRevision: row.resulting_revision, createdAt: row.created_at,
    };
  }

  insertSaveOperation(sessionId, operationId, bindingHash, baseRevision, resultingRevision, at) {
    this.db.prepare(`INSERT INTO save_operations
      (session_id, operation_id, binding_hash, base_revision, resulting_revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(sessionId, operationId, bindingHash, baseRevision, resultingRevision, at);
  }

  submitForm(pharmacyId, sessionId, revision, answers, narrative, submissionId, submissionHash, at) {
    return this.db.prepare(`UPDATE forms SET revision = revision + 1, status = 'submitted', answers = ?,
      narrative = ?, submission_id = ?, submission_hash = ?, last_save_id = NULL, last_save_hash = NULL,
      last_save_base_revision = NULL, updated_at = ?, submitted_at = ?
      WHERE pharmacy_id = ? AND session_id = ? AND revision = ? AND status = 'draft'`).run(
      JSON.stringify(answers), narrative, submissionId, submissionHash, at, at, pharmacyId, sessionId, revision,
    ).changes === 1;
  }

  addAnnotation(pharmacyId, sessionId, author, note, at) {
    this.db.prepare('INSERT INTO annotations (session_id, pharmacy_id, author, note, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(sessionId, pharmacyId, author, note, at);
  }

  listAnnotations(pharmacyId, sessionId) {
    return this.db.prepare('SELECT author, note, created_at FROM annotations WHERE pharmacy_id = ? AND session_id = ? ORDER BY id')
      .all(pharmacyId, sessionId).map((row) => ({ author: row.author, note: row.note, createdAt: row.created_at }));
  }

  addMismatch(pharmacyId, sessionId, note, at) {
    this.db.prepare('INSERT INTO mismatches (session_id, pharmacy_id, note, reported_at) VALUES (?, ?, ?, ?)')
      .run(sessionId, pharmacyId, note, at);
  }

  listMismatches(pharmacyId, sessionId) {
    return this.db.prepare('SELECT note, reported_at FROM mismatches WHERE pharmacy_id = ? AND session_id = ? ORDER BY id')
      .all(pharmacyId, sessionId).map((row) => ({ note: row.note, reportedAt: row.reported_at }));
  }
}
