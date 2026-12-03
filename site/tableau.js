import { downloadQrPng, drawHandoff, handoffFetch } from '/consultation-handoff.js';
import { LAB_PANELS, computeDashboardMetrics, calculateAge, buildZeroPiiAiBrief, formatZeroPiiAiBriefText, parseWeightInput, parseHeightInput, formatWeightDual, formatHeightDual } from '/relay/v1/clinical-metrics.js';
import { consultationStates, needsIdentityConfirmation, renderAddenda, renderAnswers, renderPharmacistSummary, formatCompactDateTime } from '/consultation-display.js';

const $ = (id) => document.getElementById(id);
function parsePendingClaim() {
  try {
    const h = new URLSearchParams(String(location.hash ?? '').replace(/^#/, ''));
    const q = (h.get('q') ?? '').trim();
    if (q.startsWith('PSQ1:')) return q;
    const v = (h.get('v') ?? '').trim();
    if (v.startsWith('PSV1:')) return v;
    const r = (h.get('r') ?? '').trim();
    if (/^[a-f0-9]{64}$/.test(r)) return r;
  } catch { /* ignore */ }
  try {
    const stored = String(sessionStorage.getItem('ps_pending_claim_ref') ?? '').trim();
    if (stored.startsWith('PSQ1:') || stored.startsWith('PSV1:') || /^[a-f0-9]{64}$/.test(stored)) return stored;
  } catch { /* storage blocked */ }
  return '';
}
function claimHashSuffix(claim) {
  if (!claim) return '';
  if (claim.startsWith('PSQ1:')) return '#q=' + encodeURIComponent(claim);
  if (claim.startsWith('PSV1:')) return '#v=' + encodeURIComponent(claim);
  if (/^[a-f0-9]{64}$/.test(claim)) return '#r=' + claim;
  return '';
}
const pending = parsePendingClaim();
try { sessionStorage.removeItem('ps_pending_claim_ref'); } catch { /* storage blocked */ }
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

const TORONTO = 'America/Toronto';
const closed = new Set(['done', 'cancelled', 'unreachable']);
const APPROACH_LABELS = { counter: 'Comptoir', phone: 'Téléphone', assisted: 'Assisté', tablet: 'Tablette', web: 'En ligne' };
const APPROACH_FORM_LABELS = {
  web: 'Rempli en ligne',
  counter: 'Rempli au comptoir',
  phone: 'Rempli par téléphone',
  assisted: 'Rempli au comptoir (mode assisté)',
  tablet: 'Rempli sur tablette (kiosque)',
};
const URGENCY_LABELS = { urgent: 'Urgent', 'semi-urgent': 'Semi-urgent', 'non-urgent': 'Non urgent' };
const URGENCY_ORDER = { urgent: 0, 'semi-urgent': 1, 'non-urgent': 2 };
const ACT_LABELS = { 'suivi-clinique': 'Suivi clinique', vaccination: 'Vaccination', labo: 'Labo', autre: 'Autre' };
const PROGRESS_STEPS = [
  { id: 'patient_form', label: 'Formulaire patient', target: 'section-patient-form' },
  { id: 'tech_confirmed', label: 'Collecte technicien', target: 'section-tech-intake' },
  { id: 'pharmacist_eval', label: 'Évaluation du pharmacien', target: 'section-pharmacist-eval' },
  { id: 'intervention', label: 'Intervention', target: 'section-intervention' },
  { id: 'documentation', label: 'Documentation', target: 'section-documentation' },
  { id: 'follow_up', label: 'Suivi(s)', target: 'section-followups' },
  { id: 'completed', label: 'Complété', target: 'section-closure' },
];
const PL67_DIMENSIONS = [
  { id: 'clinicalJudgment', select: 'pl67-dim-clinical' },
  { id: 'professionalAuthority', select: 'pl67-dim-authority' },
  { id: 'reimbursementEligibility', select: 'pl67-dim-reimbursement' },
  { id: 'claimSubmissionPayment', select: 'pl67-dim-claim' },
];
const PL67_STATES = ['unknown', 'needs-information', 'pharmacist-confirmed', 'not-applicable'];
const WEEK_DAYS = [
  { key: 'mon', label: 'Lundi' }, { key: 'tue', label: 'Mardi' }, { key: 'wed', label: 'Mercredi' },
  { key: 'thu', label: 'Jeudi' }, { key: 'fri', label: 'Vendredi' }, { key: 'sat', label: 'Samedi' },
  { key: 'sun', label: 'Dimanche' },
];
const DEFAULT_HOURS = {
  slotMinutes: 30,
  days: {
    mon: { open: true, start: '09:00', end: '18:00' },
    tue: { open: true, start: '09:00', end: '18:00' },
    wed: { open: true, start: '09:00', end: '18:00' },
    thu: { open: true, start: '09:00', end: '18:00' },
    fri: { open: true, start: '09:00', end: '18:00' },
    sat: { open: true, start: '09:00', end: '17:00' },
    sun: { open: true, start: '10:00', end: '17:00' },
  },
};

let terms;
let selected = null;
let selectedCase = null;
let busy = false;
let allCases = [];
let allFollowUps = [];
let openingHours = JSON.parse(JSON.stringify(DEFAULT_HOURS));
let monthCursor = new Date();
let createMode = 'counter';
let selectedSlotStartsAt = 0;
let caseUrgencyFilter = 'all';
let activeLabPanel = null;
let activeVault = null;
let dashboardBound = false;
let vaultGateBound = false;
let vaultModules = null;
let selectedAdapter = null;
let currentKioskToken = null;
let pendingRestore = null;
let scanStream = null;
let scanActive = false;
let syncRefreshQueue = Promise.resolve();

const api = (action, payload) => (activeVault ? activeVault.dispatch(action, payload) : handoffFetch(action, payload));

const pad = (value) => String(value).padStart(2, '0');
const dayKey = (date) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
let selectedDay = dayKey(new Date());

const torontoOffsetFmt = new Intl.DateTimeFormat('en-US', { timeZone: TORONTO, timeZoneName: 'longOffset' });
function torontoOffsetMsAt(ms) {
  const name = torontoOffsetFmt.formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT-05:00';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * ((Number(match[2]) * 60 + Number(match[3])) * 60_000) : -5 * 3_600_000;
}
function torontoEpoch(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ''));
  if (!match) return NaN;
  const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  const first = guess - torontoOffsetMsAt(guess);
  return guess - torontoOffsetMsAt(first);
}

const caseDate = (item) => new Date(item.createdAt ?? item.updatedAt);
const appointmentDate = (item) => (Number.isFinite(item.appointmentAt) ? new Date(item.appointmentAt) : null);
const appointmentInput = (ms) => {
  if (!Number.isFinite(ms)) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};

const dateLabel = (date) => new Intl.DateTimeFormat('fr-CA', {
  timeZone: TORONTO, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
}).format(date);
const shortDate = (date) => new Intl.DateTimeFormat('fr-CA', { timeZone: TORONTO, dateStyle: 'medium' }).format(date);
const timeLabel = (date) => new Intl.DateTimeFormat('fr-CA', { timeZone: TORONTO, hour: '2-digit', minute: '2-digit' }).format(date);
const statusLabel = (item) => `${consultationStates[item.status] ?? item.status}${item.callback ? ' · Rappel demandé' : ''}`;
const cardStatusLabel = (item) => `${item.callback ? 'Rappel demandé · ' : ''}${consultationStates[item.status] ?? item.status}`;

// The page harness strips module imports and renders with plain fakes; every helper that depends on
// an imported module stays behind a typeof guard so a missing stub can never throw at render time.
const compactWhen = (value) => (typeof formatCompactDateTime === 'function' ? formatCompactDateTime(value) : '');
const ageOf = (dob) => (typeof calculateAge === 'function' ? calculateAge(dob) : null);

function el(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined && value !== null && value !== '') element.textContent = String(value);
  return element;
}

const numberOrNull = (value) => {
  const number = Number(value);
  return value === '' || value === null || value === undefined || !Number.isFinite(number) || number <= 0 ? null : number;
};

function bioWeightKg(id) {
  const node = $(id);
  const raw = node?.value ?? '';
  if (typeof parseWeightInput === 'function') {
    const parsed = parseWeightInput(raw, { preferredUnit: node?.dataset?.unitOverride || null });
    return parsed.ok && !parsed.empty ? parsed.kg : null;
  }
  return numberOrNull(raw);
}

function bioHeightCm(id) {
  const node = $(id);
  const raw = node?.value ?? '';
  if (typeof parseHeightInput === 'function') {
    const parsed = parseHeightInput(raw, { preferredUnit: node?.dataset?.unitOverride || null });
    return parsed.ok && !parsed.empty ? parsed.cm : null;
  }
  return numberOrNull(raw);
}

function syncBioRow(row) {
  const inputId = row?.dataset?.bioFor;
  const kind = row?.dataset?.bioKind;
  const node = inputId ? $(inputId) : null;
  const live = inputId ? $(`${inputId}-live`) : null;
  if (!node) return;
  const override = node.dataset?.unitOverride || null;
  const parsed = kind === 'weight'
    ? (typeof parseWeightInput === 'function' ? parseWeightInput(node.value, { preferredUnit: override }) : null)
    : (typeof parseHeightInput === 'function' ? parseHeightInput(node.value, { preferredUnit: override }) : null);
  if (!parsed) {
    if (live) live.textContent = '';
    return;
  }
  const active = parsed.empty ? (override || '') : (parsed.unit === 'ft-in' ? 'in' : (parsed.unit || ''));
  for (const pill of row.querySelectorAll('.bio-unit-pill')) {
    pill.setAttribute('aria-pressed', String(Boolean(active) && pill.dataset.bioUnit === active));
  }
  if (!live) return;
  if (parsed.empty) {
    live.textContent = '';
    live.removeAttribute('data-invalid');
    return;
  }
  if (!parsed.ok) {
    live.textContent = 'Format invalide';
    live.dataset.invalid = 'true';
    return;
  }
  live.removeAttribute('data-invalid');
  const dual = kind === 'weight'
    ? (typeof formatWeightDual === 'function' ? formatWeightDual(parsed.kg, 'fr') : `${parsed.kg} kg`)
    : (typeof formatHeightDual === 'function' ? formatHeightDual(parsed.cm, 'fr') : `${parsed.cm} cm`);
  live.textContent = dual ? `= ${dual}${parsed.autoDetected ? ' (auto)' : ''}` : '';
}

function refreshBioPreviews() {
  for (const row of document.querySelectorAll('.bio-unit-row[data-bio-for]')) syncBioRow(row);
}

function wireBioRows() {
  for (const row of document.querySelectorAll('.bio-unit-row[data-bio-for]')) {
    const input = $(row.dataset.bioFor);
    if (!input) continue;
    input.addEventListener('input', () => {
      syncBioRow(row);
      if (row.dataset.bioFor === 'tech-weight' || row.dataset.bioFor === 'tech-height') renderCalcScores(selectedCase);
    });
    for (const pill of row.querySelectorAll('.bio-unit-pill')) {
      pill.addEventListener('click', () => {
        const unit = pill.dataset.bioUnit || '';
        input.dataset.unitOverride = input.dataset.unitOverride === unit ? '' : unit;
        syncBioRow(row);
        if (row.dataset.bioFor === 'tech-weight' || row.dataset.bioFor === 'tech-height') renderCalcScores(selectedCase);
      });
    }
  }
}
const triStateOf = (value) => (value === 'yes' ? true : value === 'no' ? false : null);
const updatedMs = (item) => {
  const time = new Date(item?.updatedAt ?? item?.createdAt ?? 0).getTime();
  return Number.isFinite(time) ? time : 0;
};
const urgencyRank = (urgency) => URGENCY_ORDER[urgency] ?? 2;

function text(id, value) {
  const node = $(id);
  if (node) node.textContent = value ?? '';
}

function result(msg, focus = false) {
  const el = $('result');
  if (!el) return;
  el.textContent = msg;
  if (focus) el.focus?.();
}

function panel(name) {
  for (const id of ['schedule', 'cases', 'claim', 'history', 'settings']) {
    const node = $(`${id}-panel`);
    if (node) node.hidden = id !== name;
  }
  for (const button of document.querySelectorAll('[data-panel]')) {
    button.setAttribute('aria-pressed', String(button.dataset.panel === name));
  }
}

function showModal(dialog, open) {
  if (!dialog) return;
  if (open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  } else {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
}

function makeUrgencyPill(urgency, isCompleted = false) {
  const pill = document.createElement('span');
  pill.className = 'urgency-pill';
  if (isCompleted) {
    pill.dataset.status = 'completed';
    pill.textContent = 'Complété';
  } else {
    const level = URGENCY_LABELS[urgency] ? urgency : 'non-urgent';
    pill.dataset.urgency = level;
    pill.textContent = URGENCY_LABELS[level];
  }
  return pill;
}

// ---- 1-click color-coded urgency radiogroups ------------------------------------------------
function readUrgencyGroup(groupId, fallback = 'non-urgent') {
  const group = $(groupId);
  if (!group) return fallback;
  const buttons = group.querySelectorAll?.('[data-urgency-choice]') ?? [];
  for (const button of buttons) {
    const pressed = button.getAttribute?.('aria-checked') === 'true' || button.getAttribute?.('aria-pressed') === 'true';
    if (pressed && URGENCY_LABELS[button.dataset.urgencyChoice]) return button.dataset.urgencyChoice;
  }
  return fallback;
}

function setUrgencyGroup(groupId, urgency) {
  const level = URGENCY_LABELS[urgency] ? urgency : 'non-urgent';
  const group = $(groupId);
  if (!group) return;
  for (const button of group.querySelectorAll?.('[data-urgency-choice]') ?? []) {
    const active = button.dataset.urgencyChoice === level;
    button.setAttribute('aria-checked', String(active));
    button.setAttribute('aria-pressed', String(active));
    if (button.classList) button.classList.toggle('is-selected', active);
  }
}

function wireUrgencyGroup(groupId, onChange) {
  const group = $(groupId);
  if (!group) return;
  for (const button of group.querySelectorAll?.('[data-urgency-choice]') ?? []) {
    button.addEventListener('click', () => {
      setUrgencyGroup(groupId, button.dataset.urgencyChoice);
      onChange?.(button.dataset.urgencyChoice);
    });
  }
}

function focusSection(id) {
  const section = $(id);
  if (!section) return;
  section.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  section.focus?.({ preventScroll: true });
  section.classList?.add('section-flash');
  const timer = globalThis.setTimeout?.(() => section.classList?.remove('section-flash'), 1200);
  if (timer === undefined) section.classList?.remove('section-flash');
}

function weekdayKeyForDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr ?? ''));
  if (!m) return 'mon';
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)).getUTCDay();
  return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][day];
}

