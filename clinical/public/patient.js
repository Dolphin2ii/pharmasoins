import { CATALOG, LANGUAGES } from '/collecte/i18n.js';
import { api, byId, clear, message, node, randomId, show, store, text } from '/collecte/collecte-client.js';

let lang = 'fr';
let sessionToken = store.get('collecte:session');
let definition = null;
let answers = {};
let narrative = '';
let revision = 0;
let status = 'draft';
let saving = false;
let saveAgain = false;
let saveTimer = null;
let retryTimer = null;
let submitted = false;
let submitting = false;
let saveOperation = null;
let conflictForm = null;
let localVersion = 0;
let retryAttempts = 0;
let savePending = false;
let formFrozen = false;
// 'idle' or 'unknown': an unknown submission keeps the captured snapshot frozen and read-only.
let submitState = 'idle';
// Incremented whenever the patient session changes; stale async responses are discarded.
let sessionEpoch = 0;
// Monotonic token for submit/retry/check operations: only the newest may mutate submit state.
let submitAttempt = 0;

function beginSubmitOp() {
  submitAttempt += 1;
  return submitAttempt;
}
const MAX_SAVE_RETRIES = 5;

const p = () => CATALOG[lang].patient;

function setupLanguages() {
  const select = byId('language');
  clear(select);
  for (const code of LANGUAGES) {
    const option = node('option', '', CATALOG[code].name);
    option.value = code;
    select.append(option);
  }
  const stored = store.get('collecte:patient-lang');
  lang = LANGUAGES.includes(stored) ? stored : 'fr';
  select.value = lang;
  select.addEventListener('change', () => {
    lang = select.value;
    store.set('collecte:patient-lang', lang);
    applyLanguage();
    renderQuestions();
  });
}

const mismatchText = {
  fr: { title: 'Signaler une erreur d’identité', help: 'Aucun nom ni renseignement clinique n’est affiché ici. Le signalement est transmis au personnel pour ce test.', label: 'Note (facultative, 500 caractères)', send: 'Envoyer le signalement', sent: 'Signalement transmis au personnel.' },
  en: { title: 'Report an identity error', help: 'No name or clinical information is shown here. The report is sent to staff for this test.', label: 'Note (optional, 500 characters)', send: 'Send the report', sent: 'Report sent to staff.' },
};

function applyLanguage() {
  document.documentElement.lang = lang;
  const patient = p();
  text('banner', CATALOG[lang].banner);
  text('patient-title', patient.formTitle);
  text('notice', patient.notice);
  text('language-label', patient.languageLabel);
  text('form-title', patient.formTitle);
  text('narrative-label', patient.narrativeLabel);
  text('narrative-help', patient.narrativeHelp);
  text('narrative-note', patient.narrativeUnavailable);
  text('conflict-title', patient.conflictTitle);
  text('conflict-message', patient.conflict);
  text('conflict-reload', patient.reloadServer);
  text('conflict-keep', patient.keepMine);
  text('submit', patient.submit);
  text('end-session', patient.end);
  text('end-after', patient.end);
  text('done-title', patient.submitted);
  text('thanks', patient.thanks);
  text('submit-pending-title', patient.submitPendingTitle);
  text('submit-pending-note', patient.submitPendingNote);
  text('submit-retry', patient.retrySubmit);
  text('submit-reconcile', patient.reconcileSubmit);
  text('translation-note', CATALOG[lang].review === 'authored' ? '' : patient.translationNote);
  const mismatch = mismatchText[lang] ?? mismatchText.en;
  text('mismatch-title', mismatch.title);
  text('mismatch-help', mismatch.help);
  text('mismatch-label', mismatch.label);
  text('mismatch-send', mismatch.send);
  updateCount();
}

function codeLabel(question, code) {
  if (p().states[code]) return p().states[code];
  return CATALOG[lang].questions[question.id]?.options?.[code] ?? code;
}

