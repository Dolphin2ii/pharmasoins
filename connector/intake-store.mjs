// Transient public-intake store: a second, narrow SQLite file beside the authoritative clinical
// database. It holds only what an in-progress form needs plus the durable receipt that proves whether
// a final submission reached the clinical database. It is never a second editable clinical truth: on
// submit the exact answers are committed into the consultation store and the intake row becomes a
// receipt. Cleanup never deletes a submission that is not confirmed committed.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertDatabaseSetIntact, createFieldCodec } from '../clinical/consultation/store.mjs';

// Columns that hold an answer payload use the same self-describing AES-256-GCM envelope as the
// clinical store, so legacy plaintext rows stay readable and are migrated by the explicit helper.

export const INTAKE_SCHEMA_VERSION = 2;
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
  -- The optional patient-selected reason category, stored as a stable code only. NULL means the
  -- patient skipped it or an older client sent no such field.
  reported_intent TEXT,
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
  expires_at TEXT NOT NULL,
  response_header_json TEXT,
  response_envelope_json TEXT
);

-- The former central staff session table is not created any more. A row left by an older build is
-- inert: nothing reads or writes it, and staff sessions now live only in the local application's
-- signed host-only cookie plus the staff_credentials epoch.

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
  constructor(filename, { dbEncryptionKey = null } = {}) {
    if (typeof filename !== 'string' || !filename) throw new Error('intake database path required');
    assertDatabaseSetIntact(filename, 'intake-database');
    this.codec = dbEncryptionKey === null || dbEncryptionKey === undefined ? null : createFieldCodec(dbEncryptionKey);
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filename);
    try {
      this.db.exec('PRAGMA journal_mode = WAL');
      this.db.exec('PRAGMA synchronous = FULL');
      this.db.exec('PRAGMA foreign_keys = ON');
      this.db.exec('PRAGMA busy_timeout = 5000');
      this.db.exec(SCHEMA);
      const caseColumns = new Set(this.db.prepare('PRAGMA table_info(intake_cases)').all().map((row) => row.name));
      if (!caseColumns.has('reported_intent')) {
        this.db.exec('ALTER TABLE intake_cases ADD COLUMN reported_intent TEXT');
      }
      const replayColumns = new Set(this.db.prepare('PRAGMA table_info(intake_replays)').all().map((row) => row.name));
      if (!replayColumns.has('response_header_json')) {
        this.db.exec('ALTER TABLE intake_replays ADD COLUMN response_header_json TEXT');
      }
      if (!replayColumns.has('response_envelope_json')) {
        this.db.exec('ALTER TABLE intake_replays ADD COLUMN response_envelope_json TEXT');
      }
      // Fail closed: opening an encrypted intake database without its key would hand ciphertext to a
      // JSON.parse path. The caller must supply the configured key instead of reading it as plaintext.
      if (!this.codec && this.#hasCiphertext()) throw new Error('db-encryption-key-required');
      const version = Number(this.db.prepare('PRAGMA user_version').get().user_version);
      if (version < INTAKE_SCHEMA_VERSION) this.db.exec(`PRAGMA user_version = ${INTAKE_SCHEMA_VERSION}`);
    } catch (error) {
      try { this.db.close(); } catch { /* already closed */ }
      throw error;
    }
  }

  #hasCiphertext() {
    const caseRow = this.db.prepare(`SELECT 1 FROM intake_cases
      WHERE public_answers LIKE 'enc:v1:%' OR private_answers LIKE 'enc:v1:%' LIMIT 1`).get();
    if (caseRow) return true;
    return Boolean(this.db.prepare(`SELECT 1 FROM intake_submissions
      WHERE payload_json LIKE 'enc:v1:%' LIMIT 1`).get());
  }

  #encode(value) {
    return this.codec && typeof value === 'string' ? this.codec.encrypt(value) : value;
  }

  #decode(value) {
    return this.codec && typeof value === 'string' ? this.codec.decrypt(value) : value;
  }

  // Transparent legacy reads: a plaintext row is returned as it is, a ciphertext row is decrypted with
  // the configured key. Callers keep parsing JSON exactly as before.
  #caseRow(row) {
    if (!row) return row;
    return {
      ...row,
      public_answers: this.#decode(row.public_answers),
      private_answers: this.#decode(row.private_answers),
    };
  }

  #submissionRow(row) {
    if (!row) return row;
    return { ...row, payload_json: this.#decode(row.payload_json) };
  }

  // Explicit, idempotent migration of a transient intake database that still holds plaintext answers.
  reencryptAtRest() {
    if (!this.codec) throw new Error('db-encryption-key-required');
    return this.tx(() => {
      let cases = 0;
      let submissions = 0;
      const updateCase = this.db.prepare('UPDATE intake_cases SET public_answers = ?, private_answers = ? WHERE id = ?');
      for (const row of this.db.prepare('SELECT id, public_answers, private_answers FROM intake_cases').all()) {
        const publicAnswers = this.#encode(row.public_answers);
        const privateAnswers = this.#encode(row.private_answers);
        if (publicAnswers === row.public_answers && privateAnswers === row.private_answers) continue;
        updateCase.run(publicAnswers, privateAnswers, row.id);
        cases += 1;
      }
      const updateSubmission = this.db.prepare('UPDATE intake_submissions SET payload_json = ? WHERE case_id = ?');
      for (const row of this.db.prepare('SELECT case_id, payload_json FROM intake_submissions').all()) {
        const payload = this.#encode(row.payload_json);
        if (payload === row.payload_json) continue;
        updateSubmission.run(payload, row.case_id);
        submissions += 1;
      }
      return { cases, submissions, encrypted: true };
    });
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
    return this.#caseRow(this.db.prepare('SELECT * FROM intake_cases WHERE id = ?').get(String(id)) ?? null);
  }

  updateCaseAnswers({ caseId, baseRevision, publicAnswers, privateAnswers, reportedIntent = null, intentProvided = false, at }) {
    const changed = this.db.prepare(`
      UPDATE intake_cases SET public_answers = ?, private_answers = ?,
        reported_intent = CASE WHEN ? = 1 THEN ? ELSE reported_intent END, revision = revision + 1,
        updated_at = ? WHERE id = ? AND revision = ? AND status = 'active' AND expires_at > ?
    `).run(this.#encode(JSON.stringify(publicAnswers)), this.#encode(JSON.stringify(privateAnswers)),
      intentProvided ? 1 : 0, reportedIntent, at,
      caseId, baseRevision, at);
    return Number(changed.changes) === 1;
  }

  setCaseIntent({ caseId, reportedIntent = null, at }) {
    return Number(this.db.prepare(`
      UPDATE intake_cases SET reported_intent = ?, updated_at = ?
      WHERE id = ? AND status = 'active'
    `).run(reportedIntent, at, caseId).changes) === 1;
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

  // A patient may switch the display language while the form is open. It is a presentation preference of
  // this case only: answers, revision and the operation ledger are untouched.
  setCaseLocale({ caseId, locale, at }) {
    return Number(this.db.prepare(`
      UPDATE intake_cases SET locale = ?, updated_at = ? WHERE id = ? AND status = 'active'
    `).run(locale, at, caseId).changes) === 1;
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
    return this.#submissionRow(
      this.db.prepare('SELECT * FROM intake_submissions WHERE case_id = ?').get(String(caseId)) ?? null,
    );
  }

  getSubmissionById(submissionId) {
    return this.#submissionRow(
      this.db.prepare('SELECT * FROM intake_submissions WHERE submission_id = ?').get(String(submissionId)) ?? null,
    );
  }

  // The receipt records the exact operation identity and state only. The answers live in the
  // authoritative clinical record; keeping a second plaintext copy here served no read path and would
  // have outlived every configured retention period.
  insertSubmission({ caseId, pharmacyId, submissionId, payloadHash, at }) {
    this.db.prepare(`
      INSERT INTO intake_submissions (case_id, pharmacy_id, submission_id, payload_hash, payload_json, state,
        attempts, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'prepared', 0, ?, ?)
    `).run(caseId, pharmacyId, submissionId, payloadHash, this.#encode('{}'), at, at);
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
    const MAX_REPLAY_TTL_MS = 15 * 60_000;
    const atMs = Number.isFinite(Date.parse(at)) ? Date.parse(at) : Date.now();
    const reqExpMs = Date.parse(expiresAt);
    const effectiveExpMs = Number.isFinite(reqExpMs)
      ? Math.min(Math.max(reqExpMs, atMs + 1000), atMs + MAX_REPLAY_TTL_MS)
      : atMs + MAX_REPLAY_TTL_MS;
    const effectiveExpiresAt = new Date(effectiveExpMs).toISOString();
    this.db.prepare('DELETE FROM intake_replays WHERE expires_at <= ?').run(at);
    const changed = this.db.prepare('INSERT OR IGNORE INTO intake_replays (request_id, seen_at, expires_at) VALUES (?, ?, ?)')
      .run(requestId, at, effectiveExpiresAt);
    return Number(changed.changes) === 1;
  }

  saveReplayResponse({ requestId, responseHeader, responseEnvelope, expiresAt, at }) {
    const MAX_REPLAY_TTL_MS = 15 * 60_000;
    const atMs = Number.isFinite(Date.parse(at)) ? Date.parse(at) : Date.now();
    const reqExpMs = Date.parse(expiresAt);
    const effectiveExpMs = Number.isFinite(reqExpMs)
      ? Math.min(Math.max(reqExpMs, atMs + 1000), atMs + MAX_REPLAY_TTL_MS)
      : atMs + MAX_REPLAY_TTL_MS;
    const effectiveExpiresAt = new Date(effectiveExpMs).toISOString();
    this.db.prepare(
      `UPDATE intake_replays
         SET response_header_json = ?, response_envelope_json = ?, expires_at = ?
       WHERE request_id = ?`,
    ).run(JSON.stringify(responseHeader), JSON.stringify(responseEnvelope), effectiveExpiresAt, requestId);
  }

  getReplayResponse({ requestId, at }) {
    this.db.prepare('DELETE FROM intake_replays WHERE expires_at <= ?').run(at);
    const row = this.db.prepare(
      'SELECT response_header_json, response_envelope_json, expires_at FROM intake_replays WHERE request_id = ?',
    ).get(requestId);
    if (!row || !row.response_header_json || !row.response_envelope_json) return null;
    try {
      return {
        responseHeader: JSON.parse(row.response_header_json),
        responseEnvelope: JSON.parse(row.response_envelope_json),
        expiresAt: row.expires_at,
      };
    } catch {
      return null;
    }
  }

  clearReplayResponse({ requestId }) {
    this.db.prepare('UPDATE intake_replays SET response_header_json = NULL, response_envelope_json = NULL WHERE request_id = ?')
      .run(requestId);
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
   *  - an abandoned form expires on its own `expires_at` (no patient visit needed) and is deleted after
   *    the grace period measured from that deadline;
   *  - a committed operation keeps its answers only until `receiptRetentionMs`, then every redundant
   *    transient answer copy is cleared while the case metadata stays for a still-valid tracking link;
   *  - a receipt in `prepared`/`committing`/`failed` is never deleted and keeps its answers/capability
   *    so no acknowledged or unacknowledged handoff can silently disappear before reconciliation.
   */
  purgeTransient({ at, graceMs = 24 * 60 * 60 * 1000, receiptRetentionMs = 30 * 24 * 60 * 60 * 1000 } = {}) {
    const cutoff = new Date(Date.parse(at) - graceMs).toISOString();
    const receiptCutoff = new Date(Date.parse(at) - receiptRetentionMs).toISOString();
    return this.tx(() => {
      // Older builds stored the full answers in the transient receipt. Remove any residual copy once the
      // configured committed-receipt retention has passed; the receipt identity/state is what remains
      // authoritative for idempotence and legacy-origin proof.
      const minimized = this.db.prepare(`
        UPDATE intake_submissions SET payload_json = '{}'
        WHERE payload_json != '{}' AND updated_at <= ?
      `).run(receiptCutoff);
      // A committed operation's answers are authoritative in the clinical record only. Once the
      // configured receipt retention has passed, clear every redundant transient answer copy even when
      // the case row itself is kept for a still-valid tracking link. Unresolved receipts keep theirs.
      const minimizedAnswers = this.db.prepare(`
        UPDATE intake_cases SET public_answers = '{}', private_answers = '{}'
        WHERE (public_answers != '{}' OR private_answers != '{}')
          AND id IN (
            SELECT case_id FROM intake_submissions WHERE state = 'committed' AND updated_at <= ?
          )
      `).run(receiptCutoff);
      // Tracking has its own configured lifetime, independent of the receipt/case retention.
      const tracking = this.db.prepare('DELETE FROM intake_tracking WHERE expires_at <= ?').run(at);
      // A terminal unsubmitted case is removed after the grace period, but a receipt in
      // prepared/committing/failed is never deleted, so no acknowledged or unacknowledged handoff can
      // silently disappear before reconciliation.
      const stale = this.db.prepare(`
        SELECT c.id, c.pharmacy_id, s.submission_id, s.consultation_id, s.updated_at AS receipt_updated_at
        FROM intake_cases c
        LEFT JOIN intake_submissions s ON s.case_id = c.id
        WHERE c.status IN ('expired','revoked') AND c.updated_at <= ?
          AND (s.case_id IS NULL OR (s.state = 'committed' AND s.updated_at <= ?))
      `).all(cutoff, receiptCutoff);
      // A normally submitted case is removed once its committed receipt has reached the configured
      // retention AND no still-valid tracking link needs the case row. The authoritative clinical record
      // and its exact id/hash/origin are never touched.
      const submitted = this.db.prepare(`
        SELECT c.id, c.pharmacy_id, s.submission_id, s.consultation_id, s.updated_at AS receipt_updated_at
        FROM intake_cases c
        JOIN intake_submissions s ON s.case_id = c.id
        WHERE c.status = 'submitted' AND s.state = 'committed' AND s.updated_at <= ?
          AND NOT EXISTS (
            SELECT 1 FROM intake_tracking t
            WHERE t.case_id = c.id AND t.revoked_at IS NULL AND t.expires_at > ?
          )
      `).all(receiptCutoff, at);
      // Housekeeping itself expires an abandoned active form, without waiting for the patient to open it:
      // the deadline is the case's own expires_at plus the existing grace period (not the purge time), so
      // repeated purges neither reset nor extend it. A case with any receipt is left alone; an accepted
      // operation is reconciled by the receipt rules above, never discarded as a draft.
      const abandoned = this.db.prepare(`
        SELECT c.id FROM intake_cases c
        WHERE c.status = 'active' AND c.expires_at <= ?
          AND NOT EXISTS (SELECT 1 FROM intake_submissions s WHERE s.case_id = c.id)
      `).all(cutoff);
      const purgedAtIso = new Date(Date.parse(at)).toISOString();
      const recordPurged = this.db.prepare(
        'INSERT OR IGNORE INTO intake_events (id, at, kind, case_id, pharmacy_id, meta_json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const row of [...stale, ...submitted, ...abandoned]) {
        if (row.submission_id && row.consultation_id && row.pharmacy_id) {
          const updatedMs = typeof row.receipt_updated_at === 'string' ? Date.parse(row.receipt_updated_at) : NaN;
          recordPurged.run(
            `purge-${row.id}`,
            purgedAtIso,
            'intake-purged-committed',
            row.id,
            row.pharmacy_id,
            JSON.stringify({
              submissionId: row.submission_id,
              consultationId: row.consultation_id,
              receiptUpdatedAt: Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : row.receipt_updated_at,
              receiptRetentionMs,
              purgedAt: purgedAtIso,
            }),
          );
        }
        this.db.prepare('DELETE FROM intake_submissions WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_operations WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_capabilities WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_tracking WHERE case_id = ?').run(row.id);
        this.db.prepare('DELETE FROM intake_cases WHERE id = ?').run(row.id);
      }
      // Expired capabilities of an unresolved handoff are kept: they are the only proof that lets the
      // patient finish an accepted operation, and the case/status still refuses any new submission.
      const capabilities = this.db.prepare(`
        DELETE FROM intake_capabilities
        WHERE expires_at <= ?
          AND case_id NOT IN (SELECT case_id FROM intake_submissions WHERE state != 'committed')
      `).run(new Date(Date.parse(at) - graceMs).toISOString());
      return {
        cases: stale.length + submitted.length + abandoned.length,
        capabilities: Number(capabilities.changes),
        tracking: Number(tracking.changes),
        minimized: Number(minimized.changes) + Number(minimizedAnswers.changes),
      };
    });
  }
}
