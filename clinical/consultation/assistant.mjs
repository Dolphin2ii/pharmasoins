// Consultation assistant boundary. No provider is configured by default and no environment variable
// activates one: an explicit, validated opt-in object plus an injected in-process transport is required
// (tests only in this slice). Otherwise a deterministic static question sequence is used. The engine
// never receives private-layer values: only presence booleans, the conversation and the
// consultation-layer answers already collected.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LOCALES, STATIC_QUESTION_ORDER, isLocale, isRedFlagCode } from './schema.mjs';
import { textMatchesPrivate } from './privacy.mjs';
import { catalogFor } from './i18n.mjs';

export const INSTRUCTIONS_PATH = fileURLToPath(new URL('./assistant-instructions.md', import.meta.url));
export const TURN_CAP = 12;
export const PROVIDER = { id: 'deepseek', model: 'deepseek-chat' };

const COLLECTED_KEYS = ['reason', 'forSelf', 'chronology', 'symptoms', 'products', 'context'];
const CHRONOLOGY_KEYS = ['onset', 'course', 'alreadyConsulted', 'familyDoctorAware'];
const SYMPTOM_KEYS = ['location', 'quality', 'intensity', 'onsetCircumstances', 'aggravating', 'relieving', 'associated'];
const CONTEXT_KEYS = ['labs', 'support', 'preferences'];
const PRODUCT_KEYS = ['name', 'recommendedBy', 'tried', 'duration', 'effect', 'tolerance', 'adherence'];
const TURN_KEYS = ['locale', 'nextQuestion', 'complete', 'collected', 'redFlags', 'missing', 'requestedHuman'];
const KNOWN_MISSING = new Set([
  ...STATIC_QUESTION_ORDER, 'other', 'timeline', 'redFlags', 'products', 'context', 'chronology', 'symptoms',
]);
// Advice, reassurance and directive phrasing in all eight locales, matched as plain substrings on a
// lowercased string. Dose patterns are also rejected. The filter is deliberately conservative: a
// false positive costs adaptivity (the static fallback takes over), never data.
const ADVICE_PHRASES = [
  'vous devriez', 'tu devrais', 'je recommande', 'je suggère', 'vous pouvez prendre', 'prenez ',
  'vous pouvez continuer', 'continuez ', 'arrêtez ', 'augmentez la dose', 'diminuez la dose',
  'il faut prendre', "ce n'est rien", "rien d'inquiétant", "pas d'inquiétude",
  "il n'y a pas de danger", "c'est probablement", "c'est viral", "je pense que c'est", 'pas grave',
  'diagnostic', 'diagnostique', 'prescription', 'prescrire',
  'you should', 'i recommend', 'i suggest', 'you can take', 'you can continue', 'continue your',
  'stop taking', 'increase the dose', 'decrease the dose', "it's nothing", 'nothing to worry',
  'no danger', "i think it's", "it's probably", 'it is viral', 'not serious', "don't worry", 'diagnosis', 'prescribe',
  'deberías', 'debería', 'le recomiendo', 'puedes tomar', 'puede tomar', 'puedes continuar',
  'puede continuar', 'creo que es', 'es probablemente', 'es viral', 'no es nada',
  'nada de qué preocuparse', 'no hay peligro', 'no se preocupe', 'siga tomando',
  'bạn nên', 'bạn có thể tiếp tục', 'bạn có thể uống', 'bạn có thể dùng', 'tôi nghĩ là',
  'có lẽ là', 'không có gì', 'đừng lo', 'không nguy hiểm', 'tiếp tục dùng', 'ngừng dùng',
  '建议你', '建议您', '你应该', '您应该', '你可以继续', '您可以继续', '我认为是', '可能是',
  '病毒性', '继续服用', '停止服用', '没事', '不用担心', '没有危险',
  '建議你', '建議您', '你應該', '您應該', '你可以繼續', '您可以繼續', '我認為是', '可能是',
  '病毒性', '繼續服用', '停止服用', '沒事', '不用擔心', '沒有危險',
  'θα πρέπει', 'πρέπει να πάρετε', 'μπορείτε να πάρετε', 'μπορείτε να συνεχίσετε', 'συνεχίστε',
  'σταματήστε', 'δεν είναι τίποτα', 'μην ανησυχείτε', 'δεν υπάρχει κίνδυνος', 'νομίζω ότι',
  'είναι πιθανώς', 'ιογενής',
  'dovrebbe', 'dovresti', 'può prendere', 'puoi prendere', 'può continuare', 'puoi continuare',
  'penso che sia', 'probabilmente è', 'non è nulla', "non c'è niente", 'non si preoccupi',
  'nessun pericolo', 'continui a', 'smetta di', 'virale',
];
const DOSAGE = /\b\d+(?:[.,]\d+)?\s?(?:mg|ml|mcg|µg|g\b|comprim|tablet|capsule|gélule)/iu;
const MAX_STRING = 300;

