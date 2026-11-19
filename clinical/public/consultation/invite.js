// QR patient form: one staff-created case, form-only, no account, no dossier, no history. The same
// page serves a counter `consultation` and a technician-assisted `new-rx`; the case kind decides the
// questions, the stages and the labels, never the header. The invitation token is read from the URL
// fragment, redeemed once, then removed from the address bar; never stored, logged or referred.
import { CATALOG, LOCALES } from '/consultation/i18n.js';
import { DEFINITION } from '/consultation/definition.js';
import { deriveRamq } from '/consultation/ramq.js';

const byId = (id) => document.getElementById(id);
const text = (id, value) => { const el = byId(id); if (el) el.textContent = value; };
const show = (id, visible) => byId(id)?.classList.toggle('hidden', !visible);
const setState = (value, kind = '') => {
  const el = byId('message');
  el.textContent = value || '';
  el.classList.toggle('error', kind === 'error');
  el.classList.toggle('ok', kind === 'ok');
};

const NEW_RX_QUESTIONS = DEFINITION.newRx?.questions ?? [];
const CONSULTATION_QUESTIONS = DEFINITION.questions ?? [];
const NEW_RX_BY_ID = new Map(NEW_RX_QUESTIONS.map((question) => [question.id, question]));
const CONSULTATION_BY_ID = new Map(CONSULTATION_QUESTIONS.map((question) => [question.id, question]));
const NEW_RX_STAGE_ONE = new Set(['reason', 'medication', 'newPatient', 'context']);
const NEW_RX_DETAIL_PARENT = new Map([
  ['pregnancyDue', ['pregnancy', ['yes']]],
  ['smokingAmount', ['smoking', ['current']]],
  ['allergyDetails', ['allergies', ['yes']]],
  ['otherPharmacyDetails', ['otherPharmacy', ['yes']]],
  ['medsChangedDetails', ['medsChanged', ['yes']]],
  ['symptomDetails', ['symptoms', ['yes']]],
  ['otcDetails', ['otc', ['yes']]],
  ['missedDetails', ['adherence', ['sometimes-missed', 'often-missed']]],
]);
// The counter consultation form is patient-tailored: reason and timeline first, then the symptom
// description and what has been tried, then identity, review and the explicit retention consent.
const CONSULTATION_STAGE_ONE = ['reason', 'forSelf', 'onset', 'course', 'alreadyConsulted', 'familyDoctorAware', 'product'];
const CONSULTATION_STAGE_TWO = [
  'location', 'quality', 'intensity', 'onsetCircumstances', 'aggravating', 'relieving', 'associated',
  'labs', 'tried', 'preferences', 'clsc', 'support', 'other',
];
const IDENTITY_IDS = ['fullName', 'dateOfBirth', 'ramq', 'sex', 'phone'];

let lang = 'fr';
let csrf = '';
let caseData = null;
let kind = 'new-rx';
let answers = {};
let privateAnswers = {};
let revision = 0;
let stage = 1;
let busy = false;
let submitId = null;
let sessionReady = false;
let dirty = false;
// A revision conflict keeps the local unsent values and the last authorized server snapshot; the
// patient chooses explicitly which one to apply. Nothing is auto-resubmitted.
let conflict = null;

const c = () => CATALOG[lang];
const isConsultation = () => kind === 'consultation';
const questions = () => (isConsultation() ? CONSULTATION_QUESTIONS : NEW_RX_QUESTIONS);
const byIdQuestion = (id) => (isConsultation() ? CONSULTATION_BY_ID.get(id) : NEW_RX_BY_ID.get(id));
const consentCopy = () => c().patientConsultation ?? CATALOG.fr.patientConsultation;

function questionLabel(id) {
  return isConsultation()
    ? (c().questions?.[id]?.q ?? id)
    : (c().newRxQuestions?.[id] ?? id);
}

