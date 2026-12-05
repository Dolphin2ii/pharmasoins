import { downloadQrPng, drawHandoff, handoffFetch } from '/consultation-handoff.js';
import { LAB_PANELS, computeDashboardMetrics, calculateAge, buildZeroPiiAiBrief, formatZeroPiiAiBriefText, parseWeightInput, parseHeightInput, formatWeightDual, formatHeightDual, isValidIsoDate } from '/relay/v1/clinical-metrics.js';
import { deriveRamq } from '/relay/v1/ramq.js';
import { formatLiveRamq, formatLivePhone, attachLiveFormatter } from '/relay/v1/input-format.js';
import { consultationStates, needsIdentityConfirmation, renderAddenda, renderAnswers, renderPharmacistSummary, formatCompactDateTime } from '/consultation-display.js';
import { enhanceDateInput, enhanceAllDateInputs } from '/date-input.js';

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
const ACT_LABELS = { 'suivi-clinique': 'Suivi clinique', labo: 'Labo', autre: 'Autre' };
const PROGRESS_STEPS = [
  { id: 'patient_form', label: 'Formulaire patient', target: 'section-patient-form' },
  { id: 'tech_confirmed', label: 'Validation Tech / ATP', target: 'section-tech-intake' },
  { id: 'pharmacist_eval', label: 'Validation pharmacien', target: 'section-pharmacist-eval' },
  { id: 'intervention', label: 'Intervention', target: 'section-intervention' },
  { id: 'documentation', label: 'Documentation', target: 'section-documentation' },
  { id: 'follow_up', label: 'Suivi(s)', target: 'section-followups' },
  { id: 'completed', label: 'Complété', target: 'section-closure' },
];
const TECH_COMPLEMENT_ITEMS = [
  { key: 'allergies', label: 'Allergies', type: 'text', detailPlaceholder: 'Précisez les allergies…', noneValue: 'Aucune allergie connue', fromForm: (f) => f?.identity?.allergies || f?.answers?.allergies || '' },
  { key: 'intolerances', label: 'Intolérances', type: 'text', detailPlaceholder: 'Précisez les intolérances…', noneValue: 'Aucune intolérance connue', fromForm: (f) => f?.identity?.intolerances || f?.answers?.intolerances || '' },
  { key: 'smoking', label: 'Tabac / vapotage', type: 'smoking', detailKey: 'smokingAmount', detailPlaceholder: 'Quantité / paquets-année', fromForm: (f) => f?.answers?.smoking || null, detailFromForm: (f) => f?.answers?.smokingAmount || '' },
  { key: 'alcohol', label: 'Alcool', type: 'yesno', detailKey: 'alcoholPerWeek', detailPlaceholder: 'Consommations / semaine', fromForm: (f) => f?.answers?.alcohol || null, detailFromForm: (f) => f?.answers?.alcoholPerWeek || '' },
  { key: 'otherPharmacy', label: 'Autre pharmacie', type: 'yesno', detailKey: 'otherPharmacyDetails', detailPlaceholder: 'Nom / médicaments externes', fromForm: (f) => f?.answers?.otherPharmacy || null, detailFromForm: (f) => f?.answers?.otherPharmacyDetails || '' },
  { key: 'medsChanged', label: 'Rx cessés / modifiés', type: 'yesno', detailKey: 'medsChangedDetails', detailPlaceholder: 'Médicaments cessés ou modifiés', fromForm: (f) => f?.answers?.medsChanged || null, detailFromForm: (f) => f?.answers?.medsChangedDetails || '' },
  { key: 'otcNatural', label: 'MVL / produits naturels', type: 'yesno', detailKey: 'otcNaturalDetails', detailPlaceholder: 'Produits utilisés', fromForm: (f) => f?.answers?.otcNatural || null, detailFromForm: (f) => f?.answers?.otcNaturalDetails || '' },
];
const EVAL_TEMPLATE_LABELS = {
  soap: 'SOAP',
  'plan-de-soins': 'Plan de soins',
  dap: 'DAP',
  'condition-mineure': 'Condition mineure',
  ajustement: 'Ajustement',
};
const INTERVENTION_ACT_LABELS = {
  consultation: 'Consultation pharmacien',
  adaptation: 'Ajustement / modification de thérapie',
  prolongation: 'Prolongation d’ordonnance',
  'minor-ailment': 'Condition mineure / prophylaxie',
  'otc-recommendation': 'Recommandation MVL',
  referral: 'Référence médicale',
  vaccination: 'Vaccination',
  other: 'Autre acte clinique',
};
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
let selectedSlotStartsAt = 0;
let caseUrgencyFilter = 'all';
let activeLabPanel = null;
let techCompDraft = {};
let techCompTimer = null;
let techCompDirty = false;
let labSaveTimer = null;
let labsDirty = false;
let labSaveSeq = 0;
let bioSaveTimer = null;
let bioDirty = false;
let activeEvalTemplate = '';
let lastAppliedTemplateText = '';
let pendingTemplateKey = '';
let activeVault = null;
let currentPharmacy = null;
let patientQrFormat = 'letter';
let qrMatrixLoader = null;
let patientQrPrintCleanupTimer = null;
let dashboardBound = false;
let vaultGateBound = false;
let vaultModules = null;
let selectedAdapter = null;
let currentKioskToken = null;
let pendingRestore = null;
let scanStream = null;
let scanActive = false;
let syncRefreshQueue = Promise.resolve();
let knownCaseIds = null;
let unreadCaseCount = 0;
let latestIncomingCaseId = '';
let incomingPollTimer = null;
let incomingToastTimer = null;
let incomingVisibilityBound = false;
let currentAiAnalysis = null;
let currentAiPlanItems = [];
let currentAiCaseId = '';
let currentAiRequestSeq = 0;
let toolboxCatalog = null;
let toolboxModule = null;
let toolboxActiveCategory = 'all';
const TOOLBOX_LOCAL_KEY = 'ps_local_references_v1';

let vaccModulePromise = null;
let vaccController = null;
const api = (action, payload) => (activeVault ? activeVault.dispatch(action, payload) : handoffFetch(action, payload));

async function ensureVaccinationMounted() {
  if (vaccController) return vaccController;
  const host = $('vaccination-panel');
  if (!host || typeof globalThis.location?.protocol !== 'string' || !globalThis.location.protocol.startsWith('http')) {
    return null;
  }
  if (!vaccModulePromise) vaccModulePromise = import('/vaccination-view.js');
  const mod = await vaccModulePromise;
  if (!vaccController && mod?.mountVaccinationView) {
    vaccController = mod.mountVaccinationView(host, {
      api,
      getRole: () => 'pharmacist',
      isVisible: () => Boolean($('vaccination-panel') && !$('vaccination-panel').hidden),
    });
  }
  return vaccController;
}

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
const validIsoDate = (value) => (typeof isValidIsoDate === 'function'
  ? isValidIsoDate(value)
  : /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')));
const normSearch = (value) => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
const NONE_PATTERNS = /^(aucune?|aucune\s+(allergie|intolerance)\s+connue|aucun\s+connu|none|no\s+known.*|non|nil|ras|sans|s\/o|n\/?a)$/i;
const isNoneAnswerText = (value) => NONE_PATTERNS.test(normSearch(value));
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
  if (focus) el.focus?.({ preventScroll: true });
}

function panel(name) {
  for (const id of ['schedule', 'cases', 'vaccination', 'claim', 'history', 'settings']) {
    const node = $(`${id}-panel`);
    if (node) node.hidden = id !== name;
  }
  for (const button of document.querySelectorAll('[data-panel]')) {
    button.setAttribute('aria-pressed', String(button.dataset.panel === name));
  }
  if (name === 'cases') clearCasesBadge();
  if (name === 'settings' && !$('opening-hours-grid')?.children?.length) {
    renderOpeningHours();
  }
  if (name === 'vaccination') {
    void ensureVaccinationMounted().then((ctrl) => {
      if ($('vaccination-panel') && !$('vaccination-panel').hidden) ctrl?.activate?.();
    });
  } else {
    vaccController?.deactivate?.();
  }
  if (typeof globalThis.scrollTo === 'function') {
    globalThis.scrollTo({ top: 0, behavior: 'auto' });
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
  } else if (urgency === 'urgent' || urgency === 'semi-urgent') {
    pill.dataset.urgency = urgency;
    pill.textContent = URGENCY_LABELS[urgency];
  } else {
    pill.hidden = true;
  }
  return pill;
}

function setUrgentToggle(btnId, hiddenInputId, urgency) {
  const isUrgent = urgency === 'urgent';
  const btn = $(btnId);
  if (btn) btn.setAttribute('aria-pressed', String(isUrgent));
  if (hiddenInputId && $(hiddenInputId)) $(hiddenInputId).value = isUrgent ? 'urgent' : 'non-urgent';
}

function markTableauFieldInvalid(node, invalid) {
  if (!node) return;
  const wrap = node.closest?.('.field') ?? node.closest?.('.consent');
  if (invalid) {
    node.setAttribute?.('aria-invalid', 'true');
    wrap?.classList?.add('field-invalid');
  } else {
    node.removeAttribute?.('aria-invalid');
    wrap?.classList?.remove('field-invalid');
  }
}

function updateDetailUrgencyBadge(urgency, isCompleted = false) {
  const badge = $('case-detail-urgency-badge');
  if (!badge) return;
  if (isCompleted) {
    badge.hidden = false;
    badge.dataset.status = 'completed';
    delete badge.dataset.urgency;
    badge.textContent = 'Complété';
  } else if (urgency === 'urgent' || urgency === 'semi-urgent') {
    badge.hidden = false;
    delete badge.dataset.status;
    badge.dataset.urgency = urgency;
    badge.textContent = URGENCY_LABELS[urgency];
  } else {
    delete badge.dataset.status;
    delete badge.dataset.urgency;
    badge.textContent = '';
    badge.hidden = true;
  }
}

// ---- 1-click color-coded urgency radiogroup -------------------------------------------------
function setUrgencyGroup(groupId, urgency) {
  if (groupId === 'case-urgency-group') {
    setUrgentToggle('case-urgent-toggle', null, urgency);
    return;
  }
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
    const startInput = document.createElement('input');
    startInput.type = 'time';
    startInput.value = cfg.start ?? '09:00';
    startInput.dataset.hoursStart = key;
    startInput.disabled = !cfg.open;
    const endInput = document.createElement('input');
    endInput.type = 'time';
    endInput.value = cfg.end ?? '18:00';
    endInput.dataset.hoursEnd = key;
    endInput.disabled = !cfg.open;
    check.addEventListener('change', () => {
      span.textContent = check.checked ? 'Ouvert' : 'Fermée';
      startInput.disabled = !check.checked;
      endInput.disabled = !check.checked;
    });
    checkWrap.append(check, span);
    row.append(nameEl, checkWrap, startInput, endInput);
    host.append(row);
  }
}

function parseAddressFallback(address) {
  const raw = String(address ?? '').trim();
  const match = /^([^,]+),\s*([^,]+),\s*QC\s+([A-Z]\d[A-Z]\s?\d[A-Z]\d)$/i.exec(raw);
  if (!match) return { street: raw, city: '', postalCode: '' };
  const compact = match[3].toUpperCase().replace(/\s+/g, '');
  return {
    street: match[1].trim(),
    city: match[2].trim(),
    postalCode: compact.length === 6 ? `${compact.slice(0, 3)} ${compact.slice(3)}` : match[3].trim(),
  };
}

function populatePharmacyProfile(pharmacy) {
  if (!pharmacy) return;
  currentPharmacy = { ...(currentPharmacy ?? {}), ...pharmacy };
  text('address', pharmacy.address || pharmacy.name || '');
  text('profile-phone', pharmacy.phone ? `Téléphone : ${pharmacy.phone}` : '—');
  const fallback = (!pharmacy.street || !pharmacy.city || !pharmacy.postalCode)
    ? parseAddressFallback(pharmacy.address) : {};
  if ($('profile-name')) $('profile-name').value = pharmacy.name || '';
  if ($('profile-applicant')) $('profile-applicant').value = pharmacy.applicantName || '';
  if ($('profile-street')) $('profile-street').value = pharmacy.street || fallback.street || '';
  if ($('profile-city')) $('profile-city').value = pharmacy.city || fallback.city || '';
  if ($('profile-province')) $('profile-province').value = pharmacy.province || 'QC';
  if ($('profile-postal')) $('profile-postal').value = pharmacy.postalCode || fallback.postalCode || '';
  if ($('profile-phone-input')) $('profile-phone-input').value = pharmacy.phone || '';
  if ($('profile-fax')) $('profile-fax').value = pharmacy.fax || '';
  if ($('profile-email')) $('profile-email').value = pharmacy.email || '';
}

async function loadProfile() {
  const reply = await api('pharmacy-profile');
  if (reply?.ok && reply.pharmacy) {
    populatePharmacyProfile(reply.pharmacy);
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
  }
  renderOpeningHours();
  populateSlotSelect('quick-time', $('quick-date')?.value || selectedDay, selectedSlotStartsAt);
}

async function loadCases() {
  const reply = await api('pharmacy-cases');
  if (!reply.ok) {
    allCases = [];
    result('Consultations indisponibles.');
    return false;
  }
  allCases = (reply.cases ?? []).map((item) => ({ ...item }));
  const nextIds = new Set(allCases.map((item) => item.id).filter(Boolean));
  if (knownCaseIds !== null) {
    const newlyArrived = allCases.filter((item) => item?.id && !knownCaseIds.has(item.id) && !closed.has(item.status));
    if (newlyArrived.length) {
      const casesHidden = !$('cases-panel') || $('cases-panel').hidden;
      if (casesHidden) {
        unreadCaseCount += newlyArrived.length;
        updateCasesBadge();
      }
      showIncomingToast(newlyArrived[0]);
    }
  }
  knownCaseIds = nextIds;
  return true;
}

function updateCasesBadge() {
  const badge = $('cases-badge');
  if (!badge) return;
  badge.hidden = unreadCaseCount <= 0;
  badge.textContent = unreadCaseCount > 99 ? '99+' : String(unreadCaseCount);
}

function clearCasesBadge() {
  unreadCaseCount = 0;
  updateCasesBadge();
}

function dismissIncomingToast() {
  if (incomingToastTimer && typeof clearTimeout === 'function') {
    clearTimeout(incomingToastTimer);
    incomingToastTimer = null;
  }
  if ($('incoming-toast')) $('incoming-toast').hidden = true;
}

function showIncomingToast(item) {
  const toast = $('incoming-toast');
  if (!toast || !item) return;
  const titleEl = $('incoming-toast-title');
  const detailEl = $('incoming-toast-detail');
  if (titleEl) {
    titleEl.textContent = item.patientName
      ? `Nouvelle demande — ${item.patientName}`
      : 'Nouvelle demande reçue';
  }
  if (detailEl) {
    detailEl.textContent = [item.reason, item.caseCode].filter(Boolean).join(' · ') || 'Consultez l’onglet Consultations.';
  }
  latestIncomingCaseId = item.id || '';
  if ($('incoming-toast-open')) $('incoming-toast-open').hidden = !latestIncomingCaseId;
  toast.hidden = false;
  if (incomingToastTimer && typeof clearTimeout === 'function') {
    clearTimeout(incomingToastTimer);
  }
  if (typeof setTimeout === 'function') {
    incomingToastTimer = setTimeout(() => {
      incomingToastTimer = null;
      if ($('incoming-toast')) $('incoming-toast').hidden = true;
    }, 12000);
  }
}

function handleVaultInboxReceived(item) {
  result(`Nouvelle demande reçue depuis la tablette (${item?.caseCode ?? 'kiosque'}).`);
  if (!$('cases-panel') || $('cases-panel').hidden) {
    unreadCaseCount += 1;
    updateCasesBadge();
  }
  showIncomingToast(item);
}

async function pollIncomingCases() {
  if (($('dashboard')?.hidden ?? true) || activeVault?.locked) return;
  if (typeof document?.visibilityState === 'string' && document.visibilityState === 'hidden') return;
  const prevSize = knownCaseIds ? knownCaseIds.size : 0;
  const ok = await loadCases();
  if (!ok) return;
  const changed = knownCaseIds && knownCaseIds.size !== prevSize;
  if (changed || !$('incoming-toast')?.hidden) {
    listCases();
    renderMonth();
    renderSchedule();
    renderHistory();
  }
}

function startIncomingPoll() {
  if (incomingPollTimer && typeof clearInterval === 'function') {
    clearInterval(incomingPollTimer);
    incomingPollTimer = null;
  }
  if (typeof setInterval === 'function') {
    incomingPollTimer = setInterval(() => {
      void pollIncomingCases();
    }, 10000);
  }
  if (!incomingVisibilityBound && typeof document?.addEventListener === 'function') {
    incomingVisibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void pollIncomingCases();
    });
  }
}

function stopIncomingPoll() {
  if (incomingPollTimer && typeof clearInterval === 'function') {
    clearInterval(incomingPollTimer);
    incomingPollTimer = null;
  }
  knownCaseIds = null;
  unreadCaseCount = 0;
  latestIncomingCaseId = '';
  updateCasesBadge();
  dismissIncomingToast();
}

function triggerShareHref(buttonEl, href) {
  if (buttonEl?.dataset) buttonEl.dataset.shareHref = href;
  // Automated WebDriver sessions have no OS mailto:/sms: handler and a synthetic click can steal focus.
  if (globalThis.navigator?.webdriver) return;
  if (typeof document?.createElement !== 'function' || !document.body?.append) return;
  const link = document.createElement('a');
  link.href = href;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.append(link);
  link.click?.();
  link.remove?.();
}

