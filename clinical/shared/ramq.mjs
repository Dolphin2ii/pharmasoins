// RAMQ health-insurance number helpers shared by the public intake, the QR form and the staff app.
// Pure and browser-safe: no Node API, no network, no storage. A RAMQ number is four letters followed by
// eight digits (YYMMDD + two sequence digits, with the month offset by 50 for female beneficiaries).
// This only derives display helpers from a value the user typed; it never guesses a birth century.
const RAMQ = /^[A-Z]{4}\d{8}$/;
// 0 <= age < 120: a century candidate outside that window is not a plausible living patient and is
// never used to fill a date of birth.
const MAX_AGE = 120;

export function normalizeRamq(value) {
  const raw = String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return RAMQ.test(raw) ? raw : null;
}

// `ABCD 1234 5678`: the grouping used on the card. An incomplete value is returned trimmed, never
// padded or invented.
export function formatRamq(value) {
  const normalized = normalizeRamq(value);
  if (!normalized) return String(value ?? '').trim().toUpperCase().slice(0, 14);
  return `${normalized.slice(0, 4)} ${normalized.slice(4, 8)} ${normalized.slice(8)}`;
}

function ageOn(year, month, day, now) {
  let age = now.getUTCFullYear() - year;
  const beforeBirthday = now.getUTCMonth() + 1 < month
    || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

/**
 * Derive the sex marker, month and plausible birth dates from one RAMQ number.
 * Returns `centuryCandidates` (one or more plausible `YYYY-MM-DD` dates) and sets `dob` only when the
 * century is unambiguous. An ambiguous 19xx/20xx number keeps `dob: null` so the caller can ask the
 * user with an explicit choice instead of guessing.
 */
export function deriveRamq(value, { now = new Date() } = {}) {
  const normalized = normalizeRamq(value);
  if (!normalized) return { ok: false, code: 'ramq-invalid' };
  const digits = normalized.slice(4);
  const yy = Number(digits.slice(0, 2));
  const marker = Number(digits.slice(2, 4));
  const day = Number(digits.slice(4, 6));
  // 51..62 encode January..December for a female beneficiary; 01..12 the same months for a male.
  const female = marker >= 51 && marker <= 62;
  const month = female ? marker - 50 : marker;
  const sex = female ? 'female' : (marker >= 1 && marker <= 12 ? 'male' : null);
  if (!sex || month < 1 || month > 12 || day < 1 || day > 31) return { ok: false, code: 'ramq-invalid' };
  const candidates = [];
  for (const century of [1900, 2000]) {
    const year = century + yy;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) continue;
    const age = ageOn(year, month, day, now);
    if (age < 0 || age >= MAX_AGE) continue;
    candidates.push({ year, date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` });
  }
  if (!candidates.length) return { ok: false, code: 'ramq-invalid' };
  return {
    ok: true,
    normalized,
    formatted: formatRamq(normalized),
    sex,
    month,
    day,
    centuryCandidates: candidates.map((candidate) => candidate.date),
    dob: candidates.length === 1 ? candidates[0].date : null,
    ambiguous: candidates.length > 1,
  };
}

export const RAMQ_CENTURIES = [1900, 2000];
