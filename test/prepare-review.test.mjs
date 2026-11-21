import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { prepareReview } from "../scripts/prepare-review.mjs";
import { assertShareable, payloadHash } from "../scripts/curate.mjs";
import { searchEvidence } from "../evidence.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");
const quote = "Synthetic source text for workflow tests only.";
async function fixture(t) {
  const inbox = await fs.mkdtemp("/tmp/opencode/prepare-review-test-");
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const dir = path.join(inbox, "source");
  await fs.mkdir(dir);
  const sourcePath = path.join(dir, "source.jsonld");
  const source = JSON.stringify({ "@graph": [{ "@type": "pharm:SourceDraft", sourceDocument: { "@id": "urn:test:synthetic" }, sourceQuote: quote, pageNumber: 3, reviewStatus: "draft", needsHumanReview: true }] });
  await fs.writeFile(sourcePath, source);
  await fs.writeFile(path.join(dir, "intake.receipt.json"), JSON.stringify({ contextGraphId: "aipharmagent", slug: "source", payloadHash: hash(JSON.stringify(JSON.parse(source))), status: "written", layer: "working-memory", shared: false }));
  const proposal = { sourceHash: hash(source), promptVersion: hash("test prompt"), status: "review-needed", needsHumanReview: true, result: { candidates: [{ claim: "Synthetic test claim, not clinical advice.", topic: "Test", jurisdiction: "unknown", uncertainty: "Synthetic and not validated.", effectiveDate: null, evidence: [{ segment: 0, pageNumber: 3, quote }] }], warnings: ["Test-only evidence."] } };
  const proposalPath = path.join(dir, `curator-${hash(proposal.sourceHash + proposal.promptVersion)}.proposal.json`);
  const save = () => fs.writeFile(proposalPath, JSON.stringify(proposal));
  await save();
  return { inbox, dir, sourcePath, source, proposal, proposalPath, save };
}

test("prepares source-backed structured entities and an unapproved receipt; idempotent and local only", async (t) => {
  const f = await fixture(t);
  const prepared = await prepareReview({ inbox: f.inbox, slug: "source" });
  const payload = JSON.parse(await fs.readFile(prepared.payloadPath, "utf8"));
  const review = JSON.parse(await fs.readFile(prepared.reviewTemplatePath, "utf8"));
  const entity = payload["@graph"][0];
  assert.equal(entity.claim, f.proposal.result.candidates[0].claim);
  assert.equal(entity.recommendation, entity.claim);
  for (const key of ["topic", "jurisdiction", "uncertainty"]) assert.equal(entity[key], f.proposal.result.candidates[0][key]);
  assert.equal(entity.sourceQuote, quote);
  assert.deepEqual(entity.sourceDocument, { "@id": "urn:test:synthetic" });
  assert.equal(entity.pageNumber, 3);
  assert.equal(entity.sourceHash, hash(f.source));
  assert.equal(entity.proposalHash, hash(await fs.readFile(f.proposalPath)));
  assert.equal(entity.sourceDraft["@id"], `urn:aipharmagent:source-draft:${entity.sourceHash}`);
  assert.equal(entity.curatorProposal["@id"], `urn:aipharmagent:curator-proposal:${entity.proposalHash}`);
  assert.ok(!JSON.stringify(payload).includes("file://"));
  assert.ok(!JSON.stringify(payload).includes(f.inbox));
  assert.equal(prepared.slug, `candidate-${hash(`prepare-review:v5:${entity.proposalHash}`)}`);
  assert.equal(entity.needsHumanReview, true);
  assert.equal(entity.reviewStatus, "human_review");
  assert.deepEqual(entity.curatorWarnings, ["Test-only evidence."]);
  assert.equal(review.payloadHash, payloadHash(payload));
  assert.equal(review.reviewer, "");
  for (const key of ["sourceReviewed", "clinicalReviewed", "privacyReviewed", "noPhi"]) assert.equal(review[key], false);
  assert.throws(() => assertShareable(payload, review, "test"), /reviewer/);
  assert.equal(prepared.shared, false);
  assert.equal((await prepareReview({ inbox: f.inbox, slug: "source" })).idempotent, true);
  assert.equal(await fs.readFile(f.sourcePath, "utf8"), f.source);
  await assert.rejects(fs.stat(path.join(path.dirname(prepared.payloadPath), `${prepared.slug}.review.json`)), { code: "ENOENT" });
  for (const file of [prepared.payloadPath, prepared.reviewTemplatePath]) assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  // Simulate the explicit human changes required by the documented workflow.
  entity.needsHumanReview = false; entity.reviewStatus = "reviewed";
  Object.assign(review, { payloadHash: payloadHash(payload), reviewer: "Synthetic test reviewer", sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true, noPhi: true, status: "pass" });
  const triples = assertShareable(payload, review, "test");
  const ns = "https://aipharmagent.com/ontology#";
  const claimTriple = triples.find((triple) => triple.predicate === `${ns}claim`);
  assert.equal(JSON.parse(claimTriple.object), entity.claim);
  const row = Object.fromEntries(triples.filter((triple) => triple.subject === claimTriple.subject).map((triple) => [
    triple.predicate.endsWith("#type") ? "type" : triple.predicate.slice(ns.length), triple.object,
  ]));
  row.id = claimTriple.subject;
  const retrieved = await searchEvidence({ term: "Synthetic" }, async (method, route, body) => {
    assert.equal(method, "POST");
    assert.equal(route, "/api/query");
    assert.equal(body.view, "shared-working-memory");
    if (body.sparql.includes("SELECT DISTINCT ?id ?warning")) return { results: { bindings: entity.curatorWarnings.map(warning => ({ id: row.id, warning: JSON.stringify(warning) })) } };
    if (body.sparql.includes("onto:ClinicalClaim")) return { results: { bindings: [] } };
    assert.match(body.sparql, /pharm:claim \?claim/);
    return { results: { bindings: [row] } };
  });
  assert.equal(retrieved.length, 1);
  assert.equal(retrieved[0].claim, entity.claim);
  assert.equal(retrieved[0].sourceQuote, quote);
  assert.deepEqual(retrieved[0].curatorWarnings, entity.curatorWarnings);
  for (const field of ["sourceHash", "proposalHash", "promptVersion"]) assert.equal(retrieved[0][field], entity[field]);
});

