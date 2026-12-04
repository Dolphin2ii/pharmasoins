import { handoffFetch } from '/consultation-handoff.js';

const $ = (id) => document.getElementById(id);
const form = $('register-form');
const error = $('register-error');

function formatPhone(value) {
  let digits = String(value).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  // Preserve an over-long number so validation can refuse it; truncating an 11-digit value without
  // a leading 1 would silently replace it with a different, valid-looking number.
  if (digits.length > 6) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length > 3) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return digits;
}

function attachPhoneFormatting(id) {
  const input = $(id);
  if (!input) return;
  input.addEventListener('input', () => {
    const position = input.selectionStart ?? input.value.length;
    const digitsBefore = input.value.slice(0, position).replace(/\D/g, '').length;
    input.value = formatPhone(input.value);
    let seen = 0;
    let cursor = 0;
    while (cursor < input.value.length && seen < digitsBefore) {
      if (/\d/.test(input.value[cursor])) seen += 1;
      cursor += 1;
    }
    input.setSelectionRange(cursor, cursor);
  });
}

attachPhoneFormatting('r-phone');
attachPhoneFormatting('r-fax');

let addressTimer;
let addressSearchSeq = 0;
let selectedPlaceId = null;

async function searchAddress() {
  clearTimeout(addressTimer);
  const input = $('address-search');
  const status = $('address-search-status');
  const list = $('address-suggestions');
  if (!input || !list) return;
  const query = input.value.trim();
  if (query.length < 3) {
    list.hidden = true;
    return;
  }
  const seq = ++addressSearchSeq;
  status.textContent = 'Recherche en cours…';
  const result = await handoffFetch('pharmacy-address-search', { query });
  if (seq !== addressSearchSeq) return;
  if (!result.ok || !Array.isArray(result.suggestions)) {
    list.hidden = true;
    status.textContent = 'Recherche d’adresse indisponible. Entrez l’adresse manuellement.';
    return;
  }
  list.replaceChildren();
  if (!result.suggestions.length) {
    list.hidden = true;
    status.textContent = 'Aucune adresse trouvée. Entrez l’adresse manuellement.';
    return;
  }
  status.textContent = 'Choisissez l’adresse exacte.';
  for (const suggestion of result.suggestions) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = suggestion.text;
    button.addEventListener('click', async () => {
      clearTimeout(addressTimer);
      const pickSeq = ++addressSearchSeq;
      status.textContent = 'Adresse en cours de chargement…';
      const detail = await handoffFetch('pharmacy-address-detail', { placeId: suggestion.placeId });
      if (pickSeq !== addressSearchSeq) return;
      if (!detail.ok || !detail.address) {
        status.textContent = 'Cette adresse n’a pas pu être remplie. Entrez-la manuellement.';
        return;
      }
      selectedPlaceId = suggestion.placeId || null;
      $('r-street').value = detail.address.street;
      $('r-city').value = detail.address.city;
      $('r-postal').value = detail.address.postalCode;
      $('r-province').value = 'QC';
      if (detail.place?.name && !$('r-name').value.trim()) $('r-name').value = detail.place.name;
      if (detail.place?.phone && !$('r-phone').value.trim()) $('r-phone').value = formatPhone(detail.place.phone);
      list.hidden = true;
      status.textContent = 'Adresse remplie. Vérifiez la rue, la ville et le code postal.';
      $('r-street').focus();
    });
    item.append(button);
    list.append(item);
  }
  list.hidden = false;
}

function initPlaces(places) {
  const field = $('address-search-field');
  if (!field || !places?.enabled) return;
  field.hidden = false;
  const input = $('address-search');
  input.addEventListener('input', () => {
    clearTimeout(addressTimer);
    addressSearchSeq += 1;
    addressTimer = setTimeout(() => { void searchAddress(); }, 350);
  });
  $('address-search-button').addEventListener('click', () => {
    clearTimeout(addressTimer);
    void searchAddress();
  });
  for (const id of ['r-street', 'r-city', 'r-postal']) {
    $(id)?.addEventListener('input', () => { selectedPlaceId = null; });
  }
  if (places.stub) $('address-search-status').textContent = 'Mode local : suggestions d’adresse fictives.';
}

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
let challenge = null;
let lastBody = null;
let vaultMode = false;
let vaultContext = null;