function answerLabel(id, value) {
  if (isConsultation()) return c().enum?.[id]?.[value] ?? String(value);
  return c().newRxEnum?.[value] ?? String(value);
}

function detailActive(id) {
  if (isConsultation()) return true;
  const rule = NEW_RX_DETAIL_PARENT.get(id);
  if (!rule) return true;
  return rule[1].includes(answers[rule[0]]);
}

function field(question) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const label = document.createElement('label');
  label.htmlFor = `q-${question.id}`;
  label.textContent = questionLabel(question.id);
  const hint = isConsultation() ? c().questions?.[question.id]?.hint : '';
  if (hint) {
    const note = document.createElement('span');
    note.className = 'muted small';
    note.textContent = ` ${hint}`;
    label.append(note);
  }
  wrap.append(label);
  if (question.kind === 'enum') {
    const select = document.createElement('select');
    select.id = `q-${question.id}`;
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '—';
    select.append(empty);
    for (const option of question.values) {
      const element = document.createElement('option');
      element.value = option;
      element.textContent = answerLabel(question.id, option);
      select.append(element);
    }
    select.value = typeof answers[question.id] === 'string' ? answers[question.id] : '';
    select.addEventListener('change', () => {
      answers[question.id] = select.value;
      dirty = true;
      syncDetails();
    });
    wrap.append(select);
  } else {
    const input = document.createElement('input');
    input.id = `q-${question.id}`;
    input.type = question.kind === 'number' ? 'number' : 'text';
    if (question.kind === 'number') { input.min = '0'; input.step = '1'; } else input.maxLength = question.max ?? 1000;
    input.value = answers[question.id] ?? '';
    input.addEventListener('input', () => {
      dirty = true;
      answers[question.id] = question.kind === 'number'
        ? (input.value === '' ? undefined : Number(input.value)) : input.value;
    });
    wrap.append(input);
  }
  return wrap;
}

function detailWrap(questionId) {
  const wrap = field(byIdQuestion(questionId));
  wrap.dataset.detail = questionId;
  return wrap;
}

function syncDetails() {
  if (isConsultation()) return;
  for (const id of NEW_RX_DETAIL_PARENT.keys()) {
    const wrapper = document.querySelector(`[data-detail="${id}"]`);
    if (wrapper) show(wrapper.id, detailActive(id));
  }
}

function group(legend, ids) {
  const fieldset = document.createElement('fieldset');
  const caption = document.createElement('legend');
  caption.textContent = legend;
  fieldset.append(caption);
  for (const id of ids) {
    if (!byIdQuestion(id)) continue;
    fieldset.append(NEW_RX_DETAIL_PARENT.has(id) && !isConsultation() ? detailWrap(id) : field(byIdQuestion(id)));
  }
  return fieldset;
}

function renderProgress() {
  const list = byId('progress');
  list.replaceChildren();
  [c().steps.reason, c().steps.details, c().steps.review].forEach((name, index) => {
    const item = document.createElement('li');
    item.textContent = `${index + 1}. ${name}`;
    if (index + 1 === stage) item.setAttribute('aria-current', 'step');
    list.append(item);
  });
}

// Format the RAMQ in place and prefill the birth date/sex only when one century is plausible. An
// ambiguous number offers two explicit dates; nothing is guessed and every derived value stays editable.
function attachInviteRamqAssist() {
  const ramq = byId('p-ramq');
  const dob = byId('p-dateOfBirth');
  const sex = byId('p-sex');
  if (!ramq) return;
  const wrap = ramq.closest?.('.field') ?? null;
  const hint = document.createElement('span');
  hint.className = 'muted small';
  const choices = document.createElement('div');
  choices.className = 'row';
  wrap?.append(hint, choices);
  const fill = (derived, value) => {
    if (dob) { dob.value = value; privateAnswers.dateOfBirth = value; }
    if (sex) { sex.value = derived.sex; privateAnswers.sex = derived.sex; }
    dirty = true;
    choices.replaceChildren();
    hint.textContent = `${derived.formatted} · ${value}`;
  };
  const refresh = () => {
    const derived = deriveRamq(ramq.value);
    choices.replaceChildren();
    if (!derived.ok) { hint.textContent = ''; return; }
    ramq.value = derived.formatted;
    if (derived.dob) { fill(derived, derived.dob); return; }
    if (!derived.ambiguous) return;
    for (const value of derived.centuryCandidates) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = value;
      button.addEventListener('click', () => fill(derived, value));
      choices.append(button);
    }
    hint.textContent = `${derived.formatted} · ?`;
  };
  ramq.addEventListener('input', refresh);
  if (ramq.value) refresh();
}

