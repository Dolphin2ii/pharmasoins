import { handoffFetch } from '/consultation-handoff.js';

const id = (name) => document.getElementById(name);
const claim = new URLSearchParams(location.hash.slice(1)).get('r');
const suffix = /^[a-f0-9]{64}$/.test(claim ?? '') ? '#r=' + claim : '';
const app = id('pharmacy-access');

async function connect() {
  if (!(await handoffFetch('pharmacy-config')).ok) return;
  for (const name of ['phone-unavailable', 'phone-closed-field', 'registration-closed', 'legacy-registration-terms']) {
    const node = id(name);
    if (node) node.hidden = true;
  }
  app.hidden = false;
  id('access-switch').href += suffix;
  const status = id('access-result');
  const begin = id('access-begin');
  const confirm = id('access-confirm');
  let challenge;
  begin.addEventListener('click', async () => {
    challenge = null;
    id('access-verify').hidden = true;
    begin.disabled = true;
    const result = await handoffFetch('pharmacy-start', { phone: id('access-phone').value, flow: app.dataset.flow });
    begin.disabled = false;
    if (!result.ok) {
      status.textContent = {
        'manual-review': 'Ce numéro doit être vérifié par notre équipe.',
        'signup-required': 'Inscrivez votre pharmacie pour continuer.',
        'pharmacy-exists': 'Cette pharmacie est déjà inscrite. Connectez-vous.',
        'wait-before-resend': 'Patientez avant de demander un autre code.',
      }[result.code] ?? 'La vérification est indisponible.';
      return;
    }
    challenge = result.challenge;
    status.textContent = '';
    id('access-location').textContent = result.branch?.address ?? result.address;
    id('access-code-display').textContent = result.simulated === false
      ? (result.channel === 'sms' ? 'Code envoyé par SMS.' : 'Appel vocal en cours avec votre code.')
      : 'Mode local : simulé — aucun code n’est envoyé.';
    id('access-code').value = '';
    id('access-authorized').checked = false;
    id('access-verify').hidden = false;
    id('access-code').focus();
  });
  confirm.addEventListener('click', async () => {
    if (!challenge) return;
    confirm.disabled = true;
    const result = await handoffFetch('pharmacy-verify', {
      challenge, code: id('access-code').value.trim(), authorized: id('access-authorized').checked,
    });
    confirm.disabled = false;
    if (result.ok) location.assign('/tableau' + suffix);
    else status.textContent = 'Vérifiez le code et confirmez votre autorisation.';
  });
  for (const [field, button] of [['access-phone', begin], ['access-code', confirm]]) {
    id(field).addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      button.click();
    });
  }
}

if (app) void connect();
const summary = id('pharmacy-access-summary');
if (summary) void handoffFetch('pharmacy-config').then(async (reply) => {
  if (reply.ok) {
    summary.textContent = 'Inscrivez votre pharmacie ou connectez-vous avec le numéro de téléphone de votre pharmacie.';
    return;
  }
  if (String(location?.protocol ?? '').startsWith('http')) {
    try {
      const { LanVaultAdapter } = await import('/vault-adapters.js');
      const lan = await LanVaultAdapter.detect();
      if (lan.available) summary.textContent = 'Serveur local de la pharmacie détecté — ouvrez directement votre tableau de bord sans compte.';
    } catch { /* stay quiet */ }
  }
});
