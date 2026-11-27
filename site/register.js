// Public pharmacy registration request. It only records a claim for manual review: no account, no
// activation and no automatic approval. Phone control is optional and only reported as verified when a
// configured voice provider actually placed the call; with no provider the page says so and leaves the
// claim unverified instead of pretending to send a code.
const form = document.getElementById('register-form');
const error = document.getElementById('register-error');
const result = document.getElementById('register-result');
const button = document.getElementById('register-submit');
const voiceButton = document.getElementById('r-voice');
const voiceStatus = document.getElementById('r-voice-status');
const voiceCodeField = document.getElementById('r-voice-code-field');
const voiceCode = document.getElementById('r-voice-code');
const geoButton = document.getElementById('r-geo');
const geoRemove = document.getElementById('r-geo-remove');
const geoStatus = document.getElementById('r-geo-status');

let voiceChallengeId = null;
let geo = null;
let registrationClosed = true;
if (voiceButton) voiceButton.disabled = true;
if (geoButton) geoButton.disabled = true;
if (geoRemove) geoRemove.disabled = true;
if (button) button.disabled = true;
// The Worker is authoritative for the current terms hash/version. The static value is only a
// fallback for a relay without the terms endpoint; a stale version is refused by the server.
let termsVersion = document.getElementById('terms-version')?.textContent?.trim() || '2026-11-20-draft-1';
fetch('/relay/v1/client-config', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  .then((response) => response.ok ? response.json() : null)
  .then((answer) => {
    if (!answer || answer.registration !== 'synthetic-fixtures') return;
    registrationClosed = false;
    if (form) form.hidden = false;
    const closed = document.getElementById('registration-closed');
    if (closed) closed.hidden = true;
    if (button) button.disabled = false;
    if (voiceButton) voiceButton.disabled = false;
    if (geoButton) geoButton.disabled = false;
    if (geoRemove) geoRemove.disabled = false;
  })
  .catch(() => { /* closed by default; no claim is accepted */ });
fetch('/relay/v1/terms', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  .then((response) => response.ok ? response.json() : null)
  .then((answer) => {
    if (answer?.terms?.version) {
      termsVersion = answer.terms.version;
      const node = document.getElementById('terms-version');
      if (node) node.textContent = answer.terms.version;
    }
  })
  .catch(() => { /* the server still decides; a stale version is refused */ });

function fail(message) {
  error.textContent = message;
  error.hidden = false;
}

voiceButton?.addEventListener('click', async () => {
  voiceStatus.textContent = '';
  voiceChallengeId = null;
  voiceCodeField.hidden = true;
  const phone = document.getElementById('r-phone').value.trim();
  if (!phone) return fail('Indiquez le téléphone officiel de l’établissement avant la vérification.');
  voiceButton.disabled = true;
  try {
    const response = await fetch('/relay/v1/registration-voice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone }),
      signal: AbortSignal.timeout(20_000),
    });
    const answer = await response.json().catch(() => null);
    if (response.status === 503 || answer?.code === 'voice-provider-unconfigured') {
      // Fail closed and say so: no call was placed.
      voiceStatus.textContent = 'La vérification par appel n’est pas configurée sur cette plateforme. Votre demande reste possible et sera vérifiée manuellement.';
      return;
    }
    if (!response.ok || !answer?.ok) {
      voiceStatus.textContent = answer?.code === 'phone-invalid'
        ? 'Numéro de téléphone non reconnu.'
        : 'L’appel n’a pas pu être placé. Réessayez ou laissez la vérification manuelle.';
      return;
    }
    voiceChallengeId = answer.challengeId;
    voiceCodeField.hidden = false;
    voiceStatus.textContent = `Appel placé. Entrez le code à 6 chiffres (valide jusqu’à ${new Date(answer.expiresAt).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' })}).`;
    voiceCode.focus();
  } catch {
    voiceStatus.textContent = 'L’appel n’est pas confirmé. Réessayez ou laissez la vérification manuelle.';
  } finally {
    voiceButton.disabled = false;
  }
});

// Same three-decimal quantization the relay enforces, applied before the value leaves the browser.
// It is a coarse hint, not an anonymity guarantee: longitude spacing depends on latitude.
const round3 = (value) => Math.round(Number(value) * 1000) / 1000;
const validGeo = (position) => {
  const lat = position?.coords?.latitude;
  const lon = position?.coords?.longitude;
  return typeof lat === 'number' && typeof lon === 'number'
    && Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
};

geoButton?.addEventListener('click', () => {
  if (!('geolocation' in navigator)) {
    geoStatus.textContent = 'Position non disponible dans ce navigateur.';
    return;
  }
  geoButton.disabled = true;
  navigator.geolocation.getCurrentPosition((position) => {
    geoButton.disabled = false;
    // Coarse advisory position only. It is never required and never treated as proof of the address.
    if (!validGeo(position)) {
      geoStatus.textContent = 'Position non disponible. L’inscription reste possible.';
      return;
    }
    const accuracy = position.coords.accuracy;
    geo = {
      lat: round3(position.coords.latitude),
      lon: round3(position.coords.longitude),
      // Optional accuracy is never rounded down: a smaller number would overstate the device.
      accuracyM: typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0
        ? Math.ceil(accuracy) : null,
      capturedAt: new Date().toISOString(),
    };
    geoRemove.hidden = false;
    geoStatus.textContent = 'Position ajoutée comme indice seulement. L’inscription ne dépend pas d’elle.';
  }, () => {
    geoButton.disabled = false;
    geoStatus.textContent = 'Position refusée ou indisponible. L’inscription reste possible.';
  }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 });
});