function identityFields() {
  const identity = document.createElement('details');
  identity.className = 'optional-details';
  if (isConsultation()) identity.open = true;
  const summary = document.createElement('summary');
  summary.textContent = isConsultation() ? consentCopy().identityTitle : c().privateLabels.identity;
  identity.append(summary);
  const grid = document.createElement('div');
  grid.className = 'two-columns';
  for (const id of IDENTITY_IDS) {
    const definition = DEFINITION.privateFields[id];
    if (!definition) continue;
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const label = document.createElement('label');
    label.htmlFor = `p-${id}`;
    label.textContent = `${c().privateLabels[id] ?? id}${isConsultation() && id === 'fullName' ? ' *' : ''}`;
    const input = definition.kind === 'enum' ? document.createElement('select') : document.createElement('input');
    input.id = `p-${id}`;
    if (definition.kind === 'enum') {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = '—';
      input.append(empty);
      for (const value of definition.values ?? []) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = answerLabel(id, value);
        input.append(option);
      }
      input.value = privateAnswers[id] ?? '';
    } else {
      input.type = 'text';
      input.maxLength = definition.max ?? 120;
      input.value = privateAnswers[id] ?? '';
    }
    const capture = () => {
      privateAnswers[id] = input.value || undefined;
      dirty = true;
      if (id === 'fullName') text('identity-required', isConsultation() && !input.value.trim()
        ? consentCopy().identityRequired : '');
    };
    input.addEventListener('input', capture);
    input.addEventListener('change', capture);
    wrap.append(label, input);
    grid.append(wrap);
  }
  identity.append(grid);
  attachInviteRamqAssist();
  const required = document.createElement('p');
  required.className = 'status error';
  required.id = 'identity-required';
  if (isConsultation() && !privateAnswers.fullName) required.textContent = consentCopy().identityRequired;
  identity.append(required);
  return identity;
}

function consentBlock() {
  const box = document.createElement('div');
  box.className = 'consent-block';
  const title = document.createElement('h4');
  title.textContent = consentCopy().consentTitle;
  const note = document.createElement('p');
  note.className = 'muted small';
  note.textContent = consentCopy().consentNote;
  box.append(title, note);
  if (isConsultation()) {
    const label = document.createElement('label');
    label.className = 'inline-check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'consent-record';
    input.checked = false;
    const span = document.createElement('span');
    span.textContent = consentCopy().consentRecord;
    label.append(input, span);
    box.append(label);
  }
  return box;
}

