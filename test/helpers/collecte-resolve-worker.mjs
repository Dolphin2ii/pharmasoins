import { parentPort, workerData } from 'node:worker_threads';
import { CollecteStore } from '../../clinical/collecte-store.mjs';
import { createCollecteService } from '../../clinical/collecte.mjs';

const store = new CollecteStore(workerData.db);
const service = createCollecteService({ ...workerData.service, store });
const barrier = new Int32Array(workerData.buffer);
Atomics.add(barrier, 0, 1);
Atomics.notify(barrier, 0);
while (Atomics.load(barrier, 0) < 2) {
  const current = Atomics.load(barrier, 0);
  Atomics.wait(barrier, 0, current, 5000);
}
let result;
try {
  result = service.resolvePatient(workerData.input);
} catch (error) {
  result = { ok: false, code: 'worker-error', message: error.message };
}
store.close();
parentPort.postMessage(result);
