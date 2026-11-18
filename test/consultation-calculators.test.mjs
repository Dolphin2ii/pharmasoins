// Clinical arithmetic for the staff workspace. The formulas are transcribed from the reference
// tables the pharmacy already uses; these tests pin the exact numbers, the units and every refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAB_PANELS, buildConsultationPreview, buildStructuredCopy, calculateAge, calculateClCr, calculateFrs,
  computeCaseMetrics, frsCategory,
} from '../clinical/consultation/calculators.mjs';
import { PRIVATE_FIELDS } from '../clinical/consultation/schema.mjs';

const NOW = new Date('2026-11-17T12:00:00.000Z');

test('the eight laboratory panels carry codes, both labels, exact units and reference bounds', () => {
  assert.deepEqual(LAB_PANELS.map((panel) => panel.id),
    ['fsc', 'lipidique', 'ferrique', 'renal', 'diabete', 'hepatique', 'thyroide', 'autres']);
  const creatinine = LAB_PANELS.find((panel) => panel.id === 'renal').labs.find((entry) => entry.id === 'creatinine');
  assert.equal(creatinine.unit, 'umol/L');
  assert.equal(creatinine.low, 45);
  assert.equal(creatinine.high, 105);
  assert.equal(creatinine.label.fr, 'Créatinine');
  assert.equal(creatinine.label.en, 'Creatinine');
  const chol = LAB_PANELS.find((panel) => panel.id === 'lipidique').labs.find((entry) => entry.id === 'chol_total');
  assert.deepEqual(chol, { id: 'chol_total', label: { fr: 'Chol', en: 'Total chol' }, unit: 'mmol/L', low: null, high: 5.2 });
  for (const panel of LAB_PANELS) {
    assert.equal(typeof panel.label.fr, 'string');
    assert.equal(typeof panel.label.en, 'string');
    assert.ok(panel.labs.length > 0, panel.id);
    for (const entry of panel.labs) {
      assert.equal(typeof entry.unit, 'string', `${panel.id}/${entry.id} unit`);
      assert.ok(entry.low === null || Number.isFinite(entry.low), `${panel.id}/${entry.id} low`);
      assert.ok(entry.high === null || Number.isFinite(entry.high), `${panel.id}/${entry.id} high`);
    }
  }
  // Every analyte code is unique across the eight panels.
  const codes = LAB_PANELS.flatMap((panel) => panel.labs.map((entry) => entry.id));
  assert.equal(new Set(codes).size, codes.length);
});

test('age comes from an exact date of birth only; a RAMQ prefix is never used', () => {
  assert.equal(calculateAge('1960-05-05', NOW), 66);
  assert.equal(calculateAge('1960-11-17', NOW), 66, 'the birthday is today');
  assert.equal(calculateAge('1960-11-18', NOW), 65, 'the birthday is tomorrow');
  assert.equal(calculateAge('2020-02-31', NOW), null, 'an impossible date is refused');
  assert.equal(calculateAge(null, NOW), null);
  assert.equal(calculateAge('', NOW), null);

  // The RAMQ prefix alone cannot decide a century (1926 and 2026 share "26"), so the metric stays
  // unavailable even when a complete RAMQ is present. This is the regression that used to guess it.
  const ramqOnly = computeCaseMetrics({
    consultation: { privateAnswers: { ramq: 'COTE6005051234', sex: 'male', weightKg: 80 }, publicAnswers: {} },
    labs: [{ analyte: 'Créatinine', value: '100', unit: 'µmol/L', collectedOn: '2026-11-10', availability: 'available' }],
    now: NOW,
  });
  assert.equal(ramqOnly.age, null);
  assert.equal(ramqOnly.clcr.value, null, 'no age means no creatinine clearance');
  assert.ok(ramqOnly.clcr.missing.includes('age-invalid'));
  const withDob = computeCaseMetrics({
    consultation: {
      privateAnswers: { dateOfBirth: '1960-05-05', ramq: 'COTE6005051234', sex: 'male', weightKg: 80 },
      publicAnswers: {},
    },
    labs: [{ analyte: 'Créatinine', value: '100', unit: 'µmol/L', collectedOn: '2026-11-10', availability: 'available' }],
    now: NOW,
  });
  assert.equal(withDob.age, 66);
  assert.equal(withDob.clcr.value, 73);
});

