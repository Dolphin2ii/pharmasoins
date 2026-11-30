import { handoffCopy } from '/consultation-handoff-copy.js';
import { followupCopy, followupDate, followupUrl } from '/consultation-followup-copy.js';

const $ = (id) => document.getElementById(id);
const root = '/relay/v1/handoff/';
const text = () => handoffCopy(document.documentElement.lang);

export async function handoffFetch(action, payload) {
  try {
    const response = await fetch(root + action, {
      cache: 'no-store',
      ...(payload === undefined ? {} : {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      }),
    });
    return await response.json();
  } catch {
    return { ok: false, code: 'intake-unavailable' };
  }
}

// A white quiet zone makes the QR scannable on both page themes.
export function drawHandoff(canvas, rows) {
  const size = rows.length;
  const scale = Math.max(2, Math.floor(300 / (size + 8)));
  canvas.width = (size + 8) * scale;
  canvas.height = canvas.width;
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#000';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] === '1') pen.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
    }
  });
}

export function closedHandoff() {
  $('closed-title').textContent = text().title;
  $('closed-message').textContent = text().closed;
  for (const section of document.querySelectorAll('main .step-card')) section.hidden = section.id !== 'view-closed';
  $('view-closed').hidden = false;
  document.title = 'PharmaSoins - ' + text().title;
}

