import test from "node:test";
import assert from "node:assert/strict";
import { draft } from "../scripts/intake.mjs";
import { assertShareable, payloadHash } from "../scripts/curate.mjs";

const source = "urn:aipharmagent:course:synthetic-secondary-v1";
const quote = "Secondary continuing-education course marker: synthetic teaching material, not primary authority.";
const courseDraft = () => draft({
  name: "synthetic-course",
  source,
  text: `${quote}\fSecond original PDF page: verify primary evidence and applicable dates before use.`,
  mediaType: "application/pdf",
});
const reviewFor = (payload) => ({
  payloadHash: payloadHash(payload), reviewer: "Synthetic human reviewer",
  sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true,
  noPhi: true, status: "pass",
});

test("secondary course intake preserves page citations without granting authority or approval", () => {
  const payload = courseDraft();
  assert.equal(payload["@graph"].length, 2);
  for (const [index, entity] of payload["@graph"].entries()) {
    assert.equal(entity["@type"], "pharm:SourceDraft");
    assert.equal(entity.reviewStatus, "draft");
    assert.equal(entity.needsHumanReview, true);
    assert.deepEqual(entity.sourceDocument, { "@id": source });
    assert.equal(entity.pageNumber, index + 1);
    assert.equal(entity.citation, `${source}#page=${index + 1}`);
    for (const field of ["sourceAuthority", "sourceRole", "primarySource", "sourceVerified", "effectiveDate", "reviewedBy"]) {
      assert.equal(Object.hasOwn(entity, field), false, `${field} must not be inferred`);
    }
  }
  assert.equal(payload["@graph"][0].sourceQuote, quote);
  assert.throws(() => assertShareable(payload, reviewFor(payload), "synthetic-course"), /unsupported entity @type/);
});

test("a course candidate still requires human entity review and an explicit noPhi attestation", () => {
  const payload = courseDraft();
  // Changing the type for a review package is not itself human approval.
  for (const entity of payload["@graph"]) Object.assign(entity, {
    "@type": "pharm:ClinicalCandidate", claim: "Synthetic course claim requiring independent verification.", topic: "Synthetic course",
  });
  assert.throws(() => assertShareable(payload, reviewFor(payload), "synthetic-course"), /still needs review/);
  for (const entity of payload["@graph"]) {
    entity.needsHumanReview = false;
    entity.reviewStatus = "reviewed";
  }
  for (const noPhi of [undefined, false, "true"]) {
    assert.throws(() => assertShareable(payload, { ...reviewFor(payload), noPhi }, "synthetic-course"), /noPhi must be true/);
  }
});

test("patient-like teaching examples are refused, not silently scrubbed", () => {
  const text = `${quote} Example: date de naissance: 1980-03-12.`;
  assert.throws(() => draft({ name: "synthetic-course", source, text, mediaType: "application/pdf" }), /Possible PHI/);
});
