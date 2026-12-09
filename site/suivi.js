// Patient-facing resume page for a local zero-knowledge submission. The capaability lives in the
// URL fragment and never reaches the relay; only the one-way status hash is sent as a query value.
import { followupCopy, statusLabel } from '/consultation-followup-copy.js';

const $ = (id) => document.getElementById(id);
const STEPS = ['patient_form', 'tech_confirmed', 'pharmacist_eval', 'intervention', 'follow_up', 'completed'];
const TERMINAL = new Set(['done', 'cancelled', 'refused', 'unreachable']);
const LOCALES = new Set(['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant']);
const HEX32 = /^[a-f0-9]{32}$/;
const HEX16_64 = /^[a-f0-9]{16,64}$/;
const HEX64 = /^[a-f0-9]{64}$/;

const fragment = new URLSearchParams(location.hash.slice(1));
const mailboxId = fragment.get('mb') ?? '';
const submissionId = fragment.get('sid') ?? '';
const statusKey = fragment.get('k') ?? '';
const statusAuth = fragment.get('a') ?? '';
const caseCode = (fragment.get('cc') ?? '').slice(0, 12);
const pharmacyName = (fragment.get('pn') ?? '').slice(0, 160);
const locale = LOCALES.has(fragment.get('l') ?? '') ? fragment.get('l') : 'fr';
const copy = followupCopy(locale);

document.documentElement.lang = locale;
$('suivi-title').textContent = copy.patientOverviewTitle || 'Suivi de votre demande';
$('suivi-progress-title').textContent = copy.progressTitle || 'Progression de votre consultation';
$('suivi-new-request').textContent = locale === 'en' ? 'New request' : 'Nouvelle demande';
$('suivi-refresh').textContent = locale === 'en' ? 'Refresh' : 'Actualiser';
$('suivi-subtitle').textContent = pharmacyName
  ? pharmacyName
  : (locale === 'en' ? 'Live status of your request.' : 'État de votre demande.');

const valid = /^pub-[a-f0-9]{32}$/.test(mailboxId)
  && HEX16_64.test(submissionId)
  && HEX64.test(statusKey)
  && HEX64.test(statusAuth);

let timer = null;
let inFlight = false;
let cryptoModule = null;

function showError(message) {
  const error = $('suivi-error');
  if (!error) return;
  error.textContent = message || '';
  error.hidden = !message;
}

function stepDone(workflowSteps, key) {
  if (!workflowSteps) return false;
  if (workflowSteps[key] === true) return true;
  return key === 'intervention' && workflowSteps.intervention !== true && workflowSteps.documentation === true;
}

function labels() {
  return [copy.stepForm, copy.stepTech, copy.stepEval, copy.stepIntervention, copy.stepFollowup, copy.stepDone];
}

function renderProgress(workflowSteps, refused) {
  const list = $('suivi-progress');
  const done = STEPS.map((key) => stepDone(workflowSteps, key));
  const current = done.findIndex((value) => !value);
  list.replaceChildren();
  const captions = labels();
  STEPS.forEach((key, index) => {
    const item = document.createElement('li');
    const nodeMark = document.createElement('span');
    nodeMark.className = 'step-node';
    const caption = document.createElement('span');
    caption.className = 'step-caption';
    caption.textContent = captions[index] || key;
    const sub = document.createElement('span');
    sub.className = 'step-status';
    const state = done[index]
      ? 'done'
      : index === current
        ? (refused ? 'refused' : 'current')
        : 'pending';
    item.dataset.state = state;
    sub.textContent = state === 'done'
      ? (copy.stepDoneSub ?? '')
      : state === 'refused'
        ? (copy.stepRefusedSub ?? '')
        : state === 'current'
          ? (copy.stepCurrentSub ?? '')
          : (copy.stepPendingSub ?? '');
    item.append(nodeMark, caption, sub);
    list.append(item);
  });
}

function renderStatus(data) {
  const card = $('suivi-card');
  if (card) card.hidden = false;
  const refused = data.state === 'refused';
  renderProgress(data.workflowSteps ?? { patient_form: true }, refused);
  $('suivi-status').textContent = statusLabel(copy, data.state || 'received');
  $('suivi-status').dataset.status = data.state || 'received';
  if (caseCode) {
    $('suivi-subtitle').textContent = pharmacyName
      ? `${pharmacyName} · ${caseCode}`
      : `${copy.caseCodeLabel ?? 'Demande'} · ${caseCode}`;
  }
  if (data.appointmentAt) {
    const appointment = new Date(Number(data.appointmentAt));
    if (Number.isFinite(appointment.getTime())) {
      $('suivi-appointment').hidden = false;
      $('suivi-appointment').textContent = `${copy.callback ?? 'Rendez-vous'} : ${appointment.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}`;
    }
  } else {
    $('suivi-appointment').hidden = true;
  }
  const summary = data.interventionSummary?.text;
  if (summary) {
    $('suivi-summary').hidden = false;
    $('suivi-summary').textContent = summary;
  } else {
    $('suivi-summary').hidden = true;
  }
  const updated = data.updatedAt ? new Date(data.updatedAt) : null;
  $('suivi-updated').textContent = updated && Number.isFinite(updated.getTime())
    ? `${copy.notifyUpdated ?? ''} ${updated.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}`
    : '';
}

function stopPolling() {
  if (timer) clearInterval(timer);
  timer = null;
}

function showExpired() {
  stopPolling();
  showError(locale === 'en'
    ? 'This tracking link has expired or is no longer valid. Contact the pharmacy.'
    : 'Ce lien de suivi a expiré ou n’est plus valide. Contactez la pharmacie.');
  $('suivi-card').hidden = true;
}

async function loadCrypto() {
  if (cryptoModule) return cryptoModule;
  cryptoModule = await import('/relay/v1/vault-crypto.js');
  return cryptoModule;
}

async function poll() {
  if (!valid || inFlight) return;
  inFlight = true;
  try {
    const url = `/api/remote-vault/public-inbox/status/${mailboxId}/${submissionId}?auth=${statusAuth}`;
    const response = await fetch(url, { cache: 'no-store' });
    if (response.status === 404) {
      showExpired();
      return;
    }
    if (!response.ok) return;
    const payload = await response.json().catch(() => null);
    if (!payload?.ok) return;
    if (payload.pending || !payload.envelope) {
      renderStatus({ state: 'received', workflowSteps: { patient_form: true } });
      return;
    }
    const crypto = await loadCrypto();
    if (typeof crypto?.openPublicStatus !== 'function') return;
    let opened;
    try {
      opened = await crypto.openPublicStatus(statusKey, submissionId, payload.envelope);
    } catch {
      showError(locale === 'en'
        ? 'This status could not be verified.'
        : 'Ce suivi n’a pas pu être vérifié.');
      return;
    }
    showError('');
    renderStatus(opened);
    if (TERMINAL.has(opened.state)) stopPolling();
  } catch {
    // Keep the last rendered status; the next poll retries.
  } finally {
    inFlight = false;
  }
}

if (!valid) {
  showError(locale === 'en'
    ? 'This tracking link is incomplete or invalid. Open the link from your receipt.'
    : 'Ce lien de suivi est incomplet ou invalide. Ouvrez le lien de votre reçu.');
  stopPolling();
} else {
  void poll();
  timer = setInterval(() => { void poll(); }, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void poll();
  });
}
