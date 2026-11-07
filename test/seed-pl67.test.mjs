import test from "node:test";
import assert from "node:assert/strict";
import { PL67_MANIFEST, PL67_SOURCES, seedPl67 } from "../scripts/seed-pl67.mjs";

const receipt = { layer: "working-memory", shared: false, status: "written" };

test("bounded audited corpus preserves legal timing and separates guidance", () => {
  assert.equal(PL67_MANIFEST.asOf, "2026-10-29");
  assert.equal(PL67_SOURCES.length, 5);
  assert.deepEqual(PL67_SOURCES.map((source) => source.id), ["S1", "S2", "S3", "S4-landing", "S4"]);
  assert.ok(Object.isFrozen(PL67_SOURCES));
  assert.ok(PL67_SOURCES.every(Object.isFrozen));
  for (const source of PL67_SOURCES) {
    const url = new URL(source.url);
    assert.equal(url.protocol, "https:");
    assert.ok(["www.opq.org", "www.publicationsduquebec.gouv.qc.ca"].includes(url.hostname));
    assert.ok(source.documentKind && source.legalStatus && source.provenance);
  }
  assert.equal(PL67_SOURCES[0].effectiveDate, null);
  assert.equal(PL67_SOURCES[1].legalStatus, "published_scheduled_not_yet_in_force");
  assert.equal(PL67_SOURCES[1].effectiveDate, "2026-12-09");
  assert.equal(PL67_SOURCES[2].effectiveDate, null);
  assert.equal(PL67_MANIFEST.clinicalApproval, false);
  assert.equal(PL67_MANIFEST.shared, false);
});

test("dry run plans exact sources without intake, network or writes", async () => {
  const report = await seedPl67({ dryRun: true, ingest: () => assert.fail("dry run called intake") });
  assert.equal(report.planned.length, 5);
  assert.equal(report.ingested.length, 0);
  assert.equal(report.errors.length, 0);
  assert.equal(report.shared, false);
});

test("uses only URL intake; successful retries are delegated to intake receipts", async () => {
  const staged = new Set();
  let writes = 0;
  const ingest = async (input, options) => {
    const source = PL67_SOURCES.find((source) => source.url === input.url);
    assert.deepEqual(input, { url: source.url, source: source.url, name: source.name });
    assert.deepEqual(options, { dryRun: false });
    const idempotent = staged.has(input.url);
    if (!idempotent) { staged.add(input.url); writes++; }
    return { ...receipt, idempotent };
  };
  const first = await seedPl67({ ingest });
  const second = await seedPl67({ ingest });
  assert.equal(first.ingested.length, 5);
  assert.equal(writes, 5);
  assert.ok(second.ingested.every((result) => result.idempotent));
  for (const report of [first, second]) {
    assert.equal(report.layer, "working-memory");
    assert.equal(report.shared, false);
    assert.equal(report.clinicalApproval, false);
    assert.equal(report.reviewStatus, "human_review");
  }
});

test("Gazette cap failure is independent, explicit and retried on next run", async () => {
  let fail = true;
  const attempts = [];
  const ingest = async ({ url }) => {
    attempts.push(url);
    if (fail && url === PL67_SOURCES[1].url) throw new Error("Source exceeds 8 MB");
    return receipt;
  };
  const first = await seedPl67({ ingest });
  assert.equal(first.ingested.length, 4);
  assert.equal(first.errors.length, 1);
  assert.equal(first.errors[0].id, "S2");
  assert.equal(first.errors[0].error, "Source exceeds 8 MB");
  assert.match(first.errors[0].suggestion, /5398–5405/);
  assert.match(first.errors[0].suggestion, /original-file hash/);
  fail = false;
  const second = await seedPl67({ ingest });
  assert.equal(second.errors.length, 0);
  assert.equal(second.ingested.length, 5);
  assert.equal(attempts.filter((url) => url === PL67_SOURCES[1].url).length, 2);
});

test("does not label nonprivate intake results as staged", async () => {
  const report = await seedPl67({ ingest: async () => ({ ...receipt, shared: true }) });
  assert.equal(report.ingested.length, 0);
  assert.equal(report.errors.length, 5);
  assert.match(report.errors[0].error, /private working-memory/);
});
