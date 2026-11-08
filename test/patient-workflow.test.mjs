import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, stat, symlink, mkdir, chmod } from 'node:fs/promises';
import { randomBytes, randomUUID, createCipheriv } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { createClinicalWorkflow } from '../clinical/workflow.mjs';

const slots = [
  { start: '2030-06-03T14:00:00.000Z', end: '2030-06-03T14:30:00.000Z' },
  { start: '2030-06-03T15:00:00.000Z', end: '2030-06-03T15:30:00.000Z' },
];
const input = (overrides = {}) => ({ synthetic: true, requestId: randomUUID(), consent: true, reviewedByPatient: true, contact: { name: 'Synthetic Example', phone: '+1 514 555-0100' }, reason: 'Synthetic callback request', answers: { concern: 'Synthetic test only' }, preferredSlot: slots[0].start, callbackConsent: true, ...overrides });
async function fixture(t) {
  await mkdir('/tmp/opencode', { recursive: true });
  const root = await mkdtemp('/tmp/opencode/patient-workflow-');
  t.after(() => rm(root, { recursive: true, force: true }));
  const key = randomBytes(32);
  const config = { directory: join(root, 'vault'), pharmacyId: 'synthetic-pharmacy', key, slots, now: () => new Date('2030-06-01T00:00:00.000Z') };
  return { root, key, config, workflow: await createClinicalWorkflow(config) };
}

test('synthetic intake is durably encrypted with atomic appointment receipt and deterministic summary', async (t) => {
  const { config, workflow } = await fixture(t);
  const value = input();
  const receipt = await workflow.submit(value);
  assert.equal(receipt.status, 'scheduled');
  assert.equal(receipt.appointment.start, value.preferredSlot);
  assert.equal(receipt.appointment.durationMinutes, 30);
  assert.deepEqual(receipt.clinicalRecommendations, { status: 'unavailable-no-reviewed-evidence', items: [] });
  const bytes = await readFile(join(config.directory, 'workflow.enc'));
  for (const secret of [value.contact.name, value.contact.phone, value.reason, value.answers.concern, receipt.appointment.id, value.requestId]) assert.equal(bytes.includes(Buffer.from(secret)), false);
  assert.equal((await stat(config.directory)).mode & 0o077, 0);
  assert.equal((await stat(join(config.directory, 'workflow.enc'))).mode & 0o077, 0);
  const reopened = await createClinicalWorkflow(config);
  assert.deepEqual(await reopened.submit(value), receipt);
  const inbox = await reopened.listInbox();
  assert.equal(inbox.length, 1);
  assert.deepEqual(inbox[0].intake, value);
  assert.deepEqual(inbox[0].pharmacistSummary, { contact: value.contact, reason: value.reason, answers: value.answers, reviewRequired: true });
  assert.deepEqual(await reopened.getPublicSlots(), { timeZone: 'America/Toronto', slots: [slots[1]] });
  assert.equal(JSON.stringify(await reopened.getPublicSlots()).includes(value.contact.name), false);
});

test('idempotence, payload conflicts and slot conflicts never create orphan inbox entries', async (t) => {
  const { workflow } = await fixture(t);
  const value = input();
  const [first, second] = await Promise.all([workflow.submit(value), workflow.submit({ ...value, answers: { ...value.answers } })]);
  assert.deepEqual(first, second);
  await assert.rejects(workflow.submit({ ...value, reason: 'Changed' }), /payload conflict/);
  await assert.rejects(workflow.submit(input()), /Slot unavailable/);
  assert.equal((await workflow.listInbox()).length, 1);
});

