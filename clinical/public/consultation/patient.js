import { CATALOG, LOCALES } from '/consultation/i18n.js';
import { DEFINITION } from '/consultation/definition.js';

const byId = (id) => document.getElementById(id);
const text = (id, value) => { const element = byId(id); if (element) element.textContent = value; };
const show = (id, visible) => byId(id)?.classList.toggle('hidden', !visible);
const setState = (id, value, kind = '') => {
  const element = byId(id);
  if (!element) return;
  element.textContent = value || '';
  element.classList.toggle('error', kind === 'error');
  element.classList.toggle('ok', kind === 'ok');
};

let lang = 'fr';
let csrf = '';
let account = null;
let consultation = null;
let revision = 0;
let saving = false;
let dirty = false;
let saveTimer = null;
let saveOperation = null;
let submitId = null;
let messages = [];
let assistantComplete = false;
let assistantFlags = [];
let assistantHuman = false;
let slots = [];
let booking = null;
let heldBlockId = null;
let holdDeadline = 0;
let holdClock = null;
let unread = 0;
let lastNotificationId = 0;
let notificationsReady = false;
let poller = null;

const c = () => CATALOG[lang];
const randomId = () => `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (csrf && method === 'POST') headers['x-consultation-csrf'] = csrf;
  try {
    const response = await fetch(`/consultation${path}`, {
      method, headers, credentials: 'same-origin', cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data;
    try { data = await response.json(); } catch { data = { ok: false, code: 'invalid-response' }; }
    return { status: response.status, ...data };
  } catch {
    return { status: 0, ok: false, code: 'network' };
  }
}

function applyLanguage() {
  document.documentElement.lang = lang;
  text('page-title', c().draft.title);
  text('banner', c().banner);
  text('translation-note', c().translationNote || '');
  text('language-label', c().language);
  text('auth-title', c().auth.title);
  text('auth-note', c().auth.note);
  text('email-label', c().auth.email);
  text('password-label', c().auth.password);
  text('login-submit', c().auth.login);
  text('register-submit', c().auth.register);
  text('forgot-submit', c().auth.forgot);
  text('nav-list', c().nav.consultations);
  text('nav-new', c().list.newConsultation);
  text('logout', c().auth.logout);
  text('list-title', c().list.title);
  text('list-empty', c().list.empty);
  text('draft-title', c().draft.title);
  text('private-legend', c().draft.privateTitle);
  text('private-note', c().draft.privateNote);
  text('consult-legend', c().draft.consultTitle);
  text('save', c().draft.save);
  text('save-state', saving ? c().draft.saving : byId('save-state')?.textContent);
  text('reload-server', c().draft.reload);
  text('assistant-title', c().draft.assistantTitle);
  text('assistant-note', c().draft.assistantNote);
  text('assistant-message-label', c().draft.yourMessage);
  text('assistant-send', c().draft.send);
  text('submit-legend', c().draft.pharmacy);
  text('pharmacy-label', c().draft.pharmacy);
  text('pharmacy-note', c().draft.pharmacyNote);
  text('submit-note', c().draft.submitNote);
  text('submitted-title', c().draft.submittedTitle);
  text('submitted-note', c().draft.submittedNote);
  text('print-link', c().draft.print);
  text('new-again', c().draft.another);
  text('calendar-title', c().calendar.title);
  text('calendar-note', c().calendar.note);
  text('calendar-refresh', c().calendar.refresh);
  text('booking-cancel', c().calendar.cancelBooking);
  text('notify-enable', c().calendar.notifyEnable);
  text('patient-badge-label', c().calendar.unread);
  setState('notify-state', notifyMessage());
  const select = byId('language');
  if (select) select.value = lang;
  if (consultation) {
    renderList();
    renderFields();
    renderTranscript();
    renderCalendar();
    if (['submitted', 'booked', 'completed', 'cancelled'].includes(consultation.status)) renderSubmitted();
  }
}

function setupLanguages() {
  const select = byId('language');
  for (const code of LOCALES) {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = CATALOG[code].name;
    select.append(option);
  }
  const stored = localStorage.getItem('consultation:lang');
  lang = LOCALES.includes(stored) ? stored : lang;
  select.value = lang;
  select.addEventListener('change', () => {
    lang = LOCALES.includes(select.value) ? select.value : 'fr';
    localStorage.setItem('consultation:lang', lang);
    applyLanguage();
  });
}

function authError(code) {
  const map = {
    'invalid-credentials': c().auth.wrong,
    'account-exists': c().auth.exists,
    'weak-password': c().auth.weak,
    'invalid-email': c().auth.invalidEmail,
    'mail-unavailable': c().auth.noMail,
    'reset-invalid': c().auth.resetInvalid,
    network: c().draft.saveError,
  };
  return map[code] ?? c().draft.invalid;
}

async function enterApp(session) {
  account = session.account;
  csrf = session.csrf;
  if (!localStorage.getItem('consultation:lang') && LOCALES.includes(account.locale)) {
    lang = account.locale;
    byId('language').value = lang;
  }
  applyLanguage();
  show('auth-panel', false);
  show('app', true);
  startPolling();
  await loadList();
  await loadNotifications();
}

function leaveApp() {
  csrf = '';
  account = null;
  consultation = null;
  booking = null;
  slots = [];
  if (poller) clearInterval(poller);
  poller = null;
  if (holdClock) clearInterval(holdClock);
  holdClock = null;
  show('app', false);
  show('auth-panel', true);
}

// Polls the badge and the booking while the page is open. This is the only delivery mechanism:
// there is no service worker or push server, and the copy says so.
function startPolling() {
  if (poller) clearInterval(poller);
  poller = setInterval(() => {
    void loadNotifications();
    if (consultation && (consultation.status === 'submitted' || consultation.status === 'booked')) void loadCalendar();
  }, 20000);
}

async function loadList() {
  const result = await api('/api/consultations');
  if (!result.ok) {
    if (result.code === 'unauthenticated') leaveApp();
    return setState('app-message', authError(result.code), 'error');
  }
  renderList(result.consultations);
}

function renderList(list = consultation ? [{ id: consultation.id, status: consultation.status }] : []) {
  const container = byId('consultation-list');
  container.replaceChildren();
  for (const item of list) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${item.id.slice(0, 8)} — ${c().list[item.status] ?? item.status}`;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'secondary';
    open.textContent = c().list.open;
    open.addEventListener('click', () => openConsultation(item.id));
    row.append(label, open);
    container.append(row);
  }
  show('list-empty', list.length === 0);
}

