import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvitationService } from '../clinical/invitation.mjs';
import { createInvitationApi } from '../clinical/invitation-api.mjs';

const PAD = 'https://pad.example.test/session';
const name = 'Synthetic Patient';
const ramq = 'ABCD 8504 12 34';

function fixture() {
  let time = Date.parse('2030-01-01T12:00:00.000Z');
  const now = () => new Date(time);
  const services = {
    'alpha-pharmacy': createInvitationService({ pharmacyId: 'alpha-pharmacy', name: 'Pharmacie Alpha', padBaseUrl: PAD, now }),
    'beta-pharmacy': createInvitationService({ pharmacyId: 'beta-pharmacy', name: 'Pharmacie Beta', padBaseUrl: PAD, now }),
  };
  const api = createInvitationApi({
    services,
    // NONPRODUCTION fixture: stands in for the existing verified gateway/session resolver.
    // A caller-supplied header is not a production trust source.
    authenticateStaff: (headers) => services[headers?.['x-staff-pharmacy']] ? { pharmacyId: headers['x-staff-pharmacy'] } : null,
  });
  const staff = (pharmacyId, path, body, extraHeaders = {}) => api.handle({
    method: 'POST', path, body, headers: { 'x-staff-pharmacy': pharmacyId, ...extraHeaders },
  });
  const pad = (path, body) => api.handle({ method: 'POST', path, body, headers: {} });
  return { api, services, staff, pad, advance: (ms) => { time += ms; }, now };
}

test('staff routes fail closed without an authenticated pharmacy context', () => {
  const { api } = fixture();
  const anonymous = api.handle({ method: 'POST', path: '/api/staff/patients', body: { name, ramq } });
  assert.equal(anonymous.status, 401);
  assert.deepEqual(anonymous.body, { ok: false, code: 'unauthenticated' });
  const cookieOnly = api.handle({ method: 'POST', path: '/api/staff/patients', body: { name, ramq }, headers: { cookie: '__Host-clinical_session=abc' } });
  assert.equal(cookieOnly.status, 401);
  assert.equal(cookieOnly.headers['set-cookie'], undefined);
  const unknown = api.handle({ method: 'POST', path: '/api/staff/patients', body: { name, ramq }, headers: { 'x-staff-pharmacy': 'gamma-pharmacy' } });
  assert.equal(unknown.status, 401);
});

test('the pharmacy binding is server-derived and a client-supplied tenant is ignored', () => {
  const { services, staff } = fixture();
  const created = staff('alpha-pharmacy', '/api/staff/patients', { pharmacyId: 'beta-pharmacy', ramq, name, createConfirmed: true });
  assert.equal(created.status, 200);
  assert.equal(created.body.status, 'created');
  const patientId = created.body.patient.id;
  assert.equal(services['beta-pharmacy'].listInvitations({ patientId }).code, 'patient-not-found');
  assert.equal(services['alpha-pharmacy'].listInvitations({ patientId }).ok, true);

  const crossed = staff('beta-pharmacy', '/api/staff/invitations', { patientId });
  assert.equal(crossed.status, 404);
  assert.equal(crossed.body.code, 'patient-not-found');
});

test('validation and expected refusals are status-coded and never echo identity input', () => {
  const { staff } = fixture();
  const invalid = staff('alpha-pharmacy', '/api/staff/patients', { ramq: 'SECRET-RAMQ-INPUT', name: 'Sensitive Name Value' });
  assert.equal(invalid.status, 400);
  assert.equal(JSON.stringify(invalid.body).includes('Sensitive Name Value'), false);
  assert.equal(JSON.stringify(invalid.body).includes('SECRET-RAMQ-INPUT'), false);

  const confirmation = staff('alpha-pharmacy', '/api/staff/patients', { ramq, name });
  assert.equal(confirmation.status, 409);
  assert.equal(confirmation.body.code, 'confirmation-required');

  const created = staff('alpha-pharmacy', '/api/staff/patients', { name, dateOfBirth: '1985-04-12', createConfirmed: true });
  const candidate = staff('alpha-pharmacy', '/api/staff/patients', { name, dateOfBirth: '1985-04-12' });
  assert.equal(candidate.status, 409);
  assert.equal(candidate.body.candidate.patientId, created.body.patient.id);
  assert.equal('displayName' in candidate.body.candidate, false);
  for (const value of [name, ramq, '1985-04-12', '850412', 'ABCD']) {
    assert.equal(JSON.stringify(candidate.body).includes(value), false);
  }
  const conflict = staff('alpha-pharmacy', '/api/staff/patients', { ramq, name, dateOfBirth: '1985-04-13' });
  assert.equal(conflict.status, 409);
  assert.equal(JSON.stringify(conflict.body).includes('1985'), false);
});

