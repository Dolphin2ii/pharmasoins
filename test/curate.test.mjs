import test from "node:test";
import assert from "node:assert/strict";
import { INTAKE_PHI, assertShareable, payloadHash } from "../scripts/curate.mjs";

const entity = {
  "@id": "https://aipharmagent.com/ka/demo/act",
  "@type": "pharm:ClinicalCandidate",
  claim: "Synthetic source-backed claim, not clinical advice.",
  topic: "Synthetic test",
  sourceDocument: { "@id": "https://aipharmagent.com/ka/demo/doc" },
  sourceQuote: "Le pharmacien peut ajuster selon la ligne directrice citée.",
  needsHumanReview: false,
  reviewStatus: "reviewed",
};
const reviewFor = (payload) => ({ status: "pass", noPhi: true, reviewer: "Fixture pharmacist", sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true, payloadHash: payloadHash(payload) });
const check = (value, overrides = {}) => {
  const payload = { "@graph": [value] };
  return assertShareable(payload, { ...reviewFor(payload), ...overrides }, "demo");
};

test("shares an explicitly reviewed no-PHI asset", () => {
  assert.ok(check(entity).length >= 4);
});

test("refuses reserved RDF type predicates", () => {
  for (const key of ["rdf:type", "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"]) {
    assert.throws(() => check({ ...entity, [key]: "pharm:ClinicalAct" }), /reserved rdf:type/);
  }
});

test("refuses draft, missing review, and PHI-like text", () => {
  assert.throws(() => check({ ...entity, reviewStatus: "draft" }), /still needs review/);
  assert.throws(() => check(entity, { noPhi: false }), /noPhi/);
  assert.throws(() => check({ ...entity, description: "Patient Tremblay NAM: ABCD12345678" }), /PHI/);
  assert.doesNotThrow(() => check({ ...entity, description: "Communication RAMQ publiée le 2026-10-29. Contact institutionnel: communications@ramq.gouv.qc.ca, 418-555-0199." }));
  for (const sample of ["RAMQ ABCD12345678", "NAS 123 456 789", "né le 12 mars 1980", "née le 1980-03-12", "Patient Tremblay", "patient Jean Tremblay"]) {
    assert.throws(() => check({ ...entity, description: sample }), /PHI/, sample);
  }
});

test("the patient-name rule stays on its own line so official clinical prose is not blocked", () => {
  // A real name on the same line as the word patient is still refused.
  for (const sample of ["Patient Tremblay", "patient Jean Tremblay", "Patient: Tremblay", "patiente Dubois"]) {
    assert.equal(INTAKE_PHI.test(sample), true, sample);
  }
  // A sentence ending with "patient" followed by a new line is prose, not an identity: the previous
  // newline-collapsing matcher refused every INESSS PDF on 2026-11-18 (for example Alzheimer_WEB_EN_VF,
  // whose only hit was "patient" + the next page heading "Gastrointestinal").
  for (const sample of ["...traiter le patient\nGastrointestinal", "suivi du patient\nIntolérance médicamenteuse", "Le patient\npeut présenter une toux."]) {
    assert.equal(INTAKE_PHI.test(sample), false, sample);
  }
  // Every labelled identifier and date rule is unchanged, including across a line break.
  for (const sample of ["RAMQ ABCD12345678", "NAS 123 456 789", "né le 12 mars 1980", "née le\n1980-03-12", "patient : Tremblay", "numéro de dossier 1234567"]) {
    assert.equal(INTAKE_PHI.test(sample), true, sample);
  }
});

