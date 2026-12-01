// Regression for the public tracking link: the bearer capability may only be released after the
// link's own expected key id matches the JWK the envelope will actually encrypt to. A directory that
// returns a coherent attacker JWK+label must not receive the tracking token, and no flow may write a
// "verified" key pin from a directory-discovered key. The module is evaluated with the real intake
// source in a vm sandbox: only the DOM, storage, network and the envelope primitives are stubbed, so
// the state machine, parsing and guards are the production code. Remove the automatic `init()`
// call so tests can exercise individual operations or await startup when checking event wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { generateIdentity, keyIdFor } from '../clinical/shared/envelope.mjs';
import { deriveRamq } from '../clinical/shared/ramq.mjs';

const SOURCE = await fs.readFile(new URL('../site/intake.js', import.meta.url), 'utf8');
// Evaluate the storage module in the same realm as this harness's localStorage.
const storageModule = (await fs.readFile(new URL('../site/consultation-local.js', import.meta.url), 'utf8'))
  .replace(/^export /gm, '');
const SCRIPT = SOURCE
  .replace(/^import .*$/gm, '')
  .replace(/\ninit\(\);\s*$/, '\n');

const identity = await generateIdentity();
const attacker = await generateIdentity();
const genuine = { keyId: identity.keyId, jwk: identity.publicJwk };
const attackerKey = { keyId: attacker.keyId, jwk: attacker.publicJwk };

function pharmacy(id, key = genuine) {
  return {
    id, name: `Pharmacie ${id}`, address: '1 rue Fictive', city: 'Montréal',
    phone: '5145550100', timezone: 'America/Toronto', key,
  };
}

function storageNode(fail) {
  const map = new Map();
  if (fail) {
    const blocked = () => { throw new Error('blocked'); };
    return { map, api: { getItem: blocked, setItem: blocked, removeItem: blocked } };
  }
  return {
    map,
    api: {
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => map.set(key, String(value)),
      removeItem: (key) => map.delete(key),
    },
  };
}

