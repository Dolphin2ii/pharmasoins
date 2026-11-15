// Synthetic-test HTTP boundary. Staff authentication is a server-verified scrypt credential
// followed by a signed HttpOnly cookie; the pharmacy is taken only from that verified cookie.
// Caller-supplied headers, query parameters and bodies never select a tenant. The pad API is
// POST-only and token-driven, so a GET, preview or scanner fetch cannot consume an invitation.
import express from 'express';
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { FORM_VERSION, LANGUAGES } from './collecte-schema.mjs';
import { CATALOG } from './i18n.mjs';

const COOKIE = 'collecte_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const BODY_LIMIT = 64 * 1024;
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const HEADERS = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const TRUSTED_PROXIES = new Set((process.env.AIPHARM_TRUSTED_PROXIES || '127.0.0.1,::1,::ffff:127.0.0.1,172.18.0.1,::ffff:172.18.0.1')
  .split(',').map((value) => value.trim()).filter(Boolean));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function clientKey(req) {
  const peer = String(req.socket?.remoteAddress || '');
  const forwarded = req.headers?.['x-real-ip'];
  return TRUSTED_PROXIES.has(peer) && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : (peer || 'unknown');
}

export function verifyStaffPassword(password, encoded) {
  const [salt, hex] = String(encoded || '').split(':');
  if (!salt || !/^[a-f0-9]{128}$/.test(hex || '') || typeof password !== 'string' || password.length > 256) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, expected);
}

