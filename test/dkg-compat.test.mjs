import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  AUTOMATED_LABEL, HUMAN_LABEL, KA_BASE, PHARMAGENT_CONTEXT, projectConsultationJsonLd,
} from '../clinical/consultation/dkg-compat.mjs';
import { PRIVATE_FIELDS } from '../clinical/consultation/schema.mjs';

const contextFile = new URL('../kg/schema/pharmagent.context.jsonld', import.meta.url);
const schemaFile = new URL('../kg/schema/pharmagent.schema.json', import.meta.url);

function localCase(overrides = {}) {
  return {
    id: '11111111-2222-4333-8444-555555555555',
    kind: 'new-rx',
    status: 'submitted',
    locale: 'fr',
    formVersion: 'new-rx-v1',
    revision: 3,
    redFlags: ['chest-pain'],
    answeredQuestionCodes: ['reason', 'medication'],
    submittedAt: '2026-11-17T12:00:00.000Z',
    updatedAt: '2026-11-17T12:00:00.000Z',
    ...overrides,
  };
}

const PRIVATE_VALUES = Object.entries(PRIVATE_FIELDS).map(([key], index) => `PII-${key}-${index}`);

test('the projection refuses unless the deployment opted in explicitly', () => {
  assert.deepEqual(projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'pharmacie-demo' }),
    { ok: false, code: 'opt-in-required' });
  assert.equal(projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: 'true' }).ok, false);
  assert.equal(projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: false }).ok, false);
  // Nothing in the module can reach a network or a file: the only exports are pure helpers.
  const source = fs.readFileSync(new URL('../clinical/consultation/dkg-compat.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /fetch\(|node:http|node:net|node:fs/);
});

test('the projected graph satisfies the published pharmagent JSON-LD contract', () => {
  const schema = JSON.parse(fs.readFileSync(schemaFile, 'utf8'));
  const result = projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: true });
  assert.equal(result.ok, true, JSON.stringify(result));
  const document = result.document;

  assert.equal(typeof document['@context'], 'object');
  assert.ok(Array.isArray(document['@graph']) && document['@graph'].length >= 1);
  for (const key of Object.keys(document['@context'])) {
    assert.ok(schema.properties['@context'].type.includes('object'));
    assert.ok(key in document['@context']);
  }
  const entity = document['@graph'][0];
  for (const required of schema.$defs.entity.required) assert.ok(required in entity, required);
  assert.equal(typeof entity['@id'], 'string');
  assert.ok(entity['@id'].length >= schema.$defs.entity.properties['@id'].minLength);
  assert.ok(entity['@id'].startsWith(KA_BASE), 'stable @id uses the repository KA URI space');
  assert.ok(typeof entity['@type'] === 'string' || Array.isArray(entity['@type']));

  const published = JSON.parse(fs.readFileSync(contextFile, 'utf8'))['@context'];
  for (const [key, value] of Object.entries(PHARMAGENT_CONTEXT)) {
    assert.equal(published[key], value, `context term ${key} matches kg/schema/pharmagent.context.jsonld`);
  }

  const publication = schema.$defs.entity.properties.publicationStatus.enum;
  const verification = schema.$defs.entity.properties.humanVerification.enum;
  const publishStatus = schema.$defs.entity.properties.publishStatus.enum;
  assert.ok(publication.includes(entity.publicationStatus));
  assert.ok(verification.includes(entity.humanVerification));
  assert.ok(publishStatus.includes(entity.publishStatus));
  assert.equal(entity.publishStatus, 'local_only');
  assert.equal(entity.publicationStatus, AUTOMATED_LABEL);
  assert.equal(entity.humanVerification, 'not-human-verified');
  assert.equal(entity.needsHumanReview, true);
  assert.equal(entity.reviewStatus, 'human_review');
  assert.deepEqual(entity['pharm:redFlagCodes'], ['chest-pain']);
  assert.equal(entity['pharm:pharmacyId'], 'pharmacie-demo');
  assert.equal(entity['pharm:caseKind'], 'new-rx');
});