function harness({
  directory, storageBlocked = false, result = null, responses = null, failRelayOnce = false,
  holdFirst = null, local: localOverride = null, session: sessionOverride = null, failNext = 0,
}) {
  const local = localOverride ?? storageNode(storageBlocked);
  const session = sessionOverride ?? storageNode(storageBlocked);
  // Only the pending-submission key can be made to fail, so ordinary storage keeps working.
  const blockedKeys = new Set();
  const sessionApi = {
    getItem: (key) => session.api.getItem(key),
    removeItem: (key) => session.api.removeItem(key),
    setItem: (key, value) => {
      if (blockedKeys.has(key)) throw new Error('quota');
      session.api.setItem(key, value);
    },
  };
  const nodes = new Map();
  let selectedPrior = null;
  const createNode = (id = '') => {
    const listeners = new Map();
    const node = {
      _id: id, textContent: '', hidden: false, value: '', checked: false, disabled: false, dataset: {},
      setAttribute() {}, removeAttribute() {}, focus() {},
      addEventListener(type, handler) { listeners.set(type, handler); },
      _listeners: listeners, closest: () => null,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      querySelector: () => null, querySelectorAll: () => [],
      replaceChildren(...items) {
        node.textContent = items.map((item) => item?.textContent ?? '').join('');
      },
      append(...items) {
        node.textContent += items.map((item) => item?.textContent ?? '').join('');
      },
    };
    // Elements are addressed by id after creation (inputs are built then assigned an id), so keep the
    // registry in sync with the id assignment.
    Object.defineProperty(node, 'id', {
      get: () => node._id,
      set: (value) => { node._id = value; if (value) nodes.set(value, node); },
    });
    if (id) nodes.set(id, node);
    return node;
  };
  const document = {
    getElementById: (id) => {
      if (!nodes.has(id)) createNode(id);
      return nodes.get(id);
    },
    querySelectorAll: () => [],
    // The only selector the flow reads is the checked prior-file radio; tests set it through a real
    // value instead of editing page state.
    querySelector: (selector) => (selector === 'input[name="prior-file"]:checked'
      ? (selectedPrior ? { value: selectedPrior } : null)
      : null),
    createElement: () => createNode(), createTextNode: (text) => ({ textContent: String(text) }),
    addEventListener: () => {},
    documentElement: { lang: 'fr', dataset: {} }, body: createNode(),
  };
  const location = { origin: 'https://relay.example', pathname: '/intake.html', search: '', hash: '' };
  const history = { replaceState: (_state, _title, url) => { location.hash = ''; location.url = url; } };
  const sealed = [];
  const requests = [];
  const control = { holds: new Map(), failOnce: new Set() };
  let failNextRequest = false;
  let relayFailure = failRelayOnce;
  let held = holdFirst;
  let remainingFailures = failNext;
  const fetch = async (url, options = {}) => {
    const target = String(url);
    requests.push({ url: target, method: options.method ?? 'GET' });
    if (target === '/relay/v1/client-config') {
      return { ok: true, status: 200, json: async () => ({ ok: true, pharmacyIntake: true }) };
    }
    if (target.startsWith('/relay/v1/directory/')) {
      const id = decodeURIComponent(target.split('/').pop());
      const found = directory[id];
      return found
        ? { ok: true, status: 200, json: async () => ({ ok: true, pharmacy: found }) }
        : { ok: false, status: 404, json: async () => ({ ok: false, code: 'pharmacy-unavailable' }) };
    }
    if (target === '/relay/v1/requests') {
      if (failNextRequest) {
        failNextRequest = false;
        throw new Error('network down');
      }
      if (held) {
        const wait = held;
        held = null;
        await wait;
      }
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        throw new Error('network down');
      }
      if (relayFailure) {
        relayFailure = false;
        throw new Error('network down');
      }
      return { ok: true, status: 202, json: async () => ({ ok: true, requestId: 'req_1', pollToken: 'poll_1' }) };
    }
    if (target.startsWith('/relay/v1/responses/')) {
      return {
        ok: true, status: 200,
        json: async () => ({ ok: true, state: 'ready', header: {}, envelope: {} }),
      };
    }
    throw new Error(`unexpected fetch ${target}`);
  };
  const windowStub = {
    listeners: new Map(),
    addEventListener(type, handler) { this.listeners.set(type, handler); },
  };
  // Any copy key resolves to an empty string: this suite tests the intake state machine, not S1/S2
  // wording, so the handoff and follow-up catalogs are not loaded.
  const copyStub = new Proxy({}, { get: () => '' });
  const context = vm.createContext({
    console, URL, URLSearchParams, crypto: globalThis.crypto, btoa, atob, AbortController,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    document, location, history, fetch, window: windowStub,
    localStorage: local.api, sessionStorage: sessionApi,
    // The closed view starts visible and paints its copy before the client config selects a flow.
    closedHandoff: () => {},
    deriveRamq,
    handoffCopy: () => copyStub,
    followupCopy: () => copyStub,
    followupDate: (value, locale) => new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    bindHandoff: () => ({ paint() {} }),
    drawHandoff: () => {},
    handoffFetch: async () => ({ ok: false }),
    actualKeyId: async (key) => {
      if (!key?.jwk) throw { code: 'pharmacy-unavailable' };
      return keyIdFor(key.jwk);
    },
    normalizeKeyId: (value) => String(value ?? '').toLowerCase().replace(/[^0-9a-f]/g, ''),
    sealRequest: async (input) => {
      sealed.push({ operation: input.operation, payload: input.payload });
      if (control.failOnce.has(input.operation)) {
        control.failOnce.delete(input.operation);
        failNextRequest = true;
      }
      const hold = control.holds.get(input.operation);
      if (hold) {
        control.holds.delete(input.operation);
        await hold;
      }
      return { header: {}, envelope: 'sealed', session: {} };
    },
    openResponse: async () => ({
      payload: responses ? responses.shift() : (result ?? {
        ok: true, status: 'received', locale: 'fr', copy: { status: { received: 'Reçue' } },
        pharmacy: { name: 'Pharmacie a', phone: '5145550100' },
        trackingExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    }),
    buildCallbackIcs: () => '', googleCalendarUrl: () => '',
  });
  vm.runInContext(storageModule, context, { filename: 'consultation-local.js' });
  vm.runInContext(SCRIPT, context, { filename: 'intake.js' });
  return {
    context, nodes, local, session, sealed, requests, control, window: windowStub,
    setPrior: (value) => { selectedPrior = value; },
    hold(operation, promise) { control.holds.set(operation, promise); },
    failOnce(operation) { control.failOnce.add(operation); },
    blockPendingWrite(blocked) {
      if (blocked) blockedKeys.add('aipharmagent.pending-submit');
      else blockedKeys.delete('aipharmagent.pending-submit');
    },
  };
}

const token = 'A'.repeat(43);
const keyPin = (id) => `aipharmagent.key.${id}`;
const activeRecord = (record) => JSON.stringify(record);

test('a coherent attacker key in the directory never receives a key-bound tracking token', async () => {
  const { context, nodes, local, sealed, requests } = harness({
    directory: { a: pharmacy('a', attackerKey) }, // JWK and label agree, but not the link's key
  });
  await context.openTracking({ pharmacyId: 'a', keyId: genuine.keyId, token });

  assert.equal(sealed.length, 0, 'no envelope was sealed for a substituted key');
  assert.equal(requests.filter((entry) => entry.method === 'POST').length, 0, 'no relay request was sent');
  assert.equal(local.map.has(keyPin('a')), false, 'no verified pin was written from directory discovery');
  assert.match(nodes.get('tracking-error').textContent, /vérifi|clé|pharmacie/i);
});

test('a borrowed genuine label on an attacker JWK is refused before any envelope', async () => {
  const { context, sealed, requests, local } = harness({
    directory: { a: pharmacy('a', { keyId: genuine.keyId, jwk: attacker.publicJwk }) },
  });
  await context.openTracking({ pharmacyId: 'a', keyId: genuine.keyId, token });

  assert.equal(sealed.length, 0);
  assert.equal(requests.filter((entry) => entry.url === '/relay/v1/requests').length, 0);
  assert.equal(local.map.has(keyPin('a')), false);
});

test('a stale link from before a key rotation is refused without releasing the token', async () => {
  const { context, sealed, requests } = harness({ directory: { a: pharmacy('a') } });
  await context.openTracking({ pharmacyId: 'a', keyId: attacker.keyId, token });

  assert.equal(sealed.length, 0);
  assert.equal(requests.filter((entry) => entry.url === '/relay/v1/requests').length, 0);
});

test('a legacy link without a key id is refused, not sent to a directory-discovered key', async () => {
  const { context, nodes, session, sealed, requests, local } = harness({ directory: { a: pharmacy('a') } });
  await context.openTracking({ pharmacyId: 'a', token });

  assert.equal(requests.length, 0, 'the page did not even resolve the pharmacy');
  assert.equal(sealed.length, 0);
  assert.equal(local.map.size, 0);
  assert.equal(session.map.has('aipharmagent.tracking.active'), false);
  assert.match(nodes.get('tracking-error').textContent, /lien|pharmacie/i);
});

test('a legacy session record is handled like a legacy link on reload', async () => {
  const { context, session, requests, sealed } = harness({ directory: { a: pharmacy('a') } });
  session.map.set('aipharmagent.tracking.active', activeRecord({ pharmacyId: 'a', token }));
  const active = context.takeActiveTracking();
  await context.openTracking(active);

  assert.equal(requests.length, 0);
  assert.equal(sealed.length, 0);
});

test('an authentic key-bound link opens tracking and stores no verified pin', async () => {
  const { context, local, session, sealed, nodes } = harness({ directory: { a: pharmacy('a') } });
  await context.openTracking({ pharmacyId: 'a', keyId: genuine.keyId, token });

  assert.equal(sealed.length, 1, 'one tracking.status envelope');
  assert.equal(sealed[0].operation, 'tracking.status');
  assert.equal(sealed[0].payload.token, token, 'the bearer travels only inside the bound envelope');
  assert.equal(local.map.has(keyPin('a')), false, 'tracking never writes a verified pin');
  const stored = JSON.parse(session.map.get('aipharmagent.tracking.active'));
  assert.equal(stored.keyId, genuine.keyId, 'the reload record keeps the expected key id');
  assert.match(nodes.get('tracking-status').textContent, /Reçue/);
});

test('an invalid tracking response cannot create verified provenance', async () => {
  const { context, local } = harness({
    directory: { a: pharmacy('a') }, result: { ok: false, code: 'tracking-invalid' },
  });
  await context.openTracking({ pharmacyId: 'a', keyId: genuine.keyId, token });

  assert.equal(local.map.has(keyPin('a')), false);
  for (const key of local.map.keys()) assert.doesNotMatch(key, /^aipharmagent\.key\./);
});

test('a link for one pharmacy does not bind the key of another', async () => {
  const { context, sealed } = harness({
    directory: { a: pharmacy('a'), b: pharmacy('b', attackerKey) },
  });
  await context.openTracking({ pharmacyId: 'b', keyId: genuine.keyId, token });
  assert.equal(sealed.length, 0, 'pharmacy b cannot inherit pharmacy a expectations');
});

test('blocked storage still refuses a substituted key without throwing', async () => {
  const { context, sealed, requests } = harness({
    directory: { a: pharmacy('a', attackerKey) }, storageBlocked: true,
  });
  await context.openTracking({ pharmacyId: 'a', keyId: genuine.keyId, token });
  assert.equal(sealed.length, 0);
  assert.equal(requests.filter((entry) => entry.url === '/relay/v1/requests').length, 0);
});

test('the final review names the recipient and refuses a changed pharmacy before sending', async () => {
  const { context, nodes, sealed } = harness({ directory: { a: pharmacy('a') } });
  const script = `state.pharmacy = ${JSON.stringify(pharmacy('a'))};
    state.definition = { identity: [], questions: [] };
    state.casePharmacyId = 'a';
    state.stage = 4;
    renderStage();`;
  vm.runInContext(script, context);
  assert.match(nodes.get('review-recipient').textContent, /Pharmacie a/);
  assert.match(nodes.get('review-recipient').textContent, /514/);
  assert.match(nodes.get('submit').textContent, /Envoyer à Pharmacie a/);

  // A different pharmacy cannot reuse this case: the guard stops before any envelope is sealed.
  vm.runInContext("state.pharmacy = { ...state.pharmacy, id: 'b' };", context);
  await context.submit();
  assert.match(nodes.get('form-error').textContent, /changé/i);
  assert.equal(sealed.length, 0);
});

function minimalDefinition(pharmacyValue) {
  return {
    formVersion: 'consultation-v1', locale: 'fr',
    pharmacy: {
      name: pharmacyValue.name, address: pharmacyValue.address, city: pharmacyValue.city,
      postalCode: pharmacyValue.postalCode, phone: pharmacyValue.phone,
      timezone: 'America/Toronto', weeklyHours: [], closedDays: [],
    },
    copy: {}, identity: [], questions: [],
  };
}

async function waitFor(predicate, label = 'condition') {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

test('startCase cannot bypass the prior-file gate', async () => {
  const target = pharmacy('a');
  const { context, nodes, sealed } = harness({ directory: { a: target } });
  context.renderPharmacy([target]);
  context.saveVerification(target, 'tok', new Date(Date.now() + 60_000).toISOString());
  vm.runInContext(`state.pharmacy = ${JSON.stringify(target)};
    state.verification = { keyId: ${JSON.stringify(target.key.keyId)}, token: 'tok', expiresAt: ${JSON.stringify(new Date(Date.now() + 60_000).toISOString())} };
    state.priorFile = null; state.priorAcknowledged = false;`, context);
  await context.startCase();
  assert.equal(sealed.length, 0, 'no case is created without a prior-file answer');
  assert.equal(nodes.get('view-prior').hidden, false, 'the gate is shown instead');

  vm.runInContext("state.priorFile = 'no'; state.priorAcknowledged = false;", context);
  await context.startCase();
  assert.equal(sealed.length, 0, 'a "no" answer still needs the explicit second continue');
});

test('a delayed key response cannot replace the current pharmacy selection', async () => {
  const second = await generateIdentity();
  const keyB = { keyId: second.keyId, jwk: second.publicJwk };
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const a = pharmacy('a');
  const b = pharmacy('b', keyB);
  const { context, nodes, requests } = harness({
    directory: { a, b }, holdFirst: hold,
    responses: [{ ok: true, keyVerification: 'tokA', expiresAt }, { ok: true, keyVerification: 'tokB', expiresAt }],
  });
  context.renderPharmacy([a, b]);
  const pendingA = context.selectPharmacy(a);
  await waitFor(() => requests.some((entry) => entry.url === '/relay/v1/requests'), 'A key request');
  await context.selectPharmacy(b);
  release();
  await pendingA;

  const state = vm.runInContext('state', context);
  assert.equal(state.pharmacy.id, 'b', 'the current selection stays B');
  assert.equal(state.verification?.keyId, keyB.keyId, 'only B\'s token is attached');
  assert.equal(nodes.get('view-prior').hidden, false);
});

test('a delayed case creation cannot attach to a changed selection', async () => {
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const target = pharmacy('a');
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const { context, sealed } = harness({
    directory: { a: target }, holdFirst: hold,
    responses: [{ ok: true, capability: 'cap-a', definition: minimalDefinition(target), expiresAt }],
  });
  context.renderPharmacy([target]);
  context.saveVerification(target, 'tok', expiresAt);
  vm.runInContext(`state.pharmacy = ${JSON.stringify(target)};
    state.selectionGeneration = 5; state.priorFile = 'yes'; state.priorAcknowledged = true;
    state.verification = { keyId: ${JSON.stringify(target.key.keyId)}, token: 'tok', expiresAt: ${JSON.stringify(expiresAt)} };`, context);
  const pending = context.startCase();
  await waitFor(() => sealed.some((entry) => entry.operation === 'intake.create'), 'create request');
  vm.runInContext('state.selectionGeneration = 6; state.pharmacy = { ...state.pharmacy, id: \'b\' };', context);
  release();
  await pending;
  const state = vm.runInContext('state', context);
  assert.equal(state.capability, null, 'the stale capability is not installed');
  assert.equal(state.casePharmacyId, null);
});

test('repeated Continue creates exactly one case', async () => {
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const target = pharmacy('a');
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const { context, sealed } = harness({
    directory: { a: target }, holdFirst: hold,
    responses: [{ ok: true, capability: 'cap-a', definition: minimalDefinition(target), expiresAt }],
  });
  context.renderPharmacy([target]);
  context.saveVerification(target, 'tok', expiresAt);
  vm.runInContext(`state.pharmacy = ${JSON.stringify(target)};
    state.selectionGeneration = 9; state.priorFile = 'yes'; state.priorAcknowledged = true;
    state.verification = { keyId: ${JSON.stringify(target.key.keyId)}, token: 'tok', expiresAt: ${JSON.stringify(expiresAt)} };`, context);
  const first = context.startCase();
  const second = context.startCase();
  await waitFor(() => sealed.some((entry) => entry.operation === 'intake.create'), 'create request');
  release();
  await Promise.all([first, second]);
  assert.equal(sealed.filter((entry) => entry.operation === 'intake.create').length, 1);
  assert.equal(vm.runInContext('state.capability', context), 'cap-a');
});

test('expired restart reacquires a token, preserves answers and returns to final review', async () => {
  const target = pharmacy('a');
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const { context, sealed } = harness({
    directory: { a: target },
    responses: [
      { ok: true, keyVerification: 'tok-new', expiresAt },
      { ok: true, capability: 'cap-new', definition: minimalDefinition(target), expiresAt },
      { ok: true, revision: 1 },
    ],
  });
  context.renderPharmacy([target]);
  vm.runInContext(`state.pharmacy = ${JSON.stringify(target)};
    state.selectionGeneration = 1; state.capability = 'old'; state.answers = { reason: 'x' };
    state.privateAnswers = { fullName: 'Y' }; state.submissionId = 'sub_old';
    state.expired = true; state.stage = 0; state.casePharmacyId = 'a';`, context);
  await context.restartWithAnswers();

  const state = vm.runInContext('state', context);
  assert.deepEqual(sealed.map((entry) => entry.operation),
    ['intake.verifyKey', 'intake.create', 'intake.save', 'intake.slots'],
    'the review stage also asks for open windows with the same live capability');
  assert.equal(sealed[1].payload.keyVerification, 'tok-new', 'the new case is created with a fresh token');
  assert.equal(state.capability, 'cap-new');
  assert.equal(state.answers.reason, 'x', 'answers are preserved');
  assert.equal(state.privateAnswers.fullName, 'Y');
  assert.equal(state.submissionId, null, 'the stale submission id is cleared');
  assert.equal(state.stage, 4, 'the patient reviews again before sending');
});

test('the tracking fragment parser accepts a bound link and marks a legacy link', () => {
  const { context } = harness({ directory: {}, storageBlocked: true });
  context.location.hash = `#t=a:${genuine.keyId}:${token}`;
  const bound = context.takeTrackingFromHash();
  assert.deepEqual(
    { pharmacyId: bound.pharmacyId, keyId: bound.keyId, token: bound.token, legacy: bound.legacy },
    { pharmacyId: 'a', keyId: genuine.keyId, token, legacy: false },
  );

  context.location.hash = `#t=a:${token}`;
  const legacy = context.takeTrackingFromHash();
  assert.equal(legacy.legacy, true);
  assert.equal(legacy.keyId, undefined);

  assert.equal(context.location.hash, '', 'the capability is stripped from the address bar');
});

test('a key-bound session record reloads tracking without a pin', async () => {
  const { context, session, sealed, local } = harness({ directory: { a: pharmacy('a') } });
  session.map.set('aipharmagent.tracking.active', activeRecord({ pharmacyId: 'a', keyId: genuine.keyId, token }));
  await context.openTracking(context.takeActiveTracking());

  assert.equal(sealed.length, 1, 'the reloaded record still carries the expected key');
  assert.equal(local.map.has(keyPin('a')), false);
});

test('self-start uses the directory key id, reaches the prior-file gate and records directory provenance', async () => {
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const { context, nodes, local, sealed } = harness({
    directory: { a: pharmacy('a') },
    responses: [{ ok: true, keyVerification: 'tok', expiresAt }],
  });
  const target = pharmacy('a');
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 1);
  assert.equal(sealed[0].operation, 'intake.verifyKey');
  assert.equal(sealed[0].payload.code, genuine.keyId, 'the connector receives the directory fingerprint it publishes');
  assert.equal(nodes.get('view-prior').hidden, false, 'the approved no-code path reaches the prior-file gate');
  assert.equal(nodes.get('view-form').hidden, true, 'no form exists before the patient chooses');
  const record = JSON.parse(local.map.get(keyPin('a')));
  assert.equal(record.v, 2);
  assert.equal(record.provenance, 'directory', 'directory trust is not labelled independent verification');
  assert.deepEqual(
    [...local.map.keys()].filter((key) => key.startsWith('aipharmagent.')),
    [keyPin('a')],
    'the patient flow writes no staff-scoped storage key',
  );
});

test('a coherent directory key is accepted by design (approved limitation, not a rejection)', async () => {
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const { context, nodes, sealed } = harness({
    directory: { a: pharmacy('a', attackerKey) },
    responses: [{ ok: true, keyVerification: 'tok', expiresAt }],
  });
  const target = pharmacy('a', attackerKey);
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 1);
  assert.equal(sealed[0].operation, 'intake.verifyKey');
  assert.equal(sealed[0].payload.code, attackerKey.keyId, 'the directory association is trusted for public self-start');
  assert.equal(nodes.get('view-prior').hidden, false);
});

