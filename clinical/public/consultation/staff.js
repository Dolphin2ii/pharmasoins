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
let session = null;
let queueStatus = 'submitted';
let current = null;
let blocks = [];
let lastBadge = 0;
let badgeReady = false;
let poller = null;

const c = () => CATALOG[lang];
const FILTERS = [['submitted', 'submitted'], ['booked', 'booked'], ['completed', 'completed']];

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
  text('page-title', c().staff.title);
  text('banner', c().banner);
  text('translation-note', c().translationNote || '');
  text('language-label', c().language);
  text('login-title', c().staff.login);
  text('login-note', c().staff.loginNote);
  text('username-label', c().auth.email);
  text('password-label', c().auth.password);
  text('login-submit', c().auth.login);
  text('refresh', c().staff.queue);
  text('logout', c().staff.logout);
  text('queue-title', c().staff.queue);
  text('queue-empty', c().staff.empty);
  text('badge-label', c().staff.badge);
  text('private-legend', c().staff.privateLayer);
  text('private-warn', c().staff.privateWarn);
  text('consult-legend', c().staff.consultLayer);
  text('summary-title', c().staff.summary);
  text('summary-warn', c().staff.summaryWarn);
  text('transcript-title', c().staff.transcript);
  text('notes-title', c().staff.notes);
  text('note-label', c().staff.noteLabel);
  text('add-note', c().staff.addNote);
  text('complete-title', c().staff.complete);
  text('complete-note-label', c().staff.noteLabel);
  text('complete-button', c().staff.complete);
  text('follow-up-label', c().staff.followUp);
  text('transcript-empty', c().staff.none);
  text('calendar-title', c().calendar.title);
  text('calendar-note', c().calendar.note);
  text('block-start-label', c().calendar.startLabel);
  text('block-count-label', c().calendar.countLabel);
  text('block-create', c().calendar.create);
  text('notify-enable', c().calendar.notifyEnable);
  setState('notify-state', notifyMessage());
  byId('language').value = lang;
  renderTabs();
  renderBlocks();
  if (current) renderCase(current);
}

function setupLanguages() {
  const select = byId('language');
  for (const code of LOCALES) {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = CATALOG[code].name;
    select.append(option);
  }
  const stored = localStorage.getItem('consultation:staff-lang');
  lang = LOCALES.includes(stored) ? stored : 'fr';
  select.value = lang;
  select.addEventListener('change', () => {
    lang = LOCALES.includes(select.value) ? select.value : 'fr';
    localStorage.setItem('consultation:staff-lang', lang);
    applyLanguage();
  });
}

function renderTabs() {
  const container = byId('queue-tabs');
  if (!container) return;
  container.replaceChildren();
  for (const [status, labelKey] of FILTERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = c().list[labelKey] ?? status;
    button.setAttribute('aria-pressed', String(queueStatus === status));
    button.addEventListener('click', () => { queueStatus = status; void loadQueue(); });
    container.append(button);
  }
}

async function loadQueue() {
  const result = await api(`/api/staff/queue?status=${encodeURIComponent(queueStatus)}`);
  if (!result.ok) {
    if (result.code === 'unauthenticated') return leaveWorkspace();
    return setState('queue-message', c().staff.sessionExpired, 'error');
  }
  setState('queue-message', '');
  const list = byId('queue-list');
  list.replaceChildren();
  for (const item of result.consultations) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${item.id.slice(0, 8)} — ${c().list[item.status] ?? item.status}${item.followUp ? ` · ${c().staff.followUp}` : ''}`;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'secondary';
    open.textContent = c().list.open;
    open.addEventListener('click', () => openCase(item.id));
    row.append(label, open);
    list.append(row);
  }
  show('queue-empty', result.consultations.length === 0);
}

async function loadBadge() {
  const result = await api('/api/staff/notifications/count');
  if (!result.ok) return;
  const badge = byId('badge');
  badge.textContent = String(result.count);
  show('badge', result.count > 0);
  if (badgeReady && result.count > lastBadge) maybeNotify(result.count);
  badgeReady = true;
  lastBadge = result.count;
}

async function refreshCase() {
  if (!current) return;
  const result = await api(`/api/staff/consultations/${current.consultation.id}`);
  if (!result.ok) return;
  current = result;
  renderCase(result);
}

// ---- callback calendar (availability grid) ----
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

function maybeNotify(count) {
  if (!notifySupported() || Notification.permission !== 'granted') return;
  try {
    new Notification(c().calendar.title, { body: `${c().calendar.notifyNew} (${count})`, tag: 'consultation-staff' });
  } catch {
    // The in-app badge stays the source of truth.
  }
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

function defaultBlockStart() {
  const next = new Date(Math.ceil((Date.now() + 3_600_000) / 1_800_000) * 1_800_000);
  const pad = (value) => String(value).padStart(2, '0');
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:${pad(next.getMinutes())}`;
}