test('Cockcroft-Gault is computed exactly, rounded, unit-bound and bounded', () => {
  const male = calculateClCr({ age: 60, sex: 'male', weightKg: 80, creatinineUmol: 100, collectedOn: '2026-11-10' });
  assert.equal(male.value, 79); // ((140-60)*80)/(0.814*100) = 78.6
  assert.equal(male.unit, 'mL/min');
  assert.deepEqual(male.details, {
    formula: 'cockcroft-gault', age: 60, sex: 'male', weightKg: 80,
    creatinineUmol: 100, collectedOn: '2026-11-10',
  });
  const female = calculateClCr({
    age: 60, sex: 'female', weightKg: 80, creatinineUmol: 100, collectedOn: '2026-11-10',
  });
  assert.equal(female.value, 67); // the 0.85 factor
  // The unit is accepted in any case and with either micro sign.
  for (const unit of ['umol/L', 'UMOL/l', 'µmol/l', 'μmol/L']) {
    assert.equal(calculateClCr({
      age: 60, sex: 'male', weightKg: 80, creatinineUmol: 100, creatinineUnit: unit, collectedOn: '2026-11-10',
    }).value, 79, unit);
  }
  // mg/dL is a different number: it must be converted by the caller, never silently reinterpreted.
  assert.equal(calculateClCr({
    age: 60, sex: 'male', weightKg: 80, creatinineUmol: 1.1, creatinineUnit: 'mg/dL', collectedOn: '2026-11-10',
  }).value, null);
  assert.deepEqual(
    calculateClCr({
      age: 60, sex: 'male', weightKg: 80, creatinineUmol: 1.1, creatinineUnit: 'mg/dL', collectedOn: '2026-11-10',
    }).missing,
    ['creatinine-invalid', 'creatinine-unit-unsupported'],
  );
  // An undated creatinine is refused: no clearance from a value of unknown age.
  const undated = calculateClCr({ age: 60, sex: 'male', weightKg: 80, creatinineUmol: 100 });
  assert.equal(undated.value, null);
  assert.deepEqual(undated.missing, ['creatinine-date-required']);
  // Plausible ranges refuse, they never clamp.
  assert.equal(calculateClCr({ age: 60, sex: 'male', weightKg: 19, creatinineUmol: 100, collectedOn: '2026-11-10' }).value, null);
  assert.equal(calculateClCr({ age: 60, sex: 'male', weightKg: 351, creatinineUmol: 100, collectedOn: '2026-11-10' }).value, null);
  assert.equal(calculateClCr({ age: 17, sex: 'male', weightKg: 80, creatinineUmol: 100, collectedOn: '2026-11-10' }).value, null);
  assert.equal(calculateClCr({ age: 60, sex: 'other', weightKg: 80, creatinineUmol: 100, collectedOn: '2026-11-10' }).value, null);
  assert.equal(calculateClCr({ age: 60, sex: 'male', weightKg: 80, creatinineUmol: 3001, collectedOn: '2026-11-10' }).value, null);
  assert.equal(calculateClCr({ age: 60, sex: 'male', weightKg: 80, creatinineUmol: NaN, collectedOn: '2026-11-10' }).value, null);
  assert.equal(calculateClCr({ age: 60, sex: 'male', weightKg: 80, creatinineUmol: Infinity, collectedOn: '2026-11-10' }).value, null);
  // The limitations travel with the number so the UI can state what it is not.
  assert.ok(male.limitations.includes('actual-body-weight'));
  assert.deepEqual(calculateClCr({}), {
    value: null, unit: 'mL/min',
    missing: ['age-invalid', 'sex-required', 'weight-invalid', 'creatinine-invalid', 'creatinine-date-required'],
  });
});

const FRS_BASE = {
  cholDate: '2026-01-01', hdlDate: '2026-01-01', bpDate: '2026-01-01', modelAcknowledged: true,
};

test('Framingham stays unavailable until the transcribed model is explicitly acknowledged', () => {
  const inputs = {
    ...FRS_BASE, modelAcknowledged: false, age: 55, sex: 'male', cholTotalMmol: 6, hdlMmol: 1.2,
    sbp: 130, smoker: true, treatedHta: false,
  };
  const refused = calculateFrs(inputs);
  assert.equal(refused.score, null);
  assert.equal(refused.points, null);
  assert.deepEqual(refused.missing, ['model-not-acknowledged']);
  assert.equal(refused.model.id, 'framingham-10y-chd-points');
  assert.equal(refused.model.horizonYears, 10);
  assert.equal(refused.model.verified, false);
  assert.ok(refused.model.limitations.includes('transcribed-not-independently-validated'));
});