function generateAvailableSlots(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr ?? ''))) return { open: false, slots: [] };
  const cfg = openingHours?.days?.[weekdayKeyForDate(dateStr)];
  if (!cfg?.open) return { open: false, slots: [] };
  const step = Number(openingHours?.slotMinutes || 30);
  const toMin = (hhmm) => {
    const match = /^(\d{2}):(\d{2})$/.exec(String(hhmm ?? ''));
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  };
  const startMin = toMin(cfg.start);
  const endMin = toMin(cfg.end);
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || step <= 0 || startMin >= endMin) {
    return { open: false, slots: [] };
  }
  const booked = new Set([
    ...allCases.filter((c) => c.status !== 'cancelled' && Number.isFinite(c.appointmentAt)).map((c) => Number(c.appointmentAt)),
    ...allFollowUps.filter((f) => f.status === 'pending' && Number.isFinite(f.appointmentAt)).map((f) => Number(f.appointmentAt)),
  ]);
  const slots = [];
  for (let min = startMin; min < endMin; min += step) {
    const ts = torontoEpoch(`${dateStr}T${pad(Math.floor(min / 60))}:${pad(min % 60)}`);
    if (!Number.isSafeInteger(ts) || booked.has(ts)) continue;
    slots.push({ startsAt: ts, label: timeLabel(new Date(ts)) });
  }
  return { open: true, slots };
}

function populateSlotSelect(selectId, dateStr, preferred = 0) {
  const select = $(selectId);
  if (!select) return;
  const { open, slots } = generateAvailableSlots(dateStr);
  const previous = select.value;
  select.replaceChildren();
  select.append(new Option(!open ? 'Pharmacie fermée' : (slots.length ? '—' : 'Aucun créneau disponible'), ''));
  for (const slot of slots) {
    select.append(new Option(slot.label, String(slot.startsAt)));
  }
  const target = preferred ? String(preferred) : previous;
  if (target && [...select.options].some((o) => o.value === target)) select.value = target;
  else select.value = '';
}

function renderOpeningHours() {
  const host = $('opening-hours-grid');
  if (!host) return;
  if ($('hours-slot-minutes')) $('hours-slot-minutes').value = String(openingHours.slotMinutes ?? 30);
  host.replaceChildren();
  for (const { key, label } of WEEK_DAYS) {
    const cfg = openingHours.days?.[key] ?? DEFAULT_HOURS.days[key];
    const row = document.createElement('div');
    row.className = 'hours-row';
    const nameEl = document.createElement('strong');
    nameEl.textContent = label;
    const checkWrap = document.createElement('label');
    checkWrap.className = 'inline-check';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.dataset.hoursDay = key;
    check.checked = Boolean(cfg.open);
    const span = document.createElement('span');
    span.textContent = cfg.open ? 'Ouvert' : 'Fermée';
    check.addEventListener('change', () => { span.textContent = check.checked ? 'Ouvert' : 'Fermée'; });
    checkWrap.append(check, span);
    const startInput = document.createElement('input');
    startInput.type = 'time';
    startInput.value = cfg.start ?? '09:00';
    startInput.dataset.hoursStart = key;
    const endInput = document.createElement('input');
    endInput.type = 'time';
    endInput.value = cfg.end ?? '18:00';
    endInput.dataset.hoursEnd = key;
    row.append(nameEl, checkWrap, startInput, endInput);
    host.append(row);
  }
}

async function settings() {
  terms = await api('pharmacy-terms');
  if (!terms.ok) return;
  if ($('callbacks')) $('callbacks').checked = terms.callbacks;
  if ($('claim-terms')) $('claim-terms').checked = terms.accepted;
  if ($('settings-terms')) $('settings-terms').checked = terms.accepted;
  for (const item of document.querySelectorAll('.terms-version')) item.textContent = terms.version;
}

async function loadHours() {
  const reply = await api('pharmacy-hours');
  if (reply?.ok && reply.openingHours) {
    openingHours = reply.openingHours;
    renderOpeningHours();
    populateSlotSelect('quick-time', $('quick-date')?.value || selectedDay, selectedSlotStartsAt);
  }
}

async function loadCases() {
  const reply = await api('pharmacy-cases');
  if (!reply.ok) {
    allCases = [];
    result('Consultations indisponibles.');
    return false;
  }
  allCases = (reply.cases ?? []).map((item) => ({ ...item }));
  return true;
}

async function loadFollowUps() {
  const reply = await api('pharmacy-followups');
  allFollowUps = reply?.ok ? (reply.followUps ?? []) : [];
}

function listCases() {
  const listEl = $('case-list');
  if (!listEl) return;
  const group = $('case-group')?.value || 'open';
  const sort = $('case-sort')?.value || 'urgency';
  listEl.replaceChildren();

  let shown = allCases.filter(({ status }) => (group === 'all' ? true : closed.has(status) === (group === 'closed')));
  if (caseUrgencyFilter !== 'all') {
    shown = shown.filter((item) => (item.urgency ?? 'non-urgent') === caseUrgencyFilter);
  }
  shown = shown.slice().sort((left, right) => {
    if (sort === 'recent') return updatedMs(right) - updatedMs(left);
    if (sort === 'oldest') return updatedMs(left) - updatedMs(right);
    const byUrgency = urgencyRank(left.urgency) - urgencyRank(right.urgency);
    return byUrgency !== 0 ? byUrgency : updatedMs(right) - updatedMs(left);
  });

  for (const item of shown) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'case-card-btn';
    button.dataset.urgency = closed.has(item.status) ? 'closed' : (URGENCY_LABELS[item.urgency] ? item.urgency : 'non-urgent');

    const head = el('span', 'case-card-head');
    head.append(el('strong', 'case-card-name', item.patientName || 'Patient sans nom'));
    head.append(makeUrgencyPill(item.urgency, item.status === 'done'));
    head.append(el('span', 'case-chip', APPROACH_FORM_LABELS[item.approach] ?? APPROACH_FORM_LABELS.web));
    head.append(el('span', 'case-chip case-chip-status', cardStatusLabel(item)));

    const appointment = appointmentDate(item);
    const meta = [
      appointment ? `Rendez-vous ${shortDate(appointment)} ${timeLabel(appointment)}` : null,
      compactWhen(item.updatedAt ?? item.createdAt),
    ].filter(Boolean).join(' · ');
    head.append(el('span', 'case-card-time', meta));
    button.append(head);
    if (item.reason) button.append(el('span', 'case-card-reason', item.reason));

    button.addEventListener('click', () => void openCase(item.id));
    row.append(button);
    listEl.append(row);
  }
  if (!shown.length) {
    const row = document.createElement('li');
    row.textContent = 'Aucune consultation.';
    listEl.append(row);
  }
}

function renderMonth() {
  const grid = $('month-grid');
  if (!grid) return;
  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  text('month-title', new Intl.DateTimeFormat('fr-CA', { month: 'long', year: 'numeric' }).format(monthCursor));
  const counts = new Map();
  for (const item of allCases) {
    const date = appointmentDate(item);
    if (!date) continue;
    const key = dayKey(date);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const fu of allFollowUps) {
    if (fu.status !== 'pending') continue;
    const key = Number.isFinite(fu.appointmentAt) ? dayKey(new Date(fu.appointmentAt)) : fu.dueOn;
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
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
    cell.setAttribute('aria-pressed', String(key === selectedDay));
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
      if ($('staff-date')) $('staff-date').value = key;
      if ($('quick-date')) $('quick-date').value = key;
      populateSlotSelect('quick-time', key, 0);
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
  text('month-message', '');
}

function renderSchedule() {
  const list = $('schedule-list');
  if (!list) return;
  const date = new Date(`${selectedDay}T12:00:00`);
  text('schedule-date-title', dateLabel(date));
  const search = ($('queue-search')?.value ?? '').trim().toLowerCase();
  const statusFilter = $('filter-status')?.value ?? 'all';
  const approachFilter = $('filter-approach')?.value ?? 'all';
  const urgencyFilter = $('filter-urgency')?.value ?? 'all';
  const allDates = Boolean($('filter-all-dates')?.checked);
  const sortMode = $('filter-sort')?.value === 'urgency' ? 'urgency' : 'time';

  const matchSearch = (parts) => !search || parts.filter(Boolean).join(' ').toLowerCase().includes(search);

  const caseItems = urgencyFilter === 'followup' ? [] : allCases.filter((item) => {
    const appt = appointmentDate(item);
    const itemDay = appt ? dayKey(appt) : dayKey(caseDate(item));
    if (!allDates && (!appt ? itemDay !== selectedDay : dayKey(appt) !== selectedDay)) return false;
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (approachFilter !== 'all' && (item.approach ?? 'web') !== approachFilter) return false;
    if (['urgent', 'semi-urgent', 'non-urgent'].includes(urgencyFilter) && (item.urgency ?? 'non-urgent') !== urgencyFilter) return false;
    return matchSearch([item.patientName, item.phone, item.reason, item.id]);
  }).map((item) => ({
    kind: 'case',
    sortAt: appointmentDate(item)?.getTime() ?? caseDate(item).getTime(),
    item,
  }));

  const fuItems = (approachFilter !== 'all' || (statusFilter !== 'all' && statusFilter !== 'received' && statusFilter !== 'done'))
    ? []
    : allFollowUps.filter((fu) => {
      if (fu.status === 'cancelled') return false;
      const fuDay = Number.isFinite(fu.appointmentAt) ? dayKey(new Date(fu.appointmentAt)) : fu.dueOn;
      if (!allDates && fuDay !== selectedDay) return false;
      if (statusFilter === 'done' && fu.status !== 'completed') return false;
      if (['urgent', 'semi-urgent', 'non-urgent'].includes(urgencyFilter) && fu.urgency !== urgencyFilter) return false;
      return matchSearch([fu.patientFirstName, fu.patientLastName, fu.patientPhone, fu.rxNumber, fu.actType]);
    }).map((fu) => ({
      kind: 'followup',
      sortAt: Number.isFinite(fu.appointmentAt) ? fu.appointmentAt : torontoEpoch(`${fu.dueOn}T09:00`),
      item: fu,
    }));

  const rankOf = (entry) => (entry.kind === 'followup'
    ? urgencyRank(entry.item.urgency)
    : (entry.item.status === 'done' ? 3 : urgencyRank(entry.item.urgency)));
  const combined = [...caseItems, ...fuItems].sort((a, b) => {
    if (sortMode === 'urgency') {
      const byUrgency = rankOf(a) - rankOf(b);
      if (byUrgency !== 0) return byUrgency;
    }
    return a.sortAt - b.sortAt;
  });
  text('day-summary', `${combined.length} élément(s)`);
  list.replaceChildren();

  for (const entry of combined) {
    const row = document.createElement('li');
    row.className = 'appointment-item';
    if (entry.kind === 'followup') {
      const fu = entry.item;
      row.dataset.urgency = fu.urgency ?? 'non-urgent';
      if (fu.status === 'completed') row.dataset.status = 'completed';
      const time = document.createElement('span');
      time.className = 'slot-time';
      time.textContent = Number.isFinite(fu.appointmentAt) ? timeLabel(new Date(fu.appointmentAt)) : (fu.dueOn ?? '—');
      const body = document.createElement('div');
      const title = document.createElement('strong');
      const occ = fu.plannedCount > 1 && fu.occurrenceIndex ? ` (#${fu.occurrenceIndex}/${fu.plannedCount})` : '';
      title.textContent = `${fu.patientFirstName ?? ''} ${fu.patientLastName ?? ''}`.trim() || 'Suivi clinique';
      const meta = document.createElement('div');
      meta.className = 'slot-meta';
      meta.append(makeUrgencyPill(fu.urgency, fu.status === 'completed'), document.createTextNode(' '));
      meta.append(document.createTextNode([
        `Suivi${occ}`,
        ACT_LABELS[fu.actType] ?? fu.actType,
        fu.rxNumber ? `Rx ${fu.rxNumber}` : null,
      ].filter(Boolean).join(' · ')));
      body.append(title, meta);
      const actions = document.createElement('div');
      actions.className = 'actions';
      if (fu.status === 'pending') {
        const completeBtn = document.createElement('button');
        completeBtn.type = 'button';
        completeBtn.className = 'secondary';
        completeBtn.textContent = 'Compléter';
        completeBtn.addEventListener('click', async () => {
          const r = await api('pharmacy-followup-update', { id: fu.id, status: 'completed' });
          if (r?.ok) {
            await loadFollowUps();
            renderMonth();
            renderSchedule();
            result('Suivi complété.');
          }
        });
        actions.append(completeBtn);
      }
      if (fu.caseId) {
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'secondary';
        openBtn.textContent = 'Ouvrir dossier';
        openBtn.addEventListener('click', () => { panel('cases'); void openCase(fu.caseId); });
        actions.append(openBtn);
      }
      row.append(time, body, actions);
      list.append(row);
      continue;
    }
    const item = entry.item;
    const isCompleted = item.status === 'done';
    row.dataset.urgency = item.urgency ?? 'non-urgent';
    if (isCompleted) row.dataset.status = 'completed';
    const time = document.createElement('span');
    time.className = 'slot-time';
    const appt = appointmentDate(item);
    time.textContent = appt ? timeLabel(appt) : timeLabel(caseDate(item));
    const body = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = item.patientName || statusLabel(item);
    const meta = document.createElement('div');
    meta.className = 'slot-meta';
    meta.append(makeUrgencyPill(item.urgency, isCompleted), document.createTextNode(' '));
    meta.append(document.createTextNode([
      APPROACH_LABELS[item.approach] ?? 'En ligne',
      statusLabel(item),
      item.reason,
    ].filter(Boolean).join(' · ')));
    body.append(name, meta);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = 'Ouvrir';
    button.addEventListener('click', () => {
      panel('cases');
      void openCase(item.id);
    });
    row.append(time, body, button);
    list.append(row);
  }
  if ($('schedule-empty')) {
    $('schedule-empty').hidden = combined.length > 0;
    $('schedule-empty').textContent = combined.length ? '' : 'Aucun rendez-vous à cette date.';
  }

  const chips = $('open-slot-chips');
  if (chips) {
    chips.replaceChildren();
    const { slots } = generateAvailableSlots(selectedDay);
    for (const slot of slots) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = slot.label;
      chip.setAttribute('aria-pressed', String(selectedSlotStartsAt === slot.startsAt));
      chip.addEventListener('click', () => {
        selectedSlotStartsAt = slot.startsAt;
        if ($('quick-date')) $('quick-date').value = selectedDay;
        populateSlotSelect('quick-time', selectedDay, slot.startsAt);
        renderSchedule();
      });
      chips.append(chip);
    }
    if ($('open-slot-row')) $('open-slot-row').hidden = slots.length === 0;
  }
}