function renderQuestions() {
  const container = byId('questions');
  if (!definition) return;
  clear(container);
  for (const question of definition.questions) {
    if (question.followupOf && answers[question.followupOf] !== question.when) continue;
    const fieldset = node('fieldset');
    fieldset.id = `field-${question.id}`;
    const legend = node('legend', '', CATALOG[lang].questions[question.id]?.question ?? question.id);
    fieldset.append(legend);
    const name = `q-${question.id}`;
    const entries = [...question.codes.map((code) => [code, codeLabel(question, code)]), ['unknown', p().states.unknown], ['refused', p().states.refused], ['', p().states.unanswered]];
    for (const [code, label] of entries) {
      const row = node('div', 'option');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.id = `${name}-${code || 'unanswered'}`;
      input.value = code;
      input.checked = (answers[question.id] ?? '') === code;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        if (code === '') delete answers[question.id];
        else answers[question.id] = code;
        if (question.id === 'treatments' && code !== 'change') delete answers.change;
        if (question.id === 'treatments') renderQuestions();
        localVersion += 1;
        saveOperation = null;
        scheduleSave();
      });
      const labelElement = node('label', '', label);
      labelElement.htmlFor = input.id;
      row.append(input, labelElement);
      fieldset.append(row);
    }
    container.append(fieldset);
  }
}

function updateCount() {
  const value = byId('narrative')?.value ?? '';
  text('narrative-count', `${value.length} / 1500`);
}

function updateSubmit() {
  const button = byId('submit');
  if (button) button.disabled = formFrozen || submitted || saving || submitting || savePending || Boolean(conflictForm);
}

function hideConflict() {
  conflictForm = null;
  show(byId('conflict'), false);
  updateSubmit();
}

function showConflict() {
  saveAgain = false;
  show(byId('conflict'), true);
  text('save-state', '');
  updateSubmit();
}

function setFormFrozen(frozen) {
  formFrozen = frozen;
  const form = byId('patient-form');
  if (form) {
    form.setAttribute('aria-busy', String(frozen));
    for (const element of form.querySelectorAll('input, textarea, select, button')) element.disabled = frozen;
  }
  for (const id of ['language', 'mismatch-note', 'mismatch-send', 'conflict-reload', 'conflict-keep']) {
    const element = byId(id);
    if (element) element.disabled = frozen;
  }
  if (frozen) {
    const submit = byId('submit');
    if (submit) submit.disabled = true;
  } else {
    updateSubmit();
  }
}

function applyForm(form, def) {
  const localAnswers = { ...answers };
  const localNarrative = narrative;
  const incomingRevision = Number.isInteger(form.revision) ? form.revision : 0;
  if (incomingRevision < revision) return false; // stale snapshot must never regress local revision
  if (def) definition = def;
  answers = { ...(form.answers ?? {}) };
  narrative = form.narrative ?? '';
  revision = incomingRevision;
  status = form.status ?? 'draft';
  saveOperation = null;
  localVersion = 0;
  retryAttempts = 0;
  savePending = false;
  conflictForm = null;
  show(byId('conflict'), false);
  byId('narrative').value = narrative;
  updateCount();
  renderQuestions();
  // A resumed submitted form is an immutable server snapshot; never show it as an editable draft.
  if (status === 'submitted') {
    showSubmitted(form, localAnswers, localNarrative);
    return true;
  }
  show(byId('patient-form'), true);
  show(byId('done'), false);
  show(byId('submit-pending'), false);
  show(byId('mismatch-section'), true);
  submitted = false;
  setFormFrozen(false);
  updateSubmit();
  return true;
}
function scheduleSave() {
  if (submitted || !sessionToken || conflictForm || submitting || submitState !== 'idle') return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void save(); }, 700);
}

