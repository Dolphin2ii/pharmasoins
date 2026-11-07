import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assessCoverage } from "../scripts/coverage.mjs";

const evidence = (overrides = {}) => ({
  "@type": "pharm:ClinicalCandidate",
  recommendation: "A source-backed statement requiring human review, not a permission.",
  topic: "legal-scope",
  coverageTopic: "legal-in-force",
  coverageDomain: "legal",
  sourceAuthority: "official-legislation",
  jurisdiction: "QC",
  sourceDocument: { "@id": "https://example.org/official-text" },
  sourceQuote: "Exact source excerpt.",
  reviewStatus: "reviewed",
  needsHumanReview: false,
  reviewedBy: "human-reviewer",
  reviewedAt: "2026-10-29",
  ...overrides,
});

test("checklist requirements have unique IDs and unknown defaults", () => {
  const checklist = JSON.parse(fs.readFileSync(new URL("../coverage.json", import.meta.url), "utf8"));
  const requirements = checklist.topics.flatMap((topic) => topic.requirements);
  assert.equal(new Set(requirements.map((item) => item.id)).size, requirements.length);
  for (const item of requirements) {
    assert.equal(item.status, "unknown");
    assert.ok(item.requirement.length > 0);
    assert.ok(item.sourceAuthorityNeeds.length > 0);
    assert.ok(["legal", "clinical", "billing", "governance"].includes(item.domain));
  }
});

test("missing evidence remains a gap", () => {
  const result = assessCoverage([]);
  assert.equal(result.covered, 0);
  assert.equal(result.total, result.missing);
  assert.ok(result.requirements.every((item) => item.status === "unknown"));
  assert.throws(() => assessCoverage(null), TypeError);
});

test("explicit reviewed evidence supports only its exact requirement", () => {
  const result = assessCoverage([{ "@graph": [evidence()] }]);
  assert.equal(result.covered, 1);
  assert.equal(result.byDomain.legal.covered, 1);
  assert.equal(result.byDomain.billing.covered, 0);
  assert.equal(result.requirements.find((item) => item.id === "legal-in-force").evidenceCount, 1);
  assert.equal(result.requirements.find((item) => item.id === "legal-conditions").status, "unknown");
});

test("AI topics, wrong jurisdiction, drafts, missing sources or review metadata do not count", () => {
  for (const overrides of [
    { coverageTopic: undefined }, { coverageTopic: "legal-scope" }, { coverageTopic: "unknown" },
    { coverageTopic: ["legal-in-force"] }, { jurisdiction: "Ontario" }, { jurisdiction: "Québec" },
    { reviewStatus: "human_review" }, { reviewStatus: "unknown" }, { needsHumanReview: true },
    { needsHumanReview: "false" }, { reviewedBy: "" }, { reviewedAt: "" },
    { sourceDocument: undefined }, { sourceDocument: "javascript:alert(1)" },
    { sourceQuote: "" }, { recommendation: "" }, { "@type": "pharm:SourceDraft" },
    { coverageDomain: "billing" }, { sourceAuthority: "official-ramq" },
  ]) assert.equal(assessCoverage([evidence(overrides)]).covered, 0, JSON.stringify(overrides));
});

test("legal and billing evidence never imply each other or an authorization", () => {
  const billing = evidence({ coverageTopic: "ramq-service-eligibility", coverageDomain: "billing", sourceAuthority: "official-ramq" });
  const result = assessCoverage([billing]);
  assert.equal(result.byDomain.billing.covered, 1);
  assert.equal(result.byDomain.legal.covered, 0);
  assert.equal(result.byDomain.clinical.covered, 0);
  assert.equal("authorized" in result, false);
  assert.equal("reimbursable" in result, false);
  assert.equal(assessCoverage([evidence({ coverageTopic: billing.coverageTopic })]).covered, 0);
});

test("automatic publication is discovery inventory, never human-reviewed coverage", () => {
  const automatic = evidence({ reviewStatus: "automatically-curated", needsHumanReview: true,
    publicationStatus: "automatically curated; not human verified", humanVerification: "not-human-verified",
    reviewedBy: undefined, reviewedAt: undefined, sourceHash: "a".repeat(64), proposalHash: "b".repeat(64) });
  const result = assessCoverage([automatic, evidence()]);
  assert.equal(result.covered, 1);
  assert.equal(result.humanReviewedCount, 1);
  assert.equal(result.automaticallyCuratedCount, 1);
  assert.equal(result.automaticallyCuratedRequirements, 1);
  const item = result.requirements.find(item => item.id === "legal-in-force");
  assert.equal(item.humanReviewedCount, 1);
  assert.equal(item.automaticallyCuratedCount, 1);
  const only = assessCoverage([automatic]);
  assert.equal(only.covered, 0);
  assert.equal(only.requirements.find(item => item.id === "legal-in-force").status, "unknown");
  for (const override of [{ sourceHash: "" }, { proposalHash: "" }, { publicationStatus: "reviewed" },
    { humanVerification: "verified" }, { needsHumanReview: false }, { reviewedBy: "fabricated" }]) {
    assert.equal(assessCoverage([{ ...automatic, ...override }]).automaticallyCuratedCount, 0);
  }
  assert.equal(assessCoverage([evidence({ humanVerification: "not-human-verified" })]).covered, 0);
});
