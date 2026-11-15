// Synthetic-only identity rules shared by the in-memory invitation slice and the persistent
// collecte service. Pharmacy scope is always supplied by the caller; nothing here looks across
// pharmacies and no identifier is used as a URL, graph subject or public hash.
const RAMQ = /^[A-Z]{4}\d{8}$/;
const NAME_MAX = 120;

export const fail = (code) => ({ ok: false, code });

export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

// Existing documented convention: 4 letters + YYMMDD + 2 sequence digits (month > 50 = female).
export function normalizeRamq(value) {
  return typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}

export function ramqBirthKey(normalized) {
  if (!RAMQ.test(normalized)) return null;
  let month = Number(normalized.slice(6, 8));
  const yy = Number(normalized.slice(4, 6));
  const day = Number(normalized.slice(8, 10));
  if (month > 50) month -= 50;
  if (month < 1 || month > 12) return null;
  // RAMQ carries YY only. Accept a day valid in either plausible century and never infer one.
  const daysIn = (year) => new Date(Date.UTC(year, month, 0)).getUTCDate();
  const maxDay = Math.max(daysIn(1900 + yy), daysIn(2000 + yy));
  if (day < 1 || day > maxDay) return null;
  return `${String(yy).padStart(2, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

export function ramqIdentity(value) {
  const normalized = normalizeRamq(value);
  const birthKey = ramqBirthKey(normalized);
  return birthKey ? { normalized, birthKey } : null;
}

// NFC, whitespace-collapsed, case-folded, accents preserved: distinct names must not collapse.
export function normalizeName(value) {
  if (typeof value !== 'string') return null;
  const display = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!display || display.length > NAME_MAX || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(display)) return null;
  return { display, key: display.toLowerCase() };
}

export function birthDateKey(value, now) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const age = now.getTime() - date.getTime();
  if (age < 0 || age > 120 * 365.25 * 24 * 60 * 60 * 1000) return null;
  return { dateOfBirth: value, key: `${String(year).slice(-2)}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}` };
}
