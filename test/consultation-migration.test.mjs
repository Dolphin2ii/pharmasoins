import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { consultationWorker, origin, prefix } from './helpers/consultation-handoff.mjs';

const token = () => randomBytes(32).toString('hex');
const hash = (value) => createHash('sha256').update(value).digest('hex');

test('migration 0005 backfills the first callback receipt and keeps legacy erasure in force', async (t) => {
  const owner = token();
  const callback = { ref: token(), caseId: token() };
  const erased = { ref: token(), caseId: token(), proof: token() };
  const receivedAt = Date.now() - 5000;
  const completedAt = receivedAt + 2000;
  const expiresAt = receivedAt + 25 * 60_000;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from('b'.repeat(64), 'hex'), iv);
  cipher.setAAD(Buffer.from(callback.caseId));
  const payload = { identity: { email: 'qa@example.invalid' } };
  const ciphertext = Buffer.concat([iv, cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()]).toString('hex');

  const runner = await consultationWorker({
    async beforeMigration(file, db) {
      if (file !== '0005_consultation_lifetimes.sql') return;
      await db.batch([
        db.prepare('INSERT INTO consultation_pharmacies (id, phone, address, created_at) VALUES (?, ?, ?, ?)')
          .bind('fx-qc-founder', '5141111111', 'Fictional branch', receivedAt - 1000),
        db.prepare(`
          INSERT INTO consultation_handoffs (ref_hash, creation_hash, owner_hash, payload_mac, ciphertext,
            expires_at, updated_at, pharmacy_id, status, callback_requested)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'fx-qc-founder', 'received', 1)
        `).bind(hash(callback.ref), callback.caseId, hash(owner), token(), ciphertext, expiresAt, receivedAt),
        db.prepare("UPDATE consultation_handoffs SET status = 'callback', updated_at = ? WHERE creation_hash = ?")
          .bind(receivedAt + 1000, callback.caseId),
        db.prepare("UPDATE consultation_handoffs SET status = 'received', updated_at = ? WHERE creation_hash = ?")
          .bind(receivedAt + 1500, callback.caseId),
        db.prepare("UPDATE consultation_handoffs SET status = 'done', updated_at = ? WHERE creation_hash = ?")
          .bind(completedAt, callback.caseId),
        db.prepare(`
          INSERT INTO consultation_handoffs (ref_hash, creation_hash, owner_hash, payload_mac, ciphertext,
            expires_at, updated_at, pharmacy_id, status, callback_requested, revoked, recovery_hash, recovery_until)
          VALUES (?, ?, ?, ?, NULL, ?, ?, 'fx-qc-founder', 'received', 1, 1, ?, ?)
        `).bind(hash(erased.ref), erased.caseId, hash(owner), token(), expiresAt, receivedAt, hash(erased.proof), expiresAt),
      ]);
    },
  });
  t.after(() => runner.mf.dispose());
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
  const send = (action, body, token = owner) => runner.proxy(new Request(origin + prefix + action, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', cookie: '__Host-ps_consultation_owner=' + token },
    body: JSON.stringify(body),
  }));

  const history = await send('followup', { caseId: callback.caseId });
  assert.equal(history.status, 200);
  const followup = await history.json();
  assert.equal(followup.availableUntil, expiresAt);
  assert.deepEqual(followup.history, [
    { state: 'callback-requested', updatedAt: receivedAt },
    { state: 'received', updatedAt: receivedAt },
    { state: 'callback', updatedAt: receivedAt + 1000 },
    { state: 'received', updatedAt: receivedAt + 1500 },
    { state: 'done', updatedAt: completedAt },
  ]);
  const { requests } = await (await send('saved', {})).json();
  assert.deepEqual(requests.map(({ caseId, createdAt }) => ({ caseId, createdAt })),
    [{ caseId: callback.caseId, createdAt: receivedAt }]);
  for (const [action, proof] of [
    ['followup', { caseId: erased.caseId }], ['recover', { caseId: erased.caseId }], ['recover', { ref: erased.ref }],
  ]) {
    const response = await send(action, proof);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).form, null);
  }
  const recovery = await send('redeem', { proof: erased.proof }, token());
  assert.equal(recovery.status, 410);
  assert.equal((await recovery.json()).form, null);
});