test("versioned preparation leaves legacy candidate files and human edits untouched", async (t) => {
  const f = await fixture(t);
  const legacySlug = `candidate-${hash(`prepare-review:v3:${hash(await fs.readFile(f.proposalPath))}`)}`;
  const legacyDir = path.join(f.inbox, legacySlug);
  await fs.mkdir(legacyDir);
  const legacyPath = path.join(legacyDir, `${legacySlug}.jsonld`);
  await fs.writeFile(legacyPath, "legacy candidate with human edits");
  const prepared = await prepareReview({ inbox: f.inbox, slug: "source" });
  assert.notEqual(prepared.slug, legacySlug);
  assert.equal(await fs.readFile(legacyPath, "utf8"), "legacy candidate with human edits");
  assert.deepEqual(await fs.readdir(legacyDir), [`${legacySlug}.jsonld`]);
});

test("refuses changed output without overwriting it or generating a receipt", async (t) => {
  const f = await fixture(t);
  const prepared = await prepareReview({ inbox: f.inbox, slug: "source" });
  await fs.writeFile(prepared.payloadPath, "human edits");
  await fs.unlink(prepared.reviewTemplatePath);
  await assert.rejects(prepareReview({ inbox: f.inbox, slug: "source" }), /overwrite changed file/);
  assert.equal(await fs.readFile(prepared.payloadPath, "utf8"), "human edits");
  await assert.rejects(fs.stat(prepared.reviewTemplatePath), { code: "ENOENT" });
});

test("rejects stale source hashes, invalid proposals, mismatched quotes, empty results and unsafe slugs", async (t) => {
  const f = await fixture(t);
  await assert.rejects(prepareReview({ inbox: f.inbox, slug: "../source" }), /slug/);
  await fs.writeFile(f.sourcePath, `${f.source}\n`);
  await assert.rejects(prepareReview({ inbox: f.inbox, slug: "source" }), /sourceHash/);
  await fs.writeFile(f.sourcePath, f.source);
  f.proposal.status = "pass"; await f.save();
  await assert.rejects(prepareReview({ inbox: f.inbox, slug: "source" }), /unreviewed proposal/);
  f.proposal.status = "review-needed";
  f.proposal.result.candidates[0].evidence[0].quote = "Invented quotation must be rejected."; await f.save();
  await assert.rejects(prepareReview({ inbox: f.inbox, slug: "source" }), /candidates\[0\]\.evidence\[0\]\.quote: must be an exact contiguous/);
  f.proposal.result.candidates = []; await f.save();
  await assert.rejects(prepareReview({ inbox: f.inbox, slug: "source" }), /no candidates/);
  assert.deepEqual(await fs.readdir(f.inbox), ["source"]);
});

