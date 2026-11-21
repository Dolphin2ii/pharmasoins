// Pharmacy registration/impersonation controls. A request is a claim only: it cannot activate a
// pharmacy, no challenge is delivered (no provider configured), and approval requires independent
// authoritative evidence plus an independent callback bound to the representative and pharmacy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RelayStore } from '../relay/store.mjs';
import { createRelayApp } from '../relay/server.mjs';
import {
  validateRegistration, validateReviewEvidence, validateApproval, compareClaimToEvidence,
  approvalBlockers, activationBlockers, sanitizedRegistration,
} from '../relay/registration.mjs';
import { seedApprovedRegistration } from './helpers/relay-registration-fixture.mjs';
import { TERMS_VERSION } from '../cloudflare/worker/terms.mjs';

const CLAIM = {
  name: 'Pharmacie Fictive', address: '1 rue Test', city: 'Montréal', postalCode: 'H0H 0H0',
  phone: '(514) 555-0100', ownerName: 'Marie Fictive', ownerReference: 'OPQ-12345',
  representative: 'Marie Fictive', representativeRole: 'Propriétaire',
  contact: 'marie@example.test', note: 'Demande de test', consent: true,
};
const EVIDENCE = {
  owner: {
    name: 'Marie Fictive', licenseReference: 'OPQ-12345',
    sourceUrl: 'https://www.opq.org/trouver-un-pharmacien/',
    retrievedAt: '2026-11-16T12:00:00Z', status: 'verified-current',
  },
  establishment: {
    facilityId: 'facility-opq-ref-1', name: 'Pharmacie Fictive', address: '1 rue Test',
    city: 'Montréal', postalCode: 'H0H 0H0',
    phone: '5145550100', sourceUrl: 'https://www.example-listing.test/pharmacie-fictive',
    retrievedAt: '2026-11-16T11:00:00Z',
  },
  reviewedBy: 'operator-a', reviewNote: '',
};
const APPROVAL = {
  callbackAt: '2026-11-16T13:00:00Z', callbackBy: 'operator-a',
  callbackReference: 'callback-2026-11-16-001', representative: 'Marie Fictive',
  authority: 'owner', connectorIntent: 'initial', targetPharmacyId: 'pharmacie-fictive',
  connectorId: 'connector-a', keyId: 'a'.repeat(32),
  decisionNote: '',
};

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-registration-'));
  const file = path.join(dir, 'relay.sqlite');
  return { dir, file, store: new RelayStore(file) };
}

