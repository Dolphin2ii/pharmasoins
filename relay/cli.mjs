#!/usr/bin/env node
// Relay operator CLI. It is the only place that creates a pharmacy, verifies it or issues a connector
// enrollment token. Tokens and secrets are printed once to stdout by explicit command, never logged.
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { loadRelayConfig } from './config.mjs';
import { RelayStore } from './store.mjs';
import { normalizePhone } from '../clinical/shared/phone.mjs';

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
  console.error('usage: relay/cli.mjs <add-pharmacy|verify|deactivate|enroll|revoke-connector|list|events> --config <file>');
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
    const updated = store.upsertPharmacy({
      id: pharmacy.id, name: pharmacy.name, address: pharmacy.address, city: pharmacy.city,
      postalCode: pharmacy.postalCode, phone: pharmacy.phone, timezone: pharmacy.timezone,
      active: command === 'verify', verifiedAt: command === 'verify' ? at : pharmacy.verifiedAt,
    });
    store.addEvent({ id: randomUUID(), kind: `pharmacy-${command}`, pharmacyId: pharmacy.id, at });
    console.log(JSON.stringify({ ok: true, pharmacy: updated }, null, 2));
  } else if (command === 'enroll') {
    const pharmacy = store.getPharmacy(required('pharmacy'));
    if (!pharmacy) throw new Error('pharmacy-not-found');
    if (!pharmacy.verifiedAt) throw new Error('pharmacy-not-verified');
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