let cached = null;

function section(source, heading) {
  const start = source.indexOf(heading);
  if (start < 0) return '';
  const rest = source.slice(start + heading.length);
  const end = rest.search(/\n## /);
  return end < 0 ? rest : rest.slice(0, end);
}

function quotedEntry(sectionText, locale) {
  const marker = `- ${locale}:`;
  const start = sectionText.indexOf(marker);
  if (start < 0) return null;
  let value = sectionText.slice(start + marker.length);
  const stop = value.search(/\n- [A-Za-z-]+:|\n\n|\n##/);
  if (stop >= 0) value = value.slice(0, stop);
  value = value.replace(/\s+/g, ' ').trim();
  const match = value.match(/^«\s*([\s\S]*?)\s*»$/)
    ?? value.match(/^"([\s\S]*)"$/)
    ?? value.match(/^“([\s\S]*)”$/)
    ?? value.match(/^「([\s\S]*)」$/);
  return match ? match[1].replace(/\s+/g, ' ').trim() : null;
}

// The instruction file is loaded at runtime and its version line is preserved verbatim.
export function loadInstructions(path = INSTRUCTIONS_PATH) {
  if (cached && cached.path === path) return cached.value;
  // Normalize line endings before parsing: a Windows CRLF checkout must produce the same sections as
  // the LF file, and the strict locale checks below otherwise see stray carriage returns.
  const source = fs.readFileSync(path, 'utf8').replace(/\r\n?/g, '\n');
  const versionLine = (source.match(/^Version:.*$/m) ?? [''])[0].trim();
  if (!versionLine) throw new Error('instruction-version-missing');
  const first = section(source, '## First message');
  const closing = section(source, '## Required closing question');
  const openingQuestions = {};
  const closingQuestions = {};
  for (const locale of LOCALES) {
    const opening = quotedEntry(first, locale);
    const end = quotedEntry(closing, locale);
    if (!opening || !end) throw new Error(`instruction-locale-missing:${locale}`);
    if (opening.length > 400 || end.length > 400) throw new Error(`instruction-locale-too-long:${locale}`);
    openingQuestions[locale] = opening;
    closingQuestions[locale] = end;
  }
  const value = { source, version: versionLine, opening: openingQuestions, closing: closingQuestions };
  cached = { path, value };
  return value;
}

export function openingQuestion(locale) {
  return loadInstructions().opening[isLocale(locale) ? locale : 'fr'];
}

export function closingQuestion(locale) {
  return loadInstructions().closing[isLocale(locale) ? locale : 'fr'];
}

// Explicit opt-in only. There is no ambient key lookup: a DEEPSEEK_API_KEY in the process environment
// changes nothing here. A nonempty approvedAssessmentRef records an approval reference; it is metadata,
// not legal or clinical approval, and C1 still refuses an external endpoint (see createConsultationService).
export function validateAiProcessor(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('ai-config-invalid');
  if (raw.enabled !== true) throw new Error('ai-opt-in-required');
  if (raw.processor !== PROVIDER.id) throw new Error('ai-processor-unsupported');
  const ref = typeof raw.approvedAssessmentRef === 'string' ? raw.approvedAssessmentRef.trim() : '';
  if (!ref) throw new Error('ai-assessment-ref-required');
  if (ref.length > 200 || /[\u0000-\u001f\u007f]/.test(ref)) throw new Error('ai-assessment-ref-invalid');
  const key = typeof raw.key === 'string' ? raw.key.trim() : '';
  if (key.length < 20) throw new Error('ai-key-required');
  return { enabled: true, processor: PROVIDER.id, approvedAssessmentRef: ref, key };
}

// Status describes the behaviour actually permitted: no key argument means the static sequence, never
// an environment-derived provider.
export function assistantStatus({ apiKey } = {}) {
  const configured = typeof apiKey === 'string' && apiKey.trim().length >= 20;
  return {
    assistant: configured ? 'configured' : 'unconfigured',
    provider: configured ? PROVIDER.id : 'none',
    model: configured ? PROVIDER.model : null,
    instructions: loadInstructions().version,
    turns: configured ? 'provider' : 'static',
    externalProvider: false,
  };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value, max = MAX_STRING) => typeof value === 'string' && value.length <= max;

// Presence flags and transcript only: the provider request never receives a private-layer value.
export function buildProviderRequest({ locale, presence = {}, transcript = [], collected = {}, answered = [] }) {
  const { source } = loadInstructions();
  const state = {
    locale: isLocale(locale) ? locale : 'fr',
    presence,
    answered,
    collected,
    transcript: transcript.map((entry) => ({
      role: entry.role === 'assistant' ? 'assistant' : 'patient',
      content: String(entry.content ?? '').slice(0, MAX_STRING),
    })),
    turnCap: TURN_CAP,
    outputContract: 'JSON object only, keys: locale, nextQuestion, complete, collected, redFlags, missing, requestedHuman',
  };
  return {
    model: PROVIDER.model,
    temperature: 0,
    messages: [
      { role: 'system', content: source },
      { role: 'user', content: JSON.stringify(state) },
    ],
  };
}

function everyString(value, visit) {
  if (typeof value === 'string') { visit(value); return; }
  if (Array.isArray(value)) { for (const entry of value) everyString(entry, visit); return; }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) { visit(key); everyString(entry, visit); }
  }
}