async function save() {
  if (submitted || !sessionToken || conflictForm || submitting || submitState !== 'idle') return;
  if (saving) { saveAgain = true; return; }
  const epoch = sessionEpoch;
  clearTimeout(retryTimer);
  retryTimer = null;
  if (!saveOperation) { saveOperation = randomId(); retryAttempts = 0; }
  const operation = saveOperation;
  const version = localVersion;
  saving = true;
  updateSubmit();
  text('save-state', p().saving);
  const result = await api('/collecte/api/pad/save', {
    method: 'POST',
    body: { sessionToken, revision, answers, narrative, operationId: operation },
  });
  if (epoch !== sessionEpoch) { saving = false; return; }
  // The save stays unresolved through reconciliation. No new save or submit can start until the
  // old response has either committed, scheduled a bounded retry, or produced an explicit conflict.
  if (result.ok) {
    if (Number.isInteger(result.revision)) revision = Math.max(revision, result.revision);
    saveOperation = null;
    retryAttempts = 0;
    savePending = false;
    // The draft text is now persisted, so no unresolved submission snapshot remains.
    if (readPendingSubmit()) clearPendingSubmit();
    hideConflict();
    text('save-state', p().saved);
  } else if (result.code === 'revision-conflict' || result.code === 'operation-conflict' || result.code === 'operation-already-used') {
    savePending = false;
    await openConflict();
  } else if (result.code === 'session-unavailable') {
    savePending = false;
    failSession(p().expired);
  } else if (result.code === 'already-submitted') {
    savePending = false;
    await handleAlreadySubmitted(localPendingFallback(), beginSubmitOp());
  } else if (result.code === 'network') {
    text('save-state', p().saveError);
    await reconcileLostSave(operation, version);
  } else {
    savePending = false;
    text('save-state', p().saveError);
  }
  saving = false;
  updateSubmit();
  if (saveAgain && !conflictForm && !submitted && !savePending) { saveAgain = false; await save(); }
}

// A lost response may still have committed. Reconcile without replacing newer local edits; the
// same operation id makes the retry idempotent when no newer edit exists.
async function reconcileLostSave(operation, version) {
  const epoch = sessionEpoch;
  const current = await api('/collecte/api/pad/form', { method: 'POST', body: { sessionToken } });
  if (epoch !== sessionEpoch) return;
  if (!current.ok) {
    if (localVersion !== version) { saveOperation = null; savePending = false; scheduleSave(); return; }
    savePending = true;
    scheduleExactRetry(operation, version, 'unknown');
    return;
  }
  installDefinition(current.definition);
  if (current.form.status === 'submitted') { savePending = false; return handleAlreadySubmitted(localPendingFallback(), beginSubmitOp()); }
  if (current.form.lastSaveId === operation) {
    revision = Math.max(revision, current.form.revision);
    saveOperation = null;
    retryAttempts = 0;
    savePending = false;
    if (localVersion === version) text('save-state', p().saved);
    else scheduleSave();
    return;
  }
  if (current.form.revision === revision && current.form.status === 'draft') {
    if (localVersion !== version) { saveOperation = null; savePending = false; scheduleSave(); return; }
    // Proven not committed: the server is still at our original revision.
    savePending = true;
    scheduleExactRetry(operation, version, 'not-committed');
    return;
  }
  if (current.form.revision > revision) {
    savePending = false;
    conflictForm = current.form;
    showConflict();
  }
}

function scheduleExactRetry(operation, version, state) {
  if (retryAttempts >= MAX_SAVE_RETRIES) {
    savePending = false;
    text('save-state', p().saveError);
    updateSubmit();
    return;
  }
  retryAttempts += 1;
  const delay = Math.min(5000, 400 * (2 ** (retryAttempts - 1)));
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (saveOperation === operation && localVersion === version && !submitted && !conflictForm) void save();
  }, delay);
  if (state === 'not-committed') text('save-state', p().saving);
}

async function openConflict() {
  const epoch = sessionEpoch;
  const current = await api('/collecte/api/pad/form', { method: 'POST', body: { sessionToken } });
  if (epoch !== sessionEpoch) return;
  if (!current.ok) {
    if (current.code === 'session-unavailable') return failSession(p().expired);
    text('save-state', p().saveError);
    return;
  }
  installDefinition(current.definition);
  if (current.form.status === 'submitted') { savePending = false; return handleAlreadySubmitted(localPendingFallback(), beginSubmitOp()); }
  if (current.form.revision < revision) return text('save-state', p().saveError);
  conflictForm = current.form;
  showConflict();
}

function reloadServer() {
  if (!conflictForm) return;
  clearPendingSubmit();
  const form = conflictForm;
  if (!applyForm(form)) return text('save-state', p().saveError);
  text('save-state', '');
}