function renderHistory() {
  const list = $('history-list');
  if (!list) return;
  list.replaceChildren();
  const needle = ($('history-search')?.value ?? '').trim().toLowerCase();
  const items = allCases.filter((item) => !needle
    || [item.patientName, item.phone, item.reason, item.id].filter(Boolean).join(' ').toLowerCase().includes(needle))
    .slice().sort((left, right) => caseDate(right) - caseDate(left));
  for (const item of items) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const isCompleted = item.status === 'done';
    const who = item.patientName ? `${item.patientName} · ` : '';
    const app = APPROACH_LABELS[item.approach] ? `${APPROACH_LABELS[item.approach]} · ` : '';
    const urg = isCompleted ? 'Complété' : (URGENCY_LABELS[item.urgency] ?? 'Non urgent');
    button.textContent = `${compactWhen(caseDate(item))} · ${who}${app}${urg} · ${statusLabel(item)}`;
    button.addEventListener('click', () => {
      panel('cases');
      void openCase(item.id);
    });
    row.append(button);
    list.append(row);
  }
  if ($('history-empty')) {
    $('history-empty').hidden = items.length > 0;
    $('history-empty').textContent = items.length ? '' : 'Aucune consultation dans l’historique.';
  }
}

function renderCaseWorkflow(reply) {
  const host = $('workflow-progress-list');
  if (!host) return;
  host.replaceChildren();
  const overrides = reply?.workflowSteps ?? {};
  const clinical = reply?.clinical ?? {};
  const auto = {
    patient_form: true,
    tech_confirmed: Boolean(overrides.tech_confirmed || reply?.approach === 'assisted'),
    pharmacist_eval: Boolean(overrides.pharmacist_eval || reply?.status === 'callback' || reply?.status === 'done'),
    intervention: Boolean(overrides.intervention || clinical.intervention?.summary || clinical.intervention?.patientSummary),
    documentation: Boolean(overrides.documentation || clinical.documentation?.finalNote || (reply?.notes?.length ?? 0) > 0),
    follow_up: Boolean(overrides.follow_up || clinical.noFollowUpRequired === true || allFollowUps.some((f) => f.caseId === selected)),
    completed: reply?.status === 'done' || Boolean(overrides.completed),
  };
  const states = PROGRESS_STEPS.map((step) => ({
    ...step,
    done: typeof overrides[step.id] === 'boolean' ? overrides[step.id] : auto[step.id],
  }));
  const firstPending = states.findIndex((step) => !step.done);
  states.forEach((step, index) => {
    const li = document.createElement('li');
    li.className = 'workflow-step';
    const state = step.done ? 'done' : (index === firstPending ? 'current' : 'pending');
    li.dataset.state = state;
    const dot = el('span', 'workflow-step-dot', step.done ? '✓' : String(index + 1));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'workflow-step-nav';
    button.setAttribute('aria-label', `${step.label} — ${step.done ? 'Terminé' : state === 'current' ? 'En cours' : 'À faire'}`);
    const label = document.createElement('span');
    label.className = 'workflow-step-label';
    label.textContent = step.label;
    const sub = el('span', 'workflow-step-sub', step.done ? 'Terminé' : (state === 'current' ? 'En cours' : 'À faire'));
    label.append(sub);
    button.append(label);
    button.addEventListener('click', () => focusSection(step.target));
    li.append(dot, button);
    host.append(li);
  });
}

function renderCaseNotes(notes = []) {
  const host = $('case-notes-list');
  if (!host) return;
  host.replaceChildren();
  for (const n of notes) {
    const li = document.createElement('li');
    li.textContent = `${compactWhen(n.at)} — ${n.text}`;
    host.append(li);
  }
}

// ---- clinical metrics ------------------------------------------------------------------------
function metricsFor(reply = selectedCase) {
  if (!reply || typeof computeDashboardMetrics !== 'function') return null;
  const clinical = { ...(reply.clinical ?? {}) };
  const evaluation = { ...(clinical.evaluation ?? {}) };
  evaluation.smoker = triStateOf($('eval-smoker')?.value);
  evaluation.treatedHta = triStateOf($('eval-treated-hta')?.value);
  evaluation.frsModelAcknowledged = Boolean($('eval-frs-ack')?.checked);
  clinical.evaluation = evaluation;
  const weight = bioWeightKg('tech-weight');
  const height = bioHeightCm('tech-height');
  if (weight !== null || height !== null) {
    clinical.techBiometrics = {
      ...(clinical.techBiometrics ?? {}),
      ...(weight !== null ? { weightKg: weight } : {}),
      ...(height !== null ? { heightCm: height } : {}),
    };
  }
  return computeDashboardMetrics({ form: reply.form ?? {}, clinical });
}

function renderCalcScores(reply = selectedCase) {
  const host = $('calc-scores-grid');
  if (!host) return;
  host.replaceChildren();
  const metrics = metricsFor(reply);
  const format = (value, unit) => (value === null || value === undefined || value === '' ? 'Non disponible' : `${value}${unit ? ` ${unit}` : ''}`);
  const egfr = metrics?.egfrCkdEpi?.value;
  const labDfge = metrics?.dfge?.value;
  const dfgNote = egfr !== null && egfr !== undefined
    ? `CKD-EPI 2021${labDfge !== null && labDfge !== undefined ? ` · Labo ${labDfge}` : ''}`
    : (labDfge !== null && labDfge !== undefined ? 'DFGe du laboratoire' : 'Créatinine datée requise');
  const bmi = metrics?.bmi;
  const bmiCategory = { underweight: 'Maigreur', normal: 'Normal', overweight: 'Embonpoint', obese: 'Obésité' }[bmi?.category] ?? null;
  const cards = [
    { label: 'Âge', value: format(metrics?.age, 'ans'), note: 'Date de naissance exacte requise' },
    { label: 'IMC (BMI)', value: format(bmi?.value, 'kg/m²'), note: bmiCategory ?? 'Poids et taille requis' },
    { label: 'ClCr (Cockcroft-Gault)', value: format(metrics?.clcr?.value, 'mL/min'), note: metrics?.clcr?.value === null || metrics?.clcr?.value === undefined ? 'Créatinine datée, poids, sexe' : 'Estimation adulte' },
    { label: 'DFG / DFGe', value: format(egfr ?? labDfge, 'mL/min/1,73m²'), note: dfgNote },
    { label: 'FRS 10 ans', value: format(metrics?.frs?.score, '%'), note: metrics?.frs?.category ?? 'Modèle transcrit à confirmer' },
  ];
  for (const card of cards) {
    const box = el('div', 'calc-kpi-card');
    box.append(el('span', 'calc-kpi-label', card.label), el('span', 'calc-kpi-value', card.value), el('span', 'calc-kpi-note', card.note));
    host.append(box);
  }
}

function renderMetricsPreview(reply = selectedCase) {
  renderCalcScores(reply);
  if ($('ai-brief-preview')) $('ai-brief-preview').textContent = reply?.aiBriefText ?? reply?.aiBrief?.text ?? '';
  if ($('dkg-jsonld-preview')) $('dkg-jsonld-preview').textContent = reply?.dkgJsonLd ? JSON.stringify(reply.dkgJsonLd, null, 2) : '';
  if ($('email-summary-btn')) $('email-summary-btn').hidden = Boolean(activeVault) || !reply?.hasPatientEmail;
}

// ---- technician collection: vitals, labs ------------------------------------------------------
function renderVitals(vitals = []) {
  const host = $('vitals-list');
  if (!host) return;
  host.replaceChildren();
  if (!vitals.length) {
    host.append(el('li', 'muted small', 'Aucun signe vital enregistré.'));
    return;
  }
  for (const vital of vitals) {
    const li = el('li', 'vital-row');
    const parts = [vital.kind === 'glycemia' ? 'Glycémie' : 'Tension artérielle'];
    if (vital.kind === 'blood-pressure') {
      if (vital.sbp !== null && vital.sbp !== undefined) parts.push(`TA ${vital.sbp}${vital.dbp !== null && vital.dbp !== undefined ? `/${vital.dbp}` : ''} mmHg`);
      if (vital.pulse !== null && vital.pulse !== undefined) parts.push(`pouls ${vital.pulse}`);
    } else if (vital.glycemia !== null && vital.glycemia !== undefined) {
      parts.push(`${vital.glycemia} mmol/L`);
    }
    if (vital.measuredOn) parts.push(vital.measuredOn);
    if (vital.note) parts.push(vital.note);
    li.append(el('span', 'vital-text', parts.join(' · ')));
    const remove = el('button', 'secondary vital-delete', 'Retirer');
    remove.type = 'button';
    remove.addEventListener('click', () => void removeVital(vital.id));
    li.append(remove);
    host.append(li);
  }
}

function renderLabs(labs = []) {
  const host = $('labs-list');
  if (!host) return;
  host.replaceChildren();
  if (!labs.length) {
    host.append(el('li', 'muted small', 'Aucun laboratoire enregistré.'));
    return;
  }
  const analytes = typeof LAB_PANELS !== 'undefined' && Array.isArray(LAB_PANELS)
    ? LAB_PANELS.flatMap((panel) => panel.labs ?? []) : [];
  for (const row of labs) {
    const li = el('li', 'vital-row lab-row');
    const definition = analytes.find((entry) => entry.id === row.analyte);
    const name = definition?.label?.fr ?? row.analyte;
    const availability = row.availability === 'not-available' ? 'Non disponible' : row.availability === 'available' ? 'Disponible' : 'Non vérifié';
    const value = row.value ?? (row.availability === 'not-available' ? 'Non disponible' : '—');
    li.append(el('span', 'vital-text', `${name} · ${value}${row.unit ? ` ${row.unit}` : ''} · ${row.collectedOn ?? '—'} · ${availability}${row.source === 'dsq' ? ' · DSQ' : ' · Manuel'}`));
    const remove = el('button', 'secondary vital-delete', 'Retirer');
    remove.type = 'button';
    remove.addEventListener('click', () => void removeLab(row.id));
    li.append(remove);
    host.append(li);
  }
}

function renderLabPanels() {
  const host = $('lab-panels');
  if (!host) return;
  host.replaceChildren();
  if (typeof LAB_PANELS === 'undefined' || !Array.isArray(LAB_PANELS)) return;
  if (!activeLabPanel) activeLabPanel = LAB_PANELS[0]?.id ?? null;
  for (const panel of LAB_PANELS) {
    const chip = el('button', 'chip', panel?.label?.fr ?? panel?.id ?? '');
    chip.type = 'button';
    chip.dataset.panel = panel.id;
    chip.setAttribute('aria-pressed', String(activeLabPanel === panel.id));
    chip.addEventListener('click', () => {
      activeLabPanel = panel.id;
      if ($('lab-search')) $('lab-search').value = '';
      renderLabPanels();
      renderLabPanelBody();
    });
    host.append(chip);
  }
}

function renderLabPanelBody() {
  const host = $('lab-panel-body');
  if (!host) return;
  host.replaceChildren();
  if (typeof LAB_PANELS === 'undefined' || !Array.isArray(LAB_PANELS)) return;
  const search = ($('lab-search')?.value ?? '').trim().toLowerCase();
  if (!activeLabPanel) activeLabPanel = LAB_PANELS[0]?.id ?? null;
  const panels = search ? LAB_PANELS : LAB_PANELS.filter((panel) => panel.id === activeLabPanel);
  const entries = [];
  for (const panel of panels) {
    for (const entry of panel.labs ?? []) {
      if (search && !`${entry.label?.fr ?? ''} ${entry.label?.en ?? ''} ${entry.id}`.toLowerCase().includes(search)) continue;
      entries.push(entry);
    }
  }
  if (!entries.length) {
    host.append(el('p', 'muted small', 'Aucun analyte ne correspond à la recherche.'));
    return;
  }
  const table = el('table', 'lab-table');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['Analyte', 'Valeur', 'Unité', 'Date', 'Disponibilité', 'Source', '']) headRow.append(el('th', '', label));
  head.append(headRow);
  const body = document.createElement('tbody');
  const today = dayKey(new Date());
  for (const entry of entries) {
    const row = document.createElement('tr');
    row.append(el('td', 'lab-analyte', entry.label?.fr ?? entry.id));
    const valueInput = document.createElement('input');
    valueInput.type = 'text';
    valueInput.inputMode = 'decimal';
    valueInput.setAttribute('aria-label', `Valeur ${entry.label?.fr ?? entry.id}`);
    const valueCell = document.createElement('td');
    valueCell.append(valueInput);
    row.append(valueCell, el('td', 'lab-unit', entry.unit ?? ''));
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.value = today;
    dateInput.setAttribute('aria-label', `Date ${entry.label?.fr ?? entry.id}`);
    const dateCell = document.createElement('td');
    dateCell.append(dateInput);
    row.append(dateCell);
    const availability = el('select', '', '');
    availability.setAttribute('aria-label', `Disponibilité ${entry.label?.fr ?? entry.id}`);
    availability.append(new Option('Disponible', 'available'), new Option('Non disponible', 'not-available'), new Option('Non vérifié', 'not-checked'));
    const availabilityCell = document.createElement('td');
    availabilityCell.append(availability);
    row.append(availabilityCell);
    const source = el('select', '', '');
    source.setAttribute('aria-label', `Source ${entry.label?.fr ?? entry.id}`);
    source.append(new Option('Manuel', 'manual'), new Option('DSQ', 'dsq'));
    const sourceCell = document.createElement('td');
    sourceCell.append(source);
    row.append(sourceCell);
    const add = el('button', 'secondary lab-add', '+');
    add.type = 'button';
    add.setAttribute('aria-label', `Ajouter ${entry.label?.fr ?? entry.id}`);
    add.addEventListener('click', () => void addLab({
      analyte: entry.id,
      value: valueInput.value.trim(),
      unit: entry.unit ?? '',
      collectedOn: dateInput.value,
      availability: availability.value,
      source: source.value,
    }));
    const actionCell = document.createElement('td');
    actionCell.append(add);
    row.append(actionCell);
    body.append(row);
  }
  table.append(head, body);
  host.append(table);
}