async function withApp(fn) {
  const { dir, file, store } = tempStore();
  const { app, stop } = createRelayApp({
    config: { databaseFile: file, publicOrigin: 'https://relay.example', limits: {} }, store,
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

const post = (origin, body) => fetch(`${origin}/relay/v1/registration-requests`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(withTerms(body)),
});
// The relay now refuses a claim without the exact server-presented terms acceptance, like the Worker.
const withTerms = (body) => ({
  terms: {
    accepted: true, version: TERMS_VERSION, representative: body?.representative,
    declaredAuthority: true, fallbackAcknowledged: true,
  },
  ...body,
});

test('a registration request is pending only and never creates or lists a pharmacy', async () => {
  await withApp(async ({ origin, store }) => {
    const response = await post(origin, CLAIM);
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.equal(body.status, 'pending');
    assert.equal(body.phoneControl, 'unverified', 'no OTP or voice call is claimed');
    assert.equal(store.listRegistrations()[0].status, 'pending');
    assert.equal(store.listPharmacies().length, 0, 'nothing is created in the public directory');
    const dir = await (await fetch(`${origin}/relay/v1/directory`)).json();
    assert.deepEqual(dir.pharmacies, []);
  });
});

test('duplicate phone claims are refused without revealing the existing request', async () => {
  await withApp(async ({ origin, store }) => {
    assert.equal((await post(origin, CLAIM)).status, 201);
    const duplicate = await post(origin, { ...CLAIM, name: 'Autre nom', representative: 'Autre' });
    const body = await duplicate.json();
    assert.equal(duplicate.status, 409);
    assert.equal(body.code, 'registration-duplicate');
    assert.equal(JSON.stringify(body).includes('reg_'), false);
    assert.equal(store.listRegistrations().length, 1);
  });
});

test('registration validates consent, phone and bounded text', async () => {
  await withApp(async ({ origin }) => {
    assert.equal((await post(origin, { ...CLAIM, consent: false })).status, 400);
    assert.equal((await post(origin, { ...CLAIM, phone: '123' })).status, 400);
    assert.equal((await post(origin, { ...CLAIM, name: 'x'.repeat(200) })).status, 400);
    assert.equal((await post(origin, { ...CLAIM, name: 'Pharmacie\u0000Fictive' })).status, 400);
  });
});

test('registration is rate limited per client', async () => {
  await withApp(async ({ origin }) => {
    for (let index = 0; index < 5; index += 1) {
      await post(origin, { ...CLAIM, phone: `51455501${String(index).padStart(2, '0')}` });
    }
    const limited = await post(origin, { ...CLAIM, phone: '5145550199' });
    assert.equal(limited.status, 429);
  });
});

test('concurrent duplicate phone claims create exactly one open request', async () => {
  await withApp(async ({ origin, store }) => {
    const [first, second] = await Promise.all([
      post(origin, { ...CLAIM, phone: '5145550188' }),
      post(origin, { ...CLAIM, phone: '(514) 555-0188', name: 'Variante concurrente' }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    assert.equal(store.listRegistrations().length, 1);
  });
});

test('evidence requires separate owner and establishment sources, real dates and a known owner status', () => {
  const clone = () => JSON.parse(JSON.stringify(EVIDENCE));
  assert.throws(() => {
    const v = clone(); v.owner.sourceUrl = 'http://opq.org/x'; return validateReviewEvidence(v);
  }, /owner-source-url-invalid/);
  assert.throws(() => {
    const v = clone(); v.establishment.sourceUrl = 'https://user:pass@listing.test/x'; return validateReviewEvidence(v);
  }, /establishment-source-url-invalid/);
  assert.throws(() => {
    const v = clone(); v.establishment.retrievedAt = '2026-02-30T00:00:00Z'; return validateReviewEvidence(v);
  }, /establishment-retrieved-at-invalid/);
  assert.throws(() => {
    const v = clone(); v.owner.retrievedAt = '2026-11-16T12:00:00+05:00'; return validateReviewEvidence(v);
  }, /owner-retrieved-at-invalid/);
  assert.throws(() => {
    const v = clone(); v.owner.retrievedAt = '2999-01-01T00:00:00Z'; return validateReviewEvidence(v);
  }, /owner-retrieved-at-future/);
  assert.throws(() => {
    const v = clone(); v.owner.status = 'self-attested'; return validateReviewEvidence(v);
  }, /owner-status-invalid/);
  assert.doesNotThrow(() => validateReviewEvidence(clone()));
});

test('a claim that disagrees with independent evidence is reported, never auto-approved', () => {
  const registration = { claim: validateRegistration(CLAIM) };
  const evidence = validateReviewEvidence(EVIDENCE);
  assert.deepEqual(compareClaimToEvidence(registration.claim, evidence), []);
  assert.deepEqual(
    compareClaimToEvidence(registration.claim, {
      ...evidence,
      owner: { ...evidence.owner, name: 'Autre Pharmacien' },
      establishment: { ...evidence.establishment, name: 'Pharmacie Autre', phone: '5145550199' },
    }),
    ['owner-name', 'name', 'phone'],
  );
});

test('approval refuses missing evidence, an unverified owner, mismatches, wrong target or authority data', () => {
  const claim = validateRegistration(CLAIM);
  const evidence = validateReviewEvidence(EVIDENCE);
  const decision = validateApproval(APPROVAL);
  const pharmacy = {
    id: 'pharmacie-fictive', name: claim.name, address: claim.address, city: claim.city,
    postalCode: claim.postalCode, phone: claim.phone,
  };
  const approved = { status: 'approved', pharmacyId: pharmacy.id, claim, evidence, mismatches: [] };

  assert.deepEqual(approvalBlockers(approved, decision, pharmacy), []);
  assert.deepEqual(approvalBlockers({ ...approved, evidence: null }, decision, pharmacy), ['registration-review-required']);
  assert.deepEqual(
    approvalBlockers({ ...approved, evidence: { ...evidence, owner: { ...evidence.owner, status: 'not-checked' } } }, decision, pharmacy),
    ['owner-not-verified'],
  );
  assert.deepEqual(
    approvalBlockers({ ...approved, mismatches: ['phone'] }, decision, pharmacy),
    ['claim-evidence-mismatch'],
  );
  assert.deepEqual(
    approvalBlockers(approved, { ...decision, representative: 'Quelqu’un d’autre' }, pharmacy),
    ['representative-mismatch'],
  );
  // The phone alone is not the target: a different name/address/city at the same number is refused.
  assert.deepEqual(
    approvalBlockers(approved, decision, { ...pharmacy, phone: '5145550199' }),
    ['pharmacy-phone-mismatch'],
  );
  assert.deepEqual(
    approvalBlockers(approved, decision, { ...pharmacy, name: 'Pharmacie Autre' }),
    ['pharmacy-name-mismatch'],
  );
  assert.deepEqual(
    approvalBlockers(approved, decision, { ...pharmacy, address: '2 rue Autre' }),
    ['pharmacy-address-mismatch'],
  );
  assert.deepEqual(
    approvalBlockers(approved, decision, { ...pharmacy, city: 'Québec' }),
    ['pharmacy-city-mismatch'],
  );
  assert.deepEqual(
    approvalBlockers(approved, decision, { ...pharmacy, postalCode: 'H1H 1H1' }),
    ['pharmacy-postalCode-mismatch'],
  );
  assert.deepEqual(
    approvalBlockers(approved, { ...decision, targetPharmacyId: 'autre-pharmacie' }, pharmacy),
    ['callback-target-mismatch'],
  );
  assert.deepEqual(
    approvalBlockers(approved, { ...decision, connectorIntent: 'invented' }, pharmacy),
    ['connector-intent-invalid'],
  );
});

test('activation requires an approved request bound to this pharmacy and its reviewed identity', () => {
  const claim = validateRegistration(CLAIM);
  const evidence = validateReviewEvidence(EVIDENCE);
  const pharmacy = {
    id: 'pharmacie-fictive', name: claim.name, address: claim.address, city: claim.city,
    postalCode: claim.postalCode, phone: claim.phone,
  };
  assert.deepEqual(activationBlockers(null, pharmacy), ['registration-approval-required']);
  assert.deepEqual(
    activationBlockers({ status: 'pending', pharmacyId: pharmacy.id, claim }, pharmacy),
    ['registration-approval-required'],
  );
  assert.deepEqual(
    activationBlockers({ status: 'approved', pharmacyId: 'autre', claim, evidence }, pharmacy),
    ['registration-approval-required'],
  );
  assert.deepEqual(
    activationBlockers({ status: 'approved', pharmacyId: pharmacy.id, claim, evidence }, { ...pharmacy, phone: '5145550199' }),
    ['registration-phone-mismatch'],
  );
  assert.deepEqual(
    activationBlockers({ status: 'approved', pharmacyId: pharmacy.id, claim, evidence }, { ...pharmacy, name: 'Pharmacie Autre' }),
    ['registration-name-mismatch'],
  );
  assert.deepEqual(
    activationBlockers({ status: 'approved', pharmacyId: pharmacy.id, claim, evidence }, { ...pharmacy, address: '2 rue Autre' }),
    ['registration-address-mismatch'],
  );
  assert.deepEqual(
    activationBlockers({ status: 'approved', pharmacyId: pharmacy.id, claim, evidence }, { ...pharmacy, postalCode: 'H1H 1H1' }),
    ['registration-postalCode-mismatch'],
  );
  assert.deepEqual(
    activationBlockers({ status: 'approved', pharmacyId: pharmacy.id, claim, evidence }, pharmacy),
    [],
  );
});

test('a pending request cannot be approved without review and a decision is one-shot', () => {
  const { store } = tempStore();
  try {
    const claim = validateRegistration(CLAIM);
    store.createRegistration({ reference: 'reg_one_0000000001', claim });
    assert.throws(
      () => store.decideRegistration({ reference: 'reg_one_0000000001', status: 'approved', decision: {} }),
      /registration-review-required/,
    );
    const evidence = validateReviewEvidence(EVIDENCE);
    assert.equal(store.reviewRegistration({ reference: 'reg_one_0000000001', evidence, mismatches: [] }).status, 'pending');
    const approved = store.decideRegistration({
      reference: 'reg_one_0000000001', status: 'approved', decision: {}, pharmacyId: 'pharmacie-fictive',
    });
    assert.equal(approved.status, 'approved');
    assert.equal(store.decideRegistration({
      reference: 'reg_one_0000000001', status: 'denied', decision: {}, reason: 'late',
    }), null, 'a decision cannot be reversed by a second command');
  } finally {
    store.close();
  }
});

test('the same connector fingerprint cannot be published for two pharmacies', () => {
  const { store } = tempStore();
  try {
    const base = { address: '', city: 'Montréal', postalCode: '', phone: '5145550100', timezone: 'America/Toronto' };
    store.upsertPharmacy({ ...base, id: 'a', name: 'A', active: true, verifiedAt: '2026-11-17T00:00:00.000Z' });
    store.upsertPharmacy({ ...base, id: 'b', name: 'B', active: true, verifiedAt: '2026-11-17T00:00:00.000Z' });
    store.insertConnector({ id: 'connector-a', pharmacyId: 'a', secretHash: 'a'.repeat(64) });
    store.insertConnector({ id: 'connector-b', pharmacyId: 'b', secretHash: 'b'.repeat(64) });
    store.publishKey({ connectorId: 'connector-a', keyId: 'f'.repeat(32), publicJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } });
    assert.throws(
      () => store.publishKey({ connectorId: 'connector-b', keyId: 'f'.repeat(32), publicJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } }),
      /duplicate-connector-key/,
    );
  } finally {
    store.close();
  }
});

test('a first key needs an approved registration, its intent is enforced and one approval authorizes one key', () => {
  const { store } = tempStore();
  try {
    store.upsertPharmacy({
      id: 'a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550100', timezone: 'America/Toronto', active: true, verifiedAt: '2026-11-17T00:00:00.000Z',
    });
    store.insertConnector({ id: 'connector-a', pharmacyId: 'a', secretHash: 'a'.repeat(64) });
    const jwk = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' };
    const first = store.publishKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), publicJwk: jwk });
    assert.equal(first.approved, false, 'a fresh key is pending until the operator approves it');
    assert.equal(store.getPharmacy('a').key, null, 'a pending key is not published in the directory');

    // An authenticated connector is not a verifier: without an approved registration nothing is public.
    assert.throws(
      () => store.approveKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), approvedBy: 'operator' }),
      /registration-approval-required/,
    );
    assert.equal(store.getPharmacy('a').key, null);

    // A recovery/replacement approval cannot bootstrap the first key.
    const recovery = seedApprovedRegistration(store, { pharmacyId: 'a', connectorId: 'connector-a', keyId: 'a'.repeat(32), intent: 'recovery' });
    assert.throws(
      () => store.approveKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), reference: recovery }),
      /connector-intent-requires-existing-key/,
    );

    // The exact first key is approved and the approved registration is consumed.
    const initial = seedApprovedRegistration(store, { pharmacyId: 'a', connectorId: 'connector-a', keyId: 'a'.repeat(32), intent: 'initial' });
    const approved = store.approveKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), reference: initial });
    assert.equal(approved.keyId, 'a'.repeat(32));
    assert.equal(store.getPharmacy('a').key.keyId, 'a'.repeat(32));
    assert.equal(store.getRegistration(initial).decision.consumedKeyId, 'a'.repeat(32));

    // Same-key heartbeat keeps the approval and the directory key.
    const heartbeat = store.publishKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), publicJwk: jwk });
    assert.equal(heartbeat.approved, true);
    assert.equal(store.getPharmacy('a').key.keyId, 'a'.repeat(32));

    // A replacement key is pending and does not displace the approved key.
    const replacement = store.publishKey({ connectorId: 'connector-a', keyId: 'b'.repeat(32), publicJwk: jwk });
    assert.equal(replacement.approved, false);
    assert.equal(store.getPharmacy('a').key.keyId, 'a'.repeat(32), 'the working directory key is not removed');

    // The consumed initial approval can never authorize the arbitrary replacement key.
    assert.throws(
      () => store.approveKey({ connectorId: 'connector-a', keyId: 'b'.repeat(32), reference: initial }),
      /registration-approval-consumed/,
    );
    assert.equal(store.getPharmacy('a').key.keyId, 'a'.repeat(32));
    // A fresh `initial` approval is exhausted once the pharmacy already has an approved key.
    const secondInitial = seedApprovedRegistration(store, { pharmacyId: 'a', connectorId: 'connector-a', keyId: 'b'.repeat(32), intent: 'initial' });
    assert.throws(
      () => store.approveKey({ connectorId: 'connector-a', keyId: 'b'.repeat(32), reference: secondInitial }),
      /connector-intent-initial-exhausted/,
    );
    // A separately reviewed replacement approval authorizes exactly this new key.
    const replacementRef = seedApprovedRegistration(store, { pharmacyId: 'a', connectorId: 'connector-a', keyId: 'b'.repeat(32), intent: 'replacement' });
    store.approveKey({ connectorId: 'connector-a', keyId: 'b'.repeat(32), reference: replacementRef });
    assert.equal(store.getPharmacy('a').key.keyId, 'b'.repeat(32), 'approval switches the public key');
    // An unknown pending key cannot be approved even with a valid reference.
    store.publishKey({ connectorId: 'connector-a', keyId: 'd'.repeat(32), publicJwk: jwk });
    const unusedRef = seedApprovedRegistration(store, { pharmacyId: 'a', connectorId: 'connector-a', keyId: 'd'.repeat(32), intent: 'replacement' });
    assert.equal(store.approveKey({ connectorId: 'connector-a', keyId: 'e'.repeat(32), reference: unusedRef }), null);
    assert.equal(store.getPharmacy('a').key.keyId, 'b'.repeat(32));
    assert.equal(store.getRegistration(unusedRef).decision.consumedAt, undefined, 'the wrong-key attempt did not consume the approval');
  } finally {
    store.close();
  }
});

