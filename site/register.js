import { handoffFetch } from '/consultation-handoff.js';

const $ = (id) => document.getElementById(id);
const form = $('register-form');
const error = $('register-error');

function passwordRuleMessage() {
  return vaultMode
    ? 'Le mot de passe doit contenir au moins 12 caractères, dont une majuscule, un chiffre et un symbole.'
    : 'Le mot de passe doit contenir au moins 8 caractères, dont une majuscule, un chiffre et un symbole.';
}

function passwordProblem(password) {
  const minLen = vaultMode ? 12 : 8;
  if (typeof password !== 'string' || password.length < minLen) return 'password-too-short';
  if (password.length > 128) return 'password-too-long';
  if (!/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9\s]/.test(password)) return 'password-requirements';
  return null;
}

const addressInput = $('r-address');
const addressSuggestions = $('r-address-suggestions');
let selectedAddress = null;
let selectedAddressValue = '';
let addressSearchTimer = null;
let addressSearchSeq = 0;
let addressSelectionSeq = 0;

function currentLang() {
  return document.documentElement.lang?.startsWith('en') ? 'en' : 'fr';
}

function hideAddressSuggestions() {
  addressSearchSeq += 1;
  if (addressSearchTimer) globalThis.clearTimeout?.(addressSearchTimer);
  if (!addressSuggestions) return;
  addressSuggestions.hidden = true;
  addressSuggestions.replaceChildren();
}

async function selectAddressSuggestion(item) {
  if (!addressInput || !item?.placeId) return;
  hideAddressSuggestions();
  const selection = ++addressSelectionSeq;
  const detail = await handoffFetch('pharmacy-address-detail', { placeId: item.placeId }).catch(() => null);
  // A manual edit, a newer selection or an unavailable Places service degrades to free-text.
  if (selection !== addressSelectionSeq || detail?.code === 'places-unavailable') return;
  if (!detail?.ok || !detail.address) return;
  const street = String(detail.address.street ?? '').trim();
  const city = String(detail.address.city ?? '').trim();
  const postalCode = String(detail.address.postalCode ?? '').trim();
  if (!street || !city) return;
  const formatted = `${street}, ${city}, QC ${postalCode}`.replace(/\s+/g, ' ').trim();
  addressInput.value = formatted;
  selectedAddressValue = formatted;
  selectedAddress = { street, city, postalCode, placeId: item.placeId };
  const nameField = $('r-name');
  const placeName = String(detail.place?.name ?? '').trim();
  if (nameField && !nameField.value.trim() && placeName) nameField.value = placeName;
  const phoneField = $('r-phone');
  const placePhone = String(detail.place?.formattedPhone ?? detail.place?.phone ?? '').trim();
  if (phoneField && !phoneField.value.trim() && placePhone) phoneField.value = placePhone;
}

function renderAddressSuggestions(items) {
  if (!addressSuggestions) return;
  addressSuggestions.replaceChildren();
  for (const item of items.slice(0, 6)) {
    if (!item?.placeId) continue;
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.tabIndex = 0;
    li.textContent = String(item.text ?? '').trim();
    const choose = () => { void selectAddressSuggestion(item); };
    li.addEventListener('click', choose);
    li.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        choose();
      }
    });
    addressSuggestions.append(li);
  }
  addressSuggestions.hidden = addressSuggestions.children.length === 0;
}

