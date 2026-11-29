import { HANDOFF_LOCALES } from '/handoff-copy.js';
import { handoffCopy } from '/consultation-handoff-copy.js';
import { drawHandoff, handoffFetch } from '/consultation-handoff.js';
import { consultationStates, renderAnswers } from '/consultation-display.js';

const $ = (id) => document.getElementById(id);
let locale = document.documentElement.lang;
try { locale = localStorage.getItem('aipharmagent.intake.lang') || locale; } catch { /* browser storage disabled */ }
if (!HANDOFF_LOCALES.includes(locale)) locale = 'fr';
document.documentElement.lang = locale;
const copy = handoffCopy(locale);
let ref;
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
  for (const name of ['answers', 'status-history', 'recovery-output', 'prepared-status', 'copy-status']) $(name).replaceChildren();
  $('replacement-link').removeAttribute('href');
  $('replacement-link').textContent = '';
  $('replacement-qr').width = 0;
}

function updateReference() {
  navigation += 1;
  busy = false;
  clearDetails();
  const value = new URLSearchParams(location.hash.slice(1)).get('r');
  ref = /^[a-f0-9]{64}$/.test(value ?? '') ? value : null;
  for (const id of buttons) $(id).disabled = false;
  $('choices').hidden = !ref;
  if (!ref) say('invalid');
  else $('message').textContent = '';
}

async function action(name, done) {
  if (busy || !ref) return;
  const before = navigation;
  busy = true;
  for (const id of buttons) $(id).disabled = true;
  $('message').textContent = '';
  const result = await handoffFetch(name, { ref });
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

async function openPatient({ form, status, history: historyEntries }, before) {
  const localized = await handoffFetch('config?lang=' + encodeURIComponent(locale));
  const recoveryEnabled = form.identity.email && (await handoffFetch('pharmacy-config')).ok;
  if (before !== navigation) return;
  if (!localized.ok) return say(localized.code);
  $('message').textContent = '';
  const statusLine = ({ state, updatedAt }) => (consultationStates[state] ?? copy.prepared) + ' · '
    + new Date(updatedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  $('prepared-status').textContent = statusLine(status);
  const timeline = $('status-history');
  timeline.replaceChildren(...historyEntries.map((entry) => {
    const item = document.createElement('li');
    item.textContent = statusLine(entry);
    return item;
  }));
  timeline.hidden = !historyEntries.length;
  renderAnswers($('answers'), form, localized.definition);
  $('recovery-output').replaceChildren();
  $('recover-request').hidden = !recoveryEnabled;
  $('patient-details').hidden = false;
  $('prepared-status').focus();
}

$('handoff-title').textContent = copy.title;
updateReference();
addEventListener('hashchange', updateReference);
$('patient').textContent = copy.patientView;
$('professional').textContent = copy.pharmacyView;
$('replace').textContent = copy.replaceCode;
$('revoke').textContent = copy.revokeCode;
$('patient').addEventListener('click', () => void action('patient', openPatient));
$('recover-request').addEventListener('click', () => void action('recover', ({ proof }) => {
  const link = document.createElement('a');
  link.href = '/demandes#recuperer=' + proof;
  link.textContent = 'Ouvrir le lien privé';
  $('recovery-output').replaceChildren('Courriel simulé · ', link);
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
  history.replaceState(null, '', location.pathname);
  updateReference();
  say('revoked');
  $('message').focus();
}));
$('replace').addEventListener('click', () => void action('replace', (result) => {
  ref = result.ref;
  history.replaceState(null, '', location.pathname + '#r=' + ref);
  $('replacement-link').href = result.url;
  $('replacement-link').textContent = result.url;
  $('show-code').textContent = copy.show;
  $('replacement-qr').setAttribute('aria-label', copy.create);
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
