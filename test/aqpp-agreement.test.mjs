import test from "node:test";
import assert from "node:assert/strict";
import { PDF_HASH, SOURCE, splitPages, pageInput, processPages } from "../scripts/aqpp-agreement.mjs";
import { draft, ingest } from "../scripts/intake.mjs";

test("every page including final page is preserved; missing pages fail closed", () => {
  assert.deepEqual(splitPages("one\ftwo\f", 2), ["one", "two"]);
  assert.throws(() => splitPages("one\f", 2), /Incomplete/);
  assert.throws(() => splitPages("one\f \f", 2), /Incomplete/);
});

test("intake draft retains original page citation and explicit original hash", () => {
  const input = pageInput(91, "Annexe III", "OCR candidate tariff table");
  const graph = draft({ name: "test", source: SOURCE, text: input.text, mediaType: "text/plain" })["@graph"];
  assert.equal(graph.length, 1);
  assert.equal(graph[0].pageNumber, 91);
  assert.equal(graph[0].citation, `${SOURCE}#page=91`);
  assert.match(graph[0].sourceQuote, new RegExp(PDF_HASH));
  assert.match(graph[0].sourceQuote, /NOT THE SIGNED AGREEMENT/);
  assert.equal(graph[0].reviewStatus, "draft");
  assert.equal(graph[0].needsHumanReview, true);
});

test("dry-run default, five-page bound, no sharing, checkpoints and idempotent retry inputs", async () => {
  const calls = [];
  const intake = async (input, options) => { calls.push({ input, options }); return { shared: false, version: "stable" }; };
  const pages = Array.from({ length: 6 }, (_, i) => `Original page ${i + 1}`);
  const dry = await processPages({ pages, intake });
  assert.equal(dry.results.length, 5);
  assert.ok(calls.every(({ options }) => options.dryRun));
  await assert.rejects(processPages({ pages, limit: 6, intake }), /limit/);
  const checkpoint = { sourceHash: PDF_HASH, pages: {} };
  let saves = 0;
  const settings = { pages, intake, stage: true, checkpoint, save: async () => saves++ };
  await processPages(settings);
  const previous = calls.slice(-5).map(({ input }) => input);
  await processPages(settings);
  assert.deepEqual(calls.slice(-5).map(({ input }) => input), previous);
  assert.equal(saves, 10);
  assert.equal(Object.keys(checkpoint.pages).length, 5);
  assert.ok(calls.slice(-5).every(({ options }) => options.dryRun === false));
});

test("privacy guard unchanged; a synthetic case date is blocked, not silently removed", async () => {
  await assert.rejects(ingest(pageInput(19, "Patient: Example. DDN : 1978-07-15. This is a fictional teaching case."), { dryRun: true }), /PHI/);
});

test("failures checkpoint separately, image-only content cannot masquerade as complete", async () => {
  const pages = Array.from({ length: 32 }, () => "Source page text");
  const result = await processPages({ pages, start: 30, limit: 1, intake: async () => { throw new Error("must not reach intake"); } });
  assert.equal(result.results[0].status, "blocked");
  assert.match(result.results[0].error, /OCR/);
  const unsafe = await processPages({ pages: ["Source"], intake: async () => ({ shared: true }) });
  assert.equal(unsafe.results[0].status, "blocked");
});