test('Framingham 10-year risk matches the reference table for men and women', () => {
  const male = calculateFrs({
    ...FRS_BASE, age: 55, sex: 'male', cholTotalMmol: 6, hdlMmol: 1.2, sbp: 130,
    smoker: true, treatedHta: false,
  });
  assert.equal(male.points, 16);
  assert.equal(male.score, 25);
  assert.equal(male.category, 'high');
  assert.deepEqual(male.missing, []);

  const female = calculateFrs({
    ...FRS_BASE, age: 65, sex: 'female', cholTotalMmol: 5, hdlMmol: 1.6, sbp: 140,
    smoker: false, treatedHta: true,
  });
  assert.equal(female.points, 17);
  assert.equal(female.score, 5);
  assert.equal(female.category, 'low');

  // Untreated hypertension scores lower than treated at the same pressure.
  const untreated = calculateFrs({
    ...FRS_BASE, age: 45, sex: 'male', cholTotalMmol: 4.5, hdlMmol: 1.3, sbp: 145,
    smoker: false, treatedHta: false,
  });
  const treated = calculateFrs({
    ...FRS_BASE, age: 45, sex: 'male', cholTotalMmol: 4.5, hdlMmol: 1.3, sbp: 145,
    smoker: false, treatedHta: true,
  });
  assert.ok(treated.points > untreated.points);

  // Smoking adds points inside the same age band.
  const smoker = calculateFrs({
    ...FRS_BASE, age: 45, sex: 'male', cholTotalMmol: 4.5, hdlMmol: 1.3, sbp: 120,
    smoker: true, treatedHta: false,
  });
  const nonSmoker = calculateFrs({
    ...FRS_BASE, age: 45, sex: 'male', cholTotalMmol: 4.5, hdlMmol: 1.3, sbp: 120,
    smoker: false, treatedHta: false,
  });
  assert.equal(smoker.points - nonSmoker.points, 5, 'the 45–49 male smoker band adds five points');

  // The age bands are the table's own bands, including both edges of a band.
  assert.equal(calculateFrs({
    ...FRS_BASE, age: 34, sex: 'male', cholTotalMmol: 4, hdlMmol: 1.2, sbp: 120, smoker: false, treatedHta: false,
  }).details.ageBand, 0);
  assert.equal(calculateFrs({
    ...FRS_BASE, age: 35, sex: 'male', cholTotalMmol: 4, hdlMmol: 1.2, sbp: 120, smoker: false, treatedHta: false,
  }).details.ageBand, 1);
});

test('Framingham refuses an out-of-band age, a raw value without its date and an unknown category', () => {
  const incomplete = calculateFrs({ age: 80, sex: 'male', modelAcknowledged: true });
  assert.equal(incomplete.score, null);
  assert.ok(incomplete.missing.includes('age-out-of-band'));
  assert.ok(incomplete.missing.includes('cholesterol-date-required'));
  const undated = calculateFrs({
    age: 55, sex: 'male', cholTotalMmol: 6, hdlMmol: 1.2, sbp: 130, smoker: true, treatedHta: false,
    modelAcknowledged: true,
  });
  assert.equal(undated.score, null);
  assert.ok(undated.missing.includes('cholesterol-date-required'));
  const noSmoking = calculateFrs({
    ...FRS_BASE, age: 55, sex: 'male', cholTotalMmol: 6, hdlMmol: 1.2, sbp: 130, treatedHta: false,
  });
  assert.equal(noSmoking.score, null);
  assert.deepEqual(noSmoking.missing, ['smoking-required']);
  assert.equal(frsCategory(9), 'low');
  assert.equal(frsCategory(10), 'intermediate');
  assert.equal(frsCategory(19), 'intermediate');
  assert.equal(frsCategory(20), 'high');
  assert.equal(frsCategory(null), null);
});

