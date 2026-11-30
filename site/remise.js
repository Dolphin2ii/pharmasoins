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
let previewToken = null;
let previewTimer = null;
let claimed = false;
let archivedSource = null;
let busy = false;
let navigation = 0;

const messages = {
  'patient-access-required': copy.inaccessible,
  'handoff-disabled': copy.closed,
  expired: copy.expired,
  revoked: copy.revoked,
  'claimed-locked': followup.claimedLocked,
  'claimed-immutable': followup.claimedLocked,
};

const say = (code) => { $('message').textContent = messages[code] || copy.invalid; };
const buttons = ['patient', 'professional', 'preview', 'replace', 'revoke', 'recover-request', 'delete-form', 'addendum-add', 'create-new-code', 'preview-owner-enable', 'preview-owner-close'];

function clearPreview() {
  clearTimeout(previewTimer);
  previewTimer = null;
  $('preview-panel').hidden = true;
  for (const name of ['preview-fields', 'preview-banner', 'preview-subtext', 'preview-expiry', 'preview-title']) $(name).replaceChildren();
}

function clearDetails() {
  $('patient-details').hidden = true;
  $('preview-panel').hidden = true;
  $('patient-actions').hidden = true;
  $('preview-owner').hidden = true;
  $('preview-owner-result').hidden = true;
  $('preview-owner-consent').checked = false;
  $('preview-owner-status').textContent = '';
  clearTimeout(previewTimer);
  previewTimer = null;
  $('replacement').hidden = true;
  $('new-code-block').hidden = true;
  $('addendum-block').hidden = true;
  $('addenda-block').hidden = true;
  archivedSource = null;
  claimed = false;
  $('new-code-storage').checked = false;
  $('new-code-share').checked = false;
  $('new-code-consents').hidden = false;
  $('create-new-code').hidden = false;
  for (const name of ['answers', 'status-history', 'recovery-output', 'prepared-status', 'copy-status',
    'receiving-pharmacy', 'followup-expiry', 'qr-validity', 'code-notice', 'claimed-notice', 'addendum-status', 'addenda',
    'new-code-message'])
    $(name).replaceChildren();
  $('replacement-link').removeAttribute('href');
  $('replacement-link').textContent = '';
  $('replacement-qr').width = 0;
  $('addendum-text').value = '';
}

function updateReference() {
  navigation += 1;
  busy = false;
  clearDetails();
  const fragment = new URLSearchParams(location.hash.slice(1));
  const valid = (key) => /^[a-f0-9]{64}$/.test(fragment.get(key) ?? '') ? fragment.get(key) : null;
  ref = valid('r');
  caseId = ref ? null : valid('case');
  previewToken = valid('p');
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  for (const id of buttons) $(id).disabled = false;
  $('choices').hidden = !ref && !caseId && !previewToken;
  $('choose-prompt').hidden = !ref && !caseId && !previewToken;
  $('claim-options').hidden = true;
  $('professional').hidden = false;
  $('patient').hidden = false;
  if (!ref && !caseId && !previewToken) say('invalid');
  else $('message').textContent = '';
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
      $('new-code-share').checked = false;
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

async function previewFetch(payload) {
  try {
    const response = await fetch('/relay/v1/preview', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store',
    });
    return await response.json();
  } catch {
    return { ok: false, code: 'preview-unavailable' };
  }
}

function fieldLabels(form, definition) {
  const values = [];
  const category = definition.intent.values.find((option) => option.value === form.intent);
  if (category) values.push([definition.intent.label, category.label]);
  const course = form.answers?.course;
  if (course) {
    const question = definition.questions.find((item) => item.id === 'course');
    values.push([question?.label ?? followup.fieldCourse, question?.values?.find((option) => option.value === course)?.label ?? course]);
  }
  if (Number.isInteger(form.answers?.intensity)) values.push([followup.fieldIntensity, String(form.answers.intensity) + '/10']);
  return values;
}

