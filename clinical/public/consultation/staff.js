import { CATALOG, LOCALES } from '/consultation/staff-i18n.js?v=20261117s1';
// The pharmacist workspace is authored in French and English only. Patient locales stay separate.
const STAFF_LOCALES = LOCALES.filter((code) => code === 'fr' || code === 'en');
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
// Registration, tracking and intake links belong to the central directory: on a pharmacy-local
// origin a relative `/register.html` is a 404. The server states the central origin.
const CENTRAL = DEFINITION.relay?.origin || location.origin;
// Counter labels stay outside the shared catalogs so the eight patient locales are untouched.
const QUICK_QR = { fr: 'Nouveau code QR (comptoir)', en: 'New counter QR code' };
const SHOW_PATIENT = { fr: 'Imprimer / Afficher pour le patient', en: 'Print / show to the patient' };

let lang = 'fr';
let csrf = '';
let session = null;
let queueStatus = 'submitted';
let current = null;
let blocks = [];
let queueItems = [];
let waitingCount = 0;
let selectedDate = '';
let lastBadge = 0;
let badgeReady = false;
let poller = null;
let caseToken = 0;
let notifyEnabled = false;
let theme = 'system';
let backupReady = false;
let pendingBackup = null;
let syncKind = 'checking';
// Three workflows are a real routing state, not three labels over one list: the selected workflow
// decides the queue query (case kind or follow-up children) and which panels are meaningful.
let mode = 'consultations';
let followUpMode = false;
let queueSearch = '';
let queueSearchTimer = null;
let counts = {};
let caseFollowUps = [];
let invitations = [];
let lastQr = null;
let sessionRole = null;
// Unsaved technician edits per case: a poll or case refresh must not discard them.
const assistDrafts = new Map();

const c = () => CATALOG[lang];
// Follow-ups are a workflow, not a status tab: the queue filters stay case statuses only.
const FILTERS = [['submitted', 'submitted'], ['booked', 'booked'], ['completed', 'completed']];
// A blocked or full localStorage must not stop the workspace from loading; display preferences are
// conveniences, not state the pharmacy work depends on.
const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage blocked */ } },
};
// Unsent staff text belongs to the case it was typed in: it must never follow the pharmacist into
// another patient's folder, and a case switch must not silently discard it.
const caseDrafts = new Map();

const TORONTO = 'America/Toronto';
const torontoDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: TORONTO, year: 'numeric', month: '2-digit', day: '2-digit',
});
const torontoOffset = new Intl.DateTimeFormat('en-US', {
  timeZone: TORONTO, timeZoneName: 'longOffset',
});

function dateValue(ms) {
  const parts = Object.fromEntries(torontoDay.formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function todayValue() {
  return dateValue(Date.now());
}

// A `datetime-local` value has no timezone. The calendar is a Montreal calendar, so the entered wall
// time is converted as America/Toronto regardless of the device timezone.
function torontoOffsetMsAt(ms) {
  const name = torontoOffset.formatToParts(new Date(ms)).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT-05:00';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * ((Number(match[2]) * 60 + Number(match[3])) * 60_000) : -5 * 3_600_000;
}

function torontoEpoch(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ''));
  if (!match) return NaN;
  const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  // Two passes settle the offset on either side of a DST change.
  const first = guess - torontoOffsetMsAt(guess);
  return guess - torontoOffsetMsAt(first);
}

// Day bounds are derived from the Toronto wall clock, not the device clock. The browser may sit in
// another timezone; the server still validates every window in America/Toronto.
function dayBounds(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateString || ''));
  if (!match) return null;
  const startUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0);
  const from = startUtc - torontoOffsetMsAt(startUtc + 12 * 3_600_000);
  return { from, to: from + 24 * 3_600_000 - 1 };
}