test('a directory entry whose label does not match its own JWK is refused before any request', async () => {
  const { context, nodes, sealed, requests, local } = harness({
    directory: { a: pharmacy('a', { keyId: genuine.keyId, jwk: attacker.publicJwk }) },
  });
  const target = pharmacy('a', { keyId: genuine.keyId, jwk: attacker.publicJwk });
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 0);
  assert.equal(requests.length, 0);
  assert.equal(local.map.size, 0);
  assert.notEqual(nodes.get('view-prior')?.hidden, false, 'no prior-file gate is shown');
  assert.match(nodes.get('key-error').textContent, /empreinte réelle/);
});

test('a failed key request offers a retry and creates no form', async () => {
  const { context, nodes, local, sealed } = harness({
    directory: { a: pharmacy('a') },
    responses: [{ ok: false, code: 'rate-limited' }],
  });
  const target = pharmacy('a');
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 1);
  assert.match(nodes.get('key-error').textContent, /occup/i);
  assert.ok(nodes.get('key-retry'), 'a retry control is offered');
  assert.notEqual(nodes.get('view-prior')?.hidden, false, 'no prior-file gate is shown');
  assert.equal(local.map.size, 0, 'no pin or verification is recorded on failure');
});

test('an unavailable connector is retried without creating a form or a pin', async () => {
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const { context, sealed, nodes, local } = harness({
    directory: { a: pharmacy('a') },
    responses: [{ ok: true, keyVerification: 'tok', expiresAt }],
    failRelayOnce: true,
  });
  const target = pharmacy('a');
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 1);
  assert.match(nodes.get('key-error').textContent, /Connexion/i);
  assert.notEqual(nodes.get('view-prior')?.hidden, false, 'no prior-file gate is shown');
  assert.equal(local.map.size, 0);
  await context.requestDirectoryKey();
  assert.equal(sealed.length, 2, 'retry re-attempts the key request');
  assert.equal(nodes.get('view-prior').hidden, false);
});