function renderBlocks() {
  const list = byId('block-list');
  if (!list) return;
  list.replaceChildren();
  const movable = Boolean(current) && current.consultation.status === 'booked';
  for (const block of blocks) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'slot-window';
    label.textContent = `${windowLabel(block)} — ${c().calendar[block.state] ?? block.state}`;
    const actions = document.createElement('span');
    actions.className = 'row';
    if (movable && block.state === 'open') {
      const move = document.createElement('button');
      move.type = 'button';
      move.className = 'secondary';
      move.textContent = c().calendar.moveHere;
      move.addEventListener('click', () => { void moveBooking(block); });
      actions.append(move);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary';
    cancel.textContent = c().calendar.cancelBlock;
    cancel.addEventListener('click', () => { void cancelBlock(block); });
    actions.append(cancel);
    row.append(label, actions);
    list.append(row);
  }
  show('block-empty', blocks.length === 0);
}

async function loadBlocks() {
  const result = await api('/api/calendar/staff/blocks');
  if (!result.ok) {
    if (result.code === 'unauthenticated') return leaveWorkspace();
    return setState('calendar-message', calendarError(result.code), 'error');
  }
  blocks = result.blocks ?? [];
  renderBlocks();
}

async function createBlocks() {
  const value = byId('block-start').value;
  const count = Number(byId('block-count').value || 1);
  if (!value) return setState('calendar-message', c().calendar.slotInvalid, 'error');
  const result = await api('/api/calendar/staff/blocks', {
    method: 'POST', body: { startsAt: new Date(value).getTime(), count },
  });
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  setState('calendar-message', c().calendar.created, 'ok');
  await loadBlocks();
}

async function cancelBlock(block) {
  const result = await api(`/api/calendar/staff/blocks/${block.id}/cancel`, { method: 'POST', body: {} });
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  setState('calendar-message', c().calendar.cancelledBlock, 'ok');
  await Promise.all([loadBlocks(), loadQueue(), loadBadge()]);
  await refreshCase();
}

async function moveBooking(block) {
  if (!current) return;
  const result = await api(`/api/calendar/staff/consultations/${current.consultation.id}/move`, {
    method: 'POST', body: { blockId: block.id },
  });
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  setState('calendar-message', c().calendar.moved, 'ok');
  await Promise.all([loadBlocks(), refreshCase()]);
}

async function openCase(id) {
  const result = await api(`/api/staff/consultations/${id}`);
  if (!result.ok) {
    if (result.code === 'unauthenticated') return leaveWorkspace();
    return setState('queue-message', c().staff.consultNotFound, 'error');
  }
  current = result;
  show('queue-panel', false);
  show('case-panel', true);
  renderCase(result);
  // Opening the case acknowledges the new-consultation notification for the badge.
  void markRead();
}

function answerLabel(id, value) {
  if (value === undefined || value === null || value === '') return '—';
  const options = c().enum?.[id];
  if (options && typeof value === 'string' && options[value]) return options[value];
  return String(value);
}

function renderCase(payload) {
  const consultation = payload.consultation;
  text('case-title', `${c().staff.case} ${consultation.id.slice(0, 8)} — ${c().list[consultation.status] ?? consultation.status}`);
  setState('case-message', '');
  text('case-booking', payload.booking
    ? `${c().calendar.bookingWindow}: ${windowLabel(payload.booking)}`
    : c().calendar.bookingNone);
  renderBlocks();
  const privateLayer = byId('private-layer');
  privateLayer.replaceChildren();
  for (const id of Object.keys(DEFINITION.privateFields)) {
    const dt = document.createElement('dt');
    dt.textContent = c().fields[id];
    const dd = document.createElement('dd');
    dd.textContent = answerLabel(id, consultation.privateAnswers?.[id]);
    privateLayer.append(dt, dd);
  }
  const layer = byId('consult-layer');
  layer.replaceChildren();
  for (const question of DEFINITION.questions) {
    const value = consultation.publicAnswers?.[question.id];
    if (value === undefined || value === '') continue;
    const dt = document.createElement('dt');
    dt.textContent = c().questions[question.id].q;
    const dd = document.createElement('dd');
    dd.textContent = answerLabel(question.id, value);
    layer.append(dt, dd);
  }
  const summary = byId('summary-body');
  summary.replaceChildren();
  if (consultation.summary) {
    if (consultation.summary.redFlags?.length) {
      const box = document.createElement('div');
      box.className = 'red-flags';
      const heading = document.createElement('h2');
      heading.textContent = c().staff.redFlags;
      const ul = document.createElement('ul');
      for (const flag of consultation.summary.redFlags) {
        const li = document.createElement('li');
        // Stored codes only; the label is rendered in the consultation locale.
        li.textContent = (CATALOG[consultation.locale] ?? CATALOG.fr).redFlagLabels[flag] ?? flag;
        ul.append(li);
      }
      box.append(heading, ul);
      summary.append(box);
    }
    const dl = document.createElement('dl');
    dl.className = 'summary-list';
    const add = (label, value) => {
      if (!value) return;
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = Array.isArray(value) ? value.join(' · ') : String(value);
      dl.append(dt, dd);
    };
    add(c().questions.reason.q, consultation.summary.reason);
    add(c().staff.case, consultation.summary.timeline);
    add(c().staff.consultLayer, consultation.summary.relevantHistory);
    add(c().questions.tried.q, consultation.summary.productsTried);
    add(c().questions.preferences.q, consultation.summary.preferences);
    add(c().questions.support.q, consultation.summary.socialContext);
    summary.append(dl);
    if (consultation.summary.missing?.length) {
      const heading = document.createElement('h4');
      heading.textContent = c().staff.missing;
      const ul = document.createElement('ul');
      for (const id of consultation.summary.missing) {
        const li = document.createElement('li');
        li.textContent = c().questions[id]?.q ?? id;
        ul.append(li);
      }
      summary.append(heading, ul);
    }
  } else {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = c().staff.none;
    summary.append(p);
  }
  const transcript = byId('transcript');
  transcript.replaceChildren();
  for (const entry of payload.messages ?? []) {
    const item = document.createElement('li');
    item.className = entry.role === 'assistant' ? 'assistant' : 'patient';
    item.textContent = entry.content;
    transcript.append(item);
  }
  show('transcript-empty', !(payload.messages ?? []).length);
  renderNotes(payload.notes ?? []);
  const completePanel = byId('complete-panel');
  show('complete-panel', consultation.status === 'submitted' || consultation.status === 'booked');
  completePanel.dataset.id = consultation.id;
  byId('complete-note').value = '';
  byId('follow-up').checked = Boolean(consultation.followUp);
}