test('a verified pharmacy cannot change its reviewed public identity from the connector or an upsert', () => {
  const { store } = tempStore();
  try {
    store.upsertPharmacy({
      id: 'a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal', postalCode: 'H0H 0H0',
      phone: '5145550100', timezone: 'America/Toronto', active: true, verifiedAt: '2026-11-17T00:00:00.000Z',
    });
    const base = {
      pharmacyId: 'a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal',
      postalCode: 'H0H 0H0', phone: '5145550100', timezone: 'America/Toronto',
    };
    // Every protected field is refused atomically; nothing partially changes.
    for (const change of [
      { phone: '5145550199' }, { name: 'Pharmacie Renommée' }, { address: '2 rue Autre' },
      { city: 'Québec' }, { postalCode: 'H1H 1H1' },
    ]) {
      const result = store.updatePublicProfile({ ...base, ...change });
      assert.deepEqual(result, { ok: false, code: 'profile-identity-review-required' }, JSON.stringify(change));
      assert.equal(store.getPharmacy('a').name, 'Pharmacie A');
      assert.equal(store.getPharmacy('a').address, '1 rue Fictive');
      assert.equal(store.getPharmacy('a').city, 'Montréal');
      assert.equal(store.getPharmacy('a').postalCode, 'H0H 0H0');
      assert.equal(store.getPharmacy('a').phone, '5145550100');
    }
    // The same reviewed values, unprotected settings and accent/case variants are accepted.
    assert.deepEqual(store.updatePublicProfile({ ...base, name: 'PHARMACIE A', timezone: 'America/New_York' }), { ok: true });
    assert.equal(store.getPharmacy('a').timezone, 'America/New_York');
    // An operator upsert cannot silently rewrite the verified identity either.
    assert.throws(() => store.upsertPharmacy({
      id: 'a', name: 'Pharmacie Renommée', address: '1 rue Fictive', city: 'Montréal', postalCode: 'H0H 0H0',
      phone: '5145550100', timezone: 'America/Toronto', active: true, verifiedAt: '2026-11-18T00:00:00.000Z',
    }), /pharmacy-identity-review-required/);
    assert.equal(store.getPharmacy('a').name, 'PHARMACIE A');
    // The explicit operator deactivation drops the verified identity; only then may a reviewed change be
    // applied, and it must be re-verified with a matching approved registration.
    store.upsertPharmacy({ ...base, id: 'a', name: 'PHARMACIE A', active: false, verifiedAt: null });
    store.upsertPharmacy({ ...base, id: 'a', name: 'Pharmacie Renommée', active: false, verifiedAt: null });
    assert.equal(store.getPharmacy('a').name, 'Pharmacie Renommée');
    assert.equal(store.getPharmacy('a').verifiedAt, null);
  } finally {
    store.close();
  }
});