function paintOwnerPreview(form, definition) {
  const values = fieldLabels(form, definition);
  $('preview-owner-title').textContent = followup.previewOwnerTitle;
  $('preview-owner-fields').textContent = values.length
    ? followup.previewOwnerFields + ' ' + values.map(([label, value]) => label + ' : ' + value).join(' · ')
    : followup.previewOwnerFields;
  $('preview-owner-consent-label').textContent = followup.previewConsent;
  $('preview-owner-notice').textContent = followup.previewNotice.replace('{time}',
    new Date(Date.now() + 5 * 60_000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
  $('preview-owner-enable').textContent = followup.previewActivate;
  $('preview-owner-close').textContent = followup.previewClose;
}

$('preview-owner-enable').addEventListener('click', async () => {
  if (!ref) return;
  const before = navigation;
  if (!$('preview-owner-consent').checked) {
    $('preview-owner-status').textContent = followup.previewConsent;
    $('preview-owner-consent').focus();
    return;
  }
  $('preview-owner-enable').disabled = true;
  const result = await handoffFetch('preview-enable', { ref, consent: true });
  if (before !== navigation) return;
  $('preview-owner-enable').disabled = false;
  if (!result.ok) {
    $('preview-owner-status').textContent = followup.previewUnavailable;
    return;
  }
  $('preview-owner-link').href = result.previewUrl;
  $('preview-owner-link').textContent = result.previewUrl;
  $('preview-owner-qr').setAttribute('aria-label', copy.qrLabel);
  drawHandoff($('preview-owner-qr'), result.previewMatrix);
  $('preview-owner-result').hidden = false;
  $('preview-owner-status').textContent = followup.previewEnabled.replace('{time}', followupDate(result.expiresAt, locale));
});

$('preview-owner-close').addEventListener('click', async () => {
  if (!ref) return;
  const before = navigation;
  const result = await handoffFetch('preview-close', { ref });
  if (before !== navigation) return;
  $('preview-owner-result').hidden = true;
  $('preview-owner-consent').checked = false;
  $('preview-owner-status').textContent = result.ok ? followup.previewClosed : followup.previewUnavailable;
});

$('preview').addEventListener('click', async () => {
  if (!previewToken) {
    $('message').textContent = followup.previewUnavailable;
    return;
  }
  const nav = navigation;
  $('preview').disabled = true;
  const result = await previewFetch({ previewToken });
  $('preview').disabled = false;
  if (nav !== navigation) return;
  if (!result.ok) {
    $('message').textContent = followup.previewUnavailable;
    return;
  }
  $('choices').hidden = true;
  $('claim-options').hidden = true;
  $('preview-title').textContent = followup.previewButton;
  $('preview-banner').textContent = followup.previewBanner;
  $('preview-subtext').textContent = followup.previewSubtext;
  const fields = $('preview-fields');
  fields.replaceChildren();
  if (result.preview.categoryLabel) {
    const dt = document.createElement('dt'); dt.textContent = followup.fieldCategory; fields.append(dt);
    const dd = document.createElement('dd'); dd.textContent = result.preview.categoryLabel; fields.append(dd);
  }
  if (result.preview.courseLabel) {
    const dt = document.createElement('dt'); dt.textContent = followup.fieldCourse; fields.append(dt);
    const dd = document.createElement('dd'); dd.textContent = result.preview.courseLabel; fields.append(dd);
  }
  if (Number.isInteger(result.preview.intensity)) {
    const dt = document.createElement('dt'); dt.textContent = followup.fieldIntensity; fields.append(dt);
    const dd = document.createElement('dd'); dd.textContent = String(result.preview.intensity) + '/10'; fields.append(dd);
  }
  $('preview-expiry').textContent = followup.validUntil + ' ' + followupDate(result.expiresAt, locale);
  $('preview-register').textContent = followup.claimCta;
  $('preview-signin').textContent = followup.claimSignin;
  const remember = () => {
    if (ref) { try { sessionStorage.setItem('ps_pending_claim_ref', ref); } catch { /* storage blocked */ } }
  };
  $('preview-register').onclick = remember;
  $('preview-signin').onclick = remember;
  $('preview-panel').hidden = false;
  $('preview-panel').focus?.();
  previewTimer = setTimeout(() => {
    clearPreview();
    $('choices').hidden = false;
    $('choose-prompt').hidden = false;
  }, Math.max(0, result.expiresAt - Date.now()));
});

async function openPatient(data, before) {
  const { form, status, history: historyEntries, pharmacy, availableUntil, qrExpiresAt, addenda = [] } = data;
  const localized = await handoffFetch('config?lang=' + encodeURIComponent(locale));
  const recoveryEnabled = form.identity.email && (await handoffFetch('pharmacy-config')).ok;
  if (before !== navigation) return;
  if (!localized.ok) return say(localized.code);
  if (data.caseId) caseId = data.caseId;
  claimed = Boolean(pharmacy);
  $('message').textContent = '';
  const statusLine = ({ state, updatedAt }) => statusLabel(followup, state) + ' · ' + followupDate(updatedAt, locale);
  $('prepared-status').textContent = statusLine(status);
  const receiving = $('receiving-pharmacy');
  receiving.hidden = !pharmacy;
  if (pharmacy) receiving.textContent = followup.pharmacy + ' · ' + pharmacy.name + ' · ' + pharmacy.address;
  $('followup-expiry').textContent = followup.availableUntil + ' ' + followupDate(availableUntil, locale);
  $('qr-validity').textContent = ref ? followup.validUntil + ' ' + followupDate(qrExpiresAt, locale) : '';
  $('code-notice').textContent = ref ? followup.codeNoHealth : '';
  $('preview-owner').hidden = claimed || !ref;
  if (!claimed && ref) paintOwnerPreview(form, localized.definition);
  if (!claimed && ref && data.previewActive) {
    $('preview-owner-result').hidden = false;
    $('preview-owner-status').textContent = followup.previewEnabled.replace('{time}', followupDate(data.previewExpiresAt, locale));
  }
  $('claimed-notice').hidden = !claimed;
  $('claimed-notice').textContent = claimed ? followup.claimedNotice : '';
  $('new-request').hidden = !claimed;
  $('new-request').textContent = followup.newRequest;
  $('new-request').href = '/intake?lang=' + encodeURIComponent(locale);
  $('patient-actions').hidden = claimed;
  $('edit-answers').hidden = claimed;
  $('delete-form').hidden = claimed;
  if (caseId) $('edit-answers').href = '/intake?lang=' + encodeURIComponent(locale) + '&modifier=' + caseId;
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
  $('qr-actions').hidden = claimed || !ref;
  $('patient-details').hidden = false;
  $('prepared-status').focus();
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
$('new-code-share-label').textContent = copy.share;
$('addendum-text').placeholder = followup.addendumPlaceholder;
updateReference();
addEventListener('hashchange', updateReference);
$('patient').textContent = followup.patientCta;
$('professional').textContent = followup.professionalCta;
$('preview').textContent = followup.previewButton;
$('choose-prompt').textContent = followup.choosePrompt;
$('claim-register').textContent = followup.claimCta;
$('claim-signin').textContent = followup.claimSignin;
$('claim-register').addEventListener('click', () => {
  if (ref) { try { sessionStorage.setItem('ps_pending_claim_ref', ref); } catch { /* storage blocked */ } }
});
$('claim-signin').addEventListener('click', () => {
  if (ref) { try { sessionStorage.setItem('ps_pending_claim_ref', ref); } catch { /* storage blocked */ } }
});
$('saved-link').textContent = followup.saved;
$('saved-link').href = followupUrl('/demandes', locale);
$('recover-request').textContent = followup.makeRecovery;
$('replace').textContent = copy.replaceCode;
$('revoke').textContent = copy.revokeCode;
$('patient').addEventListener('click', () => void action(ref ? 'patient' : 'followup', openPatient));
$('recover-request').addEventListener('click', () => void action('recover', ({ proof }) => {
  const link = document.createElement('a');
  link.href = followupUrl('/demandes', locale, '#recuperer=' + proof);
  link.textContent = followup.openRecovery;
  $('recovery-output').replaceChildren(followup.simulated + ' · ', link);
  $('recovery-output').focus();
}));
$('professional').addEventListener('click', async () => {
  if (!ref) {
    $('message').textContent = followup.previewUnavailable;
    return;
  }
  const before = navigation;
  $('professional').disabled = true;
  const config = await handoffFetch('pharmacy-config');
  if (before !== navigation) return;
  if (!config.ok) {
    $('professional').disabled = false;
    $('message').textContent = copy.professionalClosed;
    $('message').focus();
    return;
  }
  const account = await handoffFetch('pharmacy-self');
  if (before !== navigation) return;
  $('professional').disabled = false;
  if (account.ok) {
    location.assign('/tableau#r=' + ref);
    return;
  }
  try { sessionStorage.setItem('ps_pending_claim_ref', ref); } catch { /* storage blocked */ }
  $('claim-options').hidden = false;
});
$('delete-form').addEventListener('click', () => void action('delete', () => {
  history.replaceState(null, '', location.pathname + location.search);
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
  if (!$('new-code-storage').checked || !$('new-code-share').checked) {
    $('new-code-message').textContent = followup.renewConsentsRequired;
    (!$('new-code-storage').checked ? $('new-code-storage') : $('new-code-share')).focus();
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
    $('new-code-share').checked = false;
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
    ref = nextRef;
    caseId = null;
    history.replaceState(null, '', location.pathname + location.search + '#r=' + ref);
    $('new-code-block').hidden = true;
    $('new-code-storage').checked = false;
    $('new-code-share').checked = false;
    $('choices').hidden = true;
    await openPatient(view, navigation);
    if (nav !== navigation) return;
    $('replacement-link').href = result.url;
    $('replacement-link').textContent = result.url;
    $('show-code').textContent = copy.show;
    $('replacement-qr').setAttribute('aria-label', copy.qrLabel);
    $('replacement-note').textContent = copy.qrNotice;
    drawHandoff($('replacement-qr'), result.matrix);
    $('replacement').hidden = false;
    $('message').textContent = copy.show;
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
  history.replaceState(null, '', location.pathname + location.search + '#r=' + ref);
  $('replacement-link').href = result.url;
  $('replacement-link').textContent = result.url;
  $('show-code').textContent = copy.show;
  $('replacement-qr').setAttribute('aria-label', copy.qrLabel);
  $('replacement-note').textContent = copy.qrNotice;
  drawHandoff($('replacement-qr'), result.matrix);
  $('replacement').hidden = false;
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
