import { handoffCopy } from '/consultation-handoff-copy.js';
import { drawHandoff, handoffFetch } from '/consultation-handoff.js';
import { renderAddenda, renderAnswers } from '/consultation-display.js';
import { followupCopy, followupDate, followupUrl, preferredFollowupLocale, statusLabel } from '/consultation-followup-copy.js';

const $ = (id) => document.getElementById(id);
const locale = preferredFollowupLocale();
document.documentElement.lang = locale;
const copy = handoffCopy(locale);
const followup = followupCopy(locale);
let ref;
let caseId;
let claimed = false;
let archivedSource = null;
let busy = false;
let navigation = 0;
let lastTrackSignature = null;
let lastTrackState = null;
let lastApptAt = null;
let lastHasSummary = false;
let pollTimer = null;

const messages = {
  'patient-access-required': copy.inaccessible,
  'handoff-disabled': copy.closed,
  expired: copy.expired,
  revoked: copy.revoked,
  'claimed-locked': followup.claimedLocked,
  'claimed-immutable': followup.claimedLocked,
};

const say = (code) => { $('message').textContent = messages[code] || copy.invalid; };
const buttons = ['replace', 'revoke', 'recover-request', 'delete-form', 'addendum-add', 'create-new-code'];
const PROGRESS_STEPS = ['patient_form', 'tech_confirmed', 'pharmacist_eval', 'intervention', 'documentation', 'follow_up', 'completed'];
const PROGRESS_COPY = ['stepForm', 'stepTech', 'stepEval', 'stepIntervention', 'stepDoc', 'stepFollowup', 'stepDone'];

function whenText(value) {
  if (value === undefined || value === null || value === '') return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'America/Toronto', dateStyle: 'full', timeStyle: 'short',
    }).format(date);
  } catch {
    return followupDate(value, locale);
  }
}

// The two public numbers are the only callable links; the wording after them comes from the
// patient-language catalog and never claims a response delay.
function paintEmergency(node) {
  if (!node) return;
  node.replaceChildren();
  node.append(followup.emergencyBannerLead ?? '');
  const urgent = document.createElement('a');
  urgent.href = 'tel:911';
  urgent.textContent = '911';
  node.append(urgent, followup.emergencyBannerMid ?? '');
  const info = document.createElement('a');
  info.href = 'tel:811';
  info.textContent = '811';
  node.append(info, followup.emergencyBannerTail ?? '');
}

function clearQr() {
  $('replacement').hidden = true;
  $('replacement-link').removeAttribute('href');
  $('replacement-link').textContent = '';
  $('replacement-note').textContent = '';
  $('show-code').textContent = '';
  $('copy-status').textContent = '';
  $('replacement-qr').width = 0;
}

function clearDetails() {
  $('patient-details').hidden = true;
  if ($('apercu-panel')) $('apercu-panel').hidden = true;
  if ($('apercu-pin-box')) $('apercu-pin-box').hidden = true;
  if ($('apercu-pin-input')) $('apercu-pin-input').value = '';
  if ($('apercu-pin-status')) $('apercu-pin-status').textContent = '';
  if ($('apercu-answers')) {
    $('apercu-answers').replaceChildren();
    $('apercu-answers').hidden = true;
  }
  if ($('apercu-banner')) $('apercu-banner').textContent = '';
  if ($('apercu-subtext')) $('apercu-subtext').textContent = '';
  if ($('apercu-signup')) { $('apercu-signup').hidden = false; $('apercu-signup').href = '/inscription'; }
  if ($('apercu-signin')) { $('apercu-signin').hidden = false; $('apercu-signin').href = '/connexion'; }
  if ($('apercu-vault')) { $('apercu-vault').hidden = true; $('apercu-vault').href = '/tableau'; }
  $('patient-actions').hidden = true;
  $('replacement').hidden = true;
  $('new-code-block').hidden = true;
  $('addendum-block').hidden = true;
  $('addenda-block').hidden = true;
  $('patient-tracking-card').hidden = true;
  $('intervention-summary-block').hidden = true;
  $('patient-followups-block').hidden = true;
  $('email-receipt-box').hidden = true;
  if ($('patient-notify-box')) $('patient-notify-box').hidden = true;
  if ($('patient-notify-btn')) $('patient-notify-btn').disabled = false;
  if (pollTimer && typeof clearInterval === 'function') clearInterval(pollTimer);
  pollTimer = null;
  lastTrackSignature = null;
  lastTrackState = null;
  lastApptAt = null;
  lastHasSummary = false;
  archivedSource = null;
  claimed = false;
  $('new-code-storage').checked = false;
  $('new-code-consents').hidden = false;
  $('create-new-code').hidden = false;
  for (const name of ['answers', 'status-history', 'recovery-output', 'prepared-status', 'copy-status',
    'receiving-pharmacy', 'followup-expiry', 'qr-validity', 'code-notice', 'claimed-notice', 'addendum-status', 'addenda',
    'new-code-message', 'patient-emergency', 'patient-case-code', 'patient-appointment-banner', 'patient-wait-position',
    'patient-wait-note', 'patient-progress-list', 'patient-notify-btn', 'patient-notify-status', 'intervention-summary-title',
    'intervention-summary-meta', 'intervention-summary-text', 'patient-followups-title', 'patient-followups-list',
    'email-receipt-btn', 'email-receipt-status'])
    $(name)?.replaceChildren();
  $('replacement-link').removeAttribute('href');
  $('replacement-link').textContent = '';
  $('replacement-qr').width = 0;
  if ($('local-receipt')) $('local-receipt').hidden = true;
  if ($('local-pin-box')) $('local-pin-box').hidden = true;
  if ($('local-copy-status')) $('local-copy-status').textContent = '';
  if ($('local-qr')) $('local-qr').width = 0;
  $('addendum-text').value = '';
}