test('the audit view carries public facts and reviewer identity, not submitted free text or contact details', () => {
  const { store } = tempStore();
  try {
    const claim = validateRegistration(CLAIM);
    store.createRegistration({ reference: 'reg_two_0000000001', claim });
    const evidence = validateReviewEvidence(EVIDENCE);
    store.reviewRegistration({ reference: 'reg_two_0000000001', evidence, mismatches: [] });
    const view = sanitizedRegistration(store.getRegistration('reg_two_0000000001'));
    assert.equal(view.status, 'pending');
    assert.equal(view.reviewedBy, 'operator-a');
    assert.equal(JSON.stringify(view).includes('marie@example.test'), false);
    assert.equal(JSON.stringify(view).includes('OPQ-12345'), false);
    assert.equal(JSON.stringify(view).includes('Demande de test'), false);
    assert.equal(JSON.stringify(view).includes('sourceUrl'), false);
  } finally {
    store.close();
  }
});

test('an approval bound to one connector/key cannot authorize a different pending key first', () => {
  const { store } = tempStore();
  try {
    store.upsertPharmacy({
      id: 'a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550100', timezone: 'America/Toronto', active: true, verifiedAt: '2026-11-17T00:00:00.000Z',
    });
    const jwk = { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) };
    for (const [connectorId, keyId] of [['connector-a', 'a'.repeat(32)], ['connector-b', 'b'.repeat(32)]]) {
      store.insertConnector({ id: connectorId, pharmacyId: 'a', secretHash: `${connectorId}`.padEnd(64, '0') });
      store.publishKey({ connectorId, keyId, publicJwk: jwk });
    }
    const reference = seedApprovedRegistration(store, {
      pharmacyId: 'a', connectorId: 'connector-a', keyId: 'a'.repeat(32), intent: 'initial',
    });
    // The unrelated pending key on the other connector is refused first and does not consume the approval.
    assert.throws(
      () => store.approveKey({ connectorId: 'connector-b', keyId: 'b'.repeat(32), reference }),
      /connector-approval-mismatch/,
    );
    // The right connector with a key that is not pending there is also refused without consumption.
    assert.equal(store.approveKey({ connectorId: 'connector-a', keyId: 'b'.repeat(32), reference }), null);
    assert.equal(store.getRegistration(reference).decision.consumedAt, undefined);
    assert.equal(store.getPharmacy('a').key, null, 'nothing is public after the refused attempts');
    // Only the exact reviewed pair publishes.
    store.approveKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), reference });
    assert.equal(store.getPharmacy('a').key.keyId, 'a'.repeat(32));
    assert.equal(store.getConnector('connector-b').revoked_at !== null, true, 'the other transport is revoked');
    assert.equal(store.getConnector('connector-a').revoked_at, null);
  } finally {
    store.close();
  }
});

