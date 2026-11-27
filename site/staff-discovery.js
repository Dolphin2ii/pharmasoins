// Découverte seulement : liste les pharmacies vérifiées qui publient leur propre adresse d'accès, puis
// y envoie le navigateur. Aucun mot de passe, aucune réponse de patient et aucune session ne passent
// par cette page ni par le relais.
const list = document.getElementById('staff-origins');
const message = document.getElementById('staff-message');
const retry = document.getElementById('staff-retry');
const more = document.getElementById('staff-more');
const STAFF_PATH = '/consultation/staff';
const TIMEOUT_MS = 12_000;
const PAGE = 50;
let shownCount = 0;
let hasMore = false;
let lastRequest = { offset: 0, append: false };

function acceptedOrigin(value) {
  try {
    const url = new URL(String(value));
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    if (url.protocol === 'https:') return url.origin;
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) return url.origin;
    return null;
  } catch { return null; }
}

const readableHost = (origin) => {
  try { return new URL(origin).host; } catch { return ''; }
};

// One structured card per pharmacy, with a real primary action. The directory only publishes the
// name, the city and a staff origin; a missing city is omitted rather than invented.
function renderPharmacy(pharmacy) {
  const card = document.createElement('li');
  card.className = 'pharmacy-card';
  const head = document.createElement('div');
  head.className = 'pharmacy-card-head';
  const name = document.createElement('h3');
  name.className = 'pharmacy-name';
  name.textContent = pharmacy.name || readableHost(pharmacy.origin);
  head.append(name);
  card.append(head);

  const facts = document.createElement('p');
  facts.className = 'pharmacy-facts';
  facts.textContent = [pharmacy.city, pharmacy.phone].filter(Boolean).join(' · ');
  if (facts.textContent) card.append(facts);

  const badge = document.createElement('span');
  badge.className = 'origin-badge';
  badge.textContent = readableHost(pharmacy.origin);
  card.append(badge);

  const action = document.createElement('a');
  action.className = 'button primary';
  action.href = `${pharmacy.origin}${STAFF_PATH}`;
  action.rel = 'noopener';
  action.textContent = 'Ouvrir l’espace pharmacien →';
  card.append(action);
  return card;
}

// Un délai borné : une requête qui ne répond pas affiche une reprise, jamais une page vide.
async function load({ offset = 0, append = false } = {}) {
  lastRequest = { offset, append };
  message.textContent = 'Chargement…';
  retry.hidden = true;
  if (more) more.hidden = true;
  let response;
  try {
    response = await fetch(`/relay/v1/directory?offset=${offset}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    message.textContent = 'Annuaire injoignable. Vérifiez la connexion puis réessayez.';
    retry.hidden = false;
    return;
  }
  if (!response.ok) {
    message.textContent = 'Annuaire indisponible pour le moment. Réessayez dans un instant.';
    retry.hidden = false;
    return;
  }
  const body = await response.json().catch(() => null);
  if (!body || !Array.isArray(body.pharmacies)) {
    message.textContent = 'Réponse de l’annuaire illisible. Réessayez.';
    retry.hidden = false;
    return;
  }
  const requested = new URLSearchParams(location.search).get('pharmacy');
  if (requested && !append) {
    const match = body.pharmacies.find((pharmacy) => pharmacy.id === requested);
    const origin = match && acceptedOrigin(match.staffOrigin);
    if (!origin) {
      message.textContent = 'Cette pharmacie n’a pas d’accès local publié.';
      return;
    }
    location.replace(`${origin}${STAFF_PATH}`);
    return;
  }
  if (!append) list.replaceChildren();
  const usable = body.pharmacies
    .map((pharmacy) => ({ ...pharmacy, origin: acceptedOrigin(pharmacy.staffOrigin) }))
    .filter((pharmacy) => pharmacy.origin);
  message.textContent = '';
  for (const pharmacy of usable) list.append(renderPharmacy(pharmacy));
  shownCount = offset + body.pharmacies.length;
  hasMore = body.hasMore === true && body.pharmacies.length > 0;
  if (more) more.hidden = !hasMore;
  if (!list.children.length) {
    message.textContent = hasMore
      ? 'Aucun lien de connexion affiché sur cette page. Sélectionnez « Afficher plus » pour charger d’autres pharmacies.'
      : 'Aucune pharmacie ne propose de lien de connexion pour le moment. Si votre pharmacie vous a donné un lien d’essai, utilisez-le. Sinon, demandez à la personne responsable.';
  }
}

retry?.addEventListener('click', () => { void load(lastRequest); });
more?.addEventListener('click', () => { void load({ offset: shownCount, append: true }); });
await load();