if (pendingRef) {
  $('register-pending').hidden = false;
  $('manual-preview').href = '/remise' + pendingSuffix;
  $('manual-preview').hidden = false;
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
  show($('register-verification'), false);
  show($('register-manual'), false);
  show($('register-success'), false);
}
function showVerification() {
  show($('register-form'), false);
  show($('register-verification'));
  show($('register-manual'), false);
  $('verify-branch').textContent = `Pharmacie confirmée : ${challenge.branch.name}, ${challenge.branch.address}.`;
  $('verify-sent').textContent = challenge.channel === 'sms'
    ? `Code envoyé au ${lastBody.phone} par SMS.`
    : `Code envoyé au ${lastBody.phone} par appel vocal.`;
  $('verify-channel').value = challenge.channel;
  $('verify-code').value = '';
  $('verify-status').textContent = '';
  $('verify-code').focus();
}
function showManual() {
  show($('register-form'), false);
  show($('register-verification'), false);
  show($('register-manual'));
}
function success(recoveryKey = '') {
  show($('register-form'), false);
  show($('register-verification'), false);
  show($('register-manual'), false);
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
    // Fallback for blocked sessionStorage: the dashboard reads and scrubs the validated fragment.
    location.assign('/tableau' + pendingSuffix);
    return;
  }
  $('success-title').focus?.();
}

async function startVaultSignup(body) {
  error.hidden = true;
  $('register-verifying').textContent = 'Création du coffre chiffré de votre pharmacie…';
  $('register-verifying').hidden = false;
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
      $('register-signin').focus();
      return;
    }
    const addressLine = [
      body.branch.street,
      [body.branch.city, body.branch.province, body.branch.postalCode].filter(Boolean).join(' '),
    ].filter(Boolean).join(', ');
    const { vault, recoveryKey } = await PharmacyVault.create({
      adapter: state.adapter,
      pharmacy: {
        name: body.branch.name,
        address: addressLine,
        phone: body.phone,
        fax: body.fax,
        email: body.email,
        applicantName: body.applicantName,
        termsVersion: body.termsVersion,
      },
      passphrase: body.password,
    });
    await vault.dispatch('pharmacy-settings', { accept: true, callbacks: false });
    vault.lock('handoff');
    setVaultHandoffSession({
      mode: state.mode,
      secret: body.password,
      pharmacyName: body.branch.name,
    });
    if (pendingRef) stashPendingClaimRef(pendingRef);
    success(recoveryKey);
  } catch (err) {
    if (err?.message === 'passphrase-too-short') fail('Utilisez au moins 12 caractères.');
    else fail('Impossible de créer le coffre chiffré de la pharmacie.');
  } finally {
    $('register-verifying').hidden = true;
    $('register-submit').disabled = false;
  }
}