test('revocation never restores initial eligibility; recovery is the explicit path', () => {
  const { store } = tempStore();
  try {
    store.upsertPharmacy({
      id: 'a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550100', timezone: 'America/Toronto', active: true, verifiedAt: '2026-11-17T00:00:00.000Z',
    });
    const jwk = { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) };
    store.insertConnector({ id: 'connector-a', pharmacyId: 'a', secretHash: 'a'.repeat(64) });
    store.publishKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), publicJwk: jwk });
    const initial = seedApprovedRegistration(store, {
      pharmacyId: 'a', connectorId: 'connector-a', keyId: 'a'.repeat(32), intent: 'initial',
    });
    store.approveKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), reference: initial });
    assert.equal(store.revokeConnector('connector-a'), true);
    assert.equal(store.getPharmacy('a').key, null, 'the revoked key is no longer public');

    // A new connector after revocation is still a recovery, never a first enrollment.
    store.insertConnector({ id: 'connector-c', pharmacyId: 'a', secretHash: 'c'.repeat(64) });
    store.publishKey({ connectorId: 'connector-c', keyId: 'c'.repeat(32), publicJwk: jwk });
    const secondInitial = seedApprovedRegistration(store, {
      pharmacyId: 'a', connectorId: 'connector-c', keyId: 'c'.repeat(32), intent: 'initial',
    });
    assert.throws(
      () => store.approveKey({ connectorId: 'connector-c', keyId: 'c'.repeat(32), reference: secondInitial }),
      /connector-intent-initial-exhausted/,
    );
    assert.equal(store.getPharmacy('a').key, null);
    const recovery = seedApprovedRegistration(store, {
      pharmacyId: 'a', connectorId: 'connector-c', keyId: 'c'.repeat(32), intent: 'recovery',
    });
    store.approveKey({ connectorId: 'connector-c', keyId: 'c'.repeat(32), reference: recovery });
    assert.equal(store.getPharmacy('a').key.keyId, 'c'.repeat(32));
  } finally {
    store.close();
  }
});