function keepMine() {
  if (!conflictForm) return;
  revision = Math.max(revision, conflictForm.revision);
  hideConflict();
  saveOperation = null;
  retryAttempts = 0;
  void save();
}

function describeAnswers(answersSnapshot, narrativeSnapshot) {
  const wrapper = document.createDocumentFragment();
  const list = node('dl', 'summary-list');
  for (const question of definition?.questions ?? []) {
    const code = answersSnapshot[question.id];
    if (code === undefined) continue;
    list.append(node('dt', '', CATALOG[lang].questions[question.id]?.question ?? question.id));
    list.append(node('dd', '', codeLabel(question, code)));
  }
  if (list.childNodes.length) wrapper.append(list);
  if (narrativeSnapshot) wrapper.append(node('p', 'small', narrativeSnapshot));
  return wrapper;
}

function localPendingFallback() {
  return {
    id: store.get('collecte:submission') || randomId(),
    revision, answers: { ...answers }, narrative, sessionToken,
  };
}

function readPendingSubmit() {
  try { return JSON.parse(store.get('collecte:pending-submit') || 'null'); } catch { return null; }
}

// A pending submission belongs to the opaque session token that captured it. A different session
// (new link, replacement, copied tab) must never replay another patient's captured payload.
function usablePending() {
  const pending = readPendingSubmit();
  if (!pending) return null;
  if (!sessionToken || typeof pending.sessionToken !== 'string' || pending.sessionToken !== sessionToken) {
    clearPendingSubmit();
    return null;
  }
  return pending;
}

function storePendingSubmit(pending) {
  if (!pending?.sessionToken || pending.sessionToken !== sessionToken) return;
  store.set('collecte:pending-submit', JSON.stringify(pending));
  store.set('collecte:submission', pending.id);
}

function clearPendingSubmit() {
  submitState = 'idle';
  store.remove('collecte:pending-submit');
  store.remove('collecte:submission');
}

// Restore the bound local snapshot (the text the patient actually typed) before reconciling, so a
// reload cannot silently replace it with an older server draft.
function restorePendingSnapshot(pending) {
  answers = { ...pending.answers };
  narrative = pending.narrative;
  revision = Math.max(revision, pending.revision);
  const field = byId('narrative');
  if (field) field.value = narrative;
  updateCount();
  renderQuestions();
  setFormFrozen(true);
}

// A form read can arrive with the definition the page never had (failed boot recovery). Install it
// and rebuild the controls from the preserved answers before any unlock or completion render.
function installDefinition(def) {
  if (!def) return;
  definition = def;
  renderQuestions();
  if (formFrozen) setFormFrozen(true);
  updateSubmit();
}

// Boot could not reach the server: show the bound snapshot frozen, with retry/check still offered.
function showBoundPending(pending) {
  answers = { ...pending.answers };
  narrative = pending.narrative;
  revision = Math.max(revision, pending.revision);
  const field = byId('narrative');
  if (field) field.value = narrative;
  updateCount();
  renderQuestions();
  show(byId('patient-form'), true);
  show(byId('done'), false);
  show(byId('mismatch-section'), false);
  message('error', '');
  enterSubmitUnknown(pending);
}

// The submitted form is immutable on the server. Show exactly what the server holds; when the local
// draft differs, keep it visible and say the local answers did not replace the stored version.
function showSubmitted(form, localAnswers = answers, localNarrative = narrative) {
  localAnswers = { ...localAnswers };
  localNarrative = localNarrative ?? '';
  const serverAnswers = { ...(form.answers ?? {}) };
  const serverNarrative = form.narrative ?? '';
  const differs = JSON.stringify(serverAnswers) !== JSON.stringify(localAnswers) || serverNarrative !== localNarrative;
  submitted = true;
  status = 'submitted';
  submitting = false;
  savePending = false;
  clearPendingSubmit();
  setFormFrozen(false);
  clearTimeout(saveTimer);
  clearTimeout(retryTimer);
  retryTimer = null;
  saveOperation = null;
  retryAttempts = 0;
  conflictForm = null;
  answers = serverAnswers;
  narrative = serverNarrative;
  if (Number.isInteger(form.revision)) revision = Math.max(revision, form.revision);
  const summary = byId('submitted-summary');
  if (summary) {
    clear(summary);
    summary.append(node('h3', '', p().submittedSummary), describeAnswers(serverAnswers, serverNarrative));
  }
  const local = byId('submitted-local');
  if (local) {
    clear(local);
    if (differs) local.append(node('p', 'small muted', p().serverSnapshot), describeAnswers(localAnswers, localNarrative));
  }
  show(byId('submit-pending'), false);
  show(byId('patient-form'), false);
  show(byId('done'), true);
  show(byId('mismatch-section'), false);
  show(byId('conflict'), false);
  message('error', '');
  text('save-state', '');
  updateSubmit();
}

