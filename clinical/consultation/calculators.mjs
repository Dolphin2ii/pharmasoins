// Server-side clinical arithmetic for the staff consultation workspace: laboratory panel inventory,
// age derivation, Cockcroft-Gault creatinine clearance, Framingham 10-year risk and the structured
// "Aperçu" text. Every function is pure and synchronous. Nothing here is a diagnosis or a
// recommendation: the output is a decision-support marker a pharmacist must verify at use time.
//
// Units are the units stored with the laboratory row. A value without a usable unit is refused the
// same way a missing value is, so a mg/dL creatinine can never be silently read as µmol/L.
import { CATALOG } from './i18n.mjs';
import { questionsFor } from './schema.mjs';

const label = (fr, en) => ({ fr, en });
const lab = (id, fr, en, unit, low, high) => ({ id, label: label(fr, en), unit, low, high });

// The eight Québec pharmacy panels, modeled on the Réclamacie panel inventory: same analytes, same
// units, same reference bounds. Bounds are reference intervals, never targets.
export const LAB_PANELS = Object.freeze([
  { id: 'fsc', label: label('FSC', 'CBC'), labs: [
    lab('gb', 'GB', 'WBC', 'x10^9/L', 4.0, 11.0), lab('hb', 'Hb', 'Hb', 'g/L', 120, 160),
    lab('ht', 'Ht', 'Ht', 'L/L', 0.36, 0.47), lab('vgm', 'VGM', 'MCV', 'fL', 80, 100),
    lab('plt', 'Plaq', 'Plt', 'x10^9/L', 150, 400), lab('gr', 'GR', 'RBC', 'x10^12/L', 4.0, 5.5),
    lab('tgmh', 'TGMH', 'MCH', 'pg', 27, 33), lab('cgmh', 'CGMH', 'MCHC', 'g/L', 320, 360),
    lab('vpm', 'VPM', 'MPV', 'fL', 7.5, 11.5), lab('dve', 'DVE', 'RDW', '%', 11.5, 14.5),
  ] },
  { id: 'lipidique', label: label('Lipidique', 'Lipid'), labs: [
    lab('chol_total', 'Chol', 'Total chol', 'mmol/L', null, 5.2), lab('tg', 'TG', 'TG', 'mmol/L', null, 1.7),
    lab('hdl', 'HDL', 'HDL', 'mmol/L', 1.0, null), lab('non_hdl', 'non-HDL', 'non-HDL', 'mmol/L', null, 4.2),
    lab('ldl', 'LDL', 'LDL', 'mmol/L', null, 3.5),
  ] },
  { id: 'ferrique', label: label('Fer', 'Iron'), labs: [
    lab('ferritine', 'Ferritine', 'Ferritin', 'ug/L', 30, 300), lab('fer', 'Fer', 'Iron', 'umol/L', 10, 30),
    lab('transferrine', 'Transferrine/TIBC', 'Transferrin/TIBC', 'g/L', 2.0, 3.6),
    lab('sat_transferrine', 'Saturation transferrine', 'Transferrin saturation', '%', 20, 50),
    lab('b12', 'Vitamine B12', 'Vitamin B12', 'pmol/L', 150, 650),
  ] },
  { id: 'renal', label: label('Biochimie', 'Biochemistry'), labs: [
    lab('na', 'Sodium', 'Sodium', 'mmol/L', 135, 145), lab('k', 'Potassium', 'Potassium', 'mmol/L', 3.5, 5.0),
    lab('cl', 'Chlorure', 'Chloride', 'mmol/L', 98, 107), lab('glucose', 'Glucose', 'Glucose', 'mmol/L', 4.0, 7.0),
    lab('creatinine', 'Créatinine', 'Creatinine', 'umol/L', 45, 105),
    lab('dfge', 'DFGe', 'eGFR', 'mL/min/1.73m2', 60, null),
  ] },
  { id: 'diabete', label: label('Diabétique', 'Diabetes'), labs: [
    lab('hba1c', 'HbA1c', 'HbA1c', '%', null, 7.0), lab('glycemie', 'Glycémie', 'Glucose', 'mmol/L', 4.0, 7.0),
  ] },
  { id: 'hepatique', label: label('Hépatique', 'Hepatic'), labs: [
    lab('alt', 'ALT', 'ALT', 'U/L', null, 45), lab('ast', 'AST', 'AST', 'U/L', null, 35),
    lab('alp', 'PAL/ALP', 'ALP', 'U/L', 35, 120), lab('ggt', 'GGT', 'GGT', 'U/L', null, 55),
    lab('bilirubine', 'Bilirubine totale', 'Total bilirubin', 'umol/L', null, 21),
    lab('albumine', 'Albumine', 'Albumin', 'g/L', 35, 50), lab('amylase', 'Amylase', 'Amylase', 'U/L', 30, 110),
    lab('lipase', 'Lipase', 'Lipase', 'U/L', null, 60), lab('urate', 'Urate', 'Urate', 'umol/L', null, 420),
  ] },
  { id: 'thyroide', label: label('Thyroïde', 'Thyroid'), labs: [
    lab('tsh', 'TSH', 'TSH', 'mUI/L', 0.4, 4.0), lab('t4l', 'T4 libre', 'Free T4', 'pmol/L', 9, 23),
  ] },
  { id: 'autres', label: label('Autres', 'Other'), labs: [
    lab('inr', 'INR', 'INR', '', 2.0, 3.0), lab('ck', 'CK', 'CK', 'U/L', null, 200),
    lab('ca', 'Calcium', 'Calcium', 'mmol/L', 2.15, 2.55),
    lab('mg', 'Magnésium', 'Magnesium', 'mmol/L', 0.65, 1.05),
    lab('vitd', 'Vitamine D', 'Vitamin D', 'nmol/L', 75, null),
  ] },
]);