function initAddressAutocomplete() {
  if (!addressInput || !addressSuggestions) return;
  addressInput.setAttribute?.('aria-autocomplete', 'list');
  addressInput.setAttribute?.('aria-controls', 'r-address-suggestions');
  addressInput.addEventListener?.('keydown', (event) => {
    if (event.key === 'Escape') hideAddressSuggestions();
  });
  document?.addEventListener?.('click', (event) => {
    if (event.target !== addressInput && !addressSuggestions.contains?.(event.target)) hideAddressSuggestions();
  });
  addressInput.addEventListener?.('input', () => {
    addressSelectionSeq += 1;
    if (addressInput.value.trim() !== selectedAddressValue) {
      selectedAddressValue = '';
      selectedAddress = null;
    }
    hideAddressSuggestions();
    const query = addressInput.value.trim();
    if (query.length < 3 || typeof handoffFetch !== 'function') return;
    const seq = ++addressSearchSeq;
    addressSearchTimer = globalThis.setTimeout?.(async () => {
      const result = await handoffFetch('pharmacy-address-search', { query, lang: currentLang() }).catch(() => null);
      if (seq !== addressSearchSeq) return;
      if (!result?.ok || !Array.isArray(result.suggestions)) { hideAddressSuggestions(); return; }
      renderAddressSuggestions(result.suggestions);
    }, 250);
  });
}

function collectPharmacyFields() {
  const address = ($('r-address')?.value ?? '').trim();
  const phone = ($('r-phone')?.value ?? '').trim();
  const fax = ($('r-fax')?.value ?? '').trim();
  const structured = address && selectedAddress && address === selectedAddressValue ? selectedAddress : null;
  return { address, phone, fax, structured };
}

initAddressAutocomplete();