async function api(path, { method = 'GET', body } = {}) {
  // One same-origin local application: cookie session, CSRF header on mutations, no central transport.
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (csrf && method === 'POST') headers['x-consultation-csrf'] = csrf;
  // A bounded wait: a hung request must not leave a write's outcome unknown forever. An aborted or
  // failed request is never reported as done — the caller shows a retry message instead.
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(20_000) : undefined;
  try {
    const response = await fetch(`/consultation${path}`, {
      method, headers, credentials: 'same-origin', cache: 'no-store', signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data;
    try { data = await response.json(); } catch { data = { ok: false, code: 'invalid-response' }; }
    return { status: response.status, ...data };
  } catch (error) {
    return { status: 0, ok: false, code: error?.name === 'TimeoutError' ? 'timeout' : 'network', retryable: true };
  }
}

// A failed or timed-out write is "unknown", not "expired": say so instead of blaming the session.
function writeFailed(result, fallback) {
  if (result.status === 0) {
    return lang === 'fr'
      ? 'Connexion interrompue : rien n’est confirmé. Vérifiez puis réessayez.'
      : 'Connection interrupted: nothing is confirmed. Check, then try again.';
  }
  return fallback;
}

function applyLanguage() {
  document.documentElement.lang = lang;
  document.title = c().staff.title;
  text('page-title', c().staff.title);
  text('brand-subtitle', c().staff.workspace);
  text('pharmacy-name', session?.pharmacyName || c().staff.title);
  text('sync-status', syncKind === 'online' ? c().staff.synced : syncKind === 'offline' ? c().staff.offline : c().staff.connecting);
  // The authenticated workspace is not a validation banner surface; the one pre-entry notice lives on
  // the accountless intake page. Keep this element empty instead of repeating a test label.
  const banner = byId('banner');
  if (banner) { banner.textContent = ''; banner.hidden = true; }
  text('translation-note', c().translationNote || '');
  text('public-intake-title', c().staff.publicIntake.title);
  text('public-intake-note', c().staff.publicIntake.note);
  text('public-intake-empty', c().staff.publicIntake.empty);
  text('settings-profile', c().staff.profile.title);
  text('settings-profile-note', c().staff.profile.note);
  text('profile-save', c().staff.profile.save);
  text('settings-reports', c().staff.reports.title);
  text('settings-reports-note', c().staff.reports.note);
  text('report-day-label', c().staff.reports.day);
  text('report-refresh', c().staff.reports.refresh);
  text('report-export', c().staff.reports.export);
  text('language-label', c().language);
  const homeLink = document.querySelector('.home-link');
  if (homeLink) { homeLink.textContent = lang === 'fr' ? 'Accueil' : 'Home'; homeLink.setAttribute('aria-label', lang === 'fr' ? 'Retour à l’accueil AI PharmAgent' : 'Back to the AI PharmAgent homepage'); }
  text('login-title', c().staff.login);
  text('login-note', c().staff.loginNote);
  text('username-label', c().staff.usernameLabel);
  text('password-label', c().auth.password);
  text('login-submit', c().auth.login);
  { const toggle = byId('password-toggle');
    if (toggle) toggle.textContent = byId('password')?.type === 'text'
      ? (lang === 'fr' ? 'Masquer' : 'Hide') : (lang === 'fr' ? 'Afficher' : 'Show'); }
  text('reset-toggle', c().staff.reset.toggle);
  text('reset-note', c().staff.reset.note);
  text('reset-token-label', c().staff.reset.token);
  text('reset-password-label', c().staff.reset.password);
  text('reset-submit', c().staff.reset.submit);
  text('reset-cancel', c().staff.reset.cancel);
  text('settings-open', c().settings.title);
  text('refresh', c().calendar.refresh);
  text('logout', c().staff.logout);
  text('nav-newrx-label', c().workflows.newRx);
  text('nav-consultations-label', c().workflows.consultation);
  text('nav-followup-label', c().workflows.followUp);
  text('nav-calendar', c().calendar.title);
  text('nav-case', c().staff.case);
  text('queue-search-label', c().queue.search);
  byId('queue-search')?.setAttribute('placeholder', c().queue.placeholder);
  text('calendar-eyebrow', c().calendar.eyebrow);
  text('calendar-title', c().calendar.title);
  text('calendar-note', c().calendar.note);
  text('block-empty', c().calendar.noWindows);
  text('waiting-label', c().staff.waitingList);
  text('date-prev', '‹');
  text('date-next', '›');
  byId('date-prev')?.setAttribute('aria-label', c().calendar.previousDay);
  byId('date-next')?.setAttribute('aria-label', c().calendar.nextDay);
  byId('staff-date')?.setAttribute('aria-label', c().calendar.dateLabel);
  text('date-today', c().calendar.today);
  text('open-form-title', c().calendar.createTitle);
  text('block-start-label', c().calendar.startLabel);
  text('block-count-label', c().calendar.countLabel);
  text('block-create', c().calendar.create);
  text('queue-eyebrow', c().staff.consultations);
  text('queue-title', c().staff.waitingList);
  text('queue-empty', c().staff.empty);
  text('queue-note', c().staff.waitingNote);
  text('back-to-queue', '×');
  // New-Rx / laboratory / review / follow-up / invitation sections
  text('assist-title', c().assist.title);
  text('assist-note', c().assist.note);
  text('assist-warn', c().assist.warn);
  text('assist-save', c().assist.save);
  text('assist-original-title', c().assist.original);
  text('labs-title', c().labs.title);
  text('labs-note', c().labs.note);
  text('labs-staff-only', c().labs.staffOnly);
  text('labs-empty', c().labs.empty);
  text('lab-analyte-label', c().labs.analyte);
  text('lab-value-label', c().labs.value);
  text('lab-unit-label', c().labs.unit);
  text('lab-date-label', c().labs.collectedOn);
  text('lab-range-label', c().labs.referenceRange);
  text('lab-availability-label', c().labs.availability);
  text('lab-source-label', c().labs.source);
  text('lab-add', c().labs.add);
  byId('lab-availability')?.querySelectorAll('option').forEach((option) => {
    option.textContent = c().labs[option.value] ?? option.value;
  });
  byId('lab-source')?.querySelectorAll('option').forEach((option) => {
    option.textContent = c().labs[option.value] ?? option.value;
  });
  text('review-title', c().pharmacistReview.title);
  text('review-note', c().pharmacistReview.note);
  text('review-attest', c().pharmacistReview.attest);
  text('review-history-title', c().pharmacistReview.history);
  text('followup-title', c().followUp.title);
  text('followup-add', c().followUp.add);
  text('followup-due-label', c().followUp.due);
  text('followup-priority-label', c().followUp.priority);
  text('followup-note-label', c().followUp.note);
  text('case-followups-empty', c().followUp.none);
  text('followup-empty', c().followUp.none);
  byId('followup-priority')?.querySelectorAll('option').forEach((option) => {
    option.textContent = c().followUp[`p${option.value}`] ?? option.value;
  });
  text('invitation-title', c().invitation.title);
  text('invitation-note', c().invitation.note);
  text('invitation-create', c().invitation.generate);
  text('invitation-revoke', c().invitation.revoke);
  text('invitation-copy', c().invitation.copy);
  text('invitation-print', SHOW_PATIENT[lang] ?? SHOW_PATIENT.fr);
  byId('invitation-qr')?.setAttribute('alt', c().invitation.alt);
  // One click from any tab: the counter QR is the primary in-pharmacy action, not a hidden panel.
  text('nav-qr-new', QUICK_QR[lang] ?? QUICK_QR.fr);
  const register = byId('register-link');
  if (register) register.href = `${CENTRAL}/register.html`;
  text('queue-empty', c().queue.empty);
  renderSearchContract();
  text('case-new', c().workflows.newRx);
  show('case-new', mode === 'newRx');
  renderCounts();
  renderCaseFollowUps();
  if (current) renderCaseExtras(current);
  renderTabs();
  text('case-eyebrow', c().staff.case);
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
  text('settings-eyebrow', c().settings.title);
  text('settings-title', c().settings.title);
  text('settings-language', c().settings.language ?? c().language);
  text('settings-display', c().settings.display);
  text('settings-theme-label', c().settings.theme);
  text('theme-system', c().settings.themeSystem);
  text('theme-light', c().settings.themeLight);
  text('theme-dark', c().settings.themeDark);
  text('settings-notify', c().settings.notifications);
  text('settings-notify-note', c().settings.notificationsNote);
  text('settings-backup', c().settings.backup);
  text('settings-backup-note', c().settings.backupNote);
  text('settings-backup-confirm', c().settings.backupConfirm);
  text('settings-account', c().settings.account);
  text('settings-password', c().settings.password);
  text('settings-accounts', c().staff.accounts.title);
  text('settings-accounts-note', c().staff.accounts.note);
  text('backup-create', c().settings.backupCreate);
  text('backup-restore', c().settings.backupRestore);
  text('backup-apply', c().settings.backupApply);
  byId('theme-select').value = theme;
  if (byId('language')) byId('language').value = lang;
  setState('notify-state', notifyMessage());
  setState('settings-notify-state', notifyMessage());
  text('notify-enable', notifyEnabled && notificationsActive() ? c().calendar.notifyDisable : c().calendar.notifyEnable);
  renderTabs();
  renderQueue();
  renderBlocks();
  renderDaySummary();
  renderSettings();
  if (current) renderCase(current);
}

function setupLanguages() {
  const select = byId('language');
  for (const code of STAFF_LOCALES) {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = CATALOG[code].name;
    select.append(option);
  }
  const stored = storage.get('consultation:staff-lang');
  lang = STAFF_LOCALES.includes(stored) ? stored : 'fr';
  select.value = lang;
  select.addEventListener('change', () => {
    lang = STAFF_LOCALES.includes(select.value) ? select.value : 'fr';
    storage.set('consultation:staff-lang', lang);
    applyLanguage();
  });
}

function applyTheme(value) {
  theme = ['light', 'dark', 'system'].includes(value) ? value : 'system';
  document.documentElement.dataset.theme = theme;
  if (byId('theme-select')) byId('theme-select').value = theme;
}

function setupTheme() {
  const stored = storage.get('consultation:staff-theme');
  applyTheme(['light', 'dark', 'system'].includes(stored) ? stored : 'system');
}

function renderTabs() {
  const container = byId('queue-tabs');
  if (!container) return;
  container.replaceChildren();
  for (const [status, labelKey] of FILTERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = c().list[labelKey] ?? c().staff[labelKey] ?? status;
    button.setAttribute('aria-pressed', String(queueStatus === status));
    button.addEventListener('click', () => { queueStatus = status; void loadQueue(); });
    container.append(button);
  }
}

function submittedLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function setWorkspaceChrome(active) {
  show('sync-status', active);
  show('settings-open', active);
  show('logout', active);
}

function setSync(kind) {
  syncKind = kind;
  const element = byId('sync-status');
  if (!element) return;
  element.className = `sync-status ${kind}`;
  element.textContent = kind === 'online' ? c().staff.synced : kind === 'offline' ? c().staff.offline : c().staff.connecting;
}

async function loadQueue() {
  const params = new URLSearchParams();
  if (followUpMode) {
    params.set('followUp', '1');
  } else if (mode === 'newRx') {
    // The new-Rx worklist includes its owned drafts: a case exists before the phone opens it.
    params.set('kind', 'new-rx');
  } else {
    params.set('status', queueStatus === 'followup' ? 'submitted' : queueStatus);
    if (mode === 'consultations') params.set('kind', 'consultation');
  }
  if (queueSearch) params.set('q', queueSearch);
  const result = await api(`/api/staff/queue?${params.toString()}`);
  if (!result.ok) {
    if (result.code === 'unauthenticated') return leaveWorkspace();
    setSync('offline');
    return setState('queue-message', c().staff.sessionExpired, 'error');
  }
  setState('queue-message', '');
  queueItems = result.consultations ?? [];
  counts = result.counts ?? {};
  text('waiting-count', String(counts.waiting ?? 0));
  renderCounts();
  renderQueue();
  renderFollowUps(result.followUps ?? []);
  show('followup-list', followUpMode);
  // In the follow-up workflow the list is the queue; case status tabs and the empty-case text do not
  // describe children and would read as a second, contradictory list.
  show('queue-tabs', mode === 'consultations');
  show('queue-list', mode !== 'followup');
  show('queue-empty', !followUpMode && queueItems.length === 0);
  show('queue-note', !followUpMode);
}

// Rendering from the cached list keeps labels in step with a display-language change.
function renderQueue() {
  const list = byId('queue-list');
  if (!list) return;
  list.replaceChildren();
  for (const item of queueItems) {
    const row = document.createElement('li');
    // The authenticated staff worklist shows the patient's name and a short, bounded description of
    // the request (explicit product requirement), rendered as text nodes. Answers, notes, the
    // transcript and laboratories stay out of this payload; the public and patient views never see it.
    const identity = document.createElement('span');
    identity.className = 'queue-identity';
    const who = document.createElement('strong');
    who.textContent = item.patientName ?? (c().kind[item.kind] ?? c().kind.consultation);
    const what = document.createElement('span');
    what.className = 'queue-description';
    what.textContent = item.patientDescription ?? '';
    identity.append(who);
    if (item.patientDescription) identity.append(document.createTextNode(' — '), what);
    const label = document.createElement('span');
    label.className = 'queue-meta';
    label.textContent = [
      c().list[item.status] ?? item.status,
      submittedLabel(item.status === 'completed' ? (item.completedAt ?? item.submittedAt) : (item.submittedAt ?? item.updatedAt ?? item.createdAt)),
      c().kind[item.kind] ?? c().kind.consultation,
      (CATALOG[item.locale] ?? CATALOG.fr).name,
      item.followUp ? c().staff.followUp : '',
    ].filter(Boolean).join(' · ');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'secondary';
    open.textContent = c().list.open;
    open.addEventListener('click', () => openCase(item.id));
    row.append(identity, label, open);
    list.append(row);
  }
  show('queue-empty', queueItems.length === 0);
}

async function loadWaiting() {
  const result = await api('/api/staff/queue?status=submitted');
  if (!result.ok) return;
  waitingCount = result.consultations.length;
  text('waiting-count', String(waitingCount));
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
  const id = current.consultation.id;
  const result = await api(`/api/staff/consultations/${id}`);
  // A poll response may land after the pharmacist opened another case.
  if (!current || current.consultation.id !== id) return;
  if (!result.ok) {
    if (result.code === 'unauthenticated') leaveWorkspace();
    return;
  }
  current = result;
  renderCase(result);
}

// ---- callback calendar (availability grid) ----
function windowLabel(block) {
  const date = new Intl.DateTimeFormat(lang, { timeZone: TORONTO, dateStyle: 'medium' }).format(new Date(block.startsAt));
  const time = (ms) => new Intl.DateTimeFormat(lang, { timeZone: TORONTO, timeStyle: 'short' }).format(new Date(ms));
  return `${date} ${time(block.startsAt)}–${time(block.endsAt)}`;
}

function timeLabel(block) {
  const time = (ms) => new Intl.DateTimeFormat(lang, { timeZone: TORONTO, timeStyle: 'short' }).format(new Date(ms));
  return `${time(block.startsAt)}–${time(block.endsAt)}`;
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
  return typeof window !== 'undefined' && typeof window.Notification === 'function';
}

function notificationsActive() {
  return notifyEnabled && notifySupported() && Notification.permission === 'granted';
}

// ---- workflow routing, counts and mode-specific panels ----
// A pending conflict must not be overwritten by a queued autosave while the reload action is shown.
function conflictBlocked() {
  return Boolean(byId('reload-server') && !byId('reload-server').classList.contains('hidden'));
}

// The visible placeholder and the accessible name state exactly what the Suivi filter searches.
function renderSearchContract() {
  const hint = followUpMode ? c().followUp.searchHint : null;
  byId('queue-search')?.setAttribute('placeholder', hint ?? c().queue.placeholder);
  text('queue-search-label', hint ? `${c().queue.search} — ${hint}` : c().queue.search);
}

function setMode(next) {
  mode = ['newRx', 'consultations', 'followup', 'calendar'].includes(next) ? next : 'consultations';
  followUpMode = mode === 'followup';
  renderSearchContract();
  // The schedule is primary only in the follow-up workflow (and when explicitly opened); the queue
  // is primary for new prescriptions and consultations.
  show('calendar-panel', mode === 'followup' || mode === 'calendar');
  show('consultations-panel', true);
  document.body.classList.toggle('mode-followup', mode === 'followup');
  document.body.classList.toggle('mode-newrx', mode === 'newRx');
  show('followup-list', mode === 'followup');
  show('queue-tabs', mode === 'consultations');
  show('queue-list', mode !== 'followup');
  show('queue-note', mode === 'consultations');
  text('case-new', c().workflows.newRx);
  show('case-new', mode === 'newRx');
  text('queue-eyebrow', c().workflows[mode === 'newRx' ? 'newRx' : mode === 'followup' ? 'followUp' : 'consultation']);
  text('queue-title', mode === 'followup' ? c().followUp.title : c().staff.waitingList);
  if (mode !== 'calendar' || !followUpMode) loadQueue();
  for (const [id, value] of [
    ['nav-newrx', 'newRx'], ['nav-consultations', 'consultations'],
    ['nav-followup', 'followup'], ['nav-calendar', 'calendar'],
  ]) {
    const button = byId(id);
    if (!button) continue;
    const selected = mode === value;
    button.setAttribute('aria-pressed', String(selected));
    button.classList.toggle('active', selected);
  }
}

function renderCounts() {
  // The rail carries the three workflow counts; the summary row carries the detailed breakdown.
  text('nav-newrx-count', String(counts.newRx ?? 0));
  text('nav-consultations-count', String(counts.consultation ?? 0));
  text('nav-followup-count', String(counts.followUps ?? 0));
  const host = byId('workflow-counts');
  if (!host) return;
  host.replaceChildren();
  const entries = [
    ['waiting', counts.waiting], ['booked', counts.booked], ['followUps', counts.followUps],
    ['overdue', counts.overdue], ['newRx', counts.newRx], ['consultation', counts.consultation],
  ];
  for (const [key, value] of entries) {
    const item = document.createElement('span');
    item.className = 'count';
    item.textContent = `${c().counts[key] ?? key}: ${Number(value ?? 0)}`;
    host.append(item);
  }
}

function renderFollowUps(items) {
  const list = byId('followup-list');
  if (!list) return;
  list.replaceChildren();
  const today = dateValue(Date.now());
  for (const item of items) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    const due = item.dueOn ?? c().followUp.undated;
    const group = item.dueOn ? (item.dueOn < today ? c().followUp.overdue : item.dueOn === today ? c().followUp.today : c().followUp.later) : c().followUp.undated;
    label.textContent = `${due} · ${c().followUp[`p${item.priority}`] ?? item.priority} · ${group} · ${c().kind[item.parentKind] ?? item.parentKind}`;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'secondary';
    open.textContent = c().list.open;
    open.addEventListener('click', () => { void openCase(item.consultationId); });
    const book = document.createElement('button');
    book.type = 'button';
    book.className = 'secondary';
    book.textContent = item.booking ? `${c().followUp.booked} ${windowLabel(item.booking)}` : c().followUp.book;
    book.addEventListener('click', () => { void bookFollowUp(item); });
    const complete = document.createElement('button');
    complete.type = 'button';
    complete.className = 'secondary';
    complete.textContent = c().followUp.complete;
    complete.addEventListener('click', () => {
      const note = window.prompt(c().followUp.completeNote);
      if (note) void followUpAction(item.id, 'complete', { revision: item.revision, note });
    });
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary';
    cancel.textContent = c().followUp.cancel;
    cancel.addEventListener('click', () => {
      if (window.confirm(c().followUp.cancel)) void followUpAction(item.id, 'cancel', { revision: item.revision });
    });
    row.append(label, open, book, complete, cancel);
    list.append(row);
  }
  show('followup-empty', items.length === 0);
}

async function bookFollowUp(item) {
  const bounds = dayBounds(selectedDate || todayValue());
  const result = await api(`/api/calendar/staff/blocks?from=${bounds.from}&to=${bounds.to}`);
  if (!result.ok) return setState('followup-message', c().staff.sessionExpired, 'error');
  const block = (result.blocks ?? []).find((entry) => entry.state === 'open');
  if (!block) return setState('followup-message', c().calendar.noWindows, 'error');
  const confirmation = window.confirm(`${c().followUp.book}: ${windowLabel(block)}`);
  if (!confirmation) return;
  const booked = await api(`/api/staff/follow-ups/${item.id}/book`, { method: 'POST', body: { blockId: block.id } });
  if (!booked.ok) return setState('followup-message', booked.code === 'slot-taken' ? c().calendar.taken : writeFailed(booked, c().staff.sessionExpired), 'error');
  setState('followup-message', c().followUp.booked, 'ok');
  await loadQueue();
  if (current) await refreshCase();
}

async function followUpAction(id, action, body) {
  const result = await api(`/api/staff/follow-ups/${id}/${action}`, { method: 'POST', body: body ?? {} });
  if (!result.ok) return setState('followup-message', result.code === 'revision-conflict' ? c().draft.conflict : writeFailed(result, c().staff.sessionExpired), 'error');
  setState('followup-message', '');
  await loadQueue();
  if (current) await refreshCase();
}

function assistDraft(payload) {
  const id = payload.consultation.id;
  const revision = payload.consultation.revision;
  let draft = assistDrafts.get(id);
  // Typed but unsaved work survives a poll. An untouched mirror follows the case: after a patient save
  // or another technician's correction it must not show superseded text as the values to re-save.
  if (!draft || (draft.dirty !== true && draft.baseRevision !== revision)) {
    draft = {
      baseRevision: revision,
      dirty: false,
      publicAnswers: { ...(payload.consultation.publicAnswers ?? {}) },
      privateAnswers: { ...(payload.consultation.privateAnswers ?? {}) },
    };
    assistDrafts.set(id, draft);
  }
  return draft;
}

// The technician edits the same versioned definition the patient sees, on the staff-authorised path.
// Values are kept per case until saved, so a poll cannot discard typed work or overwrite it silently.
function renderAssist(payload) {
  const consultation = payload.consultation;
  const editableStatus = ['draft', 'interviewing', 'submitted', 'booked'].includes(consultation.status);
  show('assist-panel', consultation.kind === 'new-rx' && editableStatus);
  if (consultation.kind !== 'new-rx' || !editableStatus) return;
  const draft = assistDraft(payload);
  const host = byId('assist-fields');
  host.replaceChildren();
  const questions = DEFINITION.newRx?.questions ?? [];
  const grid = document.createElement('div');
  grid.className = 'two-columns';
  for (const question of questions) {
    const field = document.createElement('div');
    field.className = 'field';
    const label = document.createElement('label');
    label.htmlFor = `a-${question.id}`;
    label.textContent = questionText(question.id);
    field.append(label);
    if (question.kind === 'enum') {
      const select = document.createElement('select');
      select.id = `a-${question.id}`;
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = '—';
      select.append(empty);
      for (const value of question.values) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = c().newRxEnum[value] ?? value;
        select.append(option);
      }
      select.value = draft.publicAnswers[question.id] ?? '';
      select.addEventListener('change', () => {
        draft.publicAnswers[question.id] = select.value;
        draft.dirty = true;
      });
      field.append(select);
    } else {
      const input = document.createElement('input');
      input.id = `a-${question.id}`;
      input.type = question.kind === 'number' ? 'number' : 'text';
      if (question.kind === 'number') { input.min = '0'; input.step = '0.1'; } else input.maxLength = question.max ?? 1000;
      input.value = draft.publicAnswers[question.id] ?? '';
      input.addEventListener('input', () => {
        draft.publicAnswers[question.id] = question.kind === 'number'
          ? (input.value === '' ? undefined : Number(input.value)) : input.value;
        draft.dirty = true;
      });
      field.append(input);
    }
    grid.append(field);
  }
  host.append(grid);
  const identity = document.createElement('div');
  identity.className = 'two-columns';
  for (const id of ['fullName', 'dateOfBirth', 'phone', 'ramq']) {
    const definition = DEFINITION.privateFields[id];
    if (!definition) continue;
    const field = document.createElement('div');
    field.className = 'field';
    const label = document.createElement('label');
    label.htmlFor = `a-p-${id}`;
    label.textContent = c().privateLabels[id] ?? id;
    const input = document.createElement('input');
    input.id = `a-p-${id}`;
    input.maxLength = definition.max ?? 120;
    input.value = draft.privateAnswers[id] ?? '';
    input.addEventListener('input', () => {
      draft.privateAnswers[id] = input.value || undefined;
      draft.dirty = true;
    });
    field.append(label, input);
    identity.append(field);
  }
  host.append(identity);
  // The patient's evidence stays visible beside the effective, assisted answers. Both the selected
  // original/baseline and the exact submitted payload are shown, public and private layers, with the
  // source named by the server and never inferred here.
  show('assist-original', Boolean(payload.originalAnswers));
  if (payload.originalAnswers) {
    const source = payload.originalAnswers.source;
    text('assist-original-title', payload.originalAnswers.empty
      ? c().assist.originalEmpty
      : source === 'pre-assist-baseline' ? c().assist.originalBaseline
        : source === 'patient-submission' ? c().assist.originalSubmitted
          : c().assist.originalUnknown);
    text('assist-warn', `${c().assist.warn} ${source === 'pre-assist-baseline' ? c().assist.submitSnapshot : ''}`.trim());
    renderProvenance(byId('assist-original-list'), payload.originalAnswers);
  }
  show('assist-submitted', Boolean(payload.submittedAnswers));
  if (payload.submittedAnswers) {
    text('assist-submitted-title', c().assist.submittedTitle);
    renderProvenance(byId('assist-submitted-list'), payload.submittedAnswers);
  }
}