const MARKS = /\p{M}/gu;
// Analyte matching uses the panel code, the French label and the English label, all normalized the
// same way, so a technician's "Créatinine" and the panel's `creatinine` resolve to one analyte.
const normalizeWord = (value) => String(value ?? '').normalize('NFKD').replace(MARKS, '').toLowerCase().trim();
const ANALYTES = new Map();
for (const panel of LAB_PANELS) {
  for (const entry of panel.labs) {
    for (const alias of [entry.id, entry.label.fr, entry.label.en]) {
      const key = normalizeWord(alias);
      if (!ANALYTES.has(key)) ANALYTES.set(key, { ...entry, panel: panel.id });
    }
  }
}

export function labDefinition(analyte) {
  return ANALYTES.get(normalizeWord(analyte)) ?? null;
}

export function normalizeUnit(value) {
  return String(value ?? '')
    .normalize('NFKC').toLowerCase()
    .replace(/[µμ]/gu, 'u')
    .replace(/litres?|liters?/gu, 'l')
    .replace(/\s+/gu, '');
}

const UMOL = new Set(['umol/l']);
const MMOL = new Set(['mmol/l']);

export function unitIsUmolar(value) {
  return UMOL.has(normalizeUnit(value));
}

export function unitIsMmolar(value) {
  return MMOL.has(normalizeUnit(value));
}

const asDateOnly = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? value : null;
};

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function ageAt(year, month, day, now) {
  let age = now.getUTCFullYear() - year;
  const monthNow = now.getUTCMonth() + 1;
  const dayNow = now.getUTCDate();
  if (monthNow < month || (monthNow === month && dayNow < day)) age -= 1;
  return age;
}

/**
 * Age from an exact date of birth only.
 *
 * A RAMQ `YYMMDD` prefix is ambiguous: the same six digits can describe someone born in 1926 or 2026,
 * and the century cannot be derived from the number. Inferring it would silently forge a clinical
 * input (and a wrong age feeds Cockcroft-Gault and Framingham), so no age is produced from a RAMQ and
 * the caller must show "unavailable" with guidance instead.
 */
export function calculateAge(dateOfBirth, now = new Date()) {
  const clock = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const dob = asDateOnly(dateOfBirth);
  if (!dob) return null;
  const [year, month, day] = dob.split('-').map(Number);
  const age = ageAt(year, month, day, clock);
  return age >= 0 && age <= 120 ? age : null;
}

/**
 * Cockcroft-Gault creatinine clearance in mL/min, exactly
 * `((140 - age) * weightKg * (female ? 0.85 : 1)) / (0.814 * creatinineUmol)`.
 * Plausible-range checks are refusals, not corrections: an impossible input returns no value.
 */
export function calculateClCr({ age, sex, weightKg, creatinineUmol, creatinineUnit = 'umol/L', collectedOn } = {}) {
  const missing = [];
  if (!Number.isInteger(age) || age < 18 || age > 120) missing.push('age-invalid');
  if (sex !== 'female' && sex !== 'male') missing.push('sex-required');
  const weight = Number(weightKg);
  if (!isNumber(weight) || weight < 20 || weight > 350) missing.push('weight-invalid');
  const creatinine = Number(creatinineUmol);
  if (!isNumber(creatinine) || creatinine < 10 || creatinine > 3000) missing.push('creatinine-invalid');
  if (!unitIsUmolar(creatinineUnit)) missing.push('creatinine-unit-unsupported');
  const date = collectedOn === undefined || collectedOn === null || collectedOn === ''
    ? null : asDateOnly(collectedOn);
  // An undated creatinine is not evidence of the patient's current renal function.
  if (!date) missing.push('creatinine-date-required');
  if (missing.length) return { value: null, unit: 'mL/min', missing };

  const value = Math.round(((140 - age) * weight * (sex === 'female' ? 0.85 : 1)) / (0.814 * creatinine));
  if (!Number.isFinite(value) || value <= 0) return { value: null, unit: 'mL/min', missing: ['not-calculable'] };
  return {
    value,
    unit: 'mL/min',
    // What this number is and is not: an estimate for adults from a single dated serum creatinine and
    // an actual body weight. It is not a dose, a target, or a substitute for a pharmacist's judgement.
    limitations: ['adult-only', 'actual-body-weight', 'single-dated-creatinine', 'stable-renal-function'],
    details: {
      formula: 'cockcroft-gault', age, sex, weightKg: weight, creatinineUmol: creatinine, collectedOn: date,
    },
  };
}