test('case metrics read only stored rows and never invent a value', () => {
  const consultation = {
    id: '3f1c2b4a-1111-4222-8333-444455556666',
    kind: 'consultation', channel: 'counter', locale: 'fr',
    publicAnswers: { reason: 'Motif fictif' },
    privateAnswers: { fullName: 'Patient Fictif', dateOfBirth: '1960-05-05', sex: 'male', weightKg: 80 },
    clinicalMeta: { conditions: ['HTA'], bpTreatmentStatus: 'yes', smoker: false },
  };
  const labs = [
    { analyte: 'Créatinine', value: '100', unit: 'µmol/L', collectedOn: '2026-11-10', availability: 'available' },
    { analyte: 'Chol', value: '5.2', unit: 'mmol/L', collectedOn: '2026-11-09', availability: 'available' },
    { analyte: 'HDL', value: '1.3', unit: 'mmol/L', collectedOn: '2026-11-09', availability: 'available' },
    { analyte: 'DFGe', value: '72', unit: 'mL/min/1.73m2', collectedOn: '2026-11-10', availability: 'available' },
  ];
  const vitals = [
    { kind: 'blood-pressure', measuredOn: '2026-11-11', sbp: 138, dbp: 86, pulse: 74, note: 'domicile' },
    { kind: 'glycemia', measuredOn: '2026-11-12', glycemia: 6.1 },
  ];
  const metrics = computeCaseMetrics({ consultation, vitals, labs, clinicalMeta: consultation.clinicalMeta, now: NOW });
  assert.equal(metrics.age, 66);
  assert.equal(metrics.sex, 'male');
  assert.equal(metrics.weightKg, 80);
  assert.equal(metrics.clcr.value, 73); // ((140-66)*80)/(0.814*100) = 72.7, rounded
  assert.deepEqual(metrics.dfge, { value: 72, unit: 'mL/min/1.73m2', collectedOn: '2026-11-10' });
  // The transcribed Framingham table is refused until acknowledged, even with complete inputs.
  assert.equal(metrics.frs.score, null);
  assert.deepEqual(metrics.frs.missing, ['model-not-acknowledged']);

  const acknowledged = computeCaseMetrics({
    consultation, vitals, labs,
    clinicalMeta: { conditions: ['HTA'], bpTreatmentStatus: 'yes', smoker: false, frsModelAcknowledged: true },
    now: NOW,
  });
  assert.equal(acknowledged.frs.score !== null, true);
  assert.equal(acknowledged.frs.details.treatedHta, true, 'the explicit treatment field marks treated hypertension');
  assert.equal(acknowledged.frs.details.sbp, 138);

  // A diagnosis of hypertension in the condition list is not a treatment statement: without the
  // explicit field the treated/untreated column would be a guess, so the risk stays unavailable.
  const diagnosisOnly = computeCaseMetrics({
    consultation, vitals, labs,
    clinicalMeta: { conditions: ['HTA'], smoker: false, frsModelAcknowledged: true },
    now: NOW,
  });
  assert.equal(diagnosisOnly.frs.score, null);
  assert.ok(diagnosisOnly.frs.missing.includes('hta-treatment-required'));

  // A glycemia vital is never read as a blood pressure.
  const noBp = computeCaseMetrics({
    consultation, vitals: [vitals[1]], labs,
    clinicalMeta: { conditions: [], bpTreatmentStatus: 'no', smoker: false, frsModelAcknowledged: true },
    now: NOW,
  });
  assert.equal(noBp.frs.score, null);
  assert.ok(noBp.frs.missing.includes('sbp-invalid'));

  // No creatinine row: no clearance, with the reason kept.
  const noCr = computeCaseMetrics({ consultation, vitals, labs: [], clinicalMeta: {}, now: NOW });
  assert.equal(noCr.clcr.value, null);
  assert.equal(noCr.dfge.value, null);
});

const PREVIEW_CASE = {
  id: '3f1c2b4a-1111-4222-8333-444455556667',
  kind: 'consultation', channel: 'counter', locale: 'fr',
  updatedAt: '2026-11-17T12:00:00.000Z',
  publicAnswers: { reason: 'Démangeaisons fictives', onset: 'Depuis deux jours' },
  privateAnswers: {
    fullName: 'Amélie Côté Fictive', dateOfBirth: '1960-05-05', ramq: 'COTE60505123',
    phone: '514 555 0199', phoneAlt: '438 555 0111', address: '12 rue Fictive, Laval',
    emergencyContact: 'Jean Fictif 514 555 0177', physician: 'Dr Fictif', sex: 'female',
    weightKg: 70, allergies: 'Pénicilline fictive',
  },
  clinicalMeta: {
    conditions: ['HTA'], meds: 'Médicament fictif 10 mg', interpretation: 'Révision fictive',
    techInitials: 'AB', pharmInitials: 'CD', techComplete: true, pharmComplete: false,
    bpTreatmentStatus: 'yes',
  },
  consent: {
    collection: true, recordRetention: true, deidentifiedAiHelp: false,
    consentedAt: '2026-11-17T11:00:00.000Z', channel: 'counter',
  },
  finalComment: 'Note finale fictive de Amélie Côté Fictive.',
};