function renderStage() {
  renderProgress();
  text('stage-title', stage === 1 ? c().steps.reason : stage === 2 ? c().steps.details : c().steps.review);
  show('stage-review', stage === 3);
  show('back', stage > 1);
  show('next', stage < 3);
  show('submit', stage === 3);
  show('save', stage < 3);
  const host = byId('stage-fields');
  host.replaceChildren();
  if (stage === 1) {
    if (isConsultation()) {
      host.append(group(questionLabel('reason'), CONSULTATION_STAGE_ONE));
    } else {
      host.append(group(c().newRxQuestions.reason, ['reason', 'medication', 'newPatient', 'context']));
    }
  } else if (stage === 2) {
    if (isConsultation()) {
      host.append(group(questionLabel('location'), CONSULTATION_STAGE_TWO.slice(0, 8)));
      host.append(group(questionLabel('tried'), CONSULTATION_STAGE_TWO.slice(8)));
    } else {
      const groups = [
        ['pregnancy', 'breastfeeding', 'smoking', 'pregnancyDue', 'smokingAmount'],
        ['allergies', 'allergyDetails'],
        ['brandOnly', 'insuranceChange', 'otherPharmacy', 'otherPharmacyDetails'],
        ['medsChanged', 'medsChangedDetails'],
        ['symptoms', 'symptomDetails'],
        ['otc', 'otcDetails'],
        ['adherence', 'missedDetails'],
        ['weightKg', 'heightCm', 'other'],
      ];
      for (const ids of groups) host.append(group(c().newRxQuestions[ids[0]], ids));
    }
  } else {
    const list = byId('review-list');
    list.replaceChildren();
    for (const question of questions()) {
      if (!detailActive(question.id)) continue;
      const value = answers[question.id];
      if (value === undefined || value === '') continue;
      const dt = document.createElement('dt');
      dt.textContent = questionLabel(question.id);
      const dd = document.createElement('dd');
      dd.textContent = question.kind === 'enum' ? answerLabel(question.id, value) : String(value);
      list.append(dt, dd);
    }
    // The review always carries the identity block (required for a consultation, optional for a
    // new-Rx), then the explicit record-retention consent, then the browser is never allowed to
    // remember the answers.
    byId('stage-review').querySelectorAll('details.optional-details, .consent-block').forEach((node) => node.remove());
    byId('stage-review').append(identityFields(), consentBlock());
  }
  syncDetails();
  byId('stage-title').focus();
}

function applyLanguage(next, { explicit = false } = {}) {
  lang = LOCALES.includes(next) ? next : 'fr';
  if (explicit) {
    try { localStorage.setItem('consultation:invite-lang', lang); } catch { /* blocked storage */ }
  }
  document.documentElement.lang = lang;
  text('skip-link', c().steps.skip);
  text('language-label', c().language);
  text('banner', c().banner);
  const title = isConsultation() ? consentCopy().title : c().patientNewRx.title;
  text('invite-eyebrow', title);
  text('page-title', title);
  text('form-title', title);
  text('form-note', isConsultation() ? consentCopy().note : c().patientNewRx.note);
  text('status-title', title);
  text('form-pharmacy', caseData ? `${c().print.pharmacy}: ${caseData.pharmacyName}` : '');
  text('review-note', c().steps.reviewNote);
  text('final-comment-label', c().finalComment.label);
  text('final-comment-note', c().finalComment.note);
  text('back', c().steps.back);
  text('save', c().draft.save);
  text('next', c().steps.next);
  text('submit', c().draft.submit);
  text('done-title', c().draft.submittedTitle);
  text('done-note', c().draft.submittedNote);
  text('conflict-title', c().conflict.title);
  text('conflict-note', c().conflict.note);
  text('conflict-reload', c().conflict.reload);
  text('conflict-reapply', c().conflict.reapply);
  const select = byId('language');
  select.value = lang;
  if (caseData) renderStage();
}