test('a conflicting independent pin blocks directory-trusted selection with zero requests', async () => {
  const independent = JSON.stringify({
    v: 2, keyId: attacker.keyId, pharmacyId: 'a', provenance: 'independent', pinnedAt: '2026-11-01T00:00:00.000Z',
  });
  const { context, nodes, local, sealed, requests } = harness({
    directory: { a: pharmacy('a') },
    responses: [{ ok: true, keyVerification: 'tok', expiresAt: new Date(Date.now() + 60_000).toISOString() }],
  });
  local.map.set(keyPin('a'), independent);
  const target = pharmacy('a');
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 0, 'no envelope is sent to a key that conflicts with the independent pin');
  assert.equal(requests.filter((entry) => entry.url === '/relay/v1/requests').length, 0);
  assert.equal(local.map.get(keyPin('a')), independent, 'the independent pin is not overwritten');
  assert.match(nodes.get('key-error').textContent, /changé|appelez/i);
  assert.notEqual(nodes.get('view-prior')?.hidden, false, 'the prior gate is not reached');
});

test('a matching independent pin keeps its stronger provenance', async () => {
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const independent = JSON.stringify({
    v: 2, keyId: genuine.keyId, pharmacyId: 'a', provenance: 'independent', pinnedAt: '2026-11-01T00:00:00.000Z',
  });
  const { context, local, sealed } = harness({
    directory: { a: pharmacy('a') },
    responses: [{ ok: true, keyVerification: 'tok', expiresAt }],
  });
  local.map.set(keyPin('a'), independent);
  const target = pharmacy('a');
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 1, 'the directory token request is allowed when the key matches');
  assert.equal(local.map.get(keyPin('a')), independent, 'same-key independent provenance is preserved');
});

