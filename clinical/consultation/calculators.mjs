// Server-side clinical arithmetic for the staff consultation workspace: laboratory panel inventory,
// age derivation, Cockcroft-Gault creatinine clearance, Framingham 10-year risk and the structured
// "Aperçu" text. Every function is pure and synchronous. Nothing here is a diagnosis or a
// recommendation: the output is a decision-support marker a pharmacist must verify at use time.
//
// Units are the units stored with the laboratory row. A value without a usable unit is refused the
// same way a missing value is, so a mg/dL creatinine can never be silently read as µmol/L.
import { CATALOG } from './i18n.mjs';
import { questionsFor } from './schema.mjs';
import {
  LAB_PANELS, labDefinition, normalizeUnit, unitIsUmolar, unitIsMmolar,
  calculateAge, calculateClCr, calculateBmi, calculateEgfrCkdEpi2021,
  FRS_MODEL, frsCategory, calculateFrs,
} from '../shared/clinical-metrics.mjs';

// The pure math lives in `clinical/shared/clinical-metrics.mjs` so the browser and Worker modules can
// run the exact same code. Re-exported here so every existing server caller and test keeps working.
export {
  LAB_PANELS, labDefinition, normalizeUnit, unitIsUmolar, unitIsMmolar,
  calculateAge, calculateClCr, calculateBmi, calculateEgfrCkdEpi2021,
  FRS_MODEL, frsCategory, calculateFrs,
};

const asDateOnly = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? value : null;
};

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

const latestBy = (rows, dateOf) => rows
  .filter((row) => row && row.availability !== 'not-available' && row.availability !== 'not-checked')
  .sort((left, right) => String(dateOf(right) ?? '').localeCompare(String(dateOf(left) ?? '')))[0] ?? null;

function labNumber(labs, analyteCode, { unitCheck = null } = {}) {
  const matches = (labs ?? []).filter((row) => {
    const definition = labDefinition(row.analyte);
    if (!definition || definition.id !== analyteCode) return false;
    const value = Number(String(row.value ?? '').replace(',', '.'));
    if (!isNumber(value)) return false;
    return unitCheck ? unitCheck(row.unit) : true;
  });
  const latest = latestBy(matches, (row) => row.collectedOn);
  if (!latest) return null;
  return {
    value: Number(String(latest.value).replace(',', '.')),
    unit: latest.unit ?? '',
    collectedOn: asDateOnly(latest.collectedOn),
    referenceRange: latest.referenceRange ?? null,
    availability: latest.availability ?? 'available',
  };
}

const BLOOD_PRESSURE_KIND = 'blood-pressure';

/**
 * Server-computed clinical metrics for one case. Every number is derived from stored rows only; a
 * refused input leaves the metric `null` with its reason instead of a guessed value.
 */
export function computeCaseMetrics({ consultation, vitals = [], labs = [], clinicalMeta = {}, now = new Date() } = {}) {
  const privateAnswers = consultation?.privateAnswers ?? {};
  const publicAnswers = consultation?.publicAnswers ?? {};
  // The RAMQ is deliberately not an age source: its YYMMDD prefix has no century.
  const age = calculateAge(privateAnswers.dateOfBirth, now);
  const sex = privateAnswers.sex === 'female' || privateAnswers.sex === 'male' ? privateAnswers.sex : null;
  const weight = Number(privateAnswers.weightKg);
  const weightKg = isNumber(weight) && weight > 0 ? weight : null;

  const creatinine = labNumber(labs, 'creatinine', { unitCheck: unitIsUmolar });
  const clcr = calculateClCr({
    age, sex, weightKg, creatinineUmol: creatinine?.value,
    creatinineUnit: creatinine?.unit ?? 'umol/L', collectedOn: creatinine?.collectedOn,
  });

  const egfr = labNumber(labs, 'dfge');
  const dfge = egfr
    ? { value: egfr.value, unit: egfr.unit || 'mL/min/1.73m2', collectedOn: egfr.collectedOn }
    : { value: null, unit: 'mL/min/1.73m2', missing: ['dfge-missing'] };

  const bloodPressures = (vitals ?? []).filter((row) => row.kind === BLOOD_PRESSURE_KIND
    && Number(row.sbp) >= 60 && Number(row.sbp) <= 260);
  const latestBp = latestBy(bloodPressures, (row) => row.measuredOn);
  const chol = labNumber(labs, 'chol_total', { unitCheck: unitIsMmolar });
  const hdl = labNumber(labs, 'hdl', { unitCheck: unitIsMmolar });
  const ldl = labNumber(labs, 'ldl', { unitCheck: unitIsMmolar });
  // Treated hypertension is a treatment statement, not a diagnosis. A "HTA" or "hypertension" in the
  // condition list says nothing about whether it is treated, so only the explicit field counts and an
  // unanswered field keeps Framingham unavailable instead of silently using the untreated column.
  const treatedHta = clinicalMeta.bpTreatmentStatus === 'yes' ? true
    : clinicalMeta.bpTreatmentStatus === 'no' ? false : null;
  // Smoking is not part of the consultation questionnaire; an explicit boolean in the clinical meta
  // wins, otherwise the new-Rx answer is used, otherwise the risk stays uncomputed.
  const smoker = typeof clinicalMeta.smoker === 'boolean'
    ? clinicalMeta.smoker
    : publicAnswers.smoking === 'current' ? true
      : ['none', 'former'].includes(publicAnswers.smoking) ? false : null;

  const frs = calculateFrs({
    age, sex, cholTotalMmol: chol?.value, hdlMmol: hdl?.value, ldlMmol: ldl?.value,
    sbp: latestBp ? Number(latestBp.sbp) : null, smoker, treatedHta,
    cholDate: chol?.collectedOn, hdlDate: hdl?.collectedOn, bpDate: latestBp?.measuredOn,
    modelAcknowledged: clinicalMeta.frsModelAcknowledged === true,
  });

  return { age, sex, weightKg, dfge, clcr, frs };
}

