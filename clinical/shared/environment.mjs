// Explicit runtime environment for every clinical-adjacent process (connector, relay, legacy mount and
// the consultation module). `clinical` is a member of the enum so a deployment can state its intent and
// be refused with a bounded error, but this slice (C1) keeps real-patient processing disabled: no flag,
// key, HTTPS origin or approval reference can authorize it. `NODE_ENV` is never consulted, so hosting a
// demonstration in production mode cannot silently promote it to clinical.
//
// Precedence is deterministic: an explicit configuration value and `AIPHARM_ENV` must agree, otherwise
// the process refuses to start (`environment-conflict`). With neither present the safe nonclinical
// default is `demonstration`.
export const ENVIRONMENTS = Object.freeze(['development', 'demonstration', 'clinical']);
export const DEFAULT_ENVIRONMENT = 'demonstration';
export const CLINICAL_DISABLED_CODE = 'clinical-mode-disabled';

function normalizeOne(value) {
  const name = String(value).trim().toLowerCase();
  if (!ENVIRONMENTS.includes(name)) throw new Error('environment-invalid');
  return name;
}

// Accepts either a bare value or `{ configured, fromEnv }`. Unknown values and any disagreement are
// refused rather than resolved by guessing which source is "more production".
export function resolveEnvironment(input, { fallback = DEFAULT_ENVIRONMENT } = {}) {
  const values = input && typeof input === 'object' && !Array.isArray(input)
    ? [input.configured, input.fromEnv]
    : [input];
  const present = values.filter((value) => value !== undefined && value !== null && value !== '');
  if (!present.length) return fallback;
  const normalized = present.map(normalizeOne);
  if (new Set(normalized).size > 1) throw new Error('environment-conflict');
  return normalized[0];
}

// The single clinical gate. C1 declares the mode but refuses it everywhere; callers that must start
// still run only as development or demonstration.
export function assertNonclinicalEnvironment(environment) {
  if (environment === 'clinical') throw new Error(CLINICAL_DISABLED_CODE);
  return environment;
}

export function resolveNonclinicalEnvironment(input, options) {
  return assertNonclinicalEnvironment(resolveEnvironment(input, options));
}

// A future clinical mode has prerequisites this build can check but never satisfy on its own: staff MFA
// must be enabled by policy, and the mode is still refused by the C1 gate. Stating the requirement here
// keeps the gate honest instead of letting a later change flip clinical on with no second factor.
export function assertClinicalPrerequisites({ environment, mfaRequired } = {}) {
  if (environment !== 'clinical') return true;
  if (mfaRequired !== true) throw new Error('clinical-mfa-required');
  throw new Error(CLINICAL_DISABLED_CODE);
}

// Truthful, non-sensitive status. It states what this build permits, not what an operator intends.
export function environmentStatus(environment) {
  return {
    environment,
    authorization: 'nonclinical-only',
    clinicalEnabled: false,
    clinicalReady: false,
    realPatientData: false,
  };
}