const APERCU_INTENTS = {
  fr: {
    symptoms: 'Nouveaux symptômes ou malaise',
    renewal: 'Renouvellement / modification d’ordonnance',
    'chronic-followup': 'Suivi d’une condition chronique',
    prevention: 'Prévention ou vaccination',
    other: 'Autre demande',
  },
  en: {
    symptoms: 'New symptoms or discomfort',
    renewal: 'Prescription renewal / change',
    'chronic-followup': 'Chronic condition follow-up',
    prevention: 'Prevention or vaccination',
    other: 'Other request',
  },
};

const APERCU_COURSE = {
  fr: { sudden: 'Apparition soudaine', progressive: 'Apparition progressive', unknown: 'Inconnue' },
  en: { sudden: 'Sudden onset', progressive: 'Gradual onset', unknown: 'Unknown' },
};

const APERCU_BINARY = {
  fr: { yes: 'Oui', no: 'Non', 'not-applicable': 'Sans objet', undisclosed: 'Non précisé' },
  en: { yes: 'Yes', no: 'No', 'not-applicable': 'Not applicable', undisclosed: 'Not specified' },
};

function bindApercuLinks(pendingRef, hashKey, { allowVault = false, signupVisible = true } = {}) {
  const hashSuffix = `#${hashKey}=${encodeURIComponent(pendingRef)}`;
  const wire = (node, base) => {
    if (!node) return;
    node.href = base + hashSuffix;
    node.onclick = () => {
      try { sessionStorage.setItem('ps_pending_claim_ref', pendingRef); } catch { /* storage blocked */ }
    };
  };
  if ($('apercu-signup')) $('apercu-signup').hidden = !signupVisible;
  if ($('apercu-vault')) $('apercu-vault').hidden = !allowVault;
  wire($('apercu-signup'), '/inscription');
  wire($('apercu-signin'), '/connexion');
  wire($('apercu-vault'), '/tableau');
}

function renderApercuData(preview, pendingRef, hashKey = 'r', { allowVault = false } = {}) {
  const panel = $('apercu-panel');
  if (!panel) return;
  const langKey = locale === 'en' ? 'en' : 'fr';
  const intents = APERCU_INTENTS[langKey];
  const courses = APERCU_COURSE[langKey];
  const binaries = APERCU_BINARY[langKey];
  $('apercu-banner').textContent = followup.previewBanner || 'Aperçu partiel. La demande n’a pas été acceptée.';
  $('apercu-subtext').textContent = followup.previewSubtext || '';
  if ($('apercu-signup')) $('apercu-signup').textContent = followup.claimCta || 'Créer un compte pharmacie et assurer le suivi';
  if ($('apercu-signin')) $('apercu-signin').textContent = followup.claimSignin || 'J’ai déjà un compte — Se connecter';

  const list = $('apercu-answers');
  list.replaceChildren();
  const addRow = (label, val) => {
    if (val === undefined || val === null || val === '') return;
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = String(val);
    list.append(dt, dd);
  };
  const a = preview?.answers ?? {};
  const ctx = preview?.clinicalContext ?? {};
  const categoryLabels = { consultation: 'Consultation', voyage: langKey === 'en' ? 'Travel health' : 'Santé voyage', vaccination: 'Vaccination' };
  addRow(langKey === 'en' ? 'Reference' : 'Référence', preview?.caseCode);
  if (a.category && categoryLabels[a.category]) {
    addRow(langKey === 'en' ? 'Clinical category' : 'Catégorie clinique', categoryLabels[a.category]);
  }
  addRow(followup.fieldCategory || (langKey === 'en' ? 'Category' : 'Catégorie'), intents[preview?.intent] || preview?.intent);
  addRow(langKey === 'en' ? 'Reason' : 'Motif de consultation', a.reason);
  if (Array.isArray(a.dynamicQa)) {
    for (const qa of a.dynamicQa) {
      if (!qa?.question || !qa?.answer) continue;
      const flag = qa.isRedFlag && /^(oui|yes)\b/i.test(String(qa.answer))
        ? (langKey === 'en' ? ' [Attention]' : ' [Drapeau rouge]')
        : '';
      addRow(qa.question, `${qa.answer}${flag}`);
    }
  }
  addRow(langKey === 'en' ? 'Onset' : 'Début', a.onset);
  addRow(followup.fieldCourse || (langKey === 'en' ? 'Course' : 'Évolution'), courses[a.course] || a.course);
  addRow(followup.fieldIntensity || (langKey === 'en' ? 'Intensity' : 'Intensité'),
    Number.isInteger(a.intensity) ? `${a.intensity} / 10` : null);
  addRow(langKey === 'en' ? 'Location' : 'Localisation', a.location);
  addRow(langKey === 'en' ? 'Characteristics' : 'Caractéristiques', a.quality);
  addRow(langKey === 'en' ? 'Associated symptoms' : 'Symptômes associés', a.associated);
  addRow(langKey === 'en' ? 'Tried so far' : 'Mesures essayées', a.tried);
  addRow(langKey === 'en' ? 'Product in question' : 'Produit concerné', a.product);
  addRow(langKey === 'en' ? 'Allergies' : 'Allergies', ctx.allergies);
  addRow(langKey === 'en' ? 'Intolerances' : 'Intolérances', ctx.intolerances);
  addRow(langKey === 'en' ? 'Pregnancy' : 'Grossesse', binaries[ctx.pregnant] || null);
  addRow(langKey === 'en' ? 'Breastfeeding' : 'Allaitement', binaries[ctx.breastfeeding] || null);
  list.hidden = !list.children.length;

  bindApercuLinks(pendingRef, hashKey, { allowVault, signupVisible: true });
  panel.hidden = false;
  $('apercu-banner').focus?.();
}

