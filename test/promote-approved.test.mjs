import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { promoteApproved } from "../scripts/promote-approved.mjs";
import { payloadHash, promoteDrop } from "../scripts/curate.mjs";

async function inboxFor(t) {
  const inbox = await fs.mkdtemp("/tmp/opencode/promote-approved-");
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  return inbox;
}

async function drop(inbox, name, overrides = {}) {
  const dir = path.join(inbox, name);
  await fs.mkdir(dir);
  const payload = { "@graph": [{
    "@id": `https://aipharmagent.com/ka/${name}/act`,
    "@type": "pharm:ClinicalCandidate",
    claim: "Synthetic source-backed claim, not clinical advice.",
    topic: "Synthetic test",
    sourceDocument: { "@id": "https://www.opq.org/guide" },
    sourceQuote: "Public source quotation not to include in a report.",
    needsHumanReview: false,
    reviewStatus: "reviewed",
  }] };
  const review = { status: "pass", noPhi: true, reviewer: "Private reviewer name", sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true, payloadHash: payloadHash(payload), ...overrides };
  await fs.writeFile(path.join(dir, `${name}.jsonld`), JSON.stringify(payload));
  await fs.writeFile(path.join(dir, `${name}.review.json`), JSON.stringify(review));
  return dir;
}

const promoted = async () => ({ reused: false });

test("invalid drop does not block valid approval and reports stay private", async (t) => {
  const inbox = await inboxFor(t);
  const dir = await drop(inbox, "a-invalid");
  await fs.writeFile(path.join(dir, "a-invalid.review.json"), "{broken");
  await drop(inbox, "b-valid");
  const calls = [];
  const report = await promoteApproved({ inbox, limit: 1, promote: async (value) => { calls.push(value.slug); return promoted(); } });
  assert.deepEqual(calls, ["b-valid"]);
  assert.equal(report.promoted, 1);
  assert.equal(report.skipped, 1);
  assert.doesNotMatch(JSON.stringify(report), /Private reviewer|Public source quotation|broken/);
});

test("missing approvals and unsigned or mismatched templates never promote", async (t) => {
  const inbox = await inboxFor(t);
  for (const [name, overrides] of Object.entries({
    unsigned: { reviewer: " " },
    source: { sourceReviewed: false },
    clinical: { clinicalReviewed: false },
    privacy: { privacyReviewed: false },
    phi: { noPhi: false },
    pending: { status: "pending" },
    mismatch: { payloadHash: "wrong" },
  })) await drop(inbox, name, overrides);
  const dir = await drop(inbox, "missing");
  await fs.rm(path.join(dir, "missing.review.json"));
  const report = await promoteApproved({ inbox, promote: async () => assert.fail("Unapproved promotion") });
  assert.equal(report.skipped, 8);
  assert.equal(report.attempted, 0);
});

test("failed share is independently retried and successful receipt replays", async (t) => {
  const inbox = await inboxFor(t);
  const dir = await drop(inbox, "approved");
  let failShare = true;
  let requests = 0;
  const promote = (value) => promoteDrop(value, { request: async (_method, route) => {
    requests++;
    if (route.endsWith("/swm/share") && failShare) throw new Error("private upstream failure");
    return {};
  } });
  const first = await promoteApproved({ inbox, promote });
  assert.equal(first.failed, 1);
  await assert.rejects(fs.stat(path.join(dir, "promotion.receipt.json")), { code: "ENOENT" });
  failShare = false;
  assert.equal((await promoteApproved({ inbox, promote })).promoted, 1);
  const previousRequests = requests;
  assert.equal((await promoteApproved({ inbox, promote })).reused, 1);
  assert.equal(requests, previousRequests);
});

test("one promotion failure does not block the next approved drop", async (t) => {
  const inbox = await inboxFor(t);
  await drop(inbox, "a-failed");
  await drop(inbox, "b-good");
  const report = await promoteApproved({ inbox, promote: async (value) => {
    if (value.slug === "a-failed") throw new Error("Private error");
    return promoted();
  } });
  assert.equal(report.failed, 1);
  assert.equal(report.promoted, 1);
  assert.doesNotMatch(JSON.stringify(report), /Private error/);
});

test("dry-run calls no promoter and makes no state changes", async (t) => {
  const inbox = await inboxFor(t);
  const dir = await drop(inbox, "approved");
  const snapshot = async () => Promise.all((await fs.readdir(dir)).sort().map(async (name) => [name, await fs.readFile(path.join(dir, name), "utf8")]));
  const before = await snapshot();
  const report = await promoteApproved({ inbox, dryRun: true, promote: () => assert.fail("Dry-run promotion") });
  assert.deepEqual(await snapshot(), before);
  assert.equal(report.ready, 1);
  assert.equal(report.attempted, 0);
  assert.deepEqual(report.results, [{ slug: "approved", status: "ready" }]);
});

