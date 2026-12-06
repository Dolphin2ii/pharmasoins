import assert from 'node:assert/strict';
import test from 'node:test';
import { emailConfigured, emailFrom, receiptEmailFrom, sendOpaqueLinkEmail } from '../cloudflare/worker/consultation-email.mjs';
import { onRequest as emailReceiptOnRequest } from '../functions/api/email-receipt.js';

test('emailConfigured and emailFrom detect credentials cleanly', () => {
  assert.equal(emailConfigured({}), false);
  assert.equal(emailConfigured({ RESEND_API_KEY: 'short' }), false);
  assert.equal(emailConfigured({ RESEND_API_KEY: 're_test_key_123456' }), true);

  assert.equal(emailFrom({}), 'PharmaSoins <noreply@pharmasoins.ca>');
  assert.equal(emailFrom({ RESEND_FROM: 'Équipe <clinique@pharmasoins.ca>' }), 'Équipe <clinique@pharmasoins.ca>');
  assert.equal(receiptEmailFrom({}), 'PharmaSoins <suivi@pharmasoins.ca>');
  assert.equal(receiptEmailFrom({ RESEND_RECEIPT_FROM: 'Suivi <custom@pharmasoins.ca>' }), 'Suivi <custom@pharmasoins.ca>');
});

test('sendOpaqueLinkEmail simulates only in isolated-fixtures mode without key, fails closed otherwise', async () => {
  const unavailable = await sendOpaqueLinkEmail({}, {
    to: 'patient@example.invalid',
    url: 'https://pharmasoins.ca/remise#case=' + 'a'.repeat(64),
    caseCode: 'PS-1111-2222',
  });
  assert.deepEqual(unavailable, { ok: false, code: 'email-unavailable' });

  const simulated = await sendOpaqueLinkEmail({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' }, {
    to: 'patient@example.invalid',
    kind: 'receipt',
    url: 'https://pharmasoins.ca/remise#case=' + 'a'.repeat(64),
    caseCode: 'PS-1111-2222',
    pharmacyName: 'Pharmacie du Nord',
    locale: 'fr',
  });
  assert.equal(simulated.ok, true);
  assert.equal(simulated.simulated, true);
  assert.equal(simulated.caseCode, 'PS-1111-2222');
  assert.match(simulated.subject, /PS-1111-2222/);
});