async function openQrScan(qrValue, qrKind) {
  const nav = navigation;
  const hashKey = qrKind === 'vault-qr' ? 'v' : 'q';
  const forwardTo = (basePath) => {
    try {
      sessionStorage.setItem('ps_pending_claim_ref', qrValue);
      location.replace(basePath);
    } catch {
      location.replace(`${basePath}#${hashKey}=${encodeURIComponent(qrValue)}`);
    }
  };
  const config = await handoffFetch('pharmacy-config');
  if (nav !== navigation) return;
  if (config.ok) {
    const account = await handoffFetch('pharmacy-self');
    if (nav !== navigation) return;
    forwardTo(account.ok ? '/tableau' : '/connexion');
    return;
  }
  if (!String(location?.protocol ?? '').startsWith('http')) {
    $('message').textContent = copy.professionalClosed;
    $('message').focus?.();
    return;
  }
  try {
    const { detectVaultState } = await import('/vault-adapters.js');
    if (nav !== navigation) return;
    const vaultState = await detectVaultState();
    if (nav !== navigation) return;
    if (qrKind === 'pin-qr' && !vaultState.lan?.available && !vaultState.hasMeta && $('apercu-panel')) {
      $('apercu-banner').textContent = followup.previewBanner || 'Aperçu partiel. La demande n’a pas été acceptée.';
      $('apercu-subtext').textContent = followup.previewSubtext || '';
      $('apercu-pin-box').hidden = false;
      $('apercu-answers').hidden = true;
      bindApercuLinks(qrValue, 'q', { allowVault: true, signupVisible: true });
      $('apercu-panel').hidden = false;
      $('apercu-pin-unlock').onclick = async () => {
        const pin = ($('apercu-pin-input')?.value ?? '').trim();
        if (!pin) {
          $('apercu-pin-status').textContent = 'Entrez le NIP à 6 chiffres fourni par le patient.';
          return;
        }
        $('apercu-pin-unlock').disabled = true;
        try {
          const { decodePinQr } = await import('/relay/v1/vault-crypto.js');
          const decoded = await decodePinQr(qrValue, pin);
          if (nav !== navigation) return;
          const form = decoded?.form ?? {};
          $('apercu-pin-status').textContent = '';
          renderApercuData({
            locale: form.locale === 'en' ? 'en' : 'fr',
            intent: form.intent ?? null,
            answers: form.answers ?? {},
            clinicalContext: {
              allergies: form.identity?.allergies || form.answers?.allergies || null,
              intolerances: form.identity?.intolerances || form.answers?.intolerances || null,
              pregnant: form.identity?.pregnant ?? null,
              breastfeeding: form.identity?.breastfeeding ?? null,
            },
          }, qrValue, 'q', { allowVault: true });
        } catch {
          $('apercu-pin-status').textContent = 'NIP invalide ou code QR illisible.';
        } finally {
          if ($('apercu-pin-unlock')) $('apercu-pin-unlock').disabled = false;
        }
      };
      return;
    }
    forwardTo(vaultState.hasMeta ? '/connexion' : '/inscription');
  } catch {
    $('message').textContent = copy.professionalClosed;
    $('message').focus?.();
  }
}

