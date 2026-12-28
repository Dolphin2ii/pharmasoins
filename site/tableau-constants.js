// Shared immutable constants, lookup dictionaries, and pure claim/storage helpers for /tableau.

export const TORONTO = 'America/Toronto';
export const closed = new Set(['done', 'cancelled', 'unreachable', 'refused']);

export const APPROACH_LABELS = { counter: 'Comptoir', phone: 'Téléphone', assisted: 'Assisté', tablet: 'Tablette', web: 'En ligne' };
export const APPROACH_LABELS_EN = { counter: 'Counter', phone: 'Phone', assisted: 'Assisted', tablet: 'Tablet', web: 'Online' };
export const APPROACH_FORM_LABELS = {
  web: 'Rempli en ligne',
  counter: 'Rempli au comptoir',
  phone: 'Rempli par téléphone',
  assisted: 'Rempli au comptoir (mode assisté)',
  tablet: 'Rempli sur tablette (kiosque)',
};
export const APPROACH_FORM_LABELS_EN = {
  web: 'Filled online',
  counter: 'Filled at counter',
  phone: 'Filled by phone',
  assisted: 'Filled at counter (assisted)',
  tablet: 'Filled on tablet (kiosk)',
};

export const URGENCY_LABELS = { urgent: 'Urgent', 'semi-urgent': 'Semi-urgent', 'non-urgent': 'Non urgent' };
export const URGENCY_LABELS_EN = { urgent: 'Urgent', 'semi-urgent': 'Semi-urgent', 'non-urgent': 'Non-urgent' };
export const URGENCY_ORDER = { urgent: 0, 'semi-urgent': 1, 'non-urgent': 2 };

export const ACT_LABELS = {
  'suivi-clinique': 'Suivi clinique',
  ajustement: 'Ajustement',
  labo: 'Labo',
  vaccination: 'Vaccination',
  autre: 'Autre',
};
export const ACT_LABELS_EN = {
  'suivi-clinique': 'Clinical follow-up',
  ajustement: 'Adjustment',
  labo: 'Lab',
  vaccination: 'Vaccination',
  autre: 'Other',
};

export const FOLLOWUP_OUTCOME_LABELS = {
  intervention: 'Intervention effectuée',
  stable: 'Stable / cible atteinte',
  adjusted: 'Ajustement / modification',
  referred: 'Référence médecin',
  unreachable: 'Non rejoint',
  other: 'Autre',
};
export const FOLLOWUP_OUTCOME_LABELS_EN = {
  intervention: 'Intervention done',
  stable: 'Stable / target met',
  adjusted: 'Adjustment / change',
  referred: 'MD referral',
  unreachable: 'Unreachable',
  other: 'Other',
};

export const CASE_STATUS_EN = {
  received: 'Pending',
  callback: 'Scheduled',
  done: 'Completed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  unreachable: 'Unreachable',
  refused: 'Declined',
};

export const PROGRESS_STEPS = [
  { id: 'patient_form', label: 'Formulaire patient', en: 'Patient form', target: 'section-patient-form' },
  { id: 'tech_confirmed', label: 'Tech / ATP', en: 'Tech / PTA', target: 'section-tech-intake' },
  { id: 'intervention', label: 'Intervention pharmacien', en: 'Pharmacist intervention', target: 'section-pharmacist-eval' },
  { id: 'follow_up', label: 'Suivi', en: 'Follow-up', target: 'section-followups' },
  { id: 'completed', label: 'Terminé', en: 'Completed', target: 'section-followups' },
];

// Category catalogue shared by the queue cards, schedule rows and patient index.
export const CATEGORY_DEFS = {
  consultation: { label: 'Consultation', en: 'Consultation' },
  voyage: { label: 'Santé voyage', en: 'Travel health' },
  cou: { label: 'COU', en: 'EC' },
  'nouveau-dossier': { label: 'Nouveau dossier', en: 'New file' },
  vaccination: { label: 'Vaccination', en: 'Vaccination' },
};