// Values are inserted as text: a private snapshot is never interpreted as markup.
function renderProvenance(host, answers) {
  host.replaceChildren();
  for (const [key, value] of Object.entries(answers?.publicAnswers ?? {})) {
    if (value === undefined || value === '') continue;
    const dt = document.createElement('dt');
    dt.textContent = questionText(key);
    const dd = document.createElement('dd');
    dd.textContent = answerLabel(key, value);
    host.append(dt, dd);
  }
  for (const [id, value] of Object.entries(answers?.privateAnswers ?? {})) {
    if (value === undefined || value === '') continue;
    const dt = document.createElement('dt');
    dt.textContent = c().fields?.[id] ?? c().privateLabels?.[id] ?? id;
    const dd = document.createElement('dd');
    dd.textContent = String(value);
    host.append(dt, dd);
  }
}

async function saveAssist() {
  if (!current) return;
  const draft = assistDraft(current);
  const result = await api(`/api/staff/consultations/${current.consultation.id}/assist`, {
    method: 'POST',
    body: {
      revision: current.consultation.revision,
      operationId: crypto.randomUUID().replaceAll('-', '').slice(0, 40),
      publicAnswers: draft.publicAnswers,
      privateAnswers: draft.privateAnswers,
    },
  });
  if (!result.ok) {
    setState('assist-message', result.code === 'revision-conflict' ? c().draft.conflict
      : result.code === 'already-submitted' ? c().draft.submittedTitle : writeFailed(result, c().staff.sessionExpired), 'error');
    return;
  }
  assistDrafts.delete(current.consultation.id);
  setState('assist-message', '');
  await refreshCase();
}

