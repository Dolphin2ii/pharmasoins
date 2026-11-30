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
  $('patient-actions').hidden = true;
  $('replacement').hidden = true;
  $('new-code-block').hidden = true;
  $('addendum-block').hidden = true;
  $('addenda-block').hidden = true;
  archivedSource = null;
  claimed = false;
  $('new-code-storage').checked = false;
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
  const target = account.ok ? '/tableau' : '/connexion';
  try {
    sessionStorage.setItem('ps_pending_claim_ref', scanRef);
    location.replace(target);
  } catch {
    location.replace(target + '#r=' + scanRef);
  }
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
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  for (const id of buttons) $(id).disabled = false;
  $('message').textContent = '';
  if (ref) { void openScan(ref); return; }
  if (caseId) { void openCase(caseId); return; }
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
  $('qr-validity').textContent = data.ref ? followup.validUntil + ' ' + followupDate(qrExpiresAt, locale) : '';
  $('code-notice').textContent = data.ref ? followup.codeNoHealth : '';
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
  $('qr-actions').hidden = claimed || !data.ref;
  $('patient-details').hidden = false;
  $('prepared-status').focus();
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