test("preserves separate evidence pairs and effective dates", async (t) => {
  const f = await fixture(t);
  f.proposal.result.candidates[0].effectiveDate = "2024-02-29";
  f.proposal.result.candidates[0].evidence.push({ segment: 0, pageNumber: 3, quote: quote.slice(0, 25) });
  await f.save();
  const prepared = await prepareReview({ inbox: f.inbox, slug: "source" });
  const payload = JSON.parse(await fs.readFile(prepared.payloadPath, "utf8"));
  assert.equal(payload["@graph"].length, 1);
  assert.equal(prepared.candidates, 1);
  assert.equal(prepared.entities, 1);
  assert.deepEqual(JSON.parse(payload["@graph"][0].sourceEvidence), [
    { sourceDocument: "urn:test:synthetic", sourceQuote: quote, pageNumber: 3 },
    { sourceDocument: "urn:test:synthetic", sourceQuote: quote.slice(0, 25), pageNumber: 3 },
  ]);
  assert.equal(payload["@graph"][0].sourceQuote, quote);
  assert.equal(payload["@graph"][0].effectiveDate, "2024-02-29");
});

test("v5 preserves inclusive expiry for the logical candidate and omits null", async (t) => {
  const f = await fixture(t);
  const candidate = f.proposal.result.candidates[0];
  candidate.effectiveDate = "2024-02-29";
  candidate.endDate = "2026-12-09";
  candidate.evidence.push({ segment: 0, pageNumber: 3, quote: quote.slice(0, 25) });
  await f.save();
  const prepared = await prepareReview({ inbox: f.inbox, slug: "source" });
  const payload = JSON.parse(await fs.readFile(prepared.payloadPath, "utf8"));
  for (const entity of payload["@graph"]) assert.equal(entity.endDate, candidate.endDate);
  for (const entity of payload["@graph"]) { entity.needsHumanReview = false; entity.reviewStatus = "reviewed"; }
  const review = { payloadHash: payloadHash(payload), reviewer: "Synthetic test reviewer", sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true, noPhi: true, status: "pass" };
  const triples = assertShareable(payload, review, "expiry-test");
  const entity = payload["@graph"][0];
  const ns = "https://aipharmagent.com/ontology#";
  const subject = triples[0].subject;
  const row = Object.fromEntries(triples.filter(triple => triple.subject === subject).map(triple => [triple.predicate.endsWith("#type") ? "type" : triple.predicate.slice(ns.length), triple.object]));
  row.id = subject;
  const request = async (method, route, body) => {
    assert.equal(body.view, "shared-working-memory");
    return { results: { bindings: body.sparql.includes("SELECT DISTINCT ?id ?warning") ? entity.curatorWarnings.map(warning => ({ id: row.id, warning: JSON.stringify(warning) })) : [row] } };
  };
  const [lastDay] = await searchEvidence({ term: "Synthetic", asOf: "2026-12-09" }, request);
  const [expired] = await searchEvidence({ term: "Synthetic", asOf: "2026-12-10" }, request);
  assert.deepEqual(lastDay.sourceEvidence, JSON.parse(entity.sourceEvidence));
  assert.equal(lastDay.sourceEvidence.length, 2);
  assert.equal(lastDay.applicability.status, "current-date-only");
  assert.equal(expired.applicability.status, "expired");
  assert.equal(expired.endDate, "2026-12-09");
  assert.deepEqual(expired.curatorWarnings, entity.curatorWarnings);
  candidate.endDate = null; await f.save();
  const noExpiry = await prepareReview({ inbox: f.inbox, slug: "source" });
  const nullPayload = JSON.parse(await fs.readFile(noExpiry.payloadPath, "utf8"));
  for (const entity of nullPayload["@graph"]) assert.equal(Object.hasOwn(entity, "endDate"), false);
  assert.equal(JSON.parse(await fs.readFile(prepared.payloadPath, "utf8"))["@graph"][0].endDate, "2026-12-09");
});