async function clinicalFetch(payload, messageId = 'result') {
  if (!selected) {
    result('Choisissez une consultation.', true);
    return null;
  }
  const id = selected;
  const reply = await api('pharmacy-case-clinical', { id, ...payload });
  if (!reply?.ok) {
    text(messageId, 'Enregistrement impossible.');
    return null;
  }
  if (selectedCase && selected === id) {
    selectedCase = {
      ...selectedCase,
      clinical: reply.clinical ?? selectedCase.clinical,
      workflowSteps: reply.workflowSteps ?? selectedCase.workflowSteps,
      metrics: reply.metrics ?? selectedCase.metrics,
      aiBrief: reply.aiBrief ?? selectedCase.aiBrief,
      aiBriefText: reply.aiBriefText ?? selectedCase.aiBriefText,
      dkgJsonLd: reply.dkgJsonLd ?? selectedCase.dkgJsonLd,
      localCopy: reply.localCopy ?? selectedCase.localCopy,
    };
    renderCaseWorkflow(selectedCase);
    renderMetricsPreview(selectedCase);
    renderVitals(Array.isArray(selectedCase.clinical?.vitals) ? selectedCase.clinical.vitals : []);
    renderLabs(Array.isArray(selectedCase.clinical?.labs) ? selectedCase.clinical.labs : []);
    await loadCases();
    listCases();
  }
  return reply;
}

async function addVital() {
  if (!selected) return result('Choisissez une consultation.', true);
  const kind = $('vital-kind')?.value === 'glycemia' ? 'glycemia' : 'blood-pressure';
  const measuredOn = $('vital-date')?.value || dayKey(new Date());
  const note = $('vital-note')?.value.trim() || null;
  const row = { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), kind, measuredOn, note };
  if (kind === 'blood-pressure') {
    row.sbp = numberOrNull($('vital-sbp')?.value);
    row.dbp = numberOrNull($('vital-dbp')?.value);
    row.pulse = numberOrNull($('vital-pulse')?.value);
    if (row.sbp === null || row.dbp === null) return text('tech-message', 'TAS et TAD sont requis.');
  } else {
    row.glycemia = numberOrNull($('vital-glycemia')?.value);
    if (row.glycemia === null) return text('tech-message', 'La glycémie est requise.');
  }
  const existing = Array.isArray(selectedCase?.clinical?.vitals) ? selectedCase.clinical.vitals : [];
  const reply = await clinicalFetch({ vitals: [...existing, row] }, 'tech-message');
  if (reply) {
    for (const id of ['vital-sbp', 'vital-dbp', 'vital-pulse', 'vital-glycemia', 'vital-note']) if ($(id)) $(id).value = '';
    text('tech-message', 'Signe vital ajouté.');
  }
}

async function removeVital(id) {
  const existing = Array.isArray(selectedCase?.clinical?.vitals) ? selectedCase.clinical.vitals : [];
  const reply = await clinicalFetch({ vitals: existing.filter((row) => row.id !== id) }, 'tech-message');
  if (reply) text('tech-message', 'Signe vital retiré.');
}

async function addLab(row) {
  if (!selected) return result('Choisissez une consultation.', true);
  if (!row.analyte) return;
  if (!row.collectedOn) return text('tech-message', 'Indiquez la date du prélèvement.');
  const existing = Array.isArray(selectedCase?.clinical?.labs) ? selectedCase.clinical.labs : [];
  const reply = await clinicalFetch({ labs: [...existing, row] }, 'tech-message');
  if (reply) text('tech-message', 'Laboratoire ajouté.');
}

async function removeLab(id) {
  const existing = Array.isArray(selectedCase?.clinical?.labs) ? selectedCase.clinical.labs : [];
  const reply = await clinicalFetch({ labs: existing.filter((row) => row.id !== id) }, 'tech-message');
  if (reply) text('tech-message', 'Laboratoire retiré.');
}

async function confirmTech() {
  if (!selected) return result('Choisissez une consultation.', true);
  const weight = bioWeightKg('tech-weight');
  const height = bioHeightCm('tech-height');
  const payload = {
    vitals: Array.isArray(selectedCase?.clinical?.vitals) ? selectedCase.clinical.vitals : [],
    labs: Array.isArray(selectedCase?.clinical?.labs) ? selectedCase.clinical.labs : [],
    techBiometrics: {
      ...(weight !== null ? { weightKg: weight } : {}),
      ...(height !== null ? { heightCm: height } : {}),
    },
    confirmTech: true,
    techInitials: $('tech-initials')?.value.trim() || undefined,
  };
  const reply = await clinicalFetch(payload, 'tech-message');
  if (reply) text('tech-message', 'Collecte transmise au pharmacien.');
}

// ---- pharmacist evaluation, intervention, documentation ---------------------------------------
function pl67Payload() {
  const dimensions = {};
  for (const dimension of PL67_DIMENSIONS) {
    const node = $(dimension.select);
    dimensions[dimension.id] = { state: PL67_STATES.includes(node?.value) ? node.value : 'unknown' };
  }
  return {
    activityCategory: $('pl67-activity')?.value || null,
    serviceDate: $('pl67-service-date')?.value || null,
    authorityBasis: $('pl67-authority-basis')?.value ?? '',
    coverageBasis: $('pl67-coverage-basis')?.value ?? '',
    activityRationale: $('pl67-rationale')?.value ?? '',
    dimensions,
    confirmed: Boolean($('pl67-confirmed')?.checked),
  };
}

async function saveEvaluation() {
  const reply = await clinicalFetch({
    evaluation: {
      smoker: triStateOf($('eval-smoker')?.value),
      treatedHta: triStateOf($('eval-treated-hta')?.value),
      frsModelAcknowledged: Boolean($('eval-frs-ack')?.checked),
      conditions: $('eval-conditions')?.value ?? '',
      meds: $('eval-meds')?.value ?? '',
      assessment: $('eval-assessment')?.value ?? '',
      pharmInitials: $('eval-pharm-initials')?.value.trim() || null,
    },
    pl67: pl67Payload(),
  }, 'eval-message');
  if (reply) text('eval-message', 'Évaluation enregistrée.');
}

async function saveIntervention() {
  const reply = await clinicalFetch({
    intervention: {
      actType: $('intervention-act')?.value || null,
      summary: $('intervention-summary')?.value ?? '',
      patientSummary: $('intervention-patient-summary')?.value ?? '',
    },
  }, 'intervention-message');
  if (reply) text('intervention-message', 'Intervention enregistrée.');
}

async function saveDocumentation() {
  const reply = await clinicalFetch({
    documentation: { finalNote: $('doc-final-note')?.value ?? '' },
  }, 'doc-message');
  if (reply) text('doc-message', 'Documentation enregistrée.');
}

// ---- follow-ups, patient history --------------------------------------------------------------
function renderFollowUps(followUps = []) {
  const host = $('case-followups-list');
  if (!host) return;
  host.replaceChildren();
  if (!followUps.length) {
    host.append(el('li', 'muted small', 'Aucun suivi lié à ce dossier.'));
    return;
  }
  for (const followUp of followUps) {
    const li = el('li', 'followup-row');
    const head = el('div', 'followup-head');
    const occurrence = followUp.plannedCount > 1 && followUp.occurrenceIndex
      ? ` (#${followUp.occurrenceIndex}/${followUp.plannedCount})` : '';
    head.append(el('strong', '', `${ACT_LABELS[followUp.actType] ?? followUp.actType ?? 'Suivi'}${occurrence}`));
    const status = el('span', 'followup-status-badge', followUp.status === 'completed' ? 'Terminé' : followUp.status === 'cancelled' ? 'Annulé' : 'Planifié');
    status.dataset.status = followUp.status ?? 'pending';
    head.append(status);
    const meta = [
      followUp.dueOn ? `Prévu ${followUp.dueOn}` : null,
      Number.isFinite(followUp.appointmentAt) ? compactWhen(followUp.appointmentAt) : null,
      followUp.note ?? null,
    ].filter(Boolean).join(' · ');
    li.append(head, el('p', 'muted small', meta));
    host.append(li);
  }
}

function renderPatientHistory(reply) {
  text('case-patient-link', reply?.patientLinkId || 'Non associé');
  const history = Array.isArray(reply?.patientHistory) ? reply.patientHistory : [];
  const list = $('patient-history-list');
  if (list) {
    list.replaceChildren();
    for (const item of history) {
      const li = document.createElement('li');
      const button = el('button', 'secondary', `${item.caseCode ?? 'Dossier'} · ${compactWhen(item.updatedAt ?? item.createdAt)}${item.reason ? ` · ${item.reason}` : ''}`);
      button.type = 'button';
      button.addEventListener('click', () => { panel('cases'); void openCase(item.id); });
      li.append(button);
      list.append(li);
    }
    if (!history.length) list.append(el('li', 'muted small', 'Aucune autre consultation liée à ce patient.'));
  }
  const select = $('patient-link-select');
  if (select) {
    select.replaceChildren(new Option('—', ''));
    for (const item of history) {
      select.append(new Option(`${item.caseCode ?? 'Dossier'}${item.reason ? ` · ${item.reason}` : ''}`, item.id));
    }
  }
}

async function addCaseFollowUp() {
  if (!selected || !selectedCase) return result('Choisissez une consultation.', true);
  const identity = selectedCase.form?.identity ?? {};
  const firstName = identity.firstName?.trim() || identity.fullName?.split(/\s+/)[0] || '';
  const lastName = identity.lastName?.trim() || identity.fullName?.split(/\s+/).slice(1).join(' ') || '';
  const phone = identity.phone?.trim() ?? '';
  if (!firstName || !lastName || !phone) return text('case-fu-message', 'Identité du patient incomplète.');
  const firstDueOn = $('case-fu-date')?.value;
  if (!firstDueOn) return text('case-fu-message', 'Choisissez la date du suivi.');
  const reply = await api('pharmacy-followup-create', {
    firstName,
    lastName,
    phone,
    ramq: identity.ramq || undefined,
    actType: $('case-fu-act')?.value || 'suivi-clinique',
    urgency: selectedCase.urgency ?? 'non-urgent',
    firstDueOn,
    intervalDays: Number($('case-fu-interval')?.value || 14),
    plannedCount: Number($('case-fu-count')?.value || 1),
    note: $('case-fu-note')?.value.trim() || undefined,
    caseId: selected,
  });
  if (!reply?.ok) return text('case-fu-message', 'Planification impossible.');
  text('case-fu-message', 'Suivi planifié.');
  if ($('case-fu-note')) $('case-fu-note').value = '';
  await loadFollowUps();
  const id = selected;
  await openCase(id);
}

async function copyText(value, messageId, done) {
  if (!value) return text(messageId, 'Rien à copier.');
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(value);
    } else {
      const area = document.createElement('textarea');
      area.value = value;
      document.body?.append?.(area);
      area.select?.();
      document.execCommand?.('copy');
      area.remove?.();
    }
    text(messageId, done);
  } catch {
    text(messageId, 'Copie impossible.');
  }
}

