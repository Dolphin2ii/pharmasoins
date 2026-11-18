// Optional voice phone control and advisory geolocation for pharmacy onboarding. No configured
// provider means no call and no "verified" claim; a synthetic adapter is injected only here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RelayStore } from '../relay/store.mjs';
import { createRelayApp } from '../relay/server.mjs';

const CLAIM = {
  name: 'Pharmacie Voix', address: '1 rue Test', city: 'Montréal', postalCode: 'H0H 0H0',
  phone: '5145550100', ownerName: 'Marie Test', representative: 'Marie Test',
  representativeRole: 'Propriétaire', consent: true,
};

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-voice-'));
  const file = path.join(dir, 'relay.sqlite');
  return { dir, file, store: new RelayStore(file) };
}

async function withApp(options, fn) {
  const { dir, file, store } = tempStore();
  const { app, stop } = createRelayApp({
    config: { databaseFile: file, publicOrigin: 'https://relay.example', limits: {} }, store, ...options,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn({ origin, store });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    stop();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const post = (origin, route, body) => fetch(`${origin}/relay/v1/${route}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

test('no configured provider fails closed: no call is placed and the claim stays unverified', async () => {
  await withApp({ voiceProvider: null }, async ({ origin, store }) => {
    const challenge = await post(origin, 'registration-voice', { phone: CLAIM.phone });
    assert.equal(challenge.status, 503);
    assert.equal((await challenge.json()).code, 'voice-provider-unconfigured');
    const registration = await post(origin, 'registration-requests', CLAIM);
    const body = await registration.json();
    assert.equal(registration.status, 201, JSON.stringify(body));
    assert.equal(body.phoneControl, 'unverified');
    assert.equal(store.listRegistrations()[0].phoneControl, 'unverified');
  });
});

test('a configured provider sends one code and a correct code verifies the phone exactly once', async () => {
  let sent = null;
  const voiceProvider = {
    name: 'test',
    async send({ to, code }) { sent = { to, code }; },
  };
  await withApp({ voiceProvider }, async ({ origin, store }) => {
    const challenge = await post(origin, 'registration-voice', { phone: CLAIM.phone });
    const issued = await challenge.json();
    assert.equal(challenge.status, 201, JSON.stringify(issued));
    assert.equal(issued.phoneControl, 'pending');
    assert.equal(sent.to, '5145550100');
    assert.match(sent.code, /^\d{6}$/);
    assert.equal(JSON.stringify(issued).includes(sent.code), false, 'the code is never returned');

    const verified = await post(origin, 'registration-requests', {
      ...CLAIM, voiceChallengeId: issued.challengeId, voiceCode: sent.code,
    });
    const body = await verified.json();
    assert.equal(verified.status, 201, JSON.stringify(body));
    assert.equal(body.phoneControl, 'voice-verified');
    assert.equal(store.listRegistrations()[0].phoneControl, 'voice-verified');
    assert.ok(store.listRegistrations()[0].phoneVerifiedAt);

    // The challenge is consumed: the same exact code cannot verify a second claim or a replay.
    const reuse = await post(origin, 'registration-requests', {
      ...CLAIM, name: 'Autre', phone: '5145550199', voiceChallengeId: issued.challengeId, voiceCode: sent.code,
    });
    assert.equal(reuse.status, 400);
    assert.equal((await reuse.json()).code, 'voice-code-invalid');
  });
});

test('a wrong code, an expired code and too many attempts are refused without verifying', async () => {
  let sent = null;
  const voiceProvider = { name: 'test', async send({ to, code }) { sent = { to, code }; } };
  await withApp({ voiceProvider }, async ({ origin, store }) => {
    const issued = await (await post(origin, 'registration-voice', { phone: CLAIM.phone })).json();
    const wrong = String(Number(sent.code) === 0 ? 111111 : 0).padStart(6, '0');
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const refused = await post(origin, 'registration-requests', {
        ...CLAIM, voiceChallengeId: issued.challengeId, voiceCode: wrong,
      });
      assert.equal(refused.status, 400);
      assert.equal((await refused.json()).code, 'voice-code-invalid');
    }
    // The fourth attempt is refused by the cap before the comparison.
    const capped = await post(origin, 'registration-requests', {
      ...CLAIM, voiceChallengeId: issued.challengeId, voiceCode: sent.code,
    });
    assert.equal(capped.status, 400);
    assert.equal((await capped.json()).code, 'voice-attempts-exceeded');
    assert.equal(store.listRegistrations().length, 0);

    // Expiry is decided against the challenge's own deadline.
    const fresh = await (await post(origin, 'registration-voice', { phone: '5145550199' })).json();
    store.db.prepare('UPDATE relay_voice_challenges SET expires_at = ? WHERE id = ?')
      .run('2020-01-01T00:00:00.000Z', fresh.challengeId);
    const expired = await post(origin, 'registration-requests', {
      ...CLAIM, phone: '5145550199', voiceChallengeId: fresh.challengeId, voiceCode: sent.code,
    });
    assert.equal(expired.status, 400);
    assert.equal((await expired.json()).code, 'voice-code-expired');
  });
});

test('geolocation is advisory: valid values are stored and invalid ones are simply omitted', async () => {
  await withApp({ voiceProvider: null }, async ({ origin, store }) => {
    const geo = { lat: 45.5017, lon: -73.5673, accuracyM: 40, capturedAt: new Date().toISOString() };
    const withLocation = await post(origin, 'registration-requests', { ...CLAIM, geo });
    const body = await withLocation.json();
    assert.equal(withLocation.status, 201, JSON.stringify(body));
    assert.equal(body.geoCaptured, true);
    const stored = store.listRegistrations()[0];
    assert.equal(stored.geo.lat, 45.5017);
    assert.equal(stored.geo.lon, -73.5673);
    // Nothing about location decides eligibility: the claim is still pending and unverified.
    assert.equal(stored.status, 'pending');
    assert.equal(stored.phoneControl, 'unverified');

    const invalid = await post(origin, 'registration-requests', {
      ...CLAIM, phone: '5145550199', geo: { lat: 999, lon: 0, capturedAt: 'not-a-date' },
    });
    assert.equal(invalid.status, 201);
    const ignored = store.listRegistrations().find((row) => row.phone === '5145550199');
    assert.equal(ignored.geo, null);
  });
});
