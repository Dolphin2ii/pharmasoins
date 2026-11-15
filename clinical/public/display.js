import { CATALOG } from '/collecte/i18n.js';
import { api, byId, clear, message, node, show, store, text } from '/collecte/collecte-client.js';

let lang = store.get('collecte:staff-lang') === 'en' ? 'en' : 'fr';
let invitationId = new URLSearchParams(location.search).get('invitation') || '';
let token = invitationId ? store.get(`collecte:token:${invitationId}`) : null;
let csrf = '';
let timer = null;
let rendered = false;

const d = () => CATALOG[lang].display ?? CATALOG.en.display;
const p = () => CATALOG[lang].patient;

function applyLanguage() {
  document.documentElement.lang = lang;
  text('banner', CATALOG[lang].banner);
  text('page-title', d().title);
  text('display-heading', CATALOG[lang].staff?.invitation ?? CATALOG.en.staff.invitation);
  text('notice', p().notice);
  text('scan', d().scan);
  text('state-message', d().waiting);
  text('manual-label', d().manual);
  text('copy', d().copy);
  text('refresh-note', d().refreshNote);
  text('back-link', d().back ?? CATALOG.en.display.back);
  const list = byId('instructions');
  clear(list);
  for (const line of p().instructions) list.append(node('li', '', line));
  for (const button of document.querySelectorAll('#lang-switch button')) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
  }
}

function drawQr(matrix) {
  const size = matrix.length;
  const margin = 4;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `${-margin} ${-margin} ${size + margin * 2} ${size + margin * 2}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', d().scan);
  const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  background.setAttribute('x', String(-margin));
  background.setAttribute('y', String(-margin));
  background.setAttribute('width', String(size + margin * 2));
  background.setAttribute('height', String(size + margin * 2));
  background.setAttribute('fill', '#ffffff');
  svg.append(background);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (matrix[row][col] !== '1') continue;
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', String(col));
      rect.setAttribute('y', String(row));
      rect.setAttribute('width', '1');
      rect.setAttribute('height', '1');
      rect.setAttribute('fill', '#111111');
      svg.append(rect);
    }
  }
  const container = byId('qr');
  clear(container);
  container.append(svg);
}

function setState(state) {
  const status = byId('state-message');
  if (state === 'pending') {
    status.textContent = d().waiting;
    status.className = 'ok';
  } else {
    status.textContent = state === 'redeemed' ? d().redeemedMsg : state === 'revoked' ? d().revokedMsg : d().expiredMsg;
    status.className = 'error';
    show(byId('qr-frame'), false);
    show(byId('manual-wrap'), false);
  }
}

async function refresh() {
  if (document.visibilityState !== 'visible' || !invitationId) return;
  const result = await api(`/collecte/api/invitations/${encodeURIComponent(invitationId)}/display`);
  if (!result.ok) {
    if (result.code === 'unauthenticated') {
      message('display-error', CATALOG[lang].staff?.authNote ?? CATALOG.en.staff.authNote, true);
      show(byId('qr-frame'), false);
      show(byId('manual-wrap'), false);
      return;
    }
    return message('display-error', d().noInvitation, true);
  }
  text('pharmacy-name', result.pharmacyName);
  show(byId('display-error'), false);
  setState(result.invitation.state);
  if (result.invitation.state !== 'pending') return;
  if (!token) {
    message('display-error', d().createFirst, true);
    show(byId('qr-frame'), false);
    show(byId('manual-wrap'), false);
    return;
  }
  show(byId('display-error'), false);
  if (!csrf) {
    const session = await api('/collecte/api/session');
    if (session.ok) csrf = session.csrf;
  }
  if (!rendered) {
    const qr = await api(`/collecte/api/invitations/${encodeURIComponent(invitationId)}/qr`, { method: 'POST', body: { token }, csrf });
    if (qr.ok) {
      drawQr(qr.matrix);
      rendered = true;
      show(byId('qr-frame'), true);
      text('manual-link', qr.manualUrl);
      show(byId('manual-wrap'), true);
    } else {
      message('display-error', d().createFirst, true);
    }
  }
}

function bind() {
  for (const button of document.querySelectorAll('#lang-switch button')) {
    button.addEventListener('click', () => {
      lang = button.dataset.lang === 'en' ? 'en' : 'fr';
      store.set('collecte:staff-lang', lang);
      applyLanguage();
      if (rendered) rendered = false; // redraw label only; QR stays valid
    });
  }
  byId('copy').addEventListener('click', async () => {
    const value = byId('manual-link').textContent;
    try {
      await navigator.clipboard.writeText(value);
      text('copy', d().copied);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(byId('manual-link'));
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      text('copy', d().copied);
    }
  });
}

async function boot() {
  bind();
  applyLanguage();
  if (!invitationId) {
    message('display-error', d().noInvitation, true);
    return;
  }
  await refresh();
  timer = setInterval(refresh, 4000);
}

boot();