function renderCaseFollowUps() {
  const list = byId('case-followups');
  if (!list) return;
  list.replaceChildren();
  for (const item of caseFollowUps) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${c().followUp[item.status] ?? item.status} · ${item.dueOn ?? c().followUp.undated} · ${c().followUp[`p${item.priority}`] ?? item.priority}${item.booking ? ` · ${windowLabel(item.booking)}` : ''}`;
    row.append(label);
    if (item.status === 'pending') {
      const complete = document.createElement('button');
      complete.type = 'button';
      complete.className = 'secondary';
      complete.textContent = c().followUp.complete;
      complete.addEventListener('click', () => {
        const note = window.prompt(c().followUp.completeNote);
        if (note) void followUpAction(item.id, 'complete', { revision: item.revision, note });
      });
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'secondary';
      cancel.textContent = c().followUp.cancel;
      cancel.addEventListener('click', () => {
        if (window.confirm(c().followUp.cancel)) void followUpAction(item.id, 'cancel', { revision: item.revision });
      });
      row.append(complete, cancel);
    }
    list.append(row);
  }
  show('case-followups-empty', caseFollowUps.length === 0);
}

function renderCaseExtras(payload) {
  caseFollowUps = payload.followUps ?? [];
  invitations = payload.invitations ?? [];
  renderCaseFollowUps();
  renderAssist(payload);
  // Labs
  const labs = byId('labs-list');
  labs.replaceChildren();
  for (const lab of payload.labs ?? []) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    const value = lab.availability === 'available'
      ? `${lab.value ?? ''} ${lab.unit ?? ''}`.trim()
      : c().labs[lab.availability] ?? lab.availability;
    label.textContent = `${lab.analyte}: ${value}${lab.collectedOn ? ` · ${lab.collectedOn}` : ''} · ${c().labs[lab.source] ?? lab.source}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = c().labs.remove;
    remove.addEventListener('click', () => {
      if (window.confirm(c().labs.confirm)) void removeLab(lab.id);
    });
    row.append(label, remove);
    labs.append(row);
  }
  show('labs-empty', (payload.labs ?? []).length === 0);
  show('labs-panel', payload.consultation.kind === 'new-rx');
  // Review
  show('review-panel', payload.consultation.kind !== 'draft');
  const review = payload.currentReview;
  text('review-current', review
    ? `${c().pharmacistReview.current}: ${review.reviewer} · ${review.createdAt}`
    : c().pharmacistReview.none);
  const history = byId('review-list');
  history.replaceChildren();
  for (const entry of payload.reviews ?? []) {
    const row = document.createElement('li');
    row.textContent = `${entry.createdAt} · ${entry.reviewer}${entry.supersededAt ? ` · ${c().pharmacistReview.invalidated}` : ''}`;
    history.append(row);
  }
  // Imported logins have no clinical role: a truthful unavailable state, not a button that can only fail.
  const canAttest = sessionRole === 'pharmacist';
  byId('review-attest').disabled = !payload.consultation || Boolean(review) || !canAttest;
  text('review-role-note', canAttest ? '' : c().pharmacistReview.role);
  // Invitation (new-Rx only, editable only)
  show('invitation-panel', payload.consultation.kind === 'new-rx'
    && (payload.consultation.status === 'draft' || payload.consultation.status === 'interviewing'));
  const pending = (payload.invitations ?? []).find((entry) => !entry.redeemedAt && !entry.revokedAt);
  text('invitation-state', pending
    ? `${c().invitation.expires}: ${pending.expiresAt}`
    : (payload.invitations?.length ? c().invitation.redeemed : c().invitation.none));
  if (!pending) {
    show('invitation-output', false);
    lastQr = null;
  }
}

async function addLab() {
  if (!current) return;
  const body = {
    analyte: byId('lab-analyte').value,
    value: byId('lab-value').value,
    unit: byId('lab-unit').value,
    collectedOn: byId('lab-date').value,
    referenceRange: byId('lab-range').value,
    availability: byId('lab-availability').value,
    source: byId('lab-source').value,
  };
  const result = await api(`/api/staff/consultations/${current.consultation.id}/labs`, { method: 'POST', body });
  if (!result.ok) return setState('lab-message', writeFailed(result, c().labs.empty), 'error');
  setState('lab-message', '');
  byId('lab-analyte').value = '';
  byId('lab-value').value = '';
  byId('lab-unit').value = '';
  byId('lab-date').value = '';
  byId('lab-range').value = '';
  await refreshCase();
}

async function removeLab(id) {
  if (!current) return;
  const result = await api(`/api/staff/consultations/${current.consultation.id}/labs/${id}/remove`, { method: 'POST', body: {} });
  if (!result.ok) return setState('lab-message', writeFailed(result, c().staff.sessionExpired), 'error');
  await refreshCase();
}

async function attestReview() {
  if (!current) return;
  const result = await api(`/api/staff/consultations/${current.consultation.id}/review`, { method: 'POST', body: {} });
  if (!result.ok) {
    const message = result.code === 'role-unverified' ? c().pharmacistReview.role
      : result.code === 'review-evidence-missing' ? c().pharmacistReview.evidence
        : writeFailed(result, c().staff.sessionExpired);
    return setState('review-message', message, 'error');
  }
  setState('review-message', '');
  await refreshCase();
}

async function createNewRxCase() {
  const result = await api('/api/staff/cases', { method: 'POST', body: { locale: lang } });
  if (!result.ok) return setState('queue-message', writeFailed(result, c().staff.sessionExpired), 'error');
  await loadQueue();
  await openCase(result.consultation.id);
}

function showInvitation(result) {
  lastQr = result;
  show('invitation-output', true);
  byId('invitation-qr').src = result.qrSvg;
  text('invitation-link', result.url);
  text('invitation-state', `${c().invitation.expires}: ${result.expiresAt}`);
}

// One click from any tab: create the counter case, issue its expiring case-bound QR and show it.
// Nobody should have to hunt through a dossier while a patient waits at the counter.
async function quickCounterQr() {
  setState('queue-message', '');
  const created = await api('/api/staff/cases', { method: 'POST', body: { locale: lang } });
  if (!created.ok) return setState('queue-message', writeFailed(created, c().staff.sessionExpired), 'error');
  const result = await api(`/api/staff/consultations/${created.consultation.id}/invitations`, { method: 'POST', body: {} });
  await loadQueue();
  await openCase(created.consultation.id);
  if (!result.ok) return setState('invitation-message', writeFailed(result, c().staff.sessionExpired), 'error');
  showInvitation(result);
  const output = byId('invitation-output');
  output?.scrollIntoView?.({ block: 'center' });
  output?.focus?.();
}

async function createInvitation() {
  if (!current) return;
  const result = await api(`/api/staff/consultations/${current.consultation.id}/invitations`, { method: 'POST', body: {} });
  if (!result.ok) return setState('invitation-message', writeFailed(result, c().staff.sessionExpired), 'error');
  setState('invitation-message', '');
  showInvitation(result);
}

