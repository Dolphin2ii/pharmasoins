// Central QR bootstrap. The link produced by a staff member carries the pharmacy id, the exact key id
// and the one-time invitation token in the fragment. The page binds the phone's first contact to the
// key the technician's screen actually displayed: a relay that substitutes its own key cannot match
// the key id in the link. The shared QR form then runs unchanged over encrypted operations.
import { openStandalone } from '/consultation-handoff-copy.js';
import { actualKeyId, callRelay, normalizeKeyId } from '/relay/v1/relay-browser.js';

const state = { pharmacy: null, keyId: '', sessionToken: null };

const $ = (id) => document.getElementById(id);
function offerStandalone() {
  const link = $('open-standalone');
  if (!link) return;
  const lang = $('language')?.value || 'fr';
  link.textContent = openStandalone[lang] || openStandalone.fr;
  link.href = '/formulaire?lang=' + encodeURIComponent(lang);
  link.hidden = false;
}
$('language')?.addEventListener('change', () => {
  if ($('open-standalone')?.hidden === false) offerStandalone();
});
function fail(message) {
  const note = $('status-note');
  if (note) note.textContent = message;
  $('status-panel')?.classList.remove('hidden');
  $('form-panel')?.classList.add('hidden');
  offerStandalone();
}
function parseFragment() {
  let raw = location.hash.slice(1);
  if (!raw) return null;
  if (raw.startsWith('t=')) raw = raw.slice(2);
  const parts = raw.split(':');
  if (parts.length !== 3) return null;
  const [pharmacyId, keyId, token] = parts;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(pharmacyId)) return null;
  if (!/^[a-f0-9]{16,64}$/.test(keyId)) return null;
  if (!/^[A-Za-z0-9_-]{40,128}$/.test(token)) return null;
  return { pharmacyId, keyId, token };
}

async function boot() {
  const parsed = parseFragment();
  if (!parsed) {
    fail('Lien du formulaire invalide. Demandez un nouveau lien à la pharmacie.');
    return;
  }
  // Keep only the one-time token for the shared form; the pharmacy and key are already checked here.
  history.replaceState(null, '', `${location.pathname}#${parsed.token}`);
  let pharmacy;
  try {
    const response = await fetch(`/relay/v1/directory/${encodeURIComponent(parsed.pharmacyId)}`, { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw new Error('pharmacy-unavailable');
    pharmacy = body.pharmacy;
  } catch {
    fail('Pharmacie indisponible. Vérifiez votre connexion ou demandez un nouveau lien.');
    return;
  }
  // Derive the identity from the actual JWK. The link key id came from the encrypted staff session,
  // and the directory label is untrusted: all three must agree before the form is shown.
  let derived;
  try {
    derived = await actualKeyId(pharmacy.key);
  } catch {
    derived = null;
  }
  if (!derived || normalizeKeyId(pharmacy.key.keyId) !== derived || derived !== normalizeKeyId(parsed.keyId)) {
    fail('La clé ne correspond pas à l’empreinte du lien. N’envoyez rien et demandez un nouveau lien à la pharmacie.');
    return;
  }
  pharmacy = { ...pharmacy, key: { ...pharmacy.key, keyId: derived } };
  state.pharmacy = pharmacy;
  state.keyId = derived;
  globalThis.__centralInvite = { api: centralInviteApi };
  await import('/relay/v1/central/invite-workspace.js');
}

async function centralInviteApi(path, { method = 'GET', body } = {}) {
  const p = new URL(path, location.origin).pathname;
  let operation;
  let payload = body && typeof body === 'object' ? { ...body } : {};
  if (p === '/api/invitations/redeem') operation = 'invite.redeem';
  else if (p === '/api/invite/case') operation = 'invite.case';
  else if (p === '/api/invite/save') operation = 'invite.save';
  else if (p === '/api/invite/submit') operation = 'invite.submit';
  else return { status: 404, ok: false, code: 'not-found' };
  if (operation === 'invite.redeem') payload = { token: payload.token };
  else if (state.sessionToken) payload = { ...payload, sessionToken: state.sessionToken };
  else return { status: 401, ok: false, code: 'invitation-invalid' };
  let result;
  try {
    result = await callRelay({
      origin: location.origin, pharmacy: state.pharmacy, operation, payload,
      expectedKeyId: state.keyId,
    });
  } catch (error) {
    return { status: 0, ok: false, code: error?.code || 'network' };
  }
  if (operation === 'invite.redeem' && ['invitation-expired', 'invitation-invalid', 'invitation-used'].includes(result?.code)) offerStandalone();
  if (operation === 'invite.redeem' && result?.ok && result.sessionToken) {
    state.sessionToken = result.sessionToken;
  }
  return { status: result?.ok ? 200 : 400, ...result };
}

boot();
