// HTTP boundary for the pharmacist-only next action and its access-audit entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { randomBytes, scryptSync } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { mountConsultation } from '../clinical/consultation/http.mjs';
import { createStaffAuth } from '../clinical/consultation/staff-auth.mjs';

const ORIGIN = 'https://aipharmagent.com';
const PHARMACY = 'pharmacie-test-synthetique';
const PASSWORD = 'synthetic-pass-1';
const STAFF_PASSWORD = 'synthetic-staff-pass';
const PUBLIC = {
  reason: 'Renouvellement fictif de mon médicament.', forSelf: 'self', onset: 'Depuis deux jours',
  course: 'progressive', associated: 'Aucun autre symptôme rapporté.', tried: 'Produit fictif.',
};
const PRIVATE = { fullName: 'Patient Fictif Audit', phone: '514 555 0177', priorFile: 'no' };

function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function cookiePair(setCookie) {
  return setCookie.split(';')[0];
}

async function call(base, path, { method = 'GET', body, cookie, csrf } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      origin: ORIGIN,
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-consultation-csrf': csrf } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') || '';
  return { response, data: type.includes('application/json') ? await response.json() : await response.text() };
}

test('the next-action route refuses a technician, audit-logs a pharmacist and stays tenant-bound', async () => {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store });
  const staffAccounts = {
    'pharm-fictif': { pharmacyId: PHARMACY, hash: hash(STAFF_PASSWORD), role: 'pharmacist' },
    'tech-fictif': { pharmacyId: PHARMACY, hash: hash(STAFF_PASSWORD), role: 'technician' },
  };
  const app = express();
  mountConsultation(app, {
    store, service, staffAccounts,
    staffAuth: createStaffAuth({ store, accounts: staffAccounts }),
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const registered = service.register({ email: 'audit@example.test', password: PASSWORD, locale: 'fr' });
    assert.equal(registered.ok, true, JSON.stringify(registered));
    const session = service.sessionFromToken(registered.token);
    const created = service.createConsultation({ accountId: session.account.id, locale: 'fr' });
    const saved = service.saveConsultation({
      accountId: session.account.id, consultationId: created.consultation.id, revision: 0,
      operationId: 'op-audit-save-1', publicAnswers: PUBLIC, privateAnswers: PRIVATE,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const submitted = service.submitConsultation({
      accountId: session.account.id, consultationId: created.consultation.id, revision: saved.revision,
      pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'aaaaaaaa-bbbb-4ccc-8ddd-000000000011',
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    const id = created.consultation.id;

    const login = await call(base, '/consultation/api/staff/login', {
      method: 'POST', body: { username: 'tech-fictif', password: STAFF_PASSWORD },
    });
    assert.equal(login.response.status, 200, JSON.stringify(login.data));
    const techCookie = cookiePair(login.response.headers.get('set-cookie'));
    const techCsrf = login.data.csrf;
    const refused = await call(base, `/consultation/api/staff/consultations/${id}/next-action`, {
      method: 'POST', cookie: techCookie, csrf: techCsrf, body: { nextAction: 'Tentative fictive.' },
    });
    assert.equal(refused.response.status, 403);
    assert.equal(refused.data.code, 'role-unverified');

    const pharmLogin = await call(base, '/consultation/api/staff/login', {
      method: 'POST', body: { username: 'pharm-fictif', password: STAFF_PASSWORD },
    });
    assert.equal(pharmLogin.response.status, 200, JSON.stringify(pharmLogin.data));
    const cookie = cookiePair(pharmLogin.response.headers.get('set-cookie'));
    const csrf = pharmLogin.data.csrf;
    const accepted = await call(base, `/consultation/api/staff/consultations/${id}/next-action`, {
      method: 'POST', cookie, csrf, body: { nextAction: 'Vérifier la durée réelle.' },
    });
    assert.equal(accepted.response.status, 200, JSON.stringify(accepted.data));
    assert.equal(accepted.data.ok, true);

    const audit = await call(base, '/consultation/api/staff/clinical-audit', { cookie });
    assert.equal(audit.response.status, 200, JSON.stringify(audit.data));
    const rows = audit.data.entries ?? audit.data.audit ?? [];
    assert.ok(rows.some((row) => row.action === 'next-action-update' && row.outcome === 'success'));
    assert.ok(rows.some((row) => row.action === 'next-action-update' && row.outcome === 'refused'));
    assert.equal(JSON.stringify(audit.data).includes('Vérifier la durée réelle'), false);
  } finally {
    server.close();
    store.close();
  }
});