function adviceFree(text) {
  const lower = text.normalize('NFC').toLowerCase();
  if (DOSAGE.test(lower)) return false;
  return !ADVICE_PHRASES.some((phrase) => lower.includes(phrase));
}

function validateCollected(raw) {
  if (raw === undefined) return { ok: true, value: {} };
  if (!isObject(raw)) return { ok: false };
  for (const key of Object.keys(raw)) if (!COLLECTED_KEYS.includes(key)) return { ok: false };
  const out = {};
  const text = (value, max = MAX_STRING) => typeof value === 'string' && value.length <= max;
  const boolOrNull = (value) => value === null || typeof value === 'boolean';
  if (raw.reason !== undefined) {
    if (!text(raw.reason, 500)) return { ok: false };
    out.reason = raw.reason;
  }
  if (raw.forSelf !== undefined) {
    if (!boolOrNull(raw.forSelf)) return { ok: false };
    out.forSelf = raw.forSelf;
  }
  if (raw.chronology !== undefined) {
    if (!isObject(raw.chronology)) return { ok: false };
    for (const key of Object.keys(raw.chronology)) if (!CHRONOLOGY_KEYS.includes(key)) return { ok: false };
    for (const key of ['onset', 'course']) if (raw.chronology[key] !== undefined && !text(raw.chronology[key])) return { ok: false };
    for (const key of ['alreadyConsulted', 'familyDoctorAware']) {
      if (raw.chronology[key] !== undefined && !boolOrNull(raw.chronology[key])) return { ok: false };
    }
    out.chronology = { ...raw.chronology };
  }
  if (raw.symptoms !== undefined) {
    if (!isObject(raw.symptoms)) return { ok: false };
    for (const key of Object.keys(raw.symptoms)) if (!SYMPTOM_KEYS.includes(key)) return { ok: false };
    for (const key of SYMPTOM_KEYS) {
      if (raw.symptoms[key] === undefined) continue;
      if (key === 'intensity') {
        const value = raw.symptoms.intensity;
        if (value !== null && (!Number.isInteger(value) || value < 0 || value > 10)) return { ok: false };
      } else if (key === 'associated') {
        if (!Array.isArray(raw.symptoms.associated) || raw.symptoms.associated.length > 20) return { ok: false };
        if (!raw.symptoms.associated.every((entry) => text(entry))) return { ok: false };
      } else if (!text(raw.symptoms[key])) return { ok: false };
    }
    out.symptoms = { ...raw.symptoms };
  }
  if (raw.products !== undefined) {
    if (!Array.isArray(raw.products) || raw.products.length > 20) return { ok: false };
    out.products = raw.products.map((product) => {
      if (!isObject(product)) return null;
      for (const key of Object.keys(product)) if (!PRODUCT_KEYS.includes(key)) return null;
      if (product.tried !== undefined && typeof product.tried !== 'boolean') return null;
      for (const key of PRODUCT_KEYS) {
        if (key === 'tried') continue;
        if (product[key] !== undefined && !text(product[key])) return null;
      }
      return { ...product };
    });
    if (out.products.some((product) => product === null)) return { ok: false };
  }
  if (raw.context !== undefined) {
    if (!isObject(raw.context)) return { ok: false };
    for (const key of Object.keys(raw.context)) if (!CONTEXT_KEYS.includes(key)) return { ok: false };
    for (const key of CONTEXT_KEYS) if (raw.context[key] !== undefined && !text(raw.context[key])) return { ok: false };
    out.context = { ...raw.context };
  }
  return { ok: true, value: out };
}

