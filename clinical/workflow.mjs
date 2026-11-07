// Synthetic-only, offline prototype. This module is not a patient service or clinical authorization.
import { constants } from 'node:fs';
import { mkdir, lstat, open, rename, unlink } from 'node:fs/promises';
import { resolve, join, parse } from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';

const LIMIT = 1024 * 1024;
const MAGIC = Buffer.from('APDEMO1\n');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail = (message) => { throw new Error(message); };
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
function fields(value, names) {
  if (!object(value) || Object.keys(value).length !== names.length || names.some((name) => !Object.hasOwn(value, name))) fail('Invalid or unknown fields');
}
function text(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) fail('Invalid bounded text');
}
function iso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail('Expected exact ISO UTC timestamp');
}
function slot(value) {
  fields(value, ['start', 'end']);
  iso(value.start); iso(value.end);
  const minutes = (Date.parse(value.end) - Date.parse(value.start)) / 60000;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) fail('Invalid slot duration');
}
function intake(value) {
  fields(value, ['synthetic', 'requestId', 'consent', 'reviewedByPatient', 'contact', 'reason', 'answers', 'preferredSlot', 'callbackConsent']);
  if (value.synthetic !== true || value.consent !== true || value.reviewedByPatient !== true || value.callbackConsent !== true) fail('Synthetic data and explicit consent/review required');
  if (typeof value.requestId !== 'string' || !UUID.test(value.requestId)) fail('Invalid requestId');
  fields(value.contact, ['name', 'phone']);
  text(value.contact.name, 120); text(value.contact.phone, 32);
  if (!/^\+?[0-9 ()-]{7,32}$/.test(value.contact.phone) || value.contact.phone.replace(/\D/g, '').length < 7 || value.contact.phone.replace(/\D/g, '').length > 15) fail('Invalid phone');
  text(value.reason, 1000); iso(value.preferredSlot);
  if (!object(value.answers) || Object.keys(value.answers).length > 40) fail('Invalid answers');
  for (const [name, answer] of Object.entries(value.answers)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) fail('Invalid answer field');
    text(answer, 2000);
  }
}
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (object(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
const hash = (value) => createHash('sha256').update(canonical(value)).digest('hex');
const clone = (value) => JSON.parse(JSON.stringify(value));
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const recommendations = () => ({ status: 'unavailable-no-reviewed-evidence', items: [] });
function receipt(record) {
  return {
    requestId: record.intake.requestId, status: 'scheduled', receivedAt: record.receivedAt,
    appointment: { id: record.appointmentId, ...record.slot, durationMinutes: (Date.parse(record.slot.end) - Date.parse(record.slot.start)) / 60000 },
    clinicalRecommendations: recommendations(),
  };
}

export async function createClinicalWorkflow({ directory, key, pharmacyId, slots = [], timeZone = 'America/Toronto', now = () => new Date() }) {
  if (!Buffer.isBuffer(key) || key.length !== 32) fail('Explicit 32-byte Buffer key required');
  text(pharmacyId, 120);
  if (timeZone !== 'America/Toronto') fail('Only America/Toronto supported; slots use exact UTC instants');
  if (typeof directory !== 'string' || !directory || typeof now !== 'function' || !Array.isArray(slots) || slots.length > 1000) fail('Invalid configuration');
  key = Buffer.from(key);
  slots = clone(slots);
  slots.forEach(slot);
  slots.sort((a, b) => a.start.localeCompare(b.start));
  if (slots.some((value, index) => index > 0 && overlaps(value, slots[index - 1]))) fail('Overlapping configured slots');
  directory = resolve(directory);
  // Reject symlink ancestors, not merely a symlink at the final vault path.
  async function checkPath() {
    let current = parse(directory).root;
    for (const part of directory.slice(current.length).split('/').filter(Boolean)) {
      current = join(current, part);
      const info = await lstat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) fail('Unsafe vault directory');
    }
    if ((await lstat(directory)).mode & 0o077) fail('Vault directory must be private (0700)');
  }
  // Check existing ancestors before mkdir can follow them.
  let ancestor = parse(directory).root;
  for (const part of directory.slice(ancestor.length).split('/').filter(Boolean)) {
    ancestor = join(ancestor, part);
    try { const info = await lstat(ancestor); if (!info.isDirectory() || info.isSymbolicLink()) fail('Unsafe vault directory'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await checkPath();
  const path = join(directory, 'workflow.enc');
  const lockPath = join(directory, 'workflow.lock');
  const aad = Buffer.from(canonical({ version: 1, pharmacyId, timeZone, purpose: 'synthetic-clinical-demo' }));
  const empty = () => ({ version: 1, pharmacyId, timeZone, records: [] });
  function validate(state) {
    fields(state, ['version', 'pharmacyId', 'timeZone', 'records']);
    if (state.version !== 1 || state.pharmacyId !== pharmacyId || state.timeZone !== timeZone || !Array.isArray(state.records) || state.records.length > 1000) fail('Invalid vault schema or pharmacy binding');
    const ids = new Set(); const appointments = new Set(); const booked = [];
    for (const record of state.records) {
      fields(record, ['intake', 'hash', 'receivedAt', 'appointmentId', 'slot']);
      intake(record.intake); iso(record.receivedAt); slot(record.slot);
      if (record.hash !== hash(record.intake) || typeof record.appointmentId !== 'string' || !UUID.test(record.appointmentId) || record.slot.start !== record.intake.preferredSlot || record.receivedAt >= record.slot.start || ids.has(record.intake.requestId) || appointments.has(record.appointmentId) || booked.some((other) => overlaps(other, record.slot))) fail('Invalid request/booking coherence or collision');
      ids.add(record.intake.requestId); appointments.add(record.appointmentId); booked.push(record.slot);
    }
    return state;
  }
  function encrypt(state) {
    validate(state);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad);
    const data = Buffer.concat([cipher.update(JSON.stringify(state)), cipher.final()]);
    const bytes = Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), data]);
    if (bytes.length > LIMIT) fail('Vault exceeds 1 MiB limit');
    return bytes;
  }
  function decrypt(bytes) {
    if (!Buffer.isBuffer(bytes) || bytes.length > LIMIT || bytes.length < MAGIC.length + 29 || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) fail('Invalid encrypted backup');
    try {
      const offset = MAGIC.length;
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(offset, offset + 12));
      decipher.setAAD(aad); decipher.setAuthTag(bytes.subarray(offset + 12, offset + 28));
      return validate(JSON.parse(Buffer.concat([decipher.update(bytes.subarray(offset + 28)), decipher.final()]).toString('utf8')));
    } catch { fail('Backup authentication, pharmacy binding or schema failed'); }
  }
  async function load() {
    let handle;
    try {
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const info = await handle.stat();
      if (!info.isFile() || info.mode & 0o077 || info.size > LIMIT) fail('Unsafe vault file');
      const bytes = Buffer.alloc(LIMIT + 1);
      let length = 0;
      while (length < bytes.length) {
        const result = await handle.read(bytes, length, bytes.length - length, null);
        if (!result.bytesRead) break;
        length += result.bytesRead;
      }
      return decrypt(bytes.subarray(0, length));
    } catch (error) { if (error.code === 'ENOENT') return empty(); throw error; }
    finally { await handle?.close(); }
  }
  async function save(state) {
    const bytes = encrypt(state);
    const temporary = join(directory, `.workflow-${randomUUID()}.tmp`);
    let handle;
    try {
      // Existing targets must not be symlinks, even though rename itself would replace one.
      try { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink()) fail('Unsafe vault target'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      await handle.writeFile(bytes); await handle.sync(); await handle.close(); handle = undefined;
      await rename(temporary, path);
      const dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      try { await dir.sync(); } finally { await dir.close(); }
    } finally { await handle?.close(); await unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; }); }
  }
  let queue = Promise.resolve();
  function transaction(action) {
    const run = queue.then(async () => {
      await checkPath();
      // Never guess whether another process's lock is stale.
      const lock = await open(lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { return await action(await load()); }
      finally { await lock.close(); await unlink(lockPath); }
    });
    queue = run.catch(() => {});
    return run;
  }
  await transaction(() => undefined);
  return {
    submit(value) {
      // Snapshot caller input before waiting for another transaction.
      let input;
      try { intake(value); input = clone(value); } catch (error) { return Promise.reject(error); }
      return transaction(async (state) => {
        const digest = hash(input);
        const existing = state.records.find((record) => record.intake.requestId === input.requestId);
        if (existing) { if (existing.hash !== digest) fail('requestId payload conflict'); return receipt(existing); }
        const receivedAt = new Date(now()).toISOString();
        const selected = slots.find((candidate) => candidate.start === input.preferredSlot);
        if (!selected || selected.start <= receivedAt || state.records.some((record) => overlaps(record.slot, selected))) fail('Slot unavailable');
        const record = { intake: input, hash: digest, receivedAt, appointmentId: randomUUID(), slot: clone(selected) };
        state.records.push(record);
        await save(state);
        return receipt(record);
      });
    },
    listInbox() {
      return transaction((state) => state.records.map((record) => ({
        ...receipt(record), intake: clone(record.intake),
        pharmacistSummary: { contact: clone(record.intake.contact), reason: record.intake.reason, answers: clone(record.intake.answers), reviewRequired: true },
      })));
    },
    getPublicSlots() {
      return transaction((state) => {
        const current = new Date(now()).toISOString();
        return { timeZone, slots: slots.filter((candidate) => candidate.start > current && !state.records.some((record) => overlaps(record.slot, candidate))).map((candidate) => ({ ...candidate })) };
      });
    },
    exportBackup() { return transaction((state) => encrypt(state)); },
    importBackup(bytes) {
      let incoming;
      try { incoming = decrypt(bytes); } catch (error) { return Promise.reject(error); }
      return transaction(async (state) => {
        let imported = 0;
        for (const record of incoming.records) {
          const existing = state.records.find((item) => item.intake.requestId === record.intake.requestId);
          if (existing) { if (canonical(existing) !== canonical(record)) fail('Backup request collision'); continue; }
          state.records.push(record); imported++;
        }
        validate(state);
        if (imported) await save(state);
        return { imported, total: state.records.length };
      });
    },
  };
}