function fieldRow({ id, labelText, hint, control, prefix }) {
  const wrapper = document.createElement('div');
  wrapper.className = 'field';
  const label = document.createElement('label');
  label.htmlFor = `${prefix}-${id}`;
  label.textContent = labelText;
  control.id = `${prefix}-${id}`;
  control.name = `${prefix}-${id}`;
  wrapper.append(label, control);
  if (hint) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = hint;
    wrapper.append(note);
  }
  return wrapper;
}

function enumSelect(values, current, labels) {
  const select = document.createElement('select');
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = '—';
  select.append(empty);
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = labels?.[value] ?? value;
    select.append(option);
  }
  if (current !== undefined) select.value = String(current);
  return select;
}

function renderFields() {
  if (!consultation) return;
  const privateHost = byId('private-fields');
  privateHost.replaceChildren();
  for (const [id, definition] of Object.entries(DEFINITION.privateFields)) {
    let control;
    if (definition.kind === 'enum') {
      control = enumSelect(definition.values, consultation.privateAnswers?.[id], c().enum?.[id]);
    } else if (definition.kind === 'number') {
      control = document.createElement('input');
      control.type = 'number';
      control.min = String(definition.min);
      control.max = String(definition.max);
      control.step = '1';
      if (consultation.privateAnswers?.[id] !== undefined) control.value = String(consultation.privateAnswers[id]);
    } else if (id === 'dateOfBirth') {
      control = document.createElement('input');
      control.type = 'date';
      if (consultation.privateAnswers?.[id]) control.value = consultation.privateAnswers[id];
    } else if (['allergies', 'limitations'].includes(id)) {
      control = document.createElement('textarea');
      control.maxLength = definition.max;
      if (consultation.privateAnswers?.[id]) control.value = consultation.privateAnswers[id];
    } else {
      control = document.createElement('input');
      control.type = 'text';
      control.maxLength = definition.max;
      if (consultation.privateAnswers?.[id]) control.value = consultation.privateAnswers[id];
    }
    control.addEventListener('input', scheduleSave);
    control.addEventListener('change', scheduleSave);
    privateHost.append(fieldRow({
      id, labelText: c().fields[id], hint: '', control, prefix: 'private',
    }));
  }

  const host = byId('consultation-fields');
  host.replaceChildren();
  for (const question of DEFINITION.questions) {
    const answers = consultation.publicAnswers ?? {};
    let control;
    if (question.kind === 'enum') {
      control = enumSelect(question.values, answers[question.id], c().enum?.[question.id]);
    } else if (question.kind === 'number') {
      control = document.createElement('input');
      control.type = 'number';
      control.min = String(question.min);
      control.max = String(question.max);
      if (answers[question.id] !== undefined) control.value = String(answers[question.id]);
    } else {
      const long = ['reason', 'associated', 'tried', 'other', 'labs'].includes(question.id);
      control = long ? document.createElement('textarea') : document.createElement('input');
      if (!long) control.type = 'text';
      control.maxLength = question.max;
      if (answers[question.id]) control.value = answers[question.id];
    }
    control.addEventListener('input', scheduleSave);
    control.addEventListener('change', scheduleSave);
    const label = c().questions[question.id];
    host.append(fieldRow({
      id: question.id, labelText: label.q, hint: label.hint, control, prefix: 'q',
    }));
  }
}