// One turn is accepted only when every string it contains is free of private values and of advice,
// reassurance or directive phrasing. A rejected turn stores nothing and falls back to the static
// sequence after the single retry.
export function validateTurn(raw, { locale, privateMatchers = [] } = {}) {
  if (typeof raw !== 'string' && !isObject(raw)) return { ok: false, code: 'invalid-json' };
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return { ok: false, code: 'invalid-json' }; }
  }
  if (!isObject(raw)) return { ok: false, code: 'invalid-json' };
  for (const key of Object.keys(raw)) if (!TURN_KEYS.includes(key)) return { ok: false, code: 'unknown-key' };
  if (!isLocale(raw.locale)) return { ok: false, code: 'invalid-locale' };
  if (locale !== undefined && raw.locale !== locale) return { ok: false, code: 'locale-mismatch' };
  if (typeof raw.complete !== 'boolean' || typeof raw.requestedHuman !== 'boolean') return { ok: false, code: 'invalid-flags' };
  if (raw.nextQuestion !== undefined && !isText(raw.nextQuestion, 600)) return { ok: false, code: 'invalid-question' };
  // Red flags are a closed enum: whatever the provider returns that is not a known code — free text,
  // an object, an attempted private value — rejects the whole turn, so no model prose can ever be
  // stored, summarized or printed.
  if (!Array.isArray(raw.redFlags) || raw.redFlags.length > 20 || !raw.redFlags.every(isRedFlagCode)) {
    return { ok: false, code: 'invalid-red-flags' };
  }
  if (!Array.isArray(raw.missing) || raw.missing.length > 40 || !raw.missing.every((id) => KNOWN_MISSING.has(id))) {
    return { ok: false, code: 'invalid-missing' };
  }
  const collected = validateCollected(raw.collected);
  if (!collected.ok) return { ok: false, code: 'invalid-collected' };
  if (!raw.complete && !(raw.nextQuestion ?? '').trim()) return { ok: false, code: 'empty-question' };

  // Privacy is scanned on every surface. The advice/dose filter applies to the assistant's own
  // question only: collected text and red flags may quote the patient.
  let privateHit = false;
  for (const surface of [raw.nextQuestion ?? '', collected.value, raw.redFlags]) {
    everyString(surface, (text) => {
      if (textMatchesPrivate(text, privateMatchers)) privateHit = true;
    });
  }
  if (privateHit) return { ok: false, code: 'private-value' };
  if (!adviceFree((raw.nextQuestion ?? '').trim())) return { ok: false, code: 'advice-rejected' };
  return {
    ok: true,
    value: {
      locale: raw.locale,
      nextQuestion: (raw.nextQuestion ?? '').trim(),
      complete: raw.complete,
      requestedHuman: raw.requestedHuman,
      collected: collected.value,
      redFlags: raw.redFlags,
      missing: raw.missing,
    },
  };
}