test("rejects symlinked directories, input files, receipts, and inbox", async (t) => {
  const inbox = await inboxFor(t);
  const external = await inboxFor(t);
  const dir = await drop(external, "linked");
  await fs.symlink(dir, path.join(inbox, "linked"));
  for (const [name, filename] of [["review", "review.review.json"], ["payload", "payload.jsonld"], ["receipt", "promotion.receipt.json"], ["attempt", "promotion.attempt.json"]]) {
    const target = await drop(inbox, name);
    const file = path.join(target, filename);
    await fs.rm(file, { force: true });
    await fs.symlink(path.join(dir, "linked.review.json"), file);
  }
  const report = await promoteApproved({ inbox, promote: () => assert.fail("Symlink promotion") });
  assert.equal(report.attempted, 0);
  assert.equal(report.skipped, 5);
  const alias = path.join(external, "alias");
  await fs.symlink(inbox, alias);
  await assert.rejects(promoteApproved({ inbox: alias }), /real directory/);
});

test("bounds JSON size and validates limits", async (t) => {
  const inbox = await inboxFor(t);
  const dir = await drop(inbox, "oversized");
  await fs.writeFile(path.join(dir, "oversized.review.json"), " ".repeat(4 * 1024 * 1024 + 1));
  assert.equal((await promoteApproved({ inbox, promote: () => assert.fail("Oversized promotion") })).skipped, 1);
  for (const limit of [0, 21, 1.5, "5", NaN]) await assert.rejects(promoteApproved({ inbox, limit }), /1 to 20/);
});

test("prioritizes unreceipted approvals then sorts by slug, with bounded attempts", async (t) => {
  const inbox = await inboxFor(t);
  const dir = await drop(inbox, "a-receipted");
  await fs.writeFile(path.join(dir, "promotion.receipt.json"), "{}");
  await drop(inbox, "c-new");
  await drop(inbox, "b-new");
  const calls = [];
  await promoteApproved({ inbox, limit: 1, promote: async (value) => { calls.push(value.slug); return promoted(); } });
  assert.deepEqual(calls, ["b-new"]);
});

test("limit one rotates past a failed approval using private persisted attempt state", async (t) => {
  const inbox = await inboxFor(t);
  const firstDir = await drop(inbox, "a-fails");
  await drop(inbox, "b-succeeds");
  const calls = [];
  const promote = async (value) => {
    const attemptPath = path.join(path.dirname(value.file), "promotion.attempt.json");
    const attempt = JSON.parse(await fs.readFile(attemptPath, "utf8"));
    assert.ok(Number.isFinite(Date.parse(attempt.attemptedAt)));
    assert.equal((await fs.stat(attemptPath)).mode & 0o777, 0o600);
    calls.push(value.slug);
    if (value.slug === "a-fails") throw new Error("Share failed");
    return promoted();
  };
  assert.equal((await promoteApproved({ inbox, limit: 1, promote })).failed, 1);
  const before = await fs.readFile(path.join(firstDir, "promotion.attempt.json"), "utf8");
  await promoteApproved({ inbox, dryRun: true, limit: 1, promote: () => assert.fail("Dry-run promotion") });
  assert.equal(await fs.readFile(path.join(firstDir, "promotion.attempt.json"), "utf8"), before);
  assert.equal((await promoteApproved({ inbox, limit: 1, promote })).promoted, 1);
  assert.deepEqual(calls, ["a-fails", "b-succeeds"]);
  assert.deepEqual((await fs.readdir(firstDir)).sort(), ["a-fails.jsonld", "a-fails.review.json", "promotion.attempt.json"]);
});

test("malformed attempt state fails closed without blocking valid approvals", async (t) => {
  const inbox = await inboxFor(t);
  for (const [index, state] of ["{broken", "null", "{}", '{"attemptedAt":"invalid"}', '{"attemptedAt":123}'].entries()) {
    const dir = await drop(inbox, `invalid-${index}`);
    await fs.writeFile(path.join(dir, "promotion.attempt.json"), state);
  }
  await drop(inbox, "valid");
  const calls = [];
  const report = await promoteApproved({ inbox, promote: async (value) => { calls.push(value.slug); return promoted(); } });
  assert.deepEqual(calls, ["valid"]);
  assert.equal(report.skipped, 5);
  assert.equal(report.promoted, 1);
});

test("oldest attempt precedes newer attempts regardless of slug", async (t) => {
  const inbox = await inboxFor(t);
  for (const [name, attemptedAt] of [["a-newer", "2026-10-02T00:00:00.000Z"], ["z-older", "2026-10-01T00:00:00.000Z"]]) {
    const dir = await drop(inbox, name);
    await fs.writeFile(path.join(dir, "promotion.attempt.json"), JSON.stringify({ attemptedAt }));
  }
  const report = await promoteApproved({ inbox, limit: 1, dryRun: true });
  assert.deepEqual(report.results, [{ slug: "z-older", status: "ready" }]);
});

test("scan stops after 1000 direct entries", async (t) => {
  const inbox = await inboxFor(t);
  await Promise.all(Array.from({ length: 1001 }, (_, index) => fs.writeFile(path.join(inbox, `entry-${index}`), "")));
  const report = await promoteApproved({ inbox, dryRun: true });
  assert.equal(report.scanned, 1000);
  assert.equal(report.truncated, true);
});
