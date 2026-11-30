import { handoffFetch } from '/consultation-handoff.js';

const $ = (id) => document.getElementById(id);
const pendingRef = (() => {
  try { return sessionStorage.getItem('ps_pending_claim_ref'); } catch { return null; }
})();
if (pendingRef) $('connexion-pending').hidden = false;

$('connexion-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = $('login-error');
  error.hidden = true;
  if (!$('connexion-form').reportValidity()) return;
  $('login-submit').disabled = true;
  const result = await handoffFetch('pharmacy-signin', {
    phone: $('login-phone').value.trim(), password: $('login-password').value,
  });
  $('login-submit').disabled = false;
  if (result.ok) {
    location.assign('/tableau');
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
  if (!config.ok) { $('connexion-closed').hidden = false; return; }
  $('connexion-form').hidden = false;
}
void init();