async function revokeInvitation() {
  if (!current) return;
  const result = await api(`/api/staff/consultations/${current.consultation.id}/invitations/revoke`, { method: 'POST', body: {} });
  if (!result.ok) return setState('invitation-message', writeFailed(result, c().staff.sessionExpired), 'error');
  lastQr = null;
  show('invitation-output', false);
  await refreshCase();
}

// A clean patient-facing sheet: the QR, its readable link and the expiry. No dossier, no history,
// no other patient and no staff navigation.
function showPatientSheet() {
  if (!lastQr) return;
  const win = window.open('', '_blank');
  if (!win) return;
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  win.document.write(`<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(c().invitation.title)}</title>
<link rel="stylesheet" href="/consultation/assets/consultation.css?v=20261117s1"></head>
<body class="print-page"><h1>${esc(session?.pharmacyName || c().staff.title)}</h1>
<p>${esc(c().invitation.scan)}</p><img src="${esc(lastQr.qrSvg)}" alt="${esc(c().invitation.alt)}" width="320" height="320">
<p class="fine">${esc(lastQr.url)}</p><p class="fine">${esc(c().invitation.expires)}: ${esc(lastQr.expiresAt)}</p></body></html>`);
  win.document.close();
  win.focus();
  win.print?.();
}

function addFollowUp() {
  if (!current) return;
  const body = {
    dueOn: byId('followup-due').value || undefined,
    priority: Number(byId('followup-priority').value),
    note: byId('followup-note').value || undefined,
  };
  api(`/api/staff/consultations/${current.consultation.id}/follow-ups`, { method: 'POST', body })
    .then(async (result) => {
      if (!result.ok) return setState('followup-message', writeFailed(result, c().staff.sessionExpired), 'error');
      setState('followup-message', '');
      byId('followup-note').value = '';
      await refreshCase();
      await loadQueue();
    });
}

function notifyMessage() {
  if (!notifySupported()) return c().calendar.notifyUnsupported;
  if (!notifyEnabled) return c().calendar.notifyOff;
  if (Notification.permission === 'granted') return `${c().calendar.notifyGranted} ${c().calendar.notifyOpenOnly}`;
  if (Notification.permission === 'denied') return `${c().calendar.notifyDenied} ${c().calendar.notifyOpenOnly}`;
  return c().calendar.notifyOpenOnly;
}

function maybeNotify(count) {
  // The disabled preference is respected even when the browser permission is still granted.
  if (!notificationsActive()) return;
  try {
    new Notification(c().calendar.title, { body: `${c().calendar.notifyNew} (${count})`, tag: 'consultation-staff' });
  } catch {
    // The in-app badge stays the source of truth.
  }
}

async function toggleNotifications() {
  if (!notifySupported()) {
    notifyEnabled = false;
    storage.set('consultation:staff-notify', 'off');
    return applyLanguage();
  }
  if (notificationsActive()) {
    notifyEnabled = false;
    storage.set('consultation:staff-notify', 'off');
    return applyLanguage();
  }
  // Permission is requested only from this explicit gesture.
  try { await Notification.requestPermission(); } catch { /* treated as denied */ }
  notifyEnabled = Notification.permission === 'granted';
  storage.set('consultation:staff-notify', notifyEnabled ? 'on' : 'off');
  applyLanguage();
}

function setupNotifications() {
  notifyEnabled = storage.get('consultation:staff-notify') === 'on';
  if (notifyEnabled && notifySupported() && Notification.permission !== 'granted') {
    // A stored preference without a current permission is not an active channel.
    notifyEnabled = false;
    storage.set('consultation:staff-notify', 'off');
  }
}

function defaultBlockStart() {
  const next = Math.ceil((Date.now() + 3_600_000) / 1_800_000) * 1_800_000;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(next)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function renderDaySummary() {
  const booked = blocks.filter((block) => block.state === 'booked').length;
  text('day-summary', `${blocks.length} ${c().calendar.windows} · ${booked} ${c().calendar.booked}`);
}

function renderBookingOptions() {
  const panel = byId('booking-panel');
  const list = byId('booking-blocks');
  if (!panel || !list) return;
  const consultation = current?.consultation;
  const open = blocks.filter((block) => block.state === 'open');
  const showPanel = Boolean(consultation) && consultation.status === 'submitted' && open.length > 0;
  show('booking-panel', showPanel);
  list.replaceChildren();
  if (!showPanel) return;
  text('booking-note', `${c().calendar.bookingWindow} · ${c().calendar.note}`);
  for (const block of open) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'slot-window';
    label.textContent = timeLabel(block);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = c().followUp.book;
    button.addEventListener('click', () => { void bookConsultation(block); });
    const actions = document.createElement('span');
    actions.className = 'row';
    actions.append(button);
    row.append(label, actions);
    list.append(row);
  }
}

async function bookConsultation(block) {
  if (!current) return;
  const result = await api(`/api/staff/consultations/${current.consultation.id}/book`, {
    method: 'POST', body: { blockId: block.id },
  });
  if (!result.ok) return setState('booking-message', result.code === 'slot-taken' ? c().calendar.taken : c().calendar.loadError, 'error');
  setState('booking-message', c().calendar.created, 'ok');
  await Promise.all([loadBlocks(), loadQueue(), refreshCase()]);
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
    const time = document.createElement('strong');
    time.textContent = timeLabel(block);
    const state = document.createElement('span');
    state.className = `slot-state ${block.state}`;
    state.textContent = c().calendar[block.state] ?? block.state;
    label.append(time, state);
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
    if (block.state !== 'cancelled') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'secondary';
      cancel.textContent = c().calendar.cancelBlock;
      cancel.addEventListener('click', () => { void cancelBlock(block); });
      actions.append(cancel);
    }
    row.append(label, actions);
    list.append(row);
  }
  show('block-empty', blocks.length === 0);
  renderDaySummary();
  renderBookingOptions();
}

async function loadBlocks() {
  const bounds = dayBounds(selectedDate);
  if (!bounds) return;
  const result = await api(`/api/calendar/staff/blocks?from=${bounds.from}&to=${bounds.to}`);
  if (!result.ok) {
    if (result.code === 'unauthenticated') return leaveWorkspace();
    setSync('offline');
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
    method: 'POST', body: { startsAt: torontoEpoch(value), count },
  });
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  setState('calendar-message', c().calendar.created, 'ok');
  if (result.blocks?.length) {
    selectedDate = dateValue(result.blocks[0].startsAt);
    byId('staff-date').value = selectedDate;
  }
  await loadBlocks();
}

async function cancelBlock(block) {
  const result = await api(`/api/calendar/staff/blocks/${block.id}/cancel`, { method: 'POST', body: {} });
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  setState('calendar-message', c().calendar.cancelledBlock, 'ok');
  await Promise.all([loadBlocks(), loadQueue(), loadWaiting(), loadBadge()]);
  await refreshCase();
}

async function moveBooking(block) {
  if (!current) return;
  const result = await api(`/api/calendar/staff/consultations/${current.consultation.id}/move`, {
    method: 'POST', body: { blockId: block.id },
  });
  if (!result.ok) return setState('calendar-message', calendarError(result.code), 'error');
  setState('calendar-message', c().calendar.moved, 'ok');
  await Promise.all([loadBlocks(), loadWaiting(), refreshCase()]);
}

function showDay(offsetDays) {
  const base = selectedDate || todayValue();
  const [year, month, day] = base.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + offsetDays, 12));
  selectedDate = dateValue(next.getTime());
  byId('staff-date').value = selectedDate;
  void loadBlocks();
}

async function openCase(id) {
  const token = ++caseToken;
  const result = await api(`/api/staff/consultations/${id}`);
  // Two quick clicks must open the case the pharmacist chose last.
  if (token !== caseToken) return;
  if (!result.ok) {
    if (result.code === 'unauthenticated') return leaveWorkspace();
    return setState('queue-message', c().staff.consultNotFound, 'error');
  }
  current = result;
  document.body.classList.add('case-open');
  // On desktop the queue stays beside the case; the narrow viewport hides it via CSS so the active
  // case is not pushed below the whole list.
  show('case-panel', true);
  show('nav-case', true);
  renderCase(result);
  byId('case-title').focus();
  void markRead(id);
}

function answerLabel(id, value) {
  if (value === undefined || value === null || value === '') return '—';
  const options = c().enum?.[id] ?? c().newRxEnum;
  if (options && typeof value === 'string' && options[value]) return options[value];
  return String(value);
}

function caseQuestions(consultation) {
  return consultation.kind === 'new-rx' ? (DEFINITION.newRx?.questions ?? []) : DEFINITION.questions;
}

function questionText(id) {
  return c().questions?.[id]?.q ?? c().newRxQuestions?.[id] ?? id;
}

function bindCaseDrafts(consultationId, followUp) {
  const panel = byId('complete-panel');
  const previous = panel.dataset.id;
  // A poll, a language switch or a refresh of the SAME case keeps the unsent text. A different case
  // gets its own draft, so text typed for one patient can never be submitted to another.
  if (previous === consultationId) return;
  if (previous) {
    caseDrafts.set(previous, {
      note: byId('note-body').value, complete: byId('complete-note').value,
    });
  }
  const saved = caseDrafts.get(consultationId);
  byId('note-body').value = saved?.note ?? '';
  byId('complete-note').value = saved?.complete ?? '';
  byId('follow-up').checked = Boolean(followUp);
  setState('note-message', '');
  setState('complete-message', '');
  panel.dataset.id = consultationId;
}

