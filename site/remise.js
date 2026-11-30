import { handoffCopy } from '/consultation-handoff-copy.js';
import { drawHandoff, handoffFetch } from '/consultation-handoff.js';
import { renderAnswers } from '/consultation-display.js';
import { followupCopy, followupDate, followupUrl, preferredFollowupLocale, statusLabel } from '/consultation-followup-copy.js';

const $ = (id) => document.getElementById(id);
const locale = preferredFollowupLocale();
document.documentElement.lang = locale;
const copy = handoffCopy(locale);
const followup = followupCopy(locale);
let ref;
let caseId;
let busy = false;
let navigation = 0;

const messages = {
  'patient-access-required': copy.inaccessible,
  'handoff-disabled': copy.closed,
  expired: copy.expired,
  revoked: copy.revoked,
};

const say = (code) => { $('message').textContent = messages[code] || copy.invalid; };
const buttons = ['patient', 'professional', 'replace', 'revoke', 'recover-request'];

function clearDetails() {
  $('patient-details').hidden = true;
  $('replacement').hidden = true;
  for (const name of ['answers', 'status-history', 'recovery-output', 'prepared-status', 'copy-status',
    'receiving-pharmacy', 'followup-expiry']) $(name).replaceChildren();
  $('replacement-link').removeAttribute('href');
  $('replacement-link').textContent = '';
  $('replacement-qr').width = 0;
}

function updateReference() {
  navigation += 1;
  busy = false;
  clearDetails();
  const fragment = new URLSearchParams(location.hash.slice(1));
  const valid = (key) => /^[a-f0-9]{64}$/.test(fragment.get(key) ?? '') ? fragment.get(key) : null;
  ref = valid('r');
  caseId = ref ? null : valid('case');
  for (const id of buttons) $(id).disabled = false;
  $('choices').hidden = !ref && !caseId;
  $('professional').hidden = !ref;
  if (!ref && !caseId) say('invalid');
  else $('message').textContent = '';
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
    else say(result.code);
  } finally {
    if (before === navigation) {
      busy = false;
      for (const id of buttons) $(id).disabled = false;
      if ($('message').textContent) $('message').focus();
    }
  }
}

async function openPatient(data, before) {
  const { form, status, history: historyEntries, pharmacy, availableUntil, qrExpiresAt } = data;
  const localized = await handoffFetch('config?lang=' + encodeURIComponent(locale));
  const recoveryEnabled = form.identity.email && (await handoffFetch('pharmacy-config')).ok;
  if (before !== navigation) return;
  if (!localized.ok) return say(localized.code);
  $('message').textContent = '';
  const statusLine = ({ state, updatedAt }) => statusLabel(followup, state) + ' · ' + followupDate(updatedAt, locale);
  $('prepared-status').textContent = statusLine(status);
  const receiving = $('receiving-pharmacy');
  receiving.hidden = !pharmacy;
  if (pharmacy) receiving.textContent = followup.pharmacy + ' · ' + pharmacy.name + ' · ' + pharmacy.address;
  $('followup-expiry').textContent = followup.availableUntil + ' ' + followupDate(availableUntil, locale)
    + (ref ? ' · ' + followup.qrUntil + ' ' + followupDate(qrExpiresAt, locale) : '');
  const timeline = $('status-history');
  timeline.replaceChildren(...historyEntries.map((entry) => {
    const item = document.createElement('li');
    item.textContent = statusLine(entry);
    return item;
  }));
  timeline.hidden = !historyEntries.length;
  renderAnswers($('answers'), form, localized.definition, { maskRamq: true, locale });
  $('recovery-output').replaceChildren();
  $('recover-request').hidden = !recoveryEnabled;
  $('qr-actions').hidden = !ref;
  $('patient-details').hidden = false;
  $('prepared-status').focus();
}

$('handoff-title').textContent = copy.title;
updateReference();
addEventListener('hashchange', updateReference);
$('patient').textContent = copy.patientView;
$('professional').textContent = copy.pharmacyView;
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
  const before = navigation;
  $('patient-details').hidden = true;
  if ((await handoffFetch('pharmacy-config')).ok) {
    const account = await handoffFetch('pharmacy-self');
    if (before === navigation) location.assign((account.ok ? '/tableau' : '/connexion') + '#r=' + ref);
  } else if (before === navigation) {
    $('message').textContent = copy.professionalClosed;
    $('message').focus();
  }
});
$('revoke').addEventListener('click', () => void action('revoke', () => {
  history.replaceState(null, '', location.pathname + location.search);
  updateReference();
  $('message').replaceChildren(followup.revokedRetained + ' ');
  const link = document.createElement('a');
  link.href = followupUrl('/demandes', locale);
  link.textContent = followup.saved;
  $('message').append(link);
  $('message').focus();
}));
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
