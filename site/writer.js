const form = document.querySelector('#drop');
const kind = document.querySelector('#kind');
const fileInput = document.querySelector('#file');
const urlInput = document.querySelector('#url');
const textInput = document.querySelector('#text');
const password = document.querySelector('#password');
const result = document.querySelector('#result');
const button = document.querySelector('#submit');
const zone = document.querySelector('#file-row');
const maxFileBytes = 50 * 1024 * 1024;
const maxTextBytes = 8 * 1024 * 1024;
const maxContributionBytes = 128 * 1024;
const extensions = /\.(pdf|png|jpe?g|tiff?|webp|txt|md|html|csv)$/i;
let droppedFile;
let submitting = false;

function showResult(message, state) {
  result.textContent = message;
  result.className = `feedback ${state}`;
  result.hidden = false;
}

function updateKind() {
  for (const [mode, input] of [['file', fileInput], ['url', urlInput], ['text', textInput], ['contribution', document.querySelector('#contribution')]]) {
    const active = kind.value === mode;
    document.querySelector(`#${mode}-row`).hidden = !active;
    input.disabled = !active;
    input.required = active && !(mode === 'file' && droppedFile);
  }
  for (const id of ['contribution-kind', 'contribution-source', 'contribution-consent']) {
    document.querySelector(`#${id}`).disabled = kind.value !== 'contribution';
  }
  document.querySelector('#contribution-consent').required = kind.value === 'contribution';
  result.hidden = true;
}
kind.addEventListener('change', updateKind);
updateKind();

document.querySelector('#toggle-password').addEventListener('click', (event) => {
  const visible = password.type === 'password';
  password.type = visible ? 'text' : 'password';
  event.currentTarget.textContent = visible ? 'Masquer' : 'Afficher';
  event.currentTarget.setAttribute('aria-pressed', String(visible));
});

