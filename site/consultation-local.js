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
