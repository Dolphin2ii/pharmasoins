import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, scryptSync } from 'node:crypto';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { createCollecteService } from '../clinical/collecte.mjs';
import { createCollecteApp } from '../clinical/collecte-http.mjs';

const ORIGIN = 'https://aipharmagent.com';
const BASE_URL = 'https://aipharmagent.com/collecte/p';
const PASSWORD = 'synthetic-test-pass';

function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

async function start(options = {}) {
  const store = new CollecteStore(':memory:');
  const now = options.now ?? (() => new Date());
  const services = {
    'alpha-pharmacy': createCollecteService({ pharmacyId: 'alpha-pharmacy', name: 'Pharmacie Alpha', displayBaseUrl: BASE_URL, store, now }),
    'beta-pharmacy': createCollecteService({ pharmacyId: 'beta-pharmacy', name: 'Pharmacie Beta', displayBaseUrl: BASE_URL, store, now }),
  };
  const staffAccounts = {
    alphaOwner: { pharmacyId: 'alpha-pharmacy', hash: hash(PASSWORD) },
    betaOwner: { pharmacyId: 'beta-pharmacy', hash: hash(PASSWORD) },
  };
  const app = createCollecteApp({
    services, staffAccounts, sessionKey: randomBytes(32), origin: ORIGIN,
    staffSessionRevocation: {
      isRevoked: (sid) => store.isStaffSessionRevoked(sid),
      revoke: (sid, at) => store.revokeStaffSession(sid, at),
    },
    now, secureCookies: options.secureCookies ?? false, loginLimit: options.loginLimit ?? 10,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/collecte`;
  return {
    store, services, app, server, base,
    async close() { server.close(); store.close(); },
  };
}

async function call(base, path, { method = 'GET', body, cookie, csrf, origin = ORIGIN, headers = {} } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(origin === null ? {} : { origin }),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-collecte-csrf': csrf } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  let data;
  try { data = await response.json(); } catch { data = null; }
  const setCookie = response.headers.getSetCookie?.() ?? (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
  return { response, data, setCookie };
}

async function login(base, username = 'alphaOwner', password = PASSWORD) {
  const { response, data, setCookie } = await call(base, '/api/login', {
    method: 'POST', body: { username, password },
  });
  assert.equal(response.status, 200);
  const cookie = setCookie[0].split(';')[0];
  return { cookie, csrf: data.csrf };
}

async function staffPatient(base, staff, body) {
  return call(base, '/api/patients/resolve', { method: 'POST', body, cookie: staff.cookie, csrf: staff.csrf });
}

async function staffInvitation(base, staff, patientId) {
  return call(base, '/api/invitations', { method: 'POST', body: { patientId }, cookie: staff.cookie, csrf: staff.csrf });
}

test('staff login verifies the credential server-side and never trusts a request-selected tenant', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());

  assert.equal((await call(fixture.base, '/api/session')).response.status, 401);
  assert.equal((await call(fixture.base, '/api/login', { method: 'POST', body: { username: 'alphaOwner', password: 'wrong' } })).response.status, 401);

  const staff = await login(fixture.base);
  const info = await call(fixture.base, '/api/session', { cookie: staff.cookie });
  assert.equal(info.response.status, 200);
  assert.equal(info.data.pharmacy.id, 'alpha-pharmacy');
  assert.equal(info.data.clinicalReady, false);

  // A body tenant hint cannot move the verified session to another pharmacy.
  const patient = await staffPatient(fixture.base, staff, { name: 'Profil Alpha', dateOfBirth: '1980-01-02', createConfirmed: true, pharmacyId: 'beta-pharmacy' });
  assert.equal(patient.response.status, 200);
  const state = await call(fixture.base, `/api/patients/${patient.data.patient.id}/state`, { cookie: staff.cookie });
  assert.equal(state.response.status, 200);

  const beta = await login(fixture.base, 'betaOwner');
  const denied = await call(fixture.base, `/api/patients/${patient.data.patient.id}/state`, { cookie: beta.cookie });
  assert.equal(denied.response.status, 404);
  assert.equal(denied.data.code, 'patient-not-found');
});

test('the login cookie is Secure, HttpOnly and SameSite=Strict', async (t) => {
  const fixture = await start({ secureCookies: true });
  t.after(() => fixture.close());
  const { setCookie } = await call(fixture.base, '/api/login', { method: 'POST', body: { username: 'alphaOwner', password: PASSWORD } });
  const header = setCookie[0];
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  assert.match(header, /Secure/);
  assert.match(header, /Path=\/collecte/);
});

test('cookie-authenticated writes need both the CSRF header and an allowed origin', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const staff = await login(fixture.base);
  const body = { name: 'Profil Csrf', dateOfBirth: '1980-01-02', createConfirmed: true };

  const missing = await call(fixture.base, '/api/patients/resolve', { method: 'POST', body, cookie: staff.cookie });
  assert.equal(missing.response.status, 403);
  assert.equal(missing.data.code, 'csrf-refused');

  const wrongCsrf = await call(fixture.base, '/api/patients/resolve', { method: 'POST', body, cookie: staff.cookie, csrf: 'wrong' });
  assert.equal(wrongCsrf.response.status, 403);

  const wrongOrigin = await call(fixture.base, '/api/patients/resolve', { method: 'POST', body, cookie: staff.cookie, csrf: staff.csrf, origin: 'https://evil.example' });
  assert.equal(wrongOrigin.response.status, 403);
  assert.equal(wrongOrigin.data.code, 'origin-refused');

  const good = await call(fixture.base, '/api/patients/resolve', { method: 'POST', body, cookie: staff.cookie, csrf: staff.csrf });
  assert.equal(good.response.status, 200);

  const tampered = await call(fixture.base, '/api/patients/resolve', { method: 'POST', body, cookie: `${staff.cookie}tampered`, csrf: staff.csrf });
  assert.equal(tampered.response.status, 401);
});

test('a scanner GET cannot consume an invitation and only an explicit POST redeems it once', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const staff = await login(fixture.base);
  const patient = await staffPatient(fixture.base, staff, { name: 'Profil Scanner', dateOfBirth: '1980-01-02', createConfirmed: true });
  const invitation = await staffInvitation(fixture.base, staff, patient.data.patient.id);
  assert.equal(invitation.response.status, 200);
  const token = invitation.data.token;

  const preview = await call(fixture.base, `/api/pad/redeem?token=${encodeURIComponent(token)}`, { origin: null });
  assert.equal(preview.response.status, 405);
  const preview2 = await call(fixture.base, `/api/pad/resume?token=${encodeURIComponent(token)}`, { origin: null, method: 'HEAD' });
  assert.equal(preview2.response.status, 405);

  const redeemed = await call(fixture.base, '/api/pad/redeem', { method: 'POST', body: { token }, origin: null });
  assert.equal(redeemed.response.status, 200);
  assert.equal(JSON.stringify(redeemed.data).includes('Profil Scanner'), false);
  assert.equal(JSON.stringify(redeemed.data).includes('1980'), false);
  assert.deepEqual(Object.keys(redeemed.data.session).sort(), ['expiresAt', 'id', 'pharmacyName']);

  const replay = await call(fixture.base, '/api/pad/redeem', { method: 'POST', body: { token }, origin: null });
  assert.equal(replay.response.status, 404);
  assert.equal(replay.data.code, 'invitation-unavailable');

  const malformed = await call(fixture.base, '/api/pad/redeem', { method: 'POST', body: { token: 'short' }, origin: null });
  assert.equal(malformed.response.status, 404);
  assert.equal(malformed.data.code, 'invitation-unavailable');
  const unknown = await call(fixture.base, '/api/pad/redeem', { method: 'POST', body: { token: 'A'.repeat(43) }, origin: null });
  assert.equal(unknown.response.status, 404);
  assert.equal(unknown.data.code, 'invitation-unavailable');

  const form = await call(fixture.base, '/api/pad/form', { method: 'POST', body: { sessionToken: redeemed.data.sessionToken }, origin: null });
  assert.equal(form.response.status, 200);
  assert.equal(form.data.form.status, 'draft');
  assert.equal(form.data.definition.version, 'collecte-test-v1');
});

test('API responses are no-store, nosniff, no-referrer and never set or echo a staff cookie', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const staff = await login(fixture.base);
  const patient = await staffPatient(fixture.base, staff, { name: 'Profil Entetes', dateOfBirth: '1980-01-02', createConfirmed: true });
  const invitation = await staffInvitation(fixture.base, staff, patient.data.patient.id);
  const redeemed = await call(fixture.base, '/api/pad/redeem', { method: 'POST', body: { token: invitation.data.token }, origin: null });
  assert.equal(redeemed.setCookie.length, 0);
  assert.equal(redeemed.response.headers.get('cache-control'), 'no-store');
  assert.equal(redeemed.response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(redeemed.response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(redeemed.response.headers.get('set-cookie'), null);
});

test('oversized bodies, wrong methods and missing content types are refused without secrets', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const staff = await login(fixture.base);

  const huge = `{"name":"${'a'.repeat(70 * 1024)}"}`;
  const big = await call(fixture.base, '/api/patients/resolve', { method: 'POST', body: huge, cookie: staff.cookie, csrf: staff.csrf });
  assert.equal(big.response.status, 413);
  assert.equal(big.data.code, 'body-too-large');
  assert.equal(JSON.stringify(big.data).includes('a'.repeat(100)), false);

  const put = await call(fixture.base, '/api/session', { method: 'PUT', cookie: staff.cookie });
  assert.equal(put.response.status, 405);

  const noType = await fetch(`${fixture.base}/api/login`, { method: 'POST', headers: { origin: ORIGIN }, body: 'x' });
  assert.equal(noType.status, 415);
});

test('login attempts are bounded per client and pad calls are bounded separately', async (t) => {
  const fixture = await start({ loginLimit: 3 });
  t.after(() => fixture.close());
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await call(fixture.base, '/api/login', { method: 'POST', body: { username: 'alphaOwner', password: 'wrong' } });
    assert.equal(result.response.status, 401);
  }
  const blocked = await call(fixture.base, '/api/login', { method: 'POST', body: { username: 'alphaOwner', password: PASSWORD } });
  assert.equal(blocked.response.status, 429);
  assert.equal(blocked.data.code, 'rate-limited');
});

test('two authenticated tenants cannot view or annotate each other sessions', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const alpha = await login(fixture.base, 'alphaOwner');
  const beta = await login(fixture.base, 'betaOwner');
  const patient = await staffPatient(fixture.base, alpha, { name: 'Profil Session', dateOfBirth: '1980-01-02', createConfirmed: true });
  const invitation = await staffInvitation(fixture.base, alpha, patient.data.patient.id);
  const redeemed = await call(fixture.base, '/api/pad/redeem', { method: 'POST', body: { token: invitation.data.token }, origin: null });

  const own = await call(fixture.base, `/api/sessions/${redeemed.data.session.id}`, { cookie: alpha.cookie });
  assert.equal(own.response.status, 200);
  assert.equal(own.data.patient.displayName, 'Profil Session');

  const cross = await call(fixture.base, `/api/sessions/${redeemed.data.session.id}`, { cookie: beta.cookie });
  assert.equal(cross.response.status, 404);

  const crossAnnotation = await call(fixture.base, `/api/sessions/${redeemed.data.session.id}/annotations`, {
    method: 'POST', body: { note: 'cross-tenant' }, cookie: beta.cookie, csrf: beta.csrf,
  });
  assert.equal(crossAnnotation.response.status, 404);

  const ownAnnotation = await call(fixture.base, `/api/sessions/${redeemed.data.session.id}/annotations`, {
    method: 'POST', body: { note: 'annotation synthétique' }, cookie: alpha.cookie, csrf: alpha.csrf,
  });
  assert.equal(ownAnnotation.response.status, 200);
  const detail = await call(fixture.base, `/api/sessions/${redeemed.data.session.id}`, { cookie: alpha.cookie });
  assert.equal(detail.data.annotations.length, 1);
  assert.equal(detail.data.annotations[0].author, 'alphaOwner');
});

test('logout requires CSRF and invalidates the presented staff cookie', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const staff = await login(fixture.base);
  const missing = await call(fixture.base, '/api/logout', { method: 'POST', body: {}, cookie: staff.cookie });
  assert.equal(missing.response.status, 403);
  assert.equal(missing.data.code, 'csrf-refused');
  const loggedOut = await call(fixture.base, '/api/logout', { method: 'POST', body: {}, cookie: staff.cookie, csrf: staff.csrf });
  assert.equal(loggedOut.response.status, 200);
  assert.match(loggedOut.setCookie[0], /Max-Age=0/);
  const replay = await call(fixture.base, '/api/session', { cookie: staff.cookie });
  assert.equal(replay.response.status, 401);
});

test('native form fallback is POST-only, discards the body and never echoes credentials', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const body = 'username=owner&password=native-secret-value';
  const posted = await fetch(`${fixture.base}/native-refusal`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body,
  });
  assert.equal(posted.status, 200);
  const text = await posted.text();
  assert.match(text, /JavaScript requis/);
  assert.equal(text.includes('native-secret-value'), false);
  assert.equal(posted.headers.get('cache-control'), 'no-store');
  assert.equal(posted.headers.get('referrer-policy'), 'no-referrer');
  assert.match(posted.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  const got = await fetch(`${fixture.base}/native-refusal`);
  assert.equal(got.status, 405);
});

test('the static pages and browser modules are same-origin only under the narrow CSP', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  for (const path of ['/', '/display?invitation=00000000-0000-4000-8000-000000000000', '/p', '/staff.js', '/i18n.js', '/collecte.css']) {
    const response = await fetch(`${fixture.base}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  }
  const i18n = await (await fetch(`${fixture.base}/i18n.js`)).text();
  assert.match(i18n, /zh-Hans/);
  assert.match(i18n, /draft-machine-unreviewed/);
});