test('concurrent competing submissions serialize to one durable booking', async (t) => {
  const { workflow } = await fixture(t);
  const results = await Promise.allSettled([workflow.submit(input()), workflow.submit(input())]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal((await workflow.listInbox()).length, 1);
});

test('strict bounded synthetic-only intake, consent and configured availability', async (t) => {
  const { config, workflow } = await fixture(t);
  const invalid = [
    { synthetic: false }, { synthetic: 'true' }, { consent: false }, { reviewedByPatient: false }, { callbackConsent: false },
    { requestId: 'not-a-uuid' }, { unexpected: 'field' }, { reason: 'x'.repeat(1001) },
    { contact: { name: 'Synthetic', phone: 'call me' } }, { contact: { name: 'Synthetic', phone: '5145550100', nam: 'forbidden' } },
    { answers: [] }, { answers: { concern: 'x'.repeat(2001) } }, { answers: { constructor: 'bad' } },
    { preferredSlot: '2030-06-03T14:00:00Z' },
  ];
  for (const override of invalid) await assert.rejects(workflow.submit(input(override)));
  await assert.rejects(workflow.submit(input({ preferredSlot: '2030-06-03T16:00:00.000Z' })), /Slot unavailable/);
  assert.deepEqual(await workflow.listInbox(), []);
  const noSlots = await createClinicalWorkflow({ ...config, slots: undefined });
  assert.deepEqual((await noSlots.getPublicSlots()).slots, []);
  await assert.rejects(noSlots.submit(input()), /Slot unavailable/);
  const expired = await createClinicalWorkflow({ ...config, now: () => new Date('2031-01-01T00:00:00.000Z') });
  await assert.rejects(expired.submit(input()), /Slot unavailable/);
  await assert.rejects(createClinicalWorkflow({ ...config, key: undefined }), /32-byte/);
  await assert.rejects(createClinicalWorkflow({ ...config, timeZone: 'UTC' }), /America\/Toronto/);
  await assert.rejects(createClinicalWorkflow({ ...config, slots: [slots[0], slots[0]] }), /Overlapping/);
});

test('encrypted backups restore transactionally, are idempotent and reject wrong key, tenant and tamper', async (t) => {
  const { root, config, workflow } = await fixture(t);
  await workflow.submit(input());
  const backup = await workflow.exportBackup();
  const restored = await createClinicalWorkflow({ ...config, directory: join(root, 'restore') });
  assert.deepEqual(await restored.importBackup(backup), { imported: 1, total: 1 });
  assert.deepEqual(await restored.importBackup(backup), { imported: 0, total: 1 });
  const before = await readFile(join(root, 'restore', 'workflow.enc'));
  const corrupt = Buffer.from(backup); corrupt[corrupt.length - 1] ^= 1;
  for (const bytes of [corrupt, Buffer.from('{}'), Buffer.alloc(1024 * 1024 + 1)]) await assert.rejects(restored.importBackup(bytes));
  const wrongKey = await createClinicalWorkflow({ ...config, directory: join(root, 'wrong'), key: randomBytes(32) });
  await assert.rejects(wrongKey.importBackup(backup));
  const wrongTenant = await createClinicalWorkflow({ ...config, directory: join(root, 'tenant'), pharmacyId: 'another-pharmacy' });
  await assert.rejects(wrongTenant.importBackup(backup));
  assert.deepEqual(await readFile(join(root, 'restore', 'workflow.enc')), before);
  await assert.rejects(createClinicalWorkflow({ ...config, key: randomBytes(32) }));
  assert.deepEqual(await workflow.listInbox(), await restored.listInbox());
  await writeFile(join(config.directory, 'workflow.enc'), corrupt);
  await assert.rejects(workflow.submit(input({ preferredSlot: slots[1].start })));
  assert.deepEqual(await readFile(join(config.directory, 'workflow.enc')), corrupt);
});

test('validly encrypted invalid schemas and booking collisions cannot replace existing data', async (t) => {
  const { root, config, workflow, key } = await fixture(t);
  const value = input();
  await workflow.submit(value);
  const before = await readFile(join(config.directory, 'workflow.enc'));
  const other = await createClinicalWorkflow({ ...config, directory: join(root, 'other') });
  await other.submit(input());
  await assert.rejects(workflow.importBackup(await other.exportBackup()), /collision/);
  const changed = await createClinicalWorkflow({ ...config, directory: join(root, 'changed') });
  await changed.submit({ ...value, reason: 'Different payload' });
  await assert.rejects(workflow.importBackup(await changed.exportBackup()), /collision/);
  function invalidBackup(state) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(JSON.stringify({ pharmacyId: config.pharmacyId, purpose: 'synthetic-clinical-demo', timeZone: 'America/Toronto', version: 1 })));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(state)), cipher.final()]);
    return Buffer.concat([Buffer.from('APDEMO1\n'), nonce, cipher.getAuthTag(), encrypted]);
  }
  await assert.rejects(workflow.importBackup(invalidBackup({ version: 1, pharmacyId: config.pharmacyId, timeZone: 'America/Toronto', records: [{ unexpected: true }] })), /schema/);
  assert.deepEqual(await readFile(join(config.directory, 'workflow.enc')), before);
});