async function openCase(id) {
  selected = id;
  if ($('case-detail')) $('case-detail').hidden = true;
  $('case-answers')?.replaceChildren();
  const reply = await api('pharmacy-case', { id });
  if (selected !== id) return;
  if (!reply.ok) {
    selected = null;
    selectedCase = null;
    if ($('case-detail')) $('case-detail').hidden = true;
    return result('Cette consultation est indisponible.');
  }
  const details = await api('config?lang=fr');
  if (selected !== id || !details.ok) return;
  selectedCase = reply;
  const definition = details.definition;
  const identity = reply.form?.identity ?? {};
  const clinical = reply.clinical ?? {};

  if ($('case-answers')) {
    if (typeof renderPharmacistSummary === 'function') {
      renderPharmacistSummary($('case-answers'), reply.form, definition, {
        caseCode: reply.caseCode,
        age: ageOf(identity.dateOfBirth),
      });
    } else if (typeof renderAnswers === 'function') {
      renderAnswers($('case-answers'), reply.form, definition);
    }
  }
  renderAddenda($('case-addenda'), reply.addenda ?? [], 'fr', 'Ajout du');
  if ($('case-addenda-block')) $('case-addenda-block').hidden = !(reply.addenda ?? []).length;
  if ($('identity-alert')) $('identity-alert').hidden = !needsIdentityConfirmation(reply.form);
  if ($('case-state')) $('case-state').value = reply.status;
  setUrgencyGroup('case-urgency-group', reply.urgency ?? 'non-urgent');
  text('case-approach-label', [
    APPROACH_FORM_LABELS[reply.approach] ?? APPROACH_FORM_LABELS.web,
    consultationStates[reply.status] ?? reply.status,
    compactWhen(reply.updatedAt ?? reply.createdAt),
    reply.caseCode,
  ].filter(Boolean).join(' · '));
  if ($('case-appointment-at')) $('case-appointment-at').value = appointmentInput(reply.appointmentAt);
  const slotDay = Number.isFinite(reply.appointmentAt) ? dayKey(new Date(reply.appointmentAt)) : selectedDay;
  populateSlotSelect('case-appointment-slot', slotDay, reply.appointmentAt ?? 0);
  renderCaseWorkflow(reply);
  renderCaseNotes(reply.notes ?? []);

  // 1. Collecte technicien
  if ($('tech-weight')) { $('tech-weight').value = clinical.techBiometrics?.weightKg ?? identity.weightKg ?? ''; delete $('tech-weight').dataset.unitOverride; }
  if ($('tech-height')) { $('tech-height').value = clinical.techBiometrics?.heightCm ?? identity.heightCm ?? ''; delete $('tech-height').dataset.unitOverride; }
  refreshBioPreviews();
  if ($('tech-initials')) $('tech-initials').value = clinical.techInitials ?? '';
  renderVitals(Array.isArray(clinical.vitals) ? clinical.vitals : []);
  renderLabs(Array.isArray(clinical.labs) ? clinical.labs : []);
  renderLabPanels();
  renderLabPanelBody();
  text('tech-message', '');

  // 2. Évaluation du pharmacien
  const evaluation = clinical.evaluation ?? {};
  const pl67 = clinical.pl67 ?? {};
  if ($('eval-smoker')) {
    const answered = reply.form?.answers?.smoking;
    $('eval-smoker').value = typeof evaluation.smoker === 'boolean' ? (evaluation.smoker ? 'yes' : 'no')
      : answered === 'yes' ? 'yes' : (answered === 'no' || answered === 'former') ? 'no' : 'unknown';
  }
  if ($('eval-treated-hta')) $('eval-treated-hta').value = typeof evaluation.treatedHta === 'boolean' ? (evaluation.treatedHta ? 'yes' : 'no') : 'unknown';
  if ($('eval-frs-ack')) $('eval-frs-ack').checked = evaluation.frsModelAcknowledged === true;
  if ($('eval-conditions')) $('eval-conditions').value = evaluation.conditions ?? '';
  if ($('eval-meds')) $('eval-meds').value = evaluation.meds ?? '';
  if ($('eval-assessment')) $('eval-assessment').value = evaluation.assessment ?? '';
  if ($('eval-pharm-initials')) $('eval-pharm-initials').value = evaluation.pharmInitials ?? '';
  if ($('pl67-activity')) $('pl67-activity').value = pl67.activityCategory ?? '';
  if ($('pl67-service-date')) $('pl67-service-date').value = pl67.serviceDate ?? '';
  if ($('pl67-authority-basis')) $('pl67-authority-basis').value = pl67.authorityBasis ?? '';
  if ($('pl67-coverage-basis')) $('pl67-coverage-basis').value = Array.isArray(pl67.coverageBasis) ? pl67.coverageBasis.join(', ') : (pl67.coverageBasis ?? '');
  for (const dimension of PL67_DIMENSIONS) {
    const node = $(dimension.select);
    if (node) node.value = PL67_STATES.includes(pl67.dimensions?.[dimension.id]?.state) ? pl67.dimensions[dimension.id].state : 'unknown';
  }
  if ($('pl67-rationale')) $('pl67-rationale').value = pl67.activityRationale ?? '';
  if ($('pl67-confirmed')) $('pl67-confirmed').checked = pl67.confirmed === true;
  text('eval-message', '');

  // 3. Intervention + documentation
  const intervention = clinical.intervention ?? {};
  if ($('intervention-act')) $('intervention-act').value = intervention.actType ?? 'consultation';
  if ($('intervention-summary')) $('intervention-summary').value = intervention.summary ?? '';
  if ($('intervention-patient-summary')) $('intervention-patient-summary').value = intervention.patientSummary ?? '';
  text('intervention-message', '');
  if ($('doc-final-note')) $('doc-final-note').value = clinical.documentation?.finalNote ?? '';
  text('doc-message', '');

  // 4. Suivis + historique patient
  renderFollowUps(reply.followUps ?? []);
  text('case-fu-message', '');
  renderPatientHistory(reply);
  renderMetricsPreview(reply);

  text('appointment-status', '');
  if ($('case-detail')) $('case-detail').hidden = false;
}

async function saveSettings(accept, callbacks) {
  if (!terms?.ok) return false;
  const reply = await api('pharmacy-settings', { callbacks, ...(accept ? { accept: terms.hash } : {}) });
  if (reply.ok) await settings();
  return reply.ok;
}

function onClick(id, work) {
  const node = $(id);
  if (!node) return;
  node.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    node.disabled = true;
    result('');
    try { await work(); } finally { busy = false; node.disabled = false; }
  });
}

function setupSplitter() {
  const splitter = $('splitter');
  const panelEl = $('quick-panel');
  if (!splitter || !panelEl) return;
  const apply = (height) => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1180px)')?.matches) {
      panelEl.style.maxHeight = '';
      return;
    }
    const h = Math.max(220, Math.min(720, Math.round(height)));
    panelEl.style.maxHeight = `${h}px`;
  };
  splitter.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const startY = event.clientY;
    const startH = panelEl.getBoundingClientRect().height;
    const onMove = (e) => apply(startH + (e.clientY - startY));
    const onUp = () => {
      globalThis.removeEventListener?.('pointermove', onMove);
      globalThis.removeEventListener?.('pointerup', onUp);
    };
    globalThis.addEventListener?.('pointermove', onMove);
    globalThis.addEventListener?.('pointerup', onUp);
  });
}

async function refreshAll() {
  await Promise.all([loadCases(), loadFollowUps()]);
  listCases();
  renderMonth();
  renderSchedule();
  renderHistory();
  populateSlotSelect('quick-time', $('quick-date')?.value || selectedDay, selectedSlotStartsAt);
  if (activeVault) renderVaultStorageMeta();
}