test('a cached directory token cannot bypass a conflicting independent pin through the real Continue path', async () => {
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const independent = JSON.stringify({
    v: 2, keyId: attacker.keyId, pharmacyId: 'a', provenance: 'independent', pinnedAt: '2026-11-01T00:00:00.000Z',
  });
  const target = pharmacy('a'); // the directory publishes a different, coherent key
  const { context, nodes, local, session, sealed, setPrior } = harness({ directory: { a: target } });
  local.map.set(keyPin('a'), independent);
  // A previously obtained, still valid directory token for the advertised key is present.
  session.map.set('aipharmagent.intake.verify.a', JSON.stringify({
    keyId: target.key.keyId, token: 'cached-token', expiresAt,
  }));
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);
  setPrior('yes');
  context.priorContinue();
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(sealed.length, 0, 'no envelope is sent, including no case creation');
  assert.equal(vm.runInContext('state.pharmacy', context), null, 'the rejected pharmacy is not installed');
  assert.equal(vm.runInContext('state.capability', context), null);
  assert.match(nodes.get('key-error').textContent, /changé|appelez/i);
  assert.equal(local.map.get(keyPin('a')), independent, 'the independent pin is preserved');
});

test('case creation re-checks the strongest anchor even when the selection was installed first', async () => {
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const target = pharmacy('a');
  const { context, local, sealed, setPrior } = harness({
    directory: { a: target },
    responses: [{ ok: true, keyVerification: 'tok', expiresAt }, { ok: true, capability: 'cap-a', definition: minimalDefinition(target), expiresAt }],
  });
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);
  assert.equal(sealed.length, 1);
  // A stronger pin for a different key appears after selection (another tab or an earlier session).
  local.map.set(keyPin('a'), JSON.stringify({
    v: 2, keyId: attacker.keyId, pharmacyId: 'a', provenance: 'independent', pinnedAt: '2026-11-01T00:00:00.000Z',
  }));
  setPrior('yes');
  context.priorContinue();
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(sealed.filter((entry) => entry.operation === 'intake.create').length, 0);
  assert.equal(vm.runInContext('state.capability', context), null);
});

// Creates one case through the real handlers (directory token -> prior gate -> startCase) and fills the
// answer layers the way the form's input handlers do, because the stubbed DOM has no fields.
async function openCase(target, { answers = {}, privateAnswers = {}, responses = [] } = {}) {
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const h = harness({
    directory: { [target.id]: target },
    responses: [
      { ok: true, keyVerification: 'tok-1', expiresAt },
      { ok: true, capability: 'cap-a', definition: minimalDefinition(target), expiresAt },
      ...responses,
    ],
  });
  h.context.renderPharmacy([target]);
  await h.context.selectPharmacy(target);
  h.setPrior('yes');
  h.context.priorContinue();
  await waitFor(() => vm.runInContext('state.capability', h.context) === 'cap-a', 'case creation');
  vm.runInContext(`state.answers = ${JSON.stringify(answers)};
    state.privateAnswers = ${JSON.stringify(privateAnswers)};
    state.stage = ${'ALL_STAGES - 1'};
    state.dirty = true;`, h.context);
  vm.runInContext("$('consent').checked = true;", h.context);
  return h;
}