test('a verified human review is labelled as such without exporting the reviewer', () => {
  const result = projectConsultationJsonLd({
    consultation: localCase({ status: 'completed', completedAt: '2026-11-17T14:00:00.000Z' }),
    pharmacyId: 'pharmacie-demo',
    optIn: true,
    reviews: [{ id: 'r1', reviewer: 'synthetique.pharmacien', createdAt: '2026-11-17T13:00:00.000Z' }],
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  const entity = result.document['@graph'][0];
  assert.equal(entity.publicationStatus, HUMAN_LABEL);
  assert.equal(entity.humanVerification, 'human-verified');
  assert.equal(entity.needsHumanReview, false);
  assert.equal(entity.reviewStatus, 'reviewed');
  assert.equal(JSON.stringify(result.document).includes('synthetique.pharmacien'), false);
  // A superseded review is not a current human attestation.
  const stale = projectConsultationJsonLd({
    consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: true,
    reviews: [{ createdAt: '2026-11-17T13:00:00.000Z', supersededAt: '2026-11-17T13:30:00.000Z' }],
  });
  assert.equal(stale.document['@graph'][0].humanVerification, 'not-human-verified');
});

test('zero PII: private-layer keys and free-text containers are refused or absent', () => {
  const withPrivate = { ...localCase(), privateAnswers: { fullName: PRIVATE_VALUES[0] } };
  assert.equal(projectConsultationJsonLd({ consultation: withPrivate, pharmacyId: 'pharmacie-demo', optIn: true }).code,
    'private-field-refused');
  for (const key of Object.keys(PRIVATE_FIELDS)) {
    assert.equal(projectConsultationJsonLd({
      consultation: { ...localCase(), [key]: 'PII' }, pharmacyId: 'pharmacie-demo', optIn: true,
    }).code, 'private-field-refused', key);
  }

  // Even when the caller passes the full case object, only whitelisted structure is serialized.
  const consultation = localCase({
    publicAnswers: { reason: 'Motif fictif identifiant' },
    privateAnswers: Object.fromEntries(Object.keys(PRIVATE_FIELDS).map((key, index) => [key, PRIVATE_VALUES[index]])),
    transcript: [{ text: 'Transcription fictive identifiante' }],
    notes: [{ body: 'Note interne identifiante' }],
    finalComment: 'Commentaire final identifiant',
  });
  delete consultation.privateAnswers;
  delete consultation.transcript;
  delete consultation.notes;
  delete consultation.finalComment;
  delete consultation.publicAnswers;
  const result = projectConsultationJsonLd({ consultation, pharmacyId: 'pharmacie-demo', optIn: true });
  const serialized = JSON.stringify(result.document);
  for (const value of PRIVATE_VALUES) assert.equal(serialized.includes(value), false, value);
  for (const marker of ['Motif fictif identifiant', 'Transcription fictive identifiante', 'Note interne identifiante',
    'Commentaire final identifiant', 'fullName', 'ramq', 'dateOfBirth', 'phone', 'address']) {
    assert.equal(serialized.includes(marker), false, marker);
  }
});

test('the projection is deterministic and refuses a malformed or unknown case', () => {
  const first = projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: true });
  const second = projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: true });
  assert.deepEqual(first, second);
  assert.equal(projectConsultationJsonLd({ pharmacyId: 'pharmacie-demo', optIn: true }).code, 'consultation-required');
  assert.equal(projectConsultationJsonLd({ consultation: localCase({ id: 'x' }), pharmacyId: 'pharmacie-demo', optIn: true }).code, 'invalid-case-id');
  assert.equal(projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'Pharmacy!', optIn: true }).code, 'invalid-pharmacy-id');
  assert.equal(projectConsultationJsonLd({ consultation: localCase({ status: 'archived' }), pharmacyId: 'pharmacie-demo', optIn: true }).code, 'invalid-status');
  assert.equal(projectConsultationJsonLd({ consultation: localCase({ kind: 'billing' }), pharmacyId: 'pharmacie-demo', optIn: true }).code, 'invalid-kind');
  assert.equal(projectConsultationJsonLd({ consultation: localCase({ locale: 'de' }), pharmacyId: 'pharmacie-demo', optIn: true }).code, 'invalid-locale');
  // Timestamps that are not exact UTC instants are omitted, never guessed.
  const noTimes = projectConsultationJsonLd({
    consultation: localCase({ submittedAt: '17 novembre 2026' }), pharmacyId: 'pharmacie-demo', optIn: true,
  });
  assert.equal('dcterms:created' in noTimes.document['@graph'][0], false);
});

test('optional clinical markers project presence and category only, never a raw value', () => {
  const markers = {
    hasVitals: true, clcrCalculated: true, frsCategory: 'intermediate',
    labAnalyteCodes: ['hdl', 'creatinine'],
  };
  const result = projectConsultationJsonLd({
    consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: true, clinicalMarkers: markers,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  const entity = result.document['@graph'][0];
  assert.equal(entity['pharm:hasVitals'], true);
  assert.equal(entity['pharm:clcrCalculated'], true);
  assert.equal(entity['pharm:frsCategory'], 'intermediate');
  assert.deepEqual(entity['pharm:labAnalyteCodes'], ['creatinine', 'hdl']);
  // An absent marker block adds no key at all.
  const plain = projectConsultationJsonLd({ consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: true });
  assert.equal(Object.keys(plain.document['@graph'][0]).some((key) => key.startsWith('pharm:lab')), false);
  // Without opt-in, the markers are never even considered.
  assert.equal(projectConsultationJsonLd({
    consultation: localCase(), pharmacyId: 'pharmacie-demo', clinicalMarkers: markers,
  }).code, 'opt-in-required');
});

test('clinical markers refuse an unknown key, a raw value, an unknown analyte and a bad category', () => {
  const project = (clinicalMarkers) => projectConsultationJsonLd({
    consultation: localCase(), pharmacyId: 'pharmacie-demo', optIn: true, clinicalMarkers,
  });
  // A raw value is not a marker: it is refused under whichever name a caller tries.
  for (const markers of [
    { creatinineValue: 95 }, { clcr: 72 }, { frsScore: 25 }, { fullName: 'PII' }, { notes: 'note' },
  ]) {
    assert.equal(project(markers).code, 'clinical-marker-refused', JSON.stringify(markers));
  }
  assert.equal(project({ hasVitals: 'yes' }).code, 'clinical-marker-refused');
  assert.equal(project({ frsCategory: 'very-high' }).code, 'clinical-marker-refused');
  assert.equal(project({ labAnalyteCodes: ['not-an-analyte'] }).code, 'clinical-marker-refused');
  assert.equal(project({ labAnalyteCodes: 'creatinine' }).code, 'clinical-marker-refused');
  assert.equal(project({ labAnalyteCodes: new Array(41).fill('hdl') }).code, 'clinical-marker-refused');
  assert.equal(project([]).code, 'clinical-marker-refused');
  assert.equal(project('markers').code, 'clinical-marker-refused');
  // An empty marker object is accepted and projects nothing identifying.
  const empty = project({});
  assert.equal(empty.ok, true);
  assert.equal(JSON.stringify(empty.document).includes('pharm:hasVitals'), false);
});
