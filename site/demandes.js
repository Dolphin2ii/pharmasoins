import { handoffFetch } from '/consultation-handoff.js';
import { clearContact, clearDraft, readContact, readDraft } from '/consultation-local.js';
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
$('drafts-title').textContent = copy.draftsTitle;
$('drafts-note').textContent = copy.draftsNote;
$('sent-title').textContent = copy.sentTitle;
$('sent-note').textContent = copy.sentNote;
$('empty-message').textContent = copy.emptyTwo;
$('fill-form').textContent = copy.fillForm;
$('fill-form').href = followupUrl('/intake', locale);
$('contact-title').textContent = copy.savedContact;
$('clear-contact').textContent = copy.clearContact;

const proof = new URLSearchParams(location.hash.slice(1)).get('recuperer');
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

function renderDraft() {
  const draft = readDraft();
  $('drafts-section').hidden = !draft;
  $('drafts-list').replaceChildren();
  if (!draft) return false;
  const item = document.createElement('li');
  const badge = document.createElement('strong');
  badge.textContent = copy.nonSent;
  const when = document.createElement('small');
  when.textContent = ' · ' + copy.lastModified + ' ' + followupDate(draft.savedAt, locale);
  const link = document.createElement('a');
  link.href = followupUrl('/intake', locale, '&reprendre=1');
  link.textContent = copy.continueDraft;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'link';
  remove.textContent = copy.deleteDraft;
  remove.addEventListener('click', async () => {
    clearDraft();
    await render();
    $('message').textContent = copy.draftDeleted;
  });
  item.append(badge, when, ' · ', link, ' · ', remove);
  $('drafts-list').append(item);
  return true;
}

function renderContact() {
  const contact = readContact();
  $('contact-block').hidden = !contact;
  $('contact-summary').textContent = contact
    ? [contact.identity.fullName, contact.identity.phone].filter(Boolean).join(' · ')
    : '';
}

async function renderSent() {
  const reply = await handoffFetch('saved', {});
  $('requests').replaceChildren();
  const entries = reply.ok ? reply.requests : [];
  for (const entry of entries) {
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
  return entries.length;
}

async function render() {
  const hasDraft = renderDraft();
  renderContact();
  const sent = await renderSent();
  $('empty-state').hidden = hasDraft || sent > 0;
  $('message').textContent = hasDraft || sent > 0 ? '' : copy.emptyTwo;
}

$('clear-contact').addEventListener('click', () => {
  clearContact();
  renderContact();
  $('message').textContent = copy.contactCleared;
});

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
      await render();
    } else {
      $('message').textContent = copy.recoveryUnavailable;
      button.disabled = false;
    }
  });
}

void render();