function updateFileStatus(file) {
  document.querySelector('#file-status').textContent = file
    ? `${file.name} · ${new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 2 }).format(file.size / (1024 * 1024))} Mo`
    : 'Aucun fichier sélectionné.';
}
fileInput.addEventListener('change', () => {
  droppedFile = undefined;
  fileInput.required = true;
  updateFileStatus(fileInput.files[0]);
});
zone.addEventListener('dragover', (event) => {
  if (submitting) return;
  event.preventDefault();
  zone.classList.add('dragging');
});
zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
zone.addEventListener('drop', (event) => {
  event.preventDefault();
  zone.classList.remove('dragging');
  if (submitting) return;
  const files = event.dataTransfer.files;
  if (files.length !== 1) {
    showResult('Déposez un seul fichier à la fois.', 'error');
    return;
  }
  droppedFile = files[0];
  fileInput.value = '';
  fileInput.required = false;
  updateFileStatus(droppedFile);
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitting || !form.reportValidity()) return;
  try {
    const mode = kind.value;
    const file = droppedFile || fileInput.files[0];
    let body;
    if (mode === 'file') {
      if (!file || file.size === 0 || file.size > maxFileBytes) throw new Error('Choisissez un fichier non vide de 50 Mo maximum.');
      if (!extensions.test(file.name)) throw new Error('Format non pris en charge. Choisissez un PDF, une image ou un fichier texte indiqué ci-dessus.');
      body = file;
    } else if (mode === 'contribution') {
      const text = document.querySelector('#contribution').value.trim();
      const contributionKind = document.querySelector('#contribution-kind').value;
      const sourceUrl = document.querySelector('#contribution-source').value.trim();
      if (text.length < 2 || text.length > 30000) throw new Error('L’extrait doit contenir de 2 à 30 000 caractères.');
      if (!['correction', 'knowledge-gap', 'reference'].includes(contributionKind)) throw new Error('Choisissez un objet de contribution valide.');
      if (!document.querySelector('#contribution-consent').checked) throw new Error('Confirmez le consentement des participants pour la révision et le partage des connaissances révisées.');
      if (sourceUrl) {
        const url = new URL(sourceUrl);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Utilisez une URL de source HTTP ou HTTPS sans identifiant.');
      }
      body = JSON.stringify({ text, consent: true, noPatientData: true, kind: contributionKind, ...(sourceUrl ? { sourceUrl } : {}) });
      if (new TextEncoder().encode(body).byteLength > maxContributionBytes) throw new Error('La contribution dépasse 128 Ko. Sélectionnez un extrait plus court.');
    } else {
      body = mode === 'url' ? urlInput.value.trim() : textInput.value;
      if (!body.trim()) throw new Error('Ajoutez une source avant le dépôt.');
      if (new TextEncoder().encode(body).byteLength > maxTextBytes) throw new Error('La source dépasse 8 Mo. Réduisez ou séparez le document.');
      if (mode === 'url') {
        const url = new URL(body);
        const official = ['www.inesss.qc.ca', 'inesss.qc.ca', 'www.ramq.gouv.qc.ca', 'ramq.gouv.qc.ca', 'www.opq.org', 'opq.org', 'www.publicationsduquebec.gouv.qc.ca', 'reclamacie.com', 'www.reclamacie.com', 'www.legisquebec.gouv.qc.ca', 'legisquebec.gouv.qc.ca', 'msss.gouv.qc.ca', 'publications.msss.gouv.qc.ca'];
        if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !official.includes(url.hostname)) {
          throw new Error('Utilisez un lien HTTPS public autorisé : INESSS, RAMQ, OPQ, MSSS (PIQ), Publications du Québec, LégisQuébec ou Réclamacie, sans identifiant ni port personnalisé.');
        }
      }
    }
    if (!document.querySelector('#confirm').checked) throw new Error('Confirmez l’absence de données identifiantes de patients.');
    const query = new URLSearchParams({ kind: mode, noPatientData: 'true' });
    if (mode === 'file') query.set('filename', file.name);
    // Basic credentials are UTF-8 on the server; btoa alone rejects accented passwords.
    const credentials = btoa(Array.from(new TextEncoder().encode(`owner:${password.value}`), (byte) => String.fromCharCode(byte)).join(''));
    submitting = true;
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    kind.disabled = true;
    button.textContent = 'Dépôt en cours…';
    showResult('Transmission et extraction en cours. Attendez la confirmation avant de déposer à nouveau.', '');
    const response = await fetch(`/writer-api/intake?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Basic ${credentials}` },
      body,
      cache: 'no-store',
    });
    if (!response.ok) {
      const messages = {
        401: 'Mot de passe refusé. Vérifiez le mot de passe du propriétaire, et non le jeton lecteur.',
        403: 'Dépôt refusé pour cette origine. Utilisez le site officiel en HTTPS.',
        413: mode === 'file' ? 'Le fichier dépasse la limite de 50 Mo.' : mode === 'contribution' ? 'La contribution dépasse la limite de 128 Ko.' : 'La source dépasse la limite de 8 Mo.',
        429: 'Le service est occupé ou le nombre de tentatives est dépassé. Attendez au moins une minute avant de réessayer.',
      };
      throw new Error(messages[response.status] || `Le dépôt n’a pas été confirmé (HTTP ${response.status}). Vérifiez la source et la file de traitement avant de réessayer.`);
    }
    const data = await response.json();
    if (typeof data.slug !== 'string' || !data.slug) throw new Error('Réponse du serveur incomplète. Vérifiez la file de traitement avant de recommencer pour éviter un doublon.');
    showResult(`Brouillon reçu : ${data.slug}. Il reste privé en mémoire de travail; ce dépôt ne vaut ni acceptation ni publication. Un partage éventuel dépend des contrôles d’admissibilité.`, 'success');
    password.value = '';
    password.type = 'password';
    document.querySelector('#toggle-password').textContent = 'Afficher';
    document.querySelector('#toggle-password').setAttribute('aria-pressed', 'false');
    document.querySelector('#confirm').checked = false;
    document.querySelector('#contribution-consent').checked = false;
  } catch (error) {
    showResult(error instanceof TypeError || error instanceof SyntaxError
      ? 'La transmission n’a pas pu être confirmée. Vérifiez votre connexion et la file de traitement avant de réessayer pour éviter un doublon.'
      : error.message, 'error');
  } finally {
    submitting = false;
    button.disabled = false;
    kind.disabled = false;
    form.removeAttribute('aria-busy');
    button.textContent = 'Déposer pour révision';
  }
});