export function bindHandoff({ getForm, showReceipt, edit, editCaseId, getEditCaseId, validateBeforeSubmit }) {
  let listed = false;
  let loading = false;
  let busy = false;
  let previousPayload;
  let attempt;
  let receipt;
  let failed = false;
  let pharmacies = [];
  const selection = $('callback-pharmacy');
  const currentEdit = () => (typeof getEditCaseId === 'function' ? getEditCaseId() : editCaseId);
  const chosen = () => currentEdit() ? '' : ($('callback-toggle').checked ? selection.value : '');
  const duringSubmit = ['lang', 'stage-back', 'edit-handoff', 'storage-consent', 'share-consent',
    'visit-toggle', 'callback-toggle', 'callback-pharmacy'];

  function paint() {
    const copy = text();
    const locale = document.documentElement.lang;
    const followup = followupCopy(locale);
    const labels = {
      'form-title': 'title', 'consultation-intro': 'intro', 'stage-review-title': 'review',
      'storage-label': 'storage', 'privacy-link': 'privacy', 'callback-toggle-label': 'callback',
      'visit-title': 'visit', 'share-label': 'share', 'handoff-submit': 'create',
      'stage-3-title': 'details', 'edit-handoff': 'edit',
    };
    for (const [id, key] of Object.entries(labels)) $(id).textContent = copy[key];
    $('retention-note').textContent = copy.retentionNote;
    $('handoff-code-notice').textContent = copy.codeNoHealth;
    const editing = Boolean(currentEdit());
    $('callback-toggle').disabled = editing;
    $('callback-toggle').closest('label').hidden = editing;
    if (editing) {
      $('callback-toggle').checked = false;
      $('callback-picker').hidden = true;
    }
    $('form-error').textContent = failed ? copy.createFailed : '';
    $('handoff-choices').hidden = !$('storage-consent').checked;
    $('callback-picker').hidden = !$('callback-toggle').checked;
    $('callback-picker').setAttribute('aria-busy', String(loading));
    $('callback-message').textContent = listed && pharmacies.length === 0 ? copy.empty : '';
    $('callback-select-field').hidden = pharmacies.length === 0;
    $('callback-select-label').textContent = followup.pickPharmacy;
    if (selection.options.length) selection.options[0].textContent = followup.pickPrompt;
    if (chosen()) {
      $('share-label').textContent = copy.callbackConsent;
      $('handoff-submit').textContent = copy.callback;
    }
    $('handoff-submit').disabled = busy || !$('share-consent').checked
      || ($('callback-toggle').checked && (loading || (pharmacies.length > 0 && !chosen())));
    if (receipt) {
      const callback = receipt.callback;
      $('handoff-updated').textContent = currentEdit() ? copy.updated : '';
      $('handoff-updated').hidden = !currentEdit();
      $('handoff-heading').textContent = callback ? followup.callbackRequested : copy.show;
      $('callback-receipt').hidden = $('callback-unscheduled').hidden = $('receipt-fallback').hidden = !callback;
      if (callback) $('callback-receipt').textContent = followup.callbackReceipt.replace('{pharmacy}', callback.name + ' · ' + callback.address);
      $('callback-unscheduled').textContent = followup.notScheduled;
      $('receipt-fallback').textContent = followup.qrFallback;
      $('receipt-qr-expiry').textContent = followup.qrUntil + ' ' + followupDate(receipt.expiresAt, locale);
      $('open-receipt-followup').textContent = followup.saved;
      $('open-receipt-followup').href = followupUrl('/demandes', locale);
      $('qr-result').hidden = false;
      $('handoff-qr').setAttribute('aria-label', copy.qrLabel);
      $('handoff-qr-notice').textContent = copy.qrNotice;
      $('handoff-link').href = receipt.url;
      $('handoff-link').textContent = receipt.url;
      $('handoff-copy').textContent = copy.copyLink;
      drawHandoff($('handoff-qr'), receipt.matrix);
    }
  }

  async function loadDirectory() {
    if (!$('storage-consent').checked || !$('callback-toggle').checked || listed || loading) return;
    loading = true;
    paint();
    const result = await handoffFetch('directory');
    pharmacies = result.ok ? result.pharmacies : [];
    selection.replaceChildren(new Option('', ''), ...pharmacies.map(({ id, name, address }) => new Option(name + ' · ' + address, id)));
    listed = true;
    loading = false;
    paint();
  }

  async function submit() {
    if (busy || receipt || !$('storage-consent').checked || !$('share-consent').checked) return;
    if (validateBeforeSubmit && !validateBeforeSubmit()) return;
    const editId = currentEdit();
    const form = { ...getForm(), storageConsent: true, shareConsent: true };
    if (chosen()) form.callbackPharmacy = chosen();
    const snapshot = JSON.stringify(form);
    if (snapshot !== previousPayload) {
      attempt = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');
      previousPayload = snapshot;
    }
    busy = true;
    failed = false;
    $('form-error').hidden = true;
    for (const id of duringSubmit) $(id).disabled = true;
    paint();
    // Different tabs share the owner cookie. Serialize its first issuance before either tab creates.
    const result = navigator.locks ? await navigator.locks.request('pharmasoins-consultation-owner', async () => {
      const session = await handoffFetch('session', {});
      if (!session.ok) return session;
      return editId
        ? handoffFetch('edit', { ...form, caseId: editId, attempt })
        : handoffFetch('requests', { ...form, attempt });
    }).catch(() => ({ ok: false })) : { ok: false };
    busy = false;
    for (const id of duringSubmit) $(id).disabled = false;
    if (result.ok) {
      receipt = result;
      previousPayload = undefined;
      attempt = undefined;
      paint();
      showReceipt(receipt, form);
      return;
    } else {
      failed = true;
      $('form-error').hidden = false;
    }
    paint();
  }

  $('storage-consent').addEventListener('change', () => {
    if (!$('storage-consent').checked) $('share-consent').checked = false;
    paint();
    void loadDirectory();
  });
  for (const name of ['visit-toggle', 'callback-toggle']) $(name).addEventListener('change', () => {
    $('share-consent').checked = false;
    paint();
    void loadDirectory();
  });
  selection.addEventListener('change', () => { $('share-consent').checked = false; paint(); });
  $('share-consent').addEventListener('change', paint);
  $('edit-handoff').addEventListener('click', edit);
  $('handoff-submit').addEventListener('click', () => void submit());
  $('handoff-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(receipt.url);
      $('handoff-copy-result').textContent = text().copied;
    } catch {
      $('handoff-link').focus();
    }
  });
  return { paint };
}