async function openLocalReceipt(localId) {
  const nav = navigation;
  if (!String(location?.protocol ?? '').startsWith('http')) {
    say('invalid');
    return;
  }
  try {
    const [{ deleteLocalHandoff, getLocalHandoff }, { qrMatrixAuto }, { downloadQrPng }] = await Promise.all([
      import('/consultation-local.js'),
      import('/relay/v1/qr.js'),
      import('/consultation-handoff.js'),
    ]);
    if (nav !== navigation) return;
    const entry = getLocalHandoff(localId);
    if (!entry) { say('invalid'); return; }
    $('local-receipt').hidden = false;
    $('local-heading').textContent = entry.kind === 'pin-qr'
      ? 'Présentez ce code QR et ce NIP au comptoir'
      : 'Présentez ce code QR au comptoir';
    const stamp = whenText(entry.createdAt);
    $('local-meta').textContent = [entry.reason, stamp, entry.pharmacyName].filter(Boolean).join(' · ');
    const qrTarget = entry.url || entry.payload;
    drawHandoff($('local-qr'), qrMatrixAuto(qrTarget).rows);
    $('local-qr').setAttribute('aria-label', copy.qrLabel);
    if (entry.kind === 'pin-qr' && entry.pin) {
      $('local-pin-box').hidden = false;
      $('local-pin-code').textContent = String(entry.pin).replace(/^(\d{3})(\d{3})$/, '$1 $2');
    } else {
      $('local-pin-box').hidden = true;
    }
    $('local-requests').href = followupUrl('/demandes', locale);
    $('local-new').href = followupUrl('/formulaire', locale);
    $('local-download').onclick = () => {
      const fileName = entry.kind === 'vault-qr' ? 'pharmasoins-comptoir-qr.png' : 'pharmasoins-demande-qr.png';
      downloadQrPng($('local-qr'), fileName);
    };
    $('local-copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(qrTarget);
        $('local-copy-status').textContent = copy.copied;
      } catch {
        $('local-copy-status').textContent = '';
      }
    };
    $('local-delete').onclick = () => {
      deleteLocalHandoff(entry.id);
      $('local-receipt').hidden = true;
      history.replaceState(null, '', location.pathname + location.search);
      $('message').textContent = followup.deleted;
      $('message').focus?.();
    };
    $('local-heading').focus?.();
  } catch {
    say('invalid');
  }
}

async function openScan(scanRef) {
  const nav = navigation;
  const config = await handoffFetch('pharmacy-config');
  if (nav !== navigation) return;
  if (!config.ok) {
    $('message').textContent = copy.professionalClosed;
    $('message').focus?.();
    return;
  }
  const account = await handoffFetch('pharmacy-self');
  if (nav !== navigation) return;
  if (account.ok) {
    try {
      sessionStorage.setItem('ps_pending_claim_ref', scanRef);
      location.replace('/tableau');
    } catch {
      location.replace('/tableau#r=' + scanRef);
    }
    return;
  }
  const preview = await handoffFetch('preview', { ref: scanRef });
  if (nav !== navigation) return;
  if (preview.ok && preview.preview && $('apercu-panel')) {
    renderApercuData(preview.preview, scanRef, 'r', { allowVault: false });
    return;
  }
  if (preview.code === 'already-claimed' && $('apercu-panel')) {
    $('message').textContent = 'Cette demande est déjà prise en charge. Connectez-vous si elle appartient à votre pharmacie.';
    $('apercu-answers').hidden = true;
    $('apercu-banner').textContent = followup.claimedLocked || '';
    $('apercu-subtext').textContent = '';
    bindApercuLinks(scanRef, 'r', { allowVault: false, signupVisible: false });
    $('apercu-panel').hidden = false;
    $('message').focus?.();
    return;
  }
  say(preview.code);
}

async function openCase(id) {
  const nav = navigation;
  const result = await handoffFetch('followup', { caseId: id });
  if (nav !== navigation) return;
  if (!result.ok) {
    say(result.code);
    if (['expired', 'revoked'].includes(result.code)) {
      await offerArchive(result.code === 'revoked' ? 'revokedNew' : 'expiredNew', { caseId: id });
    }
    return;
  }
  await openPatient(result, nav);
  if (nav === navigation && !claimed && (result.revoked || result.expired)) {
    await offerArchive(result.revoked ? 'revokedNew' : 'expiredNew', { caseId: id });
  }
}

function updateReference() {
  navigation += 1;
  busy = false;
  clearDetails();
  clearQr();
  const fragment = new URLSearchParams(location.hash.slice(1));
  const valid = (key) => /^[a-f0-9]{64}$/.test(fragment.get(key) ?? '') ? fragment.get(key) : null;
  ref = valid('r');
  caseId = ref ? null : valid('case');
  const qRaw = (fragment.get('q') ?? '').trim();
  const vRaw = (fragment.get('v') ?? '').trim();
  const qrValue = (!ref && !caseId)
    ? (qRaw.startsWith('PSQ1:') ? qRaw : (vRaw.startsWith('PSV1:') ? vRaw : null))
    : null;
  const qrKind = qrValue?.startsWith('PSV1:') ? 'vault-qr' : (qrValue ? 'pin-qr' : null);
  const localId = (!ref && !caseId && !qrValue) ? (fragment.get('local') ?? '').trim() || null : null;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  for (const id of buttons) $(id).disabled = false;
  $('message').textContent = '';
  if (ref) { void openScan(ref); return; }
  if (caseId) { void openCase(caseId); return; }
  if (qrValue) { void openQrScan(qrValue, qrKind); return; }
  if (localId) { void openLocalReceipt(localId); return; }
  say('invalid');
}

