import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { validateRelayConfig } from '../relay/config.mjs';
import { RelayStore } from '../relay/store.mjs';
import { validateConnectorConfig } from '../connector/config.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import { approveKeyWithRegistration } from './helpers/relay-registration-fixture.mjs';

function workspace() {
  const root = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-config-')));
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const key = (name) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 });
    return file;
  };
  const staff = path.join(root, 'staff.json');
  fs.writeFileSync(staff, JSON.stringify({
    format: 'aipharmagent-staff-accounts', version: 1,
    accounts: [{ username: 'tech', pharmacyId: 'pharmacie-locale', salt: 'a'.repeat(32), hash: 'b'.repeat(64) }],
  }), { mode: 0o600 });
  return {
    root, dataDir, staff, session: key('session.key'), backup: key('backup.key'),
    identity: path.join(dataDir, 'identity.json'), enrollment: path.join(dataDir, 'credentials.json'),
  };
}

const connectorBase = (w, overrides = {}) => ({
  protectedRoot: w.root,
  pharmacyId: 'pharmacie-locale', pharmacyName: 'Pharmacie locale',
  dataDir: w.dataDir, backupDir: path.join(path.dirname(w.dataDir), 'backups'),
  publicOrigin: 'https://pharmacie.example',
  sessionKeyFile: w.session, backupKeyFile: w.backup, staffAccountsFile: w.staff,
  ...overrides,
});