function isEditingInsideCaseDetail() {
  const detail = $('case-detail');
  if (!detail || detail.hidden) return false;
  const active = document.activeElement;
  if (!active || !detail.contains?.(active)) return false;
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isPinQrInput(value) {
  const val = String(value ?? '').trim();
  if (!val) return false;
  if (val.startsWith('PSQ1:')) return true;
  try {
    const parsed = new URL(val);
    return (new URLSearchParams(parsed.hash.slice(1)).get('q') ?? '').trim().startsWith('PSQ1:');
  } catch {
    return val.includes('#q=PSQ1:') || val.startsWith('q=PSQ1:');
  }
}

function updateClaimPinVisibility() {
  const pinField = $('claim-pin-field');
  if (!pinField) return;
  const val = ($('claim-ref')?.value ?? '').trim();
  pinField.hidden = !isPinQrInput(val);
}

function stopClaimScanner() {
  scanActive = false;
  if (scanStream) {
    for (const track of scanStream.getTracks?.() ?? []) track.stop?.();
    scanStream = null;
  }
  const video = $('claim-scanner-video');
  if (video && 'srcObject' in video) video.srcObject = null;
  if ($('claim-scanner-box')) $('claim-scanner-box').hidden = true;
}

function renderVaultStorageMeta(status = null) {
  if (!activeVault) return;
  const s = status ?? {
    revision: activeVault.revision,
    cases: activeVault.cases.size,
    followUps: activeVault.followUps.size,
    lastSyncedAt: activeVault.lastSyncedAt,
    adapterLabel: activeVault.adapter?.label,
  };
  const when = s.lastSyncedAt ? timeLabel(new Date(s.lastSyncedAt)) : '—';
  text('vault-storage-meta', `${s.adapterLabel ?? activeVault.adapter?.label ?? 'Coffre'} · Révision ${s.revision ?? 0} · ${s.cases ?? 0} consultation(s) · ${s.followUps ?? 0} suivi(s) · Dernière synchro ${when}`);
}

function updateVaultSyncUi(status) {
  const pill = $('vault-sync-pill');
  const syncText = $('vault-sync-text');
  if (!pill || !syncText) return;
  pill.classList?.remove('is-synced', 'is-syncing', 'is-offline');
  if (status?.state === 'syncing') {
    pill.classList?.add('is-syncing');
    syncText.textContent = 'Synchronisation…';
  } else if (status?.state === 'offline' || status?.state === 'error') {
    pill.classList?.add('is-offline');
    syncText.textContent = 'Synchronisation interrompue';
  } else {
    pill.classList?.add('is-synced');
    syncText.textContent = 'Synchronisé';
  }
  renderVaultStorageMeta(status);
}

function handleVaultChange(event) {
  syncRefreshQueue = syncRefreshQueue.then(async () => {
    if (!activeVault || activeVault.locked) return;
    await refreshAll();
    if (selected && !isEditingInsideCaseDetail() && !document.querySelector?.('dialog[open]')) {
      await openCase(selected);
    }
    if (event?.reason === 'restore' && !event?.local) {
      await settings();
      await loadHours();
      await renderKioskSettings();
      text('vault-settings-message', 'Coffre mis à jour suite à une restauration.');
    }
  });
}

async function renderKioskPairing() {
  if (!activeVault || !vaultModules?.qrMatrixAuto) return;
  const kiosk = activeVault.kiosk ?? {};
  const box = $('kiosk-pairing-box');
  if (!box) return;
  if (!kiosk.enabled) {
    box.hidden = true;
    return;
  }
  if (kiosk.mode === 'lan' && !currentKioskToken) {
    box.hidden = true;
    text('kiosk-message', 'Cliquez sur « Enregistrer et générer le jumelage » ou « Régénérer le jeton kiosque » pour afficher le QR.');
    return;
  }
  const url = activeVault.buildKioskPairingUrl({
    origin: location.origin,
    mode: kiosk.mode,
    lanUrl: kiosk.lanUrl || (activeVault.adapter?.kind === 'lan' ? location.origin : ''),
    pairingToken: currentKioskToken || '',
  });
  const canvas = $('kiosk-pairing-qr');
  if (canvas) {
    const matrix = vaultModules.qrMatrixAuto(url).rows;
    drawHandoff(canvas, matrix);
  }
  const link = $('kiosk-pairing-link');
  if (link) {
    link.href = url;
    link.textContent = url;
  }
  if ($('kiosk-lan-command-hint')) $('kiosk-lan-command-hint').hidden = kiosk.mode !== 'lan';
  if ($('kiosk-lan-command')) {
    $('kiosk-lan-command').hidden = kiosk.mode !== 'lan';
    $('kiosk-lan-command').textContent = 'npm run vault:server -- --https --dir "<dossier-du-coffre>"';
  }
  box.hidden = false;
}

function renderWaitingRoomPoster() {
  const card = $('poster-card');
  if (!card || !activeVault || !vaultModules?.qrMatrixAuto) return;
  const url = activeVault.buildWaitingRoomUrl({ origin: location.origin });
  const canvas = $('poster-qr');
  if (canvas) drawHandoff(canvas, vaultModules.qrMatrixAuto(url).rows);
  const link = $('poster-link');
  if (link) {
    link.href = url;
    link.textContent = url;
  }
  card.hidden = false;
}

async function renderKioskSettings() {
  if (!activeVault) return;
  const kiosk = activeVault.kiosk ?? {};
  if ($('kiosk-enabled')) $('kiosk-enabled').checked = Boolean(kiosk.enabled);
  const mode = ['lan', 'folder', 'qr'].includes(kiosk.mode) ? kiosk.mode : 'lan';
  if ($('kiosk-transport')) $('kiosk-transport').value = mode;
  if ($('kiosk-lan-url')) {
    $('kiosk-lan-url').value = kiosk.lanUrl || (activeVault.adapter?.kind === 'lan' ? location.origin : '');
  }
  if ($('kiosk-lan-field')) $('kiosk-lan-field').hidden = mode !== 'lan';
  await renderKioskPairing();
  renderWaitingRoomPoster();
}

async function saveKioskConfig(rotateToken = false) {
  if (!activeVault) return;
  const enabled = Boolean($('kiosk-enabled')?.checked);
  const mode = $('kiosk-transport')?.value || 'lan';
  const lanUrl = $('kiosk-lan-url')?.value.trim() || (mode === 'lan' && activeVault.adapter?.kind === 'lan' ? location.origin : '');
  if (mode === 'lan' && lanUrl && !/^https?:\/\//i.test(lanUrl)) {
    return text('kiosk-message', 'Indiquez une URL locale valide commençant par https:// ou http://.');
  }
  const res = await activeVault.configureKiosk({
    enabled,
    mode,
    lanUrl,
    rotateToken: rotateToken || (mode === 'lan' && !currentKioskToken),
  });
  if (res?.pairingToken) currentKioskToken = res.pairingToken;
  await renderKioskPairing();
  text('kiosk-message', enabled
    ? (rotateToken ? 'Nouveau jeton kiosque généré. Re-scannez le QR sur vos tablettes.' : 'Mode tablette enregistré.')
    : 'Mode tablette désactivé.');
}

async function loadVaultModules() {
  if (!vaultModules) {
    const [adapters, engine, qr] = await Promise.all([
      import('/vault-adapters.js'),
      import('/pharmacy-vault.js'),
      import('/relay/v1/qr.js'),
    ]);
    vaultModules = { ...adapters, ...engine, ...qr };
  }
  return vaultModules;
}

async function prepareAdapter(adapter) {
  selectedAdapter = adapter;
  text('vault-gate-message', '');
  if ($('vault-backend-badge')) {
    $('vault-backend-badge').textContent = adapter.label;
    $('vault-backend-badge').hidden = false;
  }
  if ($('vault-auth-panel')) $('vault-auth-panel').hidden = false;
  if ($('vault-recovery-panel')) $('vault-recovery-panel').hidden = true;
  if ($('vault-recovery-key')) $('vault-recovery-key').textContent = '';
  const meta = await adapter.readMeta();
  if (meta) {
    if ($('vault-create-form')) $('vault-create-form').hidden = true;
    if ($('vault-unlock-form')) $('vault-unlock-form').hidden = false;
    text('vault-unlock-pharmacy', `${meta.pharmacy?.name ?? ''}${meta.pharmacy?.address ? ` · ${meta.pharmacy.address}` : ''}`);
    if ($('vault-unlock-secret')) $('vault-unlock-secret').value = '';
    $('vault-unlock-secret')?.focus?.();
  } else {
    if ($('vault-unlock-form')) $('vault-unlock-form').hidden = true;
    if ($('vault-create-form')) $('vault-create-form').hidden = false;
    $('vault-create-name')?.focus?.();
  }
}

async function handleVaultLock(reason = 'manual') {
  stopClaimScanner();
  const prevAdapter = activeVault?.adapter ?? selectedAdapter;
  activeVault = null;
  currentKioskToken = null;
  pendingRestore = null;
  allCases = [];
  allFollowUps = [];
  selected = null;
  selectedCase = null;
  if ($('case-detail')) $('case-detail').hidden = true;
  $('case-answers')?.replaceChildren();
  $('case-list')?.replaceChildren();
  $('schedule-list')?.replaceChildren();
  $('history-list')?.replaceChildren();
  if ($('vault-restore-summary')) $('vault-restore-summary').hidden = true;
  if ($('vault-restore-confirm')) $('vault-restore-confirm').hidden = true;
  if ($('dashboard')) $('dashboard').hidden = true;
  if ($('vault-sync-pill')) $('vault-sync-pill').hidden = true;
  if ($('vault-lock')) $('vault-lock').hidden = true;
  if ($('vault-gate')) $('vault-gate').hidden = false;
  if (prevAdapter) {
    try { await prepareAdapter(prevAdapter); } catch { /* stay on gate */ }
  }
  text('vault-gate-message', reason === 'idle-timeout'
    ? 'Session verrouillée automatiquement après inactivité.'
    : 'Coffre verrouillé.');
}

async function initVaultGate() {
  if ($('closed')) $('closed').hidden = true;
  if ($('signin-link')) $('signin-link').hidden = true;
  if ($('vault-gate')) $('vault-gate').hidden = false;

  const mods = await loadVaultModules();
  const {
    SharedDirectoryAdapter, LanVaultAdapter, BrowserOnlyAdapter, PharmacyVault,
    hasDirectoryPickerSupport, loadSavedDirectoryHandle, saveDirectoryHandle,
  } = mods;

  if (!vaultGateBound) {
    vaultGateBound = true;
    if (!hasDirectoryPickerSupport() && $('vault-pick-dir')) {
      $('vault-pick-dir').disabled = true;
      text('vault-gate-message', 'Pour connecter un dossier partagé directement sans serveur, utilisez Chrome ou Edge. En alternative, utilisez le mode navigateur local ou le serveur local LAN.');
    }
    $('vault-pick-dir')?.addEventListener('click', async () => {
      try {
        const handle = await globalThis.showDirectoryPicker({ id: 'pharmasoins-vault', mode: 'readwrite' });
        await saveDirectoryHandle(handle, 'vault');
        await prepareAdapter(new SharedDirectoryAdapter(handle));
      } catch (err) {
        if (err?.name !== 'AbortError') text('vault-gate-message', 'Impossible d’ouvrir le dossier sélectionné.');
      }
    });
    $('vault-use-lan')?.addEventListener('click', () => {
      void prepareAdapter(new LanVaultAdapter());
    });
    $('vault-use-browser')?.addEventListener('click', () => {
      void prepareAdapter(new BrowserOnlyAdapter());
    });
    $('vault-recovery-copy')?.addEventListener('click', () => {
      void copyText($('vault-recovery-key')?.textContent ?? '', 'vault-gate-message', 'Clé de récupération copiée.');
    });
    $('vault-recovery-ack')?.addEventListener('change', () => {
      if ($('vault-recovery-continue')) $('vault-recovery-continue').disabled = !$('vault-recovery-ack')?.checked;
    });
    $('vault-recovery-continue')?.addEventListener('click', async () => {
      if (!activeVault) return;
      if ($('vault-recovery-key')) $('vault-recovery-key').textContent = '';
      if ($('vault-recovery-panel')) $('vault-recovery-panel').hidden = true;
      activeVault.startSyncLoop(3000);
      await launchDashboard(activeVault.meta.pharmacy);
    });
    $('vault-create-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!selectedAdapter) return;
      const name = $('vault-create-name')?.value.trim() ?? '';
      const phone = $('vault-create-phone')?.value.trim() ?? '';
      const address = $('vault-create-address')?.value.trim() ?? '';
      const passphrase = $('vault-create-passphrase')?.value ?? '';
      const confirm = $('vault-create-confirm')?.value ?? '';
      if (!name) return text('vault-gate-message', 'Le nom de la pharmacie est requis.');
      if (passphrase.length < 12) return text('vault-gate-message', 'La phrase secrète doit compter au moins 12 caractères.');
      if (passphrase !== confirm) return text('vault-gate-message', 'Les phrases secrètes ne correspondent pas.');
      if ($('vault-create-submit')) $('vault-create-submit').disabled = true;
      text('vault-gate-message', 'Création du coffre chiffré…');
      try {
        const { vault, recoveryKey } = await PharmacyVault.create({
          adapter: selectedAdapter,
          pharmacy: { name, phone, address },
          passphrase,
          onStatus: updateVaultSyncUi,
          onChange: handleVaultChange,
          onInboxReceived: (item) => result(`Nouvelle demande reçue depuis la tablette (${item.caseCode ?? 'kiosque'}).`),
          onLock: (reason) => { void handleVaultLock(reason); },
        });
        activeVault = vault;
        if ($('vault-create-passphrase')) $('vault-create-passphrase').value = '';
        if ($('vault-create-confirm')) $('vault-create-confirm').value = '';
        if ($('vault-create-form')) $('vault-create-form').hidden = true;
        if ($('vault-recovery-key')) $('vault-recovery-key').textContent = recoveryKey;
        if ($('vault-recovery-ack')) $('vault-recovery-ack').checked = false;
        if ($('vault-recovery-continue')) $('vault-recovery-continue').disabled = true;
        if ($('vault-recovery-panel')) $('vault-recovery-panel').hidden = false;
        text('vault-gate-message', '');
      } catch {
        text('vault-gate-message', 'Impossible de créer le coffre chiffré.');
      } finally {
        if ($('vault-create-submit')) $('vault-create-submit').disabled = false;
      }
    });
    $('vault-unlock-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!selectedAdapter) return;
      const secret = $('vault-unlock-secret')?.value ?? '';
      if (!secret) return text('vault-gate-message', 'Entrez la phrase secrète ou la clé de récupération.');
      if ($('vault-unlock-submit')) $('vault-unlock-submit').disabled = true;
      text('vault-gate-message', 'Déverrouillage en cours…');
      try {
        const reconnected = await selectedAdapter.reconnect();
        if (!reconnected) throw new Error('adapter-unavailable');
        const vault = await PharmacyVault.unlock({
          adapter: selectedAdapter,
          secret,
          onStatus: updateVaultSyncUi,
          onChange: handleVaultChange,
          onInboxReceived: (item) => result(`Nouvelle demande reçue depuis la tablette (${item.caseCode ?? 'kiosque'}).`),
          onLock: (reason) => { void handleVaultLock(reason); },
        });
        activeVault = vault;
        if ($('vault-unlock-secret')) $('vault-unlock-secret').value = '';
        text('vault-gate-message', '');
        activeVault.startSyncLoop(3000);
        await launchDashboard(activeVault.meta.pharmacy);
      } catch {
        text('vault-gate-message', 'Phrase secrète ou clé de récupération invalide.');
      } finally {
        if ($('vault-unlock-submit')) $('vault-unlock-submit').disabled = false;
      }
    });
  }

  try {
    const handoff = mods.takeVaultHandoffSession?.();
    if (handoff) {
      let handoffAdapter = null;
      if (handoff.mode === 'lan') {
        const lan = await LanVaultAdapter.detect();
        if (lan.available) handoffAdapter = new LanVaultAdapter();
      } else if (handoff.mode === 'folder') {
        const saved = await loadSavedDirectoryHandle('vault').catch(() => null);
        if (saved && typeof saved.queryPermission === 'function' && (await saved.queryPermission({ mode: 'readwrite' })) === 'granted') {
          handoffAdapter = new SharedDirectoryAdapter(saved);
        }
      } else if (handoff.mode === 'browser') {
        handoffAdapter = new BrowserOnlyAdapter();
      }
      if (handoffAdapter) {
        try {
          const vault = await PharmacyVault.unlock({
            adapter: handoffAdapter,
            secret: handoff.secret,
            onStatus: updateVaultSyncUi,
            onChange: handleVaultChange,
            onInboxReceived: (item) => result(`Nouvelle demande reçue depuis la tablette (${item.caseCode ?? 'kiosque'}).`),
            onLock: (reason) => { void handleVaultLock(reason); },
          });
          selectedAdapter = handoffAdapter;
          activeVault = vault;
          activeVault.startSyncLoop(3000);
          await launchDashboard(activeVault.meta.pharmacy);
          return;
        } catch { /* fall back to standard unlock gate */ }
      }
    }
  } catch { /* session handoff optional */ }

  try {
    const savedHandle = await loadSavedDirectoryHandle('vault');
    if (savedHandle && $('vault-reconnect-dir')) {
      $('vault-reconnect-dir').textContent = `Reconnecter : ${savedHandle.name || 'dossier mémorisé'}`;
      $('vault-reconnect-dir').hidden = false;
      $('vault-reconnect-dir').onclick = async () => {
        try {
          const adapter = new SharedDirectoryAdapter(savedHandle);
          const ok = await adapter.reconnect();
          if (!ok) return text('vault-gate-message', 'Autorisation du dossier refusée.');
          await prepareAdapter(adapter);
        } catch {
          text('vault-gate-message', 'Impossible de reconnecter ce dossier.');
        }
      };
    }
  } catch { /* IndexedDB handle store optional */ }

  try {
    const lan = await LanVaultAdapter.detect();
    if (lan.available) {
      if ($('vault-use-lan')) $('vault-use-lan').hidden = false;
      await prepareAdapter(new LanVaultAdapter());
    }
  } catch { /* LAN server not running */ }
}