function readField(prefix, id, kind) {
  const element = byId(`${prefix}-${id}`);
  if (!element) return undefined;
  const value = element.value;
  if (value === '') return undefined;
  if (kind === 'number') {
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  }
  return value;
}

function gather() {
  const privateAnswers = {};
  for (const [id, definition] of Object.entries(DEFINITION.privateFields)) {
    const value = readField('private', id, definition.kind);
    if (value !== undefined) privateAnswers[id] = value;
  }
  const publicAnswers = {};
  for (const question of DEFINITION.questions) {
    const value = readField('q', question.id, question.kind);
    if (value !== undefined) publicAnswers[question.id] = value;
  }
  return { privateAnswers, publicAnswers };
}

function scheduleSave() {
  if (!consultation || ['submitted', 'booked', 'completed', 'cancelled'].includes(consultation.status)) return;
  clearTimeout(saveTimer);
  saveOperation = randomId();
  saveTimer = setTimeout(() => { void save(); }, 800);
}

async function save() {
  if (!consultation || saving) { dirty = true; return; }
  saving = true;
  dirty = false;
  setState('save-state', c().draft.saving);
  const { privateAnswers, publicAnswers } = gather();
  const operation = saveOperation || randomId();
  saveOperation = operation;
  const result = await api(`/api/consultations/${consultation.id}/save`, {
    method: 'POST',
    body: { revision, publicAnswers, privateAnswers, operationId: operation },
  });
  saving = false;
  if (result.ok) {
    revision = result.revision;
    saveOperation = null;
    setState('save-state', c().draft.saved, 'ok');
    show('reload-server', false);
    if (dirty) void save();
    return;
  }
  if (result.code === 'revision-conflict') {
    setState('save-state', c().draft.conflict, 'error');
    show('reload-server', true);
    return;
  }
  if (result.code === 'network' && !result.retried) {
    setTimeout(() => { void save(); }, 1500);
    return;
  }
  setState('save-state', c().draft.saveError, 'error');
}

async function reloadServer() {
  if (!consultation) return;
  const result = await api(`/api/consultations/${consultation.id}`);
  if (!result.ok) return setState('save-state', authError(result.code), 'error');
  consultation = result.consultation;
  revision = consultation.revision;
  saveOperation = null;
  renderFields();
  show('reload-server', false);
  setState('save-state', '');
}

async function openConsultation(id) {
  const result = await api(`/api/consultations/${id}`);
  if (!result.ok) return setState('app-message', authError(result.code), 'error');
  consultation = result.consultation;
  revision = consultation.revision;
  submitId = null;
  messages = [];
  assistantFlags = Array.isArray(consultation.redFlags) ? consultation.redFlags : [];
  assistantHuman = Boolean(consultation.requestedHuman);
  assistantComplete = Boolean(consultation.complete) || assistantFlags.length > 0;
  show('list-panel', false);
  show('submitted-panel', false);
  show('draft-panel', true);
  saveOperation = null;
  setState('save-state', '');
  setState('submit-message', '');
  setState('calendar-message', '');
  if (['submitted', 'booked', 'completed', 'cancelled'].includes(consultation.status)) {
    renderSubmitted();
    if (consultation.status === 'submitted' || consultation.status === 'booked') void loadCalendar();
    return;
  }
  renderFields();
  await startAssistant();
  await loadPharmacies();
}

function renderSubmitted() {
  show('draft-panel', false);
  show('submitted-panel', true);
  show('list-panel', false);
  const link = byId('print-link');
  link.href = `/consultation/print/${consultation.id}`;
  text('submitted-title', `${c().draft.submittedTitle} — ${c().list[consultation.status] ?? consultation.status}`);
  show('calendar-panel', consultation.status === 'submitted' || consultation.status === 'booked');
}

