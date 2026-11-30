import { handoffFetch } from '/consultation-handoff.js';
import { consultationStates, needsIdentityConfirmation, renderAddenda, renderAnswers } from '/consultation-display.js';

const $ = (id) => document.getElementById(id);
const hashRef = new URLSearchParams(location.hash.slice(1)).get('r');
let storedRef = null;
try { storedRef = sessionStorage.getItem('ps_pending_claim_ref'); } catch { /* storage blocked */ }
const pending = /^[a-f0-9]{64}$/.test(hashRef ?? '') ? hashRef
  : (/^[a-f0-9]{64}$/.test(storedRef ?? '') ? storedRef : '');
try { sessionStorage.removeItem('ps_pending_claim_ref'); } catch { /* storage blocked */ }
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
const closed = new Set(['done', 'cancelled', 'unreachable']);
let terms;
let selected;
let busy = false;

function result(text, focus = false) {
  $('result').textContent = text;
  if (focus) $('result').focus();
}

function panel(name) {
  for (const id of ['cases', 'claim', 'settings']) $(id + '-panel').hidden = id !== name;
}

async function settings() {
  terms = await handoffFetch('pharmacy-terms');
  if (!terms.ok) return;
  $('callbacks').checked = terms.callbacks;
  $('claim-terms').checked = terms.accepted;
  $('settings-terms').checked = terms.accepted;
  for (const item of document.querySelectorAll('.terms-version')) item.textContent = terms.version;
}

async function listCases() {
  const reply = await handoffFetch('pharmacy-cases');
  if (!reply.ok) return result('Consultations indisponibles.');
  const isClosed = $('case-group').value === 'closed';
  $('case-list').replaceChildren();
  const shown = reply.cases.filter(({ status }) => closed.has(status) === isClosed);
  for (const item of shown) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = (item.callback ? 'Rappel demandé · ' : '') + consultationStates[item.status]
      + ' · ' + new Date(item.updatedAt).toLocaleString('fr-CA');
    button.addEventListener('click', () => void openCase(item.id));
    row.append(button);
    $('case-list').append(row);
  }
  if (!shown.length) {
    const row = document.createElement('li');
    row.textContent = 'Aucune consultation.';
    $('case-list').append(row);
  }
}

async function openCase(id) {
  selected = id;
  $('case-detail').hidden = true;
  $('case-answers').replaceChildren();
  const reply = await handoffFetch('pharmacy-case', { id });
  if (selected !== id) return;
  if (!reply.ok) return result('Cette consultation est indisponible.');
  const details = await handoffFetch('config?lang=fr');
  if (selected !== id || !details.ok) return;
  renderAnswers($('case-answers'), reply.form, details.definition);
  renderAddenda($('case-addenda'), reply.addenda ?? [], 'fr', 'Ajout du');
  $('case-addenda-block').hidden = !(reply.addenda ?? []).length;
  $('identity-alert').hidden = !needsIdentityConfirmation(reply.form);
  $('case-state').value = reply.status;
  $('case-detail').hidden = false;
}

async function saveSettings(accept, callbacks) {
  if (!terms?.ok) return false;
  const reply = await handoffFetch('pharmacy-settings', { callbacks, ...(accept ? { accept: terms.hash } : {}) });
  if (reply.ok) await settings();
  return reply.ok;
}

function onClick(id, work) {
  $(id).addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    $(id).disabled = true;
    result('');
    try { await work(); } finally { busy = false; $(id).disabled = false; }
  });
}

async function init() {
  const signup = document.querySelector('#signin-link a');
  if (pending) signup.href += '#r=' + pending;
  const reply = await handoffFetch('pharmacy-self');
  if (!reply.ok) return;
  $('closed').hidden = $('signin-link').hidden = true;
  $('dashboard').hidden = false;
  $('address').textContent = reply.pharmacy.address;
  $('profile-phone').textContent = reply.pharmacy.phone;
  $('claim-ref').value = pending;
  $('case-state').replaceChildren(...Object.entries(consultationStates).map(([value, label]) => new Option(label, value)));
  for (const button of document.querySelectorAll('[data-panel]')) button.addEventListener('click', () => panel(button.dataset.panel));
  $('case-group').addEventListener('change', () => {
    selected = null;
    $('case-detail').hidden = true;
    $('case-answers').replaceChildren();
    void listCases();
  });
  onClick('claim-confirm', async () => {
    if (!terms?.ok) return result('Conditions indisponibles.');
    if (!$('claim-terms').checked) return result('Acceptez les conditions de participation.');
    if (!terms.accepted && !await saveSettings(true, terms.callbacks)) return result('Conditions indisponibles.');
    const reply = await handoffFetch('pharmacy-claim', { ref: $('claim-ref').value.trim(), confirm: true });
    if (reply?.ok !== true) {
      const unavailable = ['intake-unavailable', 'relay-unavailable', 'relay-binding-missing'].includes(reply?.code);
      const refused = reply?.ok === false && typeof reply.code === 'string' && !unavailable;
      return result(refused ? 'Cette demande ne peut pas être ajoutée.' : 'Impossible de confirmer l’ajout. Réessayez.');
    }
    $('claim-ref').value = '';
    history.replaceState(null, '', location.pathname);
    $('case-group').value = 'open';
    panel('cases');
    await listCases();
    await openCase(reply.id);
    result('Demande ajoutée.', true);
  });
  onClick('save-settings', async () => {
    const saved = await saveSettings($('settings-terms').checked, $('callbacks').checked);
    result(saved ? 'Paramètres enregistrés.' : 'Acceptez les conditions de participation.', true);
  });
  onClick('save-state', async () => {
    const reply = await handoffFetch('pharmacy-state', { id: selected, status: $('case-state').value });
    if (reply.ok) {
      if (closed.has($('case-state').value) !== ($('case-group').value === 'closed')) {
        $('case-detail').hidden = true;
        $('case-answers').replaceChildren();
        selected = null;
      }
      await listCases();
    }
    result(reply.ok ? 'État enregistré.' : 'Impossible d’enregistrer l’état.', true);
  });
  onClick('signout', async () => {
    if ((await handoffFetch('pharmacy-signout', {})).ok) location.assign('/connexion');
  });
  await settings();
  if (pending) panel('claim');
  await listCases();
}

void init();