const CONSULTATION_LABELS = {
  fr: {
    title: 'CONSULTATION', channel: 'Canal', consent: 'Consentement', patient: 'PATIENT',
    name: 'Nom', dob: 'Date de naissance', ramq: 'RAMQ', phone: 'Téléphone', phoneAlt: 'Téléphone (autre)',
    address: 'Adresse', emergency: 'Contact d\'urgence', physician: 'Médecin', age: 'Âge', sex: 'Sexe',
    weight: 'Poids (kg)', allergies: 'Allergies', questionnaire: 'MOTIF ET QUESTIONNAIRE',
    vitals: 'SIGNES VITAUX', labs: 'LABORATOIRES', calculations: 'CALCULS', assessment: 'ÉVALUATION',
    conditions: 'Conditions', meds: 'Médicaments', interpretation: 'Interprétation', notes: 'NOTES',
    tech: 'Tech', pharm: 'Pharm', techComplete: 'Fin tech', pharmComplete: 'Fin pharm',
    clcr: 'ClCr (Cockcroft-Gault)', frs: 'FRS 10 ans', dfge: 'DFGe', unavailable: 'Non disponible',
    noNote: 'Aucune note.', none: 'Aucun.', channelLabels: { counter: 'Comptoir', phone: 'Téléphone', web: 'En ligne' },
    consentYes: 'oui', consentNo: 'non', consentDate: 'le',
  },
  en: {
    title: 'CONSULTATION', channel: 'Channel', consent: 'Consent', patient: 'PATIENT',
    name: 'Name', dob: 'Date of birth', ramq: 'RAMQ', phone: 'Phone', phoneAlt: 'Phone (other)',
    address: 'Address', emergency: 'Emergency contact', physician: 'Physician', age: 'Age', sex: 'Sex',
    weight: 'Weight (kg)', allergies: 'Allergies', questionnaire: 'REASON AND QUESTIONNAIRE',
    vitals: 'VITAL SIGNS', labs: 'LABORATORY', calculations: 'CALCULATIONS', assessment: 'ASSESSMENT',
    conditions: 'Conditions', meds: 'Medications', interpretation: 'Interpretation', notes: 'NOTES',
    tech: 'Tech', pharm: 'Pharm', techComplete: 'Tech done', pharmComplete: 'Pharmacist done',
    clcr: 'ClCr (Cockcroft-Gault)', frs: '10-year FRS', dfge: 'eGFR', unavailable: 'Not available',
    noNote: 'No note.', none: 'None.', channelLabels: { counter: 'Counter', phone: 'Phone', web: 'Online' },
    consentYes: 'yes', consentNo: 'no', consentDate: 'on',
  },
};

const CONSENT_KEYS = {
  fr: { collection: 'collecte', recordRetention: 'conservation du dossier', deidentifiedAiHelp: 'aide IA dépersonnalisée' },
  en: { collection: 'collection', recordRetention: 'record retention', deidentifiedAiHelp: 'deidentified AI help' },
};

const valueText = (value) => (value === undefined || value === null || value === '' ? '' : String(value));