test('cross-instance lock fails closed and symlink/private-path checks reject unsafe storage', async (t) => {
  const { root, config, workflow } = await fixture(t);
  await writeFile(join(config.directory, 'workflow.lock'), 'synthetic stale lock', { mode: 0o600 });
  await assert.rejects(workflow.submit(input()), /EEXIST/);
  await assert.rejects(createClinicalWorkflow(config), /EEXIST/);
  assert.equal(await readFile(join(config.directory, 'workflow.lock'), 'utf8'), 'synthetic stale lock');
  await rm(join(config.directory, 'workflow.lock'));
  await symlink(join(root, 'target'), join(config.directory, 'workflow.enc'));
  await assert.rejects(workflow.submit(input()));
  await rm(join(config.directory, 'workflow.enc'));
  await symlink(config.directory, join(root, 'alias'));
  await assert.rejects(createClinicalWorkflow({ ...config, directory: join(root, 'alias', 'child') }), /Unsafe/);
  await mkdir(join(root, 'public'), { mode: 0o755 });
  // systemd UMask=0077 must not turn this deliberately unsafe fixture private.
  await chmod(join(root, 'public'), 0o755);
  await assert.rejects(createClinicalWorkflow({ ...config, directory: join(root, 'public') }), /private/);
});

test('separate processes contend for one slot without duplicate bookings', async (t) => {
  const { config } = await fixture(t);
  const script = `import { createClinicalWorkflow } from ${JSON.stringify(pathToFileURL(resolve('clinical/workflow.mjs')).href)};
const config = JSON.parse(process.env.SYNTH_CONFIG);
config.key = Buffer.from(config.key, 'hex');
try {
  const workflow = await createClinicalWorkflow(config);
  const receipt = await workflow.submit(JSON.parse(process.env.SYNTH_INPUT));
  console.log(JSON.stringify({ ok: true, id: receipt.appointment.id }));
} catch (error) { console.log(JSON.stringify({ ok: false, error: error.message })); }`;
  const input = () => ({ synthetic: true, requestId: randomUUID(), consent: true, reviewedByPatient: true, contact: { name: 'Synthetic Example', phone: '+1 514 555-0100' }, reason: 'Synthetic callback request', answers: { concern: 'Synthetic test only' }, preferredSlot: slots[0].start, callbackConsent: true });
  const run = (value) => new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      cwd: resolve('.'),
      env: { ...process.env, SYNTH_CONFIG: JSON.stringify({ ...config, key: config.key.toString('hex') }), SYNTH_INPUT: JSON.stringify(value) },
    });
    let out = '', err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', () => { try { resolveRun(JSON.parse(out.trim())); } catch { reject(new Error(err || 'child produced no result')); } });
  });
  const results = await Promise.all([run(input()), run(input())]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  const reopened = await createClinicalWorkflow(config);
  assert.equal((await reopened.listInbox()).length, 1);
});