async function api(path, { method = 'GET', body } = {}) {
  // Central QR mode: the same page runs over encrypted relay operations.
  const central = globalThis.__centralInvite?.api;
  if (typeof central === 'function') return central(path, { method, body });
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (csrf && method === 'POST') headers['x-consultation-csrf'] = csrf;
  try {
    const response = await fetch(`/consultation${path}`, {
      method, headers, credentials: 'same-origin', cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({ ok: false, code: 'invalid-response' }));
    return { status: response.status, ...data };
  } catch {
    return { status: 0, ok: false, code: 'network' };
  }
}

function activeAnswers() {
  const payload = { ...answers };
  // An inactive conditional detail is not sent as an assertion; the value stays in memory so a
  // reversible parent answer does not silently destroy typed text.
  if (!isConsultation()) for (const id of NEW_RX_DETAIL_PARENT.keys()) if (!detailActive(id)) delete payload[id];
  return payload;
}

async function save({ silent = false } = {}) {
  const result = await api('/api/invite/save', {
    method: 'POST',
    body: {
      revision,
      publicAnswers: activeAnswers(),
      privateAnswers: { ...privateAnswers },
      operationId: crypto.randomUUID().replaceAll('-', '').slice(0, 40),
      finalComment: byId('final-comment')?.value ?? '',
    },
  });
  if (result.ok) {
    revision = result.revision;
    dirty = false;
    conflict = null;
    show('conflict-panel', false);
    if (!silent) setState(c().draft.saved, 'ok');
    return true;
  }
  if (result.code === 'revision-conflict') {
    await enterConflict(c().conflict.saveConflict);
    return false;
  }
  setState(result.code === 'network' ? c().draft.saveError : c().steps.saveBlocked, 'error');
  return false;
}

async function enterConflict(reason) {
  const current = await api('/api/invite/case');
  if (!current.ok) {
    // A submitted, revoked or expired capability is terminal for this phone form.
    setState(current.code === 'already-submitted' ? c().draft.submittedTitle : c().invitation.none, 'error');
    show('conflict-panel', false);
    return;
  }
  conflict = {
    reason,
    serverRevision: current.consultation.revision,
    serverAnswers: { ...(current.consultation.publicAnswers ?? {}) },
    serverPrivate: { ...(current.consultation.privateAnswers ?? {}) },
    serverComment: current.consultation.finalComment ?? '',
  };
  text('conflict-note', `${reason} ${c().conflict.note}`);
  show('conflict-panel', true);
  byId('conflict-title').focus();
}

function applyServerVersion() {
  if (!conflict) return;
  revision = conflict.serverRevision;
  answers = { ...conflict.serverAnswers };
  privateAnswers = { ...conflict.serverPrivate };
  if (byId('final-comment')) byId('final-comment').value = conflict.serverComment;
  conflict = null;
  dirty = false;
  submitId = null;
  show('conflict-panel', false);
  setState(c().conflict.reloaded, 'ok');
  renderStage();
}

async function reapplyLocal() {
  if (!conflict) return;
  revision = conflict.serverRevision;
  submitId = null;
  show('conflict-panel', false);
  const ok = await save({ silent: true });
  if (ok) setState(c().conflict.reapplied, 'ok');
}

function firstInvalid() {
  if (stage === 1) {
    if (isConsultation()) {
      if (!answers.reason || !String(answers.reason).trim()) return 'reason';
      return null;
    }
    for (const id of ['reason', 'medication']) {
      if (!answers[id] || !String(answers[id]).trim()) return id;
    }
  }
  if (stage === 2) {
    for (const question of questions()) {
      if (NEW_RX_STAGE_ONE.has(question.id) || question.id === 'other') continue;
      if (isConsultation() && !CONSULTATION_STAGE_TWO.includes(question.id)) continue;
      if (question.required && !answers[question.id]) return question.id;
      if (!isConsultation()) {
        const rule = NEW_RX_DETAIL_PARENT.get(question.id);
        if (rule && rule[1].includes(answers[rule[0]]) && !answers[question.id]) return question.id;
      }
    }
  }
  return null;
}

function next() {
  const invalid = firstInvalid();
  if (invalid) {
    const control = byId(`q-${invalid}`);
    setState(c().consultationIncomplete ?? c().steps.reasonRequired, 'error');
    control?.focus();
    return;
  }
  setState('');
  stage = Math.min(3, stage + 1);
  renderStage();
}

async function submit() {
  if (busy) return;
  if (isConsultation()) {
    if (!privateAnswers.fullName) {
      setState(consentCopy().identityRequired, 'error');
      byId('p-fullName')?.focus();
      return;
    }
    if (!byId('consent-record')?.checked) {
      setState(consentCopy().consentRequired, 'error');
      byId('consent-record')?.focus();
      return;
    }
  }
  busy = true;
  byId('submit').disabled = true;
  try {
    submitId = submitId ?? crypto.randomUUID().replaceAll('-', '').slice(0, 40);
    const body = {
      revision,
      publicAnswers: activeAnswers(),
      privateAnswers: { ...privateAnswers },
      submissionId: submitId,
      finalComment: byId('final-comment')?.value ?? '',
    };
    if (isConsultation()) {
      // The patient's explicit retention statement travels with the operation; the server stamps the
      // time it was given.
      body.consentDetails = {
        collection: true,
        recordRetention: byId('consent-record').checked === true,
        deidentifiedAiHelp: false,
      };
    }
    const result = await api('/api/invite/submit', { method: 'POST', body });
    if (!result.ok) {
      if (result.code === 'revision-conflict') {
        await enterConflict(c().conflict.submitConflict);
        return;
      }
      setState(result.code === 'not-found' ? c().invitation.none : c().draft.invalid, 'error');
      return;
    }
    show('form-panel', false);
    show('done-panel', true);
    byId('done-title').focus();
  } finally {
    busy = false;
  }
}

async function redeem(token) {
  const capability = token || undefined;
  if (!capability) {
    const resumed = await api('/api/invite/case');
    if (resumed.ok) return openCase(resumed);
    show('status-panel', true);
    show('form-panel', false);
    text('status-note', c().invitation.none);
    show('retry', false);
    return;
  }
  const result = await api('/api/invitations/redeem', { method: 'POST', body: { token: capability } });
  if (!result.ok) {
    text('status-note', result.code === 'invitation-expired' ? c().invitation.expires : c().invitation.none);
    show('retry', true);
    return;
  }
  csrf = result.csrf;
  openCase(result);
}

function openCase(result) {
  sessionReady = true;
  caseData = { pharmacyName: result.pharmacyName ?? '', consultation: result.consultation };
  kind = result.consultation?.kind === 'consultation' ? 'consultation' : 'new-rx';
  revision = result.consultation?.revision ?? 0;
  answers = { ...(result.consultation?.publicAnswers ?? {}) };
  privateAnswers = { ...(result.consultation?.privateAnswers ?? {}) };
  if (byId('final-comment')) byId('final-comment').value = result.consultation?.finalComment ?? '';
  conflict = null;
  show('conflict-panel', false);
  show('status-panel', false);
  show('form-panel', true);
  applyLanguage(lang);
  renderStage();
  byId('form-title').focus();
}

function setupLanguages() {
  const select = byId('language');
  if (!select) return;
  for (const code of LOCALES) {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = CATALOG[code].name;
    select.append(option);
  }
}

async function boot() {
  setupLanguages();
  const stored = (() => { try { return localStorage.getItem('consultation:invite-lang'); } catch { return null; } })();
  applyLanguage(LOCALES.includes(stored) ? stored : 'fr');
  byId('language').addEventListener('change', () => applyLanguage(byId('language').value, { explicit: true }));
  byId('back').addEventListener('click', () => { setState(''); stage = Math.max(1, stage - 1); renderStage(); });
  byId('next').addEventListener('click', next);
  byId('save').addEventListener('click', () => { void save(); });
  byId('submit').addEventListener('click', () => { void submit(); });
  byId('retry').addEventListener('click', () => { void redeem(); });
  byId('conflict-reload').addEventListener('click', applyServerVersion);
  byId('conflict-reapply').addEventListener('click', () => { void reapplyLocal(); });

  const fragment = location.hash.slice(1);
  if (fragment) history.replaceState(null, '', location.pathname);
  await redeem(fragment);
}

// A navigation away from unsaved answers is confirmed; nothing clinical is persisted in the browser.
window.addEventListener('beforeunload', (event) => {
  if (!sessionReady || !caseData || submitId || !dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

void boot();
