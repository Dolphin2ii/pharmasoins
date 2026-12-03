import { handoffFetch } from '/consultation-handoff.js';

const $ = (id) => document.getElementById(id);

function parsePendingClaimFromLocation() {
  try {
    const h = new URLSearchParams(String(location.hash ?? '').replace(/^#/, ''));
    const q = (h.get('q') ?? '').trim();
    if (q.startsWith('PSQ1:')) return q;
    const v = (h.get('v') ?? '').trim();
    if (v.startsWith('PSV1:')) return v;
    const r = (h.get('r') ?? '').trim();
    if (/^[a-f0-9]{64}$/.test(r)) return r;
  } catch { /* ignore */ }
  try {
    const stored = String(sessionStorage.getItem('ps_pending_claim_ref') ?? '').trim();
    if (stored.startsWith('PSQ1:') || stored.startsWith('PSV1:') || /^[a-f0-9]{64}$/.test(stored)) return stored;
  } catch { /* storage blocked */ }
  return null;
}

function claimHashSuffix(claim) {
  if (!claim) return '';
  if (claim.startsWith('PSQ1:')) return '#q=' + encodeURIComponent(claim);
  if (claim.startsWith('PSV1:')) return '#v=' + encodeURIComponent(claim);
  if (/^[a-f0-9]{64}$/.test(claim)) return '#r=' + claim;
  return '';
}

const pendingRef = parsePendingClaimFromLocation();
const pendingSuffix = claimHashSuffix(pendingRef);
if (pendingRef) {
  try { sessionStorage.setItem('ps_pending_claim_ref', pendingRef); } catch { /* storage blocked */ }
}
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
if (pendingRef) {
  $('connexion-pending').hidden = false;
  // The signup path must not drop the pending claim when storage is unavailable.
  for (const link of document.querySelectorAll('a[href="/inscription"]')) link.href = '/inscription' + pendingSuffix;
}
let fixtures = false;
let vaultMode = false;

function normalizePhoneDigits(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return digits;
}

async function submitVaultSignin(error) {
  $('login-password').required = true;
  if (!$('connexion-form').reportValidity()) return;
  $('login-submit').disabled = true;
  try {
    const [{ detectVaultState, setVaultHandoffSession, stashPendingClaimRef }, { PharmacyVault }] = await Promise.all([
      import('/vault-adapters.js'),
      import('/pharmacy-vault.js'),
    ]);
    const state = await detectVaultState();
    const meta = state.meta ?? (await state.adapter.readMeta().catch(() => null));
    if (!meta) {
      error.textContent = 'Aucune pharmacie inscrite. Inscrivez votre pharmacie pour commencer.';
      error.hidden = false;
      $('login-error').focus?.();
      return;
    }
    const typedId = $('login-phone').value.trim();
    const pharm = meta.pharmacy ?? {};
    const expectedPhone = normalizePhoneDigits(pharm.phone);
    const expectedEmail = String(pharm.email ?? '').trim().toLowerCase();
    const typedPhone = normalizePhoneDigits(typedId);
    const typedEmail = typedId.toLowerCase();
    const hasIdentifiers = Boolean(expectedPhone || expectedEmail);
    const matchesId = !hasIdentifiers
      || (expectedPhone && typedPhone && typedPhone === expectedPhone)
      || (expectedEmail && typedEmail && typedEmail === expectedEmail);
    if (!matchesId) {
      error.textContent = 'Numéro ou phrase secrète incorrecte.';
      error.hidden = false;
      $('login-error').focus?.();
      return;
    }
    const secret = $('login-password').value;
    const vault = await PharmacyVault.unlock({ adapter: state.adapter, secret });
    vault.lock('handoff');
    setVaultHandoffSession({ mode: state.mode, secret, pharmacyName: pharm.name ?? '' });
    if (pendingRef) stashPendingClaimRef(pendingRef);
    location.assign('/tableau' + pendingSuffix);
  } catch {
    error.textContent = 'Numéro ou phrase secrète incorrecte.';
    error.hidden = false;
    $('login-error').focus?.();
  } finally {
    $('login-submit').disabled = false;
  }
}

$('connexion-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = $('login-error');
  error.hidden = true;
  if (vaultMode) {
    await submitVaultSignin(error);
    return;
  }
  const bypass = fixtures && $('login-phone').value.replace(/\D/g, '') === '5141111111';
  $('login-password').required = !bypass;
  if (!$('connexion-form').reportValidity()) return;
  $('login-submit').disabled = true;
  const result = await handoffFetch('pharmacy-signin', {
    phone: $('login-phone').value.trim(), password: $('login-password').value,
  });
  $('login-submit').disabled = false;
  if (result.ok) {
    // The dashboard reads and scrubs the validated fragment; keep it when storage was blocked in this browser.
    location.assign('/tableau' + pendingSuffix);
    return;
  }
  error.textContent = result.code === 'signin-locked'
    ? 'Trop de tentatives. Attendez quelques minutes avant de réessayer.'
    : 'Numéro ou mot de passe incorrect.';
  error.hidden = false;
  $('login-error').focus?.();
});

async function init() {
  const config = await handoffFetch('pharmacy-config');
  if (config.ok) {
    fixtures = config.fixtures === true;
    if (!fixtures) $('connexion-test-hint').hidden = true;
    $('connexion-form').hidden = false;
    return;
  }
  if (!String(location?.protocol ?? '').startsWith('http')) {
    $('connexion-closed').hidden = false;
    return;
  }
  let hasWorkerRelay = false;
  try {
    const cc = await fetch('/relay/v1/client-config', { cache: 'no-store' });
    if (cc.ok) {
      const json = await cc.json().catch(() => null);
      if (json && (json.ok === true || typeof json.pharmacyIntake === 'boolean')) hasWorkerRelay = true;
    }
  } catch { /* no Cloudflare worker */ }
  try {
    const { detectVaultState } = await import('/vault-adapters.js');
    const state = await detectVaultState();
    if (hasWorkerRelay && !state?.lan?.available) {
      $('connexion-closed').hidden = false;
      return;
    }
    vaultMode = true;
    $('connexion-test-hint').textContent = state.hasMeta
      ? 'Connectez-vous avec le téléphone ou courriel et la phrase secrète de votre pharmacie.'
      : 'Aucune pharmacie inscrite pour le moment. Cliquez sur « Inscrire ma pharmacie ».';
    $('connexion-test-hint').hidden = false;
    $('connexion-form').hidden = false;
  } catch {
    $('connexion-closed').hidden = false;
  }
}
void init();