// Framingham age bands, points and risk tables. This is a transcription of the published Framingham
// 10-year CHD points table; it has NOT been independently validated against a primary source in this
// repository and no qualified clinical reviewer has signed it. It is therefore never emitted as a
// percentage by default: the pharmacist must explicitly acknowledge the transcribed model for the
// case, and the label always names the model, its horizon and its limits.
export const FRS_MODEL = Object.freeze({
  id: 'framingham-10y-chd-points',
  name: 'Framingham 10-year CHD risk (points table)',
  horizonYears: 10,
  verified: false,
  limitations: [
    'transcribed-not-independently-validated',
    'chd-endpoint-not-total-cvd',
    'age-20-79-only',
    'untreated-or-treated-sbp-required',
    'not-a-treatment-decision',
  ],
});
const FRS_AGE_BANDS = [[20, 34], [35, 39], [40, 44], [45, 49], [50, 54], [55, 59], [60, 64], [65, 69], [70, 74], [75, 79]];
const FRS_AGE_POINTS_MALE = [-9, -4, 0, 3, 6, 8, 10, 11, 12, 13];
const FRS_AGE_POINTS_FEMALE = [-7, -3, 0, 3, 6, 8, 10, 12, 14, 16];
const FRS_CHOL_POINTS_MALE = [
  [[0, 159, 0], [160, 199, 4], [200, 239, 7], [240, 279, 9], [280, 999, 11]],
  [[0, 159, 0], [160, 199, 3], [200, 239, 5], [240, 279, 6], [280, 999, 8]],
  [[0, 159, 0], [160, 199, 2], [200, 239, 3], [240, 279, 4], [280, 999, 5]],
  [[0, 159, 0], [160, 199, 1], [200, 239, 1], [240, 279, 2], [280, 999, 3]],
  [[0, 159, 0], [160, 199, 0], [200, 239, 0], [240, 279, 1], [280, 999, 1]],
];
const FRS_CHOL_POINTS_FEMALE = [
  [[0, 159, 0], [160, 199, 4], [200, 239, 8], [240, 279, 11], [280, 999, 13]],
  [[0, 159, 0], [160, 199, 3], [200, 239, 6], [240, 279, 8], [280, 999, 10]],
  [[0, 159, 0], [160, 199, 2], [200, 239, 4], [240, 279, 5], [280, 999, 7]],
  [[0, 159, 0], [160, 199, 1], [200, 239, 2], [240, 279, 3], [280, 999, 4]],
  [[0, 159, 0], [160, 199, 1], [200, 239, 1], [240, 279, 2], [280, 999, 2]],
];
const FRS_HDL_POINTS = [[60, 999, -1], [50, 59, 0], [40, 49, 1], [0, 39, 2]];
const FRS_SBP_POINTS = {
  male: {
    treated: [[0, 119, 0], [120, 129, 1], [130, 139, 2], [140, 159, 2], [160, 999, 3]],
    untreated: [[0, 119, 0], [120, 129, 0], [130, 139, 1], [140, 159, 1], [160, 999, 2]],
  },
  female: {
    treated: [[0, 119, 0], [120, 129, 3], [130, 139, 4], [140, 159, 5], [160, 999, 6]],
    untreated: [[0, 119, 0], [120, 129, 1], [130, 139, 2], [140, 159, 3], [160, 999, 4]],
  },
};
const FRS_SMOKER_POINTS = {
  male: [8, 8, 5, 5, 3, 3, 1, 1, 1, 1],
  female: [9, 9, 7, 7, 4, 4, 2, 2, 1, 1],
};
const FRS_RISK_MALE = [[0, 1], [4, 1], [5, 2], [6, 2], [7, 3], [8, 4], [9, 5], [10, 6], [11, 8], [12, 10], [13, 12], [14, 16], [15, 20], [16, 25], [17, 30]];
const FRS_RISK_FEMALE = [[8, 1], [12, 1], [13, 2], [14, 2], [15, 3], [16, 4], [17, 5], [18, 6], [19, 8], [20, 11], [21, 14], [22, 17], [23, 22], [24, 27], [25, 30]];

