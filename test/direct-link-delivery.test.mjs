import test from 'node:test';
import assert from 'node:assert/strict';
import { sendDirectLinkEmail } from '../cloudflare/worker/consultation-email.mjs';
import { composeDirectLinkSms, isGsm7, sendDirectLinkSms } from '../cloudflare/worker/consultation-sms.mjs';
import { purgeConsultations } from '../cloudflare/worker/consultation-handoff.mjs';
import { onRequest as onShortLink } from '../functions/p/[id].js';
import { consultationWorker, derivationKey, fixtureOtp, origin, prefix } from './helpers/consultation-handoff.mjs';

const cookieFrom = (res) => res.headers.get('set-cookie').split(';')[0];

test('sendDirectLinkEmail sends live zero-PHI Resend payload and ignores injected clinical fields', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init: { ...init, body: JSON.parse(init.body) } });
    return new Response(JSON.stringify({ id: 'resend-msg-123' }), { status: 200 });
  };
  const reply = await sendDirectLinkEmail({ RESEND_API_KEY: 're_test_key_12345' }, {
    to: 'patient.fictif@example.invalid',
    url: 'https://pharmasoins.ca/p/ph-demo-1',
    pharmacyName: 'Pharmacie Fictive',
    locale: 'fr',
    patientName: 'Camille Confidentielle',
    symptoms: 'Douleur thoracique secrète',
    ramq: 'CONC85510100',
  }, fakeFetch);

  assert.equal(reply.ok, true);
  assert.equal(reply.simulated, false);
  assert.equal(reply.provider, 'resend');
  assert.equal(reply.id, 'resend-msg-123');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers.authorization, 'Bearer re_test_key_12345');
  assert.equal(calls[0].init.body.from, 'PharmaSoins <noreply@pharmasoins.ca>');
  assert.deepEqual(calls[0].init.body.to, ['patient.fictif@example.invalid']);
  assert.match(calls[0].init.body.subject, /Pharmacie Fictive/);
  assert.match(calls[0].init.body.text, /https:\/\/pharmasoins\.ca\/p\/ph-demo-1/);
  assert.doesNotMatch(calls[0].init.body.text + calls[0].init.body.html, /Camille|Confidentielle|thoracique|CONC85510100/);

  const badEmail = await sendDirectLinkEmail({ RESEND_API_KEY: 're_test_key_12345' }, {
    to: 'not-an-email',
    url: 'https://pharmasoins.ca/p/ph-demo-1',
  }, fakeFetch);
  assert.deepEqual(badEmail, { ok: false, code: 'email-invalid' });

  const simulated = await sendDirectLinkEmail({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' }, {
    to: 'patient.fictif@example.invalid',
    url: 'https://pharmasoins.ca/p/ph-demo-1?l=en',
    locale: 'en',
  }, fakeFetch);
  assert.equal(simulated.ok, true);
  assert.equal(simulated.simulated, true);

  const unavailable = await sendDirectLinkEmail({}, {
    to: 'patient.fictif@example.invalid',
    url: 'https://pharmasoins.ca/p/ph-demo-1',
  }, fakeFetch);
  assert.deepEqual(unavailable, { ok: false, code: 'email-unavailable' });

  const providerFail = await sendDirectLinkEmail({ RESEND_API_KEY: 're_test_key_12345' }, {
    to: 'patient.fictif@example.invalid',
    url: 'https://pharmasoins.ca/p/ph-demo-1',
  }, async () => new Response('fail', { status: 502 }));
  assert.deepEqual(providerFail, { ok: false, code: 'email-failed' });
});