async function loadPharmacies() {
  const result = await api('/api/pharmacies');
  if (!result.ok) return;
  const select = byId('pharmacy');
  select.replaceChildren();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = c().draft.choosePharmacy;
  select.append(empty);
  for (const pharmacy of result.pharmacies) {
    const option = document.createElement('option');
    option.value = pharmacy.id;
    option.textContent = pharmacy.name;
    select.append(option);
  }
}

async function startAssistant() {
  const result = await api(`/api/consultations/${consultation.id}/assistant/start`, { method: 'POST', body: {} });
  if (!result.ok) return setState('assistant-state', authError(result.code), 'error');
  messages = result.messages ?? [];
  renderTranscript();
}

function renderTranscript() {
  const list = byId('transcript');
  list.replaceChildren();
  for (const entry of messages) {
    const item = document.createElement('li');
    item.className = entry.role === 'assistant' ? 'assistant' : 'patient';
    item.textContent = entry.content;
    list.append(item);
  }
  if (assistantFlags.length) {
    // Fixed catalog text, never the response body or model prose.
    setState('assistant-state', c().draft.redFlag, 'error');
  } else if (assistantHuman) {
    setState('assistant-state', c().draft.humanRequested, 'ok');
  } else if (assistantComplete) {
    setState('assistant-state', c().draft.complete, 'ok');
  } else {
    setState('assistant-state', '');
  }
  byId('assistant-message').disabled = assistantComplete;
  byId('assistant-send').disabled = assistantComplete;
}

async function sendTurn(event) {
  event.preventDefault();
  if (!consultation || assistantComplete) return;
  const message = byId('assistant-message').value.trim();
  if (!message) return setState('assistant-state', c().draft.sendDisabled, 'error');
  const result = await api(`/api/consultations/${consultation.id}/assistant/turn`, { method: 'POST', body: { message } });
  if (!result.ok) return setState('assistant-state', authError(result.code), 'error');
  byId('assistant-message').value = '';
  messages = result.messages ?? messages;
  assistantFlags = Array.isArray(result.redFlags) ? result.redFlags : [];
  assistantHuman = Boolean(result.requestedHuman);
  assistantComplete = Boolean(result.complete) || assistantFlags.length > 0;
  renderTranscript();
}

async function submit() {
  if (!consultation) return;
  const pharmacyId = byId('pharmacy').value;
  if (!pharmacyId) return setState('submit-message', c().draft.choosePharmacy, 'error');
  const { privateAnswers, publicAnswers } = gather();
  if (!submitId) submitId = randomId();
  setState('submit-message', c().draft.submitting);
  const result = await api(`/api/consultations/${consultation.id}/submit`, {
    method: 'POST',
    body: {
      revision, pharmacyId, publicAnswers, privateAnswers, submissionId: submitId,
    },
  });
  if (!result.ok) {
    setState('submit-message', result.code === 'network' ? c().draft.saveError : c().draft.invalid, 'error');
    return;
  }
  consultation.status = result.status;
  setState('submit-message', '');
  renderSubmitted();
  void loadCalendar();
}

// ---- callback calendar ----
// The page formats its own labels from the epoch values; the server only decides what is bookable.
function windowLabel(block) {
  const zone = 'America/Toronto';
  const date = new Intl.DateTimeFormat(lang, { timeZone: zone, dateStyle: 'medium' }).format(new Date(block.startsAt));
  const time = (ms) => new Intl.DateTimeFormat(lang, { timeZone: zone, timeStyle: 'short' }).format(new Date(ms));
  return `${date} ${time(block.startsAt)}–${time(block.endsAt)}`;
}

function calendarError(code) {
  const map = {
    'slot-taken': c().calendar.slotTaken,
    'slot-exists': c().calendar.slotExists,
    'slot-invalid': c().calendar.slotInvalid,
    'slot-not-found': c().calendar.slotNotFound,
    'not-bookable': c().calendar.notBookable,
    'hold-expired': c().calendar.holdExpired,
    'busy': c().calendar.busy,
  };
  return map[code] ?? c().calendar.loadError;
}

function notifySupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function notifyMessage() {
  if (!notifySupported()) return c().calendar.notifyUnsupported;
  if (Notification.permission === 'granted') return `${c().calendar.notifyGranted} ${c().calendar.notifyOpenOnly}`;
  if (Notification.permission === 'denied') return `${c().calendar.notifyDenied} ${c().calendar.notifyOpenOnly}`;
  return c().calendar.notifyOpenOnly;
}

