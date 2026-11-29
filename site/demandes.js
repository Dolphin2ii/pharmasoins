import { handoffFetch } from '/consultation-handoff.js';
import { consultationStates } from '/consultation-display.js';

const $ = (id) => document.getElementById(id);
const proof = new URLSearchParams(location.hash.slice(1)).get('recuperer');
if (location.hash) history.replaceState(null, '', location.pathname);

async function list() {
  const reply = await handoffFetch('saved', {});
  $('requests').replaceChildren();
  if (!reply.ok || reply.requests.length === 0) {
    $('message').textContent = 'Aucune demande disponible dans cette session.';
    return;
  }
  $('message').textContent = '';
  for (const entry of reply.requests) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = '/remise#r=' + entry.ref;
    link.textContent = (consultationStates[entry.state] ?? 'Préparée') + ' · '
      + new Date(entry.updatedAt).toLocaleString('fr-CA');
    item.append(link);
    $('requests').append(item);
  }
}

if (/^[a-f0-9]{64}$/.test(proof ?? '')) {
  const button = $('recover');
  button.hidden = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    const reply = navigator.locks ? await navigator.locks.request('pharmasoins-consultation-owner', async () => {
      const initialized = await handoffFetch('session', {});
      return initialized.ok ? handoffFetch('redeem', { proof }) : initialized;
    }).catch(() => ({ ok: false })) : { ok: false };
    if (reply.ok) {
      button.hidden = true;
      await list();
    } else {
      $('message').textContent = 'Ce lien de récupération est indisponible.';
      button.disabled = false;
    }
  });
}

void list();
