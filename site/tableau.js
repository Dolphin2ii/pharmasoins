import { handoffFetch } from '/consultation-handoff.js';
import { consultationStates, needsIdentityConfirmation, renderAddenda, renderAnswers } from '/consultation-display.js';

const $ = (id) => document.getElementById(id);
const hashRef = new URLSearchParams(location.hash.slice(1)).get('r');
let storedRef = null;
try { storedRef = sessionStorage.getItem('ps_pending_claim_ref'); } catch { /* storage blocked */ }
const pending = /^[a-f0-9]{64}$/.test(hashRef ?? '') ? hashRef
  : (/^[a-f0-9]{64}$/.test(storedRef ?? '') ? storedRef : '');
try { sessionStorage.removeItem('ps_pending_claim_ref'); } catch { /* storage blocked */ }
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
const closed = new Set(['done', 'cancelled', 'unreachable']);
let terms;
let selected;
let busy = false;
let allCases = [];
let monthCursor = new Date();
const pad = (value) => String(value).padStart(2, '0');
const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const caseDate = (item) => new Date(item.createdAt ?? item.updatedAt);
const appointmentDate = (item) => Number.isFinite(item.appointmentAt) ? new Date(item.appointmentAt) : null;
const appointmentInput = (ms) => {
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
let selectedDay = dayKey(new Date());

const dateLabel = (date) => new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
const shortDate = (date) => new Intl.DateTimeFormat('fr-CA', { dateStyle: 'medium' }).format(date);
const timeLabel = (date) => new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit' }).format(date);
const statusLabel = (item) => `${consultationStates[item.status] ?? item.status}${item.callback ? ' · Rappel demandé' : ''}`;

function result(text, focus = false) {
  $('result').textContent = text;
  if (focus) $('result').focus();
}

function panel(name) {
  for (const id of ['schedule', 'cases', 'claim', 'history', 'settings']) $(id + '-panel').hidden = id !== name;
}

async function settings() {
  terms = await handoffFetch('pharmacy-terms');
  if (!terms.ok) return;
  $('callbacks').checked = terms.callbacks;
  $('claim-terms').checked = terms.accepted;
  $('settings-terms').checked = terms.accepted;
  for (const item of document.querySelectorAll('.terms-version')) item.textContent = terms.version;
}

async function loadCases() {
  const reply = await handoffFetch('pharmacy-cases');
  if (!reply.ok) {
    allCases = [];
    result('Consultations indisponibles.');
    return false;
  }
  allCases = reply.cases.map((item) => ({ ...item }));
  return true;
}

function listCases() {
  const isClosed = $('case-group').value === 'closed';
  $('case-list').replaceChildren();
  const shown = allCases.filter(({ status }) => closed.has(status) === isClosed);
  for (const item of shown) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const appointment = appointmentDate(item);
    button.textContent = (appointment ? `Rendez-vous ${shortDate(appointment)} ${timeLabel(appointment)} · ` : '')
      + (item.callback ? 'Rappel demandé · ' : '') + consultationStates[item.status]
      + ' · ' + new Date(item.updatedAt).toLocaleString('fr-CA');
    button.addEventListener('click', () => void openCase(item.id));
    row.append(button);
    $('case-list').append(row);
  }
  if (!shown.length) {
    const row = document.createElement('li');
    row.textContent = 'Aucune consultation.';
    $('case-list').append(row);
  }
}

