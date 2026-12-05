// The two public page modules the relay generates instead of shipping as files. Kept in one place so
// the Cloudflare Pages build (`scripts/build-pages.mjs`) writes exactly the bytes the relay serves.
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import {
  CASE_KINDS, CONSULTATION_QUESTIONS, LOCALES, NEW_RX_FORM_VERSION, NEW_RX_QUESTIONS,
  PRIVATE_FIELDS, STATIC_QUESTION_ORDER, STATUSES,
} from '../clinical/consultation/schema.mjs';
import { standaloneDefinition } from '../clinical/consultation/handoff-definition.mjs';
import { TURN_CAP, loadInstructions } from '../clinical/consultation/assistant.mjs';

export const i18nSource = () => `export const CATALOG = ${JSON.stringify(CATALOG)};\nexport const LOCALES = ${JSON.stringify(LOCALES)};\n`;

export const handoffDefinitionSource = () => `export const STANDALONE_DEFINITIONS = ${JSON.stringify(Object.fromEntries(LOCALES.map((loc) => [loc, standaloneDefinition(loc)])))};\n`;

export const definitionSource = () => {
  const definition = {
    locales: LOCALES,
    statuses: STATUSES,
    privateFields: Object.fromEntries(Object.entries(PRIVATE_FIELDS).map(([id, value]) => [id, value])),
    questions: CONSULTATION_QUESTIONS,
    caseKinds: CASE_KINDS,
    newRx: { formVersion: NEW_RX_FORM_VERSION, questions: NEW_RX_QUESTIONS },
    staticOrder: STATIC_QUESTION_ORDER,
    turnCap: TURN_CAP,
    closing: loadInstructions().closing,
    opening: loadInstructions().opening,
  };
  return `export const DEFINITION = ${JSON.stringify(definition)};\n`;
};
