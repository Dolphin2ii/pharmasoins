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

// --- 1-click pharmacy folder launcher, remote sign-in hint, and browser guidance ---
// CSP-safe DOM updates via textContent and hidden toggles only.
const httpMode = String(location?.protocol ?? '').startsWith('http');
const openLinks = [id('open-workspace-link'), id('pro-cta-open-link')].filter(Boolean);
const remoteLinks = [id('pro-remote-signin-link'), id('pro-cta-remote-link')].filter(Boolean);
const browserNote = id('pro-browser-note');
const browserNoteText = id('pro-browser-note-text');
const copyBraveFlag = id('pro-copy-brave-flag');

function pickLang(fr, en) {
  const lang = String(document.documentElement?.lang ?? '').toLowerCase();
  return lang.startsWith('en') ? en : fr;
}

function fallbackBrowserInfo() {
  const isBrave = typeof navigator !== 'undefined'
    && (Boolean(navigator.brave) || /\bBrave\//.test(String(navigator.userAgent ?? '')));
  const supported = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  return { supported, isBrave };
}

async function initPharmacyLauncher() {
  if (!httpMode) return;
  if (!openLinks.length && !remoteLinks.length && !summary && !browserNote) return;

  let mods = null;
  try {
    mods = await import('/vault-adapters.js');
  } catch {
    mods = null;
  }

  const detectBrowserInfo = mods && typeof mods.detectBrowserFileAccessInfo === 'function'
    ? mods.detectBrowserFileAccessInfo
    : null;
  const loadHandle = mods && typeof mods.loadSavedDirectoryHandle === 'function' ? mods.loadSavedDirectoryHandle : null;
  const loadMeta = mods && typeof mods.loadSavedDirectoryMeta === 'function' ? mods.loadSavedDirectoryMeta : null;
  const saveHandle = mods && typeof mods.saveDirectoryHandle === 'function' ? mods.saveDirectoryHandle : null;
  const saveMeta = mods && typeof mods.saveDirectoryMeta === 'function' ? mods.saveDirectoryMeta : null;
  const RemoteAdapter = mods && typeof mods.RemoteCloudAdapter === 'function' ? mods.RemoteCloudAdapter : null;
  const LanAdapter = mods && typeof mods.LanVaultAdapter === 'function' ? mods.LanVaultAdapter : null;

  const [remoteStatus, detectedBrowserInfo, savedHandle, savedMeta, lanResult] = await Promise.all([
    RemoteAdapter && typeof RemoteAdapter.status === 'function'
      ? RemoteAdapter.status().catch(() => null)
      : Promise.resolve(null),
    detectBrowserInfo
      ? Promise.resolve(detectBrowserInfo()).catch(() => null)
      : Promise.resolve(null),
    loadHandle ? loadHandle('vault').catch(() => null) : Promise.resolve(null),
    loadMeta ? loadMeta('vault').catch(() => null) : Promise.resolve(null),
    LanAdapter && typeof LanAdapter.detect === 'function'
      ? LanAdapter.detect().catch(() => ({ available: false }))
      : Promise.resolve({ available: false }),
  ]);

  const remoteConfigured = remoteStatus?.configured === true;
  const browserInfo = detectedBrowserInfo || fallbackBrowserInfo();
  const lan = lanResult || { available: false };
  const savedName = savedMeta?.pharmacyName || savedHandle?.name || pickLang('dossier pharmacie', 'pharmacy folder');

  if (remoteConfigured) {
    for (const link of remoteLinks) link.hidden = false;
  }

  const remoteSummary = pickLang(
    'Un accès à distance chiffré est aussi disponible si votre pharmacie l’a activé.',
    'Encrypted remote access is also available when your pharmacy has enabled it.',
  );
  if (summary) {
    if (lan.available) {
      summary.textContent = pickLang(
        'Serveur local de la pharmacie détecté — ouvrez directement votre tableau de bord sans compte.',
        'Pharmacy local server detected — open your dashboard directly without an account.',
      );
      if (remoteConfigured) summary.textContent = `${summary.textContent} ${remoteSummary}`;
    } else if (remoteConfigured) {
      summary.textContent = `${summary.textContent.trim()} ${remoteSummary}`.trim();
    }
  }

  if (savedHandle) {
    for (const link of openLinks) {
      link.textContent = pickLang(`Rouvrir : ${savedName}`, `Reopen: ${savedName}`);
    }
  }

  async function canReopenSavedHandle() {
    const options = { mode: 'readwrite' };
    let permission = 'prompt';
    try {
      permission = typeof savedHandle.queryPermission === 'function'
        ? await savedHandle.queryPermission(options)
        : 'prompt';
      if (permission !== 'granted' && typeof savedHandle.requestPermission === 'function') {
        permission = await savedHandle.requestPermission(options);
      }
    } catch {
      return 'stale';
    }
    return permission === 'granted' ? 'granted' : 'denied';
  }

  async function launch(link) {
    const target = link.getAttribute('href') || '/tableau';
    if (savedHandle) {
      const state = await canReopenSavedHandle();
      if (state === 'granted') {
        location.assign(target);
        return;
      }
      if (state === 'denied') return;
    }
    if (browserInfo.supported && !lan.available) {
      if (typeof window.showDirectoryPicker !== 'function') {
        location.assign(target);
        return;
      }
      try {
        const handle = await window.showDirectoryPicker({ id: 'pharmasoins-vault', mode: 'readwrite' });
        if (handle) {
          if (saveHandle) await saveHandle(handle, 'vault').catch(() => null);
          if (saveMeta) {
            await saveMeta({ folderName: handle.name || 'Pharmasoins' }, 'vault').catch(() => null);
          }
        }
        location.assign(`${target}${target.includes('?') ? '&' : '?'}picked=1`);
      } catch (error) {
        // The user cancelled the native picker: stay on the page quietly.
        if (error && error.name === 'AbortError') return;
      }
      return;
    }
    location.assign(target);
  }

  for (const link of openLinks) {
    link.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void launch(link);
    });
  }

  if (browserNote && browserNoteText && !browserInfo.supported && !lan.available) {
    const brave = browserInfo.isBrave === true;
    browserNoteText.textContent = brave
      ? pickLang(
        'Vous utilisez Brave : le sélecteur de dossier est désactivé par défaut dans Brave. Ouvrez brave://flags/#file-system-access-api, sélectionnez « Enabled » puis redémarrez Brave — ou ouvrez Pharmasoins dans Chrome ou Edge.',
        'You are using Brave: the folder picker is disabled by default in Brave. Open brave://flags/#file-system-access-api, choose “Enabled”, then restart Brave — or open Pharmasoins in Chrome or Edge.',
      )
      : pickLang(
        'Pour ouvrir le dossier partagé sur le serveur de votre pharmacie, utilisez Chrome, Edge ou Brave (avec l’option File System Access activée).',
        'To open the shared folder on your pharmacy server, use Chrome, Edge, or Brave (with File System Access enabled).',
      );
    if (remoteConfigured) {
      browserNoteText.textContent = `${browserNoteText.textContent} ${pickLang(
        'Si votre pharmacie a activé l’accès à distance, cliquez sur « Se connecter à distance ».',
        'If your pharmacy has enabled remote access, click “Remote sign-in”.',
      )}`;
    }
    browserNote.hidden = false;
    if (brave && copyBraveFlag) {
      copyBraveFlag.hidden = false;
      copyBraveFlag.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText('brave://flags/#file-system-access-api');
          copyBraveFlag.textContent = pickLang('Copié ✓', 'Copied ✓');
        } catch {
          copyBraveFlag.textContent = pickLang('Copie impossible', 'Copy failed');
        }
      });
    }
  }
}

void initPharmacyLauncher();
