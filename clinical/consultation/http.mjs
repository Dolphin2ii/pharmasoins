// HTTP boundary for the synthetic consultation module, mounted under /consultation on the existing
// collecte server. Two independent cookies: the patient session (opaque token, Path=/consultation)
// and a staff session using the same staff accounts and scrypt hashes as collecte, with its own
// cookie and a signature derived from a distinct purpose string. Mutations require origin + CSRF.
import express from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isIP } from 'node:net';
import { LOCALES, isLocale, PRIVATE_FIELDS, CONSULTATION_QUESTIONS, STATUSES } from './schema.mjs';
import { CATALOG, redFlagLabel } from './i18n.mjs';
import { verifyStaffPassword } from '../collecte-http.mjs';

const PATIENT_COOKIE = 'consultation_patient';
const STAFF_COOKIE = 'consultation_staff';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const BODY_LIMIT = 64 * 1024;
const PUBLIC_DIR = fileURLToPath(new URL('../public/consultation/', import.meta.url));
const HEADERS = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const TRUSTED_PROXIES = new Set((process.env.AIPHARM_TRUSTED_PROXIES || '127.0.0.1,::1,::ffff:127.0.0.1,172.18.0.1,::ffff:172.18.0.1')
  .split(',').map((value) => value.trim()).filter(Boolean));
const STATUS_SET = new Set(STATUSES);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

// Server-rendered window label for the print document and the print-only surfaces. The browsers
// format their own labels from the epoch values.
function windowLabel(locale, block) {
  const tag = isLocale(locale) ? locale : 'fr';
  const date = new Intl.DateTimeFormat(tag, { timeZone: 'America/Toronto', dateStyle: 'medium' }).format(new Date(block.startsAt));
  const time = (ms) => new Intl.DateTimeFormat(tag, { timeZone: 'America/Toronto', timeStyle: 'short' }).format(new Date(ms));
  return `${date} ${time(block.startsAt)}–${time(block.endsAt)}`;
}

function clientKey(req) {
  const peer = String(req.socket?.remoteAddress || '');
  const forwarded = req.headers?.['x-real-ip'];
  return TRUSTED_PROXIES.has(peer) && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : (peer || 'unknown');
}