async function offerArchive(messageKey, payload = ref ? { ref } : { caseId }) {
  const nav = navigation;
  const sourceRef = ref;
  const sourceCase = caseId;
  const result = await handoffFetch('archive', payload);
  const activeChanged = Boolean(ref || caseId) && (ref !== sourceRef || caseId !== sourceCase);
  if (nav !== navigation || activeChanged) return;
  if (!result.ok) {
    if (result.code === 'expired') {
      archivedSource = null;
      $('new-code-storage').checked = false;
      $('new-code-consents').hidden = true;
      $('new-code-message').textContent = followup.archivedUnavailable;
      $('create-new-code').hidden = true;
      $('new-code-block').hidden = false;
    } else {
      say(result.code);
    }
    return;
  }
  archivedSource = { nav, payload, activeRef: sourceRef, activeCase: sourceCase };
  $('new-code-consents').hidden = false;
  $('new-code-message').textContent = messageKey ? followup[messageKey] : '';
  $('create-new-code').textContent = followup.createNewCode;
  $('create-new-code').hidden = false;
  $('new-code-block').hidden = false;
  if (messageKey) $('new-code-message').focus?.();
}

async function action(name, done, payload = ref ? { ref } : { caseId }) {
  if (busy || (!ref && !caseId)) return;
  const before = navigation;
  busy = true;
  for (const id of buttons) $(id).disabled = true;
  $('message').textContent = '';
  const result = await handoffFetch(name, payload);
  try {
    if (before !== navigation) return;
    if (result.ok) await done(result, before);
    else if (result.code === 'intake-unavailable' && name === 'replace') $('message').textContent = copy.createFailed;
    else if (['expired', 'revoked'].includes(result.code)) {
      $('message').textContent = followup[result.code === 'revoked' ? 'revokedNew' : 'expiredNew'];
      await offerArchive(result.code === 'revoked' ? 'revokedNew' : 'expiredNew');
    } else say(result.code);
  } finally {
    if (before === navigation) {
      busy = false;
      for (const id of buttons) $(id).disabled = false;
      if ($('message').textContent) $('message').focus();
    }
  }
}

function trackingSignature(data) {
  const steps = PROGRESS_STEPS.map((key) => (data?.workflowSteps?.[key] === true ? '1' : '0')).join('');
  const fus = Array.isArray(data?.followUps)
    ? data.followUps.map((f) => `${f.id ?? ''}:${f.status ?? ''}:${f.dueOn ?? ''}`).join(',')
    : '';
  return [
    data?.status?.state ?? '',
    data?.appointmentAt ?? '',
    data?.waitPosition?.position ?? '',
    steps,
    data?.interventionSummary?.text ? '1' : '0',
    fus,
  ].join('|');
}

function isCaseTerminal(data) {
  return Boolean(data?.expired || data?.revoked || ['done', 'cancelled', 'unreachable'].includes(data?.status?.state));
}

