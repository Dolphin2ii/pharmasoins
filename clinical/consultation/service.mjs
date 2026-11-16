// Synthetic consultation service: patient accounts, two-layer consultations, payload-bound
// submission, notifications and the pharmacist read model. No graph, no provider unless configured,
// no mailer. Every method takes the account or pharmacy from a verified session supplied by HTTP.
import { createHash, randomBytes as nodeRandomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { fail } from '../identity.mjs';
import {
  LOCALES, isLocale, normalizeEmail, normalizePrivateAnswers, normalizeConsultationAnswers,
  buildSummary, presenceFlags,
} from './schema.mjs';
import { buildPrivateMatchers, redactPrivate as redactPrivateValue } from './privacy.mjs';
import { assistantStatus, runAssistantTurn, staticTurn, openingQuestion, closingQuestion } from './assistant.mjs';
import { catalogFor } from './i18n.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Fixed throwaway hash used to pay the scrypt cost on an unknown account. This is timing parity for
// the 401 body, not a security guarantee.
const TIMING_PARITY_HASH = `${'00'.repeat(16)}:${'00'.repeat(64)}`;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const OPERATION = /^[A-Za-z0-9-]{8,64}$/;
const SUBMISSION = /^[A-Za-z0-9-]{8,64}$/;
const PASSWORD_MIN = 10;
const PASSWORD_MAX = 256;
const MESSAGE_MAX = 2000;
const NOTE_MAX = 4000;
const SESSION_TTL = 8 * 60 * 60 * 1000;
const RESET_TTL = 30 * 60 * 1000;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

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

export function createConsultationService({
  store, now = () => new Date(), randomBytes = nodeRandomBytes,
  sessionTtlMs = SESSION_TTL, resetTtlMs = RESET_TTL,
  assistantTransport = null, apiKey = process.env.DEEPSEEK_API_KEY,
} = {}) {
  if (!store || typeof store.tx !== 'function') throw new Error('Persistent store required');
  if (!Number.isInteger(sessionTtlMs) || sessionTtlMs < 60_000) throw new Error('Invalid session TTL');
  if (!Number.isInteger(resetTtlMs) || resetTtlMs < 60_000) throw new Error('Invalid reset TTL');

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
    return { locale: account.locale, email: account.emailNormalized };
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

  function patientConsultationView(consultation) {
    return {
      id: consultation.id, status: consultation.status, locale: consultation.locale,
      revision: consultation.revision, pharmacyId: consultation.pharmacyId,
      publicAnswers: consultation.publicAnswers, privateAnswers: consultation.privateAnswers,
      summary: consultation.summary, submittedAt: consultation.submittedAt,
      completedAt: consultation.completedAt, followUp: consultation.followUp,
      updatedAt: consultation.updatedAt,
      redFlags: consultation.transcriptFlags?.redFlags ?? [],
      complete: consultation.transcriptFlags?.complete === true,
      requestedHuman: Boolean(consultation.transcriptFlags?.requestedHuman),
      submissionId: consultation.status === 'submitted' || consultation.status === 'completed'
        ? consultation.submissionId : null,
    };
  }

  function queueItem(consultation) {
    // Never any private value, answer text or transcript in a list payload.
    return {
      id: consultation.id, status: consultation.status, locale: consultation.locale,
      submittedAt: consultation.submittedAt, followUp: consultation.followUp,
    };
  }

  function createConsultation({ accountId, locale } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    if (!isLocale(locale)) return fail('invalid-locale');
    const consultation = { id: randomUUID(), accountId, locale, publicAnswers: {}, privateAnswers: {}, createdAt: stamp() };
    store.insertConsultation(consultation);
    const saved = store.getConsultation(consultation.id);
    return { ok: true, consultation: patientConsultationView(saved) };
  }

  function listConsultations({ accountId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return { ok: true, consultations: store.listConsultationsByAccount(accountId).map(queueItem) };
  }

  function getConsultation({ accountId, consultationId } = {}) {
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    const consultation = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    return { ok: true, consultation: patientConsultationView(consultation), assistant: status() };
  }

  function editable(consultation) {
    return consultation.status === 'draft' || consultation.status === 'interviewing';
  }

  function saveConsultation({
    accountId, consultationId, revision, publicAnswers, privateAnswers, operationId,
  } = {}) {
    const isNew = publicAnswers === undefined && privateAnswers === undefined;
    if (!isNew && (publicAnswers === undefined || privateAnswers === undefined)) return fail('invalid-input');
    const publicLayer = isNew ? { ok: true, answers: undefined } : normalizeConsultationAnswers(publicAnswers);
    if (!publicLayer.ok) return fail(publicLayer.code);
    const privateLayer = isNew ? { ok: true, answers: undefined } : normalizePrivateAnswers(privateAnswers);
    if (!privateLayer.ok) return fail(privateLayer.code);
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (typeof operationId !== 'string' || !OPERATION.test(operationId)) return fail('invalid-operation');
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    return store.tx(() => {
      const current = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!current) return fail('consultation-not-found');
      const nextPublic = publicLayer.answers ?? current.publicAnswers;
      const nextPrivate = privateLayer.answers ?? current.privateAnswers;
      const binding = sha256(canonicalJson({ revision, public: nextPublic, private: nextPrivate }));
      const existing = store.getSaveOperation(current.id, operationId);
      if (existing) {
        if (existing.bindingHash !== binding) return fail('operation-conflict');
        if (current.revision === existing.resultingRevision && editable(current)) {
          return {
            ok: true, revision: current.revision, status: current.status, idempotent: true,
            updatedAt: current.updatedAt,
          };
        }
        return fail('operation-already-used');
      }
      if (!editable(current)) return fail('already-submitted');
      if (current.revision !== revision) return fail('revision-conflict');
      const at = stamp();
      if (!store.updateDraftConsultation(current.id, accountId, revision, nextPublic, nextPrivate, operationId, binding, at)) {
        const latest = store.getConsultationForAccount(accountId, current.id);
        return fail(latest && !editable(latest) ? 'already-submitted' : 'revision-conflict');
      }
      store.insertSaveOperation({
        consultationId: current.id, operationId, bindingHash: binding,
        baseRevision: revision, resultingRevision: revision + 1, createdAt: at,
      });
      return { ok: true, revision: revision + 1, status: 'draft', updatedAt: at };
    });
  }

  function submitConsultation({
    accountId, consultationId, revision, pharmacyId, publicAnswers, privateAnswers, submissionId,
  } = {}) {
    const publicLayer = normalizeConsultationAnswers(publicAnswers, { requireComplete: true });
    if (!publicLayer.ok) return fail(publicLayer.code);
    const privateLayer = normalizePrivateAnswers(privateAnswers, { requireComplete: true });
    if (!privateLayer.ok) return fail(privateLayer.code);
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (typeof submissionId !== 'string' || !SUBMISSION.test(submissionId)) return fail('invalid-submission');
    if (!UUID.test(String(accountId ?? ''))) return fail('unauthenticated');
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy || !pharmacy.connected) return fail('pharmacy-unavailable');
    return store.tx(() => {
      const current = store.getConsultationForAccount(accountId, String(consultationId ?? ''));
      if (!current) return fail('consultation-not-found');
      const binding = sha256(canonicalJson({ public: publicLayer.answers, private: privateLayer.answers }));
      if (!editable(current)) {
        if (current.submissionId !== submissionId) return fail('already-submitted');
        if (current.submissionHash !== binding) return fail('submission-conflict');
        return {
          ok: true, status: current.status, idempotent: true, revision: current.revision,
          submittedAt: current.submittedAt,
        };
      }
      const transcriptFlags = current.transcriptFlags ?? { redFlags: [], requestedHuman: false };
      const summary = buildSummary(publicLayer.answers, { redFlags: transcriptFlags.redFlags, locale: current.locale });
      const at = stamp();
      if (!store.submitConsultation({
        id: current.id, accountId, revision, pharmacyId: pharmacy.id,
        publicAnswers: publicLayer.answers, privateAnswers: privateLayer.answers, summary,
        submissionId, submissionHash: binding, transcriptFlags, at,
      })) {
        const latest = store.getConsultationForAccount(accountId, current.id);
        if (latest && !editable(latest)) {
          if (latest.submissionId !== submissionId) return fail('already-submitted');
          if (latest.submissionHash !== binding) return fail('submission-conflict');
          return { ok: true, status: latest.status, idempotent: true, revision: latest.revision, submittedAt: latest.submittedAt };
        }
        return fail('revision-conflict');
      }
      store.addNotification({
        audience: 'staff', pharmacyId: pharmacy.id, consultationId: current.id,
        kind: 'consultation-submitted', payload: { consultationId: current.id, locale: current.locale },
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

  // The turn is computed outside the write transaction: a configured provider is an async call.
  async function assistantTurn({ accountId, consultationId, message } = {}) {
    const text = cleanText(message, MESSAGE_MAX);
    if (!text) return fail('invalid-message');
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
        // `complete` is persisted on the consultation, never inferred from the transcript, so the
        // closing question, the cap and a human request survive the patient's next answer and any
        // reload. The patient's line is still recorded; no question is asked again.
        if (flags.complete === true) {
          store.addMessage({
            consultationId: current.id, role: 'patient', locale: current.locale,
            content: redact(text, matchers), createdAt: stamp(),
          });
          return {
            ok: true, terminal: true, redFlags: [], requestedHuman: Boolean(flags.requestedHuman),
            consultation: current, messages: history(current),
          };
        }
        store.addMessage({
          consultationId: current.id, role: 'patient', locale: current.locale,
          content: redact(text, matchers), createdAt: stamp(),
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
          ok: true, complete: true, requestedHuman: false, nextQuestion: emergencyMessage(prepared.consultation.locale),
          redFlags: prepared.redFlags, closing: null, messages: prepared.messages, assistant: status(),
        };
      }
      if (prepared.terminal) {
        return {
          ok: true, complete: true, requestedHuman: prepared.requestedHuman, nextQuestion: '',
          redFlags: prepared.redFlags, closing: closingQuestion(prepared.consultation.locale),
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
      // for a human. Once terminal, no later turn calls the provider or stores a question again.
      const redFlags = Array.isArray(turn.redFlags) ? turn.redFlags : [];
      const emergency = redFlags.length > 0;
      const requestedHuman = Boolean(turn.requestedHuman);
      const terminal = emergency || Boolean(turn.complete) || requestedHuman;
      // The model's question is discarded for a red flag and for a human request; the fixed catalog
      // text is the only assistant reply in the emergency case.
      const content = emergency ? emergencyMessage(consultation.locale) : (requestedHuman ? '' : (turn.nextQuestion ?? ''));
      return store.tx(() => {
        // Re-read inside the write transaction: a submit that landed during the provider call must
        // not gain an assistant line.
        const fresh = store.getConsultationForAccount(accountId, consultation.id);
        if (!fresh || !editable(fresh)) return fail('already-submitted');
        if (content) {
          store.addMessage({
            consultationId: consultation.id, role: 'assistant', locale: consultation.locale,
            content, createdAt: stamp(),
          });
        }
        // `complete` is persisted so the interview cannot reopen after the patient answers the
        // closing question or reloads the page.
        store.db.prepare('UPDATE consultations SET transcript_flags = ? WHERE id = ?').run(JSON.stringify({
          redFlags, requestedHuman, complete: terminal,
        }), consultation.id);
        return {
          ok: true, complete: terminal, requestedHuman, nextQuestion: content,
          redFlags, closing: emergency || requestedHuman ? null : (turn.closing ?? null),
          messages: history(consultation), assistant: turn.status ?? status(),
        };
      });
    }
  }

  // ---- pharmacist side (pharmacyId comes from the verified staff session) ----
  function staffQueue({ pharmacyId, statuses } = {}) {
    const pharmacy = store.getPharmacy(String(pharmacyId ?? ''));
    if (!pharmacy) return fail('pharmacy-unavailable');
    const list = Array.isArray(statuses)
      ? statuses.filter((value) => ['draft', 'interviewing', 'submitted', 'booked', 'completed', 'cancelled'].includes(value))
      : ['submitted', 'booked'];
    return { ok: true, consultations: store.listConsultationsByPharmacy(pharmacy.id, list).map(queueItem) };
  }

  function staffCase({ pharmacyId, consultationId } = {}) {
    const consultation = store.getConsultationForPharmacy(String(pharmacyId ?? ''), String(consultationId ?? ''));
    if (!consultation) return fail('consultation-not-found');
    return {
      ok: true,
      consultation: {
        id: consultation.id, status: consultation.status, locale: consultation.locale,
        revision: consultation.revision, submittedAt: consultation.submittedAt,
        completedAt: consultation.completedAt, followUp: consultation.followUp,
        privateAnswers: consultation.privateAnswers, publicAnswers: consultation.publicAnswers,
        summary: consultation.summary,
      },
      messages: store.listMessages(consultation.id),
      notes: store.listNotes(consultation.id),
      assistant: status(),
    };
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
        return { ok: true, status: 'completed', notes: store.listNotes(consultation.id) };
      });
    } catch (error) {
      if (error === refused) return fail('not-submittable');
      throw error;
    }
  }

  function notificationCount({ pharmacyId } = {}) {
    return { ok: true, count: store.countUnreadNotifications(String(pharmacyId ?? '')) };
  }

  function markNotificationsRead({ pharmacyId } = {}) {
    return { ok: true, marked: store.markNotificationsRead(String(pharmacyId ?? ''), stamp()) };
  }

  function assistantStatusView() {
    return { ok: true, ...status(), opening: openingQuestion('fr') };
  }

  return {
    register, login, sessionFromToken, logout, requestReset, issueResetToken, resetPassword,
    listPharmacies, createConsultation, listConsultations, getConsultation, saveConsultation,
    submitConsultation, startInterview, assistantTurn, assistantStatus: assistantStatusView,
    staffQueue, staffCase, staffAddNote, staffComplete, notificationCount, markNotificationsRead,
    hashPassword, verifyPassword,
  };
}

export { LOCALES };
