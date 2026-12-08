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
const closed = new Set(['done', 'cancelled', 'unreachable', 'refused']);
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
  { id: 'tech_confirmed', label: 'Vérification Tech / ATP', target: 'section-tech-intake' },
  { id: 'pharmacist_eval', label: 'Évaluation pharmacien', target: 'section-pharmacist-eval' },
  { id: 'intervention', label: 'Intervention pharmacien', target: 'section-intervention' },
  { id: 'follow_up', label: 'Suivi(s)', target: 'section-followups' },
  { id: 'completed', label: 'Terminée', target: 'section-followups' },
];
// Category catalogue shared by the queue cards, schedule rows and patient index.
const CATEGORY_DEFS = {
  consultation: { label: 'Consultation' },
  voyage: { label: 'Santé voyage' },
  cou: { label: 'COU' },
  'nouveau-dossier': { label: 'Nouveau dossier' },
  vaccination: { label: 'Vaccination' },
};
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
let selectedCaseDefinition = null;
const caseTranslationCache = new Map();
const caseTranslationInflight = new Map();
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
let pendingAiFollowUpItems = [];
let pendingQuickAiItems = [];
let caseTimerHandle = null;
let activeVault = null;
let currentPharmacy = null;
let patientQrFormat = 'letter';
let qrModulesLoader = null;
let patientQrPrintCleanupTimer = null;
let dashboardBound = false;
let vaultGateBound = false;
let vaultModules = null;
let selectedAdapter = null;
let currentKioskToken = null;
let pendingRestore = null;
let backupDirAdapter = null;
let checkpointStore = null;
let backupScheduleTimer = null;
let backupDebounceTimer = null;
let backupReminderDismissed = false;
let pendingGateRestore = null;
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
const MAX_CAPTURE_IMAGES = 4;
let techImages = [];
let pharmImages = [];
let qrStudioTemplate = 'poster-full';
let patientDossierKey = '';
let directLinkChannel = 'sms';
let directLinkCapabilities = null;
let directLinkBusy = false;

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
const caseStatusText = (value) => {
  if (value === 'refused') return dashLang() === 'en' ? 'Declined' : 'Refusée';
  return consultationStates[value] ?? value;
};
const statusLabel = (item) => `${caseStatusText(item.status)}${item.callback ? ' · Rappel demandé' : ''}`;
const cardStatusLabel = (item) => `${item.callback ? 'Rappel demandé · ' : ''}${caseStatusText(item.status)}`;