test('sendDirectLinkSms sends live Telnyx GSM-7 <= 160 char payload and enforces zero-PHI contract', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init: { ...init, body: JSON.parse(init.body) } });
    return new Response(JSON.stringify({ data: { id: 'telnyx-msg-999' } }), { status: 200 });
  };
  const longAccentedName = 'Pharmacie St-Étienne — Côte-des-Neiges · Santé Québec Centrale Plus';
  const reply = await sendDirectLinkSms({
    TELNYX_API_KEY: 'KEY018F_FAKE_TELNYX_KEY_123456',
    TELNYX_FROM: '514-555-0100',
    TELNYX_MESSAGING_PROFILE_ID: 'prof-qc-1',
  }, {
    to: '(514) 555-0199',
    url: 'https://pharmasoins.ca/p/ph-1234567890abcdef',
    pharmacyName: longAccentedName,
    locale: 'fr',
    patientName: 'Jean Confidentiel',
    symptoms: 'Fièvre sévère secrète',
    ramq: 'CONJ80010100',
  }, fakeFetch);

  assert.equal(reply.ok, true);
  assert.equal(reply.simulated, false);
  assert.equal(reply.provider, 'telnyx');
  assert.equal(reply.id, 'telnyx-msg-999');
  assert.equal(reply.segments, 1);
  assert.equal(reply.gsm7, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.telnyx.com/v2/messages');
  assert.equal(calls[0].init.headers.authorization, 'Bearer KEY018F_FAKE_TELNYX_KEY_123456');
  assert.equal(calls[0].init.body.from, '+15145550100');
  assert.equal(calls[0].init.body.messaging_profile_id, 'prof-qc-1');
  assert.equal(calls[0].init.body.to, '+15145550199');
  assert.equal(calls[0].init.body.type, 'SMS');
  assert.equal(calls[0].init.body.auto_detect, false);
  assert.ok(calls[0].init.body.text.length <= 160, `SMS exceeded 160 chars: ${calls[0].init.body.text.length}`);
  assert.equal(isGsm7(calls[0].init.body.text), true);
  assert.doesNotMatch(calls[0].init.body.text, /Jean|Confidentiel|Fièvre|CONJ80010100/);

  const enSms = composeDirectLinkSms({
    url: 'https://pharmasoins.ca/p/ph-demo',
    pharmacyName: longAccentedName,
    locale: 'en',
  });
  assert.ok(enSms.length <= 160);
  assert.equal(isGsm7(enSms), true);

  const badPhone = await sendDirectLinkSms({
    TELNYX_API_KEY: 'KEY018F_FAKE_TELNYX_KEY_123456',
    TELNYX_FROM: '+15145550100',
  }, {
    to: '514-CALL-NOW',
    url: 'https://pharmasoins.ca/p/ph-demo',
  }, fakeFetch);
  assert.deepEqual(badPhone, { ok: false, code: 'phone-invalid' });

  const unavailable = await sendDirectLinkSms({}, {
    to: '5145550199',
    url: 'https://pharmasoins.ca/p/ph-demo',
  }, fakeFetch);
  assert.deepEqual(unavailable, { ok: false, code: 'sms-unavailable' });

  const providerFail = await sendDirectLinkSms({
    TELNYX_API_KEY: 'KEY018F_FAKE_TELNYX_KEY_123456',
    TELNYX_FROM: '+15145550100',
  }, {
    to: '5145550199',
    url: 'https://pharmasoins.ca/p/ph-demo',
  }, async () => new Response('telnyx down', { status: 502 }));
  assert.deepEqual(providerFail, { ok: false, code: 'sms-failed' });
});

test('functions/p/[id] redirects valid short pharmacy links cleanly and refuses invalid paths', async () => {
  const resFr = await onShortLink({
    request: new Request('https://pharmasoins.ca/p/fx-qc-founder'),
    params: { id: 'fx-qc-founder' },
  });
  assert.equal(resFr.status, 302);
  assert.equal(resFr.headers.get('location'), '/formulaire?pharmacy=fx-qc-founder');
  assert.equal(resFr.headers.get('cache-control'), 'no-store');
  assert.equal(resFr.headers.get('x-robots-tag'), 'noindex');

  const resEnCat = await onShortLink({
    request: new Request('https://pharmasoins.ca/p/ph-abc_123?l=en&c=nouveau-dossier'),
    params: { id: 'ph-abc_123' },
  });
  assert.equal(resEnCat.status, 302);
  assert.equal(resEnCat.headers.get('location'), '/formulaire?pharmacy=ph-abc_123&lang=en&category=nouveau-dossier');

  const badId = await onShortLink({
    request: new Request('https://pharmasoins.ca/p/..'),
    params: { id: '..' },
  });
  assert.equal(badId.status, 404);

  const badMethod = await onShortLink({
    request: new Request('https://pharmasoins.ca/p/fx-qc-founder', { method: 'POST' }),
    params: { id: 'fx-qc-founder' },
  });
  assert.equal(badMethod.status, 405);
});

