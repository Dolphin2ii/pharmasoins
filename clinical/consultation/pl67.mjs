// Bill 67 decision and claims worksheet (synthetic branch slice).
//
// The worksheet organizes pharmacist-entered facts. It never decides clinical appropriateness,
// professional authority, reimbursement eligibility, submission or payment, never stores a payable
// amount, and never calls MCP with case content.

export const PL67_ACTIVITIES = [
  'common-condition', 'prevention', 'chronic-followup', 'renewal',
  'adverse-effect', 'administration', 'substitution', 'other',
];
export const PL67_DIMENSIONS = [
  'clinicalJudgment', 'professionalAuthority', 'reimbursementEligibility', 'claimSubmissionPayment',
];
export const PL67_STATES = ['unknown', 'needs-information', 'pharmacist-confirmed', 'not-applicable'];
export const PL67_ITEM_STATES = ['unverified', 'confirmed', 'missing', 'not-applicable'];
export const PL67_LISTS = {
  requiredConditions: ['service-date', 'activity-qualifies', 'product-and-indication', 'documentation'],
  exclusions: ['product-exclusion', 'indication-exclusion', 'qualifier-exclusion'],
  documentationPresent: ['assessment-note', 'activity-rationale', 'duration', 'follow-up-plan'],
};
export const PL67_TEXT_FIELDS = [
  'authorityBasis', 'coverageBasis', 'activityRationale',
];
// The patient's optional reason category and the free-text reason are separate evidence: staff may
// read the category but can never rewrite it as the assessed activity.
export const PL67_INTENTS = [
  'symptoms', 'prevention', 'chronic-followup', 'renewal', 'adverse-effect', 'administration', 'other', 'unknown',
];

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const isCode = (value, list) => typeof value === 'string' && list.includes(value);

function text(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const cleaned = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (cleaned.length > max || CONTROL.test(cleaned)) return null;
  return cleaned;
}

function dateOnly(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? value : null;
}

const emptyList = (id) => PL67_LISTS[id].map((itemId) => ({ id: itemId, state: 'unverified', note: '' }));

export function emptyPl67(reportedIntent = null) {
  return {
    reportedIntent: isCode(reportedIntent, PL67_INTENTS) ? reportedIntent : null,
    clarification: '',
    serviceDate: '',
    activityCategory: null,
    authorityBasis: '',
    coverageBasis: '',
    basisUnknownAcknowledged: false,
    activityRationale: '',
    citations: [],
    lists: {
      requiredConditions: emptyList('requiredConditions'),
      exclusions: emptyList('exclusions'),
      documentationPresent: emptyList('documentationPresent'),
    },
    unresolvedQuestions: [],
    dimensions: Object.fromEntries(PL67_DIMENSIONS.map((id) => [id, { state: 'unknown', reason: '', missingItem: '' }])),
    confirmed: false,
    confirmedBy: null,
    confirmedAt: null,
  };
}

function normalizeCitation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = text(value.source, 200);
  const edition = text(value.edition, 120);
  const locator = text(value.locator, 200);
  const consultedOn = dateOnly(value.consultedOn);
  if (source === null || edition === null || locator === null || consultedOn === null) return null;
  if (!source && !edition && !locator && !consultedOn) return null;
  return { source, edition, locator, consultedOn };
}

