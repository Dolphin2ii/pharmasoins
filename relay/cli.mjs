#!/usr/bin/env node
// Relay operator CLI. It is the only place that creates a pharmacy, verifies it or issues a connector
// enrollment token. Tokens and secrets are printed once to stdout by explicit command, never logged.
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { loadRelayConfig } from './config.mjs';
import { RelayStore } from './store.mjs';
import { normalizePhone } from '../clinical/shared/phone.mjs';
import { keyIdFor } from '../clinical/shared/envelope.mjs';
import {
  validateReviewEvidence, validateApproval, compareClaimToEvidence, sanitizedRegistration,
  approvalBlockers,
} from './registration.mjs';

const args = process.argv.slice(2);
const command = args.shift();
function option(name, fallback = null) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}
function flag(name) {
  return args.includes(`--${name}`);
}
function required(name) {
  const value = option(name);
  if (!value) throw new Error(`--${name} is required`);
  return value;
}

if (!command) {
  console.error('usage: relay/cli.mjs <add-pharmacy|verify|deactivate|enroll|approve-key|revoke-connector|set-staff-origin|rename-pharmacy|list|events|registration-list|registration-review|registration-approve|registration-deny> --config <file>');
  process.exit(2);
}

const config = loadRelayConfig(required('config'), { allowLocalOrigin: process.env.AIPHARM_RELAY_ALLOW_LOCAL === '1' });
const store = new RelayStore(config.databaseFile);

