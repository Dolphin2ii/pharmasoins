import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { promoteDrop, payloadHash, reviewedAssetName, assertShareable } from "../scripts/curate.mjs";

async function fixture(t) {
  const dir = await fs.mkdtemp("/tmp/opencode/aipharm-promotion-");
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const payload = JSON.parse(await fs.readFile(new URL("../fixtures/inbox-pass/demo-pass/demo-pass.jsonld", import.meta.url), "utf8"));
  const review = { status: "pass", noPhi: true, reviewer: "Fixture pharmacist", sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true, payloadHash: payloadHash(payload) };
  return { slug: "demo-pass", file: path.join(dir, "demo-pass.jsonld"), payload, review };
}

const receiptPath = (drop) => path.join(path.dirname(drop.file), "promotion.receipt.json");

test("successful share writes a private receipt and exact replay makes no requests", async (t) => {
  const drop = await fixture(t);
  const calls = [];
  const result = await promoteDrop(drop, { request: async (...args) => {
    calls.push(args);
    if (args[1].endsWith("/swm/share")) await assert.rejects(fs.access(receiptPath(drop)), { code: "ENOENT" });
    return {};
  } });
  const receipt = JSON.parse(await fs.readFile(receiptPath(drop), "utf8"));
  assert.deepEqual(receipt, {
    payloadHash: payloadHash(drop.payload), assetName: reviewedAssetName(drop.payload), reviewer: drop.review.reviewer,
    sharedAt: result.sharedAt, triples: assertShareable(drop.payload, drop.review, drop.slug).length, contextGraphId: "aipharmagent",
  });
  assert.ok(Number.isFinite(Date.parse(receipt.sharedAt)));
  assert.equal((await fs.stat(receiptPath(drop))).mode & 0o777, 0o600);
  assert.equal(result.reused, false);
  assert.equal(calls.at(-1)[1], `/api/knowledge-assets/${receipt.assetName}/swm/share`);
  const replay = await promoteDrop(drop, { request: async () => assert.fail("replay must not contact DKG") });
  assert.deepEqual(replay, { ...receipt, reused: true });
  assert.deepEqual(await fs.readdir(path.dirname(drop.file)), ["promotion.receipt.json"]);
});

test("failed share leaves no receipt and retry writes one only after success", async (t) => {
  const drop = await fixture(t);
  await assert.rejects(promoteDrop(drop, { request: async (_method, route) => {
    if (route.endsWith("/swm/share")) throw new Error("share failed");
    return {};
  } }), /share failed/);
  await assert.rejects(fs.access(receiptPath(drop)), { code: "ENOENT" });
  let shares = 0;
  const result = await promoteDrop(drop, { request: async (_method, route) => {
    if (route.endsWith("/swm/share")) shares++;
    return {};
  } });
  assert.equal(shares, 1);
  assert.equal(result.reused, false);
  assert.equal(JSON.parse(await fs.readFile(receiptPath(drop), "utf8")).payloadHash, payloadHash(drop.payload));
});

test("edited payload cannot reuse a receipt or bypass renewed review", async (t) => {
  const drop = await fixture(t);
  const original = await promoteDrop(drop, { request: async () => ({}) });
  drop.payload["@graph"][0].sourceQuote = "Updated reviewed source quotation.";
  const forbidden = async () => assert.fail("invalid review must never contact DKG");
  await assert.rejects(promoteDrop(drop, { request: forbidden }), /payloadHash/);
  drop.review.payloadHash = payloadHash(drop.payload);
  drop.payload["@graph"][0].reviewStatus = "draft";
  drop.review.payloadHash = payloadHash(drop.payload);
  await assert.rejects(promoteDrop(drop, { request: forbidden }), /still needs review/);
  assert.equal(JSON.parse(await fs.readFile(receiptPath(drop), "utf8")).payloadHash, original.payloadHash);
  drop.payload["@graph"][0].reviewStatus = "reviewed";
  drop.review.payloadHash = payloadHash(drop.payload);
  const calls = [];
  const updated = await promoteDrop(drop, { request: async (...args) => { calls.push(args); return {}; } });
  assert.equal(updated.reused, false);
  assert.notEqual(updated.assetName, original.assetName);
  assert.ok(calls.some(([, route]) => route === `/api/knowledge-assets/${updated.assetName}/swm/share`));
  assert.ok(!calls.some(([, route]) => route.includes(original.assetName) || route.includes("/demo-pass/")));
});

test("receipt never bypasses current approvals and reserved RDF types never share", async (t) => {
  const drop = await fixture(t);
  await promoteDrop(drop, { request: async () => ({}) });
  const forbidden = async () => assert.fail("invalid payload must never contact DKG");
  for (const field of ["sourceReviewed", "clinicalReviewed", "privacyReviewed", "noPhi"]) {
    drop.review[field] = false;
    await assert.rejects(promoteDrop(drop, { request: forbidden }), new RegExp(field));
    drop.review[field] = true;
  }
  for (const key of ["rdf:type", "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"]) {
    drop.payload["@graph"][0][key] = "pharm:ClinicalDocument";
    drop.review.payloadHash = payloadHash(drop.payload);
    await assert.rejects(promoteDrop(drop, { request: forbidden }), /reserved rdf:type/);
    delete drop.payload["@graph"][0][key];
  }
});

test("ambiguous approval and obfuscated identifiers never contact DKG, even with a receipt", async (t) => {
  const drop = await fixture(t);
  await promoteDrop(drop, { request: async () => ({}) });
  const original = structuredClone(drop.payload);
  const variants = [
    { needsHumanReview: undefined }, { needsHumanReview: "false" },
    { reviewStatus: undefined }, { reviewStatus: "pass" }, { reviewStatus: "unknown" },
    { "@type": "pharm:Patient" },
    { sourceQuote: "RAMQ AB\u200bCD12345678" },
    { sourceQuote: "RAMQ AB\u0000CD12345678" },
    { sourceQuote: "MRN: SYN-987654" },
    { sourceDocument: "https://example.org/RAMQ%2520ABCD12345678" },
    { sourceDocument: { "@id": "https://example.org/RAMQ%20%EF%BC%A1%EF%BC%A2%EF%BC%A3%EF%BC%A4%EF%BC%91%EF%BC%92%EF%BC%93%EF%BC%94%EF%BC%95%EF%BC%96%EF%BC%97%EF%BC%98" } },
    { sourceDocument: "urn:aipharmagent:conversation:synthetic" },
  ];
  for (const changes of variants) {
    drop.payload = structuredClone(original);
    Object.assign(drop.payload["@graph"][0], changes);
    drop.review.payloadHash = payloadHash(drop.payload);
    let requests = 0;
    await assert.rejects(promoteDrop(drop, { request: async () => { requests++; return {}; } }), /still needs review|unsupported entity @type|PHI|public source evidence/);
    assert.equal(requests, 0, JSON.stringify(changes));
  }
});

test("mismatched graph or asset metadata cannot suppress a share", async (t) => {
  const drop = await fixture(t);
  const original = await promoteDrop(drop, { request: async () => ({}) });
  for (const overrides of [{ contextGraphId: "other" }, { assetName: "source-draft" }, { triples: 0 }, { sharedAt: "invalid" }]) {
    await fs.writeFile(receiptPath(drop), JSON.stringify({ ...original, ...overrides }));
    let shares = 0;
    const result = await promoteDrop(drop, { request: async (_method, route) => {
      if (route.endsWith("/swm/share")) shares++;
      return {};
    } });
    assert.equal(shares, 1);
    assert.equal(result.reused, false);
  }
});