function answerLines(publicAnswers, locale) {
  const catalog = CATALOG[locale] ?? CATALOG.fr;
  const lines = [];
  for (const [id, value] of Object.entries(publicAnswers ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    const question = catalog.questions?.[id];
    const text = question?.enum?.[value] ?? value;
    lines.push(`${question?.q ?? id}: ${valueText(text)}`);
  }
  return lines;
}

function vitalLines(vitals, t) {
  const lines = [];
  for (const row of vitals ?? []) {
    const date = valueText(row.measuredOn);
    if (row.kind === BLOOD_PRESSURE_KIND) {
      const parts = [];
      if (row.sbp !== null && row.sbp !== undefined) parts.push(`${row.sbp}`);
      if (row.dbp !== null && row.dbp !== undefined) parts.push(`/${row.dbp}`);
      if (row.pulse !== null && row.pulse !== undefined) parts.push(` (${row.pulse}/min)`);
      lines.push(`TA ${parts.join('')} mmHg — ${date}${row.note ? ` (${row.note})` : ''}`);
    } else {
      lines.push(`${row.note ? `${row.note}: ` : ''}${valueText(row.glycemia)} mmol/L — ${date}`);
    }
  }
  return lines.length ? lines : [t.unavailable];
}

function labLines(labs, locale, t) {
  const lines = [];
  for (const row of labs ?? []) {
    const definition = labDefinition(row.analyte);
    const name = definition ? definition.label[locale === 'en' ? 'en' : 'fr'] : valueText(row.analyte);
    if (row.availability === 'not-available' || row.availability === 'not-checked') {
      lines.push(`${name}: ${t.unavailable}`);
      continue;
    }
    const range = row.referenceRange
      ?? (definition && (definition.low !== null || definition.high !== null)
        ? `${definition.low ?? ''}–${definition.high ?? ''}` : '');
    lines.push(`${name} ${valueText(row.value)} ${valueText(row.unit)}`
      + `${row.collectedOn ? ` (${row.collectedOn})` : ''}${range ? ` [${range}]` : ''}`);
  }
  return lines.length ? lines : [t.unavailable];
}

function calculationLines(calculations, t) {
  const lines = [];
  const { clcr, frs, dfge } = calculations ?? {};
  if (clcr?.value) {
    lines.push(`${t.clcr}: ${clcr.value} ${clcr.unit}`
      + `${clcr.details ? ` — ${clcr.details.weightKg} kg; ${clcr.details.creatinineUmol} umol/L`
        + `${clcr.details.collectedOn ? ` (${clcr.details.collectedOn})` : ''}` : ''}`);
  } else {
    lines.push(`${t.clcr}: ${t.unavailable}`);
  }
  if (frs?.score !== null && frs?.score !== undefined) {
    lines.push(`${t.frs}: ${frs.score} % (${frs.category}) — ${frs.points} points`);
  } else {
    lines.push(`${t.frs}: ${t.unavailable}`);
  }
  lines.push(`${t.dfge}: ${dfge?.value ?? t.unavailable}${dfge?.value ? ` ${valueText(dfge.unit)}` : ''}`
    + `${dfge?.collectedOn ? ` (${dfge.collectedOn})` : ''}`);
  return lines;
}

/**
 * The AI-facing copy is a structural whitelist, not a de-identification filter.
 *
 * Arbitrary free text, notes, attachments, names, dates and any other clinical metadata are simply
 * not part of this output: only question codes with their answer codes (or a bounded numeric answer)
 * and the analyte/vital kind codes. A name typed into "motif" can therefore never reach the copy,
 * and nothing here is posted anywhere — it is an explicit, local preview the pharmacist may copy.
 */
export function buildStructuredCopy({ consultation, labs = [], vitals = [] } = {}) {
  const questions = new Map(questionsFor(consultation?.formVersion).map((question) => [question.id, question]));
  const lines = [
    'CONSULTATION — codes structurés (aucun nom, note, pièce jointe, texte libre ni date)',
    `kind=${valueText(consultation?.kind) || 'consultation'}`,
    `channel=${valueText(consultation?.channel) || 'web'}`,
  ];
  for (const [id, value] of Object.entries(consultation?.publicAnswers ?? {})) {
    const question = questions.get(id);
    if (!question) continue;
    if (question.kind === 'enum' && typeof value === 'string' && value) {
      lines.push(`answer.${id}=${value}`);
    } else if (question.kind === 'number' && Number.isFinite(Number(value))) {
      lines.push(`answer.${id}=${Number(value)}`);
    }
  }
  for (const lab of labs ?? []) {
    const definition = labDefinition(lab.analyte);
    lines.push(`lab.${definition?.id ?? 'other'}=${lab.availability === 'available' ? 'available' : 'unavailable'}`);
  }
  for (const vital of vitals ?? []) {
    if (vital.kind === BLOOD_PRESSURE_KIND || vital.kind === 'glycemia') lines.push(`vital.${vital.kind}=recorded`);
  }
  // Identical vitals or repeated analytes collapse to one code: the copy is a shape, not a series.
  return [...new Set(lines)].join('\n');
}

/**
 * Complete local copy for the pharmacy's own software: identity, consent, answers, vitals,
 * laboratories, calculations and the pharmacist assessment. It carries PHI and is only ever an
 * explicit, local staff action — never an AI/export payload. The AI-facing copy is
 * `buildStructuredCopy`, which never contains any of this.
 */
export function buildConsultationPreview({
  consultation, vitals = [], labs = [], calculations = null, locale = 'fr',
} = {}) {
  const lang = locale === 'en' ? 'en' : 'fr';
  const t = CONSULTATION_LABELS[lang];
  const answers = consultation?.publicAnswers ?? {};
  const privateAnswers = consultation?.privateAnswers ?? {};
  const clinicalMeta = consultation?.clinicalMeta ?? {};
  const consentPayload = consultation?.consent ?? null;
  const metrics = calculations ?? computeCaseMetrics({
    consultation, vitals, labs, clinicalMeta, now: new Date(consultation?.updatedAt ?? Date.now()),
  });
  const lines = [];

  lines.push(`${t.title} — ${valueText(consultation?.updatedAt ?? '')}`);
  lines.push(`${t.channel}: ${t.channelLabels[consultation?.channel] ?? valueText(consultation?.channel)}`);
  if (consentPayload) {
    const parts = Object.keys(CONSENT_KEYS[lang])
      .filter((key) => consentPayload[key] === true)
      .map((key) => CONSENT_KEYS[lang][key]);
    lines.push(`${t.consent}: ${parts.length ? parts.join('; ') : t.consentNo}`
      + `${consentPayload.consentedAt ? ` — ${t.consentDate} ${consentPayload.consentedAt}` : ''}`);
  }

  lines.push('', t.patient);
  lines.push(`${t.name}: ${valueText(privateAnswers.fullName)}`);
  lines.push(`${t.dob}: ${valueText(privateAnswers.dateOfBirth)}`);
  lines.push(`${t.ramq}: ${valueText(privateAnswers.ramq)}`);
  lines.push(`${t.phone}: ${valueText(privateAnswers.phone)}`
    + `${privateAnswers.phoneAlt ? ` / ${privateAnswers.phoneAlt}` : ''}`);
  lines.push(`${t.address}: ${valueText(privateAnswers.address)}`);
  lines.push(`${t.emergency}: ${valueText(privateAnswers.emergencyContact)}`);
  lines.push(`${t.physician}: ${valueText(privateAnswers.physician)}`);

  lines.push('', `${t.age}: ${metrics.age ?? t.unavailable} | ${t.sex}: ${valueText(privateAnswers.sex)}`
    + ` | ${t.weight}: ${valueText(privateAnswers.weightKg)}`);
  lines.push(`${t.allergies}: ${valueText(privateAnswers.allergies)}`);

  lines.push('', t.questionnaire, ...answerLines(answers, lang));
  lines.push('', t.vitals, ...vitalLines(vitals, t));
  lines.push('', t.labs, ...labLines(labs, lang, t));
  lines.push('', t.calculations, ...calculationLines(metrics, t));
  lines.push('', t.assessment);
  lines.push(`${t.conditions}: ${Array.isArray(clinicalMeta.conditions) && clinicalMeta.conditions.length
    ? clinicalMeta.conditions.join(', ') : t.none}`);
  lines.push(`${t.meds}: ${valueText(clinicalMeta.meds)}`);
  lines.push(`${t.interpretation}: ${valueText(clinicalMeta.interpretation)}`);
  lines.push('', t.notes);
  lines.push(`${t.tech}: ${valueText(clinicalMeta.techInitials)} — ${t.techComplete}: `
    + `${clinicalMeta.techComplete === true ? t.consentYes : t.consentNo}`);
  lines.push(`${t.pharm}: ${valueText(clinicalMeta.pharmInitials)} — ${t.pharmComplete}: `
    + `${clinicalMeta.pharmComplete === true ? t.consentYes : t.consentNo}`);
  if (consultation?.finalComment) lines.push(`${t.notes}: ${consultation.finalComment}`);

  return lines.join('\n').trim();
}
