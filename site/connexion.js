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

function parseResetTokenFromLocation() {
  try {
    const h = new URLSearchParams(String(location.hash ?? '').replace(/^#/, ''));
    const token = (h.get('reset') ?? '').trim();
    return /^[a-f0-9]{64}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

const pendingRef = parsePendingClaimFromLocation();
const resetToken = parseResetTokenFromLocation();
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
let activeResetToken = resetToken;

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
      error.textContent = 'Aucun coffre local trouvé dans ce navigateur. Inscrivez votre pharmacie ou ouvrez un dossier / restaurez une sauvegarde dans le tableau de bord.';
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

function showSigninForm() {
  if ($('connexion-form')) $('connexion-form').hidden = false;
  if ($('reset-request-panel')) $('reset-request-panel').hidden = true;
  if ($('reset-confirm-form')) $('reset-confirm-form').hidden = true;
}

function showResetRequest() {
  if ($('connexion-form')) $('connexion-form').hidden = true;
  if ($('reset-confirm-form')) $('reset-confirm-form').hidden = true;
  if ($('reset-request-panel')) $('reset-request-panel').hidden = false;
  if ($('reset-vault-note')) $('reset-vault-note').hidden = !vaultMode;
  if ($('reset-request-form')) $('reset-request-form').hidden = vaultMode;
  if ($('reset-request-status')) $('reset-request-status').textContent = '';
  if (!vaultMode && $('reset-identifier')) {
    if (!$('reset-identifier').value && $('login-phone')?.value) $('reset-identifier').value = $('login-phone').value.trim();
    $('reset-identifier').focus?.();
  }
}

function showResetConfirm() {
  if ($('connexion-form')) $('connexion-form').hidden = true;
  if ($('reset-request-panel')) $('reset-request-panel').hidden = true;
  if ($('reset-confirm-form')) $('reset-confirm-form').hidden = false;
  if ($('reset-confirm-error')) $('reset-confirm-error').hidden = true;
  if ($('reset-confirm-status')) $('reset-confirm-status').textContent = '';
  $('reset-new-password')?.focus?.();
}

$('forgot-password-toggle')?.addEventListener?.('click', showResetRequest);
$('reset-request-cancel')?.addEventListener?.('click', () => {
  showSigninForm();
  $('login-phone')?.focus?.();
});

$('reset-request-form')?.addEventListener?.('submit', async (event) => {
  event.preventDefault();
  const identifier = $('reset-identifier')?.value.trim() ?? '';
  const status = $('reset-request-status');
  if (!identifier) {
    if (status) status.textContent = 'Indiquez votre numéro de téléphone ou courriel.';
    $('reset-identifier')?.focus?.();
    return;
  }
  if ($('reset-request-submit')) $('reset-request-submit').disabled = true;
  const reply = await handoffFetch('pharmacy-password-reset-request', {
    identifier,
    origin: location.origin,
    locale: document.documentElement?.lang === 'en' ? 'en' : 'fr',
  });
  if ($('reset-request-submit')) $('reset-request-submit').disabled = false;
  if (!status) return;
  if (reply?.ok) {
    status.textContent = 'Si un courriel est associé à ce compte pharmacie, un lien de réinitialisation vient d’être envoyé par contact@pharmasoins.ca.';
  } else {
    status.textContent = reply?.code === 'email-unavailable'
      ? 'L’envoi de courriel n’est pas activé actuellement.'
      : 'Impossible d’envoyer le lien pour le moment. Réessayez.';
  }
});

$('reset-confirm-form')?.addEventListener?.('submit', async (event) => {
  event.preventDefault();
  const errEl = $('reset-confirm-error');
  const status = $('reset-confirm-status');
  if (errEl) errEl.hidden = true;
  const password = $('reset-new-password')?.value ?? '';
  const confirm = $('reset-new-password-confirm')?.value ?? '';
  const failReset = (msg) => {
    if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
    else if (status) status.textContent = msg;
  };
  if (password.length < 8) return failReset('Utilisez au moins 8 caractères.');
  if (password.length > 128) return failReset('Utilisez au plus 128 caractères.');
  if (!/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9\s]/.test(password)) {
    return failReset('Le mot de passe doit inclure au moins une majuscule, un chiffre et un symbole.');
  }
  if (password !== confirm) return failReset('Les mots de passe ne correspondent pas.');
  if (!activeResetToken) return failReset('Lien de réinitialisation invalide.');
  if ($('reset-confirm-submit')) $('reset-confirm-submit').disabled = true;
  const reply = await handoffFetch('pharmacy-password-reset-confirm', { token: activeResetToken, password });
  if ($('reset-confirm-submit')) $('reset-confirm-submit').disabled = false;
  if (reply?.ok) {
    activeResetToken = null;
    if ($('reset-new-password')) $('reset-new-password').value = '';
    if ($('reset-new-password-confirm')) $('reset-new-password-confirm').value = '';
    if ($('login-password')) $('login-password').value = '';
    showSigninForm();
    if ($('login-status')) $('login-status').textContent = 'Mot de passe mis à jour. Connectez-vous avec votre nouveau mot de passe.';
    $('login-phone')?.focus?.();
    return;
  }
  if (reply?.code === 'password-too-simple') return failReset('Ce mot de passe est trop simple.');
  if (reply?.code === 'password-requirements') {
    return failReset('Le mot de passe doit contenir au moins 8 caractères, dont une majuscule, un chiffre et un symbole.');
  }
  if (reply?.code === 'password-too-short') return failReset('Utilisez au moins 8 caractères.');
  if (reply?.code === 'password-too-long') return failReset('Utilisez au plus 128 caractères.');
  failReset('Ce lien est invalide ou expiré. Demandez un nouveau lien.');
});

async function checkWorkerRelay() {
  try {
    const cc = await fetch('/relay/v1/client-config', { cache: 'no-store' });
    if (!cc.ok) return false;
    const json = await cc.json().catch(() => null);
    return Boolean(json && (json.ok === true || typeof json.pharmacyIntake === 'boolean'));
  } catch {
    return false;
  }
}

async function init() {
  const [config, hasWorkerRelay] = await Promise.all([
    handoffFetch('pharmacy-config'),
    checkWorkerRelay(),
  ]);
  if (config.ok) {
    fixtures = config.fixtures === true;
    if ($('connexion-vault-hint')) $('connexion-vault-hint').hidden = true;
    if (activeResetToken) showResetConfirm();
    else showSigninForm();
    return;
  }
  if (!String(location?.protocol ?? '').startsWith('http') || (!config.localFirst && hasWorkerRelay)) {
    $('connexion-closed').hidden = false;
    return;
  }
  try {
    const { detectVaultState } = await import('/vault-adapters.js');
    const state = await detectVaultState();
    vaultMode = true;
    if ($('connexion-vault-hint')) {
      const hint = $('connexion-vault-hint');
      hint.replaceChildren();
      if (state.hasMeta) {
        hint.textContent = 'Connectez-vous avec le téléphone ou courriel et la phrase secrète de votre pharmacie.';
      } else {
        hint.append('Aucun coffre local détecté dans ce navigateur. Cliquez sur « Inscrire ma pharmacie » ou ');
        const link = document.createElement('a');
        link.href = '/tableau';
        link.textContent = 'ouvrez un dossier partagé / restaurez une sauvegarde →';
        hint.append(link);
      }
      hint.hidden = false;
    }
    showSigninForm();
  } catch {
    $('connexion-closed').hidden = false;
  }
}
void init();
