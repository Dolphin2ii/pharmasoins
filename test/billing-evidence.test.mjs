import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assessClaimEvidence } from "../scripts/billing-evidence.mjs";

const { requirements } = JSON.parse(readFileSync(new URL("../billing-requirements.json", import.meta.url), "utf8"));
const serviceDate = "2026-10-30";
// Synthetic reviewed metadata tests mechanics, not real rules or approved sources.
function complete() {
  return requirements.map(({ field, roles }) => ({
    field, serviceType: "synthetic-service", claim: "Synthetic reference for testing only",
    sourceDocument: roles[0] === "law" ? "https://www.publicationsduquebec.gouv.qc.ca/synthetic.pdf" : "https://www.ramq.gouv.qc.ca/synthetic.pdf",
    sourceRole: roles[0], sourceQuote: "Synthetic clause", sourceLocator: "Synthetic section 1",
    sourceDate: "2026-09-01", sourceVersion: "synthetic-v1", primarySource: true, sourceVerified: true,
    reviewStatus: "reviewed", needsHumanReview: false, jurisdiction: "QC", effectiveDate: "2026-10-01", endDate: "2026-10-30",
  }));
}
const assess = (evidence) => assessClaimEvidence({ serviceDate, evidence });

test("missing evidence returns every question and never a yes/no permission", () => {
  const result = assess([]);
  assert.equal(result.decision, "pharmacist-review-required");
  assert.equal(result.referenceChecklistComplete, false);
  assert.equal(result.missingEvidenceQuestions.length, requirements.length);
  assert.match(result.limitation, /cannot be known without an authorized billing record/);
  for (const field of ["claimable", "payable", "amount", "approved"]) assert.equal(field in result, false);
});

test("complete synthetic checklist still requires pharmacist review; end date is inclusive", () => {
  const result = assess(complete());
  assert.equal(result.referenceChecklistComplete, true);
  assert.deepEqual(result.missingEvidenceQuestions, []);
  assert.equal(result.decision, "pharmacist-review-required");
  assert.match(result.limitation, /not permission to practise or bill/);
  const evidence = complete().map((item) => ({ ...item, effectiveDate: serviceDate, endDate: serviceDate }));
  assert.equal(assess(evidence).referenceChecklistComplete, true);
});

for (const [change, reason] of [
  [{ effectiveDate: "2026-12-09", endDate: "2027-01-01" }, "future-for-service-date"],
  [{ endDate: "2026-10-29" }, "expired-for-service-date"],
  [{ effectiveDate: "2026-02-30" }, "effective-window-unknown"],
  [{ effectiveDate: undefined }, "effective-window-unknown"],
  [{ endDate: "2026-09-01" }, "effective-window-unknown"],
  [{ sourceDate: "unknown" }, "source-date-unknown"],
  [{ sourceVersion: "" }, "source-detail-missing"],
  [{ sourceLocator: "" }, "source-detail-missing"],
  [{ primarySource: false }, "primary-verification-missing"],
  [{ sourceVerified: "true" }, "primary-verification-missing"],
  [{ reviewStatus: "approved" }, "human-review-missing"],
  [{ needsHumanReview: "false" }, "human-review-missing"],
  [{ jurisdiction: "CA" }, "jurisdiction-mismatch"],
  [{ sourceRole: "law" }, "source-role-mismatch"],
  [{ sourceDocument: "https://www.ramq.gouv.qc.ca.evil.example/test" }, "unaccepted-primary-source"],
  [{ sourceDocument: "urn:aipharmagent:aqpp-msss-2025:synthetic#page=80" }, "unaccepted-primary-source"],
  [{ sourceDocument: "https://www.monpharmacien.ca/secondary-slides.pdf" }, "unaccepted-primary-source"],
]) test(`fails closed: ${JSON.stringify(change)}`, () => {
  const evidence = complete();
  Object.assign(evidence[0], change);
  const result = assess(evidence);
  assert.equal(result.referenceChecklistComplete, false);
  assert.equal(result.decision, "pharmacist-review-required");
  assert.ok(result.requirements[0].sources[0].reasons.includes(reason));
  assert.equal(result.missingEvidenceQuestions[0].field, "service-type");
});

test("legal authority cannot be supplied by payment evidence or vice versa", () => {
  const evidence = complete();
  Object.assign(evidence.find((item) => item.field === "professional-authority"), { sourceRole: "entente", sourceDocument: "https://www.ramq.gouv.qc.ca/synthetic.pdf" });
  assert.equal(assess(evidence).referenceChecklistComplete, false);
});

test("mixed service types never form an apparently complete checklist", () => {
  const evidence = complete();
  evidence[0].serviceType = "other-service";
  assert.equal(assess(evidence).referenceChecklistComplete, false);
});

test("publication date does not replace commencement and can postdate retroactive service", () => {
  const evidence = complete().map((item) => ({ ...item, sourceDate: "2027-01-01" }));
  assert.equal(assess(evidence).referenceChecklistComplete, true);
  delete evidence[0].effectiveDate;
  assert.equal(assess(evidence).referenceChecklistComplete, false);
});

test("strict bounded input rejects invalid dates, shape and unknown fields", () => {
  for (const input of [null, [], {}, { serviceDate: "2026-02-30", evidence: [] }, { serviceDate, evidence: {} }, { serviceDate, evidence: Array(201).fill({}) }, { serviceDate, evidence: [], approve: true }, { serviceDate, evidence: [null] }, { serviceDate, evidence: [{ field: "unknown" }] }, { serviceDate, evidence: [{ ...complete()[0], amount: 1 }] }]) {
    assert.throws(() => assessClaimEvidence(input));
  }
});