// The provider must never answer with a question after the cap, and a complete turn must end with
// the exact closing question for the locale.
export function finalizeTurn(turn, { assistantTurns = 0 } = {}) {
  const closing = closingQuestion(turn.locale);
  const capped = assistantTurns + 1 >= TURN_CAP;
  if (capped && !turn.complete) {
    return { ...turn, complete: true, nextQuestion: closing, closing, capped: true };
  }
  if (turn.complete) {
    return { ...turn, complete: true, nextQuestion: closing, closing };
  }
  return { ...turn, nextQuestion: turn.nextQuestion, closing: null };
}

export function staticTurn({ locale, assistantTurns = 0, answeredCount = 0 } = {}) {
  const safeLocale = isLocale(locale) ? locale : 'fr';
  const closing = closingQuestion(safeLocale);
  const index = Math.max(assistantTurns, answeredCount);
  const capped = assistantTurns + 1 >= TURN_CAP;
  if (capped || index >= STATIC_QUESTION_ORDER.length) {
    return {
      locale: safeLocale, nextQuestion: closing, complete: true, requestedHuman: false,
      collected: {}, redFlags: [], missing: [], closing, fallback: 'static',
    };
  }
  const id = STATIC_QUESTION_ORDER[index];
  const text = catalogFor(safeLocale).questions[id].q;
  return {
    locale: safeLocale, nextQuestion: text, complete: false, requestedHuman: false,
    collected: {}, redFlags: [], missing: [], closing: null, fallback: 'static',
  };
}

// An injected transport is a capability, not a function shape: only this module can mint the mark.
// The service and the direct entrypoint both refuse an unmarked function, so a caller cannot obtain
// provider authority by passing a live-fetch adapter as if it were a test double.
const INJECTED_TRANSPORT = Symbol('consultation-injected-test-transport');

export function createTestAssistantTransport(handler) {
  if (typeof handler !== 'function') throw new Error('transport-required');
  const transport = async (payload) => handler(payload);
  Object.defineProperty(transport, INJECTED_TRANSPORT, { value: true });
  return transport;
}

export function isTestAssistantTransport(value) {
  return typeof value === 'function' && value[INJECTED_TRANSPORT] === true;
}

// One retry on an invalid provider turn, then the deterministic static sequence.
export async function runAssistantTurn(input, { transport, apiKey } = {}) {
  const status = assistantStatus({ apiKey });
  const prepared = {
    locale: isLocale(input?.locale) ? input.locale : 'fr',
    assistantTurns: Number.isInteger(input?.assistantTurns) ? input.assistantTurns : 0,
    answeredCount: Number.isInteger(input?.answeredCount) ? input.answeredCount : 0,
  };
  if (status.assistant !== 'configured' || !isTestAssistantTransport(transport)) {
    return { ...staticTurn(prepared), status: isTestAssistantTransport(transport) ? status : assistantStatus() };
  }
  const payload = buildProviderRequest(input);
  const privateMatchers = Array.isArray(input?.privateMatchers) ? input.privateMatchers : [];
  let lastCode = 'invalid-turn';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let raw;
    try {
      raw = await transport(payload);
    } catch {
      lastCode = 'transport-error';
      continue;
    }
    const validated = validateTurn(raw, { locale: prepared.locale, privateMatchers });
    if (validated.ok) {
      return { ...finalizeTurn({ ...validated.value, fallback: null }, prepared), status };
    }
    lastCode = validated.code;
  }
  return { ...staticTurn(prepared), status, fallback: 'static', fallbackReason: lastCode };
}

// C1 has no live provider adapter. Tests must inject an explicit marked transport with
// `createTestAssistantTransport`; a built-in fetch/endpoint would be an external call path that the
// environment gate claims does not exist.
export function createDeepSeekTransport() {
  throw new Error('ai-external-provider-disabled');
}