test('worker direct-link endpoints enforce auth, hash destinations in D1, rate-limit, and purge stale rows', async () => {
  const runner = await consultationWorker();
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
  const send = (action, body, cookie) => runner.proxy(new Request(origin + prefix + action, {
    method: body === null ? 'GET' : 'POST',
    headers: {
      origin,
      ...(cookie ? { cookie } : {}),
      ...(body === null ? {} : { 'content-type': 'application/json' }),
    },
    body: body === null ? undefined : JSON.stringify(body),
  }));

  try {
    const unauth = await send('pharmacy-direct-link-status', null);
    assert.equal(unauth.status, 401);
    const unauthSend = await send('pharmacy-send-direct-link', { channel: 'sms', destination: '5145550199' });
    assert.equal(unauthSend.status, 401);

    const began = await (await send('pharmacy-start', { phone: '5141111111', flow: 'signup' })).json();
    const staffCookie = cookieFrom(await send('pharmacy-verify', {
      challenge: began.challenge, code: await fixtureOtp(derivationKey, began.challenge), authorized: true,
    }));

    const statusRes = await send('pharmacy-direct-link-status', null, staffCookie);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.ok, true);
    assert.equal(statusBody.shortPath, '/p/fx-qc-founder');
    assert.deepEqual(statusBody.email, { ready: true, mode: 'simulated', provider: 'resend' });
    assert.deepEqual(statusBody.sms, { ready: true, mode: 'simulated', provider: 'telnyx' });

    const smsRes = await send('pharmacy-send-direct-link', {
      channel: 'sms',
      destination: '514-555-0199',
      locale: 'fr',
      origin,
      patientName: 'Secret Name Should Not Be Stored',
    }, staffCookie);
    assert.equal(smsRes.status, 200);
    const smsBody = await smsRes.json();
    assert.equal(smsBody.ok, true);
    assert.equal(smsBody.simulated, true);
    assert.equal(smsBody.provider, 'telnyx');
    assert.equal(smsBody.url, 'https://pharmasoins.ca/p/fx-qc-founder');
    assert.equal(smsBody.segments, 1);
    assert.equal(smsBody.gsm7, true);

    const emailRes = await send('pharmacy-send-direct-link', {
      channel: 'email',
      destination: 'Patient.Test@Example.Invalid',
      locale: 'en',
      origin,
    }, staffCookie);
    assert.equal(emailRes.status, 200);
    const emailBody = await emailRes.json();
    assert.equal(emailBody.ok, true);
    assert.equal(emailBody.simulated, true);
    assert.equal(emailBody.provider, 'resend');
    assert.equal(emailBody.url, 'https://pharmasoins.ca/p/fx-qc-founder?l=en');

    // Cooldown triggers immediately on same hashed destination.
    const dupSms = await send('pharmacy-send-direct-link', {
      channel: 'sms',
      destination: '(514) 555-0199',
      origin,
    }, staffCookie);
    assert.equal(dupSms.status, 429);
    const dupBody = await dupSms.json();
    assert.equal(dupBody.code, 'recipient-rate-limited');
    assert.ok(dupBody.retryAfterSec >= 1);

    // D1 log must never contain raw phone or email addresses.
    const rows = await runner.db.prepare('SELECT channel, dest_hash, sent_at FROM consultation_direct_link_sends').all();
    assert.equal(rows.results.length, 2);
    const dumped = JSON.stringify(rows.results);
    assert.doesNotMatch(dumped, /5145550199|patient\.test|example\.invalid|Secret Name/i);
    for (const row of rows.results) {
      assert.match(row.dest_hash, /^[a-f0-9]{64}$/);
    }

    // Purge cleans rows older than 24h while preserving recent rows.
    await runner.db.prepare(`
      INSERT INTO consultation_direct_link_sends (pharmacy_id, channel, dest_hash, sent_at)
      VALUES ('fx-qc-founder', 'sms', '0000000000000000000000000000000000000000000000000000000000000000', ?)
    `).bind(Date.now() - 25 * 60 * 60_000).run();
    await purgeConsultations({ CONSULTATION_DB: runner.db, CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
    const afterPurge = await runner.db.prepare('SELECT count(*) AS n FROM consultation_direct_link_sends').first();
    assert.equal(Number(afterPurge.n), 2);
  } finally {
    await runner.mf.dispose();
  }
});