geoRemove?.addEventListener('click', () => {
  geo = null;
  geoRemove.hidden = true;
  geoStatus.textContent = 'Position retirée. L’inscription reste possible.';
});

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (registrationClosed) return;
  error.hidden = true;
  if (!form.reportValidity()) return;
  button.disabled = true;
  const data = new FormData(form);
  const code = voiceChallengeId ? String(voiceCode?.value ?? '').replace(/[^0-9]/g, '') : '';
  if (voiceChallengeId && code.length !== 6) {
    button.disabled = false;
    return fail('Entrez le code à 6 chiffres énoncé par l’appel, ou rechargez la page pour une demande sans vérification par appel.');
  }
  const body = {
    name: data.get('name'), address: data.get('address'), city: data.get('city'),
    postalCode: data.get('postalCode'), phone: data.get('phone'),
    ownerName: data.get('ownerName'), ownerReference: data.get('ownerReference'),
    representative: data.get('representative'), representativeRole: data.get('representativeRole'),
    contact: data.get('contact'), note: data.get('note'),
    consent: data.get('consent') === 'on',
    terms: {
      accepted: data.get('terms') === 'on',
      version: termsVersion,
      representative: String(data.get('representative') ?? ''),
      declaredAuthority: data.get('authority') === 'on',
      fallbackAcknowledged: data.get('fallback') === 'on',
    },
    ...(voiceChallengeId ? { voiceChallengeId, voiceCode: code } : {}),
    ...(geo ? { geo } : {}),
  };
  try {
    // A bounded wait: a hung request must not leave the sender believing the claim was sent.
    const response = await fetch('/relay/v1/registration-requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const answer = await response.json().catch(() => null);
    if (response.status === 429) return fail('Trop de demandes. Réessayez plus tard.');
    if (!response.ok || !answer?.ok) {
      const code = answer?.code ?? '';
      if (code === 'registration-duplicate') return fail('Une demande pour ce numéro est déjà en cours d’examen.');
      if (code === 'consent-required') return fail('La confirmation d’autorisation est requise.');
      if (code === 'terms-acceptance-required') return fail('Vous devez accepter les conditions de participation pour envoyer la demande.');
      if (code === 'terms-version-stale') return fail('Les conditions ont changé. Rechargez la page et relisez la version courante.');
      if (code === 'terms-hash-mismatch') return fail('La version des conditions ne correspond pas. Rechargez la page avant de réessayer.');
      if (code === 'terms-fallback-acknowledgement-required') return fail('La confirmation d’un moyen téléphonique indépendant est requise.');
      if (code === 'terms-authority-required') return fail('La déclaration d’autorité est requise.');
      if (code === 'terms-representative-mismatch') return fail('Le nom de la personne responsable doit correspondre à celui des conditions.');
      if (code === 'voice-code-invalid') return fail('Code d’appel invalide. Vérifiez les six chiffres.');
      if (code === 'voice-code-expired') return fail('Code d’appel expiré. Demandez un nouvel appel ou continuez sans vérification par appel.');
      if (code === 'voice-attempts-exceeded') return fail('Trop de tentatives pour ce code. Demandez un nouvel appel ou continuez sans vérification par appel.');
      if (code === 'registration-synthetic-only') return fail('Les inscriptions publiques sont fermees dans cette version. Aucune demande n a ete transmise.');
      if (code === 'registration-fixture-only') return fail('Cette demande ne correspond pas aux donnees fictives autorisees.');
      return fail('La demande n’a pas pu être enregistrée. Vérifiez les champs et réessayez.');
    }
    document.getElementById('register-reference').textContent = answer.reference;
    const status = document.getElementById('register-result-status');
    if (status) {
      status.textContent = answer.phoneControl === 'voice-verified'
        ? 'Numéro vérifié par appel. Statut : en attente d’examen manuel. La pharmacie n’est pas encore publiée.'
        : 'Statut : en attente d’examen manuel. Aucun numéro n’a été vérifié automatiquement et la pharmacie n’est pas encore publiée.';
    }
    form.hidden = true;
    result.hidden = false;
    result.focus?.();
  } catch (error) {
    fail(error?.name === 'TimeoutError'
      ? 'Délai dépassé : la demande n’est pas confirmée. Vérifiez puis réessayez.'
      : 'Connexion impossible. Rien n’est confirmé. Réessayez.');
  } finally {
    button.disabled = false;
  }
});