test('Send transmits the frozen reviewed payload after an edit while the save is still in flight', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [
      { ok: true, revision: 1 },
      { ok: true, status: 'submitted', submittedAt: new Date().toISOString(), tracking: { token: 'T'.repeat(43) } },
    ],
  });
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  h.hold('intake.save', hold);
  const sending = h.context.submit();
  await waitFor(() => h.sealed.some((entry) => entry.operation === 'intake.save'), 'save in flight');
  // The patient edits after pressing Send: the input handlers write this same state.
  vm.runInContext("state.answers = { ...state.answers, reason: 'Motif modifié' };", h.context);
  release();
  await sending;

  const submitted = h.sealed.find((entry) => entry.operation === 'intake.submit');
  assert.ok(submitted, 'the reviewed payload is transmitted');
  assert.equal(submitted.payload.publicAnswers.reason, 'Motif initial', 'the frozen review is what was sent');
  assert.equal(submitted.payload.privateAnswers.fullName, 'Nom Initial');
  assert.equal(submitted.payload.revision, 1, 'the drained revision is bound');
  assert.equal(h.nodes.get('view-receipt').hidden, false);
});

test('a recipient or case change before transmission cancels the send and keeps no pending record', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [{ ok: true, revision: 1 }],
  });
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  h.hold('intake.save', hold);
  const sending = h.context.submit();
  await waitFor(() => h.sealed.some((entry) => entry.operation === 'intake.save'), 'save in flight');
  // Back + reselect while the save drains: the selection generation moves on.
  vm.runInContext("state.selectionGeneration += 1; state.pharmacy = { ...state.pharmacy, id: 'b' };", h.context);
  release();
  await sending;

  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.submit').length, 0);
  assert.equal(vm.runInContext('state.pendingSubmit', h.context), null);
  assert.equal(h.session.map.has('aipharmagent.pending-submit'), false);
});

test('a lost submit response is reconciled with the exact same submission id and payload', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [
      { ok: true, revision: 1 },
      { ok: true, status: 'submitted', submittedAt: new Date().toISOString(), tracking: { token: 'T'.repeat(43) } },
    ],
  });
  h.failOnce('intake.submit');
  await h.context.submit();

  const first = h.sealed.find((entry) => entry.operation === 'intake.submit');
  assert.ok(first, 'the submission was transmitted');
  assert.equal(vm.runInContext('state.pendingSubmit.submissionId', h.context), first.payload.submissionId);
  assert.equal(h.session.map.has('aipharmagent.pending-submit'), true, 'the exact pending submission is kept');
  assert.equal(h.nodes.get('view-pending').hidden, false);
  assert.equal(h.nodes.get('view-receipt').hidden, true, 'no false receipt is shown');
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, 1, 'no replacement case');

  await h.context.reconcilePending();
  const submits = h.sealed.filter((entry) => entry.operation === 'intake.submit');
  assert.equal(submits.length, 2);
  assert.equal(submits[1].payload.submissionId, submits[0].payload.submissionId);
  assert.deepEqual(submits[1].payload.publicAnswers, submits[0].payload.publicAnswers);
  assert.equal(vm.runInContext('state.pendingSubmit', h.context), null, 'the confirmed receipt clears it');
  assert.equal(h.session.map.has('aipharmagent.pending-submit'), false);
  assert.equal(h.nodes.get('view-receipt').hidden, false);
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, 1);
});

test('a pending submission survives a reload and is reconciled from the stored exact record', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [{ ok: true, revision: 1 }, { ok: false, code: 'intake-invalid' }],
  });
  h.failOnce('intake.submit');
  await h.context.submit();
  const first = h.sealed.find((entry) => entry.operation === 'intake.submit');

  // A fresh page with the same tab session storage: no case, no capability, only the pending record.
  const reloaded = harness({
    directory: { a: target }, session: h.session,
    responses: [{ ok: true, status: 'submitted', submittedAt: new Date().toISOString(), tracking: { token: 'T'.repeat(43) } }],
  });
  assert.equal(vm.runInContext('readPendingSubmit()?.submissionId', reloaded.context), first.payload.submissionId);
  await reloaded.context.reconcilePending();
  const retry = reloaded.sealed.find((entry) => entry.operation === 'intake.submit');
  assert.ok(retry, 'the stored submission is replayed');
  assert.equal(retry.payload.submissionId, first.payload.submissionId);
  assert.equal(
    JSON.stringify(retry.payload.publicAnswers),
    JSON.stringify(first.payload.publicAnswers),
  );
  assert.equal(vm.runInContext('state.pendingSubmit', reloaded.context), null);
  assert.equal(reloaded.nodes.get('view-receipt').hidden, false);
});

test('an already-recorded submission is not resent or replaced automatically', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [{ ok: true, revision: 1 }, { ok: false, code: 'already-submitted' }],
  });
  h.failOnce('intake.submit');
  await h.context.submit();
  await h.context.reconcilePending();

  assert.equal(vm.runInContext('state.pendingSubmit', h.context) !== null, true, 'the record is retained');
  assert.equal(h.nodes.get('pending-retry').hidden, true, 'no blind retry is offered for a terminal answer');
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, 1, 'no new case is created');
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.submit').length, 2, 'the exact replay is the only retry');
});

test('only an authoritative not-received answer lets the patient continue with the reviewed answers', async () => {
  const target = pharmacy('a');
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [
      { ok: true, revision: 1 },
      { ok: false, code: 'intake-unsent' },
      { ok: true, capability: 'cap-2', definition: minimalDefinition(target), expiresAt },
      { ok: true, revision: 1 },
    ],
  });
  h.failOnce('intake.submit');
  await h.context.submit();
  await h.context.reconcilePending();

  assert.equal(vm.runInContext('state.pendingSubmit', h.context), null, 'a proven-unsent record is cleared');
  assert.equal(h.nodes.get('pending-retry').hidden, true);
  assert.equal(h.nodes.get('pending-restart').hidden, false, 'the safe continue path is offered');
  assert.equal(vm.runInContext('state.answers.reason', h.context), 'Motif initial', 'answers survive the reload path');

  const createsBefore = h.sealed.filter((entry) => entry.operation === 'intake.create').length;
  await h.context.restartWithAnswers();
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, createsBefore + 1);
  assert.equal(vm.runInContext('state.capability', h.context), 'cap-2');
  assert.equal(vm.runInContext('state.answers.reason', h.context), 'Motif initial');
});