// A lost submit response is ambiguous: the snapshot may already be committed. Keep it frozen and
// read-only until the server state is known; retry reuses the same submission id, which is idempotent.
function enterSubmitUnknown(pending, messageText = p().submitUnknown) {
  submitState = 'unknown';
  if (pending?.id) storePendingSubmit(pending);
  submitting = false;
  setFormFrozen(true);
  show(byId('submit-pending'), true);
  text('submit-pending-message', messageText);
  text('save-state', '');
  updateSubmit();
}

function resolveSubmit(pending, form) {
  if (form.status === 'submitted') {
    showSubmitted(form);
    return 'submitted';
  }
  const serverRevision = Number.isInteger(form.revision) ? form.revision : 0;
  if (serverRevision < pending.revision) {
    enterSubmitUnknown(pending);
    return 'unknown';
  }
  // Resolved: no longer an ambiguous in-flight state, but the snapshot stays until persisted.
  submitState = 'idle';
  setFormFrozen(false);
  show(byId('submit-pending'), false);
  if (serverRevision > pending.revision) {
    // The server draft moved past the captured revision: our snapshot provably did not commit.
    conflictForm = form;
    showConflict();
    return 'conflict';
  }
  // Known uncommitted: the server is still at the captured revision. Keep the bound snapshot until
  // the text is persisted (next save or a successful submit), so a reload restores it.
  updateSubmit();
  message('error', p().saveError, true);
  return 'not-committed';
}

async function reconcileSubmit(pending, attempt) {
  const epoch = sessionEpoch;
  const current = await api('/collecte/api/pad/form', { method: 'POST', body: { sessionToken } });
  if (epoch !== sessionEpoch || attempt !== submitAttempt) return 'stale';
  if (!current.ok) {
    if (current.code === 'session-unavailable') { clearPendingSubmit(); return failSession(p().expired); }
    enterSubmitUnknown(pending);
    return 'unknown';
  }
  installDefinition(current.definition);
  return resolveSubmit(pending, current.form);
}

async function handleAlreadySubmitted(pending, attempt) {
  const epoch = sessionEpoch;
  const current = await api('/collecte/api/pad/form', { method: 'POST', body: { sessionToken } });
  if (epoch !== sessionEpoch || attempt !== submitAttempt) return;
  if (!current.ok) {
    if (current.code === 'session-unavailable') { clearPendingSubmit(); return failSession(p().expired); }
    // The server refused the write because a submitted snapshot exists, but we cannot read it yet.
    enterSubmitUnknown(pending);
    return;
  }
  installDefinition(current.definition);
  if (current.form.status === 'submitted') return showSubmitted(current.form);
  return resolveSubmit(pending, current.form);
}

function failSession(messageText) {
  sessionEpoch += 1;
  clearPendingSubmit();
  clearTimeout(saveTimer);
  clearTimeout(retryTimer);
  retryTimer = null;
  retryAttempts = 0;
  submitting = false;
  setFormFrozen(false);
  conflictForm = null;
  show(byId('conflict'), false);
  show(byId('submit-pending'), false);
  show(byId('patient-form'), false);
  show(byId('done'), false);
  show(byId('mismatch-section'), false);
  message('error', messageText, true);
  updateSubmit();
}