test('a replacement on another connector revokes the superseded transport, a same-connector rotation keeps it', () => {
  const { store } = tempStore();
  try {
    store.upsertPharmacy({
      id: 'a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550100', timezone: 'America/Toronto', active: true, verifiedAt: '2026-11-17T00:00:00.000Z',
    });
    const jwk = { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) };
    store.insertConnector({ id: 'connector-a', pharmacyId: 'a', secretHash: 'a'.repeat(64) });
    store.publishKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), publicJwk: jwk });
    const initial = seedApprovedRegistration(store, {
      pharmacyId: 'a', connectorId: 'connector-a', keyId: 'a'.repeat(32), intent: 'initial',
    });
    store.approveKey({ connectorId: 'connector-a', keyId: 'a'.repeat(32), reference: initial });

    store.insertConnector({ id: 'connector-b', pharmacyId: 'a', secretHash: 'b'.repeat(64) });
    store.publishKey({ connectorId: 'connector-b', keyId: 'b'.repeat(32), publicJwk: jwk });
    const replacement = seedApprovedRegistration(store, {
      pharmacyId: 'a', connectorId: 'connector-b', keyId: 'b'.repeat(32), intent: 'replacement',
    });
    store.approveKey({ connectorId: 'connector-b', keyId: 'b'.repeat(32), reference: replacement });
    assert.equal(store.getPharmacy('a').key.keyId, 'b'.repeat(32));
    assert.equal(store.getConnector('connector-a').revoked_at !== null, true, 'the superseded transport is revoked');
    assert.equal(store.getConnector('connector-b').revoked_at, null);
    assert.equal(store.getConnector('connector-a').revoked_at !== null, true);

    // A same-connector key rotation keeps that connector's transport credential and authority.
    store.publishKey({ connectorId: 'connector-b', keyId: 'c'.repeat(32), publicJwk: jwk });
    const rotation = seedApprovedRegistration(store, {
      pharmacyId: 'a', connectorId: 'connector-b', keyId: 'c'.repeat(32), intent: 'replacement',
    });
    store.approveKey({ connectorId: 'connector-b', keyId: 'c'.repeat(32), reference: rotation });
    assert.equal(store.getPharmacy('a').key.keyId, 'c'.repeat(32));
    assert.equal(store.getConnector('connector-b').revoked_at, null);
  } finally {
    store.close();
  }
});