test('relay configuration is explicit, bounded and refuses an insecure production origin', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-cfg-'));
  try {
    assert.throws(() => validateRelayConfig({ stateDir: root, publicOrigin: 'http://relay.example' }), /public-origin-https-required/);
    assert.throws(() => validateRelayConfig({ stateDir: 'relative', publicOrigin: 'https://relay.example' }), /state-dir-must-be-absolute/);
    assert.throws(() => validateRelayConfig({ stateDir: root, publicOrigin: 'https://relay.example', port: 0 }), /port-invalid/);
    assert.throws(() => validateRelayConfig({
      stateDir: root, publicOrigin: 'https://relay.example', limits: { bodyBytes: 10 * 1024 * 1024 },
    }), /body-limit-invalid/);
    const config = validateRelayConfig({ stateDir: root, publicOrigin: 'https://relay.example' });
    assert.equal(config.databaseFile, path.join(fs.realpathSync(root), 'relay.sqlite'));
    assert.equal(config.port, 27136);
    assert.equal(config.environment, 'demonstration');
    assert.equal(config.demoNotice, null);
    // Same fail-closed environment gate as the connector.
    assert.throws(() => validateRelayConfig({
      stateDir: root, publicOrigin: 'https://relay.example', environment: 'clinical',
    }), /clinical-mode-disabled/);
    assert.throws(() => validateRelayConfig({
      stateDir: root, publicOrigin: 'https://relay.example', environment: 'prod',
    }), /environment-invalid/);
    assert.throws(() => validateRelayConfig(
      { stateDir: root, publicOrigin: 'https://relay.example' }, { env: 'clinical' },
    ), /clinical-mode-disabled/);
    assert.throws(() => validateRelayConfig(
      { stateDir: root, publicOrigin: 'https://relay.example', environment: 'development' },
    ), /environment-conflict-development-requires-local-origin/);
    assert.equal(validateRelayConfig({
      stateDir: root, publicOrigin: 'https://relay.example', demoNotice: 'Fictional demonstration only',
    }).demoNotice, 'Fictional demonstration only');
    // The demo label is text, never markup or a control sequence.
    assert.throws(() => validateRelayConfig({
      stateDir: root, publicOrigin: 'https://relay.example', demoNotice: '<b>demo</b>',
    }), /demo-notice-invalid/);
    assert.throws(() => validateRelayConfig({
      stateDir: root, publicOrigin: 'https://relay.example', demoNotice: 'line\nbreak',
    }), /demo-notice-invalid/);
    const local = validateRelayConfig({ stateDir: root, publicOrigin: 'http://127.0.0.1:3000' }, { allowLocalOrigin: true });
    assert.equal(local.publicOrigin, 'http://127.0.0.1:3000');
    // The synthetic unverified intake exception cannot be enabled for a production HTTPS origin.
    assert.throws(() => validateRelayConfig({
      stateDir: root, publicOrigin: 'https://relay.example', allowSyntheticUnverifiedIntake: true,
    }), /synthetic-intake-requires-loopback/);
    const synthetic = validateRelayConfig({
      stateDir: root, publicOrigin: 'http://127.0.0.1:3000', allowSyntheticUnverifiedIntake: true,
    }, { allowLocalOrigin: true });
    assert.equal(synthetic.allowSyntheticUnverifiedIntake, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a relay enrollment token is single use and a revoked connector publishes no key', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-store-'));
  const store = new RelayStore(path.join(root, 'relay.sqlite'));
  try {
    store.upsertPharmacy({
      id: 'pharmacie-a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550100', active: true, verifiedAt: new Date().toISOString(),
    });
    const tokenHash = 'a'.repeat(64);
    store.createEnrollment({
      id: 'enr', pharmacyId: 'pharmacie-a', tokenHash,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.ok(store.consumeEnrollment(tokenHash));
    assert.equal(store.consumeEnrollment(tokenHash), null, 'a consumed token cannot be reused');
    store.insertConnector({ id: 'connector-a', pharmacyId: 'pharmacie-a', secretHash: 'b'.repeat(64) });
    store.publishKey({
      connectorId: 'connector-a', keyId: 'c'.repeat(32),
      publicJwk: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) },
    });
    approveKeyWithRegistration(store, {
      pharmacyId: 'pharmacie-a', connectorId: 'connector-a', keyId: 'c'.repeat(32),
    });
    assert.equal(store.getPharmacy('pharmacie-a').key.keyId, 'c'.repeat(32));
    // A connector profile update cannot activate or verify a pharmacy, and it cannot change the
    // independently reviewed public identity (name, address, city, postal code or phone).
    assert.deepEqual(store.updatePublicProfile({
      pharmacyId: 'pharmacie-a', name: 'Nom modifié', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550100', timezone: 'America/Toronto',
    }), { ok: false, code: 'profile-identity-review-required' });
    const after = store.getPharmacy('pharmacie-a');
    assert.equal(after.name, 'Pharmacie A', 'the reviewed name is not silently replaced');
    assert.equal(after.active, true, 'verification is preserved as the operator decision it was');
    assert.equal(after.verifiedAt !== null, true);
    assert.deepEqual(store.updatePublicProfile({
      pharmacyId: 'pharmacie-a', name: 'Nom modifié', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550109', timezone: 'America/Toronto',
    }), { ok: false, code: 'profile-identity-review-required' }, 'a verified phone change requires re-approval');
    assert.equal(store.getPharmacy('pharmacie-a').phone, '5145550100');
    // An ordinary unprotected setting still saves.
    assert.deepEqual(store.updatePublicProfile({
      pharmacyId: 'pharmacie-a', name: 'Pharmacie A', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
      phone: '5145550100', timezone: 'America/New_York',
    }), { ok: true });
    assert.equal(store.getPharmacy('pharmacie-a').timezone, 'America/New_York');
    store.revokeConnector('connector-a');
    assert.equal(store.getPharmacy('pharmacie-a').key, null);
  } finally {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the connector refuses a synthetic unverified intake flag unless the relay is loopback', () => {
  const w = workspace();
  try {
    const base = connectorBase(w, {
      relay: {
        origin: 'https://relay.example', identityFile: w.identity, enrollmentFile: w.enrollment,
        trackingTtlMs: 7 * 24 * 60 * 60 * 1000, allowSyntheticUnverifiedIntake: true,
      },
    });
    assert.throws(() => validateConnectorConfig(base), /synthetic-intake-requires-loopback/);
    const local = validateConnectorConfig(connectorBase(w, {
      relay: {
        origin: 'http://127.0.0.1:27136', identityFile: w.identity, enrollmentFile: w.enrollment,
        trackingTtlMs: 7 * 24 * 60 * 60 * 1000, allowSyntheticUnverifiedIntake: true,
      },
    }), { allowLocalOrigin: true });
    assert.equal(local.relay.allowSyntheticUnverifiedIntake, true);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('the connector relay block requires an explicit tracking retention and a separate intake file', () => {
  const w = workspace();
  try {
    const relay = { origin: 'https://relay.example', identityFile: w.identity, enrollmentFile: w.enrollment };
    assert.throws(() => validateConnectorConfig(connectorBase(w, { relay }), { allowLocalOrigin: false }), /tracking-ttl-required/);
    assert.throws(() => validateConnectorConfig(connectorBase(w, {
      relay: { ...relay, trackingTtlMs: 7 * 24 * 60 * 60 * 1000, intakeDatabaseFile: path.join(w.dataDir, 'consultation.sqlite') },
    })), /intake-database-must-differ/);
    assert.throws(() => validateConnectorConfig(connectorBase(w, {
      relay: { ...relay, origin: 'http://relay.example', trackingTtlMs: 60_000 },
    })), /relay-origin-https-required/);
    const config = validateConnectorConfig(connectorBase(w, {
      relay: { ...relay, trackingTtlMs: 7 * 24 * 60 * 60 * 1000 },
      profile: { phone: '(514) 555-0100', timezone: 'America/Toronto', publish: true },
    }));
    assert.equal(config.relay.trackingTtlMs, 7 * 24 * 60 * 60 * 1000);
    assert.equal(config.relay.intakeTtlMs, 15 * 60 * 1000);
    assert.equal(config.relay.intakeDatabaseFile, path.join(fs.realpathSync(w.dataDir), 'intake.sqlite'));
    assert.equal(config.transports.relay, 'outbound-long-poll');
    assert.equal(config.profile.phone, '5145550100');
    assert.equal(config.profile.publish, true);
    assert.equal(config.profile.weeklyHours.length, 7);
    // A self-entered profile cannot claim a closed/ambiguous layout: invalid hours and timezone refuse.
    assert.throws(() => validateConnectorConfig(connectorBase(w, {
      profile: { phone: '5145550100', weeklyHours: [{ open: '18:00', close: '09:00' }] },
    })), /profile-hours-invalid/);
    assert.throws(() => validateConnectorConfig(connectorBase(w, {
      profile: { phone: '5145550100', timezone: 'Mars/Olympus' },
    })), /profile-timezone-invalid/);
    assert.throws(() => validateConnectorConfig(connectorBase(w, {
      profile: { phone: 'appelez-nous' },
    })), /profile-phone-invalid/);
  } finally {
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});