test('the complete preview carries identity and clinical content; the de-identified one leaks nothing', () => {
  const vitals = [
    { kind: 'blood-pressure', measuredOn: '2026-11-11', sbp: 128, dbp: 82, pulse: 70, note: 'domicile' },
    { kind: 'glycemia', measuredOn: '2026-11-12', glycemia: 6.1 },
  ];
  const labs = [
    { analyte: 'Créatinine', value: '90', unit: 'µmol/L', collectedOn: '2026-11-10', availability: 'available', referenceRange: '45–105' },
    { analyte: 'HbA1c', value: '6.4', unit: '%', collectedOn: '2026-11-10', availability: 'available' },
    { analyte: 'LDL', value: null, unit: 'mmol/L', collectedOn: null, availability: 'not-available' },
  ];
  const complete = buildConsultationPreview({ consultation: PREVIEW_CASE, vitals, labs, locale: 'fr' });
  for (const value of [
    'Amélie Côté Fictive', '1960-05-05', 'COTE60505123', '514 555 0199', '12 rue Fictive',
    'Jean Fictif', 'Dr Fictif', 'Pénicilline fictive', 'Démangeaisons fictives',
    'HTA', 'Médicament fictif 10 mg', 'Révision fictive',
  ]) {
    assert.equal(complete.includes(value), true, value);
  }
  assert.match(complete, /ClCr \(Cockcroft-Gault\)/);
  assert.match(complete, /FRS 10 ans/);
  assert.match(complete, /TA 128\/82 \(70\/min\) mmHg/);
  assert.match(complete, /Créatinine 90/);
  assert.match(complete, /Non disponible/);
  assert.match(complete, /Consentement: collecte; conservation du dossier — le 2026-11-17T11:00:00.000Z/);

  // The AI-facing copy is a structural whitelist: codes only, and no free text at all.
  const structured = buildStructuredCopy({ consultation: PREVIEW_CASE, vitals, labs });
  for (const [field, definition] of Object.entries(PRIVATE_FIELDS)) {
    const value = PREVIEW_CASE.privateAnswers[field];
    if (value === undefined || definition.kind === 'enum') continue;
    assert.equal(structured.includes(String(value)), false, `${field} value`);
  }
  for (const marker of [
    'Amélie', 'Côté', 'COTE60505123', '1960-05-05', '514', '438', 'Fictive, Laval',
    'Jean Fictif', 'Dr Fictif', 'Pénicilline', 'pharmacie-test-synthetique',
    'Démangeaisons', 'Depuis deux jours', 'Médicament fictif', 'Révision fictive',
  ]) {
    assert.equal(structured.includes(marker), false, marker);
  }
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(structured), false, 'no clinical dates');
  // Every line is a code line; no free prose line can hide a name or a note.
  const lines = structured.split('\n').slice(1);
  assert.equal(lines.every((line) => /^(kind|channel|answer|lab|vital)\./.test(line) || line.startsWith('kind=')
    || line.startsWith('channel=')), true, structured);
  // It still carries the shape the assistant may reason about: enum codes, analyte availability, vitals.
  assert.match(structured, /lab\.creatinine=available/);
  assert.match(structured, /vital\.blood-pressure=recorded/);
  assert.match(structured, /aucun nom, note, pièce jointe, texte libre ni date/);
  // A free-text reason never appears, even though the case stores one.
  assert.equal(structured.includes('answer.reason='), false);
  const coded = buildStructuredCopy({
    consultation: { ...PREVIEW_CASE, publicAnswers: { reason: 'Nom Fictif', course: 'progressive', intensity: 6 } },
  });
  assert.match(coded, /answer\.course=progressive/);
  assert.match(coded, /answer\.intensity=6/);
  assert.equal(coded.includes('answer.reason='), false);
  assert.equal(coded.includes('Nom Fictif'), false);
});