export const AI_REASONING_STORAGE_KEY = 'pharmasoins:ai-reasoning-v1';
export const AI_REASONING_VALUES = ['auto', 'low', 'high'];
export const AI_RETIRED_STORAGE_PREFIXES = ['ps_ai_', 'ps_or_'];
export const AI_MODE_MANAGED = 'cql';
export const AI_MODE_SELF_HOSTED = 'self-hosted-openai';
export const AI_MODE_DISABLED = 'disabled';
export const AI_MANAGED_MODEL_LABEL = 'Digby-Dart-1 (CQL Canada)';
export const AI_DEEP_MODEL_LABEL = 'DeepSeek-V4.1-Flash-1214 (CQL Canada)';
export const AI_MANAGED_PROVIDER_LABEL = 'Montréal → CQL Colombie-Britannique · sans conservation';
export const AI_MANAGED_PROVIDER_LABEL_EN = 'Montreal → CQL British Columbia · nothing saved';
export const AI_SELF_HOSTED_LABEL = 'Serveur local privé';
export const AI_SELF_HOSTED_LABEL_EN = 'Private local server';
export const AI_CANADA_UNAVAILABLE_MESSAGE = 'IA clinique canadienne temporairement indisponible (CQL Canada). Les protocoles cliniques locaux demeurent utilisables hors ligne.';
export const AI_ENDPOINT_BADGE_LABELS = {
  local: 'Sur cet ordinateur',
  lan: 'Réseau interne',
  public: 'Serveur externe',
  blocked: 'Adresse refusée',
};
export const AI_ENDPOINT_BADGE_LABELS_EN = {
  local: 'This computer',
  lan: 'Internal network',
  public: 'External server',
  blocked: 'Blocked address',
};

export function parsePendingClaim(loc, sess) {
  try {
    const targetLoc = loc ?? globalThis.location;
    const h = new URLSearchParams(String(targetLoc?.hash ?? '').replace(/^#/, ''));
    const q = (h.get('q') ?? '').trim();
    if (q.startsWith('PSQ1:')) return q;
    const v = (h.get('v') ?? '').trim();
    if (v.startsWith('PSV1:')) return v;
    const r = (h.get('r') ?? '').trim();
    if (/^[a-f0-9]{64}$/.test(r)) return r;
  } catch { /* ignore */ }
  try {
    const targetSess = sess !== undefined ? sess : safeStorage('sessionStorage');
    const stored = String(targetSess?.getItem?.('ps_pending_claim_ref') ?? '').trim();
    if (stored.startsWith('PSQ1:') || stored.startsWith('PSV1:') || /^[a-f0-9]{64}$/.test(stored)) return stored;
  } catch { /* storage blocked */ }
  return '';
}

export function claimHashSuffix(claim) {
  if (!claim) return '';
  if (claim.startsWith('PSQ1:')) return '#q=' + encodeURIComponent(claim);
  if (claim.startsWith('PSV1:')) return '#v=' + encodeURIComponent(claim);
  if (/^[a-f0-9]{64}$/.test(claim)) return '#r=' + claim;
  return '';
}

export function safeStorage(name) {
  try {
    return globalThis[name] ?? null;
  } catch {
    return null;
  }
}

// Clears credentials left behind by the retired per-browser provider, including its OAuth verifier,
// without keeping any of its key names in the bundle.
export function purgeLegacyAiStorage() {
  for (const store of [safeStorage('localStorage'), safeStorage('sessionStorage')]) {
    if (!store || typeof store.length !== 'number' || typeof store.key !== 'function') continue;
    const doomed = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (typeof key === 'string' && AI_RETIRED_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        doomed.push(key);
      }
    }
    for (const key of doomed) {
      try { store.removeItem(key); } catch { /* storage blocked */ }
    }
  }
}

export function aiCanadaFailureMessage(status, payload) {
  const code = String(payload?.error ?? payload?.code ?? '');
  const canadaDown = /(?:cql|ai_canada|budget)/i.test(code) && /unavailable|indisponible|exceeded/i.test(code);
  if (status === 429 || status === 503 || canadaDown || payload?.error === 'AI_CANADA_UNAVAILABLE') {
    return AI_CANADA_UNAVAILABLE_MESSAGE;
  }
  return '';
}

export async function readAiErrorPayload(response) {
  try {
    const payload = await response.json();
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}
