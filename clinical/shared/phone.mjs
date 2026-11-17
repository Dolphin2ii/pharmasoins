// One phone normalizer shared by the relay directory and the connector profile. A telephone number is
// a public directory index, never a credential or a database location: matching returns the
// candidate pharmacies and the caller confirms one, so an ambiguous or unknown number cannot route.
export const PHONE_PATTERN = /^[0-9]{10}$/;

export function normalizePhone(value) {
  if (typeof value !== 'string') return null;
  // Formatting characters only. Letters (and any other payload) are refused rather than silently
  // stripped, so "514-CALL-NOW" cannot collide with a real number.
  if (!/^[\s().+-]*[0-9][0-9\s().+-]*$/.test(value)) return null;
  let digits = value.replace(/[^0-9]/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return PHONE_PATTERN.test(digits) ? digits : null;
}

export function formatPhone(value) {
  const digits = normalizePhone(value);
  if (!digits) return null;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}