test('the preview renders in English on request and tolerates a case with no rows', () => {
  const english = buildConsultationPreview({
    consultation: { ...PREVIEW_CASE, locale: 'en' }, locale: 'en',
  });
  assert.match(english, /VITAL SIGNS/);
  assert.match(english, /Not available/);
  const empty = buildConsultationPreview({ consultation: null });
  assert.equal(typeof empty, 'string');
  assert.ok(empty.length > 0);
});

test('decimal converted values round into the table bands instead of falling into a gap', () => {
  const base = {
    ...FRS_BASE, age: 55, sex: 'male', sbp: 120, smoker: false, treatedHta: false,
  };
  // 239.75 mg/dL used to miss both [200,239] and [240,279] and score zero points.
  const edge = calculateFrs({ ...base, cholTotalMmol: 6.2, hdlMmol: 1.6 });
  assert.equal(edge.details.cholMg, 240);
  assert.equal(edge.points, 8 + 4 + (-1) + 0, 'age band 5 male (8) + 240–279 chol (4) + HDL ≥60 (-1)');
  // Both sides of each boundary stay inside a band and differ by that band's points.
  // Age 55 male is points-band 2, whose total-cholesterol intervals contribute 0/2/3/4/5.
  const pairs = [
    [4.11, 4.14, 0, 2], [5.15, 5.18, 2, 3], [6.18, 6.2, 3, 4], [7.22, 7.25, 4, 5],
  ];
  for (const [low, high, lowPoints, highPoints] of pairs) {
    const a = calculateFrs({ ...base, cholTotalMmol: low, hdlMmol: 1.6 });
    const b = calculateFrs({ ...base, cholTotalMmol: high, hdlMmol: 1.6 });
    assert.equal(a.missing.length, 0, `${low} mmol/L has no table gap`);
    assert.equal(b.missing.length, 0, `${high} mmol/L has no table gap`);
    assert.equal(a.points, 8 + lowPoints - 1, `${low} mmol/L chol points`);
    assert.equal(b.points, 8 + highPoints - 1, `${high} mmol/L chol points`);
  }
  // HDL boundaries (39/40, 49/50, 59/60 mg/dL) are crossed by rounding, not skipped.
  for (const [mmol, points] of [[1.03, 1], [1.28, 1], [1.29, 0], [1.54, -1], [1.56, -1]]) {
    const hdl = calculateFrs({ ...base, cholTotalMmol: 5, hdlMmol: mmol });
    assert.equal(hdl.missing.length, 0, `${mmol} mmol/L HDL has no gap`);
    assert.equal(hdl.points, 8 + 2 + points, `${mmol} mmol/L HDL points`);
  }
  // A fractional blood pressure rounds the same way instead of missing a band.
  const sbp = calculateFrs({ ...base, cholTotalMmol: 5, hdlMmol: 1.6, sbp: 129.6 });
  assert.equal(sbp.details.sbp, 130);
  assert.equal(sbp.points, 8 + 2 - 1 + 1, '130–139 untreated SBP scores 1');

  // Sweeps: total cholesterol can never lower the points as it rises, HDL can never raise them as it
  // rises, and no value in the valid range ever produces a table gap.
  let previous = -Infinity;
  for (let chol = 3.0; chol <= 9.0001; chol += 0.01) {
    const value = calculateFrs({ ...base, cholTotalMmol: Number(chol.toFixed(2)), hdlMmol: 1.6 });
    assert.equal(value.missing.length, 0, `chol ${chol.toFixed(2)}`);
    assert.ok(value.points >= previous, `chol points dip at ${chol.toFixed(2)} (${previous} → ${value.points})`);
    previous = value.points;
  }
  let hdlPrevious = Infinity;
  for (let hdl = 0.5; hdl <= 2.5001; hdl += 0.01) {
    const value = calculateFrs({ ...base, cholTotalMmol: 5, hdlMmol: Number(hdl.toFixed(2)) });
    assert.equal(value.missing.length, 0, `HDL ${hdl.toFixed(2)}`);
    assert.ok(value.points <= hdlPrevious, `HDL points rise at ${hdl.toFixed(2)} (${hdlPrevious} → ${value.points})`);
    hdlPrevious = value.points;
  }
});