function renderCase(payload) {
  const consultation = payload.consultation;
  text('case-title', `${c().staff.case} ${consultation.id.slice(0, 8)} — ${c().list[consultation.status] ?? consultation.status}`);
  setState('case-message', '');
  text('booking-title', c().calendar.bookingTitle);
  text('booking-note', c().calendar.bookingNone);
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
  for (const question of caseQuestions(consultation)) {
    const value = consultation.publicAnswers?.[question.id];
    if (value === undefined || value === '') continue;
    const dt = document.createElement('dt');
    dt.textContent = questionText(question.id);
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
      const heading = document.createElement('h4');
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
  bindCaseDrafts(consultation.id, consultation.followUp);
  show('complete-panel', consultation.status === 'submitted' || consultation.status === 'booked');
  renderCaseExtras(payload);
}

function renderNotes(notes) {
  const list = byId('notes');
  list.replaceChildren();
  for (const note of notes) {
    const row = document.createElement('li');
    const body = document.createElement('span');
    body.textContent = `${submittedLabel(note.createdAt)} — ${note.staffUser}: ${note.body}`;
    row.append(body);
    list.append(row);
  }
  show('notes-panel', true);
}

// ---- local staff accounts: reset issuance, disable/enable ----
let accountRows = [];

function renderAccounts() {
  const list = byId('accounts-list');
  if (!list) return;
  list.replaceChildren();
  if (sessionRole !== 'pharmacist') {
    show('staff-accounts-section', false);
    return;
  }
  show('staff-accounts-section', true);
  if (!accountRows.length) {
    const item = document.createElement('li');
    item.textContent = c().staff.accounts.none;
    list.append(item);
    return;
  }
  for (const account of accountRows) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${account.username}${account.role ? ` · ${account.role}` : ''}${account.disabled ? ` · ${c().staff.accounts.disabled}` : ''}`;
    item.append(label);
    if (!account.disabled) {
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'secondary';
      reset.textContent = c().staff.accounts.reset;
      reset.addEventListener('click', () => { void issueReset(account.username); });
      item.append(' ', reset);
    }
    if (account.username !== session?.username) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'link';
      toggle.textContent = account.disabled ? c().staff.accounts.enable : c().staff.accounts.disable;
      toggle.addEventListener('click', () => { void toggleAccount(account.username, !account.disabled); });
      item.append(' ', toggle);
    }
    list.append(item);
  }
}

async function loadAccounts() {
  const result = await api('/api/staff/accounts');
  if (!result.ok) {
    // A roleless account cannot administer other accounts; keep the section out of its settings
    // even when the request is refused rather than returning an empty list.
    accountRows = [];
    renderAccounts();
    return;
  }
  accountRows = Array.isArray(result.accounts) ? result.accounts : [];
  renderAccounts();
}

async function issueReset(username) {
  setState('accounts-message', '');
  show('accounts-code', false);
  const result = await api('/api/staff/password-resets', { method: 'POST', body: { username } });
  if (!result.ok) return setState('accounts-message', c().staff.accounts.refused, 'error');
  // The code is displayed once, for the administrator to hand over locally. It is not emailed, not
  // stored in the browser and not present in any URL.
  byId('accounts-code').textContent = `${c().staff.accounts.resetIssued} ${username}: ${result.token} · ${result.expiresAt}`;
  show('accounts-code', true);
  setState('accounts-message', c().staff.accounts.resetIssued, 'ok');
}

async function toggleAccount(username, disabled) {
  const result = await api(`/api/staff/accounts/${encodeURIComponent(username)}`, {
    method: 'POST', body: { disabled },
  });
  if (!result.ok) return setState('accounts-message', c().staff.accounts.refused, 'error');
  setState('accounts-message', '');
  await loadAccounts();
}

function setupReset() {
  byId('reset-toggle').addEventListener('click', () => {
    show('reset-panel', true);
    setState('reset-message', '');
    byId('reset-token').focus();
  });
  byId('reset-cancel').addEventListener('click', () => {
    show('reset-panel', false);
    setState('reset-message', '');
    byId('reset-form').reset();
  });
  byId('reset-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await api('/api/staff/password-resets/redeem', {
      method: 'POST',
      body: { token: byId('reset-token').value.trim(), password: byId('reset-password').value },
    });
    if (!result.ok) {
      const message = result.code === 'weak-password' ? c().staff.reset.weak : c().staff.reset.invalid;
      return setState('reset-message', message, 'error');
    }
    byId('reset-form').reset();
    show('reset-panel', false);
    setState('login-message', c().staff.reset.done, 'ok');
  });
}

function renderSettings() {
  // Kept separate from applyLanguage so the account line never invents a pharmacy name.
  text('settings-account-line', session
    ? `${session.username ?? ''} · ${session.pharmacyName || session.pharmacyId || ''}`
    : c().staff.sessionExpired);
  text('settings-backup-key', backupReady ? c().settings.backupKeyNote : c().settings.backupUnavailableKey);
  byId('backup-create').disabled = !backupReady;
  byId('backup-restore').disabled = !backupReady;
}

// ---- pharmacy profile (role-gated) and local reports ----
let profileData = null;
let profileEditable = false;
let profileDraft = false;
let reportData = null;

function fieldRow(label, input, key) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const id = `profile-${key}`;
  const node = document.createElement('label');
  node.htmlFor = id;
  node.textContent = label;
  input.id = id;
  wrap.append(node, input);
  return wrap;
}

function textInput(value, type = 'text') {
  const input = document.createElement('input');
  input.type = type;
  input.value = value ?? '';
  return input;
}

function renderProfile() {
  const host = byId('profile-fields');
  if (!host) return;
  host.replaceChildren();
  profileDraft = false;
  if (!host.dataset.draftBound) {
    host.dataset.draftBound = '1';
    host.addEventListener('input', () => { profileDraft = true; });
  }
  const p = profileData;
  if (!p) {
    setState('profile-message', c().staff.profile.loadError, 'error');
    return;
  }
  const copy = c().staff.profile;
  host.append(
    fieldRow(copy.name, textInput(p.name), 'name'),
    fieldRow(copy.address, textInput(p.address), 'address'),
    fieldRow(copy.city, textInput(p.city), 'city'),
    fieldRow(copy.postal, textInput(p.postalCode), 'postalCode'),
    fieldRow(copy.phone, textInput(p.phone, 'tel'), 'phone'),
    fieldRow(copy.fax, textInput(p.fax, 'tel'), 'fax'),
    fieldRow(copy.timezone, textInput(p.timezone), 'timezone'),
  );
  const hoursTitle = document.createElement('p');
  hoursTitle.className = 'muted small';
  hoursTitle.textContent = copy.hours;
  host.append(hoursTitle);
  const dayFormat = new Intl.DateTimeFormat(lang, { weekday: 'long' });
  const monday = new Date(Date.UTC(2026, 0, 5));
  for (let day = 0; day < 7; day += 1) {
    const dayName = dayFormat.format(new Date(monday.getTime() + day * 24 * 60 * 60 * 1000));
    const row = document.createElement('div');
    row.className = 'row';
    const open = textInput(p.weeklyHours?.[day]?.open ?? '', 'time');
    open.setAttribute('aria-label', `${dayName} ${copy.hours}`);
    const close = textInput(p.weeklyHours?.[day]?.close ?? '', 'time');
    close.setAttribute('aria-label', `${dayName} ${copy.hours} (fin)`);
    open.dataset.day = String(day);
    open.dataset.bound = 'open';
    close.dataset.day = String(day);
    close.dataset.bound = 'close';
    row.append(open, close);
    host.append(row);
  }
  const closedTitle = document.createElement('p');
  closedTitle.className = 'muted small';
  closedTitle.textContent = copy.closed;
  host.append(closedTitle);
  const closedRow = document.createElement('div');
  closedRow.className = 'row';
  for (let day = 0; day < 7; day += 1) {
    const label = document.createElement('label');
    label.className = 'inline-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.closedDay = String(day);
    box.checked = (p.closedDays ?? []).includes(day);
    const span = document.createElement('span');
    span.textContent = dayFormat.format(new Date(monday.getTime() + day * 24 * 60 * 60 * 1000));
    label.append(box, span);
    closedRow.append(label);
  }
  host.append(closedRow);
  const publishLabel = document.createElement('label');
  publishLabel.className = 'inline-check';
  const publish = document.createElement('input');
  publish.type = 'checkbox';
  publish.id = 'profile-publish';
  publish.checked = p.publish === true;
  const publishText = document.createElement('span');
  publishText.textContent = copy.publish;
  publishLabel.append(publish, publishText);
  host.append(publishLabel);
  for (const input of host.querySelectorAll('input, select')) input.disabled = !profileEditable;
  byId('profile-save').disabled = !profileEditable;
}

async function loadProfile() {
  const result = await api('/api/staff/profile');
  if (!result.ok) {
    profileData = null;
    profileEditable = false;
    renderProfile();
    return;
  }
  profileData = result.profile;
  profileEditable = result.editable === true;
  // Do not overwrite a draft the pharmacist is typing if a slow load resolves after the form appeared.
  if (!profileDraft) renderProfile();
  if (!profileEditable) setState('profile-message', c().staff.profile.readonly, 'error');
  else setState('profile-message', '');
}

async function saveProfile() {
  if (!profileData || !profileEditable) return;
  const host = byId('profile-fields');
  const value = (label) => host.querySelector(`#profile-${label}`)?.value ?? '';
  const days = Array(7).fill(null);
  for (const input of host.querySelectorAll('input[data-day]')) {
    const day = Number(input.dataset.day);
    const bound = input.dataset.bound;
    days[day] ??= {};
    if (input.value) days[day][bound] = input.value;
    if (!days[day].open || !days[day].close) days[day] = null;
  }
  const closedDays = [...host.querySelectorAll('input[data-closed-day]')]
    .filter((input) => input.checked).map((input) => Number(input.dataset.closedDay));
  const payload = {
    name: value('name'), address: value('address'), city: value('city'),
    postalCode: value('postalCode'), phone: value('phone'), fax: value('fax'),
    timezone: value('timezone'), weeklyHours: days, closedDays,
    publish: byId('profile-publish')?.checked === true,
  };
  const result = await api('/api/staff/profile', { method: 'POST', body: { profile: payload } });
  if (!result.ok) {
    const message = result.code === 'role-unverified' ? c().staff.profile.readonly
      : result.code === 'profile-identity-review-required'
        ? (c().staff.profile.identityReview ?? c().staff.profile.invalid)
        : c().staff.profile.invalid;
    setState('profile-message', message, 'error');
    return;
  }
  profileData = result.profile;
  profileDraft = false;
  renderProfile();
  setState('profile-message', c().staff.profile.saved, 'ok');
}

function reportValue(label, value) {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = String(value);
  return [dt, dd];
}

function renderReport() {
  const host = byId('report-body');
  if (!host) return;
  host.replaceChildren();
  if (!reportData?.ok) {
    setState('report-message', reportData?.code === 'analytics-unauthorized'
      ? c().staff.reports.unauthorized : c().staff.reports.notRecorded, 'error');
    return;
  }
  const copy = c().staff.reports;
  const m = reportData.measures ?? {};
  const rows = [
    [copy.submitted, m.consultationsSubmitted?.count],
    [copy.booked, m.callbacksBooked?.count],
    [copy.completed, m.consultationsCompleted?.count],
    [copy.followUps, m.followUpsCompleted?.count],
    [copy.cancellations, m.cancellations?.count],
    [copy.intake, m.measuredUsage?.intakeFormsSubmitted ?? 0],
    [copy.usage, `${m.measuredUsage?.intakeFormsSubmitted ?? 0}`],
    [copy.notRecorded, m.attended?.state === 'not-recorded' ? 'attended · billed · paid' : ''],
    [copy.estimated, m.estimatedTimeSaved?.state === 'not-calculated' ? copy.estimated : ''],
  ];
  for (const [label, value] of rows) {
    if (value === undefined || value === '' || value === null) continue;
    host.append(...reportValue(label, value));
  }
  setState('report-message', reportData.period ? `${reportData.period.from} → ${reportData.period.to}` : '');
}

async function loadReport() {
  const day = byId('report-day').value || todayValue();
  byId('report-day').value = day;
  const result = await api(`/api/staff/analytics?day=${encodeURIComponent(day)}`);
  reportData = result;
  renderReport();
}

async function exportReport() {
  const day = byId('report-day').value || todayValue();
  const batchId = `local-${day.replaceAll('-', '')}-${Date.now().toString(36)}`;
  const result = await api('/api/staff/analytics/export', {
    method: 'POST',
    body: { day, batchId, revision: 1 },
  });
  if (!result.ok) {
    setState('report-message', result.code === 'analytics-unauthorized'
      ? c().staff.reports.unauthorized : c().staff.reports.notRecorded, 'error');
    return;
  }
  const batch = result.batch ?? result;
  const blob = new Blob([JSON.stringify(batch, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `aggregate-${batch.batchId ?? 'export'}-r${batch.revision ?? 1}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  setState('report-message', c().staff.reports.exported, 'ok');
}

function leaveWorkspace() {
  csrf = '';
  session = null;
  current = null;
  blocks = [];
  queueItems = [];
  waitingCount = 0;
  lastBadge = 0;
  badgeReady = false;
  caseToken += 1;
  caseDrafts.clear();
  byId('complete-panel').dataset.id = '';
  byId('note-body').value = '';
  byId('complete-note').value = '';
  if (poller) clearInterval(poller);
  poller = null;
  show('workspace', false);
  show('login-panel', true);
  show('badge', false);
  show('nav-case', false);
  setWorkspaceChrome(false);
  renderQueue();
}

async function enterWorkspace(result) {
  csrf = result.csrf;
  session = {
    pharmacyId: result.pharmacyId,
    username: result.username ?? byId('username').value,
    pharmacyName: result.pharmacyName ?? '',
  };
  sessionRole = result.role ?? null;
  text('pharmacy-name', session.pharmacyName || c().staff.title);
  show('login-panel', false);
  show('workspace', true);
  setWorkspaceChrome(true);
  setMode(mode);
  if (!selectedDate) {
    selectedDate = todayValue();
    byId('staff-date').value = selectedDate;
  }
  if (!byId('block-start').value) byId('block-start').value = defaultBlockStart();
  if (poller) clearInterval(poller);
  // Badge and booking poll while the page is open; that is the whole delivery mechanism.
  poller = setInterval(() => { void loadBadge(); if (current) void refreshCase(); }, 20000);
  setSync('checking');
  await Promise.all([loadQueue(), loadBadge(), loadBlocks(), loadWaiting(), loadBackupStatus(), loadPublicIntake()]);
  setSync('online');
  renderSettings();
  void loadAccounts();
}

async function loadPublicIntake() {
  const result = await api('/api/staff/intake/cases');
  const list = byId('public-intake-list');
  if (!list) return;
  list.replaceChildren();
  const copy = c().staff.publicIntake;
  if (!result.ok) {
    text('public-intake-empty', copy.empty);
    return;
  }
  const cases = (result.cases ?? []).filter((entry) => entry.status === 'active' || entry.status === 'submitted');
  show('public-intake-empty', cases.length === 0);
  for (const entry of cases) {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${entry.ref} · ${entry.status === 'active' ? copy.active : copy.submitted} · ${new Date(entry.expiresAt).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' })}`;
    row.append(label);
    if (entry.status === 'active') {
      const extend = document.createElement('button');
      extend.type = 'button';
      extend.className = 'secondary';
      extend.textContent = copy.extend;
      extend.addEventListener('click', async () => {
        const answer = await api(`/api/staff/intake/cases/${entry.ref}/extend`, { method: 'POST', body: { ttlMs: 15 * 60 * 1000 } });
        text('public-intake-message', answer.ok ? copy.extended : (answer.code ?? ''));
        loadPublicIntake();
      });
      const revoke = document.createElement('button');
      revoke.type = 'button';
      revoke.className = 'secondary';
      revoke.textContent = copy.revoke;
      revoke.addEventListener('click', async () => {
        if (!confirm(copy.confirmRevoke)) return;
        const answer = await api(`/api/staff/intake/cases/${entry.ref}/revoke`, { method: 'POST', body: {} });
        text('public-intake-message', answer.ok ? copy.revoked : (answer.code ?? ''));
        loadPublicIntake();
      });
      row.append(extend, revoke);
    } else {
      const tracking = document.createElement('button');
      tracking.type = 'button';
      tracking.className = 'secondary';
      tracking.textContent = copy.tracking;
      tracking.addEventListener('click', async () => {
        const answer = await api(`/api/staff/intake/cases/${entry.ref}/tracking`, { method: 'POST', body: {} });
        text('public-intake-message', answer.ok ? copy.reissued : (answer.code ?? ''));
        if (answer.ok && answer.tracking?.token && answer.keyId) {
          // Staff copy a fresh read-only link only after an explicit click; it is never in the queue
          // payload. The link carries the key this authenticated connector session proved, so a relay
          // that substitutes its own directory key cannot satisfy it.
          const url = `${CENTRAL}/intake.html#t=${session.pharmacyId}:${answer.keyId}:${answer.tracking.token}`;
          try { await navigator.clipboard.writeText(url); } catch { /* manual copy below */ }
        } else if (answer.ok) {
          // Older connector: never fall back to a link without the key binding.
          text('public-intake-message', 'tracking-link-unavailable');
        }
        loadPublicIntake();
      });
      row.append(tracking);
    }
    list.append(row);
  }
}

function showQueue() {
  document.body.classList.remove('case-open');
  show('consultations-panel', true);
  show('case-panel', false);
  show('nav-case', false);
  text('queue-title', c().staff.waitingList);
  byId('queue-title').focus();
  void loadQueue();
  void loadBadge();
  void loadWaiting();
  void loadPublicIntake();
}

async function markRead(consultationId) {
  const result = await api('/api/staff/notifications/read', { method: 'POST', body: { consultationId } });
  // Reload instead of zeroing: other unread cases must keep their badge.
  if (result.ok) await loadBadge();
}

async function addNote() {
  if (!current) return;
  const id = current.consultation.id;
  const body = byId('note-body').value.trim();
  if (!body) return setState('note-message', c().staff.completeRequired, 'error');
  const result = await api(`/api/staff/consultations/${id}/notes`, { method: 'POST', body: { body } });
  // A response for a case the pharmacist has left must not paint another case's notes.
  if (!current || current.consultation.id !== id) return;
  if (!result.ok) return setState('note-message', writeFailed(result, c().staff.completeRequired), 'error');
  byId('note-body').value = '';
  setState('note-message', c().staff.noteSaved, 'ok');
  renderNotes(result.notes ?? []);
}

async function completeCase() {
  if (!current) return;
  const id = current.consultation.id;
  const note = byId('complete-note').value.trim();
  if (!note) return setState('complete-message', c().staff.completeRequired, 'error');
  const result = await api(`/api/staff/consultations/${id}/complete`, {
    method: 'POST',
    body: { note, followUp: byId('follow-up').checked },
  });
  // The case may have been switched or the session may have ended while the write was in flight.
  if (!current || current.consultation.id !== id) {
    await Promise.all([loadQueue(), loadWaiting(), loadBadge()]);
    return;
  }
  if (!result.ok) {
    return setState('complete-message', result.code === 'note-required' ? c().staff.completeRequired : writeFailed(result, c().staff.none), 'error');
  }
  current.consultation.status = result.status;
  setState('complete-message', c().staff.completedMsg, 'ok');
  await Promise.all([loadQueue(), loadWaiting(), loadBadge()]);
  // Re-read the case so the heading, the recorded note and the hidden completion panel agree with
  // the server instead of a locally patched status.
  await refreshCase();
}

// ---- settings: encrypted local backup ----
function backupError(code) {
  const map = {
    'backup-unavailable': c().settings.backupUnavailable,
    'backup-invalid': c().settings.backupInvalid,
    'backup-foreign': c().settings.backupForeign,
    'restore-unconfirmed': c().settings.backupConfirmRequired,
    'busy': c().calendar.busy,
    'rate-limited': c().settings.backupRateLimited,
  };
  return map[code] ?? c().calendar.loadError;
}

async function loadBackupStatus() {
  const result = await api('/api/staff/backup/status');
  if (!result.ok) {
    backupReady = false;
    setState('backup-message', backupError(result.code), 'error');
    renderSettings();
    return;
  }
  backupReady = result.available === true;
  text('backup-snapshot', result.lastSnapshotAt
    ? `${c().settings.backupLastSnapshot}: ${submittedLabel(result.lastSnapshotAt)} · ${result.snapshotCount}`
    : c().settings.backupNoSnapshot);
  if (!backupReady) setState('backup-message', c().settings.backupUnavailable, 'error');
  renderSettings();
}

async function createBackup() {
  if (!backupReady) return;
  setState('backup-message', c().settings.backupWorking);
  const result = await api('/api/staff/backup/export', { method: 'POST', body: {} });
  if (!result.ok) return setState('backup-message', backupError(result.code), 'error');
  const blob = new Blob([JSON.stringify(result.envelope)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = result.filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  setState('backup-message', c().settings.backupCreated, 'ok');
}

function previewCounts(counts) {
  return [
    `${counts.consultations} ${c().staff.case}`,
    `${counts.notes} ${c().staff.notes}`,
    `${counts.notifications} ${c().staff.notifications}`,
    `${counts.blocks} ${c().calendar.windows}`,
  ].join(' · ');
}

async function previewBackup(file) {
  if (!backupReady || !file) return;
  pendingBackup = null;
  show('backup-apply', false);
  setState('backup-message', c().settings.backupWorking);
  let envelope;
  try {
    envelope = JSON.parse(await file.text());
  } catch {
    return setState('backup-message', c().settings.backupInvalid, 'error');
  }
  const result = await api('/api/staff/backup/restore', {
    method: 'POST', body: { envelope, preview: true },
  });
  if (!result.ok) return setState('backup-message', backupError(result.code), 'error');
  pendingBackup = envelope;
  show('backup-apply', true);
  setState('backup-message', `${c().settings.preview}: ${previewCounts(result.preview)}`, 'ok');
}

async function applyBackup() {
  if (!backupReady || !pendingBackup) return;
  if (!byId('backup-confirm').checked) return setState('backup-message', c().settings.backupConfirmRequired, 'error');
  setState('backup-message', c().settings.backupWorking);
  const result = await api('/api/staff/backup/restore', {
    method: 'POST', body: { envelope: pendingBackup, confirm: true },
  });
  byId('backup-file').value = '';
  byId('backup-confirm').checked = false;
  pendingBackup = null;
  show('backup-apply', false);
  if (!result.ok) return setState('backup-message', backupError(result.code), 'error');
  setState('backup-message', `${c().settings.backupRestored} · ${c().settings.backupSnapshot}: ${result.snapshot}`, 'ok');
  current = null;
  show('case-panel', false);
  show('consultations-panel', true);
  await Promise.all([loadQueue(), loadWaiting(), loadBlocks(), loadBadge(), loadBackupStatus()]);
}

function openSettings() {
  const dialog = byId('settings-dialog');
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  renderSettings();
  void loadBackupStatus();
  void loadProfile();
  void loadReport();
}

function closeSettings() {
  const dialog = byId('settings-dialog');
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

async function boot() {
  setupLanguages();
  setupTheme();
  setupNotifications();
  applyLanguage();
  setupReset();
  byId('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await api('/api/staff/login', {
      method: 'POST',
      body: { username: byId('username').value, password: byId('password').value },
    });
    if (!result.ok) {
      const message = result.code === 'rate-limited' ? (c().staff.rateLimited ?? c().staff.wrong) : c().staff.wrong;
      return setState('login-message', message, 'error');
    }
    setState('login-message', '');
    await enterWorkspace(result);
  });
  byId('logout').addEventListener('click', async () => {
    const result = await api('/api/staff/logout', { method: 'POST', body: {} });
    if (result.ok || result.code === 'unauthenticated') leaveWorkspace();
  });
  byId('refresh').addEventListener('click', () => {
    setSync('checking');
    Promise.all([loadQueue(), loadBadge(), loadBlocks(), loadWaiting()])
      .then(() => setSync('online'))
      .catch(() => setSync('offline'));
  });
  byId('add-note').addEventListener('click', addNote);
  byId('complete-button').addEventListener('click', completeCase);
  byId('block-create').addEventListener('click', () => { void createBlocks(); });
  byId('notify-enable').addEventListener('click', () => { void toggleNotifications(); });
  byId('back-to-queue').addEventListener('click', showQueue);
  byId('nav-consultations').addEventListener('click', () => { setMode('consultations'); showQueue(); });
  byId('nav-newrx').addEventListener('click', () => { setMode('newRx'); showQueue(); });
  byId('nav-followup').addEventListener('click', () => {
    setMode('followup');
    show('consultations-panel', true);
    show('case-panel', false);
    void loadQueue();
    byId('queue-title').focus();
  });
  byId('queue-search').addEventListener('input', () => {
    queueSearch = byId('queue-search').value;
    // A real debounce timer: the previous attempt stored the id on a string and cleared nothing.
    if (queueSearchTimer) clearTimeout(queueSearchTimer);
    queueSearchTimer = setTimeout(() => { void loadQueue(); }, 250);
  });
  byId('nav-qr-new').addEventListener('click', () => { void quickCounterQr(); });
  byId('case-new').addEventListener('click', () => { void createNewRxCase(); });
  byId('lab-add').addEventListener('click', () => { void addLab(); });
  byId('assist-save').addEventListener('click', () => { void saveAssist(); });
  byId('review-attest').addEventListener('click', () => { void attestReview(); });
  byId('followup-add').addEventListener('click', addFollowUp);
  byId('invitation-create').addEventListener('click', () => { void createInvitation(); });
  byId('invitation-revoke').addEventListener('click', () => { void revokeInvitation(); });
  byId('invitation-copy').addEventListener('click', async () => {
    if (!lastQr) return;
    try {
      await navigator.clipboard.writeText(lastQr.url);
      setState('invitation-message', c().invitation.copied, 'ok');
    } catch {
      setState('invitation-message', lastQr.url);
    }
  });
  byId('invitation-print').addEventListener('click', showPatientSheet);
  // A plain show/hide toggle: it must not change what is submitted or log the value anywhere.
  byId('password-toggle').addEventListener('click', () => {
    const input = byId('password');
    const shown = input.type === 'password';
    input.type = shown ? 'text' : 'password';
    const button = byId('password-toggle');
    button.setAttribute('aria-pressed', String(shown));
    button.textContent = shown
      ? (lang === 'fr' ? 'Masquer' : 'Hide')
      : (lang === 'fr' ? 'Afficher' : 'Show');
    input.focus();
  });
  byId('nav-calendar').addEventListener('click', () => {
    setMode('calendar');
    show('calendar-panel', true);
    byId('calendar-panel').scrollIntoView({ block: 'start' });
    byId('calendar-title').focus();
  });
  byId('nav-case').addEventListener('click', () => {
    if (!current) return;
    show('consultations-panel', false);
    show('case-panel', true);
    show('nav-case', true);
    byId('case-title').focus();
  });
  byId('waiting-open').addEventListener('click', () => {
    queueStatus = 'submitted';
    showQueue();
  });
  byId('badge').addEventListener('click', () => {
    queueStatus = 'submitted';
    showQueue();
  });
  byId('date-prev').addEventListener('click', () => showDay(-1));
  byId('date-next').addEventListener('click', () => showDay(1));
  byId('date-today').addEventListener('click', () => {
    selectedDate = todayValue();
    byId('staff-date').value = selectedDate;
    void loadBlocks();
  });
  byId('staff-date').addEventListener('change', () => {
    selectedDate = byId('staff-date').value || todayValue();
    void loadBlocks();
  });
  byId('settings-open').addEventListener('click', openSettings);
  byId('profile-save').addEventListener('click', () => { void saveProfile(); });
  byId('report-refresh').addEventListener('click', () => { void loadReport(); });
  byId('report-export').addEventListener('click', () => { void exportReport(); });
  byId('settings-close').addEventListener('click', closeSettings);
  byId('theme-select').addEventListener('change', () => {
    applyTheme(byId('theme-select').value);
    storage.set('consultation:staff-theme', theme);
  });
  byId('backup-create').addEventListener('click', () => { void createBackup(); });
  byId('backup-restore').addEventListener('click', () => byId('backup-file').click());
  byId('backup-file').addEventListener('change', () => { void previewBackup(byId('backup-file').files?.[0]); });
  byId('backup-apply').addEventListener('click', () => { void applyBackup(); });

  const sessionInfo = await api('/api/staff/session');
  if (sessionInfo.ok) {
    await enterWorkspace(sessionInfo);
  } else {
    show('login-panel', true);
    setWorkspaceChrome(false);
  }
}

boot();
