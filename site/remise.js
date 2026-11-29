import { HANDOFF_LOCALES } from '/handoff-copy.js';
import { handoffCopy } from '/consultation-handoff-copy.js';
import { drawHandoff, handoffFetch } from '/consultation-handoff.js';

const $ = (id) => document.getElementById(id);
let locale = document.documentElement.lang;
try { locale = localStorage.getItem('aipharmagent.intake.lang') || locale; } catch { /* browser storage disabled */ }
if (!HANDOFF_LOCALES.includes(locale)) locale = 'fr';
document.documentElement.lang = locale;
const copy = handoffCopy(locale);
let ref = new URLSearchParams(location.hash.slice(1)).get('r');
let busy = false;

const messages = {
  'patient-access-required': copy.inaccessible,
  'handoff-disabled': copy.closed,
  expired: copy.expired,
  revoked: copy.revoked,
};

const say = (code) => { $('message').textContent = messages[code] || copy.invalid; };
const buttons = ['patient', 'professional', 'replace', 'revoke'];

async function action(name, done) {
  if (busy) return;
  busy = true;
  for (const id of buttons) $(id).disabled = true;
  $('message').textContent = '';
  const result = await handoffFetch(name, { ref });
  try {
    if (result.ok) await done(result);
    else if (result.code === 'intake-unavailable' && name === 'replace') $('message').textContent = copy.createFailed;
    else say(result.code);
  } finally {
    busy = false;
    for (const id of buttons) $(id).disabled = false;
  }
}

async function openPatient({ form, status }) {
  const localized = await handoffFetch('config?lang=' + encodeURIComponent(locale));
  if (!localized.ok) return say(localized.code);
  const { identity, questions, intent } = localized.definition;
  $('message').textContent = '';
  $('prepared-status').textContent = copy.prepared + ' - ' + new Date(status.updatedAt).toLocaleString(locale, {
    dateStyle: 'medium', timeStyle: 'short',
  });
  const list = $('answers');
  list.replaceChildren();
  const selectedIntent = intent.values.find((option) => option.value === form.intent);
  if (selectedIntent) {
    const label = document.createElement('dt');
    const value = document.createElement('dd');
    label.textContent = intent.label;
    value.textContent = selectedIntent.label;
    list.append(label, value);
  }
  for (const [fields, answers] of [[identity, form.identity], [questions, form.answers]]) {
    for (const field of fields) {
      const answer = answers[field.id];
      if (answer === undefined) continue;
      const label = document.createElement('dt');
      const value = document.createElement('dd');
      label.textContent = field.label;
      value.textContent = field.values?.find((option) => option.value === answer)?.label ?? answer;
      list.append(label, value);
    }
  }
  $('patient-details').hidden = false;
}

$('handoff-title').textContent = copy.title;
$('choices').hidden = !/^[a-f0-9]{64}$/.test(ref || '');
if ($('choices').hidden) say('invalid');
$('patient').textContent = copy.patientView;
$('professional').textContent = copy.pharmacyView;
$('replace').textContent = copy.replaceCode;
$('revoke').textContent = copy.revokeCode;
$('patient').addEventListener('click', () => void action('patient', openPatient));
$('professional').addEventListener('click', () => {
  $('patient-details').hidden = true;
  $('message').textContent = copy.professionalClosed;
});
$('revoke').addEventListener('click', () => void action('revoke', () => {
  $('patient-details').hidden = true;
  $('answers').replaceChildren();
  $('choices').hidden = true;
  $('replacement').hidden = true;
  history.replaceState(null, '', location.pathname);
  say('revoked');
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
}));