test('GET previews and query parameters never redeem an invitation', () => {
  const { staff, pad, services, api } = fixture();
  const patient = staff('alpha-pharmacy', '/api/staff/patients', { ramq, name, createConfirmed: true }).body.patient;
  const issued = staff('alpha-pharmacy', '/api/staff/invitations', { patientId: patient.id }).body;
  const state = () => services['alpha-pharmacy'].listInvitations({ patientId: patient.id }).invitations[0].state;

  const scanned = api.handle({ method: 'GET', path: '/api/pad/redeem', query: { token: issued.token }, headers: {} });
  const queryOnly = api.handle({ method: 'POST', path: '/api/pad/redeem', body: {}, query: { token: issued.token }, headers: {} });
  assert.equal(scanned.status, 405);
  assert.equal(queryOnly.status, 404);
  assert.equal(state(), 'pending');

  const redeemed = pad('/api/pad/redeem', { token: issued.token });
  assert.equal(redeemed.status, 200);
  assert.equal(state(), 'redeemed');
});

test('the pad boundary sets no-store/no-referrer/no-sniff and never issues cookies', () => {
  const { staff, pad, api } = fixture();
  const patient = staff('alpha-pharmacy', '/api/staff/patients', { ramq, name, createConfirmed: true }).body.patient;
  const issued = staff('alpha-pharmacy', '/api/staff/invitations', { patientId: patient.id });
  for (const response of [issued]) {
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['set-cookie'], undefined);
  }
  const redeemed = pad('/api/pad/redeem', { token: issued.body.token });
  assert.equal(redeemed.status, 200);
  assert.equal(redeemed.headers['cache-control'], 'no-store');
  assert.equal(redeemed.headers['set-cookie'], undefined);
  assert.equal(JSON.stringify(redeemed.body).includes('ABCD'), false);
  assert.equal(JSON.stringify(redeemed.body).includes('1985'), false);

  const resumed = pad('/api/pad/resume', { sessionToken: redeemed.body.sessionToken });
  assert.equal(resumed.status, 200);
  assert.equal(pad('/api/pad/end', { sessionToken: redeemed.body.sessionToken }).status, 200);
  assert.equal(pad('/api/pad/resume', { sessionToken: redeemed.body.sessionToken }).status, 404);

  const unknown = api.handle({ method: 'GET', path: '/pad', headers: {} });
  assert.equal(unknown.status, 404);
  assert.equal(JSON.stringify(unknown.body).includes(name), false);
});

test('concurrent redemption through the boundary yields one 200 and one 404', async () => {
  const { staff, pad } = fixture();
  const patient = staff('alpha-pharmacy', '/api/staff/patients', { ramq, name, createConfirmed: true }).body.patient;
  const issued = staff('alpha-pharmacy', '/api/staff/invitations', { patientId: patient.id }).body;
  const results = await Promise.all([pad('/api/pad/redeem', { token: issued.token }), pad('/api/pad/redeem', { token: issued.token })]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 404]);
});

test('staff state exposes states and mismatch reports but no token material', () => {
  const { staff, pad, services } = fixture();
  const patient = staff('alpha-pharmacy', '/api/staff/patients', { ramq, name, createConfirmed: true }).body.patient;
  const issued = staff('alpha-pharmacy', '/api/staff/invitations', { patientId: patient.id }).body;
  const redeemed = pad('/api/pad/redeem', { token: issued.token }).body;
  assert.equal(pad('/api/pad/mismatch', { sessionToken: redeemed.sessionToken, note: 'Wrong person' }).status, 200);
  const state = staff('alpha-pharmacy', '/api/staff/patient-state', { patientId: patient.id });
  assert.equal(state.status, 200);
  assert.equal(state.body.invitations[0].state, 'redeemed');
  assert.equal(state.body.sessions[0].mismatches[0].note, 'Wrong person');
  for (const secret of [issued.token, redeemed.sessionToken, name, 'ABCD', '850412']) {
    assert.equal(JSON.stringify(state.body).includes(secret), false);
  }
  assert.equal(services['alpha-pharmacy'].inspect().sessions[0].state, 'open');
});

test('body size, method and unknown-route handling stay bounded', () => {
  const { api } = fixture();
  assert.equal(api.handle({ method: 'GET', path: '/api/staff/patients', headers: { 'x-staff-pharmacy': 'alpha-pharmacy' } }).status, 405);
  assert.equal(api.handle({ method: 'POST', path: '/api/unknown', body: {}, headers: {} }).status, 404);
  const large = api.handle({
    method: 'POST', path: '/api/staff/patients', body: { name: 'x'.repeat(9000) }, headers: { 'x-staff-pharmacy': 'alpha-pharmacy' },
  });
  assert.equal(large.status, 413);
  assert.equal(api.handle({ method: 'POST', path: '/api/pad/redeem', body: [], headers: {} }).status, 400);
});