test('two restart clicks create exactly one replacement case', async () => {
  const target = pharmacy('a');
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [
      { ok: true, capability: 'cap-replacement', definition: minimalDefinition(target), expiresAt },
      { ok: true, revision: 1 },
    ],
  });
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const createsBefore = h.sealed.filter((entry) => entry.operation === 'intake.create').length;
  h.hold('intake.create', hold);
  const first = h.context.restartWithAnswers();
  const second = h.context.restartWithAnswers();
  await waitFor(() => h.sealed.filter((entry) => entry.operation === 'intake.create').length >= createsBefore + 1, 'replacement create');
  release();
  await Promise.all([first, second]);

  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, createsBefore + 1, 'no double create');
  assert.equal(vm.runInContext('state.capability', h.context), 'cap-replacement');
  assert.equal(vm.runInContext('state.answers.reason', h.context), 'Motif initial', 'answers are preserved');
});

test('a failed restart keeps the typed answers and an honest recovery state', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [{ ok: false, code: 'pharmacy-busy' }],
  });
  await h.context.restartWithAnswers();

  const state = vm.runInContext('state', h.context);
  assert.equal(state.capability, null);
  assert.equal(state.answers.reason, 'Motif initial');
  assert.equal(state.privateAnswers.fullName, 'Nom Initial');
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, 2, 'only the attempt');
  assert.equal(vm.runInContext('state.restarting', h.context), false, 'a retry is possible');
});

test('a late rejection of the old case does not mark the replacement expired', async () => {
  const target = pharmacy('a');
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [
      { ok: false, code: 'intake-expired' }, // answer to the old, held save
      { ok: true, capability: 'cap-new', definition: minimalDefinition(target), expiresAt },
      { ok: true, revision: 1 },
    ],
  });
  let releaseSave;
  const holdSave = new Promise((resolve) => { releaseSave = resolve; });
  let releaseCreate;
  const holdCreate = new Promise((resolve) => { releaseCreate = resolve; });
  h.hold('intake.save', holdSave);
  h.hold('intake.create', holdCreate);
  const staleSave = h.context.save({ silent: true });
  await waitFor(() => h.sealed.some((entry) => entry.operation === 'intake.save'), 'stale save in flight');
  const restarting = h.context.restartWithAnswers();
  await waitFor(() => h.sealed.filter((entry) => entry.operation === 'intake.create').length >= 2, 'replacement request');
  // The old case is rejected first; the replacement then succeeds.
  releaseSave();
  await staleSave;
  releaseCreate();
  await restarting;
  await waitFor(() => vm.runInContext('state.capability', h.context) === 'cap-new', 'replacement capability');

  assert.equal(vm.runInContext('state.expired', h.context), false, 'the stale rejection is not applied to the new case');
  assert.equal(vm.runInContext('state.pendingSubmit', h.context), null);
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, 2, 'one original and one replacement');
  assert.equal(vm.runInContext('state.answers.reason', h.context), 'Motif initial');
});

test('a legacy ambiguous pin is not used as verification', async () => {
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const legacy = JSON.stringify({ keyId: genuine.keyId, pharmacyId: 'a', mode: 'verified' });
  const { context, local, sealed } = harness({
    directory: { a: pharmacy('a') },
    responses: [{ ok: true, keyVerification: 'tok', expiresAt }],
  });
  local.map.set(keyPin('a'), legacy);
  const target = pharmacy('a');
  context.renderPharmacy([target]);
  await context.selectPharmacy(target);

  assert.equal(sealed.length, 1, 'the connector token is still obtained; the pin is not a credential');
  const record = JSON.parse(local.map.get(keyPin('a')));
  assert.equal(record.v, 2);
  assert.equal(record.provenance, 'directory');
});

test('opening tracking never rewrites or promotes a legacy pin', async () => {
  const legacy = JSON.stringify({
    keyId: genuine.keyId, pharmacyId: 'a', mode: 'verified', pinnedAt: '2026-11-01T00:00:00.000Z',
  });
  const { context, local } = harness({ directory: { a: pharmacy('a') } });
  local.map.set(keyPin('a'), legacy);
  await context.openTracking({ pharmacyId: 'a', keyId: genuine.keyId, token });

  assert.equal(local.map.get(keyPin('a')), legacy, 'directory discovery neither promotes nor overwrites it');
  assert.equal(context.readPin('a').v, undefined, 'a pre-version pin carries no trusted provenance');
});

test('Send refuses to transmit when the exact pending record cannot be stored, then works when it can', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [
      { ok: true, revision: 1 },
      { ok: true, status: 'submitted', submittedAt: new Date().toISOString(), tracking: { token: 'T'.repeat(43) } },
    ],
  });
  h.blockPendingWrite(true);
  await h.context.submit();
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.submit').length, 0,
    'no final submission without a durable record');
  assert.equal(vm.runInContext('state.pendingSubmit', h.context), null);
  assert.match(h.nodes.get('form-error').textContent, /enregistrer|stored|speichern|guardar|保存|儲存|salvare|αποθηκε/i);
  assert.equal(vm.runInContext('state.answers.reason', h.context), 'Motif initial', 'the review stays on screen');
  assert.equal(h.nodes.get('view-form').hidden, false);

  // Storage recovers: the same reviewed submission then goes through exactly once.
  h.blockPendingWrite(false);
  await h.context.submit();
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.submit').length, 1);
  assert.equal(h.nodes.get('view-receipt').hidden, false);
  assert.equal(vm.runInContext('state.pendingSubmit', h.context), null);
});

test('every non-authoritative submit outcome keeps the exact pending operation', async () => {
  const target = pharmacy('a');
  for (const outcome of [
    { ok: false, code: 'intake-reconcile-required' },
    { ok: false, code: 'intake-expired' },
    { ok: false, code: 'intake-invalid' },
    { ok: false, code: 'internal-error' },
  ]) {
    const h = await openCase(target, {
      answers: { reason: 'Motif initial' },
      privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
      responses: [{ ok: true, revision: 1 }, outcome],
    });
    await h.context.submit();
    assert.notEqual(vm.runInContext('state.pendingSubmit', h.context), null, JSON.stringify(outcome));
    assert.equal(h.session.map.has('aipharmagent.pending-submit'), true, JSON.stringify(outcome));
    assert.equal(h.nodes.get('view-pending').hidden, false, JSON.stringify(outcome));
    assert.equal(h.nodes.get('pending-retry').hidden, false, JSON.stringify(outcome));
    assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.create').length, 1, 'no replacement case');
  }
});

