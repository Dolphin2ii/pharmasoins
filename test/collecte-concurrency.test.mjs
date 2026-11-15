import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { CollecteStore } from '../clinical/collecte-store.mjs';

const WORKER = new URL('./helpers/collecte-resolve-worker.mjs', import.meta.url);
const OPEN_WORKER = new URL('./helpers/collecte-open-worker.mjs', import.meta.url);
const SERVICE = { pharmacyId: 'alpha-pharmacy', name: 'Alpha', displayBaseUrl: 'https://aipharmagent.com/collecte/p' };

function runWorker(file, workerData, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, { workerData });
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('worker timeout')); }, timeout);
    worker.once('message', (message) => { clearTimeout(timer); resolve(message); });
    worker.once('error', (error) => { clearTimeout(timer); reject(error); });
  });
}

function startWorker(db, buffer, input) {
  return runWorker(WORKER, { db, buffer, input, service: SERVICE });
}

async function simultaneous(db, input) {
  const buffer = new SharedArrayBuffer(4);
  return Promise.all([startWorker(db, buffer, input), startWorker(db, buffer, input)]);
}

test('concurrent no-RAMQ resolution creates one profile and leaves the other as an explicit candidate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-race-name-'));
  const db = path.join(dir, 'db.sqlite');
  const seed = new CollecteStore(db);
  seed.close();
  try {
    const results = await simultaneous(db, {
      name: 'Course Sans Ramq', dateOfBirth: '1980-02-03', createConfirmed: true,
    });
    assert.equal(results.filter((result) => result.ok && result.status === 'created').length, 1, JSON.stringify(results));
    assert.equal(results.filter((result) => !result.ok && result.code === 'confirmation-required').length, 1, JSON.stringify(results));
    const store = new CollecteStore(db);
    const rows = store.db.prepare("SELECT id FROM patients WHERE name_key = 'course sans ramq'").all();
    assert.equal(rows.length, 1);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('concurrent same-RAMQ resolution creates one profile and returns the other as matched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-race-ramq-'));
  const db = path.join(dir, 'db.sqlite');
  const seed = new CollecteStore(db);
  seed.close();
  try {
    const results = await simultaneous(db, {
      ramq: 'ABCD 8504 1234', name: 'Course Avec Ramq', dateOfBirth: '1985-04-12', createConfirmed: true,
    });
    assert.equal(results.filter((result) => result.ok && result.status === 'created').length, 1, JSON.stringify(results));
    assert.equal(results.filter((result) => result.ok && result.status === 'matched').length, 1, JSON.stringify(results));
    assert.equal(results.every((result) => result.code !== 'worker-error'), true, JSON.stringify(results));
    const store = new CollecteStore(db);
    const rows = store.db.prepare("SELECT id FROM patients WHERE ramq = 'ABCD85041234'").all();
    assert.equal(rows.length, 1);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('repeated simultaneous store opens and transactions never surface a locked database', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-race-open-'));
  const db = path.join(dir, 'db.sqlite');
  const seed = new CollecteStore(db);
  seed.db.exec('CREATE TABLE IF NOT EXISTS open_probe (id TEXT PRIMARY KEY)');
  seed.close();
  try {
    const parties = 6;
    const rounds = 4;
    for (let round = 0; round < rounds; round += 1) {
      const buffer = new SharedArrayBuffer(4);
      const results = await Promise.all(Array.from({ length: parties }, (_, index) => runWorker(OPEN_WORKER, {
        db, buffer, parties, id: `${round}-${index}`,
      })));
      assert.equal(results.every((result) => result.ok), true, JSON.stringify(results));
      assert.equal(results.some((result) => /locked|busy/i.test(result.message ?? '')), false, JSON.stringify(results));
    }
    const store = new CollecteStore(db);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM open_probe').get().count, parties * rounds);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