async function start(body) {
  error.hidden = true;
  $('register-verifying').hidden = false;
  $('register-submit').disabled = true;
  const result = await handoffFetch('pharmacy-start', body);
  $('register-verifying').hidden = true;
  $('register-submit').disabled = false;
  if (result.ok && result.bypass) { success(); return; }
  if (result.ok) {
    challenge = { challenge: result.challenge, channel: result.channel, expiresAt: result.expiresAt, branch: result.branch };
    lastBody = { ...body, channel: result.channel };
    showVerification();
    return;
  }
  if (result.code === 'manual-review') { showManual(); return; }
  if (result.code === 'pharmacy-exists') {
    fail('Cette pharmacie est déjà inscrite. Connectez-vous pour continuer.');
    $('register-signin').focus();
    return;
  }
  if (result.code === 'email-in-use') { fail('Ce courriel est déjà utilisé par un autre compte pharmacie.'); return; }
  if (result.code === 'wait-before-resend') { fail('Patientez avant de demander un autre code.'); return; }
  if (result.code === 'signup-required') { fail('Inscrivez votre pharmacie pour continuer.'); return; }
  if (result.code === 'password-too-short') { fail('Utilisez au moins 12 caractères.'); return; }
  if (result.code === 'password-too-long') { fail('Utilisez au plus 128 caractères.'); return; }
  if (result.code === 'password-too-simple') { fail('Ce mot de passe est trop simple.'); return; }
  fail('La vérification n’a pas pu être effectuée. Vérifiez les champs et réessayez.');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  error.hidden = true;
  if (!form.reportValidity()) return;
  if ($('r-password').value !== $('r-password-confirm').value) return fail('Les mots de passe ne correspondent pas.');
  if (!/^[GHJ]\d[A-Z]\s?\d[A-Z]\d$/i.test($('r-postal').value.trim())) return fail('Indiquez un code postal québécois valide.');
  if (!$('r-terms').checked) return fail('Vous devez accepter les conditions de participation.');
  if (!$('r-authority').checked) return fail('La confirmation d’autorité et de continuité téléphonique est requise.');
  lastBody = {
    phone: $('r-phone').value.trim(), flow: 'signup', channel: $('r-channel').value,
    branch: {
      name: $('r-name').value.trim(), street: $('r-street').value.trim(), city: $('r-city').value.trim(),
      province: $('r-province').value, postalCode: $('r-postal').value.trim(),
      ...(selectedPlaceId ? { placeId: selectedPlaceId } : {}),
    },
    email: $('r-email').value.trim(), fax: $('r-fax').value.trim(),
    password: $('r-password').value, applicantName: $('r-applicant').value.trim(),
    authority: true, termsVersion: $('terms-version').textContent.trim(),
  };
  if (vaultMode) {
    await startVaultSignup(lastBody);
    return;
  }
  await start(lastBody);
});

$('verify-confirm').addEventListener('click', async () => {
  if (!challenge) return;
  $('verify-confirm').disabled = true;
  const result = await handoffFetch('pharmacy-verify', {
    challenge: challenge.challenge, code: $('verify-code').value.trim(), authorized: true,
  });
  $('verify-confirm').disabled = false;
  if (result.ok) { success(); return; }
  $('verify-status').textContent = result.code === 'verification-refused'
    ? 'Code invalide ou expiré. Demandez un nouveau code.' : 'La vérification a échoué. Réessayez.';
});

$('verify-resend').addEventListener('click', async () => {
  if (!lastBody) return;
  lastBody = { ...lastBody, channel: $('verify-channel').value };
  $('verify-resend').disabled = true;
  const result = await handoffFetch('pharmacy-start', lastBody);
  $('verify-resend').disabled = false;
  if (result.ok) {
    challenge = { challenge: result.challenge, channel: result.channel, expiresAt: result.expiresAt, branch: result.branch };
    showVerification();
  } else if (result.code === 'wait-before-resend') {
    $('verify-status').textContent = 'Patientez avant de demander un autre code.';
  } else {
    $('verify-status').textContent = 'Le nouveau code n’a pas pu être envoyé.';
  }
});

$('verify-channel').addEventListener('change', () => { if (lastBody) lastBody.channel = $('verify-channel').value; });
$('manual-correct').addEventListener('click', showForm);
$('manual-submit').addEventListener('click', () => {
  $('manual-status').textContent = 'Demande fictive transmise pour examen manuel. Aucun compte n’est activé.';
});
$('register-signin').addEventListener('click', () => {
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

async function init() {
  fetch('/relay/v1/terms', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    .then((response) => response.ok ? response.json() : null)
    .then((answer) => {
      if (answer?.terms?.version) $('terms-version').textContent = answer.terms.version;
    })
    .catch(() => { /* the form still validates locally */ });
  const config = await handoffFetch('pharmacy-config');
  if (config.ok) {
    initPlaces(config.places);
    showForm();
    return;
  }
  if (!String(location?.protocol ?? '').startsWith('http')) {
    show($('register-closed'));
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
    vaultContext = await detectVaultState();
    if (hasWorkerRelay && !vaultContext?.lan?.available) {
      show($('register-closed'));
      return;
    }
    vaultMode = true;
    const channelField = $('r-channel')?.closest?.('.field');
    if (channelField) channelField.hidden = true;
    showForm();
  } catch {
    show($('register-closed'));
  }
}
void init();
