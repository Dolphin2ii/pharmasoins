// Public pharmacy registration request. It only records a claim for manual review: no account, no
// activation, no challenge delivery and no automatic verification. A duplicate or invalid request is
// reported without revealing any other request's details.
const form = document.getElementById('register-form');
const error = document.getElementById('register-error');
const result = document.getElementById('register-result');
const button = document.getElementById('register-submit');

function fail(message) {
  error.textContent = message;
  error.hidden = false;
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  error.hidden = true;
  if (!form.reportValidity()) return;
  button.disabled = true;
  const data = new FormData(form);
  const body = {
    name: data.get('name'), address: data.get('address'), city: data.get('city'),
    postalCode: data.get('postalCode'), phone: data.get('phone'),
    ownerName: data.get('ownerName'), ownerReference: data.get('ownerReference'),
    representative: data.get('representative'), representativeRole: data.get('representativeRole'),
    contact: data.get('contact'), note: data.get('note'),
    consent: data.get('consent') === 'on',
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
      return fail('La demande n’a pas pu être enregistrée. Vérifiez les champs et réessayez.');
    }
    document.getElementById('register-reference').textContent = answer.reference;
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
