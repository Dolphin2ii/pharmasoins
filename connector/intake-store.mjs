// Transient public-intake store: a second, narrow SQLite file beside the authoritative clinical
// database. It holds only what an in-progress form needs plus the durable receipt that proves whether
// a final submission reached the clinical database. It is never a second editable clinical truth: on
// submit the exact answers are committed into the consultation store and the intake row becomes a
// receipt. Cleanup never deletes a submission that is not confirmed committed.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const INTAKE_SCHEMA_VERSION = 1;
export const CASE_STATUSES = ['active', 'submitted', 'expired', 'revoked'];
export const SUBMISSION_STATES = ['prepared', 'committing', 'committed', 'failed'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS intake_cases (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  form_version TEXT NOT NULL,
  status TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  public_answers TEXT NOT NULL DEFAULT '{}',
  private_answers TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'public',
  staff_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  extended_at TEXT,
  submitted_at TEXT
);
CREATE INDEX IF NOT EXISTS intake_cases_pharmacy ON intake_cases(pharmacy_id, status);

CREATE TABLE IF NOT EXISTS intake_capabilities (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES intake_cases(id),
  scope TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  redeemed_at TEXT
);
CREATE INDEX IF NOT EXISTS intake_capabilities_case ON intake_capabilities(case_id, scope);

CREATE TABLE IF NOT EXISTS intake_operations (
  case_id TEXT NOT NULL REFERENCES intake_cases(id),
  operation_id TEXT NOT NULL,
  binding_hash TEXT NOT NULL,
  base_revision INTEGER NOT NULL,
  resulting_revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (case_id, operation_id)
);

CREATE TABLE IF NOT EXISTS intake_submissions (
  case_id TEXT PRIMARY KEY REFERENCES intake_cases(id),
  pharmacy_id TEXT NOT NULL,
  submission_id TEXT NOT NULL UNIQUE,
  payload_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  state TEXT NOT NULL,
  consultation_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS intake_tracking (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES intake_cases(id),
  pharmacy_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  reissued_from TEXT
);
CREATE INDEX IF NOT EXISTS intake_tracking_case ON intake_tracking(case_id);

CREATE TABLE IF NOT EXISTS intake_key_verifications (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS intake_replays (
  request_id TEXT PRIMARY KEY,
  seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS central_staff_sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL,
  role TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS central_staff_sessions_pharmacy ON central_staff_sessions(pharmacy_id);

CREATE TABLE IF NOT EXISTS connector_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  profile_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS intake_events (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  case_id TEXT NOT NULL DEFAULT '',
  pharmacy_id TEXT NOT NULL DEFAULT '',
  meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS intake_events_pharmacy ON intake_events(pharmacy_id, at);
`;

const iso = (value = new Date()) => value.toISOString();

export class IntakeStore {
  constructor(filename) {
    if (typeof filename !== 'string' || !filename) throw new Error('intake database path required');
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = FULL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.db.exec(SCHEMA);
    const version = Number(this.db.prepare('PRAGMA user_version').get().user_version);
    if (version < INTAKE_SCHEMA_VERSION) this.db.exec(`PRAGMA user_version = ${INTAKE_SCHEMA_VERSION}`);
  }

  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw error;
    }
  }

  close() {
    try { this.db.close(); } catch { /* already closed */ }
  }

  // ---- cases ----
  insertCase({ id, pharmacyId, locale, formVersion, source = 'public', staffRef = null, createdAt, expiresAt }) {
    this.db.prepare(`
      INSERT INTO intake_cases (id, pharmacy_id, locale, form_version, status, revision, public_answers,
        private_answers, source, staff_ref, created_at, updated_at, expires_at)
      VALUES (?, ?, ?, ?, 'active', 0, '{}', '{}', ?, ?, ?, ?, ?)
    `).run(id, pharmacyId, locale, formVersion, source, staffRef, createdAt, createdAt, expiresAt);
  }

  getCase(id) {
    return this.db.prepare('SELECT * FROM intake_cases WHERE id = ?').get(String(id)) ?? null;
  }

  updateCaseAnswers({ caseId, baseRevision, publicAnswers, privateAnswers, at }) {
    const changed = this.db.prepare(`
      UPDATE intake_cases SET public_answers = ?, private_answers = ?, revision = revision + 1,
        updated_at = ? WHERE id = ? AND revision = ? AND status = 'active' AND expires_at > ?
    `).run(JSON.stringify(publicAnswers), JSON.stringify(privateAnswers), at, caseId, baseRevision, at);
    return Number(changed.changes) === 1;
  }

  markCaseSubmitted({ caseId, at }) {
    const changed = this.db.prepare(`
      UPDATE intake_cases SET status = 'submitted', submitted_at = ?, updated_at = ?
      WHERE id = ? AND status = 'active'
    `).run(at, at, caseId);
    return Number(changed.changes) === 1;
  }

  extendCase({ caseId, expiresAt, at }) {
    const changed = this.db.prepare(`
      UPDATE intake_cases SET expires_at = ?, extended_at = ?, updated_at = ?
      WHERE id = ? AND status = 'active'
    `).run(expiresAt, at, at, caseId);
    return Number(changed.changes) === 1;
  }

  setCaseStatus({ caseId, status, at }) {
    if (!CASE_STATUSES.includes(status)) throw new Error('case-status-invalid');
    return Number(this.db.prepare('UPDATE intake_cases SET status = ?, updated_at = ? WHERE id = ? AND status = \'active\'')
      .run(status, at, caseId).changes) === 1;
  }

  // ---- capabilities ----
  insertCapability({ id, caseId, scope, tokenHash, createdAt, expiresAt }) {
    this.db.prepare(`
      INSERT INTO intake_capabilities (id, case_id, scope, token_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, caseId, scope, tokenHash, createdAt, expiresAt);
  }

  findCapabilityByHash(tokenHash) {
    return this.db.prepare('SELECT * FROM intake_capabilities WHERE token_hash = ?').get(String(tokenHash)) ?? null;
  }

  revokeCapabilities({ caseId, scope = null, at }) {
    if (scope) {
      this.db.prepare('UPDATE intake_capabilities SET revoked_at = ? WHERE case_id = ? AND scope = ? AND revoked_at IS NULL')
        .run(at, caseId, scope);
      return;
    }
    this.db.prepare('UPDATE intake_capabilities SET revoked_at = ? WHERE case_id = ? AND revoked_at IS NULL')
      .run(at, caseId);
  }

  // ---- draft operation ledger ----
  getOperation(caseId, operationId) {
    return this.db.prepare('SELECT * FROM intake_operations WHERE case_id = ? AND operation_id = ?')
      .get(String(caseId), String(operationId)) ?? null;
  }

  insertOperation({ caseId, operationId, bindingHash, baseRevision, resultingRevision, at }) {
    this.db.prepare(`
      INSERT INTO intake_operations (case_id, operation_id, binding_hash, base_revision, resulting_revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(caseId, operationId, bindingHash, baseRevision, resultingRevision, at);
  }

  // ---- submissions / durable receipt ----
  getSubmissionByCase(caseId) {
    return this.db.prepare('SELECT * FROM intake_submissions WHERE case_id = ?').get(String(caseId)) ?? null;
  }

  getSubmissionById(submissionId) {
    return this.db.prepare('SELECT * FROM intake_submissions WHERE submission_id = ?').get(String(submissionId)) ?? null;
  }

  insertSubmission({ caseId, pharmacyId, submissionId, payloadHash, payload, at }) {
    this.db.prepare(`
      INSERT INTO intake_submissions (case_id, pharmacy_id, submission_id, payload_hash, payload_json, state,
        attempts, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'prepared', 0, ?, ?)
    `).run(caseId, pharmacyId, submissionId, payloadHash, JSON.stringify(payload), at, at);
  }

  setSubmissionState({ caseId, state, consultationId = null, error = null, at }) {
    if (!SUBMISSION_STATES.includes(state)) throw new Error('submission-state-invalid');
    this.db.prepare(`
      UPDATE intake_submissions SET state = ?, consultation_id = COALESCE(?, consultation_id),
        last_error = ?, attempts = attempts + 1, updated_at = ? WHERE case_id = ?
    `).run(state, consultationId, error, at, caseId);
  }

  // ---- tracking ----
  insertTracking({ id, caseId, pharmacyId, tokenHash, createdAt, expiresAt, reissuedFrom = null }) {
    this.db.prepare(`
      INSERT INTO intake_tracking (id, case_id, pharmacy_id, token_hash, created_at, expires_at, reissued_from)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, caseId, pharmacyId, tokenHash, createdAt, expiresAt, reissuedFrom);
  }

  findTrackingByHash(tokenHash) {
    return this.db.prepare('SELECT * FROM intake_tracking WHERE token_hash = ?').get(String(tokenHash)) ?? null;
  }

  trackingForCase(caseId) {
    return this.db.prepare('SELECT * FROM intake_tracking WHERE case_id = ? ORDER BY created_at DESC').all(String(caseId));
  }

  revokeTracking({ caseId, at }) {
    this.db.prepare('UPDATE intake_tracking SET revoked_at = ? WHERE case_id = ? AND revoked_at IS NULL').run(at, caseId);
  }

  // ---- key verification (out-of-band code checked by the pharmacy connector) ----
  insertKeyVerification({ tokenHash, createdAt, expiresAt }) {
    this.db.prepare(`
      INSERT INTO intake_key_verifications (token_hash, created_at, expires_at) VALUES (?, ?, ?)
    `).run(tokenHash, createdAt, expiresAt);
  }

  hasKeyVerification(tokenHash, at) {
    const row = this.db.prepare('SELECT * FROM intake_key_verifications WHERE token_hash = ?').get(String(tokenHash));
    return Boolean(row && !row.used_at && Date.parse(row.expires_at) > Date.parse(at));
  }

  purgeKeyVerifications(at) {
    return Number(this.db.prepare('DELETE FROM intake_key_verifications WHERE expires_at <= ?').run(at).changes);
  }

  // ---- relay replay cache ----
  claimRequestId({ requestId, expiresAt, at }) {
    this.db.prepare('DELETE FROM intake_replays WHERE expires_at <= ?').run(at);
    const changed = this.db.prepare('INSERT OR IGNORE INTO intake_replays (request_id, seen_at, expires_at) VALUES (?, ?, ?)')
      .run(requestId, at, expiresAt);
    return Number(changed.changes) === 1;
  }

  // ---- central staff sessions (auth metadata only) ----
  insertStaffSession({ tokenHash, username, pharmacyId, role = null, createdAt, expiresAt }) {
    this.db.prepare(`
      INSERT INTO central_staff_sessions (token_hash, username, pharmacy_id, role, created_at, expires_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(tokenHash, username, pharmacyId, role, createdAt, expiresAt, createdAt);
  }

  findStaffSessionByHash(tokenHash) {
    return this.db.prepare('SELECT * FROM central_staff_sessions WHERE token_hash = ?').get(String(tokenHash)) ?? null;
  }

  touchStaffSession(tokenHash, at) {
    this.db.prepare('UPDATE central_staff_sessions SET last_seen_at = ? WHERE token_hash = ?').run(at, tokenHash);
  }

  revokeStaffSession(tokenHash, at) {
    const changed = this.db.prepare('UPDATE central_staff_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .run(at, tokenHash);
    return Number(changed.changes) === 1;
  }

  revokeStaffSessionsForUser({ pharmacyId, username, at }) {
    this.db.prepare('UPDATE central_staff_sessions SET revoked_at = ? WHERE pharmacy_id = ? AND username = ? AND revoked_at IS NULL')
      .run(at, pharmacyId, username);
  }

  purgeStaffSessions(at) {
    return Number(this.db.prepare('DELETE FROM central_staff_sessions WHERE expires_at <= ?').run(at).changes);
  }

  // ---- connector profile (editable by the pharmacy administrator) ----
  getProfile() {
    const row = this.db.prepare('SELECT profile_json FROM connector_profile WHERE id = 1').get();
    return row ? JSON.parse(row.profile_json) : null;
  }

  setProfile(profile, at) {
    this.db.prepare(`
      INSERT INTO connector_profile (id, profile_json, updated_at) VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at
    `).run(JSON.stringify(profile), at);
  }

  // ---- local events/analytics ----
  addEvent({ id, kind, caseId = '', pharmacyId = '', meta = {}, at }) {
    this.db.prepare('INSERT INTO intake_events (id, at, kind, case_id, pharmacy_id, meta_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, at, kind, caseId, pharmacyId, JSON.stringify(meta));
  }

  countEvents({ pharmacyId, kind, from, to }) {
    return Number(this.db.prepare(`
      SELECT COUNT(*) AS count FROM intake_events WHERE pharmacy_id = ? AND kind = ? AND at >= ? AND at < ?
    `).get(pharmacyId, kind, from, to).count);
  }

  /**
   * Bounded cleanup with explicit retention:
   *  - an expired, unsubmitted form and its capabilities/operations are deleted after a grace period;
   *  - a submitted receipt is kept until it is confirmed committed, then for `receiptRetentionMs`;
   *  - a receipt in `prepared`/`committing`/`failed` is never deleted, so no acknowledged or
   *    unacknowledged handoff can silently disappear before reconciliation.
   */
  purgeTransient({ at, graceMs = 24 * 60 * 60 * 1000, receiptRetentionMs = 30 * 24 * 60 * 60 * 1000 } = {}) {
    const cutoff = new Date(Date.parse(at) - graceMs).toISOString();
    const receiptCutoff = new Date(Date.parse(at) - receiptRetentionMs).toISOString();
    return this.tx(() => {
      // A case is only removed once its receipt, if any, is itself past retention, so the child row
      // never outlives or blocks its parent.
      const stale = this.db.prepare(`
        SELECT c.id FROM intake_cases c
        LEFT JOIN intake_submissions s ON s.case_id = c.id
        WHERE c.status IN ('expired','revoked') AND c.updated_at <= ?
          AND (s.case_id IS NULL OR (s.state = 'committed' AND s.updated_at <= ?))
      `).all(cutoff, receiptCutoff);
      for (const row of stale) {
        this.db.prepare('DELETE FROM intake_submissions WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_operations WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_capabilities WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_tracking WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_cases WHERE id = ?').run(row.id);
      }
      const capabilities = this.db.prepare('DELETE FROM intake_capabilities WHERE expires_at <= ?')
        .run(new Date(Date.parse(at) - graceMs).toISOString());
      return { cases: stale.length, capabilities: Number(capabilities.changes) };
    });
  }
}
