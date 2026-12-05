// Browser-only storage. Drafts expire after 7 days and never contain the RAMQ number, the derived
// sex marker, a QR reference or an encryption key. The old saved-contact key is removed on sight.
export const DRAFT_KEY = 'ps_consultation_draft_v1';
export const CONTACT_KEY = 'ps_consultation_contact_v1';
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DRAFT_IDENTITY = ['firstName', 'lastName', 'phone', 'address', 'postalCode', 'email',
  'allergies', 'pregnant', 'dueDate', 'breastfeeding'];

const store = () => {
  try { return globalThis.localStorage; } catch { return null; }
};
const parse = (raw) => {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
};
const pick = (identity = {}, fields) => Object.fromEntries(fields
  .filter((field) => identity[field] !== undefined && identity[field] !== '')
  .map((field) => [field, identity[field]]));

export function readDraft(now = Date.now()) {
  const raw = parse(store()?.getItem(DRAFT_KEY));
  if (!raw || typeof raw.savedAt !== 'number' || now - raw.savedAt > DRAFT_TTL_MS) {
    if (raw) clearDraft();
    return null;
  }
  if (raw.identity && !raw.identity.firstName && !raw.identity.lastName && typeof raw.identity.fullName === 'string') {
    const parts = raw.identity.fullName.trim().split(/\s+/).filter(Boolean);
    raw.identity.firstName = parts.shift() ?? '';
    raw.identity.lastName = parts.join(' ');
    delete raw.identity.fullName;
  }
  return raw;
}

export function saveDraft({ stage = 0, answers = {}, identity = {}, includeDob = false, intent = null, noRamq = false }, now = Date.now()) {
  const fields = includeDob ? [...DRAFT_IDENTITY, 'dateOfBirth'] : DRAFT_IDENTITY;
  const draft = {
    version: 1,
    savedAt: now,
    expiresAt: now + DRAFT_TTL_MS,
    stage,
    answers,
    intent,
    noRamq,
    identity: pick(identity, fields),
  };
  try { store()?.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage blocked */ }
  return draft;
}

export function clearDraft() {
  try { store()?.removeItem(DRAFT_KEY); } catch { /* storage blocked */ }
}

export function readContact() {
  // The opt-in saved-contact feature was removed. Clear any value a previous version left behind.
  try { store()?.removeItem(CONTACT_KEY); } catch { /* storage blocked */ }
  return null;
}

export function saveContact() {
  try { store()?.removeItem(CONTACT_KEY); } catch { /* storage blocked */ }
  return null;
}

export function clearContact() {
  try { store()?.removeItem(CONTACT_KEY); } catch { /* storage blocked */ }
}

const LOCAL_HANDOFFS_KEY = 'pharmasoins.handoffs.v1';
const MAX_LOCAL_HANDOFFS = 20;

export function readLocalHandoffs() {
  try {
    const raw = store()?.getItem(LOCAL_HANDOFFS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => entry && typeof entry === 'object' && typeof entry.id === 'string' && typeof entry.payload === 'string')
      .sort((a, b) => Number(b.updatedAt ?? b.createdAt ?? 0) - Number(a.updatedAt ?? a.createdAt ?? 0));
  } catch {
    return [];
  }
}

export function saveLocalHandoff(entry) {
  if (!entry || typeof entry !== 'object' || !entry.payload) return null;
  const now = Date.now();
  const id = String(entry.id || `h_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  const existing = readLocalHandoffs().find((item) => item.id === id);
  const clean = {
    id,
    kind: entry.kind === 'vault-qr' ? 'vault-qr' : 'pin-qr',
    url: String(entry.url ?? ''),
    payload: String(entry.payload),
    pin: String(entry.pin ?? ''),
    pharmacyName: String(entry.pharmacyName ?? ''),
    reason: String(entry.reason ?? ''),
    createdAt: Number(existing?.createdAt ?? entry.createdAt ?? now),
    updatedAt: now,
  };
  const next = [clean, ...readLocalHandoffs().filter((item) => item.id !== id)].slice(0, MAX_LOCAL_HANDOFFS);
  try { store()?.setItem(LOCAL_HANDOFFS_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
  return clean;
}

export function getLocalHandoff(id) {
  if (!id) return null;
  return readLocalHandoffs().find((entry) => entry.id === id) ?? null;
}

export function deleteLocalHandoff(id) {
  if (!id) return;
  const next = readLocalHandoffs().filter((entry) => entry.id !== id);
  try {
    if (next.length) store()?.setItem(LOCAL_HANDOFFS_KEY, JSON.stringify(next));
    else store()?.removeItem(LOCAL_HANDOFFS_KEY);
  } catch { /* storage blocked */ }
}