test('a public replacement request is accepted after approval and can be published separately', async () => {
  await withApp(async ({ origin, store }) => {
    const identity = (keyId) => ({ keyId, publicJwk: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) } });
    const approve = (reference, connectorId, keyId, intent) => {
      const decision = validateApproval({ ...APPROVAL, connectorId, keyId, connectorIntent: intent });
      return store.decideRegistration({ reference, status: 'approved', decision, pharmacyId: 'pharmacie-fictive' });
    };

    // First public request, reviewed and published through the operator steps.
    const firstPost = await post(origin, CLAIM);
    assert.equal(firstPost.status, 201);
    const firstRef = (await firstPost.json()).reference;
    store.upsertPharmacy({
      id: 'pharmacie-fictive', name: CLAIM.name, address: CLAIM.address, city: CLAIM.city,
      postalCode: CLAIM.postalCode, phone: '5145550100', timezone: 'America/Toronto',
    });
    store.insertConnector({ id: 'connector-first', pharmacyId: 'pharmacie-fictive', secretHash: 'a'.repeat(64) });
    store.publishKey({ connectorId: 'connector-first', ...identity('a'.repeat(32)) });
    store.reviewRegistration({ reference: firstRef, evidence: validateReviewEvidence(EVIDENCE), mismatches: [] });
    approve(firstRef, 'connector-first', 'a'.repeat(32), 'initial');
    store.approveKey({ connectorId: 'connector-first', keyId: 'a'.repeat(32), reference: firstRef });
    assert.equal(store.getPharmacy('pharmacie-fictive').key.keyId, 'a'.repeat(32));

    // The approved history no longer blocks a new claim for the same establishment.
    const replacementPost = await post(origin, { ...CLAIM, representative: 'Marie Fictive' });
    assert.equal(replacementPost.status, 201, 'a replacement request is not refused forever');
    const replacementRef = (await replacementPost.json()).reference;
    // A second claim while the replacement is still pending is refused atomically.
    const concurrent = await post(origin, { ...CLAIM, name: 'Pharmacie Fictive 2' });
    assert.equal(concurrent.status, 409);

    // The replacement is reviewed, approved for its own connector/key, and published.
    store.insertConnector({ id: 'connector-second', pharmacyId: 'pharmacie-fictive', secretHash: 'b'.repeat(64) });
    store.publishKey({ connectorId: 'connector-second', ...identity('b'.repeat(32)) });
    store.reviewRegistration({ reference: replacementRef, evidence: validateReviewEvidence(EVIDENCE), mismatches: [] });
    approve(replacementRef, 'connector-second', 'b'.repeat(32), 'replacement');
    store.approveKey({ connectorId: 'connector-second', keyId: 'b'.repeat(32), reference: replacementRef });
    assert.equal(store.getPharmacy('pharmacie-fictive').key.keyId, 'b'.repeat(32));
    // The first transport lost authority when the replacement adopted it.
    assert.equal(store.getConnector('connector-first').revoked_at !== null, true);
  });
});