function renderMonth() {
  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  $('month-title').textContent = new Intl.DateTimeFormat('fr-CA', { month: 'long', year: 'numeric' }).format(monthCursor);
  const counts = new Map();
  for (const item of allCases) {
    const date = appointmentDate(item);
    if (!date) continue;
    const key = dayKey(date);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const grid = $('month-grid');
  grid.replaceChildren();
  const leading = (new Date(year, month, 1).getDay() + 6) % 7;
  const total = new Date(year, month + 1, 0).getDate();
  for (let index = 0; index < leading; index += 1) {
    const blank = document.createElement('span');
    blank.className = 'month-blank';
    grid.append(blank);
  }
  for (let day = 1; day <= total; day += 1) {
    const date = new Date(year, month, day);
    const key = dayKey(date);
    const count = counts.get(key) ?? 0;
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'month-day' + (key === selectedDay ? ' selected' : '');
    cell.dataset.day = key;
    cell.setAttribute('aria-label', `${dateLabel(date)}, ${count} rendez-vous`);
    const number = document.createElement('span');
    number.className = 'day-number';
    number.textContent = String(day);
    cell.append(number);
    if (count) {
      const badge = document.createElement('span');
      badge.className = 'day-count';
      badge.textContent = String(count);
      cell.append(badge);
    }
    cell.addEventListener('click', () => {
      selectedDay = key;
      renderMonth();
      renderSchedule();
    });
    grid.append(cell);
  }
  const trailing = (7 - ((leading + total) % 7)) % 7;
  for (let index = 0; index < trailing; index += 1) {
    const blank = document.createElement('span');
    blank.className = 'month-blank';
    grid.append(blank);
  }
  $('month-message').textContent = '';
}

function renderSchedule() {
  const date = new Date(`${selectedDay}T12:00:00`);
  $('schedule-date-title').textContent = dateLabel(date);
  const items = allCases.filter((item) => {
    const date = appointmentDate(item);
    return date && dayKey(date) === selectedDay;
  }).sort((left, right) => appointmentDate(left) - appointmentDate(right));
  $('day-summary').textContent = `${items.length} rendez-vous`;
  const list = $('schedule-list');
  list.replaceChildren();
  for (const item of items) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${timeLabel(appointmentDate(item))} · ${statusLabel(item)}`;
    button.addEventListener('click', () => {
      panel('cases');
      void openCase(item.id);
    });
    row.append(button);
    list.append(row);
  }
  $('schedule-empty').hidden = items.length > 0;
  $('schedule-empty').textContent = items.length ? '' : 'Aucun rendez-vous à cette date.';
}

function renderHistory() {
  const list = $('history-list');
  list.replaceChildren();
  const items = allCases.slice().sort((left, right) => caseDate(right) - caseDate(left));
  for (const item of items) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${shortDate(caseDate(item))} · ${timeLabel(caseDate(item))} · ${statusLabel(item)}`;
    button.addEventListener('click', () => {
      panel('cases');
      void openCase(item.id);
    });
    row.append(button);
    list.append(row);
  }
  $('history-empty').hidden = items.length > 0;
  $('history-empty').textContent = items.length ? '' : 'Aucune consultation dans l’historique.';
}

async function openCase(id) {
  selected = id;
  $('case-detail').hidden = true;
  $('case-answers').replaceChildren();
  const reply = await handoffFetch('pharmacy-case', { id });
  if (selected !== id) return;
  if (!reply.ok) return result('Cette consultation est indisponible.');
  const details = await handoffFetch('config?lang=fr');
  if (selected !== id || !details.ok) return;
  renderAnswers($('case-answers'), reply.form, details.definition);
  renderAddenda($('case-addenda'), reply.addenda ?? [], 'fr', 'Ajout du');
  $('case-addenda-block').hidden = !(reply.addenda ?? []).length;
  $('identity-alert').hidden = !needsIdentityConfirmation(reply.form);
  $('case-state').value = reply.status;
  $('case-appointment-at').value = appointmentInput(reply.appointmentAt);
  $('appointment-status').textContent = '';
  $('case-detail').hidden = false;
}

async function saveSettings(accept, callbacks) {
  if (!terms?.ok) return false;
  const reply = await handoffFetch('pharmacy-settings', { callbacks, ...(accept ? { accept: terms.hash } : {}) });
  if (reply.ok) await settings();
  return reply.ok;
}

function onClick(id, work) {
  $(id).addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    $(id).disabled = true;
    result('');
    try { await work(); } finally { busy = false; $(id).disabled = false; }
  });
}