try {
  if (command === 'add-pharmacy') {
    const phone = normalizePhone(required('phone'));
    if (!phone) throw new Error('--phone is invalid');
    const pharmacy = store.upsertPharmacy({
      id: required('id'),
      name: required('name'),
      address: option('address', ''),
      city: option('city', ''),
      postalCode: option('postal', ''),
      phone,
      timezone: option('timezone', 'America/Toronto'),
    });
    console.log(JSON.stringify({ ok: true, pharmacy }, null, 2));
  } else if (command === 'verify' || command === 'deactivate') {
    const pharmacy = store.getPharmacy(required('id'));
    if (!pharmacy) throw new Error('pharmacy-not-found');
    const at = new Date().toISOString();
    let updated;
    if (command === 'verify') {
      // Directory activation requires an approved registration request for this exact pharmacy AND the
      // key approval it actually consumed: that exact connector+key must still be the live approved
      // directory binding, matching the reviewed identity. The preflight derives the JWK fingerprint;
      // it is not write authority. The synchronous store transaction re-reads every authority input and
      // performs the active/verified write atomically, so a replacement, revocation, approval or
      // identity change that lands during the await refuses the activation instead of authorizing it.
      const reference = required('request');
      const preflight = await store.activationBinding({ pharmacyId: pharmacy.id, reference });
      if (!preflight.ok) throw new Error(preflight.blockers[0]);
      const activated = store.activateVerified({
        pharmacyId: pharmacy.id, reference, expected: preflight.binding, at,
      });
      if (!activated.ok) throw new Error(activated.blockers[0]);
      updated = activated.pharmacy;
    } else {
      // Deactivation also drops the verified identity: it is the only explicit operator path that lets a
      // later reviewed identity be applied (`add-pharmacy` then `verify` with a new approved request).
      updated = store.upsertPharmacy({
        id: pharmacy.id, name: pharmacy.name, address: pharmacy.address, city: pharmacy.city,
        postalCode: pharmacy.postalCode, phone: pharmacy.phone, timezone: pharmacy.timezone,
        active: false, verifiedAt: null,
      });
    }
    store.addEvent({ id: randomUUID(), kind: `pharmacy-${command}`, pharmacyId: pharmacy.id, at });
    console.log(JSON.stringify({ ok: true, pharmacy: updated }, null, 2));
  } else if (command === 'registration-list') {
    const status = option('status');
    console.log(JSON.stringify({
      ok: true,
      registrations: store.listRegistrations(status || null).map(sanitizedRegistration),
    }, null, 2));
  } else if (command === 'registration-review') {
    const reference = required('reference');
    const registration = store.getRegistration(reference);
    if (!registration) throw new Error('registration-not-found');
    const evidence = validateReviewEvidence({
      owner: {
        name: required('owner-name'),
        licenseReference: required('owner-license'),
        sourceUrl: required('owner-source-url'),
        retrievedAt: required('owner-retrieved-at'),
        status: required('owner-status'),
      },
      establishment: {
        facilityId: required('facility-id'),
        name: required('official-name'),
        address: required('official-address'),
        city: required('official-city'),
        postalCode: option('official-postal', ''),
        phone: required('official-phone'),
        sourceUrl: required('establishment-source-url'),
        retrievedAt: required('establishment-retrieved-at'),
      },
      reviewedBy: required('reviewed-by'),
      reviewNote: option('note', ''),
    });
    const mismatches = compareClaimToEvidence(registration.claim, evidence);
    const reviewed = store.reviewRegistration({ reference, evidence, mismatches });
    if (!reviewed) throw new Error('registration-not-pending');
    store.addEvent({
      id: randomUUID(), kind: 'registration-reviewed',
      meta: { reference, ownerStatus: evidence.owner.status, mismatches },
    });
    // Differences are reported for a person to resolve; nothing is auto-approved.
    console.log(JSON.stringify({ ok: true, registration: sanitizedRegistration(reviewed), mismatches }, null, 2));
  } else if (command === 'registration-approve') {
    const reference = required('reference');
    const pharmacy = store.getPharmacy(required('pharmacy'));
    if (!pharmacy) throw new Error('pharmacy-not-found');
    const registration = store.getRegistration(reference);
    if (!registration) throw new Error('registration-not-found');
    if (registration.status !== 'pending') throw new Error('registration-not-pending');
    if (!registration.evidence) throw new Error('registration-review-required');
    // The approval records the exact pending connector and the key id derived from its published JWK, so
    // the callback authority is bound to one pair before any publication can be authorized.
    const connector = store.getConnector(required('connector'));
    if (!connector || connector.pharmacy_id !== pharmacy.id) throw new Error('connector-pharmacy-mismatch');
    const keyId = required('key');
    const pendingKey = store.getPendingKey(connector.id, keyId);
    if (!pendingKey) throw new Error('connector-key-not-found');
    const derived = await keyIdFor(pendingKey.publicJwk);
    if (derived !== keyId) throw new Error('connector-key-mismatch');
    const decision = validateApproval({
      callbackAt: required('callback-at'),
      callbackBy: required('callback-by'),
      callbackReference: required('callback-reference'),
      representative: required('representative'),
      authority: required('authority'),
      connectorIntent: required('connector-intent'),
      connectorId: connector.id,
      keyId: derived,
      targetPharmacyId: pharmacy.id,
      decisionNote: option('note', ''),
    });
    // Advisory preflight only: the store gate re-loads the current registration/evidence/identity and
    // re-runs every blocker inside its synchronous write transaction before writing the decision.
    const blockers = approvalBlockers(registration, decision, pharmacy);
    if (blockers.length) throw new Error(blockers[0]);
    const approved = store.approveRegistration({
      reference, pharmacyId: pharmacy.id, decision,
      expectedKey: {
        connectorId: connector.id, keyId: derived, fingerprint: derived, publicJwk: pendingKey.publicJwk,
      },
    });
    if (!approved.ok) throw new Error(approved.code);
    store.addEvent({ id: randomUUID(), kind: 'registration-approved', meta: { reference, authority: decision.authority } });
    console.log(JSON.stringify({ ok: true, registration: sanitizedRegistration(approved.registration) }, null, 2));
  } else if (command === 'registration-deny') {
    const reference = required('reference');
    const reason = required('reason');
    const denied = store.decideRegistration({
      reference, status: 'denied', decision: { deniedBy: option('operator', '') }, reason,
    });
    if (!denied) throw new Error('registration-not-pending');
    store.addEvent({ id: randomUUID(), kind: 'registration-denied', meta: { reference } });
    console.log(JSON.stringify({ ok: true, registration: sanitizedRegistration(denied) }, null, 2));
  } else if (command === 'approve-key') {
    const connector = store.getConnector(required('connector'));
    if (!connector) throw new Error('connector-not-found');
    const pharmacy = store.getPharmacy(connector.pharmacy_id);
    if (!pharmacy) throw new Error('pharmacy-not-found');
    // A connector credential is not a verifier. The store enforces an approved, unconsumed registration
    // for this pharmacy whose connector intent matches the actual situation, and consumes it for exactly
    // this key: an initial-only approval can never authorize a later unrelated replacement or recovery.
    const reference = required('request');
    const keyId = required('key');
    const approved = store.approveKey({
      connectorId: connector.id, keyId, reference, approvedBy: option('operator', ''),
    });
    if (!approved) throw new Error('connector-key-not-found');
    store.addEvent({
      id: randomUUID(), kind: 'connector-key-approved', pharmacyId: pharmacy.id,
      meta: { connectorId: connector.id, keyId, reference },
    });
    console.log(JSON.stringify({ ok: true, connectorId: connector.id, ...approved }, null, 2));
  } else if (command === 'enroll') {
    const pharmacy = store.getPharmacy(required('pharmacy'));
    if (!pharmacy) throw new Error('pharmacy-not-found');
    // Initial onboarding enrolls before the key can be reviewed and approved (the approval records the
    // pending connector/key), so a verified pharmacy is not required yet: a reviewed claim for the same
    // establishment must exist. The published key stays pending and non-public until approval.
    if (!pharmacy.verifiedAt && !store.findPendingRegistrationByPhone(pharmacy.phone)) {
      throw new Error('registration-required');
    }
    const minutes = Number(option('ttl-minutes', '15'));
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) throw new Error('invalid-ttl');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
    const id = randomUUID();
    store.createEnrollment({
      id, pharmacyId: pharmacy.id, tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt, createdBy: option('operator', ''),
    });
    // Printed once. Store it only in the connector's protected enrollment file.
    console.log(JSON.stringify({ ok: true, pharmacyId: pharmacy.id, enrollmentToken: token, expiresAt }, null, 2));
  } else if (command === 'set-staff-origin') {
    // Discovery/redirect only. The relay never proxies this origin: the browser goes there directly
    // over the pharmacy's own TLS. An empty --origin clears the published value.
    const result = store.setStaffOrigin({
      pharmacyId: required('pharmacy'), origin: option('origin', ''),
    });
    if (!result.ok) throw new Error(result.code);
    store.addEvent({
      id: randomUUID(), kind: 'pharmacy-staff-origin', pharmacyId: required('pharmacy'),
      meta: { origin: result.pharmacy.staffOrigin },
    });
    console.log(JSON.stringify({ ok: true, pharmacy: result.pharmacy }, null, 2));
  } else if (command === 'rename-pharmacy') {
    // Operator-owned identity correction for the hosted deployment. It keeps active/verified flags and
    // is audited; a future key replacement still requires fresh independent evidence.
    if (flag('confirm') !== true) throw new Error('--confirm is required');
    const id = required('pharmacy');
    const before = store.getPharmacy(id);
    if (!before) throw new Error('pharmacy-not-found');
    const updated = store.operatorUpdateIdentity({
      id,
      name: option('name', before.name),
      address: option('address', before.address),
      city: option('city', before.city),
      postalCode: option('postal', before.postalCode),
      phone: option('phone', before.phone),
    });
    store.addEvent({ id: randomUUID(), kind: 'pharmacy-identity-corrected', pharmacyId: id, meta: { name: updated.name } });
    console.log(JSON.stringify({ ok: true, pharmacy: updated }, null, 2));
  } else if (command === 'revoke-connector') {
    const id = required('connector');
    const revoked = store.revokeConnector(id);
    store.addEvent({ id: randomUUID(), kind: 'connector-revoked', meta: { connectorId: id } });
    console.log(JSON.stringify({ ok: true, revoked }, null, 2));
  } else if (command === 'list') {
    console.log(JSON.stringify({ ok: true, pharmacies: store.listPharmacies() }, null, 2));
  } else if (command === 'events') {
    console.log(JSON.stringify({ ok: true, events: store.listEvents(required('pharmacy')) }, null, 2));
  } else {
    console.error(`unknown command: ${command}`);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`relay: ${error?.message || 'failed'}`);
  process.exitCode = 1;
} finally {
  store.close();
}