test('sendOpaqueLinkEmail validates address, URL and caseCode', async () => {
  const env = { CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' };
  assert.deepEqual(await sendOpaqueLinkEmail(env, { to: 'not-an-email', url: 'https://pharmasoins.ca/r', caseCode: 'PS-1' }), { ok: false, code: 'email-invalid' });
  assert.deepEqual(await sendOpaqueLinkEmail(env, { to: 'p@example.invalid', url: 'javascript:alert(1)', caseCode: 'PS-1' }), { ok: false, code: 'email-invalid' });
  assert.deepEqual(await sendOpaqueLinkEmail(env, { to: 'p@example.invalid', url: 'https://pharmasoins.ca/r', caseCode: '' }), { ok: false, code: 'email-invalid' });
});

test('sendOpaqueLinkEmail posts strictly zero-PHI HTML & text payloads to Resend API', async () => {
  const calls = [];
  const fetchMock = async (endpoint, init) => {
    calls.push({ endpoint, init });
    return new Response(JSON.stringify({ id: 're_msg_001' }), { status: 200 });
  };
  const env = { RESEND_API_KEY: 're_secret_test_key', RESEND_FROM: 'PharmaSoins <noreply@pharmasoins.ca>' };
  const result = await sendOpaqueLinkEmail(env, {
    to: 'patient@example.invalid',
    kind: 'summary',
    url: 'https://pharmasoins.ca/remise#case=' + 'b'.repeat(64),
    caseCode: 'PS-AAAA-BBBB',
    pharmacyName: 'Pharmacie du Centre & Co',
    locale: 'en',
    // Planted PHI props that must NEVER be read or forwarded by sendOpaqueLinkEmail:
    firstName: 'Jean-Secret',
    ramq: 'SECR80010100',
    reason: 'Douleur thoracique secrète',
    allergies: 'Pénicilline',
  }, fetchMock);

  assert.deepEqual(result, { ok: true, simulated: false, id: 're_msg_001' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].endpoint, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers.authorization, 'Bearer re_secret_test_key');

  const rawBody = calls[0].init.body;
  const payload = JSON.parse(rawBody);
  assert.equal(payload.from, 'PharmaSoins <noreply@pharmasoins.ca>');
  assert.deepEqual(payload.to, ['patient@example.invalid']);
  assert.match(payload.subject, /PS-AAAA-BBBB/);
  assert.match(payload.text, /911/);
  assert.match(payload.text, /811/);
  assert.match(payload.html, /Pharmacie du Centre &amp; Co/);
  for (const phi of ['Jean-Secret', 'SECR80010100', 'Douleur thoracique', 'Pénicilline']) {
    assert.equal(rawBody.includes(phi), false, `Email body must never include ${phi}`);
  }

  // Upstream Resend failure returns { ok: false, code: 'email-failed' } without throwing.
  const failing = await sendOpaqueLinkEmail(env, {
    to: 'patient@example.invalid',
    url: 'https://pharmasoins.ca/remise#case=' + 'b'.repeat(64),
    caseCode: 'PS-AAAA-BBBB',
  }, async () => new Response('upstream error', { status: 500 }));
  assert.deepEqual(failing, { ok: false, code: 'email-failed' });
});

test('sendOpaqueLinkEmail defaults to suivi@pharmasoins.ca and /api/email-receipt enforces strict zero-PHI validation', async () => {
  const defaultCalls = [];
  const res = await sendOpaqueLinkEmail({ RESEND_API_KEY: 're_secret_test_key' }, {
    to: 'patient@example.invalid',
    url: 'https://pharmasoins.ca/remise#q=ABCDEFGHIJKL',
    caseCode: 'QR',
    locale: 'fr',
  }, async (endpoint, init) => {
    defaultCalls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: 're_msg_default' }), { status: 200 });
  });
  assert.equal(res.ok, true);
  assert.equal(defaultCalls[0].from, 'PharmaSoins <suivi@pharmasoins.ca>');

  const methodDenied = await emailReceiptOnRequest({
    request: new Request('https://pharmasoins.ca/api/email-receipt', { method: 'GET' }),
    env: {},
  });
  assert.equal(methodDenied.status, 405);

  const originDenied = await emailReceiptOnRequest({
    request: new Request('https://pharmasoins.ca/api/email-receipt', {
      method: 'POST',
      headers: { origin: 'https://evil.invalid', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.invalid', url: 'https://pharmasoins.ca/remise#q=ABCDEFGHIJKL' }),
    }),
    env: {},
  });
  assert.equal(originDenied.status, 403);

  const badUrl = await emailReceiptOnRequest({
    request: new Request('https://pharmasoins.ca/api/email-receipt', {
      method: 'POST',
      headers: { origin: 'https://pharmasoins.ca', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.invalid', url: 'https://evil.invalid/remise#q=ABCDEFGHIJKL' }),
    }),
    env: { CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' },
  });
  assert.equal(badUrl.status, 400);
  assert.equal((await badUrl.json()).code, 'url-invalid');

  const extraField = await emailReceiptOnRequest({
    request: new Request('https://pharmasoins.ca/api/email-receipt', {
      method: 'POST',
      headers: { origin: 'https://pharmasoins.ca', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.invalid', url: 'https://pharmasoins.ca/remise#q=ABCDEFGHIJKL', ramq: 'ABCD95031500' }),
    }),
    env: { CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' },
  });
  assert.equal(extraField.status, 400);

  const simulatedOk = await emailReceiptOnRequest({
    request: new Request('https://pharmasoins.ca/api/email-receipt', {
      method: 'POST',
      headers: { origin: 'https://pharmasoins.ca', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.invalid', url: 'https://pharmasoins.ca/remise#q=ABCDEFGHIJKL', locale: 'fr', caseCode: 'QR' }),
    }),
    env: { CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' },
  });
  assert.equal(simulatedOk.status, 200);
  assert.deepEqual(await simulatedOk.json(), { ok: true, sent: true, simulated: true, caseCode: 'QR' });
});

test('/api/email-receipt accepts prefixed PSQ1:/PSV1: offline QR hashes and emits HSTS', async () => {
  for (const hash of [
    '#q=PSQ1:eyJ2IjoxLCJwaW4iOiIxMjM0NTYifQ',
    '#q=PSQ1%3AeyJ2IjoxLCJwaW4iOiIxMjM0NTYifQ',
    '#v=PSV1:eyJ2IjoxLCJwYXlsb2FkIjoiYWJjZGVmIn0',
  ]) {
    const response = await emailReceiptOnRequest({
      request: new Request('https://pharmasoins.ca/api/email-receipt', {
        method: 'POST',
        headers: { origin: 'https://pharmasoins.ca', 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'patient@example.invalid',
          url: `https://pharmasoins.ca/remise${hash}`,
          locale: 'fr',
          caseCode: 'QR',
        }),
      }),
      env: { CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' },
    });
    assert.equal(response.status, 200, `expected 200 for ${hash}`);
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000', hash);
    assert.deepEqual(await response.json(), { ok: true, sent: true, simulated: true, caseCode: 'QR' });
  }

  const invalidColon = await emailReceiptOnRequest({
    request: new Request('https://pharmasoins.ca/api/email-receipt', {
      method: 'POST',
      headers: { origin: 'https://pharmasoins.ca', 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'patient@example.invalid',
        url: 'https://pharmasoins.ca/remise#q=PSQ1:bad:colon',
        locale: 'fr',
      }),
    }),
    env: { CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' },
  });
  assert.equal(invalidColon.status, 400);
  assert.equal(invalidColon.headers.get('strict-transport-security'), 'max-age=31536000');
  assert.equal((await invalidColon.json()).code, 'url-invalid');
});