function maybeNotify(entry) {
  if (!notifySupported() || Notification.permission !== 'granted') return;
  try {
    const window_ = entry.payload?.to ?? entry.payload;
    const body = entry.kind === 'booking-moved' && entry.payload?.to
      ? `${c().calendar.moved} ${windowLabel(entry.payload.to)}`
      : (window_ && Number.isFinite(window_.startsAt)
        ? `${c().calendar.bookingWindow}: ${windowLabel(window_)}`
        : c().calendar.notifyNew);
    // Page-open only: no service worker, no push server, so this cannot reach a closed tab.
    new Notification(c().calendar.title, { body, tag: `consultation-${entry.id}` });
  } catch {
    // A blocked notification must never break the in-app badge.
  }
}

async function loadNotifications() {
  const result = await api('/api/calendar/patient/notifications');
  if (!result.ok) return;
  unread = result.count;
  const badge = byId('patient-badge');
  badge.textContent = String(unread);
  show('patient-badge', unread > 0);
  const list = result.notifications ?? [];
  const fresh = list.filter((entry) => entry.id > lastNotificationId).reverse();
  if (list.length) lastNotificationId = Math.max(lastNotificationId, list[0].id);
  // Only rows that appear while this tab is open raise a browser notification.
  if (notificationsReady) for (const entry of fresh) maybeNotify(entry);
  notificationsReady = true;
}

function renderCalendar() {
  const list = byId('slot-list');
  if (!list) return;
  const visible = Boolean(consultation) && (consultation.status === 'submitted' || consultation.status === 'booked');
  show('calendar-panel', visible);
  if (!consultation) return;
  text('booking-window', booking
    ? `${c().calendar.bookingWindow}: ${windowLabel(booking)}`
    : c().calendar.bookingNone);
  const openable = consultation.status === 'submitted' && !booking;
  list.replaceChildren();
  // Open windows are only offered while booking is possible; taken or booked ones stay visible with
  // their state label, which is the explanation for the disabled button.
  const offered = slots.filter((slot) => slot.state !== 'open' || openable);
  for (const slot of offered) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = `${windowLabel(slot)} — ${c().calendar[slot.state] ?? slot.state}`;
    button.setAttribute('aria-pressed', String(slot.mine === true && slot.state === 'held'));
    // A taken window stays visible and disabled, so the label itself says why it cannot be picked.
    button.disabled = !openable || slot.state !== 'open';
    button.addEventListener('click', () => { void holdSlot(slot); });
    row.append(button);
    if (slot.mine === true && slot.state === 'held') {
      const countdown = document.createElement('span');
      countdown.className = 'muted small';
      countdown.id = 'hold-countdown';
      row.append(countdown);
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.id = 'hold-confirm';
      confirm.textContent = c().calendar.confirmAction;
      confirm.addEventListener('click', () => { void confirmSlot(slot); });
      row.append(confirm);
    }
    list.append(row);
  }
  show('slot-empty', offered.length === 0);
  show('booking-cancel', Boolean(booking));
  startHoldClock();
  updateCountdown();
}

async function loadCalendar() {
  if (!consultation) return;
  const result = await api(`/api/calendar/patient/blocks?consultationId=${consultation.id}`);
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  slots = result.blocks ?? [];
  booking = result.booking ?? null;
  const held = slots.find((slot) => slot.mine === true && slot.state === 'held');
  heldBlockId = held ? held.id : null;
  holdDeadline = held?.holdExpiresAt ?? 0;
  renderCalendar();
  await loadNotifications();
}

function startHoldClock() {
  if (heldBlockId && !holdClock) {
    holdClock = setInterval(updateCountdown, 1000);
  } else if (!heldBlockId && holdClock) {
    clearInterval(holdClock);
    holdClock = null;
  }
}

function updateCountdown() {
  const element = byId('hold-countdown');
  if (!element || !heldBlockId) return;
  const left = Math.max(0, holdDeadline - Date.now());
  const minutes = Math.floor(left / 60000);
  const seconds = Math.floor((left % 60000) / 1000);
  element.textContent = `${c().calendar.countdown}: ${minutes}:${String(seconds).padStart(2, '0')}`;
  if (left === 0) {
    heldBlockId = null;
    void loadCalendar();
  }
}