test('a conflicting independent pin blocks a pending replay before any envelope', async () => {
  const target = pharmacy('a');
  const h = await openCase(target, {
    answers: { reason: 'Motif initial' },
    privateAnswers: { fullName: 'Nom Initial', phone: '5145550197' },
    responses: [
      { ok: true, revision: 1 },
      { ok: true, status: 'submitted', submittedAt: new Date().toISOString(), tracking: { token: 'T'.repeat(43) } },
    ],
  });
  h.failOnce('intake.submit');
  await h.context.submit();
  const before = h.sealed.filter((entry) => entry.operation === 'intake.submit').length;
  // The independent pin appears or changes after the selection and before the reconciliation.
  h.local.map.set(keyPin('a'), JSON.stringify({
    v: 2, keyId: attacker.keyId, pharmacyId: 'a', provenance: 'independent', pinnedAt: '2026-11-01T00:00:00.000Z',
  }));
  await h.context.reconcilePending();
  assert.equal(h.sealed.filter((entry) => entry.operation === 'intake.submit').length, before, 'zero new envelopes');
  assert.notEqual(vm.runInContext('state.pendingSubmit', h.context), null, 'the pending record is preserved');
  assert.equal(h.local.map.get(keyPin('a')).includes('independent'), true, 'the pin is not downgraded');
});

test('the receipt tracking link and a #t= fragment both open the read-only tracking view', async () => {
  const h = harness({ directory: { a: pharmacy('a') } });
  await h.context.init();
  assert.equal(typeof h.window.listeners.get('hashchange'), 'function', 'a hashchange handler is wired');

  // A pasted or bookmarked fragment: the click navigation never reloads the page, so the handler must act.
  h.context.location.hash = `#t=a:${genuine.keyId}:${token}`;
  h.window.listeners.get('hashchange')();
  await waitFor(() => h.nodes.get('tracking-status')?.textContent === 'Reçue', 'fragment tracking status');
  assert.equal(h.nodes.get('view-tracking').hidden, false);
  assert.equal(h.context.location.hash, '');
  const firstDirectoryCalls = h.requests.filter((entry) => entry.url === '/relay/v1/directory/a').length;
  assert.ok(firstDirectoryCalls >= 1, 'the fragment opened tracking instead of only changing the address bar');

  // Clicking the receipt link itself works even when the fragment is already the current one.
  const href = `https://relay.example/intake.html#t=a:${genuine.keyId}:${token}`;
  let prevented = false;
  h.nodes.get('tracking-link')._listeners.get('click')({
    currentTarget: { getAttribute: () => href },
    preventDefault: () => { prevented = true; },
  });
  await waitFor(() => h.nodes.get('tracking-status')?.textContent === 'Reçue', 'receipt tracking status');
  assert.equal(prevented, true);
  assert.ok(h.requests.filter((entry) => entry.url === '/relay/v1/directory/a').length > firstDirectoryCalls);
});

test('a missing pharmacy verification key blocks continuation without overwriting the key warning with noMatch', async () => {
  const missingKey = pharmacy('missing', null);
  const h = harness({ directory: { missing: missingKey } });
  h.context.renderPharmacy([missingKey]);
  await h.context.selectPharmacy(missingKey);

  assert.equal(h.sealed.length, 0);
  assert.equal(h.requests.length, 0);
  assert.equal(h.nodes.get('confirm-submit').disabled, true);
  assert.equal(h.nodes.get('key-error').hidden, false);
  assert.match(h.nodes.get('key-error').textContent, /empreinte réelle/);
  assert.doesNotMatch(h.nodes.get('key-error').textContent, /Aucune pharmacie trouvée/);

  await h.context.startCase();
  assert.equal(h.sealed.length, 0, 'no envelope is sealed when continuing after missing key');
  assert.equal(h.requests.length, 0);
  assert.match(h.nodes.get('key-error').textContent, /empreinte réelle/);
  assert.doesNotMatch(h.nodes.get('key-error').textContent, /Aucune pharmacie trouvée/);
});

test('loadMorePharmacies writes errors to visible #more-error, preserves choices, and clears on retry', async () => {
  let offsetCalls = 0;
  const pageOne = [pharmacy('a'), pharmacy('b')];
  const pageTwo = [pharmacy('c')];
  const h = harness({ directory: { a: pageOne[0], b: pageOne[1], c: pageTwo[0] } });
  const baseFetch = h.context.fetch;
  h.context.fetch = async (url, options) => {
    const target = String(url);
    if (target.startsWith('/relay/v1/directory?')) {
      const parsed = new URL(`https://relay.example${target}`);
      const offset = Number(parsed.searchParams.get('offset') ?? '0');
      if (offset === 0) {
        return { ok: true, status: 200, json: async () => ({ ok: true, pharmacies: pageOne, hasMore: true }) };
      }
      offsetCalls += 1;
      if (offsetCalls === 1) {
        return { ok: false, status: 503, json: async () => ({ ok: false, code: 'relay-unavailable' }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, pharmacies: pageTwo, hasMore: false }) };
    }
    return baseFetch(url, options);
  };
  await h.context.lookup();
  assert.equal(vm.runInContext('state.choices.length', h.context), 2);
  assert.equal(h.nodes.get('more-pharmacies').hidden, false);

  await h.context.loadMorePharmacies();
  assert.equal(vm.runInContext('state.choices.length', h.context), 2, 'existing results remain visible');
  assert.equal(h.nodes.get('more-pharmacies').hidden, false, 'retry button stays visible');
  assert.equal(h.nodes.get('more-error').hidden, false);
  assert.match(h.nodes.get('more-error').textContent, /temporairement indisponible/);
  assert.equal(h.nodes.get('lookup-error').hidden, true, 'hidden lookup alert stays empty/hidden');

  await h.context.loadMorePharmacies();
  assert.equal(vm.runInContext('state.choices.length', h.context), 3);
  assert.equal(h.nodes.get('more-error').hidden, true);
  assert.equal(h.nodes.get('more-error').textContent, '');
  assert.equal(h.nodes.get('more-pharmacies').hidden, true);
});