// A confirmed submission is rendered from the stored form, not from the request payload.
async function finishCommittedSubmit(pending, attempt) {
  const epoch = sessionEpoch;
  const current = await api('/collecte/api/pad/form', { method: 'POST', body: { sessionToken } });
  if (epoch !== sessionEpoch || attempt !== submitAttempt) return;
  if (current.ok && current.form.status === 'submitted') {
    installDefinition(current.definition);
    if (Number.isInteger(current.form.revision)) revision = Math.max(revision, current.form.revision);
    return showSubmitted(current.form);
  }
  if (current.code === 'session-unavailable') { clearPendingSubmit(); return failSession(p().expired); }
  // Accepted but the stored snapshot cannot be read back yet: stay explicitly read-only.
  enterSubmitUnknown(pending);
}

async function submit(event) {
  event.preventDefault();
  if (submitted || submitting || submitState !== 'idle') return;
  if (conflictForm) return message('error', p().conflict, true);
  if (saving || savePending) return message('error', p().saving, true);
  clearTimeout(saveTimer);
  clearTimeout(retryTimer);
  retryTimer = null;
  saveOperation = null;
  retryAttempts = 0;
  savePending = false;
  submitting = true;
  const pending = localPendingFallback();
  const attempt = beginSubmitOp();
  const epoch = sessionEpoch;
  storePendingSubmit(pending);
  setFormFrozen(true);
  updateSubmit();
  text('save-state', p().submitting);
  message('error', '');
  const result = await api('/collecte/api/pad/submit', {
    method: 'POST',
    body: { sessionToken, revision: pending.revision, answers: pending.answers, narrative: pending.narrative, submissionId: pending.id },
  });
  if (epoch !== sessionEpoch) { submitting = false; return; }
  submitting = false;
  if (result.ok) {
    if (Number.isInteger(result.revision)) revision = Math.max(revision, result.revision);
    return finishCommittedSubmit(pending, attempt);
  }
  if (result.code === 'already-submitted' || result.code === 'submission-conflict') {
    return handleAlreadySubmitted(pending, attempt);
  }
  if (result.code === 'network') {
    // The response is lost: show the explicit pending state before reconciling.
    enterSubmitUnknown(pending);
    return reconcileSubmit(pending, attempt);
  }
  if (result.code === 'revision-conflict') {
    setFormFrozen(false);
    updateSubmit();
    return openConflict();
  }
  if (result.code === 'session-unavailable') { clearPendingSubmit(); return failSession(p().expired); }
  // A handled refusal proves the snapshot did not commit.
  clearPendingSubmit();
  setFormFrozen(false);
  updateSubmit();
  message('error', p().saveError, true);
}

async function retrySubmission() {
  const pending = usablePending();
  if (!pending || submitting || !sessionToken) return;
  const attempt = beginSubmitOp();
  const epoch = sessionEpoch;
  submitting = true;
  message('error', '');
  text('submit-pending-message', p().saving);
  const result = await api('/collecte/api/pad/submit', {
    method: 'POST',
    body: { sessionToken, revision: pending.revision, answers: pending.answers, narrative: pending.narrative, submissionId: pending.id },
  });
  if (epoch !== sessionEpoch) { submitting = false; return; }
  submitting = false;
  if (result.ok) {
    if (Number.isInteger(result.revision)) revision = Math.max(revision, result.revision);
    return finishCommittedSubmit(pending, attempt);
  }
  if (result.code === 'already-submitted' || result.code === 'submission-conflict') {
    return handleAlreadySubmitted(pending, attempt);
  }
  if (result.code === 'network') {
    // The response is lost: show the explicit pending state before reconciling.
    enterSubmitUnknown(pending);
    return reconcileSubmit(pending, attempt);
  }
  if (result.code === 'revision-conflict') {
    setFormFrozen(false);
    return openConflict();
  }
  if (result.code === 'session-unavailable') { clearPendingSubmit(); return failSession(p().expired); }
  clearPendingSubmit();
  setFormFrozen(false);
  updateSubmit();
  message('error', p().saveError, true);
}

async function reconcileSubmission() {
  const pending = usablePending();
  if (!pending || submitting || !sessionToken) return;
  const attempt = beginSubmitOp();
  text('submit-pending-message', p().saving);
  await reconcileSubmit(pending, attempt);
}