function syncNotifyUi(data) {
  const box = $('patient-notify-box');
  const btn = $('patient-notify-btn');
  const status = $('patient-notify-status');
  if (!box || !btn || !status) return;
  if (typeof Notification !== 'function' || !caseId || isCaseTerminal(data)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if (Notification.permission === 'granted') {
    btn.textContent = followup.notifyActive;
    btn.disabled = true;
    status.textContent = followup.notifyHintOpenTab;
  } else if (Notification.permission === 'denied') {
    btn.textContent = followup.notifyEnable;
    btn.disabled = true;
    status.textContent = followup.notifyDenied;
  } else {
    btn.textContent = followup.notifyEnable;
    btn.disabled = false;
    status.textContent = followup.notifyHintOpenTab;
  }
}

function emitTrackingNotification(prevAppt, prevSummary, nextData) {
  if (typeof Notification !== 'function' || Notification.permission !== 'granted') return;
  const body = !prevSummary && nextData?.interventionSummary?.text
    ? followup.notifySummaryReady
    : (!prevAppt && nextData?.appointmentAt
      ? followup.notifyApptConfirmed
      : `${followup.notifyUpdated} ${statusLabel(followup, nextData?.status?.state)}`);
  try {
    new Notification('PharmaSoins', {
      body,
      tag: 'pharmasoins-case-' + (nextData?.caseCode || 'update'),
    });
  } catch { /* notifications blocked or unsupported in this browser */ }
}

async function pollTrackingUpdate() {
  if (!caseId) return;
  const nav = navigation;
  const next = await handoffFetch('followup', { caseId }).catch(() => null);
  if (nav !== navigation || !next?.ok) return;
  if (isCaseTerminal(next)) {
    if (pollTimer && typeof clearInterval === 'function') clearInterval(pollTimer);
    pollTimer = null;
  }
  const nextSig = trackingSignature(next);
  if (lastTrackSignature !== null && nextSig !== lastTrackSignature) {
    const prevAppt = lastApptAt;
    const prevSummary = lastHasSummary;
    await openPatient(next, nav, { preserveFocus: true });
    if (nav === navigation) emitTrackingNotification(prevAppt, prevSummary, next);
  }
}

async function openPatient(data, before, { preserveFocus = false } = {}) {
  const { form, status, history: historyEntries, pharmacy, availableUntil, qrExpiresAt, addenda = [],
    caseCode = null, appointmentAt = null, waitPosition = null, workflowSteps = null,
    interventionSummary = null, followUps = [] } = data;
  const localized = await handoffFetch('config?lang=' + encodeURIComponent(locale));
  const recoveryEnabled = form.identity.email && (await handoffFetch('pharmacy-config')).ok;
  if (before !== navigation) return;
  if (!localized.ok) return say(localized.code);
  if (data.caseId) caseId = data.caseId;
  claimed = Boolean(pharmacy);
  $('message').textContent = '';
  const statusLine = ({ state, updatedAt }) => statusLabel(followup, state) + ' · ' + followupDate(updatedAt, locale);
  $('prepared-status').textContent = statusLine(status);
  paintEmergency($('patient-emergency'));
  const receiving = $('receiving-pharmacy');
  receiving.hidden = !pharmacy;
  if (pharmacy) receiving.textContent = followup.pharmacy + ' · ' + pharmacy.name + ' · ' + pharmacy.address;
  // Tracking: the case reference, a confirmed appointment or a ranked waitlist position, then the
  // seven workflow steps. The first unfinished step is the current one.
  const caseBadge = $('patient-case-code');
  caseBadge.hidden = !caseCode;
  caseBadge.textContent = caseCode ? followup.caseCodeLabel + ' · ' + caseCode : '';
  $('patient-progress-title').textContent = followup.progressTitle;
  const appointmentText = appointmentAt ? whenText(appointmentAt) : '';
  $('patient-appointment-banner').hidden = !appointmentText;
  $('patient-appointment-banner').textContent = appointmentText ? followup.confirmedAppt + ' · ' + appointmentText : '';
  const waiting = !appointmentAt && waitPosition?.position ? waitPosition : null;
  $('patient-wait-position').hidden = !waiting;
  $('patient-wait-note').hidden = !waiting;
  $('patient-wait-position').textContent = waiting
    ? followup.waitPosition.replace('{pos}', String(waiting.position)).replace('{total}', String(waiting.totalWaiting))
    : '';
  $('patient-wait-note').textContent = waiting ? followup.waitPriorityNote : '';
  const progressList = $('patient-progress-list');
  progressList.replaceChildren();
  if (workflowSteps) {
    const done = PROGRESS_STEPS.map((key) => workflowSteps[key] === true);
    const current = done.findIndex((value) => !value);
    PROGRESS_STEPS.forEach((key, index) => {
      const item = document.createElement('li');
      item.textContent = followup[PROGRESS_COPY[index]];
      item.dataset.state = done[index] ? 'done' : index === current ? 'current' : 'pending';
      progressList.append(item);
    });
  }
  $('patient-tracking-card').hidden = !(caseCode || claimed || workflowSteps);
  if (interventionSummary?.text) {
    $('intervention-summary-title').textContent = followup.interventionTitle;
    $('print-patient-summary').textContent = followup.interventionPrint;
    $('intervention-summary-meta').textContent = [
      interventionSummary.actType,
      interventionSummary.recordedAt ? whenText(interventionSummary.recordedAt) : null,
    ].filter(Boolean).join(' · ');
    $('intervention-summary-text').textContent = interventionSummary.text;
    $('intervention-summary-block').hidden = false;
  } else {
    $('intervention-summary-block').hidden = true;
  }
  const followupsList = $('patient-followups-list');
  followupsList.replaceChildren();
  $('patient-followups-title').textContent = followup.followupsTitle;
  let followupCount = 0;
  for (const entry of Array.isArray(followUps) ? followUps : []) {
    const item = document.createElement('li');
    item.append([followupDate(entry.dueOn, locale), entry.appointmentAt ? whenText(entry.appointmentAt) : null,
      entry.actType, entry.occurrenceIndex && entry.plannedCount
        ? entry.occurrenceIndex + '/' + entry.plannedCount : null].filter(Boolean).join(' · '));
    const badge = document.createElement('span');
    badge.className = 'urgency-pill';
    badge.dataset.status = entry.status === 'completed' ? 'completed' : 'pending';
    badge.textContent = entry.status === 'completed' ? followup.followupCompleted : followup.followupPending;
    item.append(' ', badge);
    followupsList.append(item);
    followupCount += 1;
  }
  $('patient-followups-block').hidden = followupCount === 0;
  $('email-receipt-box').hidden = !(data.hasEmail && caseId);
  $('email-receipt-btn').textContent = followup.emailSend;
  $('email-receipt-status').textContent = '';
  $('followup-expiry').textContent = followup.availableUntil + ' ' + followupDate(availableUntil, locale);
  $('qr-validity').textContent = data.ref ? followup.validUntil + ' ' + followupDate(qrExpiresAt, locale) : '';
  $('code-notice').textContent = data.ref ? followup.codeNoHealth : '';
  $('claimed-notice').hidden = !claimed;
  $('claimed-notice').textContent = claimed ? followup.claimedNotice : '';
  $('new-request').hidden = !claimed;
  $('new-request').textContent = followup.newRequest;
  $('new-request').href = '/formulaire?lang=' + encodeURIComponent(locale);
  $('patient-actions').hidden = claimed;
  $('edit-answers').hidden = claimed;
  $('delete-form').hidden = claimed;
  if (caseId) $('edit-answers').href = '/formulaire?lang=' + encodeURIComponent(locale) + '&modifier=' + caseId;
  const timeline = $('status-history');
  timeline.replaceChildren(...historyEntries.map((entry) => {
    const item = document.createElement('li');
    item.textContent = statusLine(entry);
    return item;
  }));
  timeline.hidden = !historyEntries.length;
  renderAnswers($('answers'), form, localized.definition, { maskRamq: true, locale });
  renderAddenda($('addenda'), addenda, locale, followup.addendumPrefix);
  $('addenda-block').hidden = !addenda.length;
  $('addendum-block').hidden = !claimed;
  $('replace').hidden = claimed;
  $('revoke').hidden = claimed;
  $('recovery-output').replaceChildren();
  $('recover-request').hidden = !recoveryEnabled || claimed;
  $('qr-actions').hidden = claimed || !data.ref;
  $('patient-details').hidden = false;
  if (!preserveFocus) $('prepared-status').focus();
  lastTrackSignature = trackingSignature(data);
  lastTrackState = data?.status?.state ?? null;
  lastApptAt = data?.appointmentAt ?? null;
  lastHasSummary = Boolean(data?.interventionSummary?.text);
  syncNotifyUi(data);
  if (caseId && !isCaseTerminal(data) && !pollTimer && typeof setInterval === 'function') {
    pollTimer = setInterval(() => { void pollTrackingUpdate(); }, 30_000);
  } else if ((!caseId || isCaseTerminal(data)) && pollTimer) {
    if (typeof clearInterval === 'function') clearInterval(pollTimer);
    pollTimer = null;
  }
  if (data.ref && data.qr) {
    ref = data.ref;
    $('replacement').hidden = false;
    $('show-code').textContent = copy.show;
    $('replacement-link').href = data.qr.url;
    $('replacement-link').textContent = data.qr.url;
    $('replacement-note').textContent = copy.qrNotice;
    $('replacement-qr').setAttribute('aria-label', copy.qrLabel);
    drawHandoff($('replacement-qr'), data.qr.matrix);
  }
}

$('handoff-title').textContent = copy.title;
$('new-request').textContent = followup.newRequest;
$('addendum-title').textContent = followup.addendumTitle;
$('addendum-help').textContent = followup.addendumHelp;
$('addendum-label').textContent = followup.addendumTitle;
$('addendum-add').textContent = followup.addendumAdd;
$('addenda-title').textContent = followup.addendaTitle;
$('delete-form').textContent = followup.deleteForm;
$('delete-form').title = followup.deleteConfirm;
$('edit-answers').textContent = followup.editAnswers;
$('new-code-storage-label').textContent = copy.storage;
$('addendum-text').placeholder = followup.addendumPlaceholder;
$('saved-link').textContent = followup.saved;
$('saved-link').href = followupUrl('/demandes', locale);
$('recover-request').textContent = followup.makeRecovery;
$('replace').textContent = copy.replaceCode;
$('revoke').textContent = copy.revokeCode;
$('patient-progress-title').textContent = followup.progressTitle;
$('patient-followups-title').textContent = followup.followupsTitle;
$('print-patient-summary').textContent = followup.interventionPrint;
$('email-receipt-btn').textContent = followup.emailSend;
$('print-patient-summary').addEventListener('click', () => {
  try { window.print(); } catch { /* printing unavailable in this browser */ }
});
$('email-receipt-btn').addEventListener('click', async () => {
  if (!caseId) return;
  const status = $('email-receipt-status');
  $('email-receipt-btn').disabled = true;
  const result = await handoffFetch('email-receipt', { caseId, origin: location.origin });
  $('email-receipt-btn').disabled = false;
  status.textContent = result?.ok
    ? (result.simulated === true ? followup.emailSimulated : followup.emailSent)
    : followup.emailFailed;
});
$('patient-notify-btn')?.addEventListener('click', () => {
  if (typeof Notification !== 'function') {
    if ($('patient-notify-status')) $('patient-notify-status').textContent = followup.notifyUnsupported;
    return;
  }
  Notification.requestPermission().then(() => {
    syncNotifyUi(lastTrackState ? { status: { state: lastTrackState } } : {});
  }).catch(() => {
    if ($('patient-notify-status')) $('patient-notify-status').textContent = followup.notifyUnsupported;
  });
});
document.addEventListener?.('visibilitychange', () => {
  if (document.visibilityState === 'visible' && caseId) void pollTrackingUpdate();
});
updateReference();
addEventListener('hashchange', updateReference);
$('recover-request').addEventListener('click', () => void action('recover', ({ proof }) => {
  const link = document.createElement('a');
  link.href = followupUrl('/demandes', locale, '#recuperer=' + proof);
  link.textContent = followup.openRecovery;
  $('recovery-output').replaceChildren(followup.simulated + ' · ', link);
  $('recovery-output').focus();
}));
$('delete-form').addEventListener('click', () => void action('delete', () => {
  history.replaceState(null, '', location.pathname + location.search);
  clearQr();
  updateReference();
  $('message').textContent = followup.deleted;
  $('message').focus();
}));
$('addendum-add').addEventListener('click', async () => {
  const text = $('addendum-text').value.trim();
  if (!text || busy) return;
  busy = true;
  $('addendum-add').disabled = true;
  const result = await handoffFetch('addendum', { ...(ref ? { ref } : { caseId }), text });
  busy = false;
  $('addendum-add').disabled = false;
  if (result.ok) {
    $('addendum-text').value = '';
    $('addendum-status').textContent = followup.addendumAdded;
    renderAddenda($('addenda'), result.addenda, locale, followup.addendumPrefix);
    $('addenda-block').hidden = !result.addenda.length;
  } else {
    $('addendum-status').textContent = followup.addendumFailed;
  }
});
$('create-new-code').addEventListener('click', async () => {
  const source = archivedSource;
  if (!source || source.nav !== navigation || busy) return;
  if (!$('new-code-storage').checked) {
    $('new-code-message').textContent = followup.renewConsentsRequired;
    $('new-code-storage').focus();
    return;
  }
  const nav = navigation;
  const sameRoute = () => {
    if (nav !== navigation || archivedSource !== source) return false;
    if (source.activeRef) return ref === source.activeRef;
    if (source.activeCase) return caseId === source.activeCase;
    return !ref && !caseId;
  };
  const refuseRenewal = (code) => {
    archivedSource = null;
    $('new-code-storage').checked = false;
    $('new-code-consents').hidden = true;
    $('create-new-code').hidden = true;
    $('new-code-block').hidden = false;
    $('new-code-message').textContent = code === 'claimed-immutable' || code === 'claimed-locked'
      ? followup.claimedLocked
      : code === 'patient-access-required' ? copy.inaccessible : followup.archivedUnavailable;
  };
  busy = true;
  $('create-new-code').disabled = true;
  try {
    const attempt = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');
    const session = await handoffFetch('session', {});
    if (!sameRoute()) return;
    const result = session.ok ? await handoffFetch('renew', { ...source.payload, attempt }) : session;
    if (!sameRoute()) return;
    if (!result.ok) {
      if (['expired', 'claimed-immutable', 'claimed-locked', 'patient-access-required', 'request-closed'].includes(result.code)) {
        refuseRenewal(result.code);
      } else {
        $('new-code-message').textContent = copy.createFailed;
      }
      return;
    }
    const nextRef = result.ref;
    const view = await handoffFetch('patient', { ref: nextRef });
    if (!sameRoute()) return;
    if (!view.ok) {
      refuseRenewal(view.code);
      return;
    }
    // The renewal response already carries the receipt rebuilt for this page's origin; prefer it over
    // the patient projection so a proxy that has not been restarted cannot show the apex URL.
    if (result.url && result.matrix) view.qr = { url: result.url, matrix: result.matrix };
    ref = nextRef;
    caseId = view.caseId ?? caseId;
    $('new-code-block').hidden = true;
    $('new-code-storage').checked = false;
    $('new-code-message').textContent = '';
    await openPatient(view, navigation);
    if (nav !== navigation) return;
    // Update the route only once the renewed case is painted, so the URL never leads the screen.
    history.replaceState(null, '', location.pathname + location.search + '#case=' + (caseId ?? ''));
    archivedSource = null;
  } finally {
    if (nav === navigation) {
      busy = false;
      $('create-new-code').disabled = false;
    }
  }
});
$('revoke').addEventListener('click', () => {
  const revokedRef = ref;
  const revokedCase = caseId;
  void action('revoke', () => {
    history.replaceState(null, '', location.pathname + location.search);
    clearQr();
    updateReference();
    $('message').replaceChildren(followup.revokedRetained + ' ');
    const link = document.createElement('a');
    link.href = followupUrl('/demandes', locale);
    link.textContent = followup.saved;
    $('message').append(link);
    $('message').focus();
    void offerArchive(null, revokedRef ? { ref: revokedRef } : { caseId: revokedCase });
  });
});
$('replace').addEventListener('click', () => void action('replace', (result) => {
  ref = result.ref;
  // Keep the owner on the case route: #r= is now the pharmacist scan route, so a refresh from #r=
  // would send the patient into the scan-only redirect instead of their own request.
  history.replaceState(null, '', location.pathname + location.search
    + (caseId ? '#case=' + caseId : '#r=' + ref));
  $('replacement').hidden = false;
  $('show-code').textContent = copy.show;
  $('replacement-link').href = result.url;
  $('replacement-link').textContent = result.url;
  $('replacement-note').textContent = copy.qrNotice;
  $('replacement-qr').setAttribute('aria-label', copy.qrLabel);
  drawHandoff($('replacement-qr'), result.matrix);
  $('show-code').focus();
}));
$('copy-replacement').textContent = copy.copyLink;
$('copy-replacement').addEventListener('click', async () => {
  const before = navigation;
  const link = $('replacement-link');
  try {
    await navigator.clipboard.writeText(link.href);
    if (before === navigation) $('copy-status').textContent = copy.copied;
  } catch {
    if (before === navigation) link.focus();
  }
});