// A partial staff patch is merged over the stored worksheet. Server-managed confirmation fields are
// ignored here.
export function normalizePl67(input, previous = emptyPl67()) {
  if (input === undefined || input === null) return { ok: true, value: previous };
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, code: 'invalid-worksheet' };
  const base = previous && typeof previous === 'object' ? previous : emptyPl67();
  const value = {
    ...emptyPl67(),
    ...base,
    lists: {
      requiredConditions: base.lists?.requiredConditions ?? emptyList('requiredConditions'),
      exclusions: base.lists?.exclusions ?? emptyList('exclusions'),
      documentationPresent: base.lists?.documentationPresent ?? emptyList('documentationPresent'),
    },
    dimensions: { ...emptyPl67().dimensions, ...(base.dimensions ?? {}) },
    citations: Array.isArray(base.citations) ? base.citations : [],
    unresolvedQuestions: Array.isArray(base.unresolvedQuestions) ? base.unresolvedQuestions : [],
  };
  const has = (key) => Object.prototype.hasOwnProperty.call(input, key);

  if (has('clarification')) {
    const clarification = text(input.clarification, 1000);
    if (clarification === null) return { ok: false, code: 'invalid-worksheet' };
    value.clarification = clarification;
  }
  if (has('serviceDate')) {
    const date = dateOnly(input.serviceDate);
    if (date === null) return { ok: false, code: 'invalid-worksheet' };
    value.serviceDate = date;
  }
  if (has('activityCategory')) {
    if (input.activityCategory === null || input.activityCategory === '') value.activityCategory = null;
    else if (!isCode(input.activityCategory, PL67_ACTIVITIES)) return { ok: false, code: 'invalid-worksheet' };
    else value.activityCategory = input.activityCategory;
  }
  for (const field of PL67_TEXT_FIELDS) {
    if (!has(field)) continue;
    const cleaned = text(input[field], field === 'activityRationale' ? 4000 : 1000);
    if (cleaned === null) return { ok: false, code: 'invalid-worksheet' };
    value[field] = cleaned;
  }
  if (has('basisUnknownAcknowledged')) {
    if (typeof input.basisUnknownAcknowledged !== 'boolean') return { ok: false, code: 'invalid-worksheet' };
    value.basisUnknownAcknowledged = input.basisUnknownAcknowledged;
  }
  if (has('citations')) {
    if (!Array.isArray(input.citations) || input.citations.length > 5) return { ok: false, code: 'invalid-worksheet' };
    const citations = input.citations.map(normalizeCitation);
    if (citations.some((entry) => entry === null)) return { ok: false, code: 'invalid-worksheet' };
    value.citations = citations;
  }
  if (has('lists')) {
    if (!input.lists || typeof input.lists !== 'object' || Array.isArray(input.lists)) {
      return { ok: false, code: 'invalid-worksheet' };
    }
    for (const [listId, entries] of Object.entries(input.lists)) {
      if (!Object.hasOwn(PL67_LISTS, listId)) return { ok: false, code: 'invalid-worksheet' };
      if (!Array.isArray(entries)) return { ok: false, code: 'invalid-worksheet' };
      const known = new Set(PL67_LISTS[listId]);
      const normalized = [];
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || !known.has(entry.id)) return { ok: false, code: 'invalid-worksheet' };
        if (!isCode(entry.state, PL67_ITEM_STATES)) return { ok: false, code: 'invalid-worksheet' };
        const note = text(entry.note, 300);
        if (note === null) return { ok: false, code: 'invalid-worksheet' };
        normalized.push({ id: entry.id, state: entry.state, note });
      }
      // Every fixed prompt stays present: a patch cannot make a missing item disappear.
      for (const itemId of PL67_LISTS[listId]) {
        if (!normalized.some((entry) => entry.id === itemId)) {
          normalized.push({ id: itemId, state: 'unverified', note: '' });
        }
      }
      value.lists[listId] = normalized;
    }
  }
  if (has('unresolvedQuestions')) {
    if (!Array.isArray(input.unresolvedQuestions) || input.unresolvedQuestions.length > 20) {
      return { ok: false, code: 'invalid-worksheet' };
    }
    const questions = [];
    for (const entry of input.unresolvedQuestions) {
      if (!entry || typeof entry !== 'object') return { ok: false, code: 'invalid-worksheet' };
      const body = text(entry.text, 500);
      if (!body) return { ok: false, code: 'invalid-worksheet' };
      const id = text(entry.id, 64);
      if (id === null) return { ok: false, code: 'invalid-worksheet' };
      const by = text(entry.by, 60);
      const at = text(entry.at, 40);
      if (by === null || at === null) return { ok: false, code: 'invalid-worksheet' };
      questions.push({ id: id ?? '', text: body, by: by ?? '', at: at ?? '' });
    }
    value.unresolvedQuestions = questions;
  }
  if (has('dimensions')) {
    if (!input.dimensions || typeof input.dimensions !== 'object' || Array.isArray(input.dimensions)) {
      return { ok: false, code: 'invalid-worksheet' };
    }
    for (const [id, entry] of Object.entries(input.dimensions)) {
      if (!PL67_DIMENSIONS.includes(id)) return { ok: false, code: 'invalid-worksheet' };
      if (!entry || typeof entry !== 'object') return { ok: false, code: 'invalid-worksheet' };
      if (!isCode(entry.state, PL67_STATES)) return { ok: false, code: 'invalid-worksheet' };
      const reason = text(entry.reason, 500);
      if (reason === null) return { ok: false, code: 'invalid-worksheet' };
      const missingItem = text(entry.missingItem, 120);
      if (missingItem === null) return { ok: false, code: 'invalid-worksheet' };
      value.dimensions[id] = { state: entry.state, reason, missingItem };
    }
  }
  return { ok: true, value };
}

