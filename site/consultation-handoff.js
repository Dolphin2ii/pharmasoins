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

export function downloadQrPng(canvas, fileName = 'pharmasoins-qr.png') {
  if (!canvas || typeof canvas.toDataURL !== 'function') return;
  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
}

export function closedHandoff() {
  $('closed-title').textContent = text().title;
  $('closed-message').textContent = text().closed;
  for (const section of document.querySelectorAll('main .step-card')) section.hidden = section.id !== 'view-closed';
  $('view-closed').hidden = false;
  document.title = 'PharmaSoins - ' + text().title;
}

export function bindHandoff({
  getForm, showReceipt, edit, editCaseId, getEditCaseId, validateBeforeSubmit,
  customSubmit = null, offlineMode = null, getDirectPharmacy = null,
}) {
  let listed = false;
  let loading = false;
  let busy = false;
  let previousPayload;
  let attempt;
  let receipt;
  let failed = false;
  let customFailure = '';
  let pharmacies = [];
  const selection = $('callback-pharmacy');
  const currentEdit = () => (typeof getEditCaseId === 'function' ? getEditCaseId() : editCaseId);
  const directPharmacy = () => (offlineMode || currentEdit() || typeof getDirectPharmacy !== 'function' ? null : getDirectPharmacy());
  const chosen = () => (offlineMode || currentEdit() || directPharmacy()) ? '' : ($('callback-toggle').checked ? selection.value : '');
  const duringSubmit = ['lang', 'stage-back', 'edit-handoff', 'storage-consent',
    'visit-toggle', 'callback-toggle', 'callback-pharmacy'];

  function paint() {
    const copy = text();
    const locale = document.documentElement.lang;
    const followup = followupCopy(locale);
    const offline = Boolean(offlineMode);
    const directOffline = offlineMode === 'kiosk-lan' || offlineMode === 'kiosk-folder';
    const labels = {
      'form-title': 'title', 'consultation-intro': 'intro', 'stage-review-title': 'review',
      'storage-label': 'storage', 'privacy-link': 'privacy', 'callback-toggle-label': 'callback',
      'visit-title': 'visit', 'handoff-submit': 'create',
      'stage-3-title': 'details', 'edit-handoff': 'edit',
    };
    for (const [id, key] of Object.entries(labels)) $(id).textContent = copy[key];
    $('retention-note').textContent = offline
      ? 'Chiffrement local uniquement.'
      : copy.retentionNote;
    $('handoff-code-notice').textContent = copy.codeNoHealth;
    $('handoff-code-notice').hidden = offline;
    const editing = Boolean(currentEdit());
    const direct = directPharmacy();
    const visitLabel = $('visit-toggle')?.closest('label');
    const callbackLabel = $('callback-toggle')?.closest('label');
    if (offline) {
      if (visitLabel) visitLabel.hidden = true;
      if (callbackLabel) callbackLabel.hidden = true;
      $('callback-toggle').checked = false;
      $('callback-picker').hidden = true;
      $('handoff-submit').textContent = directOffline ? 'Envoyer à la pharmacie' : copy.create;
    } else if (direct?.id) {
      if (visitLabel) visitLabel.hidden = true;
      if (callbackLabel) callbackLabel.hidden = true;
      $('callback-toggle').checked = false;
      $('callback-picker').hidden = true;
      $('handoff-submit').textContent = locale === 'en'
        ? `Send directly to ${direct.name || 'the pharmacy'}`
        : `Envoyer directement à ${direct.name || 'la pharmacie'}`;
    } else {
      if (visitLabel) visitLabel.hidden = false;
      $('callback-toggle').disabled = editing;
      if (callbackLabel) callbackLabel.hidden = editing;
      if (editing) {
        $('callback-toggle').checked = false;
        $('callback-picker').hidden = true;
      }
      if (chosen()) $('handoff-submit').textContent = copy.callback;
    }
    $('form-error').textContent = failed ? (customFailure || copy.createFailed) : '';
    $('handoff-choices').hidden = !$('storage-consent').checked;
    if (!offline && !direct?.id) {
      $('callback-picker').hidden = !$('callback-toggle').checked;
      $('callback-picker').setAttribute('aria-busy', String(loading));
      $('callback-message').textContent = listed && pharmacies.length === 0 ? copy.empty : '';
      $('callback-select-field').hidden = pharmacies.length === 0;
      $('callback-select-label').textContent = followup.pickPharmacy;
      if (selection.options.length) selection.options[0].textContent = followup.pickPrompt;
    }
    $('handoff-submit').disabled = busy || !$('storage-consent').checked
      || (!offline && !direct?.id && $('callback-toggle').checked && (loading || (pharmacies.length > 0 && !chosen())));
    if (receipt) {
      if ($('handoff-pin-box')) $('handoff-pin-box').hidden = true;
      if ($('kiosk-sent-box')) $('kiosk-sent-box').hidden = true;
      if ($('direct-sent-box')) $('direct-sent-box').hidden = true;
      if ($('kiosk-qr-actions')) $('kiosk-qr-actions').hidden = true;
      if ($('handoff-link-row')) $('handoff-link-row').hidden = false;
      if (receipt.directPharmacy) {
        const dp = receipt.directPharmacy;
        $('handoff-heading').textContent = locale === 'en'
          ? 'Request sent directly to your pharmacy'
          : 'Demande transmise directement à la pharmacie';
        $('qr-result').hidden = true;
        $('callback-receipt').hidden = true;
        $('callback-unscheduled').hidden = true;
        $('receipt-fallback').hidden = true;
        $('handoff-updated').hidden = true;
        if ($('direct-sent-box')) {
          $('direct-sent-box').hidden = false;
          if ($('direct-sent-note')) {
            $('direct-sent-note').textContent = locale === 'en'
              ? `Your confidential dossier was delivered to ${dp.name}${dp.address ? ` (${dp.address})` : ''}.`
              : `Votre dossier confidentiel a été transmis à ${dp.name}${dp.address ? ` (${dp.address})` : ''}.`;
          }
          if ($('direct-sent-code')) {
            $('direct-sent-code').textContent = receipt.caseCode
              ? (locale === 'en' ? `Reference: ${receipt.caseCode}` : `Référence : ${receipt.caseCode}`)
              : '';
          }
        }
        $('open-receipt-followup').textContent = followup.saved;
        $('open-receipt-followup').href = followupUrl('/demandes', locale);
      } else if (receipt.kind === 'kiosk-direct') {
        $('handoff-heading').textContent = receipt.heading || 'Demande transmise à la pharmacie';
        $('qr-result').hidden = true;
        $('callback-receipt').hidden = true;
        $('callback-unscheduled').hidden = true;
        $('handoff-updated').hidden = true;
        $('open-receipt-followup').textContent = '';
        if ($('handoff-email-box')) $('handoff-email-box').hidden = true;
        if ($('receipt-patient-actions')) $('receipt-patient-actions').hidden = true;
        if ($('kiosk-sent-box')) $('kiosk-sent-box').hidden = false;
      } else if (receipt.kind === 'pin-qr' || receipt.kind === 'vault-qr') {
        $('handoff-heading').textContent = receipt.kind === 'pin-qr'
          ? 'Présentez ce code QR et ce NIP au comptoir'
          : 'Présentez ce code QR au comptoir';
        $('callback-receipt').hidden = true;
        $('callback-unscheduled').hidden = true;
        $('receipt-fallback').hidden = true;
        $('handoff-updated').hidden = true;
        $('open-receipt-followup').textContent = '';
        if ($('handoff-email-box')) $('handoff-email-box').hidden = true;
        if ($('receipt-patient-actions')) $('receipt-patient-actions').hidden = true;
        $('receipt-qr-expiry').textContent = receipt.kind === 'pin-qr'
          ? 'Code chiffré avec votre NIP.'
          : `Pour ${receipt.pharmacyName || 'votre pharmacie'}.`;
        $('qr-result').hidden = false;
        if ($('handoff-pin-box')) $('handoff-pin-box').hidden = receipt.kind !== 'pin-qr';
        if (receipt.kind === 'pin-qr' && $('handoff-pin-code')) {
          $('handoff-pin-code').textContent = String(receipt.pin ?? '').replace(/^(\d{3})(\d{3})$/, '$1 $2');
        }
        if ($('kiosk-qr-actions')) $('kiosk-qr-actions').hidden = !(receipt.kind === 'vault-qr' && receipt.kioskTablet);
        if ($('handoff-download-qr')) $('handoff-download-qr').hidden = Boolean(receipt.kioskTablet);
        if ($('handoff-copy')) $('handoff-copy').hidden = Boolean(receipt.kioskTablet);
        if ($('handoff-link-row')) $('handoff-link-row').hidden = true;
        $('handoff-qr').setAttribute('aria-label', copy.qrLabel);
        $('handoff-qr-notice').textContent = '';
        $('handoff-qr-notice').hidden = true;
        $('handoff-copy').textContent = receipt.url ? copy.copyLink : 'Copier le code chiffré';
        drawHandoff($('handoff-qr'), receipt.matrix);
      } else {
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
        $('handoff-qr-notice').hidden = false;
        $('handoff-qr-notice').textContent = copy.qrNotice;
        if ($('handoff-download-qr')) $('handoff-download-qr').hidden = false;
        if ($('handoff-copy')) $('handoff-copy').hidden = false;
        $('handoff-link').href = receipt.url;
        $('handoff-link').textContent = receipt.url;
        $('handoff-copy').textContent = copy.copyLink;
        drawHandoff($('handoff-qr'), receipt.matrix);
      }
    }
  }

  function reset() {
    receipt = undefined;
    previousPayload = undefined;
    attempt = undefined;
    failed = false;
    customFailure = '';
    busy = false;
    if ($('storage-consent')) $('storage-consent').checked = false;
    $('form-error').hidden = true;
    $('qr-result').hidden = true;
    if ($('handoff-pin-box')) $('handoff-pin-box').hidden = true;
    if ($('kiosk-sent-box')) $('kiosk-sent-box').hidden = true;
    if ($('direct-sent-box')) $('direct-sent-box').hidden = true;
    if ($('kiosk-qr-actions')) $('kiosk-qr-actions').hidden = true;
    if ($('handoff-download-qr')) $('handoff-download-qr').hidden = true;
    if ($('handoff-copy')) $('handoff-copy').hidden = false;
    if ($('handoff-qr-notice')) $('handoff-qr-notice').hidden = false;
    if ($('handoff-copy-result')) $('handoff-copy-result').textContent = '';
    paint();
  }

  async function loadDirectory() {
    if (offlineMode || !$('storage-consent').checked || !$('callback-toggle').checked || listed || loading) return;
    loading = true;
    paint();
    const result = await handoffFetch('directory');
    pharmacies = result.ok ? result.pharmacies : [];
    selection.replaceChildren(new Option('', ''), ...pharmacies.map(({ id, name, address }) => new Option(name + ' · ' + address, id)));
    const presetPharmacy = new URLSearchParams(location.search).get('pharmacy');
    if (presetPharmacy && pharmacies.some((entry) => entry.id === presetPharmacy) && !selection.value) {
      selection.value = presetPharmacy;
    }
    listed = true;
    loading = false;
    paint();
  }

  async function submit() {
    if (busy || receipt || !$('storage-consent').checked) return;
    if (validateBeforeSubmit && !validateBeforeSubmit()) return;
    const editId = currentEdit();
    const form = { ...getForm(), storageConsent: true };
    const direct = directPharmacy();
    if (direct?.id && !editId) form.targetPharmacy = direct.id;
    else if (chosen()) form.callbackPharmacy = chosen();
    const snapshot = JSON.stringify(form);
    if (snapshot !== previousPayload) {
      attempt = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');
      previousPayload = snapshot;
    }
    busy = true;
    failed = false;
    customFailure = '';
    $('form-error').hidden = true;
    for (const id of duringSubmit) $(id).disabled = true;
    paint();
    const result = typeof customSubmit === 'function'
      ? await customSubmit(form).catch((err) => ({ ok: false, message: err?.message }))
      : (navigator.locks ? await navigator.locks.request('pharmasoins-consultation-owner', async () => {
        const session = await handoffFetch('session', {});
        if (!session.ok) return session;
        return editId
          ? handoffFetch('edit', { ...form, caseId: editId, attempt })
          : handoffFetch('requests', { ...form, attempt });
      }).catch(() => ({ ok: false })) : { ok: false });
    busy = false;
    for (const id of duringSubmit) $(id).disabled = false;
    if (result?.ok) {
      receipt = result;
      previousPayload = undefined;
      attempt = undefined;
      paint();
      showReceipt(receipt, form);
      return;
    } else {
      failed = true;
      customFailure = result?.message || '';
      $('form-error').hidden = false;
    }
    paint();
  }

  $('storage-consent').addEventListener('change', () => {
    paint();
    void loadDirectory();
  });
  for (const name of ['visit-toggle', 'callback-toggle']) $(name).addEventListener('change', () => {
    paint();
    void loadDirectory();
  });
  selection.addEventListener('change', () => paint());
  $('edit-handoff').addEventListener('click', edit);
  $('handoff-submit').addEventListener('click', () => void submit());
  $('handoff-download-qr')?.addEventListener('click', () => {
    const fileName = receipt?.kind === 'vault-qr' ? 'pharmasoins-comptoir-qr.png' : 'pharmasoins-demande-qr.png';
    downloadQrPng($('handoff-qr'), fileName);
  });
  $('handoff-copy').addEventListener('click', async () => {
    try {
      const copyTarget = receipt?.url ?? receipt?.payload ?? '';
      await navigator.clipboard.writeText(copyTarget);
      $('handoff-copy-result').textContent = receipt?.url ? text().copied : 'Code chiffré copié.';
    } catch {
      $('handoff-link').focus();
    }
  });
  return { paint, reset };
}