async function init() {
  const signup = document.querySelector('#signin-link a');
  if (pending) signup.href += '#r=' + pending;
  const reply = await handoffFetch('pharmacy-self');
  if (!reply.ok) return;
  $('closed').hidden = $('signin-link').hidden = true;
  $('address').textContent = reply.pharmacy.address;
  $('profile-phone').textContent = reply.pharmacy.phone;
  $('claim-ref').value = pending;
  $('case-state').replaceChildren(...Object.entries(consultationStates).map(([value, label]) => new Option(label, value)));
  // Wire the panel tabs before the dashboard is visible so an immediate click is never lost.
  for (const button of document.querySelectorAll('[data-panel]')) button.addEventListener('click', () => panel(button.dataset.panel));
  $('case-group').addEventListener('change', () => {
    selected = null;
    $('case-detail').hidden = true;
    $('case-answers').replaceChildren();
    listCases();
  });
  $('month-prev').addEventListener('click', () => {
    monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1);
    renderMonth();
  });
  $('month-next').addEventListener('click', () => {
    monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1);
    renderMonth();
  });
  onClick('claim-confirm', async () => {
    if (!terms?.ok) return result('Conditions indisponibles.');
    if (!$('claim-terms').checked) return result('Acceptez les conditions de participation.');
    if (!terms.accepted && !await saveSettings(true, terms.callbacks)) return result('Conditions indisponibles.');
    const reply = await handoffFetch('pharmacy-claim', { ref: $('claim-ref').value.trim(), confirm: true });
    if (reply?.ok !== true) {
      const unavailable = ['intake-unavailable', 'relay-unavailable', 'relay-binding-missing'].includes(reply?.code);
      const refused = reply?.ok === false && typeof reply.code === 'string' && !unavailable;
      return result(refused ? 'Cette demande ne peut pas être ajoutée.' : 'Impossible de confirmer l’ajout. Réessayez.');
    }
    $('claim-ref').value = '';
    history.replaceState(null, '', location.pathname);
    $('case-group').value = 'open';
    panel('cases');
    await loadCases();
    listCases();
    renderMonth();
    renderSchedule();
    renderHistory();
    await openCase(reply.id);
    result('Demande ajoutée.', true);
  });
  onClick('save-settings', async () => {
    const saved = await saveSettings($('settings-terms').checked, $('callbacks').checked);
    result(saved ? 'Paramètres enregistrés.' : 'Acceptez les conditions de participation.', true);
  });
  onClick('save-state', async () => {
    const reply = await handoffFetch('pharmacy-state', { id: selected, status: $('case-state').value });
    if (reply.ok) {
      if (closed.has($('case-state').value) !== ($('case-group').value === 'closed')) {
        $('case-detail').hidden = true;
        $('case-answers').replaceChildren();
        selected = null;
      }
      await loadCases();
      listCases();
      renderMonth();
      renderSchedule();
      renderHistory();
    }
    result(reply.ok ? 'État enregistré.' : 'Impossible d’enregistrer l’état.', true);
  });
  const saveAppointment = async (appointmentAt, success, failure) => {
    if (!selected) return result('Choisissez une consultation.', true);
    const reply = await handoffFetch('pharmacy-appointment', { id: selected, appointmentAt });
    if (!reply.ok) return result(failure, true);
    await loadCases();
    listCases();
    renderMonth();
    renderSchedule();
    renderHistory();
    $('appointment-status').textContent = success;
    result(success, true);
  };
  onClick('save-appointment', async () => {
    const value = $('case-appointment-at').value;
    const at = value ? new Date(value).getTime() : NaN;
    if (!Number.isFinite(at)) return result('Indiquez une date et une heure valides.', true);
    await saveAppointment(at, 'Rendez-vous enregistré.', 'Impossible d’enregistrer le rendez-vous.');
  });
  onClick('clear-appointment', async () => {
    $('case-appointment-at').value = '';
    await saveAppointment(null, 'Rendez-vous retiré.', 'Impossible de retirer le rendez-vous.');
  });
  onClick('signout', async () => {
    if ((await handoffFetch('pharmacy-signout', {})).ok) location.assign('/connexion');
  });
  await settings();
  await loadCases();
  renderMonth();
  renderSchedule();
  renderHistory();
  listCases();
  $('dashboard').hidden = false;
  panel(pending ? 'claim' : 'schedule');
}

void init();