function parseInitialHash() {
  try {
    const h = new URLSearchParams(String(location.hash ?? '').replace(/^#/, ''));
    const confirm = /^[a-f0-9]{64}$/.test(h.get('confirm') ?? '') ? h.get('confirm') : null;
    const q = (h.get('q') ?? '').trim();
    const v = (h.get('v') ?? '').trim();
    const r = (h.get('r') ?? '').trim();
    const fromHash = q.startsWith('PSQ1:') ? q
      : v.startsWith('PSV1:') ? v
      : /^[a-f0-9]{64}$/.test(r) ? r : null;
    if (fromHash) return { confirm, pending: fromHash };
    try {
      const stored = String(sessionStorage.getItem('ps_pending_claim_ref') ?? '').trim();
      const valid = stored.startsWith('PSQ1:') || stored.startsWith('PSV1:') || /^[a-f0-9]{64}$/.test(stored) ? stored : null;
      return { confirm, pending: valid };
    } catch {
      return { confirm, pending: null };
    }
  } catch {
    return { confirm: null, pending: null };
  }
}

function claimHashSuffix(claim) {
  if (!claim) return '';
  if (claim.startsWith('PSQ1:')) return '#q=' + encodeURIComponent(claim);
  if (claim.startsWith('PSV1:')) return '#v=' + encodeURIComponent(claim);
  if (/^[a-f0-9]{64}$/.test(claim)) return '#r=' + claim;
  return '';
}

const initialHash = parseInitialHash();
const pendingRef = initialHash.pending;
const pendingSuffix = claimHashSuffix(pendingRef);
let pendingConfirmToken = initialHash.confirm;
let lastSignupPayload = null;
let vaultMode = false;

if (pendingRef) {
  if ($('register-pending')) $('register-pending').hidden = false;
  if ($('manual-preview')) {
    $('manual-preview').href = '/remise' + pendingSuffix;
    $('manual-preview').hidden = false;
  }
  for (const link of document.querySelectorAll('a[href="/connexion"]')) link.href = '/connexion' + pendingSuffix;
  try { sessionStorage.setItem('ps_pending_claim_ref', pendingRef); } catch { /* storage blocked */ }
}
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

function fail(message) {
  error.textContent = message;
  error.hidden = false;
}
function show(node, visible = true) { if (node) node.hidden = !visible; }
function showForm() {
  show($('register-form'));
  show($('register-email-sent'), false);
  show($('register-success'), false);
}

function showEmailSent(result, email) {
  show($('register-form'), false);
  show($('register-email-sent'));
  show($('register-success'), false);
  if ($('email-sent-desc')) {
    $('email-sent-desc').textContent = `Un courriel de confirmation a été envoyé à ${email}. Cliquez sur le lien reçu pour activer votre compte et ouvrir le tableau de bord.`;
  }
  if ($('resend-confirm-status')) $('resend-confirm-status').textContent = '';
  const hasDev = Boolean(result?.simulated && result?.devConfirmUrl);
  show($('email-sent-local'), hasDev);
  const devLink = $('dev-confirm-link');
  if (devLink) {
    devLink.hidden = !hasDev;
    if (hasDev) devLink.href = result.devConfirmUrl;
  }
}

function success(recoveryKey = '') {
  show($('register-form'), false);
  show($('register-email-sent'), false);
  show($('register-success'));
  $('success-status').textContent = vaultMode
    ? 'Le coffre chiffré de votre pharmacie est prêt. Notez la clé de récupération ci-dessous avant d’ouvrir le tableau de bord.'
    : 'Votre compte pharmacie est actif.';
  if (vaultMode && recoveryKey) {
    if ($('register-dashboard-link')) $('register-dashboard-link').hidden = true;
    if ($('register-recovery-box')) $('register-recovery-box').hidden = false;
    if ($('register-recovery-key')) $('register-recovery-key').textContent = recoveryKey;
    if ($('register-recovery-ack')) $('register-recovery-ack').checked = false;
    if ($('register-open-dashboard')) {
      $('register-open-dashboard').hidden = false;
      $('register-open-dashboard').disabled = true;
    }
    $('register-recovery-key')?.focus?.();
    return;
  }
  if ($('register-recovery-box')) $('register-recovery-box').hidden = true;
  if ($('register-open-dashboard')) $('register-open-dashboard').hidden = true;
  if ($('register-dashboard-link')) $('register-dashboard-link').hidden = false;
  if (pendingRef) {
    location.assign('/tableau' + pendingSuffix);
    return;
  }
  $('success-title')?.focus?.();
}

async function confirmTokenFlow(token) {
  if (!token) return false;
  if ($('register-verifying')) {
    $('register-verifying').textContent = 'Confirmation de votre courriel en cours…';
    $('register-verifying').hidden = false;
  }
  const result = await handoffFetch('pharmacy-confirm-email', { token });
  if ($('register-verifying')) $('register-verifying').hidden = true;
  if (result.ok) {
    if (pendingRef) {
      try { sessionStorage.setItem('ps_pending_claim_ref', pendingRef); } catch { /* ignore */ }
    }
    location.assign('/tableau' + pendingSuffix);
    return true;
  }
  showForm();
  fail('Lien de confirmation invalide ou expiré. Inscrivez-vous de nouveau pour recevoir un nouveau lien.');
  return false;
}

async function startVaultSignup({ email, password, name, address = '', phone = '', fax = '', termsVersion }) {
  error.hidden = true;
  if ($('register-verifying')) {
    $('register-verifying').textContent = 'Création du coffre chiffré de votre pharmacie…';
    $('register-verifying').hidden = false;
  }
  $('register-submit').disabled = true;
  try {
    const [{ detectVaultState, setVaultHandoffSession, stashPendingClaimRef }, { PharmacyVault }] = await Promise.all([
      import('/vault-adapters.js'),
      import('/pharmacy-vault.js'),
    ]);
    const state = await detectVaultState();
    const existingMeta = await state.adapter.readMeta();
    if (existingMeta) {
      fail('Cette pharmacie a déjà un coffre chiffré. Connectez-vous pour continuer.');
      $('register-signin')?.focus();
      return;
    }
    const { vault, recoveryKey } = await PharmacyVault.create({
      adapter: state.adapter,
      pharmacy: {
        name: name || 'Ma pharmacie',
        address,
        phone,
        ...(fax ? { fax } : {}),
        email,
        termsVersion,
      },
      passphrase: password,
    });
    await vault.dispatch('pharmacy-settings', { accept: true, callbacks: false });
    vault.lock('handoff');
    setVaultHandoffSession({
      mode: state.mode,
      secret: password,
      pharmacyName: name || 'Ma pharmacie',
    });
    if (pendingRef) stashPendingClaimRef(pendingRef);
    success(recoveryKey);
  } catch (err) {
    if (err?.message === 'vault-passphrase-too-short' || err?.message === 'passphrase-too-short') {
      fail('Le coffre chiffré exige un mot de passe d’au moins 12 caractères.');
    } else {
      fail('Impossible de créer le coffre chiffré de la pharmacie.');
    }
  } finally {
    if ($('register-verifying')) $('register-verifying').hidden = true;
    $('register-submit').disabled = false;
  }
}

async function submitEmailSignup(payload) {
  error.hidden = true;
  if ($('register-verifying')) {
    $('register-verifying').textContent = 'Envoi du courriel de confirmation…';
    $('register-verifying').hidden = false;
  }
  $('register-submit').disabled = true;
  const result = await handoffFetch('pharmacy-signup-email', payload);
  if ($('register-verifying')) $('register-verifying').hidden = true;
  $('register-submit').disabled = false;
  if (result.ok && result.pendingConfirmation) {
    showEmailSent(result, payload.email);
    return;
  }
  if (result.code === 'email-in-use') {
    fail('Ce courriel est déjà utilisé par un compte pharmacie. Connectez-vous.');
    $('register-signin')?.focus();
    return;
  }
  if (result.code === 'wait-before-resend') { fail('Patientez quelques secondes avant de renvoyer un courriel.'); return; }
  if (result.code === 'email-invalid') { fail('Indiquez une adresse courriel valide.'); return; }
  if (result.code === 'password-requirements' || result.code === 'password-too-short') { fail(passwordRuleMessage()); return; }
  if (result.code === 'password-too-long') { fail('Utilisez au plus 128 caractères.'); return; }
  if (result.code === 'password-too-simple') { fail('Ce mot de passe est trop simple.'); return; }
  if (result.code === 'phone-in-use') { fail('Ce numéro de téléphone est déjà associé à un autre compte.'); return; }
  fail('Impossible de créer le compte pour le moment. Réessayez.');
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  error.hidden = true;
  const password = $('r-password').value;
  if (password && passwordProblem(password)) {
    fail(passwordRuleMessage());
    $('r-password')?.focus();
    return;
  }
  if (!form.reportValidity()) return;
  if (password !== $('r-password-confirm').value) return fail('Les mots de passe ne correspondent pas.');
  if (!$('r-terms').checked) return fail('Vous devez accepter les conditions de participation.');
  const email = $('r-email').value.trim();
  const pharmacyName = ($('r-name')?.value ?? '').trim() || 'Ma pharmacie';
  const termsVersion = $('terms-version')?.textContent?.trim() || '';
  const { address, phone, fax, structured } = collectPharmacyFields();
  if (vaultMode) {
    await startVaultSignup({ email, password, name: pharmacyName, address, phone, fax, termsVersion });
    return;
  }
  lastSignupPayload = {
    email,
    password,
    pharmacyName,
    termsVersion,
    authority: true,
    origin: location.origin,
    ...(pendingRef ? { pendingRef } : {}),
    locale: document.documentElement.lang?.startsWith('en') ? 'en' : 'fr',
    ...(address ? { address } : {}),
    ...(structured ? {
      street: structured.street,
      city: structured.city,
      postalCode: structured.postalCode,
      ...(structured.placeId ? { placeId: structured.placeId } : {}),
    } : {}),
    ...(phone ? { phone } : {}),
    ...(fax ? { fax } : {}),
  };
  await submitEmailSignup(lastSignupPayload);
});

$('resend-confirm-email')?.addEventListener('click', async () => {
  if (!lastSignupPayload) return;
  $('resend-confirm-email').disabled = true;
  const result = await handoffFetch('pharmacy-signup-email', lastSignupPayload);
  $('resend-confirm-email').disabled = false;
  if (result.ok && result.pendingConfirmation) {
    showEmailSent(result, lastSignupPayload.email);
    if ($('resend-confirm-status')) $('resend-confirm-status').textContent = 'Nouveau courriel de confirmation envoyé.';
  } else if (result.code === 'wait-before-resend') {
    if ($('resend-confirm-status')) $('resend-confirm-status').textContent = 'Patientez quelques secondes avant de demander un autre courriel.';
  } else {
    if ($('resend-confirm-status')) $('resend-confirm-status').textContent = 'Impossible de renvoyer le courriel.';
  }
});

$('dev-confirm-link')?.addEventListener('click', async (event) => {
  const href = $('dev-confirm-link')?.getAttribute('href') || '';
  const m = /#confirm=([a-f0-9]{64})/.exec(href);
  if (!m) return;
  event.preventDefault();
  await confirmTokenFlow(m[1]);
});

$('register-signin')?.addEventListener('click', () => {
  if (pendingRef) { try { sessionStorage.setItem('ps_pending_claim_ref', pendingRef); } catch { /* storage blocked */ } }
});
$('register-recovery-copy')?.addEventListener('click', async () => {
  const key = $('register-recovery-key')?.textContent ?? '';
  if (!key) return;
  try {
    await navigator.clipboard.writeText(key);
    if ($('success-status')) $('success-status').textContent = 'Clé de récupération copiée.';
  } catch { /* ignore */ }
});
$('register-recovery-ack')?.addEventListener('change', () => {
  if ($('register-open-dashboard')) $('register-open-dashboard').disabled = !$('register-recovery-ack')?.checked;
});
$('register-open-dashboard')?.addEventListener('click', () => {
  if ($('register-recovery-key')) $('register-recovery-key').textContent = '';
  if (pendingRef) {
    try { sessionStorage.setItem('ps_pending_claim_ref', pendingRef); } catch { /* storage blocked */ }
  }
  location.assign('/tableau' + pendingSuffix);
});

globalThis.addEventListener?.('hashchange', () => {
  const next = parseInitialHash();
  if (next.confirm && !vaultMode) void confirmTokenFlow(next.confirm);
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
  fetch('/relay/v1/terms', { cache: 'no-store', signal: AbortSignal.timeout(3000) })
    .then((response) => (response.ok ? response.json() : null))
    .then((answer) => {
      const el = $('terms-version');
      const nextVersion = typeof answer?.terms?.version === 'string' ? answer.terms.version.trim() : '';
      const currentVersion = (el?.textContent ?? '').trim();
      if (el && nextVersion && !nextVersion.includes('draft') && (!currentVersion || nextVersion >= currentVersion)) {
        el.textContent = nextVersion;
      }
    })
    .catch(() => { /* the form still validates locally */ });
  const [config, hasWorkerRelay] = await Promise.all([
    handoffFetch('pharmacy-config'),
    checkWorkerRelay(),
  ]);
  if (config.ok) {
    if (pendingConfirmToken) {
      const tok = pendingConfirmToken;
      pendingConfirmToken = null;
      await confirmTokenFlow(tok);
      return;
    }
    showForm();
    return;
  }
  if (!String(location?.protocol ?? '').startsWith('http') || (!config.localFirst && hasWorkerRelay)) {
    show($('register-closed'));
    return;
  }
  try {
    const { detectVaultState } = await import('/vault-adapters.js');
    await detectVaultState();
    vaultMode = true;
    if ($('r-password')) $('r-password').minLength = 12;
    if ($('r-password-confirm')) $('r-password-confirm').minLength = 12;
    if ($('register-password-hint')) {
      $('register-password-hint').textContent = 'Au moins 12 caractères, incluant au moins une majuscule, un chiffre et un symbole.';
    }
    showForm();
  } catch {
    show($('register-closed'));
  }
}
void init();
