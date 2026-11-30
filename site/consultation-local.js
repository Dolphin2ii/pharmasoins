// Browser-only S4 storage. Drafts expire after 7 days and never contain the RAMQ number, the derived
// sex marker, a QR reference or an encryption key. Saved contact details are a separate opt-in set with
// no RAMQ and no sex marker. Both keys are namespaced and cleared independently.
export const DRAFT_KEY = 'ps_consultation_draft_v1';
export const CONTACT_KEY = 'ps_consultation_contact_v1';
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CONTACT_FIELDS = ['fullName', 'phone', 'address', 'postalCode', 'email'];
const DRAFT_IDENTITY = [...CONTACT_FIELDS, 'allergies', 'pregnant', 'breastfeeding', 'limitations'];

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
  const raw = parse(store()?.getItem(CONTACT_KEY));
  if (!raw || typeof raw.savedAt !== 'number') return null;
  const identity = pick(raw.identity ?? {}, CONTACT_FIELDS);
  return Object.keys(identity).length ? { ...raw, identity } : null;
}

export function saveContact(identity = {}, now = Date.now()) {
  const contact = { version: 1, savedAt: now, identity: pick(identity, CONTACT_FIELDS) };
  if (!Object.keys(contact.identity).length) return null;
  try {
    const storage = store();
    if (!storage) return null;
    const value = JSON.stringify(contact);
    storage.setItem(CONTACT_KEY, value);
    if (storage.getItem(CONTACT_KEY) !== value) return null;
  } catch {
    return null;
  }
  return contact;
}

export function clearContact() {
  try { store()?.removeItem(CONTACT_KEY); } catch { /* storage blocked */ }
}