const TORONTO_TODAY = (now) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(now);

const missingItemIds = (pl67) => {
  const ids = new Set();
  for (const entries of Object.values(pl67.lists ?? {})) {
    for (const entry of entries) if (entry.state === 'missing') ids.add(entry.id);
  }
  (pl67.unresolvedQuestions ?? []).forEach((_question, index) => ids.add(`question:${index}`));
  return ids;
};

// A draft may be incomplete. Dimension entry rules and a future date block every save; the complete
// set additionally blocks confirmation.
export function pl67Issues(pl67, { now = new Date(), requireComplete = false } = {}) {
  if (!pl67 || typeof pl67 !== 'object') return ['worksheet-invalid'];
  const issues = [];
  if (pl67.serviceDate && pl67.serviceDate > TORONTO_TODAY(now)) issues.push('service-date-future');
  const missing = missingItemIds(pl67);
  const requiredWhenComplete = new Set(['clinicalJudgment', 'professionalAuthority']);
  for (const id of PL67_DIMENSIONS) {
    const dimension = pl67.dimensions?.[id];
    const state = dimension?.state;
    if (!isCode(state, PL67_STATES)) {
      if (requireComplete) issues.push(`${id}-required`);
      continue;
    }
    if (state === 'unknown') {
      if (requireComplete && requiredWhenComplete.has(id)) issues.push(`${id}-required`);
      continue;
    }
    if (state === 'not-applicable' && !dimension.reason) issues.push(`${id}-reason-required`);
    if (state === 'needs-information' && !missing.has(dimension.missingItem)) {
      issues.push(`${id}-missing-item-required`);
    }
    if (state === 'pharmacist-confirmed' && ['professionalAuthority', 'reimbursementEligibility'].includes(id)) {
      if (!pl67.serviceDate) issues.push('service-date-required');
      const basis = id === 'professionalAuthority' ? pl67.authorityBasis : pl67.coverageBasis;
      if (!basis && pl67.basisUnknownAcknowledged !== true) issues.push(`${id}-basis-required`);
    }
  }
  if (!requireComplete) return issues;
  if (!isCode(pl67.activityCategory, PL67_ACTIVITIES)) issues.push('activity-required');
  if (typeof pl67.activityRationale !== 'string' || !pl67.activityRationale.trim()) issues.push('rationale-required');
  for (const [listId, entries] of Object.entries(pl67.lists ?? {})) {
    if (entries.some((entry) => entry.state === 'unverified')) issues.push(`${listId}-unverified`);
  }
  return issues;
}