function renderNotes(notes) {
  const list = byId('notes');
  list.replaceChildren();
  for (const note of notes) {
    const row = document.createElement('li');
    const body = document.createElement('span');
    body.textContent = `${note.createdAt} — ${note.staffUser}: ${note.body}`;
    row.append(body);
    list.append(row);
  }
  show('notes-panel', true);
}

function leaveWorkspace() {
  csrf = '';
  session = null;
  current = null;
  blocks = [];
  lastBadge = 0;
  badgeReady = false;
  if (poller) clearInterval(poller);
  poller = null;
  show('workspace', false);
  show('login-panel', true);
  show('badge', false);
}

async function enterWorkspace(result) {
  csrf = result.csrf;
  session = { pharmacyId: result.pharmacyId, username: result.username ?? byId('username').value };
  show('login-panel', false);
  show('workspace', true);
  if (!byId('block-start').value) byId('block-start').value = defaultBlockStart();
  if (poller) clearInterval(poller);
  // Badge and booking poll while the page is open; that is the whole delivery mechanism.
  poller = setInterval(() => { void loadBadge(); if (current) void refreshCase(); }, 20000);
  await Promise.all([loadQueue(), loadBadge(), loadBlocks()]);
}

async function markRead() {
  const result = await api('/api/staff/notifications/read', { method: 'POST', body: {} });
  if (result.ok) {
    show('badge', false);
    byId('badge').textContent = '0';
  }
}

async function addNote() {
  if (!current) return;
  const body = byId('note-body').value.trim();
  if (!body) return setState('note-message', c().staff.completeRequired, 'error');
  const result = await api(`/api/staff/consultations/${current.consultation.id}/notes`, { method: 'POST', body: { body } });
  if (!result.ok) return setState('note-message', c().staff.completeRequired, 'error');
  byId('note-body').value = '';
  setState('note-message', c().staff.noteSaved, 'ok');
  renderNotes(result.notes ?? []);
}

async function completeCase() {
  if (!current) return;
  const note = byId('complete-note').value.trim();
  if (!note) return setState('complete-message', c().staff.completeRequired, 'error');
  const result = await api(`/api/staff/consultations/${current.consultation.id}/complete`, {
    method: 'POST',
    body: { note, followUp: byId('follow-up').checked },
  });
  if (!result.ok) {
    return setState('complete-message', result.code === 'note-required' ? c().staff.completeRequired : c().staff.none, 'error');
  }
  current.consultation.status = result.status;
  setState('complete-message', c().staff.completedMsg, 'ok');
  show('complete-panel', false);
  await Promise.all([loadQueue(), loadBadge()]);
}

async function boot() {
  setupLanguages();
  applyLanguage();
  byId('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await api('/api/staff/login', {
      method: 'POST',
      body: { username: byId('username').value, password: byId('password').value },
    });
    if (!result.ok) return setState('login-message', c().staff.wrong, 'error');
    setState('login-message', '');
    await enterWorkspace(result);
  });
  byId('logout').addEventListener('click', async () => {
    const result = await api('/api/staff/logout', { method: 'POST', body: {} });
    if (result.ok || result.code === 'unauthenticated') leaveWorkspace();
  });
  byId('refresh').addEventListener('click', () => { void loadQueue(); void loadBadge(); void loadBlocks(); });
  byId('add-note').addEventListener('click', addNote);
  byId('complete-button').addEventListener('click', completeCase);
  byId('block-create').addEventListener('click', () => { void createBlocks(); });
  byId('notify-enable').addEventListener('click', () => { void enableNotifications(); });
  byId('queue-tabs').addEventListener('click', () => { /* buttons handle their own events */ });

  const sessionInfo = await api('/api/staff/session');
  if (sessionInfo.ok) {
    await enterWorkspace(sessionInfo);
  } else {
    show('login-panel', true);
  }
}

boot();