export function createConsultationApp({
  store, service, staffAccounts, sessionKey, origin = 'https://aipharmagent.com',
  now = () => new Date(), secureCookies = true, loginLimit = 10, patientLimit = 120, staffLimit = 300,
} = {}) {
  if (!store || typeof store.tx !== 'function') throw new Error('Consultation store required');
  if (!service || typeof service.sessionFromToken !== 'function') throw new Error('Consultation service required');
  if (!isObject(staffAccounts) || Object.keys(staffAccounts).length === 0) throw new Error('Staff accounts required');
  for (const [username, account] of Object.entries(staffAccounts)) {
    if (!isObject(account) || typeof account.pharmacyId !== 'string') throw new Error('Staff account/pharmacy required');
    if (typeof account.hash !== 'string' || !account.hash.includes(':')) throw new Error('Staff credential hash required');
    if (!username || username.length > 60) throw new Error('Invalid staff username');
  }
  if (!Buffer.isBuffer(sessionKey) || sessionKey.length < 32) throw new Error('Session signing key required');
  const httpLoopback = !secureCookies && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  if (typeof origin !== 'string' || (!origin.startsWith('https://') && !httpLoopback)) throw new Error('HTTPS origin required');

  const patientKey = createHmac('sha256', sessionKey).update('aipharmagent-consultation-patient-session-v1').digest();
  const staffKey = createHmac('sha256', sessionKey).update('aipharmagent-consultation-staff-session-v1').digest();
  const buckets = new Map();
  const router = express.Router();

  const sign = (value, key) => createHmac('sha256', key).update(value).digest('base64url');
  const patientCookieValue = (token) => `${token}.${sign(token, patientKey)}`;

  function readCookie(req, name) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
      const index = part.indexOf('=');
      if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
    }
    return null;
  }

  function readPatient(req) {
    const raw = readCookie(req, PATIENT_COOKIE);
    if (!raw) return null;
    const [token, signature] = raw.split('.');
    if (!token || !signature) return null;
    const expected = sign(token, patientKey);
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return service.sessionFromToken(token);
  }

  function readStaff(req) {
    const raw = readCookie(req, STAFF_COOKIE);
    if (!raw) return null;
    const [payload, signature] = raw.split('.');
    if (!payload || !signature) return null;
    const a = Buffer.from(signature);
    const b = Buffer.from(sign(payload, staffKey));
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    let session;
    try { session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
    if (!session || typeof session.sid !== 'string' || typeof session.uid !== 'string'
      || typeof session.pid !== 'string' || typeof session.csrf !== 'string'
      || !Number.isFinite(session.exp) || session.exp <= now().getTime()) return null;
    if (!Object.hasOwn(staffAccounts, session.uid) || staffAccounts[session.uid].pharmacyId !== session.pid) return null;
    if (store.isStaffSessionRevoked(session.sid)) return null;
    return session;
  }

  function sameSecret(given, expected) {
    if (typeof given !== 'string' || !given) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function cookie(name, value, maxAge) {
    const parts = [`${name}=${value}`, 'Path=/consultation', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
    if (secureCookies) parts.push('Secure');
    return parts.join('; ');
  }

  function json(res, status, body) {
    res.set(HEADERS).status(status).json(body);
  }

  function statusFor(result) {
    if (!result || result.ok) return 200;
    if (['unauthenticated', 'invalid-credentials'].includes(result.code)) return 401;
    if (['csrf-refused', 'origin-refused'].includes(result.code)) return 403;
    if (['consultation-not-found', 'account-not-found', 'pharmacy-unavailable', 'slot-not-found'].includes(result.code)) return 404;
    if (['account-exists', 'reset-invalid', 'note-required', 'not-submittable', 'already-submitted',
      'turn-in-progress', 'submission-conflict', 'operation-conflict', 'operation-already-used',
      'revision-conflict', 'slot-taken', 'slot-exists', 'hold-expired', 'not-bookable'].includes(result.code)) return 409;
    if (result.code === 'mail-unavailable') return 409;
    return 400;
  }

  function authenticatedPatient(req) {
    return readPatient(req);
  }

  function rateLimited(req, res, bucket, limit) {
    const at = Date.now();
    if (buckets.size > 1000) for (const [key, value] of buckets) if (value.until <= at) buckets.delete(key);
    const key = `${bucket}:${clientKey(req)}`;
    const current = buckets.get(key);
    const slot = !current || current.until <= at ? { count: 0, until: at + 60_000 } : current;
    if (slot.count >= limit || buckets.size >= 2000) {
      json(res, 429, { ok: false, code: 'rate-limited' });
      return true;
    }
    slot.count += 1;
    buckets.set(key, slot);
    return false;
  }

  const originAllowed = (req) => req.headers.origin === undefined || req.headers.origin === origin;

  function page(res, file) {
    res.set({ ...HEADERS, 'content-security-policy': CSP }).sendFile(`${PUBLIC_DIR}${file}`);
  }

  router.use((req, res, next) => {
    if (req.headers['content-length'] && Number(req.headers['content-length']) > BODY_LIMIT) {
      return json(res, 413, { ok: false, code: 'body-too-large' });
    }
    if (req.path.startsWith('/api/') && req.method === 'POST'
      && !String(req.headers['content-type'] || '').startsWith('application/json')) {
      return json(res, 415, { ok: false, code: 'content-type-required' });
    }
    next();
  });
  router.use(express.json({ limit: BODY_LIMIT, strict: true, type: 'application/json' }));
  router.use((req, res, next) => {
    if (req.path.startsWith('/api/') && req.method !== 'POST' && req.method !== 'GET') {
      return json(res, 405, { ok: false, code: 'method-not-allowed' });
    }
    next();
  });

  // ---- patient accounts ----
  function patientWrite(handler) {
    return (req, res) => {
      if (rateLimited(req, res, 'patient', patientLimit)) return;
      if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
      const session = authenticatedPatient(req);
      if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
      if (!sameSecret(req.headers['x-consultation-csrf'], session.session.csrf)) {
        return json(res, 403, { ok: false, code: 'csrf-refused' });
      }
      const result = handler({ account: session.account, session: session.session, body: isObject(req.body) ? req.body : {}, req });
      json(res, statusFor(result), result);
    };
  }

  router.post('/api/accounts/register', (req, res) => {
    if (rateLimited(req, res, 'register', loginLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const body = isObject(req.body) ? req.body : {};
    const result = service.register({ email: body.email, password: body.password, locale: body.locale });
    if (result.ok) res.append('Set-Cookie', cookie(PATIENT_COOKIE, patientCookieValue(result.token), Math.floor(SESSION_TTL_MS / 1000)));
    return json(res, statusFor(result), result.ok ? { ok: true, csrf: result.csrf, account: result.account } : result);
  });

  router.post('/api/accounts/login', (req, res) => {
    if (rateLimited(req, res, 'login', loginLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const body = isObject(req.body) ? req.body : {};
    const result = service.login({ email: body.email, password: body.password });
    if (result.ok) res.append('Set-Cookie', cookie(PATIENT_COOKIE, patientCookieValue(result.token), Math.floor(SESSION_TTL_MS / 1000)));
    return json(res, statusFor(result), result.ok ? { ok: true, csrf: result.csrf, account: result.account } : result);
  });

  router.post('/api/accounts/logout', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const session = authenticatedPatient(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    if (!sameSecret(req.headers['x-consultation-csrf'], session.session.csrf)) {
      return json(res, 403, { ok: false, code: 'csrf-refused' });
    }
    const result = service.logout({ session: session.session });
    if (result.ok) res.append('Set-Cookie', cookie(PATIENT_COOKIE, '', 0));
    json(res, statusFor(result), result);
  });

  router.post('/api/accounts/forgot', (req, res) => {
    if (rateLimited(req, res, 'forgot', loginLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    // No mailer: refuse explicitly, create nothing, echo nothing.
    const result = service.requestReset();
    json(res, statusFor(result), result);
  });

  router.post('/api/accounts/reset', (req, res) => {
    if (rateLimited(req, res, 'reset', loginLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const body = isObject(req.body) ? req.body : {};
    const result = service.resetPassword({ token: body.token, password: body.password });
    json(res, statusFor(result), result);
  });

  router.get('/api/session', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    const session = authenticatedPatient(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    json(res, 200, { ok: true, csrf: session.session.csrf, account: { locale: session.account.locale, email: session.account.emailNormalized } });
  });

  router.get('/api/status', (_req, res) => {
    const assistant = service.assistantStatus();
    json(res, 200, {
      ok: true, mode: 'synthetic-test', clinicalReady: false, realPatientData: false,
      assistant: assistant.assistant, provider: assistant.provider, instructions: assistant.instructions,
      mail: 'unavailable', translation: { review: 'draft-unreviewed', locales: LOCALES },
      graph: { patientWrites: false }, loi25: 'not-certified',
    });
  });

  router.get('/api/pharmacies', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    const result = service.listPharmacies();
    json(res, statusFor(result), result);
  });

  router.get('/api/consultations', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    const session = authenticatedPatient(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    const result = service.listConsultations({ accountId: session.account.id });
    json(res, statusFor(result), result);
  });

  router.post('/api/consultations', patientWrite(({ account, body }) => service.createConsultation({ accountId: account.id, locale: body.locale })));

  router.get('/api/consultations/:id', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    const session = authenticatedPatient(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    const result = service.getConsultation({ accountId: session.account.id, consultationId: req.params.id });
    json(res, statusFor(result), result);
  });

  router.post('/api/consultations/:id/save', patientWrite(({ account, body, req }) => service.saveConsultation({
    accountId: account.id, consultationId: req.params.id, revision: body.revision,
    publicAnswers: body.publicAnswers, privateAnswers: body.privateAnswers, operationId: body.operationId,
  })));

  router.post('/api/consultations/:id/submit', patientWrite(({ account, body, req }) => service.submitConsultation({
    accountId: account.id, consultationId: req.params.id, revision: body.revision,
    pharmacyId: body.pharmacyId, publicAnswers: body.publicAnswers, privateAnswers: body.privateAnswers,
    submissionId: body.submissionId,
  })));

  router.post('/api/consultations/:id/assistant/start', patientWrite(({ account, req }) => service.startInterview({
    accountId: account.id, consultationId: req.params.id,
  })));

  router.post('/api/consultations/:id/assistant/turn', (req, res) => {
    if (rateLimited(req, res, 'assistant', patientLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const session = authenticatedPatient(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    if (!sameSecret(req.headers['x-consultation-csrf'], session.session.csrf)) {
      return json(res, 403, { ok: false, code: 'csrf-refused' });
    }
    const body = isObject(req.body) ? req.body : {};
    service.assistantTurn({ accountId: session.account.id, consultationId: req.params.id, message: body.message })
      .then((result) => json(res, statusFor(result), result))
      .catch(() => json(res, 500, { ok: false, code: 'internal-error' }));
  });

  // ---- staff (same staff accounts as collecte, separate cookie path) ----
  router.post('/api/staff/login', (req, res) => {
    if (rateLimited(req, res, 'staff-login', loginLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const body = isObject(req.body) ? req.body : {};
    const account = typeof body.username === 'string' && Object.hasOwn(staffAccounts, body.username) ? staffAccounts[body.username] : undefined;
    if (!account || !verifyStaffPassword(body.password, account.hash)) {
      return json(res, 401, { ok: false, code: 'invalid-credentials' });
    }
    const session = {
      sid: randomBytes(18).toString('base64url'), pid: account.pharmacyId, uid: body.username,
      csrf: randomBytes(18).toString('base64url'), exp: now().getTime() + SESSION_TTL_MS,
    };
    const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
    res.append('Set-Cookie', cookie(STAFF_COOKIE, `${payload}.${sign(payload, staffKey)}`, Math.floor(SESSION_TTL_MS / 1000)));
    json(res, 200, { ok: true, csrf: session.csrf, pharmacyId: session.pid });
  });

  router.post('/api/staff/logout', (req, res) => {
    if (rateLimited(req, res, 'staff', staffLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const session = readStaff(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    if (!sameSecret(req.headers['x-consultation-csrf'], session.csrf)) return json(res, 403, { ok: false, code: 'csrf-refused' });
    store.revokeStaffSession(session.sid, now().toISOString());
    res.append('Set-Cookie', cookie(STAFF_COOKIE, '', 0));
    json(res, 200, { ok: true });
  });

  router.get('/api/staff/session', (req, res) => {
    if (rateLimited(req, res, 'staff', staffLimit)) return;
    const session = readStaff(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    json(res, 200, { ok: true, csrf: session.csrf, pharmacyId: session.pid, username: session.uid });
  });

  function staffRead(handler) {
    return (req, res) => {
      if (rateLimited(req, res, 'staff', staffLimit)) return;
      const session = readStaff(req);
      if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
      const result = handler(session, req);
      json(res, statusFor(result), result);
    };
  }

  function staffWrite(handler) {
    return (req, res) => {
      if (rateLimited(req, res, 'staff', staffLimit)) return;
      if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
      const session = readStaff(req);
      if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
      if (!sameSecret(req.headers['x-consultation-csrf'], session.csrf)) return json(res, 403, { ok: false, code: 'csrf-refused' });
      const result = handler(session, req, isObject(req.body) ? req.body : {});
      json(res, statusFor(result), result);
    };
  }

  router.get('/api/staff/queue', staffRead((session, req) => {
    const statuses = String(req.query.status || '').split(',').map((value) => value.trim()).filter((value) => STATUS_SET.has(value));
    return service.staffQueue({ pharmacyId: session.pid, statuses });
  }));

  router.get('/api/staff/consultations/:id', staffRead((session, req) => service.staffCase({
    pharmacyId: session.pid, consultationId: req.params.id,
  })));

  router.post('/api/staff/consultations/:id/notes', staffWrite((session, req, body) => service.staffAddNote({
    pharmacyId: session.pid, consultationId: req.params.id, staffUser: session.uid, body: body.body,
  })));

  router.post('/api/staff/consultations/:id/complete', staffWrite((session, req, body) => service.staffComplete({
    pharmacyId: session.pid, consultationId: req.params.id, staffUser: session.uid,
    note: body.note, followUp: body.followUp === true,
  })));

  router.get('/api/staff/notifications/count', staffRead((session) => service.notificationCount({ pharmacyId: session.pid })));
  router.get('/api/staff/notifications', staffRead((session) => ({ ok: true, notifications: store.listNotifications(session.pid) })));
  router.post('/api/staff/notifications/read', staffWrite((session) => service.markNotificationsRead({ pharmacyId: session.pid })));

  // ---- callback calendar ----
  // A block id is never enough on its own: every handler re-derives the pharmacy or the account from
  // the session, and the service re-checks that the block, the consultation and the caller agree.
  router.get('/api/calendar/patient/blocks', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    const session = authenticatedPatient(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    const result = service.patientCalendar({
      accountId: session.account.id, consultationId: String(req.query.consultationId || ''),
    });
    json(res, statusFor(result), result);
  });

  router.post('/api/calendar/patient/blocks/:id/hold', patientWrite(({ account, body, req }) => service.patientHoldBlock({
    accountId: account.id, consultationId: body.consultationId, blockId: req.params.id,
  })));

  router.post('/api/calendar/patient/blocks/:id/confirm', patientWrite(({ account, body, req }) => service.patientConfirmBlock({
    accountId: account.id, consultationId: body.consultationId, blockId: req.params.id,
  })));

  router.post('/api/calendar/patient/consultations/:id/cancel', patientWrite(({ account, req }) => service.patientCancelBooking({
    accountId: account.id, consultationId: req.params.id,
  })));

  router.get('/api/calendar/patient/notifications', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    const session = authenticatedPatient(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    const result = service.patientNotifications({ accountId: session.account.id });
    json(res, statusFor(result), result);
  });

  router.post('/api/calendar/patient/notifications/read', patientWrite(({ account }) => (
    service.markPatientNotificationsRead({ accountId: account.id })
  )));

  router.get('/api/calendar/staff/blocks', staffRead((session, req) => service.staffBlocks({
    pharmacyId: session.pid, from: Number(req.query.from) || undefined, to: Number(req.query.to) || undefined,
  })));

  router.post('/api/calendar/staff/blocks', staffWrite((session, req, body) => service.staffCreateBlocks({
    pharmacyId: session.pid, staffUser: session.uid, startsAt: body.startsAt, count: body.count,
  })));

  router.post('/api/calendar/staff/blocks/:id/cancel', staffWrite((session, req) => service.staffCancelBlock({
    pharmacyId: session.pid, blockId: req.params.id,
  })));

  router.post('/api/calendar/staff/consultations/:id/move', staffWrite((session, req, body) => service.staffMoveBooking({
    pharmacyId: session.pid, consultationId: req.params.id, blockId: body.blockId,
  })));

  // ---- print / PDF ----
  // Patient-authored content only: consultation answers, fixed question labels, red-flag labels
  // rendered from the stored codes, dates, pharmacy and the unverified notice. No assistant prose,
  // no summary narrative and never the private layer. The booked window is a fixed label plus the
  // patient's own booking time, so it is allowed.
  function printDocument({ consultation, pharmacyName, locale }) {
    const c = CATALOG[isLocale(locale) ? locale : 'fr'];
    const summary = consultation.summary ?? { redFlags: [], missing: [], unverified: true };
    const booking = store.bookedBlockForConsultation(consultation.id);
    const questions = CONSULTATION_QUESTIONS.filter((question) => consultation.publicAnswers?.[question.id] !== undefined);
    const answerLabel = (question, value) => {
      const label = c.questions[question.id];
      const options = c.enum?.[question.id];
      if (options && typeof value === 'string' && options[value]) return options[value];
      return String(value);
    };
    const rows = questions.map((question) => (
      `<dt>${escapeHtml(c.questions[question.id].q)}</dt><dd>${escapeHtml(answerLabel(question, consultation.publicAnswers[question.id]))}</dd>`
    )).join('');
    const redFlags = (summary.redFlags ?? []).map((code) => `<li>${escapeHtml(redFlagLabel(locale, code))}</li>`).join('');
    const missing = (summary.missing ?? []).map((id) => (
      `<li>${escapeHtml(c.questions[id]?.q ?? id)}</li>`
    )).join('');
    return `<!doctype html><html lang="${escapeHtml(locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(c.print.title)}</title><link rel="stylesheet" href="/consultation/assets/consultation.css">
</head><body class="print-page">
<header><h1>${escapeHtml(c.print.title)}</h1><p class="banner">${escapeHtml(c.banner)}</p></header>
<main>
<p><strong>${escapeHtml(c.print.pharmacy)}:</strong> ${escapeHtml(pharmacyName)}</p>
<p><strong>${escapeHtml(c.print.date)}:</strong> ${escapeHtml(consultation.submittedAt ?? '')}</p>
${booking ? `<p><strong>${escapeHtml(c.calendar.bookingWindow)}:</strong> ${escapeHtml(windowLabel(locale, booking))}</p>
<p class="notice">${escapeHtml(c.calendar.note)}</p>` : ''}
<p class="notice">${escapeHtml(c.print.unverified)}</p>
${redFlags ? `<section class="red-flags"><h2>${escapeHtml(c.print.redFlags)}</h2><ul>${redFlags}</ul></section>` : ''}
<h2>${escapeHtml(c.draft.consultTitle)}</h2><dl class="summary-list">${rows}</dl>
${missing ? `<section><h2>${escapeHtml(c.print.missing)}</h2><ul>${missing}</ul></section>` : ''}
<p class="muted">${escapeHtml(c.print.privateOmitted)}</p>
</main>
<footer><p class="muted">${escapeHtml(c.print.footer)}</p></footer>
<p class="no-print"><button type="button" onclick="window.print()">${escapeHtml(c.print.printAction)}</button></p>
</body></html>`;
  }

  router.get('/print/:id', (req, res) => {
    if (rateLimited(req, res, 'patient', patientLimit)) return;
    const pharmacyName = (id) => store.getPharmacy(id)?.name ?? '';
    const patient = authenticatedPatient(req);
    if (patient) {
      const result = service.getConsultation({ accountId: patient.account.id, consultationId: req.params.id });
      if (result.ok) {
        res.set({ ...HEADERS, 'content-security-policy': CSP }).type('text/html; charset=utf-8')
          .send(printDocument({
            consultation: result.consultation, pharmacyName: pharmacyName(result.consultation.pharmacyId),
            locale: result.consultation.locale,
          }));
        return;
      }
    }
    const staff = readStaff(req);
    if (staff) {
      const result = service.staffCase({ pharmacyId: staff.pid, consultationId: req.params.id });
      if (result.ok) {
        res.set({ ...HEADERS, 'content-security-policy': CSP }).type('text/html; charset=utf-8')
          .send(printDocument({
            consultation: result.consultation, pharmacyName: pharmacyName(staff.pid),
            locale: result.consultation.locale,
          }));
        return;
      }
    }
    res.set({ ...HEADERS, 'content-security-policy': CSP }).status(404).type('text/plain; charset=utf-8')
      .send('Not found');
  });

  // ---- native fallback (no JavaScript) ----
  router.all('/native-refusal', (req, res) => {
    if (rateLimited(req, res, 'native', 30)) return;
    if (req.method !== 'POST') return res.set(HEADERS).status(405).type('text/plain; charset=utf-8').send('Method not allowed');
    req.resume();
    res.set({ ...HEADERS, 'content-security-policy': CSP }).status(200).type('text/html; charset=utf-8')
      .sendFile(`${PUBLIC_DIR}native-refusal.html`);
  });

  // ---- pages and static assets ----
  router.get('/definition.js', (_req, res) => {
    const definition = {
      locales: LOCALES,
      statuses: STATUSES,
      privateFields: Object.fromEntries(Object.entries(PRIVATE_FIELDS).map(([id, definitionValue]) => [id, definitionValue])),
      questions: CONSULTATION_QUESTIONS,
    };
    res.type('application/javascript').set({ ...HEADERS, 'content-security-policy': CSP })
      .send(`export const DEFINITION = ${JSON.stringify(definition)};\n`);
  });
  router.get('/i18n.js', (_req, res) => {
    res.type('application/javascript').set({ ...HEADERS, 'content-security-policy': CSP })
      .send(`export const CATALOG = ${JSON.stringify(CATALOG)};\nexport const LOCALES = ${JSON.stringify(LOCALES)};\n`);
  });
  router.use('/assets', express.static(PUBLIC_DIR, {
    index: false, dotfiles: 'deny', etag: false, maxAge: 0,
    setHeaders(res) { res.set({ ...HEADERS, 'content-security-policy': CSP }); },
  }));
  router.get('/', (_req, res) => page(res, 'patient.html'));
  router.get('/patient', (_req, res) => page(res, 'patient.html'));
  router.get('/staff', (_req, res) => page(res, 'staff.html'));

  router.use((_req, res) => json(res, 404, { ok: false, code: 'not-found' }));
  router.use((error, _req, res, _next) => {
    // A tagged write lock is a retryable conflict, not a malformed request: nothing was written.
    if (error?.busy === true) return json(res, 409, { ok: false, code: 'busy' });
    const status = error?.type === 'entity.too.large' ? 413 : 400;
    json(res, status, { ok: false, code: status === 413 ? 'body-too-large' : 'invalid-request' });
  });
  return router;
}

// Mount the module on the existing collecte app without changing /collecte/.
export function mountConsultation(app, options) {
  const router = createConsultationApp(options);
  app.use((req, res, next) => {
    if (req.path === '/consultation') return res.redirect(308, '/consultation/');
    next();
  });
  app.use('/consultation', router);
  return app;
}
