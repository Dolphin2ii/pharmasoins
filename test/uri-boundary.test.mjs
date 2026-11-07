import test from "node:test";
import assert from "node:assert/strict";
import { assertShareable, payloadHash, promoteDrop } from "../scripts/curate.mjs";

function dropFor(id, nested = false) {
  const entity = { "@id": "urn:test:reviewed", "@type": "pharm:ClinicalCandidate", claim: "Synthetic source-backed test claim.", topic: "Synthetic test", sourceDocument: { "@id": "https://www.inesss.qc.ca/guide.pdf" }, sourceQuote: "Public source quotation.", needsHumanReview: false, reviewStatus: "reviewed" };
  if (nested) entity.provenance = [{ "@id": "urn:aipharmagent:provenance", nested: [{ "@id": id }] }];
  else entity.sourceDraft = { "@id": id };
  const payload = { "@graph": [entity] };
  return { slug: "synthetic", file: "/tmp/opencode/nonexistent-uri-boundary/payload.jsonld", payload, review: { payloadHash: payloadHash(payload), reviewer: "Fixture reviewer", status: "pass", noPhi: true, sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true } };
}

test("unsafe identifiers at any depth reject promotion before every DKG call", async () => {
  for (const id of ["file:///root/private/source.jsonld", "FILE:///home/user/notes.pdf", "http://example.org/doc", "ftp://example.org/doc", "data:text/plain,private", "javascript:alert(1)", "/home/user/doc", "https://localhost/doc", "https://127.0.0.1/doc", "https://10.0.0.1/doc", "https://[::1]/doc", "https://service.internal/doc", "https://user:password@example.org/doc", "https://example.org/doc\n"]) {
    for (const nested of [false, true]) {
      let calls = 0;
      await assert.rejects(promoteDrop(dropFor(id, nested), { request: async () => { calls++; return {}; } }), /unsafe or local URI/);
      assert.equal(calls, 0, id);
    }
  }
});

test("public HTTPS and opaque URNs remain accepted; legacy pharmacy IDs still rewrite", () => {
  for (const id of ["https://aipharmagent.com/ka/example", "https://www.inesss.qc.ca/doc.pdf", "urn:aipharmagent:source-draft:abc", "urn:pharmagent:legacy", "urn:test:synthetic"]) {
    const drop = dropFor(id);
    const quads = assertShareable(drop.payload, drop.review, drop.slug);
    assert.ok(quads.some(q => q.object === (id === "urn:pharmagent:legacy" ? "https://aipharmagent.com/ka/legacy" : id)));
  }
});

test("literal sourceDocument cannot bypass the URI boundary", () => {
  const drop = dropFor("urn:aipharmagent:source-draft:abc");
  drop.payload["@graph"][0].sourceDocument = "file:///private/source.pdf";
  drop.review.payloadHash = payloadHash(drop.payload);
  assert.throws(() => assertShareable(drop.payload, drop.review, drop.slug), /unsafe or local URI/);
});