function caseStatusOptions() {
  const entries = Object.entries(consultationStates);
  if (!entries.some(([value]) => value === 'refused')) entries.push(['refused', caseStatusText('refused')]);
  return entries.map(([value, label]) => new Option(label, value));
}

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
  for (const id of ['schedule', 'cases', 'vaccination', 'history', 'settings', 'patients']) {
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
  if (name === 'settings') {
    void renderSettingsQrStudio();
    renderSettingsStats();
  }
  if (name === 'patients') {
    renderPatientsPanel();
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
    if (dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  } else {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
}

function openClaimView({ focus = 'ref' } = {}) {
  panel('cases');
  const claimPanel = $('claim-panel');
  if (claimPanel) claimPanel.hidden = false;
  if ($('claim-ref') && !$('claim-ref').value.trim()) $('claim-ref').value = pending;
  updateClaimPinVisibility();
  showModal($('claim-dialog'), true);
  const target = focus === 'pin' ? $('claim-pin') : focus === 'confirm' ? $('claim-confirm') : $('claim-ref');
  target?.focus?.({ preventScroll: true });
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

function normalizeCategory(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'travel' || raw === 'voyage' || raw === 'sante-voyage' || raw === 'santé-voyage') return 'voyage';
  if (raw === 'new-rx' || raw === 'new-dossier' || raw === 'nouveau-dossier' || raw === 'nouveau') return 'nouveau-dossier';
  if (raw === 'vaccin' || raw === 'vaccination') return 'vaccination';
  if (raw === 'cou' || raw === 'contraception' || raw === 'contraception-urgence') return 'cou';
  return CATEGORY_DEFS[raw] ? raw : 'consultation';
}

function caseCategory(item) {
  return normalizeCategory(
    item?.category
    ?? item?.form?.answers?.category
    ?? item?.intent
    ?? (item?.kind === 'new-rx' ? 'nouveau-dossier' : ''),
  );
}

function makeCategoryPill(item) {
  const category = caseCategory(item);
  const pill = el('span', 'cat-pill', CATEGORY_DEFS[category]?.label ?? 'Consultation');
  pill.dataset.cat = category;
  return pill;
}

function followUpCategory(followUp) {
  const act = String(followUp?.actType ?? '').toLowerCase();
  if (act.includes('vaccin')) return 'vaccination';
  if (act.includes('voyage')) return 'voyage';
  return 'consultation';
}

function priorityLaneFor(item, kind = 'case') {
  if (kind === 'followup') {
    return item?.status === 'completed' ? 'completed' : 'followup';
  }
  if (closed.has(item?.status)) return 'completed';
  if (item?.callbackRequested || item?.callback || item?.approach === 'phone') return 'phone-callback';
  if (item?.urgency === 'urgent') return 'onsite-urgent';
  if (['web', 'counter', 'assisted', 'tablet'].includes(item?.approach)) return 'onsite-urgent';
  return 'onsite-urgent';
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
    button.dataset.priorityLane = priorityLaneFor(item);
    row.dataset.priorityLane = button.dataset.priorityLane;
    const isActive = item.id === selected;
    row.classList?.toggle('is-active-row', isActive && detailOpen);
    if (isActive) {
      button.classList?.add('is-active');
      button.setAttribute('aria-current', 'true');
    }

    const head = el('span', 'case-card-head');
    head.append(el('strong', 'case-card-name', item.patientName || 'Patient sans nom'));
    head.append(makeUrgencyPill(item.urgency, item.status === 'done'));
    head.append(makeCategoryPill(item));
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
  if ($('patients-panel') && !$('patients-panel').hidden) renderPatientsPanel();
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
      row.dataset.priorityLane = priorityLaneFor(fu, 'followup');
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
      meta.append(makeCategoryPill({ category: followUpCategory(fu) }), document.createTextNode(' '));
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
    row.dataset.priorityLane = priorityLaneFor(item);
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
    meta.append(makeCategoryPill(item), document.createTextNode(' '));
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
  const documentationDone = Boolean(overrides.documentation || clinical.documentation?.finalNote || clinical.documentationSavedAt);
  const auto = {
    patient_form: true,
    tech_confirmed: Boolean(overrides.tech_confirmed || reply?.approach === 'assisted'),
    pharmacist_eval: Boolean(overrides.pharmacist_eval || reply?.status === 'callback' || reply?.status === 'done'),
    // Legacy `documentation` progress is consolidated into the intervention step.
    intervention: Boolean(overrides.intervention || clinical.intervention?.summary || clinical.intervention?.patientSummary
      || documentationDone || (reply?.notes?.length ?? 0) > 0),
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
  // Biométrie stays compact by default; the user opens it explicitly when needed.
  if (resetOpen) details.open = false;
  if (summary) {
    summary.textContent = hasBoth
      ? `Biométrie — ${w} kg · ${h} cm (modifier)`
      : 'Biométrie (Poids / Taille — à compléter)';
  }
}

function syncTechComplementsDetails(reply = selectedCase) {
  const details = $('tech-complements-details');
  const summary = $('tech-complements-summary');
  if (!details || !reply) return;
  const anyMissing = TECH_COMPLEMENT_ITEMS.some((item) => techCompState(item, reply).value === null);
  details.open = anyMissing;
  if (summary) {
    summary.textContent = anyMissing
      ? 'Vérifications cliniques (à compléter)'
      : 'Vérifications cliniques (complet)';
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
    const unique = (values) => [...new Set((Array.isArray(values) ? values : [])
      .map((value) => String(value ?? '').trim()).filter(Boolean))];
    const vitals = unique(reply.suggestedVitals);
    const labs = unique(reply.suggestedLabs);
    if (vitals.length) {
      const li = el('li', 'tech-ai-group');
      li.append(el('strong', '', 'Signes vitaux : '), document.createTextNode(vitals.join(' · ')));
      chips.append(li);
    }
    if (labs.length) {
      const li = el('li', 'tech-ai-group');
      li.append(el('strong', '', 'Labos DSQ : '), document.createTextNode(labs.join(' · ')));
      chips.append(li);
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

// ---- capture dropzones: paste / drag-drop / file import + AI ingestion ------------------------
function isApplePlatform() {
  const nav = globalThis.navigator ?? {};
  const platform = String(nav.userAgentData?.platform || nav.platform || '');
  const ua = String(nav.userAgent || '');
  if (/mac|iphone|ipad|ipod/i.test(platform)) return true;
  return /macintosh|mac os x/i.test(ua) && !/windows/i.test(ua);
}

function captureHintText() {
  return isApplePlatform()
    ? 'Mac : ⌘ + Maj + 4 puis Ctrl/⌘+V dans le cadre'
    : 'Windows : Win + Maj + S puis Ctrl+V dans ce cadre';
}

function syncCaptureHints() {
  const hint = captureHintText();
  for (const id of ['tech-capture-hint', 'pharm-capture-hint']) {
    const node = $(id);
    if (node) node.textContent = hint;
  }
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const ImageCtor = globalThis.Image;
    if (typeof ImageCtor !== 'function') return reject(new Error('image-unsupported'));
    const img = new ImageCtor();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image-invalid'));
    img.src = src;
  });
}

async function compressImageFile(file, maxSide = 1400, quality = 0.82) {
  if (!file || !String(file.type ?? '').startsWith('image/')) return null;
  const url = globalThis.URL?.createObjectURL?.(file);
  if (!url) return null;
  try {
    const img = await loadImageElement(url);
    const width = Number(img.naturalWidth || img.width) || 0;
    const height = Number(img.naturalHeight || img.height) || 0;
    if (!width || !height) return null;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL?.('image/jpeg', quality) || null;
  } catch {
    return null;
  } finally {
    globalThis.URL?.revokeObjectURL?.(url);
  }
}

function captureImagesFor(key) {
  return key === 'pharm' ? pharmImages : techImages;
}

function setCaptureImages(key, images) {
  if (key === 'pharm') pharmImages = images;
  else techImages = images;
}

function clearCaptureImages(key) {
  setCaptureImages(key, []);
  renderCapturePreviews(key);
}

function renderCapturePreviews(key) {
  const host = $(key === 'pharm' ? 'pharm-capture-previews' : 'tech-capture-previews');
  if (!host) return;
  host.replaceChildren();
  const images = captureImagesFor(key);
  images.forEach((dataUrl, index) => {
    const figure = el('figure', 'capture-preview');
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = `Capture ${index + 1}`;
    const remove = el('button', 'capture-remove', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Retirer la capture ${index + 1}`);
    remove.addEventListener('click', () => {
      const next = captureImagesFor(key).slice();
      next.splice(index, 1);
      setCaptureImages(key, next);
      renderCapturePreviews(key);
    });
    figure.append(img, remove);
    host.append(figure);
  });
  host.hidden = images.length === 0;
}

async function addCaptureFiles(key, files) {
  const incoming = [...(files ?? [])].filter((file) => String(file?.type ?? '').startsWith('image/'));
  if (!incoming.length) return;
  const current = captureImagesFor(key).slice();
  const room = Math.max(0, MAX_CAPTURE_IMAGES - current.length);
  if (!room) {
    text(key === 'pharm' ? 'pharmacist-dictate-status' : 'tech-message', `Maximum ${MAX_CAPTURE_IMAGES} captures par zone.`);
    return;
  }
  let failed = 0;
  for (const file of incoming.slice(0, room)) {
    const dataUrl = await compressImageFile(file);
    if (dataUrl) current.push(dataUrl);
    else failed += 1;
  }
  setCaptureImages(key, current.slice(0, MAX_CAPTURE_IMAGES));
  renderCapturePreviews(key);
  if (incoming.length > room) {
    text(key === 'pharm' ? 'pharmacist-dictate-status' : 'tech-message', `Maximum ${MAX_CAPTURE_IMAGES} captures par zone.`);
  } else if (failed) {
    text(key === 'pharm' ? 'pharmacist-dictate-status' : 'tech-message', 'Une capture n’a pas pu être importée.');
  }
}

function bindCaptureDropzone({ key, dropzoneId, browseId, fileId, previewsId, hintId, pasteTargetIds = [] }) {
  syncCaptureHints();
  const hint = $(hintId);
  if (hint) hint.textContent = captureHintText();
  const zone = $(dropzoneId);
  const browse = $(browseId);
  const fileInput = $(fileId);
  if (previewsId) renderCapturePreviews(key);
  if (browse && fileInput && !browse.dataset.captureBound) {
    browse.dataset.captureBound = '1';
    browse.addEventListener('click', () => fileInput.click?.());
  }
  if (fileInput && !fileInput.dataset.captureBound) {
    fileInput.dataset.captureBound = '1';
    fileInput.addEventListener('change', () => {
      void addCaptureFiles(key, fileInput.files);
      fileInput.value = '';
    });
  }
  if (zone && !zone.dataset.captureBound) {
    zone.dataset.captureBound = '1';
    zone.addEventListener('dragover', (event) => {
      event.preventDefault?.();
      zone.classList?.add('is-dragover');
    });
    zone.addEventListener('dragleave', () => zone.classList?.remove('is-dragover'));
    zone.addEventListener('drop', (event) => {
      event.preventDefault?.();
      zone.classList?.remove('is-dragover');
      void addCaptureFiles(key, event.dataTransfer?.files);
    });
  }
  for (const id of pasteTargetIds) {
    const node = $(id);
    if (!node || node.dataset?.capturePasteBound) continue;
    node.dataset.capturePasteBound = '1';
    node.addEventListener('paste', (event) => {
      const items = [...(event.clipboardData?.items ?? [])];
      const files = items
        .filter((item) => String(item?.type ?? '').startsWith('image/'))
        .map((item) => item.getAsFile?.())
        .filter(Boolean);
      if (!files.length) return;
      event.preventDefault?.();
      void addCaptureFiles(key, files);
    });
  }
}

function bindAllCaptureZones() {
  bindCaptureDropzone({
    key: 'tech',
    dropzoneId: 'tech-capture-dropzone',
    browseId: 'tech-capture-browse',
    fileId: 'tech-capture-file',
    previewsId: 'tech-capture-previews',
    hintId: 'tech-capture-hint',
    pasteTargetIds: ['tech-capture-dropzone', 'case-note-input'],
  });
  bindCaptureDropzone({
    key: 'pharm',
    dropzoneId: 'pharm-capture-dropzone',
    browseId: 'pharm-capture-browse',
    fileId: 'pharm-capture-file',
    previewsId: 'pharm-capture-previews',
    hintId: 'pharm-capture-hint',
    pasteTargetIds: ['pharm-capture-dropzone', 'pharmacist-clarification'],
  });
}

function toFiniteNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeVitalRow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawSbp = toFiniteNumber(raw.sbp);
  const rawDbp = toFiniteNumber(raw.dbp);
  const rawPulse = toFiniteNumber(raw.pulse);
  const sbp = rawSbp !== null ? Math.round(rawSbp) : null;
  const dbp = rawDbp !== null ? Math.round(rawDbp) : null;
  const pulse = rawPulse !== null ? Math.round(rawPulse) : null;
  const glycemia = toFiniteNumber(raw.glycemia ?? raw.glucose);
  const kind = raw.kind === 'glycemia' || (glycemia !== null && sbp === null && dbp === null && pulse === null) ? 'glycemia' : 'blood-pressure';
  if (kind === 'blood-pressure' && sbp === null && dbp === null && pulse === null) return null;
  if (kind === 'glycemia' && glycemia === null) return null;
  return {
    id: raw.id || globalThis.crypto?.randomUUID?.() || `vital-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    kind,
    measuredOn: raw.measuredOn || raw.date || dayKey(new Date()),
    ...(sbp !== null ? { sbp } : {}),
    ...(dbp !== null ? { dbp } : {}),
    ...(pulse !== null ? { pulse } : {}),
    ...(glycemia !== null ? { glycemia } : {}),
    ...(raw.note ? { note: String(raw.note).slice(0, 500) } : {}),
  };
}

function normalizeLabRow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const analyte = String(raw.analyte ?? raw.name ?? raw.id ?? '').trim();
  const value = raw.value ?? raw.result ?? '';
  if (!analyte || String(value).trim() === '') return null;
  return {
    id: raw.id || globalThis.crypto?.randomUUID?.() || `lab-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    analyte,
    value,
    unit: raw.unit ?? '',
    collectedOn: raw.collectedOn || raw.date || dayKey(new Date()),
  };
}

function normalizeBiometrics(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const weightKg = toFiniteNumber(raw.weightKg ?? raw.weight ?? raw.poids);
  const heightCm = toFiniteNumber(raw.heightCm ?? raw.height ?? raw.taille);
  if (weightKg === null && heightCm === null) return null;
  return {
    ...(weightKg !== null ? { weightKg } : {}),
    ...(heightCm !== null ? { heightCm } : {}),
  };
}

function sameVitalRow(left, right) {
  return left.kind === right.kind
    && left.measuredOn === right.measuredOn
    && (left.sbp ?? null) === (right.sbp ?? null)
    && (left.dbp ?? null) === (right.dbp ?? null)
    && (left.pulse ?? null) === (right.pulse ?? null)
    && (left.glycemia ?? null) === (right.glycemia ?? null)
    && normSearch(left.note ?? '') === normSearch(right.note ?? '');
}

function sameLabRow(left, right) {
  return normSearch(left.analyte ?? '') === normSearch(right.analyte ?? '')
    && String(left.value ?? '') === String(right.value ?? '')
    && (left.collectedOn ?? '') === (right.collectedOn ?? '');
}

function buildAiClinicalPatch(reply) {
  if (!reply || !selectedCase) return null;
  const clinical = selectedCase.clinical ?? {};
  const patch = {};
  const vitals = Array.isArray(clinical.vitals) ? clinical.vitals.slice() : [];
  let vitalsChanged = false;
  for (const raw of Array.isArray(reply.extractedVitals) ? reply.extractedVitals : []) {
    const row = normalizeVitalRow(raw);
    if (row && !vitals.some((existing) => sameVitalRow(existing, row))) {
      vitals.push(row);
      vitalsChanged = true;
    }
  }
  if (vitalsChanged) patch.vitals = vitals;
  const labs = Array.isArray(clinical.labs) ? clinical.labs.slice() : [];
  let labsChanged = false;
  for (const raw of Array.isArray(reply.extractedLabs) ? reply.extractedLabs : []) {
    const row = normalizeLabRow(raw);
    if (!row) continue;
    const idx = labs.findIndex((existing) => normSearch(existing.analyte ?? '') === normSearch(row.analyte ?? '')
      && (existing.collectedOn ?? '') === (row.collectedOn ?? ''));
    if (idx >= 0) {
      const existing = labs[idx];
      const diffVal = String(existing.value ?? '') !== String(row.value ?? '');
      const diffUnit = Boolean(row.unit) && normSearch(existing.unit ?? '') !== normSearch(row.unit ?? '');
      if (diffVal || diffUnit) {
        labs[idx] = {
          ...existing,
          value: row.value,
          unit: row.unit || existing.unit || '',
          availability: 'available',
        };
        labsChanged = true;
      }
    } else {
      labs.push(row);
      labsChanged = true;
    }
  }
  if (labsChanged) patch.labs = labs;
  const bio = normalizeBiometrics(reply.extractedBiometrics);
  if (bio) patch.techBiometrics = { ...(clinical.techBiometrics ?? {}), ...bio };
  return Object.keys(patch).length ? patch : null;
}

function formatEvaluationDraft(reply) {
  if (!reply || reply.ok === false) return '';
  const direct = String(reply.text ?? reply.assessment ?? '').trim();
  if (direct) return direct;
  const sections = reply.sections && typeof reply.sections === 'object' ? reply.sections : null;
  if (!sections) return '';
  const labels = { s: 'S', o: 'O', a: 'A', p: 'P' };
  const lines = [];
  for (const [key, label] of Object.entries(labels)) {
    const value = sections[key] ?? sections[label] ?? sections[label.toLowerCase()];
    if (!value) continue;
    lines.push(`${label} — ${Array.isArray(value) ? value.filter(Boolean).join(' ; ') : String(value)}`);
  }
  if (sections.plan && !sections.p) lines.push(`P — ${sections.plan}`);
  if (sections.objective && !sections.o) lines.push(`O — ${sections.objective}`);
  if (sections.subjective && !sections.s) lines.push(`S — ${sections.subjective}`);
  if (sections.assessment && !sections.a) lines.push(`A — ${sections.assessment}`);
  return lines.join('\n');
}

async function applyAiExtractedClinical(reply, messageId = 'tech-message') {
  const patch = buildAiClinicalPatch(reply);
  if (!patch) {
    renderVitals(Array.isArray(selectedCase?.clinical?.vitals) ? selectedCase.clinical.vitals : []);
    renderLabs(Array.isArray(selectedCase?.clinical?.labs) ? selectedCase.clinical.labs : []);
    renderCalcScores(selectedCase);
    return false;
  }
  await clinicalFetch(patch, messageId, { quiet: true });
  const bio = patch.techBiometrics;
  if (bio) {
    if (bio.weightKg !== undefined && $('tech-weight')) {
      $('tech-weight').value = String(bio.weightKg);
      delete $('tech-weight').dataset.unitOverride;
    }
    if (bio.heightCm !== undefined && $('tech-height')) {
      $('tech-height').value = String(bio.heightCm);
      delete $('tech-height').dataset.unitOverride;
    }
    if (selectedCase) {
      selectedCase.clinical = {
        ...(selectedCase.clinical ?? {}),
        techBiometrics: { ...(selectedCase.clinical?.techBiometrics ?? {}), ...bio },
      };
    }
    refreshBioPreviews();
    syncTechBiometricsDetails(selectedCase, { resetOpen: false });
    renderTechValidationAlerts(selectedCase);
  }
  renderVitals(Array.isArray(selectedCase?.clinical?.vitals) ? selectedCase.clinical.vitals : []);
  renderLabs(Array.isArray(selectedCase?.clinical?.labs) ? selectedCase.clinical.labs : []);
  renderCalcScores(selectedCase);
  renderMetricsPreview(selectedCase);
  return true;
}

async function persistCaseNote(note) {
  if (!selected || !String(note ?? '').trim()) return null;
  const reply = await api('pharmacy-case-meta', { id: selected, note });
  if (reply?.ok) {
    const notes = reply.notes ?? selectedCase?.notes ?? [];
    if (selectedCase) selectedCase = { ...selectedCase, notes };
    renderCaseNotes(notes);
  }
  return reply;
}

async function ingestCaseData() {
  if (!selected || !selectedCase) return result('Choisissez une consultation.', true);
  const note = $('case-note-input')?.value.trim() ?? '';
  const images = techImages.slice();
  const statusId = $('tech-ingest-status') ? 'tech-ingest-status' : 'tech-message';
  if (!note && !images.length) return text(statusId, 'Ajoutez du texte ou une capture avant d’envoyer.');
  const caseId = selected;
  text(statusId, 'Analyse des données en cours…');
  const reply = await callZeroPiiAssist('ingest-data', { role: 'tech', text: note, images }, selectedCase);
  if (selected !== caseId) return;
  if (!reply?.ok) {
    // Preserve the previous plain-note behaviour when the AI ingestion endpoint is unavailable.
    if (note) {
      const saved = await persistCaseNote(note);
      if (saved?.ok) {
        if ($('case-note-input')) $('case-note-input').value = '';
        clearCaptureImages('tech');
        text(statusId, 'Note ajoutée.');
      }
    } else {
      text(statusId, 'Analyse indisponible.');
    }
    return;
  }
  const summary = String(reply.summaryNote ?? '').trim();
  if (summary) await persistCaseNote(summary);
  if (note && !summary) await persistCaseNote(note);
  await applyAiExtractedClinical(reply, statusId);
  if ($('case-note-input')) $('case-note-input').value = '';
  clearCaptureImages('tech');
  renderVitals(Array.isArray(selectedCase?.clinical?.vitals) ? selectedCase.clinical.vitals : []);
  renderLabs(Array.isArray(selectedCase?.clinical?.labs) ? selectedCase.clinical.labs : []);
  renderCalcScores(selectedCase);
  renderTechValidationAlerts(selectedCase);
  text(statusId, 'Données ajoutées.');
  result('Données cliniques ajoutées.');
  void requestTechGuidanceForSelected(selectedCase);
  void requestAiAnalysisForSelected();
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
  await flushPendingClinicalSaves();
  const caseId = selected;
  const actType = $('intervention-act')?.value || 'consultation';
  const clar = $('pharmacist-clarification')?.value ?? '';
  const reply = await clinicalFetch({
    evaluation: {
      treatedHta: Boolean($('eval-treated-hta')?.checked),
      frsModelAcknowledged: true,
      template: activeEvalTemplate || null,
      assessment: $('eval-assessment')?.value ?? '',
      pharmInitials: $('eval-pharm-initials')?.value.trim() || null,
    },
    intervention: {
      actType,
      summary: $('intervention-summary')?.value ?? '',
      patientSummary: $('intervention-patient-summary')?.value ?? '',
    },
    ...(clar ? { pharmacistClarification: clar } : {}),
    workflowSteps: { pharmacist_eval: true, intervention: true },
  }, 'intervention-message');
  if (!reply) return;
  text('intervention-message', 'Intervention et évaluation enregistrées.');
  if (!reply.workflowSteps?.pharmacist_eval) {
    await api('pharmacy-case-meta', { id: caseId, step: 'pharmacist_eval', done: true });
  }
  if (!reply.workflowSteps?.intervention) {
    await api('pharmacy-case-meta', { id: caseId, step: 'intervention', done: true });
  }
  if (selectedCase && selected === caseId) {
    selectedCase = {
      ...selectedCase,
      workflowSteps: { ...(selectedCase.workflowSteps ?? {}), pharmacist_eval: true, intervention: true },
    };
  }
  renderCaseWorkflow(selectedCase);
  if ($('ai-brief-preview')) {
    $('ai-brief-preview').textContent = reply.aiBriefText ?? selectedCase?.aiBriefText ?? '';
  }
  await loadCases();
  listCases();
  renderPatientsPanel();
}

async function validateNewDossier() {
  if (!selected || !selectedCase) return result('Choisissez une consultation.', true);
  await flushPendingClinicalSaves();
  const caseId = selected;
  const existingEval = selectedCase.clinical?.evaluation ?? {};
  const assessment = $('eval-assessment')?.value.trim()
    || 'Révision globale du nouveau dossier effectuée — aucune intervention pharmacologique requise.';
  const pharmInitials = $('eval-pharm-initials')?.value.trim() || null;
  const patientSummary = $('intervention-patient-summary')?.value.trim()
    || 'Votre dossier pharmaceutique a été révisé et validé par le pharmacien.';
  const reply = await clinicalFetch({
    evaluation: {
      ...existingEval,
      assessment,
      pharmInitials,
      template: activeEvalTemplate || existingEval.template || null,
    },
    intervention: {
      actType: 'consultation',
      summary: 'Ouverture / validation globale de nouveau dossier complétée.',
      patientSummary,
    },
    workflowSteps: { pharmacist_eval: true, intervention: true },
  }, 'intervention-message');
  if (!reply) return;
  if ($('eval-assessment')) $('eval-assessment').value = assessment;
  if ($('intervention-patient-summary')) $('intervention-patient-summary').value = patientSummary;
  if (selectedCase && selected === caseId) {
    selectedCase = {
      ...selectedCase,
      workflowSteps: { ...(selectedCase.workflowSteps ?? {}), pharmacist_eval: true, intervention: true },
    };
  }
  renderCaseWorkflow(selectedCase);
  await loadCases();
  listCases();
  renderPatientsPanel();
  text('intervention-message', 'Nouveau dossier validé — aucune intervention pharmacologique requise.');
  result('Nouveau dossier validé.', true);
  askCompleteConsultation();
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
  const linkLabel = reply?.patientLinkId || 'Non associé';
  text('case-patient-link', linkLabel);
  text('rail-patient-link-badge', `(${reply?.patientLinkId || '—'})`);
  const history = Array.isArray(reply?.patientHistory) ? reply.patientHistory : [];
  const list = $('patient-history-list');
  if (list) {
    list.replaceChildren();
    for (const item of history) {
      const li = document.createElement('li');
      const button = el('button', 'secondary', `${item.caseCode ?? 'Dossier'} · ${compactWhen(item.updatedAt ?? item.createdAt)}${item.reason ? ` · ${item.reason}` : ''}`);
      button.type = 'button';
      button.addEventListener('click', () => {
        showModal($('patient-link-dialog'), false);
        panel('cases');
        void openCase(item.id);
      });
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
  if ($('patient-link-search')) $('patient-link-search').value = '';
  renderPatientLinkResults();
}

// ---- patients index & fast patient linking ---------------------------------------------------
function patientKeyFor(item) {
  const identity = item?.form?.identity ?? {};
  if (item?.patientLinkId) return `link:${item.patientLinkId}`;
  const phone = String(identity.phone ?? item?.phone ?? '').replace(/\D/g, '');
  if (phone.length >= 7) return `phone:${phone}`;
  const ramq = String(identity.ramq ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (ramq.length >= 8) return `ramq:${ramq}`;
  const name = normSearch(item?.patientName ?? `${identity.firstName ?? ''} ${identity.lastName ?? ''}`);
  if (name) return `name:${name}`;
  return `case:${item?.id ?? Math.random()}`;
}

function patientEntries() {
  const map = new Map();
  for (const item of allCases) {
    const key = patientKeyFor(item);
    const identity = item?.form?.identity ?? {};
    const name = [identity.firstName, identity.lastName].filter(Boolean).join(' ')
      || item?.patientName || (item?.caseCode ?? 'Patient');
    const phone = String(identity.phone ?? item?.phone ?? '').trim();
    const ramq = String(identity.ramq ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!map.has(key)) {
      map.set(key, { key, name, phone, ramq, patientLinkId: item?.patientLinkId ?? '', cases: [] });
    }
    const entry = map.get(key);
    entry.cases.push(item);
    if (!entry.phone && phone) entry.phone = phone;
    if (!entry.ramq && ramq) entry.ramq = ramq;
    if (updatedMs(item) >= updatedMs(entry.cases[0])) {
      entry.name = name;
      entry.latest = item;
    }
  }
  return [...map.values()].map((entry) => {
    entry.cases.sort((a, b) => updatedMs(b) - updatedMs(a));
    entry.latest = entry.cases[0] ?? entry.latest;
    entry.category = caseCategory(entry.latest);
    return entry;
  }).sort((a, b) => updatedMs(b.latest) - updatedMs(a.latest));
}

function renderPatientDossierDrawer(entry) {
  const drawer = $('patient-dossier-drawer');
  if (!drawer) return;
  drawer.replaceChildren();
  if (!entry) {
    drawer.hidden = true;
    return;
  }
  const head = el('div', 'patient-dossier-head');
  head.append(el('strong', '', entry.name || 'Patient'));
  if (entry.patientLinkId) head.append(el('span', 'small muted', ` · ${entry.patientLinkId}`));
  const close = el('button', 'secondary compact-btn', 'Fermer');
  close.type = 'button';
  close.addEventListener('click', () => { patientDossierKey = ''; drawer.hidden = true; });
  head.append(close);
  drawer.append(head);
  const list = el('ul', 'list patient-dossier-list');
  for (const item of entry.cases) {
    const li = document.createElement('li');
    li.append(el('span', 'small', `${compactWhen(item.updatedAt ?? item.createdAt)} · ${item.caseCode ?? 'Dossier'} · ${caseStatusText(item.status)}`));
    const open = el('button', 'secondary compact-btn', 'Ouvrir');
    open.type = 'button';
    open.addEventListener('click', () => { panel('cases'); void openCase(item.id); });
    li.append(open);
    list.append(li);
  }
  drawer.append(list);
  drawer.hidden = false;
}

function renderPatientsPanel() {
  const host = $('patients-list');
  if (!host) return;
  const needle = normSearch($('patients-search')?.value ?? '');
  const category = $('patients-category-filter')?.value ?? 'all';
  const entries = patientEntries().filter((entry) => {
    if (category !== 'all' && entry.category !== category) return false;
    if (!needle) return true;
    const hay = normSearch([
      entry.name, entry.phone, entry.phone.replace(/\D/g, ''), entry.ramq,
      entry.patientLinkId, ...entry.cases.map((item) => `${item.caseCode ?? ''} ${item.reason ?? ''}`),
    ].filter(Boolean).join(' '));
    return hay.includes(needle);
  });
  host.replaceChildren();
  for (const entry of entries) {
    const row = document.createElement('li');
    const button = el('button', 'case-card-btn patient-card-btn');
    button.type = 'button';
    const head = el('span', 'case-card-head');
    head.append(el('strong', 'case-card-name', entry.name || 'Patient sans nom'));
    head.append(makeCategoryPill(entry.latest));
    head.append(el('span', 'case-chip', `${entry.cases.length} consultation(s)`));
    button.append(head);
    button.append(el('span', 'case-card-reason', [entry.phone, entry.ramq, entry.patientLinkId].filter(Boolean).join(' · ') || '—'));
    button.addEventListener('click', () => {
      patientDossierKey = patientDossierKey === entry.key ? '' : entry.key;
      renderPatientDossierDrawer(patientDossierKey ? entry : null);
    });
    row.append(button);
    host.append(row);
  }
  if (!entries.length) host.append(el('li', 'muted small', 'Aucun patient ne correspond à la recherche.'));
  if (patientDossierKey) {
    const current = entries.find((entry) => entry.key === patientDossierKey);
    if (current) renderPatientDossierDrawer(current);
    else if ($('patient-dossier-drawer')) $('patient-dossier-drawer').hidden = true;
  }
  text('patients-count', dashLang() === 'en'
    ? `${entries.length} patient${entries.length === 1 ? '' : 's'}`
    : `${entries.length} patient${entries.length > 1 ? 's' : ''}`);
  text('patients-empty', entries.length ? '' : 'Aucun patient.');
  if ($('patients-empty')) $('patients-empty').hidden = entries.length > 0;
}

function renderPatientLinkResults() {
  const host = $('patient-link-results');
  if (!host) return;
  const needle = normSearch($('patient-link-search')?.value ?? '');
  if (!needle) {
    host.replaceChildren();
    host.hidden = true;
    return;
  }
  const results = allCases
    .filter((item) => item.id !== selected)
    .filter((item) => {
      const identity = item?.form?.identity ?? {};
      const hay = normSearch([
        item.patientName, identity.firstName, identity.lastName, item.phone, identity.phone,
        item.caseCode, item.patientLinkId, item.reason,
      ].filter(Boolean).join(' '));
      return hay.includes(needle);
    })
    .slice(0, 8);
  host.replaceChildren();
  for (const item of results) {
    const li = document.createElement('li');
    const button = el('button', 'secondary patient-link-result', [
      item.patientName || item.caseCode || 'Dossier',
      item.caseCode,
      item.reason,
    ].filter(Boolean).join(' · '));
    button.type = 'button';
    button.dataset.caseId = item.id;
    button.addEventListener('click', async () => {
      if (!selected) return;
      const id = selected;
      const reply = await api('pharmacy-case-patient-link', { id, targetCaseId: item.id });
      if (!reply?.ok) return result('Association impossible.', true);
      if ($('patient-link-search')) $('patient-link-search').value = '';
      host.replaceChildren();
      host.hidden = true;
      await refreshAll();
      await openCase(id);
      result('Dossier associé.', true);
    });
    li.append(button);
    host.append(li);
  }
  if (!results.length) host.append(el('li', 'muted small', 'Aucun dossier correspondant.'));
  host.hidden = false;
}

async function addCaseFollowUp() {
  if (!selected || !selectedCase) return result('Choisissez une consultation.', true);
  const { firstName, lastName, phone, ramq } = caseFollowUpIdentity();
  const alertBox = $('case-fu-missing-alert');
  if (!ensureFollowUpIdentity()) {
    if (alertBox) { alertBox.textContent = 'Identité ou téléphone/RAMQ manquant au dossier.'; alertBox.hidden = false; }
    const manual = $('case-fu-manual-details');
    if (manual) manual.open = true;
    return text('case-fu-message', 'Identité du patient incomplète.');
  }
  const dateInput = $('case-fu-date');
  const firstDueOn = dateInput?.value?.trim() ?? '';
  if (!firstDueOn || !validIsoDate(firstDueOn)) {
    markTableauFieldInvalid(dateInput, true);
    const manual = $('case-fu-manual-details');
    if (manual) manual.open = true;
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
  const firstAt = torontoEpoch(`${firstDueOn}T09:00`);
  if (Number.isFinite(firstAt)) payload.appointmentAt = firstAt;
  let reply = await api('pharmacy-followup-create-by-case', payload);
  if (!reply?.ok) reply = await api('pharmacy-followup-create', payload);
  if (!reply?.ok) return text('case-fu-message', 'Planification impossible.');
  if ($('case-fu-note')) $('case-fu-note').value = '';
  await loadFollowUps();
  const id = selected;
  await openCase(id);
  text('case-fu-message', 'Suivi planifié.');
  askCompleteConsultation();
}

function caseFollowUpIdentity(reply = selectedCase) {
  const identity = reply?.form?.identity ?? {};
  const firstName = identity.firstName?.trim() || identity.fullName?.split(/\s+/)[0] || '';
  const lastName = identity.lastName?.trim() || identity.fullName?.split(/\s+/).slice(1).join(' ') || '';
  const phone = identity.phone?.trim() ?? '';
  const ramq = String(identity.ramq ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return { firstName, lastName, phone, ramq };
}

function ensureFollowUpIdentity(reply = selectedCase) {
  const { firstName, lastName, phone, ramq } = caseFollowUpIdentity(reply);
  return Boolean(phone) || ramq.length >= 4 || Boolean(firstName && lastName);
}

function normalizeFollowUpAiItems(reply) {
  const raw = Array.isArray(reply?.items) ? reply.items.filter(Boolean) : [];
  const toItem = (item) => ({
    firstDueInDays: Number.isFinite(Number(item?.firstDueInDays)) ? Number(item.firstDueInDays) : 7,
    intervalDays: Number.isFinite(Number(item?.intervalDays)) ? Number(item.intervalDays) : 14,
    plannedCount: Number.isFinite(Number(item?.plannedCount)) ? Number(item.plannedCount) : 1,
    actType: item?.actType || reply?.actType || 'suivi-clinique',
    note: String(item?.note ?? reply?.note ?? '').trim(),
  });
  if (raw.length) return raw.map(toItem);
  if (reply?.recommended !== false && (reply?.firstDueInDays !== undefined || reply?.intervalDays !== undefined || reply?.plannedCount !== undefined)) {
    return [toItem(reply)];
  }
  return [];
}

function followUpItemLabel(item) {
  const days = Math.max(0, Number(item?.firstDueInDays) || 0);
  const interval = Math.max(1, Number(item?.intervalDays) || 14);
  const count = Math.max(1, Number(item?.plannedCount) || 1);
  const schedule = count > 1 ? `puis tous les ${interval} j · ${count} reprises` : `une seule fois`;
  return `Suivi dans ${days} j — ${schedule}${item?.note ? ` · ${item.note}` : ''}`;
}

function renderFollowUpAiItems(items, hostId = 'followup-ai-items') {
  const host = $(hostId);
  if (!host) return;
  host.replaceChildren();
  for (const item of Array.isArray(items) ? items : []) {
    host.append(el('li', '', followUpItemLabel(item)));
  }
  host.hidden = !items?.length;
}

async function createCaseFollowUpItems(items, messageId = 'case-fu-message') {
  if (!selected || !Array.isArray(items) || !items.length) return false;
  const { firstName, lastName, phone, ramq } = caseFollowUpIdentity();
  const initials = $('eval-pharm-initials')?.value.trim() || undefined;
  for (const item of items) {
    const plannedCount = Math.min(12, Math.max(1, Number(item?.plannedCount) || 1));
    const intervalDays = Math.min(365, Math.max(1, Number(item?.intervalDays) || 14));
    const firstDueOn = validIsoDate(item?.firstDueOn)
      ? item.firstDueOn
      : addIsoDays(dayKey(new Date()), Math.max(0, Number(item?.firstDueInDays) || 0));
    const reply = await api('pharmacy-followup-create', {
      caseId: selected,
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(phone ? { phone } : {}),
      ...(ramq ? { ramq } : {}),
      firstDueOn,
      intervalDays,
      plannedCount,
      actType: item?.actType || 'suivi-clinique',
      note: item?.note || undefined,
      initials,
      urgency: selectedCase?.urgency === 'urgent' ? 'urgent' : 'non-urgent',
    });
    if (!reply?.ok) {
      text(messageId, 'Planification impossible.');
      return false;
    }
  }
  return true;
}

function localFollowUpPlanFromText(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  let intervalDays = 14;
  const months = /(\d+)\s*mois/i.exec(raw);
  const weeks = /(\d+)\s*semaines?/i.exec(raw);
  const days = /(\d+)\s*jours?/i.exec(raw);
  if (months) intervalDays = Math.min(365, Math.max(1, Number(months[1]) * 30));
  else if (weeks) intervalDays = Math.min(365, Math.max(1, Number(weeks[1]) * 7));
  else if (days) intervalDays = Math.min(365, Math.max(1, Number(days[1])));
  let plannedCount = 1;
  const repeat = /(\d+)\s*(?:reprises?|fois)/i.exec(raw);
  if (repeat) plannedCount = Math.min(12, Math.max(1, Number(repeat[1])));
  const firstDue = /dans\s+(\d+)\s*(jours?|semaines?|mois)/i.exec(raw);
  let firstDueInDays = 0;
  if (firstDue) {
    const amount = Number(firstDue[1]);
    const unit = firstDue[2].toLowerCase();
    firstDueInDays = unit.startsWith('mois') ? amount * 30 : unit.startsWith('semaine') ? amount * 7 : amount;
  }
  return [{
    firstDueInDays,
    intervalDays,
    plannedCount,
    actType: 'suivi-clinique',
    note: raw,
  }];
}

function quickFollowUpIdentity() {
  const firstName = $('quick-first-name')?.value.trim() ?? '';
  const lastName = $('quick-last-name')?.value.trim() ?? '';
  const phone = $('quick-phone')?.value.trim() ?? '';
  const ramq = ($('quick-ramq')?.value.trim() ?? '').replace(/\s+/g, '').toUpperCase();
  return { firstName, lastName, phone, ramq };
}

function quickIdentityReady() {
  const { firstName, lastName, phone, ramq } = quickFollowUpIdentity();
  return ramq.length >= 4 || Boolean(firstName && lastName && phone);
}

function renderQuickAiItems(items) {
  const host = $('quick-ai-items');
  if (!host) return;
  host.replaceChildren();
  for (const item of Array.isArray(items) ? items : []) {
    host.append(el('li', '', followUpItemLabel(item)));
  }
  host.hidden = !items?.length;
}

async function requestQuickAiFollowUpPlan(noteText) {
  let reply = null;
  if (typeof fetch === 'function') {
    try {
      const resp = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ mode: 'followup', naturalRequest: noteText }),
      });
      if (resp.ok) reply = await resp.json();
    } catch { /* offline fallback below */ }
  }
  const items = normalizeFollowUpAiItems(reply);
  return items.length ? items : localFollowUpPlanFromText(noteText);
}

async function createQuickFollowUpItems(items) {
  if (!Array.isArray(items) || !items.length) return false;
  const { firstName, lastName, phone, ramq } = quickFollowUpIdentity();
  const initials = $('quick-initials')?.value.trim() || undefined;
  const urgency = $('quick-urgency')?.value === 'urgent' ? 'urgent' : 'non-urgent';
  const rawTime = $('quick-time')?.value;
  for (const item of items) {
    const plannedCount = Math.min(12, Math.max(1, Number(item?.plannedCount) || 1));
    const intervalDays = Math.min(365, Math.max(1, Number(item?.intervalDays) || 14));
    const firstDueOn = addIsoDays(dayKey(new Date()), Math.max(0, Number(item?.firstDueInDays) || 0));
    const reply = await api('pharmacy-followup-create', {
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(phone ? { phone } : {}),
      ...(ramq ? { ramq } : {}),
      rxNumber: $('quick-rx')?.value.trim() || undefined,
      actType: item?.actType || 'suivi-clinique',
      urgency,
      firstDueOn,
      intervalDays,
      plannedCount,
      initials,
      note: item?.note || $('quick-notes')?.value.trim() || undefined,
      appointmentAt: rawTime ? Number(rawTime) : null,
    });
    if (!reply?.ok) return false;
  }
  return true;
}

function askCompleteConsultation() {
  if (!selected || !selectedCase) return;
  if (selectedCase.status === 'done' || selectedCase.status === 'completed') return;
  const dialog = $('complete-confirm-dialog');
  if (!dialog) return;
  const en = dashLang() === 'en';
  text('complete-confirm-title', en ? 'Mark consultation completed?' : 'Terminer la consultation ?');
  text($('complete-confirm-body') ? 'complete-confirm-body' : 'complete-confirm-message', en
    ? 'The consultation will be marked as completed. You can always review it in history.'
    : 'La consultation sera marquée comme complétée. Vous pourrez toujours la consulter dans l’historique.');
  showModal(dialog, true);
  $('complete-confirm-ok')?.focus?.({ preventScroll: true });
}

async function completeSelectedConsultation() {
  if (!selected) return;
  const id = selected;
  let reply = null;
  try {
    reply = await api('pharmacy-state', { id, status: 'done' });
  } catch {
    reply = null;
  }
  if (!reply?.ok) {
    result('Impossible de terminer cette consultation.', true);
    return;
  }
  if (selectedCase && selected === id) {
    selectedCase = { ...selectedCase, status: 'done', completedAt: Date.now(), updatedAt: Date.now() };
  }
  stopCaseTimer();
  showModal($('complete-confirm-dialog'), false);
  await refreshAll();
  renderPatientsPanel();
  if (selected === id) await openCase(id);
  result('Consultation terminée.', true);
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

const DASH_LANG_STORAGE_KEY = 'pharmasoins:lang';
const CASE_TRANSLATION_TEXT_KEYS = ['allergies', 'intolerances', 'onset', 'location', 'quality', 'associated', 'tried', 'other', 'product'];

function normalizeDashLang(value) {
  return String(value ?? '').trim().toLowerCase() === 'en' ? 'en' : 'fr';
}

function dashLang() {
  try {
    const live = globalThis.window?.pharmasoinsSiteLang?.get?.() ?? globalThis.pharmasoinsSiteLang?.get?.();
    if (live === 'en' || live === 'fr') return live;
  } catch { /* storage blocked */ }
  try {
    const attr = globalThis.document?.documentElement?.dataset?.siteLang;
    if (attr === 'en' || attr === 'fr') return attr;
  } catch { /* ignore */ }
  try {
    const stored = globalThis.localStorage?.getItem(DASH_LANG_STORAGE_KEY);
    if (stored === 'en' || stored === 'fr') return stored;
  } catch { /* storage blocked */ }
  return 'fr';
}

function normalizeCaseLocale(value, fallback = 'fr') {
  const raw = String(value ?? '').trim().replace(/_/g, '-');
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  if (lower === 'fr' || lower.startsWith('fr-')) return 'fr';
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  if (lower === 'zh-hans' || lower.startsWith('zh-hans-')) return 'zh-Hans';
  if (lower === 'zh-hant' || lower.startsWith('zh-hant-')) return 'zh-Hant';
  const base = lower.split('-')[0];
  if (base === 'vi' || base === 'es' || base === 'el' || base === 'it') return base;
  return raw.slice(0, 24);
}

function caseSourceLocale(caseData) {
  const answers = caseData?.form?.answers ?? {};
  return normalizeCaseLocale(answers.locale || caseData?.form?.locale || caseData?.locale || 'fr');
}

function caseTranslationKey(caseId, lang) {
  return `${caseId}|${normalizeDashLang(lang)}`;
}

function renderCaseSummary(caseData, definition, lang, translated = null) {
  const host = $('case-answers');
  if (!host || !caseData) return;
  const locale = normalizeDashLang(lang);
  const identity = caseData.form?.identity ?? {};
  if (typeof renderPharmacistSummary === 'function') {
    renderPharmacistSummary(host, caseData.form ?? {}, definition ?? {}, {
      caseCode: caseData.caseCode,
      age: ageOf(identity.dateOfBirth),
      locale,
      ...(translated ? { translated } : {}),
    });
  } else if (typeof renderAnswers === 'function') {
    renderAnswers(host, caseData.form ?? {}, definition ?? {}, { locale });
  }
}

function renderCaseAddenda(caseData, lang) {
  const locale = normalizeDashLang(lang);
  const addenda = Array.isArray(caseData?.addenda) ? caseData.addenda : [];
  const host = $('case-addenda');
  if (host && typeof renderAddenda === 'function') {
    renderAddenda(host, addenda, locale, locale === 'en' ? 'Added' : 'Ajout du');
  }
  if ($('case-addenda-block')) $('case-addenda-block').hidden = !addenda.length;
}

function buildCaseTranslationPayload(caseData, sourceLocale, targetLocale) {
  const answers = caseData?.form?.answers ?? {};
  const identity = caseData?.form?.identity ?? {};
  const complements = caseData?.clinical?.techComplements ?? {};
  const pick = (value) => (typeof value === 'string' ? value.trim() : '');
  const dynamicQa = (Array.isArray(answers.dynamicQa) ? answers.dynamicQa : [])
    .map((qa, index) => {
      if (!qa || typeof qa !== 'object') return null;
      const question = pick(qa.question);
      const answer = pick(qa.answer);
      if (!question && !answer) return null;
      return { id: qa.id ?? `dynamic-${index}`, question, answer };
    })
    .filter(Boolean);
  const sourceTexts = {
    allergies: complements.allergies || identity.allergies,
    intolerances: complements.intolerances || identity.intolerances,
    onset: answers.onset,
    location: answers.location,
    quality: answers.quality,
    associated: answers.associated,
    tried: answers.tried,
    other: answers.other,
    product: answers.product,
  };
  const clinicalTexts = {};
  for (const key of CASE_TRANSLATION_TEXT_KEYS) {
    const value = pick(sourceTexts[key]);
    if (value) clinicalTexts[key] = value;
  }
  return {
    mode: 'translate-summary',
    sourceLocale: normalizeCaseLocale(sourceLocale ?? caseSourceLocale(caseData)),
    targetLocale: normalizeDashLang(targetLocale),
    motif: pick(answers.reason),
    dynamicQa,
    clinicalTexts,
  };
}

function normalizeCaseTranslation(response, payload) {
  if (!response || typeof response !== 'object' || response.ok === false) return null;
  const candidate = [response.translation, response.translated, response.result, response].find((value) => (
    value && typeof value === 'object' && !Array.isArray(value)
      && (value.clinicalTexts || value.dynamicQa || typeof value.motif === 'string')
  ));
  if (!candidate) return null;

  const rawTexts = candidate.clinicalTexts;
  const clinicalTexts = {};
  if (rawTexts && typeof rawTexts === 'object' && !Array.isArray(rawTexts)) {
    for (const key of CASE_TRANSLATION_TEXT_KEYS) {
      const value = rawTexts[key];
      if (typeof value === 'string' && value.trim()) clinicalTexts[key] = value;
    }
  } else if (Array.isArray(rawTexts)) {
    rawTexts.slice(0, CASE_TRANSLATION_TEXT_KEYS.length).forEach((value, index) => {
      if (typeof value === 'string' && value.trim()) clinicalTexts[CASE_TRANSLATION_TEXT_KEYS[index]] = value;
    });
  }

  const sourceQa = Array.isArray(payload?.dynamicQa) ? payload.dynamicQa : [];
  const dynamicQa = Array.isArray(candidate.dynamicQa)
    ? candidate.dynamicQa.map((item, index) => {
      if (!item || typeof item !== 'object') return null;
      const fallback = sourceQa[index] ?? {};
      const question = typeof item.question === 'string' ? item.question : '';
      const answer = typeof item.answer === 'string' ? item.answer : '';
      if (!question && !answer) return null;
      return { id: item.id ?? fallback.id ?? `dynamic-${index}`, question, answer };
    }).filter(Boolean)
    : [];
  const motif = typeof candidate.motif === 'string' ? candidate.motif : '';

  if (!motif && !dynamicQa.length && !Object.keys(clinicalTexts).length) return null;
  return {
    sourceLocale: normalizeCaseLocale(candidate.sourceLocale ?? payload?.sourceLocale ?? ''),
    targetLocale: normalizeDashLang(candidate.targetLocale ?? payload?.targetLocale),
    motif,
    dynamicQa,
    clinicalTexts,
  };
}

async function fetchCaseTranslation(payload) {
  let response = null;
  try {
    if (typeof fetch === 'function') {
      const reply = await fetch('/api/ai/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify(payload),
      });
      if (reply?.ok) response = await reply.json();
    }
  } catch { response = null; }
  if ((!response || response.ok === false) && typeof handoffFetch === 'function') {
    try { response = await handoffFetch('ai-translate', payload); } catch { response = null; }
  }
  return normalizeCaseTranslation(response, payload);
}

// Async, zero-PII translation of the immutable clinical summary only. Identifiers, photos and
// addenda are never part of the payload; the caller re-renders only if the case and language still match.
async function ensureCaseTranslation(caseId = selected, lang = dashLang()) {
  const targetLang = normalizeDashLang(lang);
  if (!caseId || selected !== caseId || !selectedCase || !selectedCaseDefinition) return null;
  const sourceLocale = caseSourceLocale(selectedCase);
  if (sourceLocale === targetLang) return null;

  const key = caseTranslationKey(caseId, targetLang);
  let translation = caseTranslationCache.get(key) ?? null;
  if (!translation) {
    let pending = caseTranslationInflight.get(key);
    if (!pending) {
      const payload = buildCaseTranslationPayload(selectedCase, sourceLocale, targetLang);
      pending = fetchCaseTranslation(payload)
        .then((result) => {
          if (result) caseTranslationCache.set(key, result);
          return result;
        })
        .catch(() => null);
      caseTranslationInflight.set(key, pending);
      pending.finally(() => {
        if (caseTranslationInflight.get(key) === pending) caseTranslationInflight.delete(key);
      });
    }
    translation = await pending;
  }
  if (!translation) return null;
  if (selected !== caseId || dashLang() !== targetLang || !selectedCase || !selectedCaseDefinition) return translation;
  renderCaseSummary(selectedCase, selectedCaseDefinition, targetLang, translation);
  renderCaseAddenda(selectedCase, targetLang);
  return translation;
}

function handleDashboardLangChange(event) {
  const lang = normalizeDashLang(event?.detail?.lang ?? dashLang());
  if (!selected || !selectedCase) return;
  const caseId = selected;
  void (async () => {
    try {
      const reply = await api(`config?lang=${lang}`);
      if (selected !== caseId || dashLang() !== lang) return;
      if (reply?.ok && reply.definition) selectedCaseDefinition = reply.definition;
    } catch { /* keep the previous definition */ }
    if (selected !== caseId || dashLang() !== lang || !selectedCase || !selectedCaseDefinition) return;
    const translated = caseTranslationCache.get(caseTranslationKey(caseId, lang)) ?? null;
    renderCaseSummary(selectedCase, selectedCaseDefinition, lang, translated);
    renderCaseAddenda(selectedCase, lang);
    void ensureCaseTranslation(caseId, lang);
  })();
}

function syncCaseRefuseButton() {
  const button = $('case-refuse-btn');
  if (!button) return;
  button.hidden = !selected || !selectedCase || selectedCase.status === 'refused';
}

function setCaseDetailMinimized(minimized) {
  const detail = $('case-detail');
  const identity = $('case-detail-identity');
  const icon = $('case-detail-collapse-icon');
  if (detail) detail.classList?.toggle('is-minimized', Boolean(minimized));
  if (identity) identity.setAttribute('aria-expanded', String(!minimized));
  if (icon) icon.textContent = minimized ? '▸' : '▾';
}

function toggleCaseDetailMinimized() {
  const detail = $('case-detail');
  if (!detail) return;
  setCaseDetailMinimized(!detail.classList?.contains('is-minimized'));
}

const TERMINAL_CASE_STATUSES = new Set(['done', 'completed', 'cancelled', 'refused', 'unreachable']);

function formatCaseElapsed(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days}j ${pad(hours)}:${pad(minutes)}`;
  if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

function stopCaseTimer() {
  if (caseTimerHandle !== null) {
    globalThis.clearInterval?.(caseTimerHandle);
    caseTimerHandle = null;
  }
}

function renderCaseElapsed(reply, active) {
  const badge = $('case-elapsed-timer');
  if (!badge) return;
  const start = new Date(reply?.createdAt ?? 0).getTime();
  if (!Number.isFinite(start) || start <= 0) {
    badge.textContent = '00:00';
    badge.dataset.stopped = 'true';
    return;
  }
  const endRaw = active
    ? Date.now()
    : new Date(reply?.completedAt ?? reply?.clinical?.completedAt ?? reply?.updatedAt ?? Date.now()).getTime();
  const end = Number.isFinite(endRaw) ? endRaw : Date.now();
  badge.textContent = formatCaseElapsed(end - start);
  badge.dataset.stopped = String(!active);
}

function startCaseTimer(reply = selectedCase) {
  stopCaseTimer();
  const badge = $('case-elapsed-timer');
  if (!badge) return;
  if (!reply?.createdAt) {
    badge.textContent = '00:00';
    badge.dataset.stopped = 'true';
    return;
  }
  const active = !TERMINAL_CASE_STATUSES.has(reply.status);
  renderCaseElapsed(reply, active);
  if (!active) return;
  caseTimerHandle = globalThis.setInterval?.(() => renderCaseElapsed(reply, true), 1000) ?? null;
}

async function closeCaseDetail() {
  stopCaseTimer();
  await flushPendingClinicalSaves();
  selected = null;
  selectedCase = null;
  selectedCaseDefinition = null;
  syncCaseRefuseButton();
  setCaseDetailMinimized(false);
  techCompDraft = {};
  techExpandedDetail.clear();
  activeEvalTemplate = '';
  lastAppliedTemplateText = '';
  pendingTemplateKey = '';
  pendingAiFollowUpItems = [];
  if ($('new-dossier-validate-btn')) $('new-dossier-validate-btn').hidden = true;
  if ($('case-detail')) $('case-detail').hidden = true;
  if ($('eval-template-confirm')) $('eval-template-confirm').hidden = true;
  $('case-answers')?.replaceChildren();
  $('cases-panel')?.classList?.remove('has-open-case');
  listCases();
}

async function openCase(id) {
  const switchingCase = selected !== id;
  stopCaseTimer();
  if (selected && selected !== id) {
    await flushPendingClinicalSaves();
  }
  selected = id;
  if (switchingCase) {
    currentAiAnalysis = null;
    currentAiPlanItems = [];
    currentAiCaseId = '';
    selectedCaseDefinition = null;
  }
  techCompDraft = {};
  techExpandedDetail.clear();
  labsDirty = false;
  techCompDirty = false;
  bioDirty = false;
  if (switchingCase) {
    clearCaptureImages('tech');
    clearCaptureImages('pharm');
  }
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
    selectedCaseDefinition = null;
    currentAiAnalysis = null;
    currentAiPlanItems = [];
    currentAiCaseId = '';
    syncCaseRefuseButton();
    stopCaseTimer();
    if ($('new-dossier-validate-btn')) $('new-dossier-validate-btn').hidden = true;
    if ($('case-detail')) $('case-detail').hidden = true;
    $('cases-panel')?.classList?.remove('has-open-case');
    listCases();
    return result('Cette consultation est indisponible.');
  }
  const configLang = dashLang();
  const details = await api(`config?lang=${configLang}`);
  if (selected !== id || !details.ok) return;
  selectedCase = reply;
  syncCaseRefuseButton();
  setCaseDetailMinimized(false);
  if ($('new-dossier-validate-btn')) {
    $('new-dossier-validate-btn').hidden = caseCategory(reply) !== 'nouveau-dossier';
  }
  startCaseTimer(reply);
  pendingAiFollowUpItems = [];
  let definition = details.definition;
  let lang = dashLang();
  if (lang !== configLang) {
    const refreshed = await api(`config?lang=${lang}`);
    if (selected !== id) return;
    if (refreshed.ok) definition = refreshed.definition;
    lang = dashLang();
  }
  selectedCaseDefinition = definition;
  const identity = reply.form?.identity ?? {};
  const clinical = reply.clinical ?? {};
  const patientLabel = [identity.firstName, identity.lastName].filter(Boolean).join(' ')
    || reply.patientName
    || (identity.ramq && typeof formatLiveRamq === 'function' ? formatLiveRamq(identity.ramq) : identity.ramq)
    || 'Dossier';

  text('case-detail-title', patientLabel);
  updateDetailUrgencyBadge(reply.urgency ?? 'non-urgent', reply.status === 'done');

  if ($('case-answers')) {
    renderCaseSummary(reply, definition, lang, caseTranslationCache.get(caseTranslationKey(id, lang)) ?? null);
  }
  renderCaseAddenda(reply, lang);
  if ($('case-state')) $('case-state').value = reply.status;
  setUrgencyGroup('case-urgency-group', reply.urgency ?? 'non-urgent');
  text('case-approach-label', [
    APPROACH_FORM_LABELS[reply.approach] ?? APPROACH_FORM_LABELS.web,
    caseStatusText(reply.status),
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
  syncTechComplementsDetails(reply);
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
  void ensureCaseTranslation(id, lang);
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
    const sourceBadge = $('ai-source-badge');
    sourceBadge.textContent = '';
    sourceBadge.hidden = true;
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
  const hasPlanItems = currentAiPlanItems.length > 0;
  const analysisRefs = Array.isArray(analysis?.references) ? analysis.references : [];
  const hasReferences = analysisRefs.length > 0;
  if ($('ai-plan-details')) $('ai-plan-details').hidden = !hasPlanItems && !hasReferences;
  if ($('ai-plan-card')) $('ai-plan-card').hidden = !hasPlanItems;
  if (!hasPlanItems && $('ai-references-card')) $('ai-references-card').hidden = true;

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
  const images = pharmImages.slice();
  if ($('ai-analyze-btn')) $('ai-analyze-btn').disabled = true;
  if ($('pharmacist-reanalyze-btn')) $('pharmacist-reanalyze-btn').disabled = true;
  text('ai-panel-status', 'Analyse clinique en cours…');

  let reply = null;
  try {
    if (!activeVault) {
      reply = await handoffFetch('pharmacy-ai-analyze', { id: caseId, pharmacistClarification: clarification, ...(images.length ? { images } : {}) });
    }
    if ((!reply || !reply.ok) && typeof fetch === 'function') {
      const resp = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          ...buildZeroPiiCasePayloadForAi(selectedCase, clarification),
          ...(images.length ? { images } : {}),
        }),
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
  const applied = await applyAiExtractedClinical(reply, 'ai-panel-status');
  if (applied && images.length) clearCaptureImages('pharm');
  if (selected !== caseId) return;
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
  renderSettingsStats();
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

function swapClaimCase(value) {
  return String(value).replace(/[A-Za-z]/g, (ch) => (ch <= 'Z' ? ch.toLowerCase() : ch.toUpperCase()));
}

function extractClaimRefInput(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (typeof vaultModules?.extractQrPayload === 'function') {
    const extracted = vaultModules.extractQrPayload(value);
    if (extracted) return extracted;
  }
  if (/^PS(?:Q1|V1):[A-Za-z0-9_-]+$/.test(value)) return value;
  if (/^[a-f0-9]{64}$/.test(value)) return value;
  const fromParams = (rawQuery) => {
    const clean = String(rawQuery ?? '').replace(/^[?#]/, '');
    if (!clean) return '';
    const params = new URLSearchParams(clean);
    const q = (params.get('q') ?? '').trim();
    if (/^PSQ1:[A-Za-z0-9_-]+$/.test(q)) return q;
    const v = (params.get('v') ?? '').trim();
    if (/^PSV1:[A-Za-z0-9_-]+$/.test(v)) return v;
    const r = (params.get('r') ?? '').trim();
    if (/^[a-f0-9]{64}$/.test(r)) return r;
    return '';
  };
  if (value.startsWith('#') || value.startsWith('q=') || value.startsWith('v=') || value.startsWith('r=')) {
    const found = fromParams(value);
    if (found) return found;
  }
  try {
    const parsed = new URL(value);
    const found = fromParams(parsed.hash) || fromParams(parsed.search);
    if (found) return found;
  } catch { /* ignore non-URL */ }
  const directToken = value.match(/(?:^|[^A-Za-z0-9_-])(PS(?:Q1|V1))(?::|%3[Aa])([A-Za-z0-9_-]{16,})(?=$|[\s&#])/);
  if (directToken) return `${directToken[1]}:${directToken[2]}`;
  const capsToken = value.match(/(?:^|[^A-Za-z0-9_-])(ps(?:q1|v1))(?::|%3[Aa])([A-Za-z0-9_-]{16,})(?=$|[\s&#])/);
  if (capsToken) return `${capsToken[1].toUpperCase()}:${swapClaimCase(capsToken[2])}`;
  const relayMatch = value.match(/(?:^|[^A-Za-z0-9_-])(?:r|case|R|CASE)=([a-fA-F0-9]{64})(?=$|[\s&#])/);
  if (relayMatch) return relayMatch[1].toLowerCase();
  if (/^[A-F0-9]{64}$/.test(value)) return value.toLowerCase();
  return '';
}

function isPinQrInput(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  if (/^PSQ1:/.test(raw)) return true;
  return extractClaimRefInput(raw).startsWith('PSQ1:');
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

function downloadBackupFile(jsonText, fileName) {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body?.append?.(anchor);
  anchor.click?.();
  anchor.remove?.();
  globalThis.setTimeout?.(() => URL.revokeObjectURL(url), 10_000);
}

function formatBackupSummaryText(summary) {
  const h = summary?.header ?? {};
  const casesCount = h.counts?.cases ?? summary?.state?.cases?.length ?? 0;
  const followUpsCount = h.counts?.followUps ?? summary?.state?.followUps?.length ?? 0;
  const formatLabel = h.version === 2 ? 'Format coffre v2' : 'Format portable v1';
  return `Sauvegarde vérifiée (SHA-256 · ${formatLabel}) · ${h.pharmacy?.name ?? 'Pharmacie'} · ${casesCount} consultation(s) · ${followUpsCount} suivi(s) · Créée le ${compactWhen(h.exportedAt)}`;
}

async function ensureCheckpointStore() {
  const mods = await loadVaultModules();
  if (!checkpointStore && mods?.LocalCheckpointStore) {
    checkpointStore = new mods.LocalCheckpointStore();
  }
  return checkpointStore;
}

function currentBackupPrefs() {
  if (!activeVault?.meta?.vaultId || !vaultModules?.readBackupPrefs) {
    return { schedule: 'daily', maxFiles: 30, checkpointsMax: 15, remindAfterDays: 7, lastAutoBackupAt: null, lastManualExportAt: null, lastCheckpointAt: null, lastAutoError: null };
  }
  return vaultModules.readBackupPrefs(activeVault.meta.vaultId);
}

function saveBackupPrefs(patch) {
  if (!activeVault?.meta?.vaultId || !vaultModules?.writeBackupPrefs) return currentBackupPrefs();
  return vaultModules.writeBackupPrefs(activeVault.meta.vaultId, patch);
}

function backupIntervalMs(schedule) {
  if (schedule === 'hourly') return 3600_000;
  if (schedule === 'daily') return 86_400_000;
  return 0;
}

const BACKUP_REASON_LABELS = {
  auto: 'Automatique',
  'on-change': 'Auto (modification)',
  'on-lock': 'Auto (verrouillage)',
  'pre-restore': 'Avant restauration',
  manual: 'Manuel',
};

async function renderVaultBackupUi() {
  if (!activeVault || activeVault.locked || !vaultModules) return;
  const prefs = currentBackupPrefs();
  if ($('vault-backup-schedule')) $('vault-backup-schedule').value = prefs.schedule;
  if ($('vault-backup-retention')) $('vault-backup-retention').value = String(prefs.maxFiles);
  if ($('vault-backup-remind-days')) $('vault-backup-remind-days').value = String(prefs.remindAfterDays);
  if ($('vault-migrate-browser')) $('vault-migrate-browser').hidden = activeVault.adapter?.kind === 'browser';
  if ($('vault-migrate-folder')) $('vault-migrate-folder').disabled = !vaultModules.hasDirectoryPickerSupport?.();
  if ($('vault-backup-pick-dir')) $('vault-backup-pick-dir').disabled = !vaultModules.hasDirectoryPickerSupport?.();

  let folderPerm = null;
  if (backupDirAdapter) {
    folderPerm = await backupDirAdapter.checkPermission({ prompt: false }).catch(() => 'prompt');
  }
  if ($('vault-backup-reconnect-dir')) {
    $('vault-backup-reconnect-dir').hidden = !backupDirAdapter || folderPerm === 'granted';
  }
  if ($('vault-backup-clear-dir')) {
    $('vault-backup-clear-dir').hidden = !backupDirAdapter;
  }

  const fmtStamp = (ts) => (ts ? compactWhen(new Date(ts).toISOString()) : 'aucune');
  const folderStatus = !backupDirAdapter
    ? 'Aucun dossier automatique configuré'
    : (folderPerm === 'granted' ? `Dossier auto : ${backupDirAdapter.label}` : `Dossier à réautoriser : ${backupDirAdapter.label}`);
  text('vault-backup-health', `${folderStatus} · Dernière auto : ${fmtStamp(prefs.lastAutoBackupAt)} · Dernier fichier téléchargé : ${fmtStamp(prefs.lastManualExportAt)}`);

  const store = await ensureCheckpointStore();
  const checkpoints = store ? await store.listCheckpoints(activeVault.meta.vaultId).catch(() => []) : [];
  text('vault-checkpoints-status', `${checkpoints.length} point(s) de reprise chiffré(s) conservé(s) dans ce navigateur (dernier : ${fmtStamp(prefs.lastCheckpointAt)}).`);

  const cpWrap = $('vault-checkpoints-wrap');
  const cpList = $('vault-checkpoints-list');
  if (cpWrap && cpList) {
    cpList.replaceChildren();
    cpWrap.hidden = checkpoints.length === 0;
    for (const cp of checkpoints.slice(0, 8)) {
      const row = el('div', 'vault-backup-item');
      const metaBox = el('div', 'vault-backup-item-meta');
      const label = BACKUP_REASON_LABELS[cp.reason] ?? 'Point de reprise';
      metaBox.append(
        el('strong', '', `${label} · ${compactWhen(cp.exportedAt)}`),
        el('span', '', `${cp.counts?.cases ?? 0} consultation(s) · ${cp.counts?.followUps ?? 0} suivi(s) · Rév. ${cp.revision ?? 0}`),
      );
      const btn = el('button', 'secondary small-button', 'Prévisualiser');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        void loadBackupTextForPreview(JSON.stringify(cp.backup), '', 'Point de reprise sélectionné.');
      });
      row.append(metaBox, btn);
      cpList.append(row);
    }
  }

  const fbWrap = $('vault-folder-backups-wrap');
  const fbList = $('vault-folder-backups-list');
  if (fbWrap && fbList) {
    fbList.replaceChildren();
    if (backupDirAdapter && folderPerm === 'granted') {
      const files = await backupDirAdapter.listBackupFiles().catch(() => []);
      fbWrap.hidden = files.length === 0;
      for (const fileInfo of files.slice(0, 8)) {
        const row = el('div', 'vault-backup-item');
        const metaBox = el('div', 'vault-backup-item-meta');
        const when = fileInfo.lastModified ? compactWhen(new Date(fileInfo.lastModified).toISOString()) : '—';
        metaBox.append(el('strong', '', fileInfo.name), el('span', '', `Modifié le ${when}`));
        const btn = el('button', 'secondary small-button', 'Prévisualiser');
        btn.type = 'button';
        btn.addEventListener('click', async () => {
          try {
            const obj = await backupDirAdapter.readBackupFile(fileInfo.name);
            if (!obj) return text('vault-settings-message', 'Fichier introuvable.');
            await loadBackupTextForPreview(JSON.stringify(obj), '', `Sauvegarde ${fileInfo.name} prête à restaurer.`);
          } catch {
            text('vault-settings-message', 'Impossible de lire cette sauvegarde du dossier.');
          }
        });
        row.append(metaBox, btn);
        fbList.append(row);
      }
    } else {
      fbWrap.hidden = true;
    }
  }

  const reminderEl = $('vault-backup-reminder');
  if (reminderEl) {
    const remindDays = prefs.remindAfterDays ?? 7;
    const lastExternal = Math.max(prefs.lastAutoBackupAt ?? 0, prefs.lastManualExportAt ?? 0);
    const createdMs = activeVault.meta?.createdAt ? Date.parse(activeVault.meta.createdAt) : 0;
    const overdueExternal = remindDays > 0 && activeVault.cases.size > 0 && (
      (lastExternal > 0 && (Date.now() - lastExternal) >= remindDays * 86_400_000)
      || (!lastExternal && createdMs > 0 && (Date.now() - createdMs) >= remindDays * 86_400_000)
    );
    const needsPerm = Boolean(backupDirAdapter && folderPerm && folderPerm !== 'granted' && activeVault.cases.size > 0);
    const shouldShow = !backupReminderDismissed && (overdueExternal || needsPerm);
    reminderEl.hidden = !shouldShow;
    if (shouldShow) {
      text('vault-backup-reminder-text', needsPerm
        ? `Le dossier de sauvegarde automatique (${backupDirAdapter.label}) demande une réautorisation pour enregistrer vos copies chiffrées.`
        : (lastExternal
          ? `Aucune sauvegarde externe depuis le ${compactWhen(new Date(lastExternal).toISOString())}. Gardez une copie récente sur votre ordinateur ou OneDrive.`
          : 'Pensez à sauvegarder votre coffre chiffré : aucune copie externe n’a encore été enregistrée pour ces consultations.'));
    }
  }
}

async function loadBackupTextForPreview(fileText, pass = '', okMessage = '') {
  if (!activeVault) return false;
  try {
    const summary = await activeVault.previewBackup(fileText, pass);
    pendingRestore = { fileText, pass };
    if ($('vault-restore-summary')) {
      $('vault-restore-summary').textContent = formatBackupSummaryText(summary);
      $('vault-restore-summary').hidden = false;
    }
    if ($('vault-restore-confirm')) $('vault-restore-confirm').hidden = false;
    text('vault-settings-message', okMessage);
    return true;
  } catch {
    pendingRestore = null;
    if ($('vault-restore-confirm')) $('vault-restore-confirm').hidden = true;
    if ($('vault-restore-summary')) $('vault-restore-summary').hidden = true;
    text('vault-settings-message', 'Sauvegarde invalide ou phrase secrète incorrecte.');
    return false;
  }
}

async function runAutoBackup({ reason = 'auto', writeFolder = true, writeCheckpoint = true, interactive = false } = {}) {
  if (!activeVault || activeVault.locked || !vaultModules) return { ok: false };
  const prefs = currentBackupPrefs();
  const { backup, fileName } = await activeVault.exportQuickBackup();
  const now = Date.now();
  const patch = {};
  if (writeCheckpoint) {
    const store = await ensureCheckpointStore();
    if (store) {
      await store.saveCheckpoint(activeVault.meta.vaultId, backup, {
        reason,
        maxCheckpoints: prefs.checkpointsMax,
      });
      patch.lastCheckpointAt = now;
    }
  }
  let folderWritten = false;
  let permissionNeeded = false;
  if (writeFolder && backupDirAdapter) {
    const perm = await backupDirAdapter.checkPermission({ prompt: interactive }).catch(() => 'denied');
    if (perm === 'granted') {
      const autoName = fileName.replace('pharmasoins-sauvegarde-', 'pharmasoins-auto-');
      await backupDirAdapter.writeBackupFile(autoName, backup);
      await backupDirAdapter.pruneBackups(prefs.maxFiles);
      patch.lastAutoBackupAt = now;
      patch.lastAutoError = null;
      folderWritten = true;
    } else {
      patch.lastAutoError = 'permission-needed';
      permissionNeeded = true;
    }
  }
  saveBackupPrefs(patch);
  await renderVaultBackupUi();
  return { ok: true, folderWritten, permissionNeeded, fileName };
}

async function maybeRunScheduledBackup() {
  if (!activeVault || activeVault.locked) return;
  const prefs = currentBackupPrefs();
  const interval = backupIntervalMs(prefs.schedule);
  if (!interval) return;
  const last = prefs.lastAutoBackupAt ?? 0;
  if ((Date.now() - last) < interval) return;
  await runAutoBackup({ reason: 'auto', writeFolder: Boolean(backupDirAdapter), writeCheckpoint: true, interactive: false }).catch(() => null);
}

function handleVaultMutation() {
  if (!activeVault || activeVault.locked) return;
  if (backupDebounceTimer) globalThis.clearTimeout?.(backupDebounceTimer);
  const prefs = currentBackupPrefs();
  if (prefs.schedule === 'on-change') {
    backupDebounceTimer = globalThis.setTimeout?.(() => {
      backupDebounceTimer = null;
      void runAutoBackup({ reason: 'on-change', writeFolder: Boolean(backupDirAdapter), writeCheckpoint: true, interactive: false });
    }, 25_000);
    return;
  }
  const sinceCp = Date.now() - (prefs.lastCheckpointAt ?? 0);
  if (sinceCp >= 10 * 60_000) {
    backupDebounceTimer = globalThis.setTimeout?.(() => {
      backupDebounceTimer = null;
      void runAutoBackup({ reason: 'auto', writeFolder: false, writeCheckpoint: true, interactive: false });
    }, 5_000);
  }
}

async function initBackupSubsystem() {
  if (!activeVault || activeVault.locked) return;
  const mods = await loadVaultModules();
  backupReminderDismissed = false;
  await ensureCheckpointStore();
  const savedBackupHandle = await mods.loadSavedDirectoryHandle?.('backup').catch(() => null);
  backupDirAdapter = savedBackupHandle && mods.BackupDirectoryAdapter
    ? new mods.BackupDirectoryAdapter(savedBackupHandle)
    : null;
  await renderVaultBackupUi();
  if (backupScheduleTimer) globalThis.clearInterval?.(backupScheduleTimer);
  backupScheduleTimer = globalThis.setInterval?.(() => {
    void maybeRunScheduledBackup();
  }, 5 * 60_000);
  globalThis.setTimeout?.(() => {
    void maybeRunScheduledBackup();
  }, 3_000);
}

function stopBackupSubsystem() {
  if (backupScheduleTimer) {
    globalThis.clearInterval?.(backupScheduleTimer);
    backupScheduleTimer = null;
  }
  if (backupDebounceTimer) {
    globalThis.clearTimeout?.(backupDebounceTimer);
    backupDebounceTimer = null;
  }
  backupDirAdapter = null;
  if ($('vault-backup-reminder')) $('vault-backup-reminder').hidden = true;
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
    drawHandoff(canvas, matrix, { withLogo: false });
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
  if (canvas) drawHandoff(canvas, vaultModules.qrMatrixAuto(url).rows, { withLogo: false });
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

async function loadQrModules() {
  if (!qrModulesLoader) {
    qrModulesLoader = import('/relay/v1/qr.js')
      .catch(() => null)
      .then((mod) => {
        if (typeof mod?.qrMatrixAuto === 'function') return mod;
        return import('/qr.mjs').catch(() => null);
      });
  }
  return await qrModulesLoader;
}

async function loadQrMatrixAuto() {
  if (vaultModules?.qrMatrixAuto) return vaultModules.qrMatrixAuto;
  const mod = await loadQrModules();
  return typeof mod?.qrMatrixAuto === 'function' ? mod.qrMatrixAuto : null;
}

async function loadQrMatrixH() {
  if (typeof vaultModules?.qrMatrixH === 'function') return vaultModules.qrMatrixH;
  const mod = await loadQrModules();
  if (typeof mod?.qrMatrixH === 'function') return mod.qrMatrixH;
  return typeof mod?.qrMatrixAuto === 'function' ? mod.qrMatrixAuto : null;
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
    header.append(el('p', 'qr-sheet-brand', 'Pharmasoins'));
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
  if (patientQrFormat === 'receipt') copy.append(el('p', 'qr-sheet-brand', 'Pharmasoins'));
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

function updateDirectLinkUi() {
  const isSms = directLinkChannel === 'sms';
  const smsBtn = $('direct-link-tab-sms');
  const emailBtn = $('direct-link-tab-email');
  if (smsBtn) {
    smsBtn.setAttribute('aria-checked', String(isSms));
    smsBtn.classList?.toggle('is-selected', isSms);
  }
  if (emailBtn) {
    emailBtn.setAttribute('aria-checked', String(!isSms));
    emailBtn.classList?.toggle('is-selected', !isSms);
  }
  const input = $('direct-link-dest');
  if (input) {
    input.type = isSms ? 'tel' : 'email';
    input.inputMode = isSms ? 'tel' : 'email';
    input.placeholder = isSms ? '514-555-0199' : 'patient@exemple.ca';
    input.setAttribute('aria-label', isSms ? 'Numéro de cellulaire du patient' : 'Adresse courriel du patient');
  }
  const sendBtn = $('direct-link-send-btn');
  if (sendBtn) {
    sendBtn.textContent = isSms ? 'Envoyer par SMS' : 'Envoyer par courriel';
    sendBtn.disabled = directLinkBusy || Boolean(activeVault);
  }
  if (activeVault) {
    text('direct-link-channel-status', 'Coffre local : utilisez Copier / SMS / Courriel ci-dessous');
    return;
  }
  const cap = directLinkCapabilities;
  if (!cap?.ok) {
    text('direct-link-channel-status', 'SMS Telnyx · Courriel Resend');
    return;
  }
  const channelCap = isSms ? cap.sms : cap.email;
  const providerLabel = isSms ? 'SMS Telnyx' : 'Courriel Resend';
  if (channelCap?.mode === 'live') {
    text('direct-link-channel-status', `${providerLabel} prêt`);
  } else if (channelCap?.mode === 'simulated') {
    text('direct-link-channel-status', `${providerLabel} · Mode simulation local`);
  } else {
    text('direct-link-channel-status', `${providerLabel} non configuré — utilisez Copier / SMS / Courriel`);
  }
}

function setDirectLinkChannel(channel, { clearInput = false } = {}) {
  directLinkChannel = channel === 'email' ? 'email' : 'sms';
  if (clearInput && $('direct-link-dest')) $('direct-link-dest').value = '';
  text('direct-link-status', '');
  updateDirectLinkUi();
}

async function refreshDirectLinkStatus() {
  if (activeVault) {
    directLinkCapabilities = null;
    updateDirectLinkUi();
    return;
  }
  try {
    const reply = await api('pharmacy-direct-link-status');
    directLinkCapabilities = reply?.ok ? reply : null;
  } catch {
    directLinkCapabilities = null;
  }
  updateDirectLinkUi();
}

async function sendDirectLink() {
  if (directLinkBusy) return;
  if (activeVault) {
    text('direct-link-status', 'Envoi serveur indisponible en coffre local — utilisez Copier / SMS / Courriel ci-dessous.');
    return;
  }
  const raw = ($('direct-link-dest')?.value ?? '').trim();
  const isSms = directLinkChannel === 'sms';
  if (isSms) {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 11) {
      text('direct-link-status', 'Entrez un numéro à 10 chiffres valide (ex. 514-555-0199).');
      $('direct-link-dest')?.focus?.();
      return;
    }
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw)) {
    text('direct-link-status', 'Entrez une adresse courriel valide.');
    $('direct-link-dest')?.focus?.();
    return;
  }

  directLinkBusy = true;
  updateDirectLinkUi();
  text('direct-link-status', isSms ? 'Envoi du SMS en cours…' : 'Envoi du courriel en cours…');
  try {
    const locale = $('direct-link-lang')?.value === 'en' ? 'en' : 'fr';
    const reply = await api('pharmacy-send-direct-link', {
      channel: directLinkChannel,
      destination: raw,
      locale,
      origin: location.origin,
    });
    if (reply?.ok) {
      if ($('direct-link-dest')) $('direct-link-dest').value = '';
      const simNote = reply.simulated ? ' (mode simulation local)' : '';
      text('direct-link-status', isSms
        ? `Lien direct envoyé par SMS${simNote} : ${reply.url}`
        : `Lien direct envoyé par courriel${simNote} : ${reply.url}`);
      text('patient-qr-message', isSms ? 'SMS envoyé.' : 'Courriel envoyé.');
      return;
    }
    const code = reply?.code ?? '';
    if (code === 'recipient-rate-limited' || code === 'pharmacy-rate-limited') {
      const wait = reply?.retryAfterSec ? ` (${reply.retryAfterSec} s)` : '';
      text('direct-link-status', `Limite d’envoi atteinte — veuillez patienter${wait} avant un nouvel envoi.`);
    } else if (code === 'sms-unavailable' || code === 'email-unavailable') {
      text('direct-link-status', 'Service non configuré — utilisez les boutons Copier / SMS / Courriel ci-dessous.');
    } else if (code === 'phone-invalid') {
      text('direct-link-status', 'Numéro de téléphone invalide.');
    } else if (code === 'email-invalid') {
      text('direct-link-status', 'Adresse courriel invalide.');
    } else {
      text('direct-link-status', 'Impossible d’envoyer le lien direct pour le moment.');
    }
  } finally {
    directLinkBusy = false;
    updateDirectLinkUi();
  }
}

async function openPatientQrDialog({ focusDirectLink = false } = {}) {
  const { pharmacyName, phone, hostPath, fullUrl } = patientQrPharmacyMeta();
  text('patient-qr-pharmacy-name', pharmacyName);
  text('patient-qr-pharmacy-phone', phone);
  text('patient-qr-url-caption', hostPath);
  const link = $('patient-qr-link');
  if (link) {
    link.href = fullUrl;
    link.textContent = fullUrl;
  }
  const matrixFn = await loadQrMatrixH();
  const canvas = $('patient-qr-canvas');
  if (matrixFn && canvas && typeof drawHandoff === 'function') {
    const qr = matrixFn(fullUrl);
    drawHandoff(canvas, qr.rows, { withLogo: qr.ecl !== 'L' });
  }
  applyPatientQrFormat(patientQrFormat);
  text('patient-qr-message', '');
  text('direct-link-status', '');
  updateDirectLinkUi();
  void refreshDirectLinkStatus();
  showModal($('patient-qr-dialog'), true);
  if (focusDirectLink) $('direct-link-dest')?.focus?.({ preventScroll: true });
}

const QR_STUDIO_TEMPLATES = [
  { id: 'poster-full', fr: 'Affiche complète', en: 'Full poster' },
  { id: 'counter-stand', fr: 'Chevalet comptoir', en: 'Counter stand' },
  { id: 'bilingual-poster', fr: 'Affiche bilingue', en: 'Bilingual poster' },
  { id: 'label', fr: 'Étiquette', en: 'Label' },
  { id: 'receipt', fr: 'Reçu', en: 'Receipt' },
];

function qrStudioCopy(template) {
  const en = dashLang() === 'en';
  const { pharmacyName, phone, hostPath } = patientQrPharmacyMeta();
  const common = {
    pharmacyName,
    phone,
    url: hostPath,
    emergency: en ? 'Emergency: 911 · Info-Santé: 811, option 1' : 'Urgence : 911 · Info-Santé : 811, option 1',
  };
  if (template === 'counter-stand') {
    return {
      ...common,
      title: en ? 'Book your consultation online' : 'Prenez votre consultation en ligne',
      lines: en
        ? ['Scan the QR code with your phone camera.', 'Fill the secure form before your visit.', 'Show your name or code at the counter.']
        : ['Scannez le code QR avec l’appareil photo de votre téléphone.', 'Remplissez le formulaire sécurisé avant votre visite.', 'Présentez votre nom ou votre code au comptoir.'],
    };
  }
  if (template === 'bilingual-poster') {
    return {
      ...common,
      title: 'Consultation en ligne · Online consultation',
      lines: [
        'Scannez pour remplir le formulaire sécurisé · Scan to fill the secure form',
        'Présentez votre code au comptoir · Show your code at the counter',
        common.emergency,
      ],
    };
  }
  if (template === 'label') {
    return {
      ...common,
      title: en ? 'Online consultation' : 'Consultation en ligne',
      lines: [common.url],
    };
  }
  if (template === 'receipt') {
    return {
      ...common,
      title: en ? 'Patient form receipt' : 'Reçu — formulaire patient',
      lines: [
        en ? 'Scan to access the secure form.' : 'Scannez pour accéder au formulaire sécurisé.',
        common.emergency,
      ],
    };
  }
  return {
    ...common,
    title: en ? 'Fill your consultation form online' : 'Remplissez votre formulaire de consultation en ligne',
    lines: en
      ? ['Open your phone camera and scan this QR code.', 'Complete the secure form at your own pace.', 'Your request is sent directly to your pharmacy.']
      : ['Ouvrez l’appareil photo de votre téléphone et scannez ce code QR.', 'Remplissez le formulaire sécurisé à votre rythme.', 'Votre demande est transmise directement à votre pharmacie.'],
  };
}

function formatStatsDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const minutes = Math.round(ms / 60000);
  if (!Number.isFinite(minutes)) return '—';
  return `${Math.max(0, minutes)} min`;
}

function renderSettingsStats() {
  const openCases = allCases.filter((item) => !closed.has(item.status));
  const doneCases = allCases.filter((item) => item.status === 'done' || item.status === 'completed');
  const urgentCases = allCases.filter((item) => item.urgency === 'urgent' && !closed.has(item.status));
  const pendingFollowUps = allFollowUps.filter((item) => item.status === 'pending');
  text('stat-cases-open', String(openCases.length));
  text('stat-cases-done', String(doneCases.length));
  text('stat-cases-urgent', String(urgentCases.length));
  text('stat-followups-count', String(pendingFollowUps.length));

  const durations = allCases.map((item) => {
    const start = new Date(item?.createdAt ?? 0).getTime();
    if (!Number.isFinite(start) || start <= 0) return null;
    const endRaw = item?.completedAt ?? item?.clinical?.completedAt ?? item?.updatedAt;
    const end = new Date(endRaw ?? 0).getTime();
    if (!Number.isFinite(end) || end < start) return null;
    return end - start;
  }).filter((value) => value !== null);
  const average = durations.length
    ? durations.reduce((sum, value) => sum + value, 0) / durations.length
    : NaN;
  text('stat-avg-duration', durations.length ? formatStatsDuration(average) : '—');

  const breakdown = $('stat-categories-breakdown');
  if (breakdown) {
    const counts = { consultation: 0, 'nouveau-dossier': 0, voyage: 0, cou: 0 };
    for (const item of allCases) {
      const category = caseCategory(item);
      if (Object.hasOwn(counts, category)) counts[category] += 1;
    }
    breakdown.replaceChildren();
    for (const [key, label] of [
      ['consultation', 'Consultation'],
      ['nouveau-dossier', 'Nouveau dossier'],
      ['voyage', 'Santé voyage'],
      ['cou', 'COU'],
    ]) {
      const row = el('li', 'stat-category-row');
      row.append(el('span', 'stat-category-label', `${label} : `), el('strong', 'stat-category-count', String(counts[key])));
      breakdown.append(row);
    }
  }
}

function setQrStudioTemplate(template) {
  qrStudioTemplate = QR_STUDIO_TEMPLATES.some((item) => item.id === template) ? template : 'poster-full';
  for (const button of document.querySelectorAll?.('#settings-qr-studio button[data-qr-template]') ?? []) {
    const active = button.dataset.qrTemplate === qrStudioTemplate;
    button.setAttribute?.('aria-pressed', String(active));
    button.setAttribute?.('aria-checked', String(active));
    button.classList?.toggle?.('is-selected', active);
  }
  if ($('settings-qr-sheet')) $('settings-qr-sheet').dataset.qrTemplate = qrStudioTemplate;
  void renderSettingsQrStudio();
}

async function renderSettingsQrStudio() {
  const studio = $('settings-qr-studio');
  if (!studio) return;
  const en = dashLang() === 'en';
  const qrMsgId = $('settings-qr-message') ? 'settings-qr-message' : 'settings-qr-studio-message';
  let canvas = $('settings-qr-canvas') || $('settings-qr-preview');
  if (!canvas) {
    const toolbar = el('div', 'qr-studio-toolbar');
    for (const template of QR_STUDIO_TEMPLATES) {
      const button = el('button', 'chip qr-studio-template-btn', en ? template.en : template.fr);
      button.type = 'button';
      button.dataset.qrTemplate = template.id;
      button.setAttribute('aria-pressed', String(template.id === qrStudioTemplate));
      button.setAttribute('aria-checked', String(template.id === qrStudioTemplate));
      toolbar.append(button);
    }
    canvas = document.createElement('canvas');
    canvas.id = 'settings-qr-canvas';
    canvas.className = 'handoff-qr qr-studio-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', en ? 'Patient form QR code' : 'Code QR du formulaire patient');
    const status = el('p', 'status small', '');
    status.id = qrMsgId;
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const actions = el('div', 'actions qr-studio-actions');
    for (const [id, label] of [
      ['settings-qr-print', en ? 'Print' : 'Imprimer'],
      ['settings-qr-download', en ? 'Download PNG' : 'Télécharger PNG'],
      ['settings-qr-copy', en ? 'Copy link' : 'Copier le lien'],
    ]) {
      if ($(id)) continue;
      const button = el('button', 'secondary compact-btn', label);
      button.type = 'button';
      button.id = id;
      actions.append(button);
    }
    studio.append(toolbar, canvas, actions, status);
  }
  for (const button of document.querySelectorAll?.('#settings-qr-studio button[data-qr-template]') ?? []) {
    const active = button.dataset.qrTemplate === qrStudioTemplate;
    button.setAttribute?.('aria-pressed', String(active));
    button.setAttribute?.('aria-checked', String(active));
    button.classList?.toggle?.('is-selected', active);
    if (button.dataset.qrStudioBound) continue;
    button.dataset.qrStudioBound = '1';
    button.addEventListener('click', () => setQrStudioTemplate(button.dataset.qrTemplate));
  }
  if ($('settings-qr-print') && !$('settings-qr-print').dataset.qrStudioBound) {
    $('settings-qr-print').dataset.qrStudioBound = '1';
    $('settings-qr-print').addEventListener('click', printSettingsQrStudio);
  }
  if ($('settings-qr-download') && !$('settings-qr-download').dataset.qrStudioBound) {
    $('settings-qr-download').dataset.qrStudioBound = '1';
    $('settings-qr-download').addEventListener('click', () => {
      downloadQrPng($('settings-qr-canvas') || $('settings-qr-preview'), `pharmasoins-qr-${qrStudioTemplate}.png`);
      text(qrMsgId, en ? 'QR code downloaded.' : 'Code QR téléchargé.');
    });
  }
  if ($('settings-qr-copy') && !$('settings-qr-copy').dataset.qrStudioBound) {
    $('settings-qr-copy').dataset.qrStudioBound = '1';
    $('settings-qr-copy').addEventListener('click', () => {
      void copyText(patientQrUrl(), qrMsgId, en ? 'Patient link copied.' : 'Lien patient copié.');
    });
  }
  const copy = qrStudioCopy(qrStudioTemplate);
  if ($('settings-qr-sheet')) $('settings-qr-sheet').dataset.qrTemplate = qrStudioTemplate;
  if ($('settings-qr-headline')) $('settings-qr-headline').textContent = copy.title;
  if ($('settings-qr-steps')) {
    const stepsList = $('settings-qr-steps');
    stepsList.replaceChildren();
    for (const line of copy.lines) {
      const li = document.createElement('li');
      li.textContent = line;
      stepsList.append(li);
    }
  }
  if ($('settings-qr-url')) $('settings-qr-url').textContent = copy.url;
  const matrixFn = await loadQrMatrixH();
  if (matrixFn && canvas && typeof drawHandoff === 'function') {
    const qr = matrixFn(patientQrUrl());
    drawHandoff(canvas, qr.rows, { withLogo: qr.ecl !== 'L' });
  }
  const label = $('settings-qr-studio-template-label');
  if (label) {
    const template = QR_STUDIO_TEMPLATES.find((item) => item.id === qrStudioTemplate);
    label.textContent = template ? (en ? template.en : template.fr) : '';
  }
}

function printSettingsQrStudio() {
  const en = dashLang() === 'en';
  const qrMsgId = $('settings-qr-message') ? 'settings-qr-message' : 'settings-qr-studio-message';
  const canvas = $('settings-qr-canvas') || $('settings-qr-preview');
  const dataUrl = typeof canvas?.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
  if (!dataUrl) {
    text(qrMsgId, en ? 'QR code unavailable.' : 'Code QR indisponible.');
    return;
  }
  const copy = qrStudioCopy(qrStudioTemplate);
  const sheet = document.createElement('div');
  sheet.setAttribute('style', 'position:fixed;inset:0;z-index:2147483647;background:#fff;color:#111;padding:32px;display:flex;flex-direction:column;align-items:center;gap:14px;font-family:system-ui,sans-serif;text-align:center;');
  const brand = document.createElement('p');
  brand.setAttribute('style', 'margin:0;font-weight:700;letter-spacing:.08em;text-transform:uppercase;');
  brand.textContent = 'Pharmasoins';
  const pharmacy = document.createElement('p');
  pharmacy.setAttribute('style', 'margin:0;font-size:1.1rem;font-weight:600;');
  pharmacy.textContent = copy.pharmacyName;
  const title = document.createElement('h1');
  title.setAttribute('style', `margin:6px 0 0;font-size:${qrStudioTemplate === 'label' || qrStudioTemplate === 'receipt' ? '1.2rem' : '1.9rem'};`);
  title.textContent = copy.title;
  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = en ? 'Patient form QR code' : 'Code QR du formulaire patient';
  const size = qrStudioTemplate === 'label' ? '150px' : qrStudioTemplate === 'receipt' ? '200px' : '320px';
  img.setAttribute('style', `width:${size};height:${size};object-fit:contain;`);
  sheet.append(brand, pharmacy, title, img);
  for (const line of copy.lines) {
    const p = document.createElement('p');
    p.setAttribute('style', 'margin:0;font-size:.95rem;max-width:520px;');
    p.textContent = line;
    sheet.append(p);
  }
  if (copy.phone) {
    const phone = document.createElement('p');
    phone.setAttribute('style', 'margin:0;font-weight:600;');
    phone.textContent = copy.phone;
    sheet.append(phone);
  }
  const url = document.createElement('p');
  url.setAttribute('style', 'margin:0;font-size:.8rem;color:#555;word-break:break-all;');
  url.textContent = copy.url;
  sheet.append(url);
  document.body?.append?.(sheet);
  const cleanup = () => {
    sheet.remove?.();
    globalThis.removeEventListener?.('afterprint', cleanup);
  };
  globalThis.addEventListener?.('afterprint', cleanup);
  globalThis.setTimeout?.(cleanup, 60_000);
  globalThis.print?.();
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
    const [adapters, engine, qr, crypto] = await Promise.all([
      import('/vault-adapters.js'),
      import('/pharmacy-vault.js'),
      import('/relay/v1/qr.js'),
      import('/relay/v1/vault-crypto.js'),
    ]);
    vaultModules = { ...adapters, ...engine, ...qr, ...crypto };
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
  if ($('vault-gate-restore-panel')) $('vault-gate-restore-panel').hidden = true;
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
  stopCaseTimer();
  showModal($('claim-dialog'), false);
  showModal($('settings-qr-dialog'), false);
  showModal($('patient-link-dialog'), false);
  currentAiAnalysis = null;
  currentAiPlanItems = [];
  currentAiCaseId = '';
  currentAiRequestSeq += 1;
  vaccController?.reset?.();
  const prevAdapter = activeVault?.adapter ?? selectedAdapter;
  stopBackupSubsystem();
  activeVault = null;
  currentKioskToken = null;
  pendingRestore = null;
  allCases = [];
  allFollowUps = [];
  selected = null;
  selectedCase = null;
  selectedCaseDefinition = null;
  pendingAiFollowUpItems = [];
  pendingQuickAiItems = [];
  setCaseDetailMinimized(false);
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
    hasDirectoryPickerSupport, loadSavedDirectoryHandle, saveDirectoryHandle, inspectAndOpenBackup,
  } = mods;

  const refreshGateCheckpoints = async () => {
    const wrap = $('vault-gate-checkpoints-wrap');
    const list = $('vault-gate-checkpoints-list');
    if (!wrap || !list) return;
    const store = await ensureCheckpointStore();
    const all = store ? await store.listCheckpoints().catch(() => []) : [];
    list.replaceChildren();
    wrap.hidden = all.length === 0;
    for (const cp of all.slice(0, 6)) {
      const row = el('div', 'vault-backup-item');
      const metaBox = el('div', 'vault-backup-item-meta');
      metaBox.append(
        el('strong', '', `${cp.backup?.pharmacy?.name ?? 'Pharmacie'} · ${compactWhen(cp.exportedAt)}`),
        el('span', '', `${BACKUP_REASON_LABELS[cp.reason] ?? 'Point de reprise'} · ${cp.counts?.cases ?? 0} consultation(s) · ${cp.counts?.followUps ?? 0} suivi(s)`),
      );
      const btn = el('button', 'secondary small-button', 'Sélectionner');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        pendingGateRestore = { fileText: JSON.stringify(cp.backup), secret: '' };
        if ($('vault-gate-restore-confirm')) $('vault-gate-restore-confirm').hidden = true;
        if ($('vault-gate-restore-summary')) {
          $('vault-gate-restore-summary').textContent = 'Point de reprise sélectionné. Entrez votre phrase secrète (ou clé PS-…) puis cliquez sur « Vérifier la sauvegarde ».';
          $('vault-gate-restore-summary').hidden = false;
        }
        $('vault-gate-restore-secret')?.focus?.();
      });
      row.append(metaBox, btn);
      list.append(row);
    }
  };

  if (!vaultGateBound) {
    vaultGateBound = true;
    if (!hasDirectoryPickerSupport() && $('vault-pick-dir')) {
      $('vault-pick-dir').disabled = true;
      text('vault-gate-message', 'Pour connecter un dossier partagé directement sans serveur, utilisez Chrome ou Edge. En alternative, utilisez le mode navigateur local ou le serveur local LAN.');
    }
    const folderTargetOpt = $('vault-gate-restore-target')?.querySelector('option[value="folder"]');
    if (folderTargetOpt && !hasDirectoryPickerSupport()) folderTargetOpt.disabled = true;

    $('vault-gate-restore-open')?.addEventListener('click', () => {
      pendingGateRestore = null;
      if ($('vault-auth-panel')) $('vault-auth-panel').hidden = true;
      if ($('vault-gate-restore-panel')) $('vault-gate-restore-panel').hidden = false;
      if ($('vault-gate-restore-confirm')) $('vault-gate-restore-confirm').hidden = true;
      if ($('vault-gate-restore-summary')) $('vault-gate-restore-summary').hidden = true;
      if ($('vault-gate-restore-file')) $('vault-gate-restore-file').value = '';
      if ($('vault-gate-restore-secret')) $('vault-gate-restore-secret').value = '';
      if ($('vault-gate-restore-newpass')) $('vault-gate-restore-newpass').value = '';
      text('vault-gate-message', '');
      void refreshGateCheckpoints();
    });
    $('vault-gate-restore-cancel')?.addEventListener('click', () => {
      pendingGateRestore = null;
      if ($('vault-gate-restore-panel')) $('vault-gate-restore-panel').hidden = true;
      if (selectedAdapter && $('vault-auth-panel')) $('vault-auth-panel').hidden = false;
    });
    $('vault-gate-restore-preview')?.addEventListener('click', async () => {
      const file = $('vault-gate-restore-file')?.files?.[0];
      const secret = $('vault-gate-restore-secret')?.value ?? '';
      let fileText = '';
      if (file) {
        fileText = await file.text();
      } else if (pendingGateRestore?.fileText) {
        fileText = pendingGateRestore.fileText;
      } else {
        return text('vault-gate-message', 'Sélectionnez un fichier .psbackup.enc ou un point de reprise.');
      }
      if (!secret) return text('vault-gate-message', 'Entrez la phrase secrète ou la clé de récupération (PS-…).');
      text('vault-gate-message', 'Vérification de la sauvegarde…');
      try {
        const summary = await inspectAndOpenBackup(JSON.parse(fileText), secret);
        pendingGateRestore = { fileText, secret };
        if ($('vault-gate-restore-summary')) {
          $('vault-gate-restore-summary').textContent = formatBackupSummaryText(summary);
          $('vault-gate-restore-summary').hidden = false;
        }
        if ($('vault-gate-restore-confirm')) $('vault-gate-restore-confirm').hidden = false;
        text('vault-gate-message', '');
      } catch {
        pendingGateRestore = null;
        if ($('vault-gate-restore-confirm')) $('vault-gate-restore-confirm').hidden = true;
        if ($('vault-gate-restore-summary')) $('vault-gate-restore-summary').hidden = true;
        text('vault-gate-message', 'Sauvegarde invalide ou phrase secrète / clé incorrecte.');
      }
    });
    $('vault-gate-restore-confirm')?.addEventListener('click', async () => {
      if (!pendingGateRestore) return;
      const target = $('vault-gate-restore-target')?.value || 'browser';
      const newPass = ($('vault-gate-restore-newpass')?.value ?? '').trim();
      if (newPass && newPass.length < 12) {
        return text('vault-gate-message', 'La nouvelle phrase secrète doit compter au moins 12 caractères.');
      }
      let targetAdapter;
      if (target === 'folder') {
        try {
          const handle = await globalThis.showDirectoryPicker({ id: 'pharmasoins-vault', mode: 'readwrite' });
          await saveDirectoryHandle(handle, 'vault');
          targetAdapter = new SharedDirectoryAdapter(handle);
        } catch (err) {
          if (err?.name !== 'AbortError') text('vault-gate-message', 'Impossible d’ouvrir le dossier sélectionné.');
          return;
        }
      } else if (target === 'lan') {
        targetAdapter = new LanVaultAdapter();
      } else {
        targetAdapter = new BrowserOnlyAdapter();
      }
      if ($('vault-gate-restore-confirm')) $('vault-gate-restore-confirm').disabled = true;
      text('vault-gate-message', 'Restauration du coffre chiffré…');
      try {
        const { vault, recoveryKey } = await PharmacyVault.bootstrapFromBackup({
          adapter: targetAdapter,
          jsonText: pendingGateRestore.fileText,
          secret: pendingGateRestore.secret,
          newPassphrase: newPass,
          onStatus: updateVaultSyncUi,
          onChange: handleVaultChange,
          onInboxReceived: handleVaultInboxReceived,
          onLock: (reason) => { void handleVaultLock(reason); },
          onMutation: () => handleVaultMutation(),
        });
        pendingGateRestore = null;
        selectedAdapter = targetAdapter;
        activeVault = vault;
        if ($('vault-gate-restore-file')) $('vault-gate-restore-file').value = '';
        if ($('vault-gate-restore-secret')) $('vault-gate-restore-secret').value = '';
        if ($('vault-gate-restore-newpass')) $('vault-gate-restore-newpass').value = '';
        if ($('vault-gate-restore-panel')) $('vault-gate-restore-panel').hidden = true;
        text('vault-gate-message', '');
        if (recoveryKey) {
          if ($('vault-auth-panel')) $('vault-auth-panel').hidden = false;
          if ($('vault-create-form')) $('vault-create-form').hidden = true;
          if ($('vault-unlock-form')) $('vault-unlock-form').hidden = true;
          if ($('vault-recovery-key')) $('vault-recovery-key').textContent = recoveryKey;
          if ($('vault-recovery-ack')) $('vault-recovery-ack').checked = false;
          if ($('vault-recovery-continue')) $('vault-recovery-continue').disabled = true;
          if ($('vault-recovery-panel')) $('vault-recovery-panel').hidden = false;
          return;
        }
        activeVault.startSyncLoop(3000);
        await launchDashboard(activeVault.meta.pharmacy);
      } catch {
        text('vault-gate-message', 'Impossible de restaurer cette sauvegarde vers la destination choisie.');
      } finally {
        if ($('vault-gate-restore-confirm')) $('vault-gate-restore-confirm').disabled = false;
      }
    });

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
          onMutation: () => handleVaultMutation(),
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
          onMutation: () => handleVaultMutation(),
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
            onMutation: () => handleVaultMutation(),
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
      const lanOpt = $('vault-gate-restore-target')?.querySelector('option[value="lan"]');
      if (lanOpt) lanOpt.hidden = false;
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
  bindAllCaptureZones();
  document.addEventListener?.('pointerdown', () => activeVault?.touchActivity?.());
  document.addEventListener?.('keydown', () => activeVault?.touchActivity?.());
  globalThis.addEventListener?.('pharmasoins:langchange', (event) => handleDashboardLangChange(event));

  for (const button of document.querySelectorAll('[data-panel]')) {
    button.addEventListener('click', () => {
      if (button.dataset.panel === 'claim') openClaimView();
      else panel(button.dataset.panel);
    });
  }
  $('case-search')?.addEventListener('input', listCases);
  $('case-group')?.addEventListener('change', () => void closeCaseDetail());
  $('case-sort')?.addEventListener('change', listCases);
  $('case-urgency-filter')?.addEventListener('change', () => {
    caseUrgencyFilter = $('case-urgency-filter').value || 'all';
    listCases();
  });
  $('case-detail-identity')?.addEventListener('click', toggleCaseDetailMinimized);
  $('case-detail-identity')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleCaseDetailMinimized();
    }
  });
  $('cases-claim-open')?.addEventListener('click', () => openClaimView());
  $('rail-toolbox-btn')?.addEventListener('click', () => { void openToolboxDialog(); });
  $('rail-patient-link-btn')?.addEventListener('click', () => {
    if (selectedCase) renderPatientHistory(selectedCase);
    showModal($('patient-link-dialog'), true);
    $('patient-link-search')?.focus?.();
  });
  $('patient-link-close')?.addEventListener('click', () => showModal($('patient-link-dialog'), false));
  $('rail-scroll-top-btn')?.addEventListener('click', () => {
    if (typeof globalThis.scrollTo === 'function') globalThis.scrollTo({ top: 0, behavior: 'smooth' });
    if ($('case-detail')) $('case-detail').scrollTop = 0;
    $('case-detail')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  });
  $('rail-jump-tech-btn')?.addEventListener('click', () => {
    setCaseDetailMinimized(false);
    focusSection('section-tech-intake');
  });
  $('rail-jump-eval-btn')?.addEventListener('click', () => {
    setCaseDetailMinimized(false);
    focusSection('section-pharmacist-eval');
  });
  $('rail-jump-followup-btn')?.addEventListener('click', () => {
    setCaseDetailMinimized(false);
    focusSection('section-followups');
  });
  $('case-refuse-btn')?.addEventListener('click', async () => {
    if (!selected || !selectedCase) return;
    const en = dashLang() === 'en';
    const prompt = en
      ? 'Mark this consultation as declined? It will move to closed cases.'
      : 'Marquer cette consultation comme refusée ? Elle sera déplacée dans les dossiers fermés.';
    if (typeof globalThis.confirm === 'function' && !globalThis.confirm(prompt)) return;
    const id = selected;
    const reply = await api('pharmacy-state', { id, status: 'refused' });
    if (!reply?.ok) return result(en ? 'Unable to decline this consultation.' : 'Impossible de refuser cette consultation.', true);
    await refreshAll();
    const group = $('case-group')?.value ?? 'open';
    if (group === 'open') {
      await closeCaseDetail();
    } else {
      await openCase(id);
    }
    result(en ? 'Consultation marked as declined.' : 'Consultation refusée.', true);
  });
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

  // Code QR patient imprimable + envoi direct SMS / Courriel
  $('qr-print-open')?.addEventListener('click', () => {
    void openPatientQrDialog();
  });
  $('direct-link-open')?.addEventListener('click', () => {
    void openPatientQrDialog({ focusDirectLink: true });
  });
  $('direct-link-tab-sms')?.addEventListener('click', () => {
    setDirectLinkChannel('sms', { clearInput: directLinkChannel !== 'sms' });
    $('direct-link-dest')?.focus?.();
  });
  $('direct-link-tab-email')?.addEventListener('click', () => {
    setDirectLinkChannel('email', { clearInput: directLinkChannel !== 'email' });
    $('direct-link-dest')?.focus?.();
  });
  $('direct-link-dest')?.addEventListener('input', (event) => {
    if (directLinkChannel !== 'sms') return;
    const formatted = formatLivePhone(event.target.value);
    if (event.target.value !== formatted) event.target.value = formatted;
  });
  $('direct-link-dest')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault?.();
    void sendDirectLink();
  });
  $('direct-link-send-btn')?.addEventListener('click', () => {
    void sendDirectLink();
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
  const assistedAiCategory = (intentVal) => (intentVal === 'vaccination' || intentVal === 'cou' ? intentVal : 'consultation');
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
  $('quick-ai-fill-btn')?.addEventListener('click', async () => {
    const btn = $('quick-ai-fill-btn');
    const noteText = $('quick-ai-note')?.value.trim() ?? '';
    if (!noteText) return text('quick-message', 'Décrivez le suivi souhaité pour l’IA.');
    if (btn) btn.disabled = true;
    text('quick-message', 'Génération du suivi…');
    try {
      const items = await requestQuickAiFollowUpPlan(noteText);
      if (!items.length) return text('quick-message', 'Aucun suivi généré — précisez la demande.');
      renderQuickAiItems(items);
      const first = items[0];
      if ($('quick-date')) $('quick-date').value = addIsoDays(dayKey(new Date()), first.firstDueInDays || 0);
      if ($('quick-interval')) $('quick-interval').value = String(first.intervalDays || 14);
      if ($('quick-count')) $('quick-count').value = String(first.plannedCount || 1);
      if ($('quick-notes') && first.note) $('quick-notes').value = first.note;
      if (quickIdentityReady()) {
        const saved = await createQuickFollowUpItems(items);
        if (!saved) return text('quick-message', 'Planification impossible.');
        pendingQuickAiItems = [];
        for (const id of ['quick-ramq', 'quick-rx', 'quick-first-name', 'quick-last-name', 'quick-phone', 'quick-initials', 'quick-notes', 'quick-ai-note']) {
          if ($(id)) $(id).value = '';
        }
        if ($('quick-count')) $('quick-count').value = '1';
        setUrgentToggle('quick-urgent-toggle', 'quick-urgency', 'non-urgent');
        renderQuickAiItems([]);
        selectedSlotStartsAt = 0;
        await refreshAll();
        text('quick-message', 'Suivi(s) généré(s) et planifié(s) dans l’horaire.');
      } else {
        pendingQuickAiItems = items;
        $('quick-ramq')?.focus?.();
        text('quick-message', 'Suivi généré par l’IA — entrez la RAMQ puis cliquez sur Planifier.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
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
    if (pendingQuickAiItems.length) {
      const items = pendingQuickAiItems.slice();
      const saved = await createQuickFollowUpItems(items);
      if (!saved) return text('quick-message', 'Planification impossible.');
      pendingQuickAiItems = [];
      for (const id of ['quick-ramq', 'quick-rx', 'quick-first-name', 'quick-last-name', 'quick-phone', 'quick-initials', 'quick-notes', 'quick-ai-note']) {
        if ($(id)) $(id).value = '';
      }
      if ($('quick-count')) $('quick-count').value = '1';
      setUrgentToggle('quick-urgent-toggle', 'quick-urgency', 'non-urgent');
      renderQuickAiItems([]);
      selectedSlotStartsAt = 0;
      await refreshAll();
      text('quick-message', `Suivi(s) planifié(s) — ${items.length} item(s) IA.`);
      return;
    }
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
    for (const id of ['quick-ramq', 'quick-rx', 'quick-first-name', 'quick-last-name', 'quick-phone', 'quick-initials', 'quick-notes', 'quick-ai-note']) {
      if ($(id)) $(id).value = '';
    }
    if ($('quick-count')) $('quick-count').value = '1';
    setUrgentToggle('quick-urgent-toggle', 'quick-urgency', 'non-urgent');
    renderQuickAiItems([]);
    selectedSlotStartsAt = 0;
    selectedDay = day;
    if ($('staff-date')) $('staff-date').value = day;
    await refreshAll();
    text('quick-message', 'Suivi(s) planifié(s).');
  });

  // Claim panel (relay ref + offline PIN QR + vault QR + USB barcode wedge + camera scanner)
  const handleClaimRefEnter = (rawValue) => {
    const clean = extractClaimRefInput(rawValue);
    if (!clean) {
      if (String(rawValue ?? '').trim()) text('claim-status', 'Format de code QR invalide.');
      return;
    }
    if ($('claim-ref')) $('claim-ref').value = clean;
    updateClaimPinVisibility();
    if (clean.startsWith('PSQ1:')) {
      if ($('claim-pin')?.value.trim()) {
        if ($('claim-terms')?.checked) {
          $('claim-confirm')?.click?.();
        } else {
          $('claim-terms')?.focus?.({ preventScroll: true });
          text('claim-status', 'Code QR reconnu. Cochez les conditions puis confirmez.');
        }
      } else {
        $('claim-pin')?.focus?.({ preventScroll: true });
        text('claim-status', 'Code QR reconnu. Entrez le NIP à 6 chiffres du patient puis appuyez sur Entrée.');
      }
      return;
    }
    if ($('claim-terms')?.checked) {
      $('claim-confirm')?.click?.();
    } else {
      $('claim-terms')?.focus?.({ preventScroll: true });
      text('claim-status', 'Code QR reconnu. Cochez les conditions puis confirmez.');
    }
  };
  $('claim-ref')?.addEventListener('input', updateClaimPinVisibility);
  $('claim-ref')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault?.();
    handleClaimRefEnter($('claim-ref')?.value ?? '');
  });
  $('claim-pin')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault?.();
    $('claim-confirm')?.click?.();
  });
  let wedgeBuffer = '';
  let wedgeLastAt = 0;
  const isWedgeTargetBlocked = (target) => {
    const active = target || document.activeElement;
    const tag = String(active?.tagName ?? '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active?.isContentEditable) return true;
    for (const dlg of document.querySelectorAll?.('dialog[open]') ?? []) {
      if (dlg.id !== 'claim-dialog') return true;
    }
    return false;
  };
  document.addEventListener?.('keydown', (event) => {
    const dash = $('dashboard');
    if (!dash || dash.hidden) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isWedgeTargetBlocked(event.target)) {
      wedgeBuffer = '';
      return;
    }
    const now = Date.now();
    if (now - wedgeLastAt > 250) wedgeBuffer = '';
    wedgeLastAt = now;
    if (event.key === 'Enter' || event.key === 'Tab') {
      const captured = wedgeBuffer.trim();
      wedgeBuffer = '';
      if (captured.length < 24) return;
      const extracted = extractClaimRefInput(captured);
      if (!extracted) return;
      event.preventDefault?.();
      openClaimView({ focus: extracted.startsWith('PSQ1:') ? 'pin' : 'confirm' });
      if ($('claim-ref')) $('claim-ref').value = extracted;
      updateClaimPinVisibility();
      if (extracted.startsWith('PSQ1:') && $('claim-pin')) $('claim-pin').value = '';
      handleClaimRefEnter(extracted);
      return;
    }
    if (typeof event.key === 'string' && event.key.length === 1) {
      if (wedgeBuffer.length < 4096) wedgeBuffer += event.key;
    }
  });
  $('claim-close')?.addEventListener('click', () => {
    showModal($('claim-dialog'), false);
    stopClaimScanner();
  });
  $('claim-dialog')?.addEventListener('close', stopClaimScanner);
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
    const rawRef = $('claim-ref')?.value.trim() ?? '';
    const ref = extractClaimRefInput(rawRef) || rawRef;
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
    stopClaimScanner();
    showModal($('claim-dialog'), false);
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
  const lockWithOptionalBackup = async (reason) => {
    if (!activeVault) return;
    if (currentBackupPrefs().schedule === 'on-lock') {
      await runAutoBackup({ reason: 'on-lock', writeFolder: Boolean(backupDirAdapter), writeCheckpoint: true, interactive: false }).catch(() => null);
    }
    activeVault.lock(reason);
  };
  $('vault-lock')?.addEventListener('click', () => { void lockWithOptionalBackup('manual'); });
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
  onClick('vault-migrate-folder', async () => {
    if (!activeVault) return;
    const mods = await loadVaultModules();
    if (!mods.hasDirectoryPickerSupport?.()) {
      return text('vault-settings-message', 'Utilisez Chrome ou Edge pour relier un dossier partagé.');
    }
    try {
      const handle = await globalThis.showDirectoryPicker({ id: 'pharmasoins-vault', mode: 'readwrite' });
      await mods.saveDirectoryHandle(handle, 'vault');
      const nextAdapter = new mods.SharedDirectoryAdapter(handle);
      await activeVault.migrateToAdapter(nextAdapter);
      selectedAdapter = nextAdapter;
      renderVaultStorageMeta();
      await renderVaultBackupUi();
      text('vault-settings-message', `Coffre migré vers ${nextAdapter.label}.`);
    } catch (err) {
      if (err?.name !== 'AbortError') text('vault-settings-message', 'Impossible de migrer vers ce dossier.');
    }
  });
  onClick('vault-migrate-browser', async () => {
    if (!activeVault) return;
    const mods = await loadVaultModules();
    try {
      const nextAdapter = new mods.BrowserOnlyAdapter();
      await activeVault.migrateToAdapter(nextAdapter);
      selectedAdapter = nextAdapter;
      renderVaultStorageMeta();
      await renderVaultBackupUi();
      text('vault-settings-message', 'Copie chiffrée enregistrée dans ce navigateur.');
    } catch {
      text('vault-settings-message', 'Impossible de copier le coffre vers ce navigateur.');
    }
  });
  onClick('vault-backup-pick-dir', async () => {
    if (!activeVault) return;
    const mods = await loadVaultModules();
    if (!mods.hasDirectoryPickerSupport?.()) {
      return text('vault-settings-message', 'Utilisez Chrome ou Edge pour choisir un dossier automatique.');
    }
    try {
      const handle = await globalThis.showDirectoryPicker({ id: 'pharmasoins-backup', mode: 'readwrite' });
      await mods.saveDirectoryHandle(handle, 'backup');
      backupDirAdapter = new mods.BackupDirectoryAdapter(handle);
      const res = await runAutoBackup({ reason: 'manual', writeFolder: true, writeCheckpoint: true, interactive: true });
      text('vault-settings-message', res.folderWritten
        ? `Dossier de sauvegarde connecté (${backupDirAdapter.label}) et première sauvegarde enregistrée.`
        : `Dossier connecté (${backupDirAdapter.label}).`);
    } catch (err) {
      if (err?.name !== 'AbortError') text('vault-settings-message', 'Impossible d’ouvrir le dossier de sauvegarde.');
    }
  });
  onClick('vault-backup-reconnect-dir', async () => {
    if (!activeVault || !backupDirAdapter) return;
    const ok = await backupDirAdapter.reconnect();
    if (!ok) return text('vault-settings-message', 'Autorisation du dossier refusée.');
    await runAutoBackup({ reason: 'manual', writeFolder: true, writeCheckpoint: false, interactive: true });
    text('vault-settings-message', 'Dossier de sauvegarde réautorisé et sauvegardé.');
  });
  onClick('vault-backup-clear-dir', async () => {
    const mods = await loadVaultModules();
    await mods.clearSavedDirectoryHandle?.('backup').catch(() => null);
    backupDirAdapter = null;
    await renderVaultBackupUi();
    text('vault-settings-message', 'Dossier de sauvegarde automatique déconnecté.');
  });
  onClick('vault-backup-run-now', async () => {
    if (!activeVault) return;
    text('vault-settings-message', 'Sauvegarde en cours…');
    try {
      const res = await runAutoBackup({ reason: 'manual', writeFolder: Boolean(backupDirAdapter), writeCheckpoint: true, interactive: true });
      text('vault-settings-message', res.folderWritten
        ? 'Sauvegarde enregistrée dans le dossier automatique et en point de reprise local.'
        : 'Point de reprise chiffré enregistré dans ce navigateur.');
    } catch {
      text('vault-settings-message', 'Impossible d’exécuter la sauvegarde.');
    }
  });
  onClick('vault-checkpoint-now', async () => {
    if (!activeVault) return;
    await runAutoBackup({ reason: 'manual', writeFolder: false, writeCheckpoint: true, interactive: false });
    text('vault-settings-message', 'Point de reprise enregistré dans ce navigateur.');
  });
  $('vault-backup-schedule')?.addEventListener('change', () => {
    saveBackupPrefs({ schedule: $('vault-backup-schedule').value });
    text('vault-settings-message', 'Fréquence de sauvegarde enregistrée.');
  });
  $('vault-backup-retention')?.addEventListener('change', () => {
    saveBackupPrefs({ maxFiles: Number($('vault-backup-retention').value || 30) });
    text('vault-settings-message', 'Rétention des sauvegardes enregistrée.');
  });
  $('vault-backup-remind-days')?.addEventListener('change', async () => {
    saveBackupPrefs({ remindAfterDays: Number($('vault-backup-remind-days').value || 0) });
    await renderVaultBackupUi();
    text('vault-settings-message', 'Rappel de sauvegarde mis à jour.');
  });
  const triggerQuickDownload = async () => {
    if (!activeVault) return;
    text('vault-settings-message', 'Génération de la sauvegarde rapide…');
    try {
      const { json, fileName } = await activeVault.exportQuickBackup();
      downloadBackupFile(json, fileName);
      saveBackupPrefs({ lastManualExportAt: Date.now() });
      await renderVaultBackupUi();
      text('vault-settings-message', `Sauvegarde rapide téléchargée (${fileName}).`);
    } catch {
      text('vault-settings-message', 'Impossible de générer la sauvegarde rapide.');
    }
  };
  onClick('vault-quick-export', triggerQuickDownload);
  onClick('vault-reminder-export', triggerQuickDownload);
  onClick('vault-reminder-settings', () => {
    panel('settings');
    $('vault-storage-section')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  });
  onClick('vault-reminder-dismiss', () => {
    backupReminderDismissed = true;
    if ($('vault-backup-reminder')) $('vault-backup-reminder').hidden = true;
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
      downloadBackupFile(jsonText, `pharmasoins-backup-${dayKey(new Date())}.psbackup.enc`);
      if ($('vault-export-passphrase')) $('vault-export-passphrase').value = '';
      saveBackupPrefs({ lastManualExportAt: Date.now() });
      await renderVaultBackupUi();
      text('vault-settings-message', 'Sauvegarde chiffrée téléchargée.');
    } catch {
      text('vault-settings-message', 'Impossible de générer la sauvegarde.');
    }
  });
  onClick('vault-restore-preview', async () => {
    if (!activeVault) return;
    const file = $('vault-restore-file')?.files?.[0];
    const pass = $('vault-restore-passphrase')?.value ?? '';
    if (!file) return text('vault-settings-message', 'Sélectionnez un fichier .psbackup.enc ou choisissez un point de reprise ci-dessus.');
    const fileText = await file.text();
    let parsed = null;
    try { parsed = JSON.parse(fileText); } catch { parsed = null; }
    if (!pass && parsed?.version !== 2) {
      return text('vault-settings-message', 'Entrez la phrase secrète de la sauvegarde.');
    }
    await loadBackupTextForPreview(fileText, pass, '');
  });
  onClick('vault-restore-confirm', async () => {
    if (!activeVault || !pendingRestore) return;
    try {
      const mode = $('vault-restore-mode')?.value === 'merge' ? 'merge' : 'replace';
      await runAutoBackup({ reason: 'pre-restore', writeFolder: false, writeCheckpoint: true, interactive: false }).catch(() => null);
      const res = await activeVault.restoreBackup(pendingRestore.fileText, pendingRestore.pass, { mode });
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
      await renderKioskSettings();
      await renderVaultBackupUi();
      if ($('vaccination-panel') && !$('vaccination-panel').hidden) {
        void vaccController?.refresh?.();
      }
      text('vault-settings-message', `Restauration terminée (${res.mode === 'merge' ? 'fusion' : 'remplacement'} · ${res.cases} dossier(s), révision ${res.revision}). Un point de reprise a été conservé.`);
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
    await ingestCaseData();
  });

  // Technician collection, pharmacist evaluation, intervention and follow-ups.
  onClick('vital-add', addVital);
  onClick('tech-confirm-btn', confirmTech);
  onClick('eval-save-btn', saveEvaluation);
  onClick('intervention-save-btn', saveIntervention);
  onClick('new-dossier-validate-btn', validateNewDossier);
  onClick('doc-save-btn', saveDocumentation);
  onClick('case-fu-add', addCaseFollowUp);
  onClick('no-followup-btn', async () => {
    const reply = await clinicalFetch({ noFollowUpRequired: true }, 'case-fu-message');
    if (reply) {
      text('case-fu-message', 'Aucun suivi requis.');
      askCompleteConsultation();
    }
  });
  $('complete-confirm-ok')?.addEventListener('click', () => void completeSelectedConsultation());
  $('complete-confirm-keep')?.addEventListener('click', () => showModal($('complete-confirm-dialog'), false));
  onClick('copy-local-btn', () => copyText(selectedCase?.localCopy ?? '', 'intervention-message', 'Dossier pharmacie copié.'));
  onClick('copy-ai-btn', () => copyText(selectedCase?.aiBriefText ?? selectedCase?.aiBrief?.text ?? '', 'intervention-message', 'Brief clinique copié.'));
  onClick('email-summary-btn', async () => {
    if (!selected) return;
    const reply = await api('pharmacy-case-email-summary', { id: selected, origin: location.origin });
    text('intervention-message', reply?.ok ? 'Lien résumé envoyé au patient.' : 'Envoi impossible.');
  });
  onClick('patient-split-btn', async () => {
    if (!selected) return;
    const id = selected;
    const reply = await api('pharmacy-case-patient-link', { id, split: true });
    if (reply?.ok) {
      await refreshAll();
      await openCase(id);
      renderPatientsPanel();
      result('Dossier dissocié.', true);
    }
  });
  onClick('patient-link-btn', async () => {
    const targetCaseId = $('patient-link-select')?.value || $('patient-link-results')?.querySelector?.('button[data-case-id]')?.dataset?.caseId;
    if (!selected || !targetCaseId) return result('Choisissez un dossier à associer.', true);
    const id = selected;
    const reply = await api('pharmacy-case-patient-link', { id, targetCaseId });
    if (reply?.ok) {
      await refreshAll();
      await openCase(id);
      renderPatientsPanel();
      result('Dossier associé.', true);
    }
  });
  $('patient-link-search')?.addEventListener('input', renderPatientLinkResults);
  $('patients-search')?.addEventListener('input', renderPatientsPanel);
  $('patients-category-filter')?.addEventListener('change', renderPatientsPanel);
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
    text('eval-message', 'Rédaction clinique en cours…');
    try {
      const selectedPlan = currentAiPlanItems.filter((p) => p.selected !== false);
      const reply = await callZeroPiiAssist('evaluation', {
        template: activeEvalTemplate || 'soap',
        evalNotes: $('eval-assessment')?.value ?? '',
        assessment: $('eval-assessment')?.value ?? '',
        selectedPlan,
      }, selectedCase);
      const draft = formatEvaluationDraft(reply);
      if (reply?.ok && draft && $('eval-assessment')) {
        $('eval-assessment').value = draft;
        activeEvalTemplate = reply.template || activeEvalTemplate || 'soap';
        updateEvalTemplateButtons(activeEvalTemplate);
        text('eval-message', 'Ébauche générée — révisez avant d’enregistrer.');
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
    text('intervention-message', 'Rédaction du résumé patient…');
    try {
      const selectedPlan = currentAiPlanItems.filter((p) => p.selected !== false);
      const assessment = $('eval-assessment')?.value ?? '';
      const reply = await callZeroPiiAssist('intervention', {
        assessment,
        evalNotes: assessment,
        interventionNotes: $('intervention-summary')?.value ?? '',
        selectedPlan,
      }, selectedCase);
      if (reply?.ok) {
        const actVal = reply.actType && INTERVENTION_ACT_LABELS[reply.actType] ? reply.actType : 'consultation';
        if ($('intervention-act')) $('intervention-act').value = actVal;
        text('intervention-inferred-badge', `Acte déduit : ${reply.actLabel || INTERVENTION_ACT_LABELS[actVal]}`);
        const finalized = String(reply.finalizedNote ?? '').trim();
        if (finalized && $('eval-assessment') && finalized !== assessment.trim()) {
          $('eval-assessment').value = finalized;
          text('eval-message', 'Note finalisée par IA — révisez avant d’enregistrer.');
        }
        if ($('intervention-patient-summary') && reply.patientSummary) {
          $('intervention-patient-summary').value = reply.patientSummary;
        }
        if ($('intervention-summary') && !$('intervention-summary').value.trim() && reply.internalNotes) {
          $('intervention-summary').value = reply.internalNotes;
        }
        text('intervention-message', 'Résumé patient et acte suggérés.');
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
    text('doc-message', 'Génération de la note ERP…');
    try {
      const reply = await callZeroPiiAssist('documentation', {
        evalNotes: $('eval-assessment')?.value ?? '',
        interventionNotes: $('intervention-summary')?.value ?? '',
        actType: $('intervention-act')?.value ?? 'consultation',
      }, selectedCase);
      if (reply?.ok && reply.finalNote && $('doc-final-note')) {
        $('doc-final-note').value = reply.finalNote;
        text('doc-message', 'Note ERP générée — prête à copier-coller.');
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
    text('case-fu-message', 'Analyse du suivi recommandé…');
    try {
      const naturalRequest = $('case-fu-nl-input')?.value.trim() || '';
      const reply = await callZeroPiiAssist('followup', {
        naturalRequest,
        assessment: $('eval-assessment')?.value ?? '',
        evalNotes: $('eval-assessment')?.value ?? '',
        interventionNotes: $('intervention-summary')?.value ?? '',
        finalizedIntervention: $('eval-assessment')?.value || $('intervention-summary')?.value || '',
        patientSummary: $('intervention-patient-summary')?.value ?? '',
      }, selectedCase);
      if (reply?.ok) {
        const items = normalizeFollowUpAiItems(reply);
        pendingAiFollowUpItems = items;
        const first = items[0] ?? null;
        if ($('case-fu-act') && (first?.actType || reply.actType)) $('case-fu-act').value = first?.actType || reply.actType;
        if ($('case-fu-date')) {
          const dueIn = first?.firstDueInDays ?? reply.firstDueInDays ?? 7;
          $('case-fu-date').value = addIsoDays(dayKey(new Date()), dueIn);
          markTableauFieldInvalid($('case-fu-date'), false);
        }
        if ($('case-fu-interval')) $('case-fu-interval').value = String(first?.intervalDays ?? reply.intervalDays ?? 14);
        if ($('case-fu-count')) $('case-fu-count').value = String(first?.plannedCount ?? reply.plannedCount ?? 1);
        if ($('case-fu-note') && (first?.note || reply.note)) $('case-fu-note').value = first?.note || reply.note;
        if ($('case-fu-nl-input') && !$('case-fu-nl-input').value.trim()) {
          $('case-fu-nl-input').value = String(reply.naturalRequest ?? first?.note ?? '').trim();
        }
        renderFollowUpAiItems(items);
        if ($('followup-ai-box')) $('followup-ai-box').hidden = false;
        text('followup-ai-rationale', `${reply.recommended ? 'Suivi recommandé' : 'Suivi conditionnel'} : ${reply.rationale || ''}`);
        if ($('followup-ai-apply-btn')) $('followup-ai-apply-btn').hidden = items.length === 0;
        text('case-fu-message', items.length
          ? 'Suggestion IA chargée — vérifiez puis enregistrez.'
          : 'Suggestion IA chargée dans le formulaire ci-dessous.');
      } else {
        text('case-fu-message', 'Suggestion indisponible.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('case-fu-ai-plan-btn')?.addEventListener('click', async () => {
    if (!selected || !selectedCase) return;
    const btn = $('case-fu-ai-plan-btn');
    const naturalRequest = $('case-fu-nl-input')?.value.trim() || '';
    if (btn) btn.disabled = true;
    text('case-fu-message', 'Génération du suivi…');
    try {
      const reply = await callZeroPiiAssist('followup', { naturalRequest }, selectedCase);
      if (!reply?.ok) {
        text('case-fu-message', 'Génération IA indisponible — utilisez la planification manuelle.');
        return;
      }
      const items = normalizeFollowUpAiItems(reply);
      if (items.length) {
        if (!ensureFollowUpIdentity(selectedCase)) {
          const manual = $('case-fu-manual-details');
          if (manual) manual.open = true;
          const alertBox = $('case-fu-missing-alert');
          if (alertBox) {
            alertBox.textContent = 'Identité ou téléphone/RAMQ manquant au dossier pour planifier le suivi.';
            alertBox.hidden = false;
          }
          text('case-fu-message', 'Complétez l’identité du patient avant de planifier.');
          $('case-fu-date')?.focus?.();
          return;
        }
        const created = await createCaseFollowUpItems(items, 'case-fu-message');
        if (!created) return;
        pendingAiFollowUpItems = [];
        if ($('case-fu-nl-input')) $('case-fu-nl-input').value = '';
        await refreshAll();
        if (selected) await openCase(selected);
        renderFollowUpAiItems(items);
        if ($('followup-ai-box')) $('followup-ai-box').hidden = false;
        text('followup-ai-rationale', `${reply.rationale || 'Suivi planifié par IA.'}`);
        text('case-fu-message', 'Suivi(s) généré(s) et enregistré(s) dans l’horaire.');
        result('Suivi(s) enregistré(s) dans l’horaire.', true);
      } else if (reply.recommended === false) {
        const saved = await clinicalFetch({ noFollowUpRequired: true }, 'case-fu-message');
        if (saved) {
          text('case-fu-message', 'Aucun suivi requis.');
          askCompleteConsultation();
        }
      } else {
        text('case-fu-message', 'Aucun suivi n’a pu être généré.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  $('followup-ai-apply-btn')?.addEventListener('click', async () => {
    if (pendingAiFollowUpItems.length) {
      if (!ensureFollowUpIdentity(selectedCase)) {
        const manual = $('case-fu-manual-details');
        if (manual) manual.open = true;
        const alertBox = $('case-fu-missing-alert');
        if (alertBox) {
          alertBox.textContent = 'Identité ou téléphone/RAMQ manquant au dossier pour planifier le suivi.';
          alertBox.hidden = false;
        }
        text('case-fu-message', 'Complétez l’identité du patient avant de planifier.');
        return;
      }
      const items = pendingAiFollowUpItems.slice();
      const created = await createCaseFollowUpItems(items, 'case-fu-message');
      if (!created) return;
      pendingAiFollowUpItems = [];
      if ($('case-fu-nl-input')) $('case-fu-nl-input').value = '';
      const id = selected;
      await refreshAll();
      if (id && selected === id) await openCase(id);
      renderFollowUpAiItems(items);
      if ($('followup-ai-box')) $('followup-ai-box').hidden = false;
      text('case-fu-message', 'Suivi(s) enregistré(s) dans l’horaire.');
      return;
    }
    void addCaseFollowUp();
  });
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

  $('settings-qr-open')?.addEventListener('click', () => {
    showModal($('settings-qr-dialog'), true);
    void renderSettingsQrStudio();
  });
  $('settings-qr-close')?.addEventListener('click', () => showModal($('settings-qr-dialog'), false));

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
      if (currentBackupPrefs().schedule === 'on-lock') {
        await runAutoBackup({ reason: 'on-lock', writeFolder: Boolean(backupDirAdapter), writeCheckpoint: true, interactive: false }).catch(() => null);
      }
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
  $('case-state')?.replaceChildren?.(...caseStatusOptions());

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
    await initBackupSubsystem();
  }
  if ($('dashboard')) $('dashboard').hidden = false;
  if (pending) {
    openClaimView({ focus: isPinQrInput(pending) ? 'pin' : 'confirm' });
  } else {
    panel('schedule');
  }
  void renderSettingsQrStudio();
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
