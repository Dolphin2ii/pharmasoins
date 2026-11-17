// Discovery only: list verified pharmacies that have published their own staff origin, then navigate
// the browser there. No credential, answer or session passes through this page or the relay.
const list = document.getElementById('staff-origins');
const message = document.getElementById('staff-message');
const STAFF_PATH = '/consultation/staff';

function acceptedOrigin(value) {
  try {
    const url = new URL(String(value));
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    if (url.protocol === 'https:') return url.origin;
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) return url.origin;
    return null;
  } catch { return null; }
}

function render(pharmacies) {
  const usable = pharmacies
    .map((pharmacy) => ({ ...pharmacy, origin: acceptedOrigin(pharmacy.staffOrigin) }))
    .filter((pharmacy) => pharmacy.origin);
  if (!usable.length) {
    message.textContent = 'Aucune pharmacie ne publie encore son accès local. / No pharmacy has published a local staff origin yet.';
    return;
  }
  for (const pharmacy of usable) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = `${pharmacy.origin}${STAFF_PATH}`;
    link.textContent = `${pharmacy.name} — ${new URL(pharmacy.origin).host}`;
    link.rel = 'noopener';
    item.append(link);
    list.append(item);
  }
}

const requested = new URLSearchParams(location.search).get('pharmacy');
try {
  const response = await fetch('/relay/v1/directory', { headers: { accept: 'application/json' } });
  const body = await response.json();
  const pharmacies = Array.isArray(body?.pharmacies) ? body.pharmacies : [];
  if (requested) {
    const match = pharmacies.find((pharmacy) => pharmacy.id === requested);
    const origin = match && acceptedOrigin(match.staffOrigin);
    if (!origin) {
      message.textContent = 'Cette pharmacie n’a pas d’accès local publié. / This pharmacy has no published local origin.';
    } else {
      location.replace(`${origin}${STAFF_PATH}`);
    }
  } else {
    render(pharmacies);
  }
} catch {
  message.textContent = 'Annuaire indisponible. Réessayez. / Directory unavailable. Try again.';
}
