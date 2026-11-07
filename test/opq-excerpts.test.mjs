import test from "node:test";
import assert from "node:assert/strict";
import { pageInput, processPages, SOURCES } from "../scripts/opq-excerpts.mjs";
import { draft, ingest } from "../scripts/intake.mjs";

const original = { id: "exercise", url: SOURCES.exercise, originalSha256: "a".repeat(64), totalPages: 27 };
const safe = "Synthetic professional source discussion without any personal records or identifiers.";

test("OPQ selected excerpt retains original page citation, URI and PDF hash", async () => {
  const input = pageInput(original, 17, safe);
  const entities = draft({ ...input, mediaType: "text/plain" })["@graph"];
  assert.equal(entities.length, 1);
  assert.equal(entities[0].pageNumber, 17);
  assert.equal(entities[0].citation, `${original.url}#page=17`);
  assert.match(entities[0].sourceQuote, new RegExp(original.originalSha256));
  assert.match(entities[0].sourceQuote, /Acquisition grants no reuse rights/);
  assert.equal(entities[0].reviewStatus, "draft");
  const report = await processPages({ original, pages: [17], readPage: async () => safe });
  assert.equal(report.results[0].status, "dry-run");
  assert.equal(report.shared, false);
  assert.equal(report.clinicalApproval, false);
});

test("OPQ refuses synthetic PHI page and continues safe pages without leaking diagnostics", async () => {
  const phi = "Patient: Syntheticperson";
  const called = [];
  const report = await processPages({ original, pages: [1, 2, 3], stage: true, readPage: async (page) => page === 1 ? phi : safe,
    intake: async (input, options) => {
      called.push(options);
      if (called.length === 1) throw new Error(`External failure ${phi}`);
      return { layer: "working-memory", shared: false, idempotent: true, version: "synthetic" };
    },
  });
  assert.deepEqual(report.results.map((r) => r.status), ["blocked", "blocked", "written"]);
  assert.deepEqual(called, [{ dryRun: false }, { dryRun: false }]);
  assert.equal(report.results[2].idempotent, true);
  assert.ok(!JSON.stringify(report).includes("Syntheticperson"));
  assert.equal(report.shared, false);
  await assert.rejects(ingest(pageInput(original, 1, phi), { dryRun: true }), /Possible PHI/);
});

test("OPQ caps selection and rejects blank, multi-page or invalid provenance input", async () => {
  await assert.rejects(processPages({ original, pages: Array.from({ length: 11 }, (_, i) => i + 1) }), /1..10/);
  await assert.rejects(processPages({ original, pages: [1, 1] }), /distinct/);
  assert.throws(() => pageInput(original, 1, ""), /OCR/);
  assert.throws(() => pageInput(original, 1, `${safe}\f${safe}`), /Invalid/);
  assert.throws(() => pageInput({ ...original, originalSha256: "bad" }, 1, safe), /provenance/);
  let called = false;
  const report = await processPages({ original: { ...original, metadataBlocked: true }, pages: [1], readPage: async () => { called = true; return safe; } });
  assert.equal(called, false);
  assert.equal(report.results[0].status, "blocked");
});

test("OPQ rejects any intake receipt that does not confirm private WM", async () => {
  const report = await processPages({ original, pages: [1], readPage: async () => safe, intake: async () => ({ shared: true, layer: "shared" }) });
  assert.equal(report.results[0].status, "blocked");
});
