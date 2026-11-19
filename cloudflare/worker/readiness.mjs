// Fail-closed real-patient readiness. This is deliberately not a configuration switch: every gate is
// a named unresolved requirement, and no environment variable can mark it satisfied. A boolean in
// wrangler.toml is not evidence of a legal or clinical decision. Synthetic/demonstration use remains
// available; real-patient activation and any claim of compliance do not.
export const READINESS_GATES = Object.freeze([
  { id: 'operator-rprp-identified', owner: 'owner', label: 'Exploitant légal et RPRP désignés' },
  { id: 'efvp-completed', owner: 'owner+privacy', label: 'EFVP complétée, y compris hors-Québec' },
  { id: 'processor-contracts', owner: 'owner+privacy', label: 'Contrats et localisation des sous-traitants' },
  { id: 'lrsss-opinion', owner: 'counsel', label: 'Analyse LRSSS et obligations professionnelles' },
  { id: 'retention-schedule', owner: 'privacy', label: 'Calendrier de conservation, sauvegardes et suppression' },
  { id: 'rights-procedure', owner: 'privacy', label: 'Procédure d’accès, rectification et portabilité' },
  { id: 'incident-response', owner: 'owner+privacy', label: 'Réponse aux incidents et registre' },
  { id: 'security-review', owner: 'independent', label: 'Revue de sécurité indépendante' },
  { id: 'privacy-review', owner: 'independent', label: 'Revue de confidentialité indépendante' },
  { id: 'clinical-review', owner: 'pharmacist', label: 'Revue clinique par un pharmacien qualifié' },
  { id: 'legal-terms-approved', owner: 'counsel', label: 'Conditions de participation validées par un juriste québécois' },
  { id: 'real-patient-authorization', owner: 'owner', label: 'Autorisation explicite de collecte réelle' },
]);

export function readiness(env = {}) {
  const attempted = ['REAL_PATIENT_READY', 'REAL_PATIENT_DATA', 'CLINICAL_READY']
    .filter((name) => env[name] !== undefined && env[name] !== '');
  return {
    environment: 'demonstration',
    authorization: 'nonclinical-only',
    clinicalEnabled: false,
    clinicalReady: false,
    realPatientData: false,
    realPatientReady: false,
    syntheticAllowed: true,
    gates: READINESS_GATES.map((gate) => ({ ...gate, status: 'unresolved' })),
    // A flag in the environment is reported, never honoured. Seeing it here is evidence that the
    // configuration attempted an unsupported shortcut, not that a gate passed.
    ignoredReadinessConfiguration: attempted,
    note: 'Real-patient collection is blocked by named legal, privacy, clinical and security gates. No boolean, key or deployment label substitutes for them.',
  };
}
