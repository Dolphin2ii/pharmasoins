import { handoffFetch } from '/consultation-handoff.js';
import { followupCopy, followupDate, followupUrl, preferredFollowupLocale, statusLabel } from '/consultation-followup-copy.js';

const $ = (id) => document.getElementById(id);
const locale = preferredFollowupLocale();
const copy = followupCopy(locale);
document.documentElement.lang = locale;
document.title = copy.saved + ' — PharmaSoins';
$('saved-title').textContent = copy.saved;
$('prepare').textContent = copy.prepare;
$('prepare').href = followupUrl('/intake', locale);
$('recover').textContent = copy.recover;
const proof = new URLSearchParams(location.hash.slice(1)).get('recuperer');
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

async function list() {
  const reply = await handoffFetch('saved', {});
  $('requests').replaceChildren();
  if (!reply.ok || reply.requests.length === 0) {
    $('message').textContent = copy.empty;
    return;
  }
  $('message').textContent = '';
  for (const entry of reply.requests) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.className = 'request-followup';
    link.href = followupUrl('/remise', locale, '#case=' + entry.caseId);
    link.textContent = copy.request + ' ' + entry.caseId.slice(0, 10).toUpperCase() + ' · '
      + followupDate(entry.createdAt, locale) + ' · ' + statusLabel(copy, entry.state)
      + (entry.pharmacy ? ' · ' + entry.pharmacy.name : '');
    item.append(link);
    if (entry.ref) {
      const qr = document.createElement('a');
      qr.href = followupUrl('/remise', locale, '#r=' + entry.ref);
      qr.textContent = copy.openQr;
      qr.setAttribute('aria-label', copy.openQr + ' · ' + entry.caseId.slice(0, 10).toUpperCase());
      item.append(' · ', qr);
    }
    const deadline = document.createElement('small');
    deadline.textContent = copy.availableUntil + ' ' + followupDate(entry.availableUntil, locale);
    item.append(' · ', deadline);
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
      $('message').textContent = copy.recoveryUnavailable;
      button.disabled = false;
    }
  });
}

void list();