function bindDashboardOnce() {
  if (dashboardBound) return;
  dashboardBound = true;

  setupSplitter();
  wireBioRows();
  document.addEventListener?.('pointerdown', () => activeVault?.touchActivity?.());
  document.addEventListener?.('keydown', () => activeVault?.touchActivity?.());

  for (const button of document.querySelectorAll('[data-panel]')) {
    button.addEventListener('click', () => panel(button.dataset.panel));
  }
  $('case-group')?.addEventListener('change', () => {
    selected = null;
    if ($('case-detail')) $('case-detail').hidden = true;
    $('case-answers')?.replaceChildren();
    listCases();
  });
  $('case-sort')?.addEventListener('change', listCases);
  for (const pill of document.querySelectorAll('#case-urgency-filter [data-urgency-filter]')) {
    pill.addEventListener('click', () => {
      caseUrgencyFilter = pill.dataset.urgencyFilter ?? 'all';
      for (const other of document.querySelectorAll('#case-urgency-filter [data-urgency-filter]')) {
        other.setAttribute('aria-pressed', String(other === pill));
      }
      listCases();
    });
  }

  for (const group of ['case-urgency-group', 'quick-urgency-group', 'create-urgency-group', 'assisted-urgency-group']) {
    setUrgencyGroup(group, 'non-urgent');
  }
  wireUrgencyGroup('case-urgency-group', async (urgency) => {
    if (!selected) return;
    const id = selected;
    const r = await api('pharmacy-case-meta', { id, urgency });
    if (r?.ok) {
      if (selectedCase && selected === id) selectedCase = { ...selectedCase, urgency };
      await refreshAll();
      result('Urgence mise à jour.');
    }
  });

  $('date-prev')?.addEventListener('click', () => {
    const d = new Date(`${selectedDay}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    selectedDay = dayKey(d);
    monthCursor = new Date(d.getUTCFullYear(), d.getUTCMonth(), 1);
    if ($('staff-date')) $('staff-date').value = selectedDay;
    if ($('quick-date')) $('quick-date').value = selectedDay;
    populateSlotSelect('quick-time', selectedDay, 0);
    renderMonth();
    renderSchedule();
  });
  $('date-next')?.addEventListener('click', () => {
    const d = new Date(`${selectedDay}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    selectedDay = dayKey(d);
    monthCursor = new Date(d.getUTCFullYear(), d.getUTCMonth(), 1);
    if ($('staff-date')) $('staff-date').value = selectedDay;
    if ($('quick-date')) $('quick-date').value = selectedDay;
    populateSlotSelect('quick-time', selectedDay, 0);
    renderMonth();
    renderSchedule();
  });
  $('date-today')?.addEventListener('click', () => {
    selectedDay = dayKey(new Date());
    monthCursor = new Date();
    if ($('staff-date')) $('staff-date').value = selectedDay;
    if ($('quick-date')) $('quick-date').value = selectedDay;
    populateSlotSelect('quick-time', selectedDay, 0);
    renderMonth();
    renderSchedule();
  });
  $('staff-date')?.addEventListener('change', () => {
    selectedDay = $('staff-date').value || dayKey(new Date());
    const [y, m] = selectedDay.split('-').map(Number);
    if (y && m) monthCursor = new Date(y, m - 1, 1);
    if ($('quick-date')) $('quick-date').value = selectedDay;
    populateSlotSelect('quick-time', selectedDay, 0);
    renderMonth();
    renderSchedule();
  });
  $('month-prev')?.addEventListener('click', () => {
    monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1);
    renderMonth();
  });
  $('month-next')?.addEventListener('click', () => {
    monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1);
    renderMonth();
  });

  for (const id of ['queue-search', 'filter-status', 'filter-approach', 'filter-urgency', 'filter-all-dates', 'filter-sort']) {
    $(id)?.addEventListener(id === 'queue-search' ? 'input' : 'change', renderSchedule);
  }
  $('history-search')?.addEventListener('input', renderHistory);

  // 3 Intake Modes: Consultation comptoir, Téléphone, Mode assisté
  $('counter-open')?.addEventListener('click', () => {
    createMode = 'counter';
    text('create-title', 'Consultation comptoir');
    text('create-submit', 'Créer la consultation');
    for (const id of ['create-first-name', 'create-last-name', 'create-phone', 'create-ramq', 'create-reason']) {
      if ($(id)) $(id).value = '';
    }
    if ($('create-date')) $('create-date').value = selectedDay;
    populateSlotSelect('create-time', selectedDay, 0);
    setUrgencyGroup('create-urgency-group', 'non-urgent');
    text('create-message', '');
    showModal($('consultation-dialog'), true);
    $('create-first-name')?.focus?.();
  });
  $('phone-open')?.addEventListener('click', () => {
    createMode = 'phone';
    text('create-title', 'Consultation par téléphone');
    text('create-submit', 'Créer la consultation');
    for (const id of ['create-first-name', 'create-last-name', 'create-phone', 'create-ramq', 'create-reason']) {
      if ($(id)) $(id).value = '';
    }
    if ($('create-date')) $('create-date').value = selectedDay;
    populateSlotSelect('create-time', selectedDay, 0);
    setUrgencyGroup('create-urgency-group', 'non-urgent');
    text('create-message', '');
    showModal($('consultation-dialog'), true);
    $('create-first-name')?.focus?.();
  });
  $('create-date')?.addEventListener('change', () => {
    populateSlotSelect('create-time', $('create-date').value || selectedDay, 0);
  });
  $('create-close')?.addEventListener('click', () => showModal($('consultation-dialog'), false));
  $('create-cancel')?.addEventListener('click', () => showModal($('consultation-dialog'), false));
  onClick('create-submit', async () => {
    const firstName = $('create-first-name')?.value.trim() ?? '';
    const lastName = $('create-last-name')?.value.trim() ?? '';
    const phone = $('create-phone')?.value.trim() ?? '';
    if (!firstName || !lastName || !phone) {
      return text('create-message', 'Prénom, nom et téléphone sont requis.');
    }
    const rawTime = $('create-time')?.value;
    const reply = await api('pharmacy-case-create', {
      firstName, lastName, phone,
      ramq: $('create-ramq')?.value.trim() || undefined,
      approach: createMode,
      urgency: readUrgencyGroup('create-urgency-group'),
      reason: $('create-reason')?.value.trim() || undefined,
      appointmentAt: rawTime ? Number(rawTime) : null,
    });
    if (!reply?.ok) return text('create-message', 'Création impossible.');
    showModal($('consultation-dialog'), false);
    selectedDay = $('create-date')?.value || selectedDay;
    if ($('staff-date')) $('staff-date').value = selectedDay;
    await refreshAll();
    panel('cases');
    await openCase(reply.id);
    result('Consultation créée.', true);
  });

  // Mode assisté (Collecte clinique + Non à tout)
  $('assisted-open')?.addEventListener('click', () => {
    for (const id of ['assisted-first-name', 'assisted-last-name', 'assisted-phone', 'assisted-ramq', 'assisted-dob', 'assisted-height', 'assisted-weight', 'assisted-reason', 'assisted-note']) {
      if ($(id)) { $(id).value = ''; delete $(id).dataset.unitOverride; }
    }
    refreshBioPreviews();
    if ($('assisted-sex')) $('assisted-sex').value = '';
    if ($('assisted-consent')) $('assisted-consent').checked = false;
    for (const btn of document.querySelectorAll('#assisted-triage-grid button[data-val], #assisted-lifestyle-grid button[data-val]')) {
      btn.setAttribute('aria-pressed', 'false');
    }
    if ($('assisted-date')) $('assisted-date').value = selectedDay;
    setUrgencyGroup('assisted-urgency-group', 'non-urgent');
    populateSlotSelect('assisted-time', selectedDay, 0);
    text('assisted-message', '');
    showModal($('assisted-dialog'), true);
    $('assisted-first-name')?.focus?.();
  });
  $('assisted-date')?.addEventListener('change', () => {
    populateSlotSelect('assisted-time', $('assisted-date').value || selectedDay, 0);
  });
  $('assisted-close')?.addEventListener('click', () => showModal($('assisted-dialog'), false));
  $('assisted-cancel')?.addEventListener('click', () => showModal($('assisted-dialog'), false));
  $('assisted-none-all')?.addEventListener('click', () => {
    for (const item of document.querySelectorAll('#assisted-triage-grid .collecte-item, #assisted-lifestyle-grid .collecte-item')) {
      for (const btn of item.querySelectorAll('button[data-val]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.val === 'no'));
      }
    }
  });
  for (const btn of document.querySelectorAll('#assisted-triage-grid button[data-val], #assisted-lifestyle-grid button[data-val]')) {
    btn.addEventListener('click', () => {
      const wrap = btn.closest('.collecte-btns');
      for (const sibling of wrap?.querySelectorAll('button[data-val]') ?? []) {
        sibling.setAttribute('aria-pressed', String(sibling === btn));
      }
    });
  }
  onClick('assisted-submit', async () => {
    const firstName = $('assisted-first-name')?.value.trim() ?? '';
    const lastName = $('assisted-last-name')?.value.trim() ?? '';
    const phone = $('assisted-phone')?.value.trim() ?? '';
    const sex = $('assisted-sex')?.value ?? '';
    const dob = $('assisted-dob')?.value ?? '';
    const reason = $('assisted-reason')?.value.trim() ?? '';
    if (!firstName || !lastName || !phone || !sex || !dob || !reason) {
      return text('assisted-message', 'Tous les champs obligatoires sont requis.');
    }
    if (!$('assisted-consent')?.checked) {
      return text('assisted-message', 'Confirmez le consentement verbal.');
    }
    const valOf = (key) => document.querySelector(`#assisted-triage-grid [data-triage-key="${key}"] button[aria-pressed="true"], #assisted-lifestyle-grid [data-triage-key="${key}"] button[aria-pressed="true"]`)?.dataset?.val;
    const answers = {};
    for (const key of ['alreadyConsulted', 'familyDoctorAware', 'smoking', 'alcohol', 'otherPharmacy', 'medsChanged', 'otcNatural']) {
      const value = valOf(key);
      if (value) answers[key] = value;
    }
    const rawTime = $('assisted-time')?.value;
    const reply = await api('pharmacy-case-create', {
      firstName, lastName, phone, sex, dateOfBirth: dob, reason,
      ramq: $('assisted-ramq')?.value.trim() || undefined,
      heightCm: bioHeightCm('assisted-height') ?? undefined,
      weightKg: bioWeightKg('assisted-weight') ?? undefined,
      approach: 'assisted',
      urgency: readUrgencyGroup('assisted-urgency-group'),
      appointmentAt: rawTime ? Number(rawTime) : null,
      allergies: valOf('allergies') === 'no' ? 'Aucune' : undefined,
      intolerances: valOf('intolerances') === 'no' ? 'Aucune' : undefined,
      pregnant: valOf('pregnant'),
      breastfeeding: valOf('breastfeeding'),
      answers,
      note: $('assisted-note')?.value.trim() || undefined,
    });
    if (!reply?.ok) return text('assisted-message', 'Enregistrement impossible.');
    showModal($('assisted-dialog'), false);
    selectedDay = $('assisted-date')?.value || selectedDay;
    if ($('staff-date')) $('staff-date').value = selectedDay;
    await refreshAll();
    panel('cases');
    await openCase(reply.id);
    result('Collecte enregistrée.', true);
  });

  // Nouveau suivi (sidebar)
  $('quick-date')?.addEventListener('change', () => {
    selectedSlotStartsAt = 0;
    populateSlotSelect('quick-time', $('quick-date').value || selectedDay, 0);
  });
  onClick('quick-save', async () => {
    const firstName = $('quick-first-name')?.value.trim() ?? '';
    const lastName = $('quick-last-name')?.value.trim() ?? '';
    const phone = $('quick-phone')?.value.trim() ?? '';
    if (!firstName || !lastName || !phone) {
      return text('quick-message', 'Prénom, nom et téléphone sont requis.');
    }
    const day = $('quick-date')?.value || selectedDay;
    const rawTime = $('quick-time')?.value;
    const reply = await api('pharmacy-followup-create', {
      firstName, lastName, phone,
      ramq: $('quick-ramq')?.value.trim() || undefined,
      rxNumber: $('quick-rx')?.value.trim() || undefined,
      rxRef: $('quick-rx-ref')?.value.trim() || undefined,
      actType: $('quick-act-type')?.value || 'suivi-clinique',
      urgency: readUrgencyGroup('quick-urgency-group'),
      firstDueOn: day,
      intervalDays: Number($('quick-interval')?.value || 14),
      plannedCount: Number($('quick-count')?.value || 1),
      initials: $('quick-initials')?.value.trim() || undefined,
      note: $('quick-notes')?.value.trim() || undefined,
      appointmentAt: rawTime ? Number(rawTime) : null,
    });
    if (!reply?.ok) return text('quick-message', 'Planification impossible.');
    for (const id of ['quick-first-name', 'quick-last-name', 'quick-phone', 'quick-ramq', 'quick-rx', 'quick-rx-ref', 'quick-initials', 'quick-notes']) {
      if ($(id)) $(id).value = '';
    }
    if ($('quick-count')) $('quick-count').value = '1';
    setUrgencyGroup('quick-urgency-group', 'non-urgent');
    selectedSlotStartsAt = 0;
    selectedDay = day;
    if ($('staff-date')) $('staff-date').value = day;
    await refreshAll();
    text('quick-message', 'Suivi(s) planifié(s).');
  });

  // Claim panel (relay ref + offline PIN QR + vault QR + camera scanner)
  $('claim-ref')?.addEventListener('input', updateClaimPinVisibility);
  if (typeof globalThis.BarcodeDetector === 'function' && globalThis.navigator?.mediaDevices?.getUserMedia && $('claim-scan-btn')) {
    $('claim-scan-btn').hidden = false;
    $('claim-scan-btn').addEventListener('click', async () => {
      stopClaimScanner();
      text('claim-status', '');
      try {
        scanStream = await globalThis.navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const video = $('claim-scanner-video');
        if (video) video.srcObject = scanStream;
        if ($('claim-scanner-box')) $('claim-scanner-box').hidden = false;
        const detector = new globalThis.BarcodeDetector({ formats: ['qr_code'] });
        scanActive = true;
        const tick = async () => {
          if (!scanActive || !video) return;
          try {
            if (video.readyState >= 2) {
              const found = await detector.detect(video);
              const raw = found?.[0]?.rawValue?.trim();
              if (raw) {
                if ($('claim-ref')) $('claim-ref').value = raw;
                updateClaimPinVisibility();
                stopClaimScanner();
                text('claim-status', 'Code QR lu. Vérifiez le NIP si requis puis confirmez.');
                return;
              }
            }
          } catch { /* ignore transient frame read errors */ }
          if (scanActive) globalThis.setTimeout?.(tick, 250);
        };
        globalThis.setTimeout?.(tick, 250);
      } catch {
        stopClaimScanner();
        text('claim-status', 'Impossible d’accéder à la caméra.');
      }
    });
    $('claim-scan-stop')?.addEventListener('click', stopClaimScanner);
  }

  onClick('claim-confirm', async () => {
    if (!terms?.ok) return result('Conditions indisponibles.');
    if (!$('claim-terms')?.checked) return result('Acceptez les conditions de participation.');
    if (!terms.accepted && !await saveSettings(true, terms.callbacks)) return result('Conditions indisponibles.');
    const ref = $('claim-ref')?.value.trim() ?? '';
    const pin = $('claim-pin')?.value.trim() ?? '';
    const reply = await api('pharmacy-claim', { ref, ...(pin ? { pin } : {}), confirm: true });
    if (reply?.ok !== true) {
      const code = reply?.code;
      const customMsg = {
        'pin-required': 'Entrez le NIP à 6 chiffres fourni par le patient.',
        'pin-qr-decrypt-failed': 'NIP invalide ou code QR corrompu.',
        'vault-qr-wrong-pharmacy': 'Ce code QR est destiné à une autre pharmacie.',
        'qr-format-invalid': 'Format de code QR invalide.',
      }[code];
      if (customMsg) {
        text('claim-status', customMsg);
        return result(customMsg, true);
      }
      const unavailable = ['intake-unavailable', 'relay-unavailable', 'relay-binding-missing'].includes(code);
      const refused = reply?.ok === false && typeof code === 'string' && !unavailable;
      const msg = refused ? 'Cette demande ne peut pas être ajoutée.' : 'Impossible de confirmer l’ajout. Réessayez.';
      text('claim-status', msg);
      return result(msg);
    }
    if ($('claim-ref')) $('claim-ref').value = '';
    if ($('claim-pin')) $('claim-pin').value = '';
    updateClaimPinVisibility();
    text('claim-status', '');
    history.replaceState(null, '', location.pathname);
    if ($('case-group')) $('case-group').value = 'open';
    panel('cases');
    await refreshAll();
    await openCase(reply.id);
    result('Demande ajoutée.', true);
  });

  onClick('save-settings', async () => {
    const saved = await saveSettings($('settings-terms')?.checked, $('callbacks')?.checked);
    result(saved ? 'Paramètres enregistrés.' : 'Acceptez les conditions de participation.', true);
  });

  onClick('hours-save', async () => {
    const days = {};
    for (const { key } of WEEK_DAYS) {
      const open = Boolean(document.querySelector(`[data-hours-day="${key}"]`)?.checked);
      const start = document.querySelector(`[data-hours-start="${key}"]`)?.value || '09:00';
      const end = document.querySelector(`[data-hours-end="${key}"]`)?.value || '18:00';
      days[key] = { open, start, end };
    }
    const slotMinutes = Number($('hours-slot-minutes')?.value || 30);
    const reply = await api('pharmacy-hours', { openingHours: { slotMinutes, days } });
    if (!reply?.ok) return text('hours-message', 'Impossible d’enregistrer les heures.');
    openingHours = reply.openingHours;
    renderSchedule();
    populateSlotSelect('quick-time', $('quick-date')?.value || selectedDay, selectedSlotStartsAt);
    text('hours-message', 'Heures d’ouverture enregistrées.');
  });

  // Vault storage, backups, restore, passphrase & kiosk settings
  $('vault-lock')?.addEventListener('click', () => activeVault?.lock('manual'));
  onClick('vault-sync-now', async () => {
    if (!activeVault) return;
    await activeVault.syncNow();
    await refreshAll();
    text('vault-settings-message', 'Synchronisation terminée.');
  });
  onClick('vault-compact-now', async () => {
    if (!activeVault) return;
    await activeVault.compactNow();
    renderVaultStorageMeta();
    text('vault-settings-message', 'Instantané chiffré compacté.');
  });
  onClick('vault-export-backup', async () => {
    if (!activeVault) return;
    const pass = $('vault-export-passphrase')?.value ?? '';
    if (pass.length < 12) {
      return text('vault-settings-message', 'La phrase secrète de sauvegarde doit compter au moins 12 caractères.');
    }
    text('vault-settings-message', 'Génération de la sauvegarde chiffrée…');
    try {
      const jsonText = await activeVault.exportBackup(pass);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `pharmasoins-backup-${dayKey(new Date())}.psbackup.enc`;
      document.body?.append?.(anchor);
      anchor.click?.();
      anchor.remove?.();
      globalThis.setTimeout?.(() => URL.revokeObjectURL(url), 10_000);
      if ($('vault-export-passphrase')) $('vault-export-passphrase').value = '';
      text('vault-settings-message', 'Sauvegarde chiffrée téléchargée.');
    } catch {
      text('vault-settings-message', 'Impossible de générer la sauvegarde.');
    }
  });
  onClick('vault-restore-preview', async () => {
    if (!activeVault) return;
    const file = $('vault-restore-file')?.files?.[0];
    const pass = $('vault-restore-passphrase')?.value ?? '';
    if (!file) return text('vault-settings-message', 'Sélectionnez un fichier de sauvegarde .psbackup.enc.');
    if (!pass) return text('vault-settings-message', 'Entrez la phrase secrète de la sauvegarde.');
    try {
      const fileText = await file.text();
      const summary = await activeVault.previewBackup(fileText, pass);
      pendingRestore = { fileText, pass };
      const h = summary?.header ?? {};
      const casesCount = h.counts?.cases ?? summary?.state?.cases?.length ?? 0;
      const followUpsCount = h.counts?.followUps ?? summary?.state?.followUps?.length ?? 0;
      if ($('vault-restore-summary')) {
        $('vault-restore-summary').textContent = `Sauvegarde vérifiée (SHA-256) · ${h.pharmacy?.name ?? 'Pharmacie'} · ${casesCount} consultation(s) · ${followUpsCount} suivi(s) · Créée le ${compactWhen(h.exportedAt)}`;
        $('vault-restore-summary').hidden = false;
      }
      if ($('vault-restore-confirm')) $('vault-restore-confirm').hidden = false;
      text('vault-settings-message', '');
    } catch {
      pendingRestore = null;
      if ($('vault-restore-confirm')) $('vault-restore-confirm').hidden = true;
      if ($('vault-restore-summary')) $('vault-restore-summary').hidden = true;
      text('vault-settings-message', 'Sauvegarde invalide ou phrase secrète incorrecte.');
    }
  });
  onClick('vault-restore-confirm', async () => {
    if (!activeVault || !pendingRestore) return;
    try {
      const res = await activeVault.restoreBackup(pendingRestore.fileText, pendingRestore.pass);
      pendingRestore = null;
      if ($('vault-restore-file')) $('vault-restore-file').value = '';
      if ($('vault-restore-passphrase')) $('vault-restore-passphrase').value = '';
      if ($('vault-restore-summary')) $('vault-restore-summary').hidden = true;
      if ($('vault-restore-confirm')) $('vault-restore-confirm').hidden = true;
      if (selected) {
        selected = null;
        selectedCase = null;
        if ($('case-detail')) $('case-detail').hidden = true;
      }
      await refreshAll();
      await settings();
      await loadHours();
      text('vault-settings-message', `Restauration terminée (${res.cases} dossier(s), révision ${res.revision}).`);
    } catch {
      text('vault-settings-message', 'Impossible de restaurer cette sauvegarde.');
    }
  });
  onClick('vault-pw-change', async () => {
    if (!activeVault) return;
    const current = $('vault-pw-current')?.value ?? '';
    const next = $('vault-pw-next')?.value ?? '';
    if (!current || next.length < 12) {
      return text('vault-settings-message', 'Indiquez le secret actuel et une nouvelle phrase secrète d’au moins 12 caractères.');
    }
    try {
      await activeVault.changePassphrase(current, next);
      if ($('vault-pw-current')) $('vault-pw-current').value = '';
      if ($('vault-pw-next')) $('vault-pw-next').value = '';
      text('vault-settings-message', 'Phrase secrète du coffre mise à jour.');
    } catch {
      text('vault-settings-message', 'Secret actuel invalide.');
    }
  });
  $('kiosk-transport')?.addEventListener('change', () => {
    if ($('kiosk-lan-field')) $('kiosk-lan-field').hidden = $('kiosk-transport').value !== 'lan';
  });
  onClick('kiosk-save', () => saveKioskConfig(false));
  onClick('kiosk-rotate-token', () => saveKioskConfig(true));
  $('kiosk-copy-link')?.addEventListener('click', () => {
    void copyText($('kiosk-pairing-link')?.href ?? '', 'kiosk-message', 'Lien tablette copié.');
  });
  $('poster-download')?.addEventListener('click', () => {
    downloadQrPng($('poster-qr'), 'pharmasoins-affiche-qr.png');
    text('poster-message', 'Code QR téléchargé.');
  });
  $('poster-copy')?.addEventListener('click', () => {
    void copyText($('poster-link')?.href ?? '', 'poster-message', 'Lien patient copié.');
  });
  $('poster-print')?.addEventListener('click', () => {
    document.body?.classList?.add('print-poster');
    const clearPrint = () => {
      document.body?.classList?.remove('print-poster');
      globalThis.removeEventListener?.('afterprint', clearPrint);
    };
    globalThis.addEventListener?.('afterprint', clearPrint);
    globalThis.print?.();
  });

  onClick('save-case-note', async () => {
    if (!selected) return;
    const note = $('case-note-input')?.value.trim() ?? '';
    if (!note) return;
    const r = await api('pharmacy-case-meta', { id: selected, note });
    if (r?.ok) {
      if ($('case-note-input')) $('case-note-input').value = '';
      renderCaseNotes(r.notes ?? []);
      if (selectedCase) selectedCase = { ...selectedCase, notes: r.notes ?? selectedCase.notes };
      result('Note ajoutée.');
    }
  });

  // Technician collection, pharmacist evaluation, intervention, documentation and follow-ups.
  onClick('vital-add', addVital);
  onClick('tech-confirm-btn', confirmTech);
  onClick('eval-save-btn', saveEvaluation);
  onClick('intervention-save-btn', saveIntervention);
  onClick('doc-save-btn', saveDocumentation);
  onClick('case-fu-add', addCaseFollowUp);
  onClick('no-followup-btn', async () => {
    const reply = await clinicalFetch({ noFollowUpRequired: true }, 'case-fu-message');
    if (reply) text('case-fu-message', 'Aucun suivi requis.');
  });
  onClick('copy-local-btn', () => copyText(selectedCase?.localCopy ?? '', 'doc-message', 'Dossier pharmacie copié.'));
  onClick('copy-ai-btn', () => copyText(selectedCase?.aiBriefText ?? selectedCase?.aiBrief?.text ?? '', 'doc-message', 'Brief IA sans données nominatives copié.'));
  onClick('email-summary-btn', async () => {
    if (!selected) return;
    const reply = await api('pharmacy-case-email-summary', { id: selected, origin: location.origin });
    text('doc-message', reply?.ok ? 'Lien résumé envoyé au patient.' : 'Envoi impossible.');
  });
  onClick('patient-split-btn', async () => {
    if (!selected) return;
    const id = selected;
    const reply = await api('pharmacy-case-patient-link', { id, split: true });
    if (reply?.ok) {
      await refreshAll();
      await openCase(id);
      result('Dossier dissocié.', true);
    }
  });
  onClick('patient-link-btn', async () => {
    const targetCaseId = $('patient-link-select')?.value;
    if (!selected || !targetCaseId) return result('Choisissez un dossier à associer.', true);
    const id = selected;
    const reply = await api('pharmacy-case-patient-link', { id, targetCaseId });
    if (reply?.ok) {
      await refreshAll();
      await openCase(id);
      result('Dossier associé.', true);
    }
  });
  $('lab-search')?.addEventListener('input', renderLabPanelBody);
  for (const id of ['tech-weight', 'tech-height', 'eval-smoker', 'eval-treated-hta', 'eval-frs-ack']) {
    $(id)?.addEventListener('change', () => renderCalcScores(selectedCase));
  }
  $('print-case-btn')?.addEventListener('click', () => globalThis.print?.());

  onClick('save-state', async () => {
    if (!selected) return result('Choisissez une consultation.', true);
    const id = selected;
    const status = $('case-state')?.value;
    const reply = await api('pharmacy-state', { id, status });
    if (reply.ok) {
      const group = $('case-group')?.value ?? 'open';
      const mismatched = group !== 'all' && closed.has(status) !== (group === 'closed');
      await refreshAll();
      if (mismatched) {
        if ($('case-detail')) $('case-detail').hidden = true;
        $('case-answers')?.replaceChildren();
        selected = null;
      } else {
        await openCase(id);
      }
    }
    result(reply.ok ? 'État enregistré.' : 'Impossible d’enregistrer l’état.', true);
  });

  $('case-appointment-slot')?.addEventListener('change', () => {
    const val = $('case-appointment-slot').value;
    if (val && $('case-appointment-at')) $('case-appointment-at').value = appointmentInput(Number(val));
  });

  const saveAppointment = async (appointmentAt, success, failure) => {
    if (!selected) return result('Choisissez une consultation.', true);
    const reply = await api('pharmacy-appointment', { id: selected, appointmentAt });
    if (!reply.ok) return result(failure, true);
    await refreshAll();
    text('appointment-status', success);
    result(success, true);
  };
  onClick('save-appointment', async () => {
    const slotVal = $('case-appointment-slot')?.value;
    const value = $('case-appointment-at')?.value;
    const at = slotVal ? Number(slotVal) : (value ? torontoEpoch(value) : NaN);
    if (!Number.isFinite(at)) return result('Indiquez une date et une heure valides.', true);
    await saveAppointment(at, 'Rendez-vous enregistré.', 'Impossible d’enregistrer le rendez-vous.');
  });
  onClick('clear-appointment', async () => {
    if ($('case-appointment-at')) $('case-appointment-at').value = '';
    if ($('case-appointment-slot')) $('case-appointment-slot').value = '';
    await saveAppointment(null, 'Rendez-vous retiré.', 'Impossible de retirer le rendez-vous.');
  });
  onClick('signout', async () => {
    if (activeVault) {
      activeVault.lock('signout');
      return;
    }
    if ((await api('pharmacy-signout', {})).ok) location.assign('/connexion');
  });
}