async function endSession() {
  if (!sessionToken || submitting || submitState !== 'idle') return;
  const epoch = sessionEpoch;
  clearTimeout(saveTimer);
  clearTimeout(retryTimer);
  const result = await api('/collecte/api/pad/end', { method: 'POST', body: { sessionToken } });
  if (epoch !== sessionEpoch) return;
  if (!result.ok && result.code !== 'session-unavailable') return message('error', p().saveError, true);
  sessionEpoch += 1;
  store.remove('collecte:session');
  clearPendingSubmit();
  sessionToken = null;
  conflictForm = null;
  show(byId('conflict'), false);
  show(byId('submit-pending'), false);
  show(byId('patient-form'), false);
  show(byId('done'), false);
  show(byId('mismatch-section'), false);
  message('error', p().ended, false);
  text('end-state', p().ended);
}

async function sendMismatch() {
  if (!sessionToken || submitting) return;
  const note = byId('mismatch-note').value.trim();
  if (!note) return;
  const epoch = sessionEpoch;
  const result = await api('/collecte/api/pad/mismatch', { method: 'POST', body: { sessionToken, note } });
  if (epoch !== sessionEpoch) return;
  if (!result.ok) return message('mismatch-message', result.code === 'network' ? p().saveError : p().saveError, true);
  byId('mismatch-note').value = '';
  message('mismatch-message', (mismatchText[lang] ?? mismatchText.en).sent);
}

async function boot() {
  setupLanguages();
  applyLanguage();
  text('narrative-help', p().narrativeHelp);
  byId('narrative').addEventListener('input', () => {
    narrative = byId('narrative').value;
    updateCount();
    localVersion += 1;
    saveOperation = null;
    scheduleSave();
  });
  byId('patient-form').addEventListener('submit', submit);
  byId('end-session').addEventListener('click', endSession);
  byId('end-after').addEventListener('click', endSession);
  byId('mismatch-send').addEventListener('click', sendMismatch);
  byId('conflict-reload').addEventListener('click', reloadServer);
  byId('conflict-keep').addEventListener('click', keepMine);
  byId('submit-retry').addEventListener('click', retrySubmission);
  byId('submit-reconcile').addEventListener('click', reconcileSubmission);

  const hash = location.hash.slice(1);
  if (hash.startsWith('s=') && hash.length === 45) {
    sessionToken = hash.slice(2);
    store.set('collecte:session', sessionToken);
    history.replaceState(null, '', location.pathname);
  } else if (/^[A-Za-z0-9_-]{43}$/.test(hash)) {
    const result = await api('/collecte/api/pad/redeem', { method: 'POST', body: { token: hash } });
    history.replaceState(null, '', location.pathname);
    if (!result.ok) return failSession(p().invalidLink);
    sessionToken = result.sessionToken;
    store.set('collecte:session', sessionToken);
  }

  sessionEpoch += 1;
  const epoch = sessionEpoch;
  if (!sessionToken) return failSession(p().invalidLink);
  const resumed = await api('/collecte/api/pad/form', { method: 'POST', body: { sessionToken } });
  if (epoch !== sessionEpoch) return;
  if (!resumed.ok) {
    if (resumed.code === 'session-unavailable') {
      store.remove('collecte:session');
      return failSession(p().expired);
    }
    // A network/5xx failure proves nothing about the session. Keep the bound snapshot read-only so
    // the typed text and the stored submission id survive until the server can be reached.
    const bound = usablePending();
    if (bound) return showBoundPending(bound);
    return failSession(p().invalidLink);
  }
  // A pending submission belongs to its originating opaque session; anything else is discarded so
  // one patient's captured payload can never be replayed into another session.
  const pending = usablePending();
  if (pending) {
    answers = { ...pending.answers };
    narrative = pending.narrative;
    revision = Math.max(revision, pending.revision);
  }
  applyForm(resumed.form, resumed.definition);
  if (pending && resumed.form.status !== 'submitted') {
    // Restore the patient's own text first, then resolve the ambiguous outcome before edits.
    restorePendingSnapshot(pending);
    await reconcileSubmit(pending, beginSubmitOp());
  }
}

boot();