async function holdSlot(slot) {
  if (!consultation || slot.state !== 'open') return;
  setState('calendar-message', '');
  const result = await api(`/api/calendar/patient/blocks/${slot.id}/hold`, {
    method: 'POST', body: { consultationId: consultation.id },
  });
  if (!result.ok) {
    setState('calendar-message', calendarError(result.code), 'error');
    return loadCalendar();
  }
  await loadCalendar();
  setState('calendar-message', c().calendar.holdNote, 'ok');
  byId('hold-confirm')?.focus();
}

async function confirmSlot(slot) {
  if (!consultation) return;
  const result = await api(`/api/calendar/patient/blocks/${slot.id}/confirm`, {
    method: 'POST', body: { consultationId: consultation.id },
  });
  if (!result.ok) {
    setState('calendar-message', calendarError(result.code), 'error');
    return loadCalendar();
  }
  consultation.status = result.status ?? 'booked';
  booking = result.booking ?? null;
  setState('calendar-message', c().calendar.confirmed, 'ok');
  renderSubmitted();
  await loadCalendar();
}

async function cancelBooking() {
  if (!consultation) return;
  const result = await api(`/api/calendar/patient/consultations/${consultation.id}/cancel`, {
    method: 'POST', body: {},
  });
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  consultation.status = result.status ?? 'submitted';
  booking = null;
  slots = [];
  setState('calendar-message', c().calendar.cancelledBooking, 'ok');
  renderSubmitted();
  await loadCalendar();
}

async function enableNotifications() {
  if (!notifySupported()) return setState('notify-state', c().calendar.notifyUnsupported);
  try {
    await Notification.requestPermission();
  } catch {
    // A refused prompt is the same as a denial: the badge keeps working.
  }
  setState('notify-state', notifyMessage(), Notification.permission === 'granted' ? 'ok' : '');
}

function applyAuthResult(result) {
  if (!result.ok) return setState('auth-message', authError(result.code), 'error');
  csrf = result.csrf;
  setState('auth-message', '');
  void enterApp({ account: result.account, csrf: result.csrf });
}

async function boot() {
  setupLanguages();
  applyLanguage();
  byId('auth-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = byId('email').value;
    const password = byId('password').value;
    const result = await api('/api/accounts/login', { method: 'POST', body: { email, password } });
    applyAuthResult(result);
  });
  byId('register-submit').addEventListener('click', async () => {
    const email = byId('email').value;
    const password = byId('password').value;
    const result = await api('/api/accounts/register', { method: 'POST', body: { email, password, locale: lang } });
    applyAuthResult(result);
  });
  byId('forgot-submit').addEventListener('click', async () => {
    const result = await api('/api/accounts/forgot', { method: 'POST', body: { email: byId('email').value } });
    setState('auth-message', authError(result.code), result.ok ? 'ok' : 'error');
  });
  byId('logout').addEventListener('click', async () => {
    const result = await api('/api/accounts/logout', { method: 'POST', body: {} });
    if (result.ok || result.code === 'unauthenticated') leaveApp();
    else setState('app-message', authError(result.code), 'error');
  });
  byId('nav-list').addEventListener('click', async () => {
    show('draft-panel', false);
    show('submitted-panel', false);
    show('list-panel', true);
    await loadList();
  });
  byId('nav-new').addEventListener('click', async () => {
    const result = await api('/api/consultations', { method: 'POST', body: { locale: lang } });
    if (!result.ok) return setState('app-message', authError(result.code), 'error');
    await openConsultation(result.consultation.id);
  });
  byId('save').addEventListener('click', () => { clearTimeout(saveTimer); void save(); });
  byId('reload-server').addEventListener('click', reloadServer);
  byId('submit').addEventListener('click', submit);
  byId('assistant-form').addEventListener('submit', sendTurn);
  byId('notify-enable').addEventListener('click', () => { void enableNotifications(); });
  byId('calendar-refresh').addEventListener('click', () => { void loadCalendar(); });
  byId('booking-cancel').addEventListener('click', () => { void cancelBooking(); });
  byId('patient-badge').addEventListener('click', async () => {
    const result = await api('/api/calendar/patient/notifications/read', { method: 'POST', body: {} });
    if (result.ok) await loadNotifications();
  });
  byId('new-again').addEventListener('click', async () => {
    const result = await api('/api/consultations', { method: 'POST', body: { locale: lang } });
    if (!result.ok) return;
    await openConsultation(result.consultation.id);
  });

  const session = await api('/api/session');
  if (session.ok) {
    csrf = session.csrf;
    await enterApp(session);
  } else {
    show('auth-panel', true);
  }
}

boot();
