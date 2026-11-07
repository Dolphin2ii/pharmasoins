import test from "node:test";
import assert from "node:assert/strict";
import { cases, queryCase } from "../scripts/clinical-cases.mjs";

const asOf = "2026-10-30";
function evidence(request, extra = {}) {
  return { id: "https://aipharmagent.com/ka/synthetic-test", type: "https://aipharmagent.com/ontology#ClinicalCandidate", claim: `Synthetic workflow marker ${request.term}; not a clinical recommendation.`, topic: request.topic, sourceDocument: "https://www.inesss.qc.ca/synthetic-test", sourceQuote: "Synthetic test quotation only; not an actual official publication.", reviewStatus: "reviewed", needsHumanReview: false, jurisdiction: "QC", uncertainty: "none", effectiveDate: "2026-01-01", applicability: { status: "current-date-only", asOf, authority: false }, ...extra };
}
const official = { url: "https://www.opq.org/synthetic-test", title: "Synthetic lookup result", quote: "Test marker, not an official clinical statement.", sourceDate: "2026-01-01", accessedOn: asOf };

test("sufficient reviewed graph evidence skips browse; every case only sends controlled terms", async () => {
  for (const item of cases.filter((item) => !item.requiresAuthorityVerification)) {
    const requests = [];
    const result = await queryCase({ caseId: item.id, asOf, search: async (request) => { requests.push(request); return [evidence(request)]; }, browse: () => assert.fail("must not browse") });
    assert.equal(result.graphSufficient, true);
    assert.equal(result.web.attempted, false);
    assert.equal(result.clinicalReviewRequired, true);
    assert.equal(result.adviceGenerated, false);
    assert.deepEqual(requests, item.requirements.map(({ term, topic }) => ({ term, topic, limit: 5, asOf })));
    assert.ok(!JSON.stringify(requests).includes(item.scenario));
  }
});

test("missing evidence invokes real injected lookup, never promotes web to graph", async () => {
  let request;
  const result = await queryCase({ caseId: "anticoagulation", asOf, search: async () => [], browse: async (input) => { request = input; return [official]; } });
  assert.deepEqual(request, { query: cases[0].webQuery, asOf, limit: 5 });
  assert.equal(result.status, "web-research-needed");
  assert.equal(result.web.status, "sources-found-review-required");
  assert.equal(result.web.sources[0].origin, "web");
  assert.equal(result.web.sources[0].reviewed, false);
  assert.equal(result.authority, false);
});

test("unavailable browser is honestly reported, graph failures remain unresolved", async () => {
  for (const search of [async () => [], async () => { throw new Error("private provider details"); }]) {
    const result = await queryCase({ caseId: "anticoagulation", asOf, search });
    assert.equal(result.web.status, "unavailable");
    assert.equal(result.web.attempted, false);
    assert.equal(result.graphSufficient, false);
    assert.ok(!JSON.stringify(result).includes("private provider details"));
  }
});

test("drafts, wrong graph, uncertainty, incomplete provenance and date failures cannot pass", async () => {
  const overrides = [
    { contextGraphId: "another-graph" }, { graph: "drafts" }, { type: "https://aipharmagent.com/ontology#SourceDraft" },
    { reviewStatus: "pending" }, { needsHumanReview: true }, { jurisdiction: "CA" }, { jurisdiction: undefined },
    { uncertainty: undefined }, { uncertainty: "unknown" }, { sourceQuote: "" }, { sourceDocument: "javascript:bad" },
    { effectiveDate: undefined }, { effectiveDate: "2026-02-30" }, { effectiveDate: "2027-01-01" },
    { endDate: "2026-10-29" }, { endDate: "2025-01-01" }, { applicability: { status: "unknown" } },
    { topic: "another-topic" }, { applicability: { status: "current-date-only", asOf, authority: true } },
  ];
  for (const extra of overrides) {
    const result = await queryCase({ caseId: "anticoagulation", asOf, search: async (request) => [evidence(request, extra)] });
    assert.equal(result.graphSufficient, false, JSON.stringify(extra));
    assert.equal(result.requirements[0].evidence[0].accepted, false);
    assert.equal(result.web.status, "unavailable");
  }
});

test("renal follow-up requires both topics; legal and RAMQ coverage never establishes authority", async () => {
  const partial = await queryCase({ caseId: "renal-dose-followup", asOf, search: async (request) => request.topic === "renal-dose" ? [evidence(request)] : [] });
  assert.equal(partial.graphSufficient, false);
  for (const caseId of ["legal-future", "ramq-vs-authority"]) {
    const result = await queryCase({ caseId, asOf, search: async (request) => [evidence(request)] });
    assert.equal(result.graphSufficient, false);
    assert.equal(result.authority, false);
    assert.equal(result.status, "web-research-needed");
  }
});

test("web provenance requires exact official HTTPS host, bounded quotation and dated source", async () => {
  for (const extra of [
    { url: "https://www.opq.org.evil.example/test" }, { url: "http://www.opq.org/test" },
    { url: "https://user:secret@www.opq.org/test" }, { sourceDate: undefined }, { sourceDate: "2027-01-01" },
    { sourceDate: "2026-02-30" }, { accessedOn: "2026-10-29" }, { quote: "x".repeat(4001) }, { title: "" },
  ]) {
    const result = await queryCase({ caseId: "red-flags", asOf, search: async () => [], browse: async () => [{ ...official, ...extra }] });
    assert.equal(result.web.status, "no-usable-official-sources");
    assert.deepEqual(result.web.sources, []);
  }
  const failed = await queryCase({ caseId: "red-flags", asOf, search: async () => [], browse: async () => { throw new Error("blocked"); } });
  assert.equal(failed.web.status, "failed");
  assert.equal(failed.web.attempted, true);
});

test("unknown cases and invalid dates are rejected before any provider call", async () => {
  const search = () => assert.fail("provider must not be called");
  await assert.rejects(queryCase({ caseId: "patient narrative", search }), /Unknown synthetic case/);
  await assert.rejects(queryCase({ caseId: "red-flags", asOf: "2026-02-30", search }), /Invalid asOf/);
});

test('automatically curated discoveries retain status and warnings without becoming clinically sufficient', async () => {
  const item = { type: 'https://aipharmagent.com/ontology#ClinicalCandidate', reviewStatus: 'automatically-curated', needsHumanReview: true, publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified', curatorWarnings: ['Applicability unknown'], sourceEvidence: [{ sourceDocument: 'https://www.opq.org/guide', sourceQuote: 'Synthetic quote only', pageNumber: 2 }] };
  const result = await queryCase({ caseId: cases[0].id, search: async () => [item] });
  assert.equal(result.graphSufficient, false);
  assert.equal(result.requirements[0].evidence[0].reason, 'automated-discovery-requires-applicability-assessment');
  assert.equal(result.requirements[0].evidence[0].publicationStatus, item.publicationStatus);
  assert.deepEqual(result.requirements[0].evidence[0].curatorWarnings, item.curatorWarnings);
});
