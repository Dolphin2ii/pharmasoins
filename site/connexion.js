import { handoffFetch } from '/consultation-handoff.js';

const $ = (id) => document.getElementById(id);
// A logged-out `/tableau#r=<ref>` redirect lands here with the fragment intact. Keep the claim
// reference in same-origin storage and scrub it from the URL before anything else runs. When storage
// is blocked, keep it only in this page's memory and carry it in the next validated fragment.
const pendingRef = (() => {
  const hashRef = new URLSearchParams(location.hash.slice(1)).get('r');
  const valid = /^[a-f0-9]{64}$/.test(hashRef ?? '') ? hashRef : null;
  if (valid) {
    try { sessionStorage.setItem('ps_pending_claim_ref', valid); } catch { /* storage blocked */ }
    return valid;
  }
  try {
    const stored = sessionStorage.getItem('ps_pending_claim_ref');
    return /^[a-f0-9]{64}$/.test(stored ?? '') ? stored : null;
  } catch { return null; }
})();
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
if (pendingRef) {
  $('connexion-pending').hidden = false;
  // The signup path must not drop the pending claim when storage is unavailable.
  for (const link of document.querySelectorAll('a[href="/inscription"]')) link.href = '/inscription#r=' + pendingRef;
}
let fixtures = false;

$('connexion-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = $('login-error');
  error.hidden = true;
  const bypass = fixtures && $('login-phone').value.replace(/\D/g, '') === '5141111111';
  $('login-password').required = !bypass;
  if (!$('connexion-form').reportValidity()) return;
  $('login-submit').disabled = true;
  const result = await handoffFetch('pharmacy-signin', {
    phone: $('login-phone').value.trim(), password: $('login-password').value,
  });
  $('login-submit').disabled = false;
  if (result.ok) {
    // The dashboard reads and scrubs #r=<ref>; keep it when storage was blocked in this browser.
    location.assign(pendingRef ? '/tableau#r=' + pendingRef : '/tableau');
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
  fixtures = config.fixtures === true;
  if (!fixtures) $('connexion-test-hint').hidden = true;
  $('connexion-form').hidden = false;
}
void init();
