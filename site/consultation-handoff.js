import { handoffCopy } from '/consultation-handoff-copy.js';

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
  document.title = 'PharmaSoins - ' + text().title;
}

export function bindHandoff({ getForm, showReceipt, edit }) {
  let listed = false;
  let loading = false;
  let busy = false;
  let previousPayload;
  let attempt;
  let receipt;
  let failed = false;

  function paint() {
    const copy = text();
    const labels = {
      'form-title': 'title', 'consultation-intro': 'intro', 'stage-review-title': 'review',
      'storage-label': 'storage', 'privacy-link': 'privacy', 'callback-toggle-label': 'callback',
      'visit-title': 'visit', 'share-label': 'share', 'handoff-submit': 'create',
      'stage-3-title': 'details', 'edit-handoff': 'edit',
    };
    for (const [id, key] of Object.entries(labels)) $(id).textContent = copy[key];
    $('form-error').textContent = failed ? copy.createFailed : '';
    $('handoff-choices').hidden = !$('storage-consent').checked;
    $('callback-picker').hidden = !$('callback-toggle').checked;
    $('callback-picker').setAttribute('aria-busy', String(loading));
    $('callback-message').textContent = !listed ? '' : copy.empty;
    $('handoff-submit').disabled = busy || !$('share-consent').checked;
    if (receipt) {
      $('handoff-heading').textContent = copy.show;
      $('qr-result').hidden = false;
      $('handoff-qr').setAttribute('aria-label', copy.create);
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
    // The scoped directory has no eligible branches until callback registration ships.
    await handoffFetch('directory');
    listed = true;
    loading = false;
    paint();
  }

  async function submit() {
    if (busy || receipt || !$('storage-consent').checked || !$('share-consent').checked) return;
    const form = { ...getForm(), storageConsent: true, shareConsent: true };
    const snapshot = JSON.stringify(form);
    if (snapshot !== previousPayload) {
      attempt = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');
      previousPayload = snapshot;
    }
    busy = true;
    failed = false;
    $('form-error').hidden = true;
    for (const id of ['lang', 'stage-back', 'edit-handoff', 'storage-consent', 'share-consent']) $(id).disabled = true;
    paint();
    // Different tabs share the owner cookie. Serialize its first issuance before either tab creates.
    const result = navigator.locks ? await navigator.locks.request('pharmasoins-consultation-owner', async () => {
      const session = await handoffFetch('session', {});
      return session.ok ? handoffFetch('requests', { ...form, attempt }) : session;
    }).catch(() => ({ ok: false })) : { ok: false };
    busy = false;
    for (const id of ['lang', 'stage-back', 'edit-handoff', 'storage-consent', 'share-consent']) $(id).disabled = false;
    if (result.ok) {
      receipt = result;
      previousPayload = undefined;
      attempt = undefined;
      paint();
      showReceipt();
      return;
    } else {
      failed = true;
      $('form-error').hidden = false;
    }
    paint();
  }

  $('storage-consent').addEventListener('change', () => { paint(); void loadDirectory(); });
  $('callback-toggle').addEventListener('change', () => { paint(); void loadDirectory(); });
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