test('an operator identity correction keeps active/verified flags and is explicit', () => {
  const { dir, store } = tempStore();
  try {
    const base = { address: '1 rue Test', city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550100' };
    store.upsertPharmacy({
      ...base, id: 'pharmacie-affichage', name: 'Ancien nom', active: true, verifiedAt: '2026-11-17T00:00:00.000Z',
    });
    const updated = store.operatorUpdateIdentity({
      id: 'pharmacie-affichage', name: 'Pharmacie AI PharmAgent', address: 'Montréal, QC',
      city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550142',
    });
    assert.equal(updated.name, 'Pharmacie AI PharmAgent');
    assert.equal(updated.address, 'Montréal, QC');
    assert.equal(updated.active, true);
    assert.equal(updated.verifiedAt, '2026-11-17T00:00:00.000Z');
    assert.throws(() => store.operatorUpdateIdentity({ id: 'absent', name: 'x' }), /pharmacy-not-found/);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the relay serves the exact immutable terms payload and advertises its version', async () => {
  await withApp(async ({ origin }) => {
    const served = await fetch(`${origin}/relay/v1/terms`);
    assert.equal(served.status, 200);
    const { terms } = await served.json();
    assert.equal(terms.version, TERMS_VERSION);
    // The hash is computed from the body the relay itself serves, never from the client.
    assert.match(terms.hash, /^[a-f0-9]{64}$/);
    const config = await (await fetch(`${origin}/relay/v1/client-config`)).json();
    assert.equal(config.termsVersion, TERMS_VERSION);
  });
});

test('registration without, with a stale, or with a mismatched terms acceptance fails closed', async () => {
  await withApp(async ({ origin, store }) => {
    const bare = await fetch(`${origin}/relay/v1/registration-requests`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(CLAIM),
    });
    assert.equal(bare.status, 400);
    assert.equal((await bare.json()).code, 'terms-acceptance-required');

    const stale = await post(origin, {
      ...CLAIM, terms: { accepted: true, version: '2026-01-01-draft-0', representative: CLAIM.representative, declaredAuthority: true, fallbackAcknowledged: true },
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'terms-version-stale');

    const mismatch = await post(origin, {
      ...CLAIM, terms: { accepted: true, version: TERMS_VERSION, representative: 'Quelqu’un d’autre', declaredAuthority: true, fallbackAcknowledged: true },
    });
    assert.equal(mismatch.status, 400);
    assert.equal((await mismatch.json()).code, 'terms-representative-mismatch');
    assert.equal(store.listRegistrations().length, 0, 'a refused claim records nothing');
  });
});

test('a valid claim records one immutable terms acceptance bound to the approved pharmacy', async () => {
  const { dir, file, store } = tempStore();
  try {
    const { app, stop } = createRelayApp({
      config: { databaseFile: file, publicOrigin: 'https://relay.example', limits: {} }, store,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    try {
      const response = await post(origin, CLAIM);
      const body = await response.json();
      assert.equal(response.status, 201, JSON.stringify(body));
      assert.equal(body.termsVersion, TERMS_VERSION);
      const reference = body.reference;
      const acceptance = store.getTermsAcceptance(reference);
      assert.equal(acceptance.termsVersion, TERMS_VERSION);
      assert.equal(acceptance.representative, CLAIM.representative);
      assert.equal(acceptance.pharmacyId, null);
      assert.equal(store.getRegistration(reference).terms.hash, acceptance.termsHash);

      // The accepted version/hash are the server's, never the client's.
      assert.equal(acceptance.termsHash, (await (await fetch(`${origin}/relay/v1/terms`)).json()).terms.hash);

      store.upsertPharmacy({ id: 'pharmacie-fictive', name: 'Pharmacie Fictive', address: '1 rue Test', city: 'Montréal', phone: '5145550100' });
      store.reviewRegistration({ reference, evidence: validateReviewEvidence(EVIDENCE), mismatches: [] });
      store.decideRegistration({ reference, status: 'approved', decision: {}, pharmacyId: 'pharmacie-fictive' });
      assert.equal(store.getTermsAcceptance(reference).pharmacyId, 'pharmacie-fictive');
      assert.equal(store.getTermsAcceptance(reference).termsHash, acceptance.termsHash);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      stop();
    }
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