test("requires explicit entity approval, known types, and quoted source evidence", () => {
  for (const needsHumanReview of [undefined, null, true, "false", 0]) {
    assert.throws(() => check({ ...entity, needsHumanReview }), /still needs review/);
  }
  for (const reviewStatus of [undefined, null, "pass", "approved", "unknown", "human_review"]) {
    assert.throws(() => check({ ...entity, reviewStatus }), /still needs review/);
  }
  for (const type of ["pharm:ClinicalAct", "pharm:ClinicalDocument", "pharm:Guideline", undefined, [], "pharm:Patient", "pharm:SourceDraft", "https://example.org/Unknown", ["pharm:ClinicalAct", "pharm:Patient"]]) {
    assert.throws(() => check({ ...entity, "@type": type }), /unsupported entity @type/);
  }
  for (const sourceQuote of [undefined, "", "  ", { text: "Not a literal quote" }]) {
    assert.throws(() => check({ ...entity, sourceQuote, description: "Not sufficient evidence." }), /not source-backed/);
  }
  for (const source of ["urn:aipharmagent:conversation:synthetic", "urn:aipharmagent:patient:synthetic", "URN:AIPHARMAGENT:CONTRIBUTION:synthetic"]) {
    assert.throws(() => check({ ...entity, sourceDocument: source }), /public source evidence|independently corroborated|PHI/);
  }
});

test("requires reader-compatible claims and topics and valid optional effective dates", () => {
  for (const field of ["claim", "topic"]) {
    for (const value of [undefined, null, "", " ", {}, "x".repeat(field === "claim" ? 4001 : 121)]) {
      assert.throws(() => check({ ...entity, [field]: value }), new RegExp(field));
    }
  }
  for (const effectiveDate of [null, "", "2026-02-29", "2026-04-31", "0000-01-01", "2026-1-01", "2026-01-01 ", "2026-01-01T00:00:00Z"]) {
    assert.throws(() => check({ ...entity, effectiveDate }), /effectiveDate/);
  }
  for (const effectiveDate of ["2024-02-29", "2099-12-31"]) {
    assert.doesNotThrow(() => check({ ...entity, effectiveDate }));
  }
  assert.doesNotThrow(() => check(entity));
  assert.doesNotThrow(() => check({ ...entity, "@type": "https://aipharmagent.com/ontology#ClinicalCandidate" }));
});

test("checks decoded and normalized strings across the entire payload", () => {
  const samples = ["RAMQ ABCD12345678", "RAMQ%20ABCD12345678", "%2552AMQ%2520ABCD12345678", "RAMQ ＡＢＣＤ１２３４５６７８", "RAMQ AB\u200bCD12345678", "RAMQ AB\u0000CD12345678", "MRN: 987654", "Lab ID: SYN-12345", "accession number: SYN-12345"];
  for (const sample of samples) {
    assert.throws(() => check({ ...entity, sourceQuote: sample }), /PHI/, sample);
    assert.throws(() => check({ ...entity, sourceDocument: `https://example.org/${encodeURIComponent(sample)}` }), /PHI/, sample);
    const payload = { "@graph": [entity], metadata: { excerpt: sample } };
    assert.throws(() => assertShareable(payload, reviewFor(payload), "demo"), /PHI/, sample);
  }
});

test('secondary user-supplied AQPP slides cannot be shared as agreement authority', () => {
  assert.throws(() => check({ ...entity, sourceDocument: { '@id': `urn:aipharmagent:aqpp-msss-2025:${'a'.repeat(64)}` } }), /primary-source corroboration and reuse-rights/);
});

test("signed payload still requires valid inclusive endDate and ordered applicability", () => {
  for (const endDate of [null, undefined, "", "2026-02-29", "0000-01-01", "2026-12-09\n", "2026-12-09T00:00:00Z", 20261209]) {
    assert.throws(() => check({ ...entity, endDate }), /endDate/);
  }
  assert.throws(() => check({ ...entity, effectiveDate: "2026-12-09", endDate: "2026-12-08" }), /precede/);
  for (const endDate of ["2024-02-29", "2026-12-09"]) {
    assert.doesNotThrow(() => check({ ...entity, endDate }));
    assert.doesNotThrow(() => check({ ...entity, effectiveDate: endDate, endDate }));
  }
});
