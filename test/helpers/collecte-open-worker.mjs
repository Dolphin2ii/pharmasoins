import { parentPort, workerData } from 'node:worker_threads';
import { CollecteStore } from '../../clinical/collecte-store.mjs';

// Open the same database file from several threads at once, then write in one transaction.
const barrier = new Int32Array(workerData.buffer);
const parties = workerData.parties;
Atomics.add(barrier, 0, 1);
Atomics.notify(barrier, 0);
while (Atomics.load(barrier, 0) < parties) {
  const current = Atomics.load(barrier, 0);
  Atomics.wait(barrier, 0, current, 10000);
}
let result;
try {
  const store = new CollecteStore(workerData.db);
  store.tx(() => {
    store.db.prepare('INSERT OR IGNORE INTO open_probe (id) VALUES (?)').run(workerData.id);
  });
  store.close();
  result = { ok: true, id: workerData.id };
} catch (error) {
  result = { ok: false, id: workerData.id, code: 'worker-error', message: error.message };
}
parentPort.postMessage(result);