const bandIndex = (index) => (index <= 1 ? 0 : index <= 3 ? 1 : index <= 5 ? 2 : index <= 7 ? 3 : 4);
// Returns null on a gap instead of silently scoring zero: a missing table interval must make the
// estimate unavailable, never look like a low-risk result.
const pointsForRange = (value, ranges) => ranges.find(([min, max]) => value >= min && value <= max)?.[2] ?? null;

export function frsCategory(score) {
  if (!isNumber(score)) return null;
  return score >= 20 ? 'high' : score >= 10 ? 'intermediate' : 'low';
}

/**
 * Framingham 10-year cardiovascular risk (%). Total cholesterol and HDL are mmol/L and converted to
 * mg/dL with the table's own factor (38.67). Every used value must be dated: an undated result is
 * refused rather than assumed current.
 */
export function calculateFrs({
  age, sex, cholTotalMmol, hdlMmol, ldlMmol = null, sbp, smoker, treatedHta,
  cholDate, hdlDate, bpDate, modelAcknowledged = false,
} = {}) {
  const missing = [];
  // The transcribed table is not a validated local model. Without an explicit staff acknowledgement
  // the only safe output is "unavailable" with its reason, never a percentage.
  if (modelAcknowledged !== true) {
    return { score: null, category: null, points: null, missing: ['model-not-acknowledged'], model: FRS_MODEL };
  }
  const index = Number.isInteger(age) ? FRS_AGE_BANDS.findIndex(([low, high]) => age >= low && age <= high) : -1;
  if (index < 0) missing.push('age-out-of-band');
  if (sex !== 'female' && sex !== 'male') missing.push('sex-required');
  const chol = Number(cholTotalMmol);
  if (!isNumber(chol) || chol < 1 || chol > 20) missing.push('cholesterol-invalid');
  const hdl = Number(hdlMmol);
  if (!isNumber(hdl) || hdl < 0.1 || hdl > 5) missing.push('hdl-invalid');
  const systolic = Number(sbp);
  if (!isNumber(systolic) || systolic < 60 || systolic > 260) missing.push('sbp-invalid');
  if (typeof smoker !== 'boolean') missing.push('smoking-required');
  if (typeof treatedHta !== 'boolean') missing.push('hta-treatment-required');
  const cholDay = asDateOnly(cholDate);
  if (!cholDay) missing.push('cholesterol-date-required');
  const hdlDay = asDateOnly(hdlDate);
  if (!hdlDay) missing.push('hdl-date-required');
  const bpDay = asDateOnly(bpDate);
  if (!bpDay) missing.push('bp-date-required');
  if (missing.length) {
    return { score: null, category: null, points: null, missing, model: FRS_MODEL };
  }

  // The table's intervals are integer mg/dL bands. Rounding the converted values is part of the
  // lookup contract: 6.2 mmol/L is 239.75 mg/dL and belongs to the 240–279 band, not to a gap
  // between 239 and 240 where a raw comparison would score zero points.
  const cholMg = Math.round(chol * 38.67);
  const hdlMg = Math.round(hdl * 38.67);
  const sbpMg = Math.round(systolic);
  const male = sex === 'male';
  const band = bandIndex(index);
  const cholPoints = pointsForRange(cholMg, (male ? FRS_CHOL_POINTS_MALE : FRS_CHOL_POINTS_FEMALE)[band]);
  const hdlPoints = pointsForRange(hdlMg, FRS_HDL_POINTS);
  const sbpPoints = pointsForRange(sbpMg, FRS_SBP_POINTS[sex][treatedHta ? 'treated' : 'untreated']);
  if (cholPoints === null || hdlPoints === null || sbpPoints === null) {
    return { score: null, category: null, points: null, missing: ['table-gap'], model: FRS_MODEL };
  }
  let points = (male ? FRS_AGE_POINTS_MALE : FRS_AGE_POINTS_FEMALE)[index];
  points += cholPoints;
  points += hdlPoints;
  points += sbpPoints;
  if (smoker) points += FRS_SMOKER_POINTS[sex][index];

  const table = male ? FRS_RISK_MALE : FRS_RISK_FEMALE;
  let score = points < table[0][0] ? 1 : 30;
  for (const [threshold, risk] of table) if (points >= threshold) score = risk;
  const ldl = Number(ldlMmol);
  return {
    score,
    category: frsCategory(score),
    points,
    missing: [],
    model: FRS_MODEL,
    details: {
      age, sex, ageBand: index, points, cholTotalMmol: chol, hdlMmol: hdl,
      ldlMmol: isNumber(ldl) && ldl > 0 ? ldl : null,
      cholMg, hdlMg, sbp: sbpMg, smoker, treatedHta,
      cholDate: cholDay, hdlDate: hdlDay, bpDate: bpDay, table: 'framingham-10y',
    },
  };
}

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