async function loadFollowUps() {
  const reply = await api('pharmacy-followups');
  allFollowUps = reply?.ok ? (reply.followUps ?? []) : [];
}

function listCases() {
  const listEl = $('case-list');
  if (!listEl) return;
  const group = $('case-group')?.value || 'open';
  const urgencySelect = $('case-urgency-filter')?.value;
  if (urgencySelect) caseUrgencyFilter = urgencySelect;
  const sort = $('case-sort')?.value || 'urgency';
  const query = normSearch($('case-search')?.value ?? '');
  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  listEl.replaceChildren();

  let shown = allCases.filter(({ status }) => (group === 'all' ? true : closed.has(status) === (group === 'closed')));
  if (caseUrgencyFilter === 'urgent') {
    shown = shown.filter((item) => (item.urgency ?? 'non-urgent') === 'urgent');
  } else if (caseUrgencyFilter !== 'all') {
    shown = shown.filter((item) => (item.urgency ?? 'non-urgent') === caseUrgencyFilter);
  }
  if (tokens.length) {
    shown = shown.filter((item) => {
      const hay = normSearch(item.searchText || [item.patientName, item.reason, item.phone, item.caseCode, item.id].filter(Boolean).join(' '));
      return tokens.every((token) => hay.includes(token));
    });
  }
  shown = shown.slice().sort((left, right) => {
    if (sort === 'recent') return updatedMs(right) - updatedMs(left);
    if (sort === 'oldest') return updatedMs(left) - updatedMs(right);
    const byUrgency = urgencyRank(left.urgency) - urgencyRank(right.urgency);
    return byUrgency !== 0 ? byUrgency : updatedMs(right) - updatedMs(left);
  });

  const detailOpen = Boolean(selected && !$('case-detail')?.hidden);
  $('cases-panel')?.classList?.toggle('has-open-case', detailOpen);

  for (const item of shown) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'case-card-btn';
    button.dataset.caseId = item.id;
    button.dataset.urgency = closed.has(item.status) ? 'closed' : (URGENCY_LABELS[item.urgency] ? item.urgency : 'non-urgent');
    const isActive = item.id === selected;
    row.classList?.toggle('is-active-row', isActive && detailOpen);
    if (isActive) {
      button.classList?.add('is-active');
      button.setAttribute('aria-current', 'true');
    }

    const head = el('span', 'case-card-head');
    head.append(el('strong', 'case-card-name', item.patientName || 'Patient sans nom'));
    head.append(makeUrgencyPill(item.urgency, item.status === 'done'));
    if (isActive) head.append(el('span', 'case-card-open-tag', 'Ouvert'));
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
      return matchSearch([fu.patientRamq, fu.patientFirstName, fu.patientLastName, fu.patientPhone, fu.rxNumber, fu.actType]);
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
      const fullName = `${fu.patientFirstName ?? ''} ${fu.patientLastName ?? ''}`.trim();
      title.textContent = fullName || fu.patientRamq || 'Suivi clinique';
      const meta = document.createElement('div');
      meta.className = 'slot-meta';
      meta.append(makeUrgencyPill(fu.urgency, fu.status === 'completed'), document.createTextNode(' '));
      meta.append(document.createTextNode([
        `Suivi${occ}`,
        ACT_LABELS[fu.actType] ?? fu.actType,
        fu.patientRamq && fullName ? `RAMQ ${fu.patientRamq}` : null,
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

// ---- clinical metrics & tech validation ---------------------------------------------------
const techExpandedDetail = new Set();

function effectiveTechComplements(reply = selectedCase) {
  return { ...(reply?.clinical?.techComplements ?? {}), ...techCompDraft };
}

function techCompState(item, reply = selectedCase) {
  const merged = effectiveTechComplements(reply);
  if (item.type === 'text') {
    const raw = Object.hasOwn(merged, item.key) ? merged[item.key] : item.fromForm(reply?.form);
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) {
      if (techExpandedDetail.has(item.key)) return { value: 'yes', detail: '' };
      return { value: null, detail: '' };
    }
    if (isNoneAnswerText(trimmed)) return { value: 'no', detail: '' };
    return { value: 'yes', detail: trimmed };
  }
  const val = Object.hasOwn(merged, item.key) ? merged[item.key] : item.fromForm(reply?.form);
  const normalized = item.type === 'smoking'
    ? (['yes', 'no', 'former'].includes(val) ? val : null)
    : (val === 'yes' || val === 'no' ? val : null);
  const detail = item.detailKey
    ? String(Object.hasOwn(merged, item.detailKey) ? (merged[item.detailKey] ?? '') : (item.detailFromForm?.(reply?.form) ?? ''))
    : '';
  return { value: normalized, detail };
}

function renderTechValidationAlerts(reply = selectedCase) {
  const box = $('tech-validation-alerts');
  const idAlert = $('identity-alert');
  const missingList = $('tech-missing-list');
  if (!box || !reply) return;

  const needsId = typeof needsIdentityConfirmation === 'function' && needsIdentityConfirmation(reply.form);
  if (idAlert) idAlert.hidden = !needsId;

  const identity = reply.form?.identity ?? {};
  const clinical = reply.clinical ?? {};
  const missing = [];
  if (!validIsoDate(identity.dateOfBirth)) missing.push('Date de naissance');
  if (identity.sex !== 'female' && identity.sex !== 'male') missing.push('Sexe biologique');
  const hasW = Boolean(bioWeightKg('tech-weight') ?? clinical.techBiometrics?.weightKg ?? identity.weightKg);
  const hasH = Boolean(bioHeightCm('tech-height') ?? clinical.techBiometrics?.heightCm ?? identity.heightCm);
  if (!hasW) missing.push('Poids');
  if (!hasH) missing.push('Taille');
  for (const item of TECH_COMPLEMENT_ITEMS) {
    if (techCompState(item, reply).value === null) missing.push(item.label);
  }

  if (missingList) {
    missingList.replaceChildren();
    if (missing.length) {
      for (const label of missing) missingList.append(el('li', '', label));
    }
    missingList.hidden = missing.length === 0;
  }
  box.hidden = !needsId && missing.length === 0;
}

function syncTechBiometricsDetails(reply = selectedCase, { resetOpen = false } = {}) {
  const details = $('tech-biometrics-details');
  const summary = $('tech-biometrics-summary');
  if (!details || !reply) return;
  const clinical = reply.clinical ?? {};
  const identity = reply.form?.identity ?? {};
  const w = bioWeightKg('tech-weight') ?? clinical.techBiometrics?.weightKg ?? identity.weightKg ?? null;
  const h = bioHeightCm('tech-height') ?? clinical.techBiometrics?.heightCm ?? identity.heightCm ?? null;
  const hasBoth = Boolean(w && h);
  if (resetOpen) details.open = !hasBoth;
  if (summary) {
    summary.textContent = hasBoth
      ? `Biométrie — ${w} kg · ${h} cm (modifier)`
      : 'Biométrie (Poids / Taille — à compléter)';
  }
}

function scheduleBiometricsSave() {
  if (!selected) return;
  bioDirty = true;
  if (bioSaveTimer) globalThis.clearTimeout?.(bioSaveTimer);
  bioSaveTimer = globalThis.setTimeout?.(() => { void flushBiometricsSave(); }, 450);
}

async function flushBiometricsSave() {
  if (bioSaveTimer) { globalThis.clearTimeout?.(bioSaveTimer); bioSaveTimer = null; }
  if (!bioDirty || !selected) return true;
  bioDirty = false;
  const weight = bioWeightKg('tech-weight');
  const height = bioHeightCm('tech-height');
  const reply = await clinicalFetch({
    techBiometrics: {
      ...(weight !== null ? { weightKg: weight } : {}),
      ...(height !== null ? { heightCm: height } : {}),
    },
  }, 'tech-message', { quiet: true });
  return Boolean(reply?.ok);
}

function scheduleTechComplementsSave() {
  if (!selected) return;
  techCompDirty = true;
  text('tech-complements-status', 'Enregistrement…');
  if (techCompTimer) globalThis.clearTimeout?.(techCompTimer);
  techCompTimer = globalThis.setTimeout?.(() => { void flushTechComplements(); }, 450);
}

async function flushTechComplements() {
  if (techCompTimer) { globalThis.clearTimeout?.(techCompTimer); techCompTimer = null; }
  if (!techCompDirty || !selected) return true;
  techCompDirty = false;
  const payload = effectiveTechComplements(selectedCase);
  const reply = await clinicalFetch({ techComplements: payload }, 'tech-complements-status', { quiet: true });
  if (reply?.ok) {
    text('tech-complements-status', 'Vérifications enregistrées.');
    return true;
  }
  return false;
}

function renderTechComplements(reply = selectedCase) {
  const host = $('tech-complements-grid');
  if (!host || !reply) return;
  host.replaceChildren();
  for (const item of TECH_COMPLEMENT_ITEMS) {
    const state = techCompState(item, reply);
    const wrap = el('div', 'collecte-item');
    wrap.dataset.techCompKey = item.key;
    wrap.append(el('span', '', item.label));

    const btns = el('div', 'collecte-btns');
    const choices = item.type === 'smoking'
      ? [{ val: 'yes', label: 'Oui' }, { val: 'former', label: 'Ex' }, { val: 'no', label: 'Non' }]
      : [{ val: 'yes', label: 'Oui' }, { val: 'no', label: 'Non' }];

    const detailWrap = el('div', 'collecte-detail');
    detailWrap.hidden = state.value !== 'yes';
    const detailInput = document.createElement('input');
    detailInput.type = 'text';
    detailInput.maxLength = 400;
    detailInput.placeholder = item.detailPlaceholder;
    detailInput.value = state.detail;
    detailInput.setAttribute('aria-label', `${item.label} — précision`);
    detailInput.addEventListener('input', () => {
      const targetKey = item.type === 'text' ? item.key : item.detailKey;
      techCompDraft[targetKey] = detailInput.value.trim() || null;
      if (selectedCase) selectedCase.clinical = { ...(selectedCase.clinical ?? {}), techComplements: effectiveTechComplements(selectedCase) };
      renderTechValidationAlerts(selectedCase);
      renderCalcScores(selectedCase);
      scheduleTechComplementsSave();
    });
    detailWrap.append(detailInput);

    const refreshItemButtons = (activeVal) => {
      for (const b of btns.querySelectorAll?.('button[data-val]') ?? []) {
        b.setAttribute('aria-pressed', String(b.dataset.val === activeVal));
      }
      detailWrap.hidden = activeVal !== 'yes';
    };

    for (const c of choices) {
      const btn = el('button', '', c.label);
      btn.type = 'button';
      btn.dataset.val = c.val;
      btn.setAttribute('aria-pressed', String(state.value === c.val));
      btn.addEventListener('click', () => {
        if (item.type === 'text') {
          if (c.val === 'no') {
            techExpandedDetail.delete(item.key);
            techCompDraft[item.key] = item.noneValue;
            detailInput.value = '';
          } else {
            techExpandedDetail.add(item.key);
            const currentVal = String(detailInput.value ?? '').trim();
            techCompDraft[item.key] = currentVal || '';
          }
        } else {
          techCompDraft[item.key] = c.val;
          if (c.val !== 'yes' && item.detailKey) {
            techCompDraft[item.detailKey] = null;
          }
        }
        if (selectedCase) {
          selectedCase.clinical = { ...(selectedCase.clinical ?? {}), techComplements: effectiveTechComplements(selectedCase) };
        }
        refreshItemButtons(c.val);
        renderTechValidationAlerts(selectedCase);
        renderCalcScores(selectedCase);
        scheduleTechComplementsSave();
        if (c.val === 'yes') detailInput.focus?.();
      });
      btns.append(btn);
    }

    wrap.append(btns, detailWrap);
    host.append(wrap);
  }
}

function setVitalKind(kind = 'blood-pressure') {
  const normalized = kind === 'glycemia' ? 'glycemia' : 'blood-pressure';
  if ($('vital-kind')) $('vital-kind').value = normalized;
  for (const btn of document.querySelectorAll?.('#vital-kind-group button[data-vital-kind]') ?? []) {
    const active = btn.dataset.vitalKind === normalized;
    btn.setAttribute('aria-checked', String(active));
    btn.setAttribute('aria-pressed', String(active));
  }
  if ($('vital-bp-fields')) $('vital-bp-fields').hidden = normalized !== 'blood-pressure';
  if ($('vital-glycemia-field')) $('vital-glycemia-field').hidden = normalized !== 'glycemia';
}

function metricsFor(reply = selectedCase) {
  if (!reply || typeof computeDashboardMetrics !== 'function') return null;
  const clinical = { ...(reply.clinical ?? {}) };
  clinical.techComplements = effectiveTechComplements(reply);
  const evaluation = { ...(clinical.evaluation ?? {}) };
  const htaNode = $('eval-treated-hta');
  evaluation.treatedHta = htaNode ? Boolean(htaNode.checked) : (evaluation.treatedHta === true);
  evaluation.frsModelAcknowledged = true;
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

function frsMissingNote(missing = []) {
  const map = {
    'age-invalid': 'Âge exact',
    'sex-required': 'Sexe',
    'chol-invalid': 'Chol total',
    'chol-date-required': 'Date Chol',
    'hdl-invalid': 'HDL',
    'hdl-date-required': 'Date HDL',
    'sbp-invalid': 'TAs (signes vitaux)',
    'bp-date-required': 'Date TA',
    'smoker-required': 'Statut tabagique (Validation Tech / ATP)',
  };
  const labels = missing.map((code) => map[code] || code).filter(Boolean);
  return labels.length ? `Requis : ${labels.join(', ')}` : 'Données incomplètes';
}

function renderCalcScores(reply = selectedCase) {
  const host = $('calc-scores-grid');
  if (!host) return;
  const treatedChecked = reply?.clinical?.evaluation?.treatedHta === true;
  host.replaceChildren();
  const metrics = metricsFor(reply);
  const format = (value, unit) => (value === null || value === undefined || value === '' ? 'Non disponible' : `${value}${unit ? ` ${unit}` : ''}`);
  const egfr = metrics?.egfrCkdEpi?.value;
  const labDfge = metrics?.dfge?.value;
  const ckdStage = metrics?.ckdStage;
  const dfgParts = [];
  if (egfr !== null && egfr !== undefined) dfgParts.push(`CKD-EPI 2021${labDfge !== null && labDfge !== undefined ? ` · Labo ${labDfge}` : ''}`);
  else if (labDfge !== null && labDfge !== undefined) dfgParts.push('DFGe du laboratoire');
  else dfgParts.push('Créatinine datée requise');
  if (ckdStage) dfgParts.push(`Stade ${ckdStage}`);

  const bmi = metrics?.bmi;
  const bmiCategory = { underweight: 'Maigreur', normal: 'Normal', overweight: 'Embonpoint', obese: 'Obésité' }[bmi?.category] ?? null;
  const clcrNote = metrics?.clcrAdjusted?.value
    ? `Poids ajusté : ${metrics.clcrAdjusted.value} mL/min`
    : (metrics?.clcr?.value === null || metrics?.clcr?.value === undefined ? 'Créatinine datée, poids, sexe' : 'Estimation adulte');
  const frsCategoryLabel = { low: 'Risque faible (<10%)', intermediate: 'Risque intermédiaire (10–19%)', high: 'Risque élevé (≥20%)' }[metrics?.frs?.category] ?? null;

  const cards = [
    { label: 'Âge', value: format(metrics?.age, 'ans'), short: metrics?.age === null || metrics?.age === undefined ? 'À compléter' : 'Calculé', info: metrics?.age === null || metrics?.age === undefined ? 'Requis : date de naissance exacte.' : 'Calculé selon la date de naissance au dossier.' },
    { label: 'IMC (BMI)', value: format(bmi?.value, 'kg/m²'), short: bmiCategory ?? 'À compléter', info: bmiCategory ? `Catégorie : ${bmiCategory} (poids/taille²).` : 'Requis : poids et taille.' },
    { label: 'ClCr (Cockcroft-Gault)', value: format(metrics?.clcr?.value, 'mL/min'), short: metrics?.clcrAdjusted?.value ? `Ajustée ${metrics.clcrAdjusted.value}` : (metrics?.clcr?.value ? 'Adulte' : 'À compléter'), info: clcrNote },
    { label: 'DFG / DFGe', value: format(egfr ?? labDfge, 'mL/min/1,73m²'), short: ckdStage ? `Stade ${ckdStage}` : (egfr || labDfge ? 'Calculé' : 'À compléter'), info: dfgParts.join(' · ') },
    {
      id: 'frs',
      label: 'FRS 10 ans',
      value: format(metrics?.frs?.score, '%'),
      short: frsCategoryLabel ?? 'Données manquantes',
      info: frsCategoryLabel ? `Score cardiovasculaire Framingham 10 ans : ${frsCategoryLabel}.` : frsMissingNote(metrics?.frs?.missing ?? []),
    },
  ];

  if (metrics?.ibw?.value) {
    cards.push({
      label: 'Poids idéal (Devine)',
      value: format(metrics.ibw.value, 'kg'),
      short: metrics.ibw.adjBwKg ? `Ajusté ${metrics.ibw.adjBwKg} kg` : 'Devine',
      info: metrics.ibw.adjBwKg ? `Poids ajusté : ${metrics.ibw.adjBwKg} kg` : 'Formule de Devine selon taille et sexe.',
    });
  }
  if (metrics?.bsa?.value) {
    cards.push({ label: 'Surface corporelle', value: format(metrics.bsa.value, 'm²'), short: 'Mosteller', info: 'Surface corporelle calculée par formule de Mosteller.' });
  }
  if (metrics?.nonHdl?.value !== null && metrics?.nonHdl?.value !== undefined) {
    cards.push({
      label: 'Cholestérol non-HDL',
      value: format(metrics.nonHdl.value, 'mmol/L'),
      short: metrics.nonHdl.cholHdlRatio ? `Ratio ${metrics.nonHdl.cholHdlRatio}` : 'Calculé',
      info: metrics.nonHdl.cholHdlRatio ? `Ratio Chol/HDL : ${metrics.nonHdl.cholHdlRatio}` : 'Cholestérol total − HDL.',
    });
  }
  if (metrics?.map?.value) {
    cards.push({
      label: 'PAM',
      value: format(metrics.map.value, 'mmHg'),
      short: metrics.map.pulsePressure !== null && metrics.map.pulsePressure !== undefined ? `PP ${metrics.map.pulsePressure}` : 'TA moy.',
      info: metrics.map.pulsePressure !== null && metrics.map.pulsePressure !== undefined ? `Pression pulsée : ${metrics.map.pulsePressure} mmHg (dernière TA valide).` : 'Pression artérielle moyenne.',
    });
  }
  if (metrics?.correctedCalcium?.value) {
    cards.push({ label: 'Calcium corrigé', value: format(metrics.correctedCalcium.value, 'mmol/L'), short: 'Albumine', info: 'Calcium corrigé selon l’albumine (g/L).' });
  }
  if (metrics?.fib4?.value !== null && metrics?.fib4?.value !== undefined) {
    const fibCat = { low: 'Faible (<1,30)', indeterminate: 'Indéterminé', high: 'Élevé (>2,67)' }[metrics.fib4.category] ?? '';
    cards.push({ label: 'Score FIB-4', value: String(metrics.fib4.value), short: fibCat || 'Calculé', info: 'Calculé avec âge, AST, ALT et plaquettes.' });
  }
  if (metrics?.eag?.value) {
    cards.push({ label: 'eAG', value: format(metrics.eag.value, 'mmol/L'), short: 'HbA1c', info: 'Glycémie moyenne estimée selon HbA1c.' });
  }
  if (metrics?.correctedSodium?.value) {
    cards.push({ label: 'Sodium corrigé', value: format(metrics.correctedSodium.value, 'mmol/L'), short: 'Katz', info: 'Formule de Katz selon glycémie.' });
  }

  for (const card of cards) {
    const box = el('div', 'calc-kpi-card');
    const head = el('div', 'calc-kpi-head');
    head.append(el('span', 'calc-kpi-label', card.label));
    if (card.info) {
      const wrap = el('span', 'calc-info-wrap');
      const infoBtn = el('button', 'calc-info-btn', 'i');
      infoBtn.type = 'button';
      infoBtn.setAttribute('aria-label', `Détails ${card.label} : ${card.info}`);
      const pop = el('span', 'calc-info-popover', card.info);
      pop.setAttribute('role', 'tooltip');
      wrap.append(infoBtn, pop);
      head.append(wrap);
    }
    box.append(head, el('span', 'calc-kpi-value', card.value), el('span', 'calc-kpi-note', card.short || ''));
    if (card.id === 'frs') {
      const htaWrap = document.createElement('label');
      htaWrap.className = 'frs-hta-check';
      const htaCheck = document.createElement('input');
      htaCheck.type = 'checkbox';
      htaCheck.id = 'eval-treated-hta';
      htaCheck.checked = treatedChecked;
      htaCheck.addEventListener('change', () => {
        if (!selectedCase) return;
        selectedCase.clinical = {
          ...(selectedCase.clinical ?? {}),
          evaluation: { ...(selectedCase.clinical?.evaluation ?? {}), treatedHta: htaCheck.checked },
        };
        renderCalcScores(selectedCase);
        void clinicalFetch({
          calcOnly: true,
          evaluation: { treatedHta: htaCheck.checked, frsModelAcknowledged: true },
        }, 'eval-message', { quiet: true });
      });
      htaWrap.append(htaCheck, document.createTextNode(' HTA traitée'));
      box.append(htaWrap);
    }
    host.append(box);
  }
}

function renderMetricsPreview(reply = selectedCase) {
  renderCalcScores(reply);
  if ($('ai-brief-preview')) $('ai-brief-preview').textContent = reply?.aiBriefText ?? reply?.aiBrief?.text ?? '';
  if ($('email-summary-btn')) $('email-summary-btn').hidden = Boolean(activeVault) || !reply?.hasPatientEmail;
}

// ---- technician collection: vitals, labs ------------------------------------------------------
function renderVitals(vitals = []) {
  const host = $('vitals-list');
  text('vital-count-badge', vitals.length ? `(${vitals.length})` : '');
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

function formatRefRange(low, high) {
  if (low !== null && low !== undefined && high !== null && high !== undefined) return `${low} – ${high}`;
  if (low !== null && low !== undefined) return `≥ ${low}`;
  if (high !== null && high !== undefined) return `≤ ${high}`;
  return '—';
}

function currentCaseLabs() {
  return Array.isArray(selectedCase?.clinical?.labs) ? selectedCase.clinical.labs : [];
}

function setLabSaveStatus(state, message = '') {
  const node = $('lab-save-status');
  if (!node) return;
  if (state) node.dataset.state = state;
  else delete node.dataset.state;
  node.textContent = message;
}

function updateLabPanelCounts() {
  const host = $('lab-panels');
  if (!host || typeof LAB_PANELS === 'undefined' || !Array.isArray(LAB_PANELS)) return;
  const entered = new Set(currentCaseLabs().filter((r) => r?.value !== null && r?.value !== undefined && String(r.value).trim() !== '').map((r) => r.analyte));
  for (const chip of host.querySelectorAll?.('button[data-panel]') ?? []) {
    const panelDef = LAB_PANELS.find((p) => p.id === chip.dataset.panel);
    if (!panelDef) continue;
    const count = (panelDef.labs ?? []).filter((entry) => entered.has(entry.id)).length;
    chip.textContent = count > 0 ? `${panelDef.label?.fr ?? panelDef.id} (${count})` : (panelDef.label?.fr ?? panelDef.id ?? '');
    chip.setAttribute('aria-pressed', String(activeLabPanel === panelDef.id));
  }
}

function renderLabs(labs = []) {
  if ($('tech-labs-summary-label')) {
    $('tech-labs-summary-label').textContent = labs.length ? `Laboratoires (${labs.length})` : 'Laboratoires';
  }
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
    const value = row.value ?? '—';
    li.append(el('span', 'vital-text', `${name} · ${value}${row.unit ? ` ${row.unit}` : ''} · ${row.collectedOn ?? '—'}`));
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
  for (const panelDef of LAB_PANELS) {
    const chip = el('button', 'chip', panelDef?.label?.fr ?? panelDef?.id ?? '');
    chip.type = 'button';
    chip.dataset.panel = panelDef.id;
    chip.setAttribute('aria-pressed', String(activeLabPanel === panelDef.id));
    chip.addEventListener('click', () => {
      activeLabPanel = panelDef.id;
      if ($('lab-search')) $('lab-search').value = '';
      updateLabPanelCounts();
      renderLabPanelBody();
    });
    host.append(chip);
  }
  updateLabPanelCounts();
}

function scheduleLabsSave() {
  if (!selected) return;
  labsDirty = true;
  setLabSaveStatus('saving', 'Enregistrement…');
  if (labSaveTimer) globalThis.clearTimeout?.(labSaveTimer);
  labSaveTimer = globalThis.setTimeout?.(() => { void flushLabsSave(); }, 450);
}

async function flushLabsSave() {
  if (labSaveTimer) { globalThis.clearTimeout?.(labSaveTimer); labSaveTimer = null; }
  if (!labsDirty || !selected) return true;
  const seq = ++labSaveSeq;
  labsDirty = false;
  const reply = await clinicalFetch({ labs: currentCaseLabs() }, 'lab-save-status', { quiet: true, labSeq: seq });
  if (reply?.ok) {
    if (!labsDirty && seq === labSaveSeq) setLabSaveStatus('saved', 'Enregistré automatiquement');
    return true;
  }
  setLabSaveStatus('error', 'Erreur d’enregistrement');
  return false;
}

function upsertCaseLab(entry, valueRaw, collectedOnRaw, valueInput) {
  if (!selectedCase) return;
  const valTrimmed = String(valueRaw ?? '').trim();
  const num = Number(valTrimmed.replace(/,/g, '.'));
  const oor = valTrimmed !== '' && Number.isFinite(num)
    && ((entry.low !== null && entry.low !== undefined && num < entry.low)
      || (entry.high !== null && entry.high !== undefined && num > entry.high));
  valueInput?.classList?.toggle('is-out-of-range', oor);

  const toolbarDate = validIsoDate($('lab-date')?.value) ? $('lab-date').value : dayKey(new Date());
  const dateToUse = validIsoDate(collectedOnRaw) ? collectedOnRaw : toolbarDate;
  const labs = currentCaseLabs().slice();
  const idx = labs.findIndex((r) => r?.analyte === entry.id);

  if (!valTrimmed) {
    if (idx === -1) return;
    labs.splice(idx, 1);
  } else if (idx >= 0) {
    labs[idx] = {
      ...labs[idx],
      analyte: entry.id,
      value: valTrimmed,
      unit: entry.unit ?? '',
      collectedOn: dateToUse,
      referenceRange: formatRefRange(entry.low, entry.high),
      availability: 'available',
    };
  } else {
    labs.push({
      id: globalThis.crypto?.randomUUID?.() ?? `${entry.id}-${Date.now()}`,
      analyte: entry.id,
      value: valTrimmed,
      unit: entry.unit ?? '',
      collectedOn: dateToUse,
      referenceRange: formatRefRange(entry.low, entry.high),
      availability: 'available',
      source: 'manual',
    });
  }

  selectedCase.clinical = { ...(selectedCase.clinical ?? {}), labs };
  renderLabs(labs);
  updateLabPanelCounts();
  renderCalcScores(selectedCase);
  scheduleLabsSave();
}

function renderLabPanelBody() {
  const host = $('lab-panel-body');
  if (!host) return;
  host.replaceChildren();
  if (typeof LAB_PANELS === 'undefined' || !Array.isArray(LAB_PANELS)) return;
  const search = normSearch($('lab-search')?.value ?? '');
  if (!activeLabPanel) activeLabPanel = LAB_PANELS[0]?.id ?? null;
  const panels = search ? LAB_PANELS : LAB_PANELS.filter((panelDef) => panelDef.id === activeLabPanel);
  const entries = [];
  for (const panelDef of panels) {
    for (const entry of panelDef.labs ?? []) {
      if (search && !normSearch(`${entry.label?.fr ?? ''} ${entry.label?.en ?? ''} ${entry.id}`).includes(search)) continue;
      entries.push(entry);
    }
  }
  if (!entries.length) {
    host.append(el('p', 'muted small', 'Aucun analyte ne correspond à la recherche.'));
    return;
  }

  const savedByAnalyte = new Map();
  for (const row of currentCaseLabs()) {
    if (row?.analyte && !savedByAnalyte.has(row.analyte)) savedByAnalyte.set(row.analyte, row);
  }

  const table = el('table', 'lab-table');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['Analyte', 'Valeur', 'Unité', 'Valeurs de référence', 'Date']) headRow.append(el('th', '', label));
  head.append(headRow);
  const body = document.createElement('tbody');
  const defaultDate = validIsoDate($('lab-date')?.value) ? $('lab-date').value : dayKey(new Date());

  for (const entry of entries) {
    const existing = savedByAnalyte.get(entry.id);
    const row = document.createElement('tr');
    row.append(el('td', 'lab-analyte', entry.label?.fr ?? entry.id));

    const valueInput = document.createElement('input');
    valueInput.type = 'text';
    valueInput.inputMode = 'decimal';
    valueInput.className = 'lab-value-input';
    valueInput.value = existing?.value ?? '';
    valueInput.setAttribute('aria-label', `Valeur ${entry.label?.fr ?? entry.id}`);
    const initNum = Number(String(valueInput.value).replace(/,/g, '.'));
    if (valueInput.value && Number.isFinite(initNum) && ((entry.low !== null && initNum < entry.low) || (entry.high !== null && initNum > entry.high))) {
      valueInput.classList?.add('is-out-of-range');
    }
    const valueCell = document.createElement('td');
    valueCell.append(valueInput);

    const refLabel = formatRefRange(entry.low, entry.high);
    row.append(valueCell, el('td', 'lab-unit', entry.unit ?? ''), el('td', 'lab-ref', refLabel));

    const dateInput = document.createElement('input');
    dateInput.type = 'text';
    dateInput.inputMode = 'numeric';
    dateInput.maxLength = 10;
    dateInput.placeholder = 'AAAA-MM-JJ';
    dateInput.autocomplete = 'off';
    if (!dateInput.dataset) dateInput.dataset = {};
    dateInput.dataset.smartDate = '1';
    dateInput.dataset.labDateRow = entry.id;
    dateInput.value = validIsoDate(existing?.collectedOn) ? existing.collectedOn : defaultDate;
    dateInput.setAttribute('aria-label', `Date ${entry.label?.fr ?? entry.id}`);
    const dateCell = document.createElement('td');
    dateCell.append(dateInput);
    row.append(dateCell);
    body.append(row);

    if (typeof enhanceDateInput === 'function') enhanceDateInput(dateInput);
    valueInput.addEventListener('input', () => {
      upsertCaseLab(entry, valueInput.value, dateInput.value, valueInput);
    });
    dateInput.addEventListener('change', () => {
      if (!validIsoDate(dateInput.value)) return;
      if (String(valueInput.value ?? '').trim() !== '') {
        upsertCaseLab(entry, valueInput.value, dateInput.value, valueInput);
      }
    });
  }
  table.append(head, body);
  host.append(table);
}

async function flushPendingClinicalSaves() {
  await Promise.all([
    flushTechComplements(),
    flushBiometricsSave(),
    flushLabsSave(),
  ]);
}

async function clinicalFetch(payload, messageId = 'result', { quiet = false, labSeq = null } = {}) {
  if (!selected) {
    if (!quiet) result('Choisissez une consultation.', true);
    return null;
  }
  const id = selected;
  const reply = await api('pharmacy-case-clinical', { id, ...payload });
  if (!reply?.ok) {
    text(messageId, 'Enregistrement impossible.');
    return null;
  }
  if (selectedCase && selected === id) {
    const isLabPayload = Object.hasOwn(payload, 'labs');
    const keepLocalLabs = labsDirty || !isLabPayload || (labSeq !== null && labSeq !== labSaveSeq);
    const localLabs = currentCaseLabs();
    const localBio = selectedCase.clinical?.techBiometrics;
    const mergedClinical = { ...(reply.clinical ?? selectedCase.clinical) };
    if (keepLocalLabs) mergedClinical.labs = localLabs;
    if (techCompDirty || !Object.hasOwn(payload, 'techComplements')) {
      mergedClinical.techComplements = effectiveTechComplements(selectedCase);
    }
    if (bioDirty && localBio) mergedClinical.techBiometrics = localBio;
    selectedCase = {
      ...selectedCase,
      clinical: mergedClinical,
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
    renderLabs(currentCaseLabs());
    updateLabPanelCounts();
    renderTechValidationAlerts(selectedCase);
    syncTechBiometricsDetails(selectedCase, { resetOpen: false });
    await loadCases();
    listCases();
  }
  return reply;
}

async function addVital() {
  if (!selected) return result('Choisissez une consultation.', true);
  const kind = $('vital-kind')?.value === 'glycemia' ? 'glycemia' : 'blood-pressure';
  const rawDate = ($('vital-date')?.value ?? '').trim();
  if (rawDate && !validIsoDate(rawDate)) return text('tech-message', 'Date invalide (AAAA-MM-JJ).');
  const measuredOn = rawDate || dayKey(new Date());
  if ($('vital-date') && !$('vital-date').value) $('vital-date').value = measuredOn;
  const note = $('vital-note')?.value.trim() || null;
  const row = { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), kind, measuredOn, note };
  if (kind === 'blood-pressure') {
    row.sbp = numberOrNull($('vital-sbp')?.value);
    row.dbp = numberOrNull($('vital-dbp')?.value);
    row.pulse = numberOrNull($('vital-pulse')?.value);
    if (row.sbp === null || row.dbp === null) return text('tech-message', 'TAs et TAd sont requis.');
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

async function removeLab(id) {
  labsDirty = false;
  if (labSaveTimer) { globalThis.clearTimeout?.(labSaveTimer); labSaveTimer = null; }
  const existing = currentCaseLabs();
  const reply = await clinicalFetch({ labs: existing.filter((row) => row.id !== id) }, 'tech-message');
  if (reply) {
    renderLabPanelBody();
    updateLabPanelCounts();
    setLabSaveStatus('saved', 'Enregistré automatiquement');
    text('tech-message', 'Laboratoire retiré.');
  }
}

async function confirmTech() {
  if (!selected) return result('Choisissez une consultation.', true);
  await flushPendingClinicalSaves();
  const weight = bioWeightKg('tech-weight');
  const height = bioHeightCm('tech-height');
  const payload = {
    techComplements: effectiveTechComplements(selectedCase),
    vitals: Array.isArray(selectedCase?.clinical?.vitals) ? selectedCase.clinical.vitals : [],
    labs: currentCaseLabs(),
    techBiometrics: {
      ...(weight !== null ? { weightKg: weight } : {}),
      ...(height !== null ? { heightCm: height } : {}),
    },
    confirmTech: true,
    techInitials: $('tech-initials')?.value.trim() || undefined,
  };
  const reply = await clinicalFetch(payload, 'tech-message');
  if (reply) text('tech-message', 'Validation Technicien(ne) / ATP transmise au pharmacien.');
}

// ---- pharmacist evaluation, templates, intervention, documentation ---------------------------
function updateEvalTemplateButtons(activeKey = activeEvalTemplate) {
  for (const btn of document.querySelectorAll?.('#eval-template-bar button[data-eval-template]') ?? []) {
    btn.setAttribute('aria-pressed', String(btn.dataset.evalTemplate === activeKey));
  }
}

function buildEvaluationTemplate(key, reply = selectedCase) {
  const m = metricsFor(reply) ?? {};
  const form = reply?.form ?? {};
  const answers = form.answers ?? {};
  const clinical = reply?.clinical ?? {};
  const comps = effectiveTechComplements(reply);
  const vitals = Array.isArray(clinical.vitals) ? clinical.vitals : [];
  const labs = currentCaseLabs();

  const agePart = m.age !== null && m.age !== undefined ? `${m.age} ans` : 'Âge N/D';
  const sexPart = form.identity?.sex === 'female' ? 'F' : form.identity?.sex === 'male' ? 'H' : '';
  const reason = answers.reason || 'À préciser';
  const allergies = comps.allergies || form.identity?.allergies || 'À vérifier';
  const conditions = ($('eval-conditions')?.value ?? '').trim() || clinical.evaluation?.conditions || '—';
  const meds = ($('eval-meds')?.value ?? '').trim() || clinical.evaluation?.meds || '—';

  const latestBp = vitals.filter((v) => v.kind === 'blood-pressure' && v.sbp).slice(-1)[0];
  const latestGlu = vitals.filter((v) => v.kind === 'glycemia' && v.glycemia).slice(-1)[0];
  const objLines = [];
  if (m.weightKg || m.heightCm) objLines.push(`Biométrie : ${m.weightKg ? `${m.weightKg} kg` : ''}${m.heightCm ? ` · ${m.heightCm} cm` : ''}${m.bmi?.value ? ` · IMC ${m.bmi.value} kg/m²` : ''}`);
  if (latestBp) objLines.push(`TA : ${latestBp.sbp}/${latestBp.dbp} mmHg${latestBp.pulse ? ` · Pouls ${latestBp.pulse}` : ''} (${latestBp.measuredOn})`);
  if (latestGlu) objLines.push(`Glycémie capillaire : ${latestGlu.glycemia} mmol/L (${latestGlu.measuredOn})`);
  if (m.egfrCkdEpi?.value || m.clcr?.value) objLines.push(`Fonction rénale : ${m.egfrCkdEpi?.value ? `DFGe ${m.egfrCkdEpi.value} mL/min/1,73m²` : ''}${m.clcr?.value ? ` · ClCr ${m.clcr.value} mL/min` : ''}`);
  if (m.frs?.score !== null && m.frs?.score !== undefined) objLines.push(`FRS 10 ans : ${m.frs.score} % (${m.frs.category})`);
  if (labs.length) {
    objLines.push(`Labos saisis : ${labs.slice(0, 6).map((l) => `${l.analyte}=${l.value}${l.unit ? ` ${l.unit}` : ''}`).join(', ')}`);
  }
  const objText = objLines.length ? objLines.join('\n- ') : 'Signes vitaux / laboratoires pertinents : à compléter';

  if (key === 'plan-de-soins') {
    return [
      `Modèle : Plan de soins pharmaceutiques (${agePart}${sexPart ? `, ${sexPart}` : ''})`,
      `Motif : ${reason} · Allergies : ${allergies}`,
      '',
      '1. PROBLÈME(S) PHARMACOTHÉRAPEUTIQUE(S) (PPL)',
      `- Conditions : ${conditions}`,
      `- Médication actuelle : ${meds}`,
      '',
      '2. OBJECTIFS THÉRAPEUTIQUES',
      '- Efficacité : ',
      '- Innocuité / adhésion : ',
      '',
      '3. DONNÉES CLINIQUES & OPTIONS',
      `- ${objText}`,
      '- Option retenue et justification : ',
      '',
      '4. PLAN D’INTERVENTION & SUIVI',
      '- Suivi prévu (efficacité / tolérance / labos) : ',
    ].join('\n');
  }
  if (key === 'dap') {
    return [
      `Modèle : DAP (${agePart}${sexPart ? `, ${sexPart}` : ''})`,
      `D — DONNÉES (Subjectives & Objectives)`,
      `- Motif : ${reason} · Allergies : ${allergies}`,
      `- ${objText}`,
      '',
      'A — ANALYSE CLINIQUE',
      `- Conditions : ${conditions}`,
      '- Évaluation efficacité, sécurité, adhésion et interactions : ',
      '',
      'P — PLAN & SUIVI',
      '- Décision / recommandation au patient ou prescripteur : ',
      '- Paramètres et date de suivi : ',
    ].join('\n');
  }
  if (key === 'condition-mineure') {
    return [
      `Modèle : Condition mineure (${agePart}${sexPart ? `, ${sexPart}` : ''})`,
      `Motif : ${reason} · Allergies : ${allergies}`,
      '',
      '1. TABLEAU CLINIQUE & DRAPEAUX ROUGES',
      `- Début / évolution : ${[answers.onset, answers.course, answers.intensity].filter(Boolean).join(' · ') || 'À préciser'}`,
      '- Signaux d’alarme exclus : ',
      '',
      '2. CRITÈRES D’ADMISSIBILITÉ (PL 67)',
      '- Critères réglementaires vérifiés : ',
      '',
      '3. DÉCISION & INTERVENTION',
      '- Traitement prescrit / MVL / mesures non pharmacologiques : ',
      '',
      '4. SURVEILLANCE & RÉFÉRENCE',
      '- Signes de consultation médicale / délai de réévaluation : ',
    ].join('\n');
  }
  if (key === 'ajustement') {
    return [
      `Modèle : Ajustement de thérapie (${agePart}${sexPart ? `, ${sexPart}` : ''})`,
      `Allergies : ${allergies} · Conditions : ${conditions}`,
      '',
      '1. MÉDICAMENT VISÉ & CIBLE THÉRAPEUTIQUE',
      `- Médication actuelle : ${meds}`,
      '- Cible visée et justification : ',
      '',
      '2. DONNÉES OBJECTIVES À L’APPUI',
      `- ${objText}`,
      '',
      '3. AJUSTEMENT PROPOSÉ',
      '- Modification (dose / posologie / formulation / durée) : ',
      '',
      '4. COMMUNICATION PRESCRIPTEUR & SUIVI',
      '- Paramètres d’efficacité/innocuité et échéancier de suivi : ',
    ].join('\n');
  }
  return [
    `Modèle : SOAP (${agePart}${sexPart ? `, ${sexPart}` : ''})`,
    `S — SUBJECTIF`,
    `- Motif : ${reason} · Allergies : ${allergies}`,
    `- Évolution / symptômes : ${[answers.onset, answers.course, answers.intensity].filter(Boolean).join(' · ') || 'À préciser'}`,
    '',
    'O — OBJECTIF',
    `- ${objText}`,
    '',
    'A — ANALYSE / ÉVALUATION',
    `- Conditions : ${conditions}`,
    `- Médication : ${meds}`,
    '- Évaluation clinique et sécurité : ',
    '',
    'P — PLAN & SUIVI',
    '- Intervention / conseils / suivi prévu : ',
  ].join('\n');
}

function commitEvaluationTemplate(key, mode = 'replace') {
  const area = $('eval-assessment');
  if (!area || !EVAL_TEMPLATE_LABELS[key]) return;
  const generated = buildEvaluationTemplate(key, selectedCase);
  if (mode === 'append' && area.value.trim()) {
    area.value = `${area.value.trim()}\n\n${generated}`;
  } else {
    area.value = generated;
  }
  activeEvalTemplate = key;
  lastAppliedTemplateText = generated;
  pendingTemplateKey = '';
  if ($('eval-template-confirm')) $('eval-template-confirm').hidden = true;
  updateEvalTemplateButtons(key);
  area.focus?.();
}

function applyEvaluationTemplate(key) {
  if (!EVAL_TEMPLATE_LABELS[key]) return;
  const area = $('eval-assessment');
  const current = (area?.value ?? '').trim();
  if (!current || current === lastAppliedTemplateText.trim()) {
    commitEvaluationTemplate(key, 'replace');
    return;
  }
  pendingTemplateKey = key;
  if ($('eval-template-confirm')) $('eval-template-confirm').hidden = false;
  else commitEvaluationTemplate(key, 'replace');
}

function addIsoDays(dateStr, days) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr ?? '')) ? dateStr : dayKey(new Date());
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0), 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

async function callZeroPiiAssist(mode, extra = {}, caseObj = selectedCase) {
  if (!caseObj && !Object.keys(extra).length) return null;
  const clar = ($('pharmacist-clarification')?.value ?? caseObj?.clinical?.pharmacistClarification ?? '').trim();
  if (!activeVault && selected) {
    const reply = await handoffFetch('pharmacy-ai-assist', {
      id: selected,
      mode,
      pharmacistClarification: clar,
      metrics: metricsFor(caseObj),
      ...extra,
    });
    if (reply?.ok) return reply;
  }
  if (typeof fetch !== 'function') return null;
  try {
    const base = caseObj ? buildZeroPiiCasePayloadForAi(caseObj, clar) : {};
    const resp = await fetch('/api/ai/assist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ ...base, mode, metrics: metricsFor(caseObj), ...extra }),
    });
    if (resp.ok) return await resp.json();
  } catch { /* fallback null */ }
  return null;
}

function renderTechGuidance(reply) {
  const box = $('tech-ai-guidance');
  const chips = $('tech-ai-guidance-chips');
  if (!box) return;
  if (!reply?.ok) {
    box.hidden = true;
    return;
  }
  text('tech-ai-guidance-summary', reply.summary || '');
  text('tech-ai-guidance-rationale', reply.rationale || '');
  if (chips) {
    chips.replaceChildren();
    for (const v of Array.isArray(reply.suggestedVitals) ? reply.suggestedVitals : []) {
      chips.append(el('li', '', `Signe vital : ${v}`));
    }
    for (const l of Array.isArray(reply.suggestedLabs) ? reply.suggestedLabs : []) {
      chips.append(el('li', '', `Labo DSQ : ${l}`));
    }
    chips.hidden = chips.children.length === 0;
  }
  box.hidden = false;
}

async function requestTechGuidanceForSelected(caseObj = selectedCase) {
  if (!caseObj || !$('tech-ai-guidance')) return;
  const caseId = selected;
  const reply = await callZeroPiiAssist('tech-guidance', {}, caseObj);
  if (selected === caseId && reply?.ok) renderTechGuidance(reply);
}

async function saveEvaluation() {
  await flushPendingClinicalSaves();
  const reply = await clinicalFetch({
    evaluation: {
      treatedHta: Boolean($('eval-treated-hta')?.checked),
      frsModelAcknowledged: true,
      template: activeEvalTemplate || null,
      assessment: $('eval-assessment')?.value ?? '',
      pharmInitials: $('eval-pharm-initials')?.value.trim() || null,
    },
    ...(($('pharmacist-clarification') ? { pharmacistClarification: $('pharmacist-clarification').value ?? '' } : {})),
  }, 'eval-message');
  if (reply) text('eval-message', 'Évaluation enregistrée.');
}

async function saveIntervention() {
  const actType = $('intervention-act')?.value || 'consultation';
  const reply = await clinicalFetch({
    intervention: {
      actType,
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
  const ramq = String(identity.ramq ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const alertBox = $('case-fu-missing-alert');
  if (!phone && ramq.length < 4 && (!firstName || !lastName)) {
    if (alertBox) { alertBox.textContent = 'Identité ou téléphone/RAMQ manquant au dossier.'; alertBox.hidden = false; }
    return text('case-fu-message', 'Identité du patient incomplète.');
  }
  const dateInput = $('case-fu-date');
  const firstDueOn = dateInput?.value?.trim() ?? '';
  if (!firstDueOn || !validIsoDate(firstDueOn)) {
    markTableauFieldInvalid(dateInput, true);
    if (alertBox) { alertBox.textContent = 'Indiquez une première date valide (AAAA-MM-JJ) en rouge.'; alertBox.hidden = false; }
    dateInput?.focus?.();
    return text('case-fu-message', 'Choisissez la date du suivi.');
  }
  markTableauFieldInvalid(dateInput, false);
  if (alertBox) alertBox.hidden = true;
  const payload = {
    id: selected,
    caseId: selected,
    ...(firstName ? { firstName } : {}),
    ...(lastName ? { lastName } : {}),
    ...(phone ? { phone } : {}),
    ...(ramq ? { ramq } : {}),
    actType: $('case-fu-act')?.value || 'suivi-clinique',
    urgency: selectedCase.urgency === 'urgent' ? 'urgent' : 'non-urgent',
    firstDueOn,
    intervalDays: Number($('case-fu-interval')?.value || 14),
    plannedCount: Number($('case-fu-count')?.value || 1),
    note: $('case-fu-note')?.value.trim() || undefined,
  };
  let reply = await api('pharmacy-followup-create-by-case', payload);
  if (!reply?.ok) reply = await api('pharmacy-followup-create', payload);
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

async function closeCaseDetail() {
  await flushPendingClinicalSaves();
  selected = null;
  selectedCase = null;
  techCompDraft = {};
  techExpandedDetail.clear();
  activeEvalTemplate = '';
  lastAppliedTemplateText = '';
  pendingTemplateKey = '';
  if ($('case-detail')) $('case-detail').hidden = true;
  if ($('eval-template-confirm')) $('eval-template-confirm').hidden = true;
  $('case-answers')?.replaceChildren();
  $('cases-panel')?.classList?.remove('has-open-case');
  listCases();
}

async function openCase(id) {
  const switchingCase = selected !== id;
  if (selected && selected !== id) {
    await flushPendingClinicalSaves();
  }
  selected = id;
  if (switchingCase) {
    currentAiAnalysis = null;
    currentAiPlanItems = [];
    currentAiCaseId = '';
  }
  techCompDraft = {};
  techExpandedDetail.clear();
  labsDirty = false;
  techCompDirty = false;
  bioDirty = false;
  if (labSaveTimer) { globalThis.clearTimeout?.(labSaveTimer); labSaveTimer = null; }
  if (techCompTimer) { globalThis.clearTimeout?.(techCompTimer); techCompTimer = null; }
  if (bioSaveTimer) { globalThis.clearTimeout?.(bioSaveTimer); bioSaveTimer = null; }
  if ($('case-detail')) $('case-detail').hidden = true;
  $('case-answers')?.replaceChildren();
  const reply = await api('pharmacy-case', { id });
  if (selected !== id) return;
  if (!reply.ok) {
    selected = null;
    selectedCase = null;
    currentAiAnalysis = null;
    currentAiPlanItems = [];
    currentAiCaseId = '';
    if ($('case-detail')) $('case-detail').hidden = true;
    $('cases-panel')?.classList?.remove('has-open-case');
    listCases();
    return result('Cette consultation est indisponible.');
  }
  const details = await api('config?lang=fr');
  if (selected !== id || !details.ok) return;
  selectedCase = reply;
  const definition = details.definition;
  const identity = reply.form?.identity ?? {};
  const clinical = reply.clinical ?? {};
  const patientLabel = [identity.firstName, identity.lastName].filter(Boolean).join(' ')
    || reply.patientName
    || (identity.ramq && typeof formatLiveRamq === 'function' ? formatLiveRamq(identity.ramq) : identity.ramq)
    || 'Dossier';

  text('case-detail-title', patientLabel);
  updateDetailUrgencyBadge(reply.urgency ?? 'non-urgent', reply.status === 'done');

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

  // 1. Validation Technicien(ne) / ATP
  if ($('tech-weight')) { $('tech-weight').value = clinical.techBiometrics?.weightKg ?? identity.weightKg ?? ''; delete $('tech-weight').dataset.unitOverride; }
  if ($('tech-height')) { $('tech-height').value = clinical.techBiometrics?.heightCm ?? identity.heightCm ?? ''; delete $('tech-height').dataset.unitOverride; }
  refreshBioPreviews();
  syncTechBiometricsDetails(reply, { resetOpen: true });
  renderTechComplements(reply);
  renderTechValidationAlerts(reply);
  text('tech-complements-status', '');
  if ($('tech-initials')) $('tech-initials').value = clinical.techInitials ?? '';
  setVitalKind('blood-pressure');
  const today = dayKey(new Date());
  if ($('vital-date') && !$('vital-date').value) $('vital-date').value = today;
  if ($('lab-date')) $('lab-date').value = today;
  if ($('lab-search')) $('lab-search').value = '';
  if ($('tech-labs-details')) $('tech-labs-details').open = false;
  if ($('tech-vitals-details')) $('tech-vitals-details').open = false;
  if ($('tech-ai-guidance')) $('tech-ai-guidance').hidden = true;
  if ($('followup-ai-box')) $('followup-ai-box').hidden = true;
  if ($('followup-ai-apply-btn')) $('followup-ai-apply-btn').hidden = true;
  if ($('case-fu-missing-alert')) $('case-fu-missing-alert').hidden = true;
  markTableauFieldInvalid($('case-fu-date'), false);
  setLabSaveStatus('', '');
  renderVitals(Array.isArray(clinical.vitals) ? clinical.vitals : []);
  renderLabs(Array.isArray(clinical.labs) ? clinical.labs : []);
  renderLabPanels();
  renderLabPanelBody();
  text('tech-message', '');

  // 2. Validation pharmacien
  const evaluation = clinical.evaluation ?? {};
  activeEvalTemplate = evaluation.template ?? '';
  lastAppliedTemplateText = '';
  pendingTemplateKey = '';
  if ($('eval-template-confirm')) $('eval-template-confirm').hidden = true;
  updateEvalTemplateButtons(activeEvalTemplate);
  if ($('eval-assessment')) $('eval-assessment').value = evaluation.assessment ?? '';
  if ($('eval-pharm-initials')) $('eval-pharm-initials').value = evaluation.pharmInitials ?? '';
  text('eval-message', '');

  // 3. Intervention + documentation
  const intervention = clinical.intervention ?? {};
  const actVal = intervention.actType && INTERVENTION_ACT_LABELS[intervention.actType] ? intervention.actType : 'consultation';
  if ($('intervention-act')) $('intervention-act').value = actVal;
  text('intervention-inferred-badge', `Acte déduit : ${INTERVENTION_ACT_LABELS[actVal]}`);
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

  if ($('pharmacist-clarification')) $('pharmacist-clarification').value = clinical.pharmacistClarification ?? '';
  text('pharmacist-dictate-status', '');
  text('ai-plan-status', '');

  text('appointment-status', '');
  if ($('case-detail')) {
    $('case-detail').hidden = false;
    if (typeof $('case-detail').scrollTop === 'number') $('case-detail').scrollTop = 0;
  }
  $('cases-panel')?.classList?.add('has-open-case');
  listCases();
  if (typeof globalThis.scrollTo === 'function') globalThis.scrollTo({ top: 0, behavior: 'auto' });
  void requestAiAnalysisForSelected();
  void requestTechGuidanceForSelected(reply);
}

const TRIAGE_FALLBACK_LABELS = {
  'pharmacy-treatable': 'Prise en charge possible en pharmacie',
  'further-assessment': 'Évaluation complémentaire requise',
  'medical-referral': 'Référence médicale recommandée',
  'emergency-911': 'Urgence — 911 / urgence médicale',
};

function buildZeroPiiCasePayloadForAi(caseObj, clarification = '') {
  const form = caseObj?.form ?? {};
  const answers = form.answers ?? {};
  const identity = form.identity ?? {};
  const clinical = caseObj?.clinical ?? {};
  const ageRaw = typeof calculateAge === 'function' ? calculateAge(identity.dateOfBirth) : null;
  const ageYears = Number.isInteger(ageRaw) && ageRaw >= 0 && ageRaw <= 120 ? ageRaw : null;
  const { photoAttachment: _omitPhoto, ...safeAnswers } = answers;
  return {
    locale: form.locale === 'en' ? 'en' : 'fr',
    category: answers.category || 'consultation',
    motif: answers.reason || '',
    ageYears,
    sex: identity.sex || '',
    weightKg: clinical.techBiometrics?.weightKg ?? identity.weightKg ?? null,
    heightCm: clinical.techBiometrics?.heightCm ?? identity.heightCm ?? null,
    pregnant: clinical.techComplements?.pregnant ?? identity.pregnant ?? '',
    breastfeeding: clinical.techComplements?.breastfeeding ?? identity.breastfeeding ?? '',
    allergies: clinical.techComplements?.allergies ?? identity.allergies ?? '',
    intolerances: clinical.techComplements?.intolerances ?? identity.intolerances ?? '',
    form: {
      locale: form.locale === 'en' ? 'en' : 'fr',
      intent: form.intent ?? null,
      answers: safeAnswers,
    },
    clinical: {
      techBiometrics: clinical.techBiometrics ?? null,
      techComplements: clinical.techComplements ?? null,
      vitals: Array.isArray(clinical.vitals) ? clinical.vitals : [],
      labs: Array.isArray(clinical.labs) ? clinical.labs : [],
      evaluation: clinical.evaluation
        ? { conditions: clinical.evaluation.conditions ?? '', meds: clinical.evaluation.meds ?? '' }
        : null,
    },
    pharmacistClarification: clarification,
  };
}

function renderAiPlanChecklist() {
  const host = $('ai-plan-list');
  if (!host) return;
  host.replaceChildren();
  for (const item of currentAiPlanItems) {
    const label = document.createElement('label');
    label.className = 'ai-plan-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = item.selected !== false;
    cb.addEventListener('change', () => {
      item.selected = cb.checked;
    });
    const textCol = document.createElement('span');
    textCol.className = 'ai-plan-item-text';
    textCol.append(el('strong', '', item.label || ''));
    if (item.detail) textCol.append(el('span', 'small muted', item.detail));
    label.append(cb, textCol);
    host.append(label);
  }
}

function renderAiAnalysis(analysis, caseId = selected) {
  const targetCaseId = caseId || selected || '';
  const customKept = targetCaseId && currentAiCaseId === targetCaseId
    ? currentAiPlanItems.filter((item) => String(item?.id ?? '').startsWith('custom-'))
    : [];
  currentAiAnalysis = analysis;
  currentAiCaseId = targetCaseId;
  const generatedItems = (Array.isArray(analysis?.planRapide) ? analysis.planRapide : []).map((item, idx) => ({
    id: item.id || `plan-${idx + 1}`,
    category: item.category || 'action',
    label: item.label || '',
    detail: item.detail || '',
    selected: item.selected !== false,
  }));
  currentAiPlanItems = [...generatedItems, ...customKept];

  const decision = analysis?.decisionRapide ?? {};
  const triage = TRIAGE_FALLBACK_LABELS[decision.triage] ? decision.triage : 'further-assessment';
  if ($('ai-triage-pill')) {
    $('ai-triage-pill').dataset.triage = triage;
    $('ai-triage-pill').textContent = decision.triageLabel || TRIAGE_FALLBACK_LABELS[triage];
  }
  if ($('ai-source-badge')) {
    $('ai-source-badge').textContent = analysis?.source === 'opencode-go' ? 'IA OpenCode Go' : 'Protocole Québec local';
  }
  text('ai-decision-headline', decision.headline || '');
  text('ai-decision-rationale', decision.rationale || '');

  const attentionList = $('ai-attention-list');
  const attentionPts = Array.isArray(decision.attentionPoints) ? decision.attentionPoints.filter(Boolean) : [];
  if (attentionList) {
    attentionList.replaceChildren(...attentionPts.map((pt) => el('li', '', pt)));
  }
  if ($('ai-attention-box')) $('ai-attention-box').hidden = attentionPts.length === 0;

  const scoresBox = $('ai-scores-box');
  const scores = Array.isArray(decision.scores) ? decision.scores : [];
  if (scoresBox) {
    scoresBox.replaceChildren();
    for (const sc of scores) {
      const scoreTitle = sc?.name || sc?.label;
      if (!scoreTitle) continue;
      const chip = el('div', 'ai-score-chip');
      const scoreVal = sc.score !== undefined && sc.max !== undefined
        ? ` : ${sc.score}/${sc.max}`
        : (sc.value !== undefined && sc.value !== '' ? ` : ${sc.value}` : '');
      chip.append(el('strong', '', `${scoreTitle}${scoreVal}`));
      if (sc.interpretation) chip.append(el('span', 'small muted', sc.interpretation));
      scoresBox.append(chip);
    }
    scoresBox.hidden = scoresBox.children.length === 0;
  }
  if ($('ai-decision-card')) $('ai-decision-card').hidden = false;

  const exp = analysis?.explainer ?? {};
  if ($('ai-facts-list')) {
    const facts = Array.isArray(exp.factsUsed) ? exp.factsUsed.filter(Boolean) : [];
    $('ai-facts-list').replaceChildren(...facts.map((f) => el('li', '', f)));
  }
  if ($('ai-reasoning-list')) {
    const steps = Array.isArray(exp.reasoningSteps) ? exp.reasoningSteps.filter(Boolean) : [];
    $('ai-reasoning-list').replaceChildren(...steps.map((s) => el('li', '', s)));
  }
  const missing = Array.isArray(exp.missingInfo) ? exp.missingInfo.filter(Boolean) : [];
  if ($('ai-missing-list')) {
    $('ai-missing-list').replaceChildren(...missing.map((m) => el('li', '', m)));
  }
  if ($('ai-missing-wrap')) $('ai-missing-wrap').hidden = missing.length === 0;
  text('ai-disclaimer', exp.disclaimer || 'Aide à la décision clinique — la validation finale relève du pharmacien.');
  if ($('ai-explainer-details')) $('ai-explainer-details').hidden = false;

  renderAiPlanChecklist();
  if ($('ai-plan-card')) $('ai-plan-card').hidden = false;

  const claimBox = $('ai-claimability-box');
  const claim = analysis?.claimability ?? null;
  if (claimBox && claim && (claim.rule || claim.statusLabel)) {
    const pill = $('ai-claimability-status-pill');
    if (pill) {
      pill.dataset.claimStatus = claim.status || 'verify-criteria';
      pill.textContent = claim.statusLabel || 'Critères à vérifier au comptoir';
    }
    text('ai-claimability-rule', [claim.rule, claim.title].filter(Boolean).join(' — '));
    text('ai-claimability-rationale', claim.rationale || '');
    const condHost = $('ai-claimability-conditions');
    const conds = Array.isArray(claim.conditionsToVerify) ? claim.conditionsToVerify.filter(Boolean) : [];
    if (condHost) {
      condHost.replaceChildren(...conds.map((c) => el('li', '', c)));
      condHost.hidden = conds.length === 0;
    }
    text('ai-claimability-disclaimer', claim.disclaimer || '');
    claimBox.hidden = false;
  } else if (claimBox) {
    claimBox.hidden = true;
  }

  const refsList = $('ai-references-list');
  const refs = Array.isArray(analysis?.references) ? analysis.references : [];
  if (refsList) {
    refsList.replaceChildren();
    for (const ref of refs) {
      if (!ref?.title || typeof ref.url !== 'string' || !ref.url.startsWith('https://')) continue;
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = ref.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = ref.title;
      li.append(link);
      const meta = [ref.authority, ref.accessType === 'restricted' ? 'Professionnel' : 'Accès libre'].filter(Boolean).join(' · ');
      if (meta) li.append(el('span', 'small muted ai-ref-meta', meta));
      if (ref.whyRelevant) li.append(el('p', 'small muted ai-ref-why', ref.whyRelevant));
      refsList.append(li);
    }
  }
  if ($('ai-references-card')) $('ai-references-card').hidden = !refsList?.children?.length;
}

async function requestAiAnalysisForSelected() {
  if (!selected || !selectedCase || !$('ai-clinical-panel')) return;
  const caseId = selected;
  const seq = ++currentAiRequestSeq;
  const clarification = ($('pharmacist-clarification')?.value ?? selectedCase.clinical?.pharmacistClarification ?? '').trim();
  if ($('ai-analyze-btn')) $('ai-analyze-btn').disabled = true;
  if ($('pharmacist-reanalyze-btn')) $('pharmacist-reanalyze-btn').disabled = true;
  text('ai-panel-status', 'Analyse clinique sans données personnelles en cours…');

  let reply = null;
  try {
    if (!activeVault) {
      reply = await handoffFetch('pharmacy-ai-analyze', { id: caseId, pharmacistClarification: clarification });
    }
    if ((!reply || !reply.ok) && typeof fetch === 'function') {
      const resp = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(buildZeroPiiCasePayloadForAi(selectedCase, clarification)),
      });
      if (resp.ok) reply = await resp.json();
    }
  } catch {
    reply = null;
  } finally {
    if ($('ai-analyze-btn')) $('ai-analyze-btn').disabled = false;
    if ($('pharmacist-reanalyze-btn')) $('pharmacist-reanalyze-btn').disabled = false;
  }
  if (selected !== caseId || seq !== currentAiRequestSeq) return;
  if (!reply?.ok) {
    text('ai-panel-status', 'Analyse clinique indisponible pour ce dossier.');
    return;
  }
  text('ai-panel-status', '');
  renderAiAnalysis(reply, caseId);
}

function documentAiPlanIntoCase() {
  if (!currentAiAnalysis) return;
  const checked = currentAiPlanItems.filter((item) => item.selected !== false && item.label);
  const dec = currentAiAnalysis.decisionRapide ?? {};
  const lines = [
    `Décision rapide : ${dec.triageLabel || ''}${dec.headline ? ` — ${dec.headline}` : ''}`,
    dec.rationale || '',
  ].filter(Boolean);
  if (Array.isArray(dec.attentionPoints) && dec.attentionPoints.length) {
    lines.push('', `Points d’attention : ${dec.attentionPoints.join(' ; ')}`);
  }
  const clar = ($('pharmacist-clarification')?.value ?? '').trim();
  if (clar) lines.push('', `Précision du pharmacien : ${clar}`);
  if (checked.length) {
    lines.push('', 'Plan rapide retenu :');
    for (const item of checked) {
      lines.push(`- ${item.label}${item.detail ? ` (${item.detail})` : ''}`);
    }
  }
  const blockText = lines.join('\n');
  const evalArea = $('eval-assessment');
  if (evalArea) {
    const existing = evalArea.value.trim();
    if (!existing || existing.startsWith('Décision rapide :')) evalArea.value = blockText;
    else evalArea.value = `${existing}\n\n${blockText}`;
    evalArea.dispatchEvent?.(new Event('input', { bubbles: true }));
  }
  const intArea = $('intervention-summary');
  if (intArea && checked.length) {
    const planBulletText = checked.map((i) => `• ${i.label}`).join('\n');
    const existingInt = intArea.value.trim();
    if (!existingInt || existingInt.startsWith('• ')) intArea.value = planBulletText;
    else intArea.value = `${existingInt}\n${planBulletText}`;
    intArea.dispatchEvent?.(new Event('input', { bubbles: true }));
  }
  text('ai-plan-status', 'Plan documenté dans Évaluation clinique et Notes internes de l’intervention.');
}

function readLocalToolboxRefs() {
  try {
    const raw = globalThis.localStorage?.getItem(TOOLBOX_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalToolboxRefs(items) {
  try {
    globalThis.localStorage?.setItem(TOOLBOX_LOCAL_KEY, JSON.stringify(items));
  } catch { /* storage blocked */ }
}

async function ensureToolboxLoaded() {
  if (!toolboxModule) toolboxModule = await import('/relay/v1/references-catalog.js');
  if (!toolboxCatalog && typeof fetch === 'function') {
    const resp = await fetch('/references-catalog.json', { cache: 'no-store' });
    if (resp.ok) toolboxCatalog = await resp.json();
  }
  return Boolean(toolboxModule && toolboxCatalog);
}

function renderToolboxCategories() {
  const host = $('toolbox-categories');
  if (!host || !toolboxModule) return;
  host.replaceChildren();
  const categories = [
    { id: 'all', labelFr: 'Toutes' },
    ...(Array.isArray(toolboxCatalog?.categories)
      ? toolboxCatalog.categories.map((cat) => ({ id: cat.id, labelFr: cat.label?.fr || cat.id }))
      : []),
    { id: 'local', labelFr: 'Vos références' },
  ];
  for (const cat of categories) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip template-chip';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(toolboxActiveCategory === cat.id));
    btn.textContent = cat.labelFr || cat.id;
    btn.addEventListener('click', () => {
      toolboxActiveCategory = cat.id;
      renderToolboxCategories();
      renderToolboxResults();
    });
    host.append(btn);
  }
}

function renderToolboxResults() {
  const list = $('toolbox-results');
  if (!list || !toolboxModule || !toolboxCatalog) return;
  const localRaw = readLocalToolboxRefs();
  const mergedList = toolboxModule.mergeLocalReferences(toolboxCatalog, localRaw);
  const query = ($('toolbox-search')?.value ?? '').trim();
  const rawAccess = $('toolbox-access-filter')?.value || 'all';
  const accessType = rawAccess === 'all'
    ? null
    : (rawAccess === 'open' ? 'public' : (rawAccess === 'restricted' ? 'free-account-required' : rawAccess));
  const matches = toolboxActiveCategory === 'local'
    ? toolboxModule.searchReferences({ references: mergedList.filter((e) => e.sourceScope === 'local') }, { query, accessType })
    : toolboxModule.searchReferences({ references: mergedList }, {
      query,
      category: toolboxActiveCategory === 'all' ? null : toolboxActiveCategory,
      accessType,
    });

  text('toolbox-count', `${matches.length} référence${matches.length > 1 ? 's' : ''}`);
  list.replaceChildren();
  if (!matches.length) {
    list.append(el('li', 'muted small', 'Aucune référence trouvée pour ce filtre.'));
    return;
  }
  for (const entry of matches.slice(0, 60)) {
    const li = document.createElement('li');
    li.className = 'toolbox-item';
    const top = el('div', 'toolbox-item-head');
    if (typeof entry.url === 'string' && entry.url.startsWith('https://')) {
      const a = document.createElement('a');
      a.href = entry.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = entry.title;
      top.append(a);
    } else {
      top.append(el('strong', '', entry.title));
    }
    const badges = el('div', 'toolbox-item-badges');
    if (entry.authority) badges.append(el('span', 'section-role-badge', entry.authority));
    badges.append(el('span', 'section-role-badge', (entry.accessType === 'free-account-required' || entry.accessType === 'restricted') ? 'Compte requis' : 'Accès libre'));
    top.append(badges);
    li.append(top);
    if (entry.summary) li.append(el('p', 'small muted', entry.summary));
    if (entry.sourceScope === 'local') {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ghost compact-btn';
      del.textContent = 'Supprimer';
      del.addEventListener('click', () => {
        const remaining = readLocalToolboxRefs().filter((item) => item?.url !== entry.url);
        writeLocalToolboxRefs(remaining);
        renderToolboxResults();
      });
      li.append(del);
    }
    list.append(li);
  }
}

async function openToolboxDialog() {
  showModal($('toolbox-dialog'), true);
  text('toolbox-count', 'Chargement du catalogue…');
  try {
    const ok = await ensureToolboxLoaded();
    if (!ok) {
      text('toolbox-count', 'Catalogue clinique indisponible.');
      return;
    }
    renderToolboxCategories();
    renderToolboxResults();
    $('toolbox-search')?.focus?.();
  } catch {
    text('toolbox-count', 'Catalogue clinique indisponible.');
  }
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
    if (selected && !isEditingInsideCaseDetail() && !labsDirty && !techCompDirty && !bioDirty && !document.querySelector?.('dialog[open]')) {
      await openCase(selected);
    }
    if (event?.reason === 'restore' && !event?.local) {
      await settings();
      await loadHours();
      await renderKioskSettings();
      text('vault-settings-message', 'Coffre mis à jour suite à une restauration.');
    }
    if ($('vaccination-panel') && !$('vaccination-panel').hidden) {
      void vaccController?.refresh?.();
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

const QR_FORMAT_HINTS = {
  letter: 'Papier Lettre 8,5 × 11 po — idéal pour le comptoir ou la salle d’attente.',
  label: 'Étiquette pharmacie compacte (~86 × 48 mm) — format horizontal pour imprimante thermique d’étiquettes.',
  receipt: 'Reçu Rx — rouleau thermique Zebra ZD421 (80 mm) centré pour imprimante pharmacie.',
};

async function loadQrMatrixAuto() {
  if (vaultModules?.qrMatrixAuto) return vaultModules.qrMatrixAuto;
  if (!qrMatrixLoader) {
    qrMatrixLoader = import('/relay/v1/qr.js')
      .then((mod) => mod?.qrMatrixAuto ?? null)
      .catch(() => null);
  }
  return await qrMatrixLoader;
}

function patientQrUrl() {
  const origin = String(location.origin || '').replace(/\/+$/, '');
  if (activeVault) return activeVault.buildWaitingRoomUrl({ origin });
  return `${origin}/formulaire${currentPharmacy?.id ? `?pharmacy=${encodeURIComponent(currentPharmacy.id)}` : ''}`;
}

function patientQrPharmacyMeta() {
  const fullUrl = patientQrUrl();
  const pharmacyName = currentPharmacy?.name || activeVault?.meta?.pharmacy?.name || 'Votre pharmacie';
  const rawPhone = currentPharmacy?.phone || activeVault?.meta?.pharmacy?.phone || '';
  const phone = rawPhone && rawPhone !== '—' ? rawPhone : '';
  const hostPath = location.host ? `${location.host}/formulaire` : '/formulaire';
  return { pharmacyName, phone, hostPath, fullUrl };
}

function syncPatientQrPrintSheet() {
  const printHost = $('patient-qr-print-sheet');
  if (!printHost) return;
  const { pharmacyName, phone, hostPath } = patientQrPharmacyMeta();
  const canvas = $('patient-qr-canvas');
  const dataUrl = typeof canvas?.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
  const img = document.createElement('img');
  img.className = 'patient-qr-print-img';
  img.alt = 'Code QR du formulaire patient';
  if (dataUrl) img.src = dataUrl;

  if (patientQrFormat === 'letter') {
    const header = el('div', 'qr-print-text');
    header.append(el('p', 'qr-sheet-brand', 'PharmaSoins'));
    header.append(el('p', 'qr-sheet-pharmacy', pharmacyName));
    if (phone) header.append(el('p', 'qr-sheet-phone', phone));
    header.append(el('h2', 'qr-sheet-heading', 'Scannez pour remplir le formulaire de consultation'));
    const steps = el('ol', 'qr-sheet-steps');
    for (const stepText of [
      'Ouvrez l’appareil photo de votre téléphone.',
      'Scannez ce code QR pour ouvrir le formulaire sécurisé.',
      'Remplissez vos renseignements, puis présentez le code ou votre nom au comptoir.',
    ]) {
      steps.append(el('li', '', stepText));
    }
    const footer = el('div', 'qr-print-text');
    footer.append(
      steps,
      el('p', 'qr-sheet-url', hostPath),
      el('p', 'qr-sheet-emergency', 'Urgence : 911 · Info-Santé : 811, option 1'),
    );
    printHost.replaceChildren(header, img, footer);
    return;
  }

  const copy = el('div', 'qr-print-text');
  if (patientQrFormat === 'receipt') copy.append(el('p', 'qr-sheet-brand', 'PharmaSoins'));
  copy.append(el('p', 'qr-sheet-pharmacy', pharmacyName));
  if (phone) copy.append(el('p', 'qr-sheet-phone', phone));
  copy.append(
    el('p', 'qr-sheet-compact-note', 'Scannez avec votre téléphone pour accéder au formulaire patient.'),
    el('p', 'qr-sheet-url', hostPath),
    el('p', 'qr-sheet-emergency', 'Urgence : 911 · Info-Santé : 811'),
  );
  printHost.replaceChildren(img, copy);
}

function applyPatientQrFormat(format) {
  patientQrFormat = ['letter', 'label', 'receipt'].includes(format) ? format : 'letter';
  for (const btn of document.querySelectorAll?.('#qr-format-group button[data-qr-format]') ?? []) {
    btn.setAttribute('aria-checked', String(btn.dataset.qrFormat === patientQrFormat));
  }
  const sheet = $('patient-qr-sheet');
  if (sheet) sheet.dataset.printFormat = patientQrFormat;
  text('patient-qr-format-hint', QR_FORMAT_HINTS[patientQrFormat]);
  syncPatientQrPrintSheet();
}

function clearPatientQrPrint() {
  if (patientQrPrintCleanupTimer) {
    clearTimeout(patientQrPrintCleanupTimer);
    patientQrPrintCleanupTimer = null;
  }
  document.body?.classList?.remove('print-patient-qr');
  if (document.body?.dataset) delete document.body.dataset.qrPrintFormat;
  if ($('patient-qr-print-sheet')) $('patient-qr-print-sheet').hidden = true;
}

function printPatientQrSheet() {
  syncPatientQrPrintSheet();
  clearPatientQrPrint();
  if ($('patient-qr-print-sheet')) $('patient-qr-print-sheet').hidden = false;
  if (document.body?.dataset) document.body.dataset.qrPrintFormat = patientQrFormat;
  document.body?.classList?.add('print-patient-qr');
  const onAfterPrint = () => {
    globalThis.removeEventListener?.('afterprint', onAfterPrint);
    clearPatientQrPrint();
  };
  globalThis.addEventListener?.('afterprint', onAfterPrint);
  patientQrPrintCleanupTimer = setTimeout(onAfterPrint, 60_000);
  globalThis.print?.();
}

async function openPatientQrDialog() {
  const { pharmacyName, phone, hostPath, fullUrl } = patientQrPharmacyMeta();
  text('patient-qr-pharmacy-name', pharmacyName);
  text('patient-qr-pharmacy-phone', phone);
  text('patient-qr-url-caption', hostPath);
  const link = $('patient-qr-link');
  if (link) {
    link.href = fullUrl;
    link.textContent = fullUrl;
  }
  const matrixFn = await loadQrMatrixAuto();
  const canvas = $('patient-qr-canvas');
  if (matrixFn && canvas && typeof drawHandoff === 'function') {
    drawHandoff(canvas, matrixFn(fullUrl).rows);
  }
  applyPatientQrFormat(patientQrFormat);
  text('patient-qr-message', '');
  showModal($('patient-qr-dialog'), true);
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
  stopIncomingPoll();
  stopClaimScanner();
  currentAiAnalysis = null;
  currentAiPlanItems = [];
  currentAiCaseId = '';
  currentAiRequestSeq += 1;
  vaccController?.reset?.();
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
          onInboxReceived: handleVaultInboxReceived,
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
          onInboxReceived: handleVaultInboxReceived,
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
            onInboxReceived: handleVaultInboxReceived,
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

  if (typeof enhanceAllDateInputs === 'function') enhanceAllDateInputs(document);
  setupSplitter();
  wireBioRows();
  document.addEventListener?.('pointerdown', () => activeVault?.touchActivity?.());
  document.addEventListener?.('keydown', () => activeVault?.touchActivity?.());

  for (const button of document.querySelectorAll('[data-panel]')) {
    button.addEventListener('click', () => panel(button.dataset.panel));
  }
  $('case-search')?.addEventListener('input', listCases);
  $('case-group')?.addEventListener('change', () => void closeCaseDetail());
  $('case-sort')?.addEventListener('change', listCases);
  $('case-urgency-filter')?.addEventListener('change', () => {
    caseUrgencyFilter = $('case-urgency-filter').value || 'all';
    listCases();
  });
  $('case-detail-close')?.addEventListener('click', () => void closeCaseDetail());
  $('workflow-jump-ai')?.addEventListener('click', () => focusSection('ai-clinical-panel'));

  setUrgentToggle('case-urgent-toggle', null, 'non-urgent');
  $('case-urgent-toggle')?.addEventListener('click', async () => {
    if (!selected) return;
    const id = selected;
    const isPressed = $('case-urgent-toggle')?.getAttribute('aria-pressed') === 'true';
    const urgency = isPressed ? 'non-urgent' : 'urgent';
    setUrgentToggle('case-urgent-toggle', null, urgency);
    updateDetailUrgencyBadge(urgency, selectedCase?.status === 'done');
    const r = await api('pharmacy-case-meta', { id, urgency });
    if (r?.ok) {
      if (selectedCase && selected === id) selectedCase = { ...selectedCase, urgency };
      await refreshAll();
      result('Priorité mise à jour.');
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
    const val = $('staff-date').value;
    if (!validIsoDate(val)) return;
    selectedDay = val;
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

  // Code QR patient imprimable (3 formats : papier normal, étiquette pharmacie, reçu)
  $('qr-print-open')?.addEventListener('click', () => {
    void openPatientQrDialog();
  });
  $('patient-qr-close')?.addEventListener('click', () => showModal($('patient-qr-dialog'), false));
  $('patient-qr-cancel')?.addEventListener('click', () => showModal($('patient-qr-dialog'), false));
  for (const btn of document.querySelectorAll?.('#qr-format-group button[data-qr-format]') ?? []) {
    btn.addEventListener('click', () => {
      applyPatientQrFormat(btn.dataset.qrFormat);
      text('patient-qr-message', '');
    });
  }
  $('patient-qr-download')?.addEventListener('click', () => {
    downloadQrPng($('patient-qr-canvas'), `pharmasoins-qr-patient-${patientQrFormat}.png`);
    text('patient-qr-message', 'Code QR téléchargé.');
  });
  $('patient-qr-copy')?.addEventListener('click', () => {
    void copyText($('patient-qr-link')?.href ?? patientQrUrl(), 'patient-qr-message', 'Lien patient copié.');
  });
  $('patient-qr-email')?.addEventListener('click', () => {
    const { pharmacyName, fullUrl } = patientQrPharmacyMeta();
    const subject = encodeURIComponent(`Formulaire de consultation — ${pharmacyName}`);
    const body = encodeURIComponent(`Bonjour,\n\nRemplissez votre demande de consultation en ligne avant votre visite :\n${fullUrl}\n\n${pharmacyName}`);
    const href = `mailto:?subject=${subject}&body=${body}`;
    triggerShareHref($('patient-qr-email'), href);
    text('patient-qr-message', 'Ouverture de la messagerie courriel avec le lien patient.');
  });
  $('patient-qr-sms')?.addEventListener('click', () => {
    const { pharmacyName, fullUrl } = patientQrPharmacyMeta();
    const body = encodeURIComponent(`${pharmacyName} : remplissez votre consultation en ligne ici ${fullUrl}`);
    const href = `sms:?body=${body}`;
    triggerShareHref($('patient-qr-sms'), href);
    if (globalThis.navigator?.clipboard?.writeText) {
      void globalThis.navigator.clipboard.writeText(fullUrl).catch(() => {});
    }
    text('patient-qr-message', 'Message SMS préparé (et lien copié dans le presse-papiers).');
  });
  $('patient-qr-print')?.addEventListener('click', () => {
    printPatientQrSheet();
  });
  $('incoming-toast-dismiss')?.addEventListener('click', () => dismissIncomingToast());
  $('incoming-toast-open')?.addEventListener('click', () => {
    const targetId = latestIncomingCaseId;
    dismissIncomingToast();
    panel('cases');
    if (targetId) void openCase(targetId);
  });

  // Mode assisté (RAMQ + téléphone en priorité, questions ciblées IA zéro PII, suppression étape 4)
  let assistedAiQuestions = [];
  let assistedAiAnswers = {};
  let assistedAiSeq = 0;
  let assistedAiTimer = null;
  let assistedPlacesTimer = null;

  const assistedValOf = (key) => {
    const item = document.querySelector(`#assisted-triage-grid [data-triage-key="${key}"], #assisted-lifestyle-grid [data-triage-key="${key}"]`);
    if (!item || item.hidden) return undefined;
    return item.querySelector('button[aria-pressed="true"]')?.dataset?.val;
  };
  const syncAssistedCollecteItem = (item, selectedVal, { focusDetail = false } = {}) => {
    if (!item) return;
    for (const sibling of item.querySelectorAll('button[data-val]') ?? []) {
      sibling.setAttribute('aria-pressed', String(sibling.dataset.val === selectedVal));
    }
    const detailWrap = item.querySelector('.collecte-detail');
    if (!detailWrap) return;
    const open = selectedVal === 'yes';
    detailWrap.hidden = !open;
    const detailInput = detailWrap.querySelector('input');
    if (!open && detailInput) detailInput.value = '';
    else if (open && focusDetail) detailInput?.focus?.();
  };
  const syncAssistedReproductiveVisibility = () => {
    const isMale = $('assisted-sex')?.value === 'male';
    for (const key of ['pregnant', 'breastfeeding']) {
      const item = document.querySelector(`#assisted-triage-grid [data-triage-key="${key}"]`);
      if (!item) continue;
      item.hidden = isMale;
      if (isMale) syncAssistedCollecteItem(item, '');
    }
  };
  const syncAssistedProductFollowUp = () => {
    const hasProduct = Boolean($('assisted-product')?.value.trim());
    if ($('assisted-product-rec-wrap')) $('assisted-product-rec-wrap').hidden = !hasProduct;
    if (!hasProduct && $('assisted-product-rec')) $('assisted-product-rec').value = '';
  };
  const syncAssistedIdentityMode = () => {
    const noRamq = Boolean($('assisted-no-ramq')?.checked);
    if ($('assisted-fallback-identity')) $('assisted-fallback-identity').hidden = !noRamq;
    if ($('assisted-dob-wrap') && noRamq) $('assisted-dob-wrap').hidden = false;
    if ($('assisted-ramq')) {
      $('assisted-ramq').disabled = noRamq;
      if (noRamq) {
        $('assisted-ramq').value = '';
        markTableauFieldInvalid($('assisted-ramq'), false);
        if ($('assisted-ramq-century')) $('assisted-ramq-century').hidden = true;
      }
    }
  };
  const applyAssistedRamq = () => {
    const centuryBox = $('assisted-ramq-century');
    const choices = $('assisted-ramq-century-choices');
    if (centuryBox) centuryBox.hidden = true;
    choices?.replaceChildren?.();
    if (typeof deriveRamq !== 'function') return;
    const raw = ($('assisted-ramq')?.value ?? '').trim();
    if (raw.replace(/[^A-Za-z0-9]/g, '').length < 12) return;
    const derived = deriveRamq(raw);
    if (!derived?.ok) return;
    if (derived.dob) {
      if ($('assisted-dob')) $('assisted-dob').value = derived.dob;
      if ($('assisted-dob-wrap')) $('assisted-dob-wrap').hidden = false;
      return;
    }
    if (derived.centuryCandidates?.length && centuryBox && choices) {
      if ($('assisted-dob-wrap')) $('assisted-dob-wrap').hidden = false;
      text('assisted-ramq-century-text', `${derived.formatted} — Choisissez la date de naissance :`);
      for (const candidate of derived.centuryCandidates) {
        const btn = el('button', 'secondary', candidate);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          if ($('assisted-dob')) $('assisted-dob').value = candidate;
          centuryBox.hidden = true;
        });
        choices.append(btn);
      }
      centuryBox.hidden = false;
    }
  };
  const setAssistedIntentPill = (intentVal) => {
    const chosen = intentVal || 'consultation';
    if ($('assisted-intent')) $('assisted-intent').value = chosen;
    for (const pill of document.querySelectorAll('#assisted-intent-pills button[data-assisted-intent]') ?? []) {
      pill.setAttribute('aria-checked', String(pill.dataset.assistedIntent === chosen));
    }
  };
  const assistedAiCategory = (intentVal) => (intentVal === 'vaccination' ? 'vaccination' : 'consultation');
  const renderAssistedAiQuestions = () => {
    const wrap = $('assisted-ai-wrap');
    const list = $('assisted-ai-list');
    if (!wrap || !list) return;
    list.replaceChildren();
    if (!assistedAiQuestions.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    for (const q of assistedAiQuestions.slice(0, 6)) {
      const row = el('div', 'assisted-ai-q');
      const label = el('label', '', q.label || q.question || '');
      row.append(label);
      if (q.type === 'text' || (!q.options?.length && q.type !== 'yesno')) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.maxLength = 300;
        inp.placeholder = q.placeholder || 'Réponse…';
        inp.value = String(assistedAiAnswers[q.id] ?? '');
        inp.addEventListener('input', () => {
          assistedAiAnswers[q.id] = inp.value;
        });
        row.append(inp);
      } else {
        const opts = q.options?.length ? q.options : [
          { value: 'yes', label: 'Oui' },
          { value: 'no', label: 'Non' },
          { value: 'unknown', label: 'Inconnu' },
        ];
        const btns = el('div', 'assisted-ai-btns');
        for (const opt of opts) {
          const btn = el('button', '', opt.label);
          btn.type = 'button';
          btn.setAttribute('aria-pressed', String(assistedAiAnswers[q.id] === opt.label || assistedAiAnswers[q.id] === opt.value));
          btn.addEventListener('click', () => {
            assistedAiAnswers[q.id] = opt.label;
            for (const sib of btns.querySelectorAll('button')) {
              sib.setAttribute('aria-pressed', String(sib === btn));
            }
          });
          btns.append(btn);
        }
        row.append(btns);
      }
      list.append(row);
    }
  };
  const loadAssistedAiQuestions = async () => {
    if (typeof fetch !== 'function' && typeof handoffFetch !== 'function') return;
    const motif = ($('assisted-reason')?.value ?? '').trim();
    const intent = $('assisted-intent')?.value || 'consultation';
    const category = assistedAiCategory(intent);
    const seq = ++assistedAiSeq;
    if (!motif && intent === 'consultation') {
      if ($('assisted-ai-wrap')) $('assisted-ai-wrap').hidden = true;
      return;
    }
    if ($('assisted-ai-wrap')) $('assisted-ai-wrap').hidden = false;
    text('assisted-ai-status', 'Préparation des questions ciblées sans données personnelles…');
    let res = null;
    try {
      if (typeof fetch === 'function') {
        const resp = await fetch('/api/ai/questions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({ locale: 'fr', category, motif }),
        });
        if (resp.ok) res = await resp.json();
      }
      if ((!res || !res.ok) && typeof handoffFetch === 'function') {
        res = await handoffFetch('ai-questions', { locale: 'fr', category, motif });
      }
    } catch { res = null; }
    if (seq !== assistedAiSeq) return;
    if (res?.ok && Array.isArray(res.questions) && res.questions.length) {
      assistedAiQuestions = res.questions;
      text('assisted-ai-status', res.topicLabel ? `Volet clinique : ${res.topicLabel}` : '');
      renderAssistedAiQuestions();
    } else {
      text('assisted-ai-status', '');
    }
  };

  if (typeof attachLiveFormatter === 'function') {
    attachLiveFormatter($('assisted-ramq'), formatLiveRamq, {
      onFormatted: () => {
        markTableauFieldInvalid($('assisted-ramq'), false);
        applyAssistedRamq();
      },
    });
    attachLiveFormatter($('assisted-phone'), formatLivePhone, {
      onFormatted: () => markTableauFieldInvalid($('assisted-phone'), false),
    });
    attachLiveFormatter($('quick-ramq'), formatLiveRamq, {
      onFormatted: () => markTableauFieldInvalid($('quick-ramq'), false),
    });
    attachLiveFormatter($('quick-phone'), formatLivePhone, {
      onFormatted: () => markTableauFieldInvalid($('quick-phone'), false),
    });
  } else {
    $('assisted-ramq')?.addEventListener('input', applyAssistedRamq);
  }

  $('assisted-address')?.addEventListener('input', () => {
    const sugBox = $('assisted-places-suggestions');
    if (!sugBox) return;
    const q = ($('assisted-address')?.value ?? '').trim();
    if (assistedPlacesTimer) globalThis.clearTimeout?.(assistedPlacesTimer);
    if (q.length < 4 || activeVault || typeof handoffFetch !== 'function') {
      sugBox.hidden = true;
      sugBox.replaceChildren();
      return;
    }
    assistedPlacesTimer = globalThis.setTimeout?.(async () => {
      try {
        const res = await handoffFetch('places-autocomplete', { input: q, locale: 'fr' });
        const list = Array.isArray(res?.suggestions) ? res.suggestions : [];
        if (!list.length) { sugBox.hidden = true; return; }
        sugBox.replaceChildren();
        for (const s of list.slice(0, 5)) {
          const b = el('button', 'places-suggestion-btn', s.text || s.description || '');
          b.type = 'button';
          b.addEventListener('click', async () => {
            sugBox.hidden = true;
            if (s.placeId) {
              const det = await handoffFetch('places-details', { placeId: s.placeId });
              if (det?.ok && det.address) {
                if ($('assisted-address')) $('assisted-address').value = det.address;
                if (det.postalCode && $('assisted-postal')) $('assisted-postal').value = det.postalCode;
                return;
              }
            }
            if ($('assisted-address')) $('assisted-address').value = s.text || s.description || '';
          });
          sugBox.append(b);
        }
        sugBox.hidden = false;
      } catch { sugBox.hidden = true; }
    }, 320);
  });

  $('assisted-open')?.addEventListener('click', () => {
    for (const id of [
      'assisted-first-name', 'assisted-last-name', 'assisted-phone', 'assisted-email',
      'assisted-ramq', 'assisted-dob', 'assisted-postal', 'assisted-address',
      'assisted-height', 'assisted-weight', 'assisted-reason', 'assisted-product',
      'assisted-product-rec', 'assisted-onset', 'assisted-location', 'assisted-quality',
      'assisted-intensity', 'assisted-onset-circumstances', 'assisted-aggravating',
      'assisted-relieving', 'assisted-associated', 'assisted-labs', 'assisted-tried',
      'assisted-other', 'assisted-note',
    ]) {
      if ($(id)) {
        $(id).value = '';
        delete $(id).dataset.unitOverride;
        markTableauFieldInvalid($(id), false);
      }
    }
    markTableauFieldInvalid($('assisted-consent'), false);
    if ($('assisted-missing-alert')) $('assisted-missing-alert').hidden = true;
    refreshBioPreviews();
    for (const id of ['assisted-sex', 'assisted-for-self', 'assisted-course']) {
      if ($(id)) $(id).value = '';
    }
    if ($('assisted-no-ramq')) $('assisted-no-ramq').checked = false;
    if ($('assisted-dob-wrap')) $('assisted-dob-wrap').hidden = true;
    syncAssistedIdentityMode();
    setAssistedIntentPill('consultation');
    assistedAiQuestions = [];
    assistedAiAnswers = {};
    if ($('assisted-ai-wrap')) $('assisted-ai-wrap').hidden = true;
    $('assisted-ai-list')?.replaceChildren?.();
    setUrgentToggle('assisted-urgent-toggle', 'assisted-urgency', 'non-urgent');
    if ($('assisted-consent')) $('assisted-consent').checked = false;
    if ($('assisted-symptoms-details')) $('assisted-symptoms-details').open = false;
    if ($('assisted-extra-id-details')) $('assisted-extra-id-details').open = false;
    if ($('assisted-ramq-century')) $('assisted-ramq-century').hidden = true;
    $('assisted-ramq-century-choices')?.replaceChildren?.();
    for (const item of document.querySelectorAll('#assisted-triage-grid .collecte-item, #assisted-lifestyle-grid .collecte-item')) {
      syncAssistedCollecteItem(item, '');
    }
    syncAssistedReproductiveVisibility();
    syncAssistedProductFollowUp();
    text('assisted-message', '');
    showModal($('assisted-dialog'), true);
    $('assisted-ramq')?.focus?.();
  });
  $('assisted-no-ramq')?.addEventListener('change', syncAssistedIdentityMode);
  $('assisted-sex')?.addEventListener('change', syncAssistedReproductiveVisibility);
  for (const pill of document.querySelectorAll('#assisted-intent-pills button[data-assisted-intent]') ?? []) {
    pill.addEventListener('click', () => {
      setAssistedIntentPill(pill.dataset.assistedIntent);
      if (['cou', 'consultation'].includes(pill.dataset.assistedIntent) && $('assisted-symptoms-details')) {
        $('assisted-symptoms-details').open = false;
      }
      void loadAssistedAiQuestions();
    });
  }
  $('assisted-urgent-toggle')?.addEventListener('click', () => {
    const active = $('assisted-urgent-toggle')?.getAttribute('aria-pressed') === 'true';
    setUrgentToggle('assisted-urgent-toggle', 'assisted-urgency', active ? 'non-urgent' : 'urgent');
  });
  $('quick-urgent-toggle')?.addEventListener('click', () => {
    const active = $('quick-urgent-toggle')?.getAttribute('aria-pressed') === 'true';
    setUrgentToggle('quick-urgent-toggle', 'quick-urgency', active ? 'non-urgent' : 'urgent');
  });
  $('assisted-ai-refresh')?.addEventListener('click', () => void loadAssistedAiQuestions());
  $('assisted-reason')?.addEventListener('input', () => {
    markTableauFieldInvalid($('assisted-reason'), false);
    if (assistedAiTimer) globalThis.clearTimeout?.(assistedAiTimer);
    assistedAiTimer = globalThis.setTimeout?.(() => { void loadAssistedAiQuestions(); }, 450);
  });
  for (const id of ['assisted-first-name', 'assisted-last-name', 'assisted-dob', 'assisted-consent']) {
    $(id)?.addEventListener(id === 'assisted-consent' ? 'change' : 'input', () => markTableauFieldInvalid($(id), false));
  }
  $('assisted-product')?.addEventListener('input', syncAssistedProductFollowUp);
  $('assisted-close')?.addEventListener('click', () => showModal($('assisted-dialog'), false));
  $('assisted-cancel')?.addEventListener('click', () => showModal($('assisted-dialog'), false));
  $('assisted-none-all')?.addEventListener('click', () => {
    for (const item of document.querySelectorAll('#assisted-triage-grid .collecte-item, #assisted-lifestyle-grid .collecte-item')) {
      if (item.hidden) continue;
      syncAssistedCollecteItem(item, 'no');
    }
  });
  for (const btn of document.querySelectorAll('#assisted-triage-grid button[data-val], #assisted-lifestyle-grid button[data-val]')) {
    btn.addEventListener('click', () => {
      syncAssistedCollecteItem(btn.closest('.collecte-item'), btn.dataset.val, { focusDetail: btn.dataset.val === 'yes' });
    });
  }
  onClick('assisted-submit', async () => {
    const noRamq = Boolean($('assisted-no-ramq')?.checked);
    const ramqRaw = ($('assisted-ramq')?.value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const firstName = $('assisted-first-name')?.value.trim() ?? '';
    const lastName = $('assisted-last-name')?.value.trim() ?? '';
    const phone = $('assisted-phone')?.value.trim() ?? '';
    const sex = $('assisted-sex')?.value ?? '';
    const dob = ($('assisted-dob')?.value ?? '').trim();
    const reason = $('assisted-reason')?.value.trim() ?? '';

    const invalidNodes = [];
    if (!noRamq && ramqRaw.length < 12) {
      markTableauFieldInvalid($('assisted-ramq'), true);
      invalidNodes.push($('assisted-ramq'));
    } else {
      markTableauFieldInvalid($('assisted-ramq'), false);
    }
    if (noRamq) {
      for (const node of [$('assisted-first-name'), $('assisted-last-name')]) {
        if (!node?.value?.trim()) { markTableauFieldInvalid(node, true); invalidNodes.push(node); }
        else markTableauFieldInvalid(node, false);
      }
      if (!validIsoDate(dob)) {
        markTableauFieldInvalid($('assisted-dob'), true);
        invalidNodes.push($('assisted-dob'));
      } else {
        markTableauFieldInvalid($('assisted-dob'), false);
      }
    } else if (dob && !validIsoDate(dob)) {
      markTableauFieldInvalid($('assisted-dob'), true);
      invalidNodes.push($('assisted-dob'));
    } else {
      markTableauFieldInvalid($('assisted-dob'), false);
    }
    if (!phone || phone.replace(/\D/g, '').length < 7) {
      markTableauFieldInvalid($('assisted-phone'), true);
      invalidNodes.push($('assisted-phone'));
    } else {
      markTableauFieldInvalid($('assisted-phone'), false);
    }
    if (!reason) {
      markTableauFieldInvalid($('assisted-reason'), true);
      invalidNodes.push($('assisted-reason'));
    } else {
      markTableauFieldInvalid($('assisted-reason'), false);
    }
    if (!$('assisted-consent')?.checked) {
      markTableauFieldInvalid($('assisted-consent'), true);
      invalidNodes.push($('assisted-consent'));
    } else {
      markTableauFieldInvalid($('assisted-consent'), false);
    }

    const alertBox = $('assisted-missing-alert');
    if (invalidNodes.length) {
      if (alertBox) {
        alertBox.textContent = `Veuillez compléter les ${invalidNodes.length} champ(s) obligatoire(s) en rouge.`;
        alertBox.hidden = false;
      }
      invalidNodes[0]?.focus?.();
      return text('assisted-message', 'Veuillez compléter les champs obligatoires surlignés en rouge.');
    }
    if (alertBox) alertBox.hidden = true;

    const pregnant = assistedValOf('pregnant');
    const dueDate = ($('assisted-due-date')?.value ?? '').trim();
    if (pregnant === 'yes' && dueDate && !validIsoDate(dueDate)) {
      markTableauFieldInvalid($('assisted-due-date'), true);
      return text('assisted-message', 'Date d’accouchement prévue invalide (AAAA-MM-JJ).');
    }

    const answers = {};
    for (const [id, key] of [
      ['assisted-for-self', 'forSelf'],
      ['assisted-product', 'product'],
      ['assisted-product-rec', 'productRecommendedBy'],
      ['assisted-onset', 'onset'],
      ['assisted-course', 'course'],
      ['assisted-location', 'location'],
      ['assisted-quality', 'quality'],
      ['assisted-onset-circumstances', 'onsetCircumstances'],
      ['assisted-aggravating', 'aggravating'],
      ['assisted-relieving', 'relieving'],
      ['assisted-associated', 'associated'],
      ['assisted-labs', 'labs'],
      ['assisted-tried', 'tried'],
      ['assisted-other', 'other'],
      ['assisted-smoking-amount', 'smokingAmount'],
      ['assisted-alcohol-per-week', 'alcoholPerWeek'],
      ['assisted-other-pharmacy-details', 'otherPharmacyDetails'],
      ['assisted-meds-changed-details', 'medsChangedDetails'],
      ['assisted-otc-natural-details', 'otcNaturalDetails'],
    ]) {
      const value = $(id)?.value?.trim();
      if (value) answers[key] = value;
    }
    const intensityRaw = ($('assisted-intensity')?.value ?? '').trim();
    if (intensityRaw !== '') {
      const intensity = Number(intensityRaw);
      if (Number.isInteger(intensity) && intensity >= 0 && intensity <= 10) answers.intensity = intensity;
    }
    for (const key of ['alreadyConsulted', 'familyDoctorAware', 'smoking', 'alcohol', 'otherPharmacy', 'medsChanged', 'otcNatural']) {
      const value = assistedValOf(key);
      if (value) answers[key] = value;
    }
    const dynamicQa = assistedAiQuestions
      .map((q) => ({
        id: q.id,
        question: q.label || q.question,
        answer: assistedAiAnswers[q.id] ?? '',
        isRedFlag: q.group === 'red_flags' || Boolean(q.redFlagIf),
      }))
      .filter((item) => item.question && item.answer);
    if (dynamicQa.length) answers.dynamicQa = dynamicQa;

    const allergyState = assistedValOf('allergies');
    const allergyDetail = $('assisted-allergies-detail')?.value.trim() ?? '';
    const allergies = allergyState === 'no' ? 'Aucune allergie connue'
      : allergyState === 'yes' ? (allergyDetail || 'Allergie(s) à préciser') : undefined;
    const intoleranceState = assistedValOf('intolerances');
    const intoleranceDetail = $('assisted-intolerances-detail')?.value.trim() ?? '';
    const intolerances = intoleranceState === 'no' ? 'Aucune intolérance connue'
      : intoleranceState === 'yes' ? (intoleranceDetail || 'Intolérance(s) à préciser') : undefined;

    const reply = await api('pharmacy-case-create', {
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      phone,
      ...(sex ? { sex } : {}),
      ...(validIsoDate(dob) ? { dateOfBirth: dob } : {}),
      reason,
      email: $('assisted-email')?.value.trim() || undefined,
      ramq: (!noRamq && ramqRaw) ? ramqRaw : undefined,
      address: $('assisted-address')?.value.trim() || undefined,
      postalCode: $('assisted-postal')?.value.trim() || undefined,
      heightCm: bioHeightCm('assisted-height') ?? undefined,
      weightKg: bioWeightKg('assisted-weight') ?? undefined,
      intent: $('assisted-intent')?.value || 'consultation',
      approach: 'assisted',
      urgency: $('assisted-urgency')?.value === 'urgent' ? 'urgent' : 'non-urgent',
      allergies,
      intolerances,
      pregnant,
      dueDate: pregnant === 'yes' && dueDate ? dueDate : undefined,
      breastfeeding: assistedValOf('breastfeeding'),
      answers,
      note: $('assisted-note')?.value.trim() || undefined,
    });
    if (!reply?.ok) return text('assisted-message', 'Enregistrement impossible.');
    showModal($('assisted-dialog'), false);
    await refreshAll();
    panel('cases');
    await openCase(reply.id);
    result('Consultation enregistrée dans Consultations.', true);
  });

  // Nouveau suivi (sidebar)
  $('quick-date')?.addEventListener('change', () => {
    const val = ($('quick-date').value ?? '').trim();
    markTableauFieldInvalid($('quick-date'), false);
    if (val && !validIsoDate(val)) return;
    selectedSlotStartsAt = 0;
    populateSlotSelect('quick-time', val || selectedDay, 0);
  });
  onClick('quick-save', async () => {
    const ramq = ($('quick-ramq')?.value.trim() ?? '').replace(/\s+/g, '').toUpperCase();
    const firstName = $('quick-first-name')?.value.trim() ?? '';
    const lastName = $('quick-last-name')?.value.trim() ?? '';
    const phone = $('quick-phone')?.value.trim() ?? '';
    if (ramq.length < 4 && (!firstName || !lastName || !phone)) {
      markTableauFieldInvalid($('quick-ramq'), ramq.length < 4);
      markTableauFieldInvalid($('quick-phone'), !phone && ramq.length < 4);
      $('quick-ramq')?.focus?.();
      return text('quick-message', 'Indiquez le numéro RAMQ du patient (ou prénom, nom et téléphone).');
    }
    markTableauFieldInvalid($('quick-ramq'), false);
    markTableauFieldInvalid($('quick-phone'), false);
    const day = $('quick-date')?.value || selectedDay;
    if (!validIsoDate(day)) {
      markTableauFieldInvalid($('quick-date'), true);
      $('quick-date')?.focus?.();
      return text('quick-message', 'Date invalide (AAAA-MM-JJ).');
    }
    markTableauFieldInvalid($('quick-date'), false);
    const rawTime = $('quick-time')?.value;
    const reply = await api('pharmacy-followup-create', {
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(phone ? { phone } : {}),
      ...(ramq ? { ramq } : {}),
      rxNumber: $('quick-rx')?.value.trim() || undefined,
      actType: $('quick-act-type')?.value || 'suivi-clinique',
      urgency: $('quick-urgency')?.value === 'urgent' ? 'urgent' : 'non-urgent',
      firstDueOn: day,
      intervalDays: Number($('quick-interval')?.value || 14),
      plannedCount: Number($('quick-count')?.value || 1),
      initials: $('quick-initials')?.value.trim() || undefined,
      note: $('quick-notes')?.value.trim() || undefined,
      appointmentAt: rawTime ? Number(rawTime) : null,
    });
    if (!reply?.ok) return text('quick-message', 'Planification impossible.');
    for (const id of ['quick-ramq', 'quick-rx', 'quick-first-name', 'quick-last-name', 'quick-phone', 'quick-initials', 'quick-notes']) {
      if ($(id)) $(id).value = '';
    }
    if ($('quick-count')) $('quick-count').value = '1';
    setUrgentToggle('quick-urgent-toggle', 'quick-urgency', 'non-urgent');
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

  onClick('profile-save', async () => {
    text('profile-message', '');
    const payload = {
      name: $('profile-name')?.value.trim() ?? '',
      applicantName: $('profile-applicant')?.value.trim() ?? '',
      street: $('profile-street')?.value.trim() ?? '',
      city: $('profile-city')?.value.trim() ?? '',
      province: $('profile-province')?.value || 'QC',
      postalCode: $('profile-postal')?.value.trim() ?? '',
      phone: $('profile-phone-input')?.value.trim() ?? '',
      fax: $('profile-fax')?.value.trim() ?? '',
      email: $('profile-email')?.value.trim() ?? '',
    };
    const reply = await api('pharmacy-profile', payload);
    if (!reply?.ok) {
      const errMap = {
        'phone-in-use': 'Ce numéro de téléphone est déjà associé à un autre compte.',
        'email-in-use': 'Ce courriel est déjà associé à un autre compte.',
        'request-invalid': 'Vérifiez le nom, l’adresse complète (QC, code postal A1A 1A1), le téléphone et le courriel.',
      };
      return text('profile-message', errMap[reply?.code] ?? 'Impossible d’enregistrer les informations.');
    }
    populatePharmacyProfile(reply.pharmacy);
    text('profile-message', 'Informations de la pharmacie enregistrées.');
    result('Informations de la pharmacie enregistrées.', true);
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
      if (open && start >= end) {
        return text('hours-message', 'L’heure de fermeture doit être postérieure à l’heure d’ouverture.');
      }
      days[key] = { open, start, end };
    }
    const slotMinutes = Number($('hours-slot-minutes')?.value || 30);
    const reply = await api('pharmacy-hours', { openingHours: { slotMinutes, days } });
    if (!reply?.ok) return text('hours-message', 'Impossible d’enregistrer les heures.');
    openingHours = reply.openingHours;
    renderOpeningHours();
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
  $('lab-date')?.addEventListener('change', () => {
    const nextDate = ($('lab-date')?.value ?? '').trim();
    if (!validIsoDate(nextDate)) return;
    for (const rowDate of document.querySelectorAll?.('#lab-panel-body input[data-lab-date-row]') ?? []) {
      rowDate.value = nextDate;
      delete rowDate.dataset?.dateInvalid;
      rowDate.removeAttribute?.('aria-invalid');
    }
    const existing = currentCaseLabs();
    if (existing.length && selectedCase) {
      selectedCase.clinical = {
        ...(selectedCase.clinical ?? {}),
        labs: existing.map((item) => ({ ...item, collectedOn: nextDate })),
      };
      renderLabs(currentCaseLabs());
      renderCalcScores(selectedCase);
      scheduleLabsSave();
    }
  });

  for (const btn of document.querySelectorAll?.('#vital-kind-group button[data-vital-kind]') ?? []) {
    btn.addEventListener('click', () => setVitalKind(btn.dataset.vitalKind));
  }
  $('tech-complements-none-missing')?.addEventListener('click', () => {
    if (!selectedCase) return;
    let changed = false;
    for (const item of TECH_COMPLEMENT_ITEMS) {
      if (techCompState(item, selectedCase).value === null) {
        techCompDraft[item.key] = item.type === 'text' ? item.noneValue : 'no';
        if (item.detailKey) techCompDraft[item.detailKey] = null;
        changed = true;
      }
    }
    if (!changed) return;
    selectedCase.clinical = { ...(selectedCase.clinical ?? {}), techComplements: effectiveTechComplements(selectedCase) };
    renderTechComplements(selectedCase);
    renderTechValidationAlerts(selectedCase);
    renderCalcScores(selectedCase);
    techCompDirty = true;
    void flushTechComplements();
  });

  for (const id of ['tech-weight', 'tech-height']) {
    $(id)?.addEventListener('input', () => {
      syncTechBiometricsDetails(selectedCase, { resetOpen: false });
      renderTechValidationAlerts(selectedCase);
      renderCalcScores(selectedCase);
    });
    $(id)?.addEventListener('change', () => {
      syncTechBiometricsDetails(selectedCase, { resetOpen: false });
      renderTechValidationAlerts(selectedCase);
      renderCalcScores(selectedCase);
      scheduleBiometricsSave();
    });
  }

  for (const btn of document.querySelectorAll?.('#eval-template-bar button[data-eval-template]') ?? []) {
    btn.addEventListener('click', () => applyEvaluationTemplate(btn.dataset.evalTemplate));
  }
  $('eval-tpl-replace')?.addEventListener('click', () => commitEvaluationTemplate(pendingTemplateKey, 'replace'));
  $('eval-tpl-append')?.addEventListener('click', () => commitEvaluationTemplate(pendingTemplateKey, 'append'));
  $('eval-tpl-cancel')?.addEventListener('click', () => {
    pendingTemplateKey = '';
    if ($('eval-template-confirm')) $('eval-template-confirm').hidden = true;
  });
  $('print-case-btn')?.addEventListener('click', () => globalThis.print?.());

  $('ai-analyze-btn')?.addEventListener('click', () => {
    void requestAiAnalysisForSelected();
  });
  $('tech-ai-refresh-btn')?.addEventListener('click', () => {
    void requestTechGuidanceForSelected(selectedCase);
  });
  $('eval-ai-generate-btn')?.addEventListener('click', async () => {
    if (!selected || !selectedCase) return;
    const btn = $('eval-ai-generate-btn');
    if (btn) btn.disabled = true;
    text('eval-message', 'Rédaction clinique IA sans PII en cours…');
    try {
      const selectedPlan = currentAiPlanItems.filter((p) => p.selected !== false);
      const reply = await callZeroPiiAssist('evaluation', {
        template: activeEvalTemplate || 'soap',
        evalNotes: $('eval-assessment')?.value ?? '',
        selectedPlan,
      }, selectedCase);
      if (reply?.ok && reply.text && $('eval-assessment')) {
        $('eval-assessment').value = reply.text;
        activeEvalTemplate = reply.template || activeEvalTemplate || 'soap';
        updateEvalTemplateButtons(activeEvalTemplate);
        text('eval-message', 'Ébauche générée sans PII — révisez avant d’enregistrer.');
      } else {
        text('eval-message', 'Impossible de générer l’ébauche IA.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('intervention-ai-draft-btn')?.addEventListener('click', async () => {
    if (!selected || !selectedCase) return;
    const btn = $('intervention-ai-draft-btn');
    if (btn) btn.disabled = true;
    text('intervention-message', 'Rédaction du résumé patient sans PII…');
    try {
      const selectedPlan = currentAiPlanItems.filter((p) => p.selected !== false);
      const reply = await callZeroPiiAssist('intervention', {
        evalNotes: $('eval-assessment')?.value ?? '',
        interventionNotes: $('intervention-summary')?.value ?? '',
        selectedPlan,
      }, selectedCase);
      if (reply?.ok) {
        const actVal = reply.actType && INTERVENTION_ACT_LABELS[reply.actType] ? reply.actType : 'consultation';
        if ($('intervention-act')) $('intervention-act').value = actVal;
        text('intervention-inferred-badge', `Acte déduit : ${reply.actLabel || INTERVENTION_ACT_LABELS[actVal]}`);
        if ($('intervention-summary') && !$('intervention-summary').value.trim() && reply.internalNotes) {
          $('intervention-summary').value = reply.internalNotes;
        }
        if ($('intervention-patient-summary') && reply.patientSummary) {
          $('intervention-patient-summary').value = reply.patientSummary;
        }
        text('intervention-message', 'Résumé patient et acte suggérés (sans PII).');
      } else {
        text('intervention-message', 'Impossible de générer le résumé patient.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('doc-ai-generate-btn')?.addEventListener('click', async () => {
    if (!selected || !selectedCase) return;
    const btn = $('doc-ai-generate-btn');
    if (btn) btn.disabled = true;
    text('doc-message', 'Génération de la note ERP sans PII…');
    try {
      const reply = await callZeroPiiAssist('documentation', {
        evalNotes: $('eval-assessment')?.value ?? '',
        interventionNotes: $('intervention-summary')?.value ?? '',
        actType: $('intervention-act')?.value ?? 'consultation',
      }, selectedCase);
      if (reply?.ok && reply.finalNote && $('doc-final-note')) {
        $('doc-final-note').value = reply.finalNote;
        text('doc-message', 'Note ERP générée sans PII — prête à copier-coller.');
      } else {
        text('doc-message', 'Impossible de générer la note ERP.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('doc-copy-erp-btn')?.addEventListener('click', () => {
    void copyText($('doc-final-note')?.value ?? '', 'doc-message', 'Note ERP copiée dans le presse-papiers.');
  });
  $('followup-ai-suggest-btn')?.addEventListener('click', async () => {
    if (!selected || !selectedCase) return;
    const btn = $('followup-ai-suggest-btn');
    if (btn) btn.disabled = true;
    text('case-fu-message', 'Analyse du suivi recommandé sans PII…');
    try {
      const reply = await callZeroPiiAssist('followup', {
        evalNotes: $('eval-assessment')?.value ?? '',
        interventionNotes: $('intervention-summary')?.value ?? '',
      }, selectedCase);
      if (reply?.ok) {
        if ($('case-fu-act') && reply.actType) $('case-fu-act').value = reply.actType;
        if ($('case-fu-date')) {
          $('case-fu-date').value = addIsoDays(dayKey(new Date()), reply.firstDueInDays || 7);
          markTableauFieldInvalid($('case-fu-date'), false);
        }
        if ($('case-fu-interval')) $('case-fu-interval').value = String(reply.intervalDays || 14);
        if ($('case-fu-count')) $('case-fu-count').value = String(reply.plannedCount || 1);
        if ($('case-fu-note') && reply.note) $('case-fu-note').value = reply.note;
        if ($('followup-ai-box')) $('followup-ai-box').hidden = false;
        text('followup-ai-rationale', `${reply.recommended ? 'Suivi recommandé' : 'Suivi conditionnel'} : ${reply.rationale || ''}`);
        if ($('followup-ai-apply-btn')) $('followup-ai-apply-btn').hidden = false;
        text('case-fu-message', 'Suggestion IA chargée dans le formulaire ci-dessous.');
      } else {
        text('case-fu-message', 'Suggestion indisponible.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('followup-ai-apply-btn')?.addEventListener('click', () => void addCaseFollowUp());
  $('case-fu-date')?.addEventListener('input', () => {
    markTableauFieldInvalid($('case-fu-date'), false);
    if ($('case-fu-missing-alert')) $('case-fu-missing-alert').hidden = true;
  });
  $('pharmacist-reanalyze-btn')?.addEventListener('click', async () => {
    if (selected) {
      const clar = ($('pharmacist-clarification')?.value ?? '').trim();
      await clinicalFetch({ pharmacistClarification: clar }, 'pharmacist-dictate-status', { quiet: true });
    }
    await requestAiAnalysisForSelected();
  });
  $('pharmacist-dictate-btn')?.addEventListener('click', () => {
    const Ctor = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    if (!Ctor) {
      text('pharmacist-dictate-status', 'La dictée vocale n’est pas disponible sur ce navigateur.');
      return;
    }
    const recognition = new Ctor();
    recognition.lang = 'fr-CA';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    text('pharmacist-dictate-status', 'Écoute en cours…');
    recognition.onresult = (event) => {
      const transcript = String(event?.results?.[0]?.[0]?.transcript ?? '').trim();
      const box = $('pharmacist-clarification');
      if (transcript && box) {
        box.value = box.value.trim() ? `${box.value.trim()} ${transcript}` : transcript;
        text('pharmacist-dictate-status', 'Dictée ajoutée.');
      }
    };
    recognition.onerror = () => text('pharmacist-dictate-status', 'Dictée interrompue.');
    try { recognition.start(); } catch { text('pharmacist-dictate-status', 'Dictée indisponible.'); }
  });
  $('ai-plan-custom-add')?.addEventListener('click', () => {
    const input = $('ai-plan-custom-input');
    const val = (input?.value ?? '').trim();
    if (!val) return;
    currentAiPlanItems.push({
      id: `custom-${Date.now()}`,
      category: 'action',
      label: val,
      detail: 'Ajout du pharmacien',
      selected: true,
    });
    if (input) input.value = '';
    renderAiPlanChecklist();
  });
  $('ai-document-plan-btn')?.addEventListener('click', () => documentAiPlanIntoCase());

  $('toolbox-open')?.addEventListener('click', () => {
    void openToolboxDialog();
  });
  $('toolbox-close')?.addEventListener('click', () => showModal($('toolbox-dialog'), false));
  $('toolbox-search')?.addEventListener('input', () => renderToolboxResults());
  $('toolbox-access-filter')?.addEventListener('change', () => renderToolboxResults());
  $('toolbox-custom-add-btn')?.addEventListener('click', async () => {
    await ensureToolboxLoaded();
    if (!toolboxModule) return;
    const candidate = {
      title: ($('toolbox-custom-title')?.value ?? '').trim(),
      authority: ($('toolbox-custom-authority')?.value ?? '').trim(),
      url: ($('toolbox-custom-url')?.value ?? '').trim(),
      summary: ($('toolbox-custom-summary')?.value ?? '').trim(),
    };
    const check = toolboxModule.validateLocalReferenceEntry(candidate);
    if (!check.ok) {
      text('toolbox-custom-status', 'Titre, organisme et lien https:// valides sans renseignement personnel requis.');
      return;
    }
    const entry = {
      title: candidate.title,
      authority: candidate.authority || 'Pharmacie locale',
      url: candidate.url,
      ...(candidate.summary ? { tags: [candidate.summary] } : {}),
    };
    const existing = readLocalToolboxRefs().filter((item) => item?.url !== entry.url);
    existing.unshift(entry);
    writeLocalToolboxRefs(existing);
    if ($('toolbox-custom-title')) $('toolbox-custom-title').value = '';
    if ($('toolbox-custom-authority')) $('toolbox-custom-authority').value = '';
    if ($('toolbox-custom-url')) $('toolbox-custom-url').value = '';
    if ($('toolbox-custom-summary')) $('toolbox-custom-summary').value = '';
    if ($('toolbox-search')) $('toolbox-search').value = '';
    if ($('toolbox-access-filter')) $('toolbox-access-filter').value = 'all';
    toolboxActiveCategory = 'local';
    renderToolboxCategories();
    renderToolboxResults();
    text('toolbox-custom-status', 'Référence ajoutée localement dans « Vos références ».');
  });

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
        await closeCaseDetail();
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
    stopIncomingPoll();
    vaccController?.reset?.();
    if (activeVault) {
      activeVault.lock('signout');
      return;
    }
    if ((await api('pharmacy-signout', {})).ok) location.assign('/connexion');
  });
}

async function launchDashboard(pharmacy) {
  currentPharmacy = pharmacy ?? null;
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

  populatePharmacyProfile(pharmacy);
  renderOpeningHours();
  if ($('claim-ref')) $('claim-ref').value = pending;
  updateClaimPinVisibility();
  if ($('staff-date')) $('staff-date').value = selectedDay;
  if ($('quick-date')) $('quick-date').value = selectedDay;
  $('case-state')?.replaceChildren?.(...Object.entries(consultationStates).map(([value, label]) => new Option(label, value)));

  await Promise.all([settings(), loadProfile(), loadHours(), loadCases(), loadFollowUps()]);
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
  startIncomingPoll();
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