async function launchDashboard(pharmacy) {
  bindDashboardOnce();
  if ($('closed')) $('closed').hidden = true;
  if ($('signin-link')) $('signin-link').hidden = true;
  if ($('vault-gate')) $('vault-gate').hidden = true;

  const isVault = Boolean(activeVault);
  if ($('vault-sync-pill')) $('vault-sync-pill').hidden = !isVault;
  if ($('vault-lock')) $('vault-lock').hidden = !isVault;
  if ($('vault-storage-section')) $('vault-storage-section').hidden = !isVault;
  if ($('vault-kiosk-section')) $('vault-kiosk-section').hidden = !isVault;
  if ($('signout')) $('signout').hidden = isVault;

  text('address', pharmacy?.address || pharmacy?.name || '');
  text('profile-phone', pharmacy?.phone || '—');
  if ($('claim-ref')) $('claim-ref').value = pending;
  updateClaimPinVisibility();
  if ($('staff-date')) $('staff-date').value = selectedDay;
  if ($('quick-date')) $('quick-date').value = selectedDay;
  $('case-state')?.replaceChildren?.(...Object.entries(consultationStates).map(([value, label]) => new Option(label, value)));

  await Promise.all([settings(), loadHours(), loadCases(), loadFollowUps()]);
  renderMonth();
  renderSchedule();
  renderHistory();
  listCases();
  if (isVault) {
    updateVaultSyncUi({
      state: activeVault.syncState,
      lastSyncedAt: activeVault.lastSyncedAt,
      revision: activeVault.revision,
      cases: activeVault.cases.size,
      followUps: activeVault.followUps.size,
      adapterLabel: activeVault.adapter?.label,
    });
    await renderKioskSettings();
  }
  if ($('dashboard')) $('dashboard').hidden = false;
  panel(pending ? 'claim' : 'schedule');
  if (pending) {
    if (isPinQrInput(pending)) $('claim-pin')?.focus?.();
    else $('claim-confirm')?.focus?.();
  }
}

async function init() {
  const signup = document.querySelector('#signin-link a');
  if (pending && signup) signup.href += claimHashSuffix(pending);
  const reply = await handoffFetch('pharmacy-self');
  if (!reply.ok) {
    if (typeof globalThis.location?.protocol !== 'string' || !globalThis.location.protocol.startsWith('http')) return;
    await initVaultGate();
    return;
  }
  await launchDashboard(reply.pharmacy);
}

void init();