export function createCollecteApp({
  services, staffAccounts, sessionKey, staffSessionRevocation, origin = 'https://aipharmagent.com',
  now = () => new Date(), loginLimit = 10, padLimit = 120, staffLimit = 300, secureCookies = true,
} = {}) {
  if (!isObject(services) || Object.keys(services).length === 0) throw new Error('Services required');
  for (const [id, service] of Object.entries(services)) {
    if (service.pharmacyId !== id) throw new Error('Service/pharmacy mismatch');
  }
  // Each verified account is bound to one pharmacy on the server. The request never selects a tenant.
  if (!isObject(staffAccounts) || Object.keys(staffAccounts).length === 0) throw new Error('Staff accounts required');
  for (const [username, account] of Object.entries(staffAccounts)) {
    if (!isObject(account) || !services[account.pharmacyId]) throw new Error('Staff account/pharmacy mismatch');
    if (typeof account.hash !== 'string' || !account.hash.includes(':')) throw new Error('Staff credential hash required');
    if (!username || username.length > 60) throw new Error('Invalid staff username');
  }
  if (!Buffer.isBuffer(sessionKey) || sessionKey.length < 32) throw new Error('Session signing key required');
  const httpLoopback = !secureCookies && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  if (typeof origin !== 'string' || (!origin.startsWith('https://') && !httpLoopback)) throw new Error('HTTPS origin required');

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  const buckets = new Map();
  const revoked = new Set();
  const revocation = staffSessionRevocation ?? {
    isRevoked: (sid) => revoked.has(sid),
    revoke: (sid) => revoked.add(sid),
  };
  if (typeof revocation.isRevoked !== 'function' || typeof revocation.revoke !== 'function') {
    throw new Error('Invalid staff session revocation adapter');
  }

  // Native form fallback: a browser without JavaScript (or with a failed module) posts here.
  // The body is discarded unparsed and never echoed or redirected; no credential enters the URL.
  app.all('/native-refusal', (req, res) => {
    if (rateLimited(req, res, 'native', 30)) return;
    if (req.method !== 'POST') {
      res.set(HEADERS).status(405).type('text/plain; charset=utf-8').send('Method not allowed');
      return;
    }
    req.resume();
    res.set({ ...HEADERS, 'content-security-policy': CSP })
      .status(200).type('text/html; charset=utf-8')
      .sendFile(`${PUBLIC_DIR}native-refusal.html`);
  });

  function rateLimited(req, res, bucket, limit) {
    const at = Date.now();
    if (buckets.size > 1000) {
      for (const [key, value] of buckets) if (value.until <= at) buckets.delete(key);
    }
    const key = `${bucket}:${clientKey(req)}`;
    const current = buckets.get(key);
    const slot = !current || current.until <= at ? { count: 0, until: at + 60_000 } : current;
    if (slot.count >= limit || buckets.size >= 2000) {
      res.set(HEADERS).status(429).json({ ok: false, code: 'rate-limited' });
      return true;
    }
    slot.count += 1;
    buckets.set(key, slot);
    return false;
  }

  const sign = (payload) => createHmac('sha256', sessionKey).update(payload).digest('base64url');
  const encodeSession = (session) => {
    const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
    return `${payload}.${sign(payload)}`;
  };
  function readSession(req) {
    const header = req.headers.cookie || '';
    let raw = '';
    for (const part of header.split(';')) {
      const index = part.indexOf('=');
      if (index > 0 && part.slice(0, index).trim() === COOKIE) raw = part.slice(index + 1).trim();
    }
    if (!raw) return null;
    const [payload, signature] = raw.split('.');
    if (!payload || !signature) return null;
    const expected = sign(payload);
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    let session;
    try { session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
    if (!session || typeof session.sid !== 'string' || typeof session.pid !== 'string'
      || typeof session.uid !== 'string' || typeof session.csrf !== 'string'
      || !Number.isFinite(session.exp) || session.exp <= now().getTime()) return null;
    if (!Object.hasOwn(services, session.pid) || !Object.hasOwn(staffAccounts, session.uid) || staffAccounts[session.uid].pharmacyId !== session.pid) return null;
    if (revocation.isRevoked(session.sid)) return null;
    return session;
  }

  function sameSecret(given, expected) {
    if (typeof given !== 'string' || !given) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function setCookie(res, value, maxAge) {
    const parts = [`${COOKIE}=${value}`, 'Path=/collecte', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
    if (secureCookies) parts.push('Secure');
    res.append('Set-Cookie', parts.join('; '));
  }

  function json(res, status, body) {
    res.set(HEADERS).status(status).json(body);
  }

  function statusFor(result) {
    if (result.ok) return 200;
    if (['patient-not-found', 'invitation-not-found', 'session-not-found', 'invitation-unavailable', 'session-unavailable'].includes(result.code)) return 404;
    if (['confirmation-required', 'ambiguous-identity', 'identity-conflict', 'invitation-not-pending', 'mismatch-limit', 'revision-conflict', 'already-submitted', 'submission-conflict', 'busy', 'operation-conflict', 'operation-already-used'].includes(result.code)) return 409;
    return 400;
  }

  function originAllowed(req) {
    const originHeader = req.headers.origin;
    return originHeader === undefined || originHeader === origin;
  }

  // Pre-parse byte bound and JSON-only API bodies. Nginx also caps /collecte/ at 64 KiB.
  app.use((req, res, next) => {
    if (req.headers['content-length'] && Number(req.headers['content-length']) > BODY_LIMIT) {
      return json(res, 413, { ok: false, code: 'body-too-large' });
    }
    if (req.path.startsWith('/api/') && req.method === 'POST'
      && !String(req.headers['content-type'] || '').startsWith('application/json')) {
      return json(res, 415, { ok: false, code: 'content-type-required' });
    }
    next();
  });
  app.use(express.json({ limit: BODY_LIMIT, strict: true, type: 'application/json' }));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') && req.method !== 'POST' && req.method !== 'GET') {
      return json(res, 405, { ok: false, code: 'method-not-allowed' });
    }
    next();
  });

  // ---- staff session ----
  app.get('/api/session', (req, res) => {
    if (rateLimited(req, res, 'staff', staffLimit)) return;
    const session = readSession(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    const service = services[session.pid];
    json(res, 200, {
      ok: true, csrf: session.csrf,
      pharmacy: { id: service.pharmacyId, name: service.displayName },
      mode: 'synthetic-test', clinicalReady: false, formVersion: FORM_VERSION,
    });
  });

  app.post('/api/login', (req, res) => {
    if (rateLimited(req, res, 'login', loginLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const body = isObject(req.body) ? req.body : {};
    const account = typeof body.username === 'string' && Object.hasOwn(staffAccounts, body.username) ? staffAccounts[body.username] : undefined;
    if (!account || !verifyStaffPassword(body.password, account.hash)) {
      return json(res, 401, { ok: false, code: 'invalid-credentials' });
    }
    const pharmacyId = account.pharmacyId;
    const session = {
      sid: randomUUID(), pid: pharmacyId, uid: body.username, csrf: randomBytes(18).toString('base64url'),
      exp: now().getTime() + SESSION_TTL_MS,
    };
    setCookie(res, encodeSession(session), Math.floor(SESSION_TTL_MS / 1000));
    json(res, 200, {
      ok: true, csrf: session.csrf,
      pharmacy: { id: services[pharmacyId].pharmacyId, name: services[pharmacyId].displayName },
      mode: 'synthetic-test', clinicalReady: false, formVersion: FORM_VERSION,
    });
  });

  app.post('/api/logout', (req, res) => {
    if (rateLimited(req, res, 'staff', staffLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const session = readSession(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    if (!sameSecret(req.headers['x-collecte-csrf'], session.csrf)) {
      return json(res, 403, { ok: false, code: 'csrf-refused' });
    }
    revocation.revoke(session.sid, now().toISOString());
    setCookie(res, '', 0);
    json(res, 200, { ok: true });
  });

  // ---- staff reads ----
  function staffRead(handler) {
    return (req, res) => {
      if (rateLimited(req, res, 'staff', staffLimit)) return;
      const session = readSession(req);
      if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
      const result = handler(services[session.pid], req);
      json(res, statusFor(result), result);
    };
  }

  app.get('/api/patients/:patientId/state', staffRead((service, req) => service.patientState({ patientId: req.params.patientId })));
  app.get('/api/invitations/:invitationId/display', staffRead((service, req) => service.displayState({ invitationId: req.params.invitationId })));
  app.get('/api/sessions/:sessionId', staffRead((service, req) => service.staffSession({ sessionId: req.params.sessionId })));

  // ---- staff writes: signed cookie + CSRF header + origin ----
  function staffWrite(handler) {
    return (req, res) => {
      if (rateLimited(req, res, 'staff', staffLimit)) return;
      if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
      const session = readSession(req);
      if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
      if (!sameSecret(req.headers['x-collecte-csrf'], session.csrf)) {
        return json(res, 403, { ok: false, code: 'csrf-refused' });
      }
      const result = handler(services[session.pid], req, isObject(req.body) ? req.body : {});
      json(res, statusFor(result), result);
    };
  }

  app.post('/api/patients/resolve', staffWrite((service, _req, body) => service.resolvePatient(body)));
  app.post('/api/invitations', staffWrite((service, _req, body) => service.issueInvitation(body)));
  app.post('/api/invitations/revoke', staffWrite((service, _req, body) => service.revokeInvitation(body)));
  app.post('/api/sessions/:sessionId/end', staffWrite((service, req) => service.endSessionById({ sessionId: req.params.sessionId })));
  app.post('/api/sessions/:sessionId/annotations', (req, res) => {
    if (rateLimited(req, res, 'staff', staffLimit)) return;
    if (!originAllowed(req)) return json(res, 403, { ok: false, code: 'origin-refused' });
    const session = readSession(req);
    if (!session) return json(res, 401, { ok: false, code: 'unauthenticated' });
    if (!sameSecret(req.headers['x-collecte-csrf'], session.csrf)) return json(res, 403, { ok: false, code: 'csrf-refused' });
    const body = isObject(req.body) ? req.body : {};
    const result = services[session.pid].addAnnotation({ sessionId: req.params.sessionId, note: body.note, author: session.uid });
    json(res, statusFor(result), result);
  });
  app.post('/api/invitations/:invitationId/qr', staffWrite((service, req, body) => (
    service.qrForInvitation({ invitationId: req.params.invitationId, token: body.token })
  )));

  // ---- pad API: no cookie, explicit POST only ----
  function padCall(action) {
    return (req, res) => {
      if (rateLimited(req, res, 'pad', padLimit)) return;
      const body = isObject(req.body) ? req.body : {};
      let last = null;
      for (const service of Object.values(services)) {
        let result;
        try {
          if (action === 'form') result = service.form({ sessionToken: body.sessionToken });
          else if (action === 'save') result = service.save(body);
          else if (action === 'submit') result = service.submit(body);
          else if (action === 'mismatch') result = service.reportMismatch({ sessionToken: body.sessionToken, note: body.note });
          else if (action === 'end') result = service.endSession({ sessionToken: body.sessionToken });
          else result = service[action]({ token: body.token, sessionToken: body.sessionToken });
        } catch { return json(res, 500, { ok: false, code: 'internal-error' }); }
        if (result.ok) return json(res, 200, result);
        if (result.code !== 'invitation-unavailable' && result.code !== 'session-unavailable') {
          return json(res, statusFor(result), result);
        }
        last = result.code;
      }
      json(res, 404, { ok: false, code: last ?? (action === 'redeem' ? 'invitation-unavailable' : 'session-unavailable') });
    };
  }

  const pad = express.Router();
  pad.use((req, res, next) => {
    if (req.method !== 'POST') return json(res, 405, { ok: false, code: 'method-not-allowed' });
    next();
  });
  pad.post('/redeem', padCall('redeem'));
  pad.post('/resume', padCall('resume'));
  pad.post('/form', padCall('form'));
  pad.post('/save', padCall('save'));
  pad.post('/submit', padCall('submit'));
  pad.post('/mismatch', padCall('mismatch'));
  pad.post('/end', padCall('end'));
  app.use('/api/pad', pad);

  // ---- truthful status ----
  app.get('/api/status', (_req, res) => {
    json(res, 200, {
      ok: true, mode: 'synthetic-test', clinicalReady: false, realPatientData: false,
      formVersion: FORM_VERSION,
      persistence: { engine: 'sqlite', scope: 'isolated-test-database', backup: 'mechanism-tested-not-scheduled' },
      messaging: { sms: 'unavailable', email: 'unavailable' },
      translation: { provider: 'none', review: 'draft-unreviewed' },
      graph: { patientWrites: false },
      loi25: 'not-certified',
    });
  });

  app.get('/favicon.ico', (_req, res) => res.status(204).end());

  // ---- static pages ----
  app.get('/i18n.js', (_req, res) => {
    res.type('application/javascript').set({ ...HEADERS, 'content-security-policy': CSP })
      .send(`export const CATALOG = ${JSON.stringify(CATALOG)};\nexport const LANGUAGES = ${JSON.stringify(LANGUAGES)};\n`);
  });
  app.use(express.static(PUBLIC_DIR, {
    index: false, dotfiles: 'deny', etag: false, maxAge: 0,
    setHeaders(res) {
      res.set({ ...HEADERS, 'content-security-policy': CSP, 'x-frame-options': 'DENY' });
    },
  }));
  app.get('/', (_req, res) => res.set({ ...HEADERS, 'content-security-policy': CSP }).sendFile(`${PUBLIC_DIR}staff.html`));
  app.get('/display', (_req, res) => res.set({ ...HEADERS, 'content-security-policy': CSP }).sendFile(`${PUBLIC_DIR}display.html`));
  app.get('/p', (_req, res) => res.set({ ...HEADERS, 'content-security-policy': CSP }).sendFile(`${PUBLIC_DIR}patient.html`));
  app.use((_req, res) => json(res, 404, { ok: false, code: 'not-found' }));

  app.use((error, _req, res, _next) => {
    const status = error?.type === 'entity.too.large' ? 413 : 400;
    json(res, status, { ok: false, code: status === 413 ? 'body-too-large' : 'invalid-request' });
  });

  // The service is mounted at /collecte so the cookie path, nginx location and browser URLs
  // agree without rewriting. Nginx proxies /collecte/ without stripping the prefix.
  const outer = express();
  outer.disable('x-powered-by');
  outer.get('/favicon.ico', (_req, res) => res.status(204).end());
  outer.use((req, res, next) => {
    if (req.path === '/collecte') return res.redirect(308, '/collecte/');
    next();
  });
  outer.use('/collecte', app);
  return outer;
}
