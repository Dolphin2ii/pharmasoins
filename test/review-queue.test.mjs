import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { evidenceFor, validateResult, parseEvents, reviewQueue, runCurator } from "../scripts/review-queue.mjs";

const quote = "The source explicitly describes a clinical limitation.";
const payload = () => ({ "@graph": [{ "@type": "pharm:SourceDraft", sourceDocument: { "@id": "urn:test:public" }, sourceQuote: quote, pageNumber: 2, reviewStatus: "draft", needsHumanReview: true }] });
async function sourceReceipt(dir, slug, value) {
  await fs.writeFile(path.join(dir, "intake.receipt.json"), JSON.stringify({ contextGraphId: "aipharmagent", slug, payloadHash: createHash("sha256").update(JSON.stringify(value)).digest("hex"), status: "written", layer: "working-memory", shared: false }));
}
const answer = () => ({ candidates: [{ claim: "A limitation is described.", topic: "Monitoring", jurisdiction: "unknown", effectiveDate: null, uncertainty: "Authority and current validity require human review.", evidence: [{ segment: 0, pageNumber: 2, quote }] }], warnings: [] });
const events = (result) => [JSON.stringify({ type: "text", part: { text: JSON.stringify(result) } }), JSON.stringify({ type: "step_finish", part: { reason: "stop" } })].join("\n");

test("validates exact quotations, bounds, pages and forbidden fields", () => {
  const segments = evidenceFor(payload());
  assert.deepEqual(validateResult(answer(), segments), answer());
  for (const change of [a => a.candidates[0].evidence[0].quote = "An invented quotation.", a => a.candidates[0].evidence[0].pageNumber = 1, a => a.candidates[0].evidence[0].segment = -1, a => a.status = "pass", a => a.candidates[0].claim = "x".repeat(2001), a => a.candidates[0].evidence = []]) {
    const a = answer(); change(a); assert.throws(() => validateResult(a, segments));
  }
  const privateDraft = payload(); privateDraft["@graph"][0].sourceQuote = "Patient Tremblay, NAM ABCD12345678.";
  assert.throws(() => evidenceFor(privateDraft), /PHI/);
  const missingPage = payload(); delete missingPage["@graph"][0].pageNumber;
  assert.equal(evidenceFor(missingPage)[0].pageNumber, null);
});

test("effectiveDate is null or an exact calendar date", () => {
  const segments = evidenceFor(payload());
  for (const date of [null, "2024-02-29", "2026-12-09", "2000-02-29", "0001-01-01"]) {
    const result = answer(); result.candidates[0].effectiveDate = date;
    assert.equal(validateResult(result, segments).candidates[0].effectiveDate, date);
  }
  for (const date of ["unknown", "", " 2026-12-09", "2026-12-09\n", "2026-02-29", "1900-02-29", "2026-04-31", "0000-01-01", "2026-13-01", "2026-1-01", "2026-12-09T00:00:00Z", 20261209, undefined]) {
    const result = answer(); result.candidates[0].effectiveDate = date;
    assert.throws(() => validateResult(result, segments), /effectiveDate/, String(date));
  }
});

test("parses CLI text parts, not the event wrapper; rejects tools and incomplete output", () => {
  assert.deepEqual(parseEvents(events(answer())), answer());
  assert.deepEqual(parseEvents(JSON.stringify({ type: "text", part: { text: JSON.stringify(answer()) } })), answer());
  assert.throws(() => parseEvents(JSON.stringify({ type: "text", part: { text: "{" } })), SyntaxError);
  assert.throws(() => parseEvents(""), /Incomplete/);
  assert.throws(() => parseEvents(events(answer()) + '\n{"type":"tool_use"}'), /tool/);
  assert.throws(() => parseEvents(events(answer()).replace('"stop"', '"length"')), /normally/);
});

test("separate review-needed proposal is content-idempotent and never alters draft or review receipt", async () => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-test-");
  try {
    const dir = path.join(inbox, "sample"); await fs.mkdir(dir);
  await fs.mkdir(path.join(inbox, "candidate-prepared"));
    const draftPath = path.join(dir, "sample.jsonld");
    const original = JSON.stringify(payload()); await fs.writeFile(draftPath, original); await sourceReceipt(dir, "sample", payload());
    let calls = 0;
    const run = async (prompt) => { calls++; assert.equal(JSON.parse(prompt).segments[0].text, quote); return answer(); };
    const first = await reviewQueue({ inbox, run });
    assert.equal(first.length, 1, "prepared candidates are not re-extracted as source drafts");
    assert.equal(first[0].status, "review-needed");
    const saved = JSON.parse(await fs.readFile(first[0].proposalPath, "utf8"));
    assert.equal(saved.needsHumanReview, true);
    assert.equal(saved.status, "review-needed");
    assert.equal((await fs.stat(first[0].proposalPath)).mode & 0o777, 0o600);
    assert.equal((await reviewQueue({ inbox, run }))[0].idempotent, true);
    assert.equal(calls, 1);
    assert.equal(await fs.readFile(draftPath, "utf8"), original);
    await assert.rejects(fs.stat(path.join(dir, "sample.review.json")), { code: "ENOENT" });
    const changed = payload(); changed["@graph"][0].name = "changed";
    await fs.writeFile(draftPath, JSON.stringify(changed)); await sourceReceipt(dir, "sample", changed);
    assert.equal((await reviewQueue({ inbox, run }))[0].status, "review-needed");
    assert.equal(calls, 2);
  } finally { await fs.rm(inbox, { recursive: true, force: true }); }
});

test("batch limit, malformed evidence and input bounds fail closed", async () => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-test-");
  try {
    for (const name of ["a", "b", "c"]) { await fs.mkdir(path.join(inbox, name)); await fs.writeFile(path.join(inbox, name, `${name}.jsonld`), JSON.stringify(payload())); await sourceReceipt(path.join(inbox, name), name, payload()); }
    let calls = 0;
    const results = await reviewQueue({ inbox, run: async () => { calls++; return { candidates: [], warnings: ["Insufficient source."] }; } });
    assert.equal(calls, 2); assert.equal(results.length, 2);
    await fs.writeFile(path.join(inbox, "c", "c.jsonld"), " ".repeat(256 * 1024 + 1));
    assert.match((await reviewQueue({ inbox, slug: "c", run: async () => { throw new Error("must not call"); } }))[0].error, /256 KiB/);
    await assert.rejects(reviewQueue({ inbox, slug: "../outside" }), /slug/);
    await assert.rejects(reviewQueue({ inbox, max: 0 }), /max/);
  } finally { await fs.rm(inbox, { recursive: true, force: true }); }
});

test("failed earlier drafts do not starve later drafts across bounded runs", async () => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-fairness-");
  try {
    for (const name of ["a", "b"]) {
      await fs.mkdir(path.join(inbox, name));
      await fs.writeFile(path.join(inbox, name, `${name}.jsonld`), JSON.stringify(payload())); await sourceReceipt(path.join(inbox, name), name, payload());
    }
    let calls = 0;
    const run = async () => {
      calls++;
      if (calls === 1) {
        const pending = JSON.parse(await fs.readFile(path.join(inbox, "a", "curator.attempt.json"), "utf8"));
        assert.ok(pending.lastAttemptAt > 0);
        assert.equal(pending.error, null);
        throw new Error("Source extraction failed");
      }
      return answer();
    };
    const first = await reviewQueue({ inbox, max: 1, run });
    assert.equal(first[0].slug, "a");
    assert.equal(first[0].status, "error");
    const receiptPath = path.join(inbox, "a", "curator.attempt.json");
    const receipt = JSON.parse(await fs.readFile(receiptPath, "utf8"));
    assert.equal(receipt.error, "Source extraction failed");
    assert.equal((await reviewQueue({ inbox, slug: 'a', max: 1, run }))[0].status, 'retry-deferred');
    assert.equal(calls, 1);
    assert.equal((await fs.stat(receiptPath)).mode & 0o777, 0o600);
    const second = await reviewQueue({ inbox, max: 1, run });
    assert.equal(second[0].slug, "b");
    assert.equal(second[0].status, "review-needed");
    assert.equal(calls, 2);
    await fs.writeFile(receiptPath, JSON.stringify({ ...receipt, status: 'running', nextAttemptAt: 0 }));
    assert.equal((await reviewQueue({ inbox, slug: 'a', max: 1, run }))[0].status, 'retry-deferred');
    assert.equal(calls, 2);
    // A run killed mid-call leaves a stale 'running' receipt; it must not wedge the draft forever.
    await fs.writeFile(receiptPath, JSON.stringify({ ...receipt, status: 'running', nextAttemptAt: 0, lastAttemptAt: 1 }));
    assert.equal((await reviewQueue({ inbox, slug: 'a', max: 1, run }))[0].status, 'review-needed');
    assert.equal(calls, 3);
    const saved = JSON.parse(await fs.readFile(second[0].proposalPath, "utf8"));
    assert.equal(saved.needsHumanReview, true);
    assert.equal(saved.status, "review-needed");
    assert.equal((await reviewQueue({ inbox, slug: "b", max: 1, run }))[0].idempotent, true);
    assert.equal(calls, 3);
  } finally { await fs.rm(inbox, { recursive: true, force: true }); }
});

test("one correction retry uses exact source segments and accepts only a fully valid proposal", async () => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-correction-");
  try {
    const dir = path.join(inbox, "sample"); await fs.mkdir(dir);
    const draft = payload();
    const exact = "A legal\u00a0condition applies.\nUnrelated PDF column.\nA further condition applies.";
    draft["@graph"][0].sourceQuote = exact;
    await fs.writeFile(path.join(dir, "sample.jsonld"), JSON.stringify(draft)); await sourceReceipt(dir, "sample", draft);
    let calls = 0;
    const result = await reviewQueue({ inbox, timeoutMs: 1234, run: async (prompt, options) => {
      calls++;
      const envelope = JSON.parse(prompt);
      assert.equal(options.timeoutMs, 1234);
      assert.equal(envelope.segments[0].text, exact);
      const response = answer();
      if (calls === 1) {
        assert.equal(envelope.correction, undefined);
        response.candidates[0].evidence[0].quote = "A legal condition applies.";
      } else {
        assert.match(envelope.correction, /candidates\[0\]\.evidence\[0\]\.quote/);
        assert.match(envelope.correction, /segments\[0\]\.text/);
        assert.match(envelope.correction, /Never fuzzy-match/);
        assert.ok(!envelope.correction.includes("A legal"), "diagnostics must not echo rejected quotations");
        response.candidates[0].evidence[0].quote = exact.slice(0, 25);
      }
      return response;
    } });
    assert.equal(calls, 2);
    assert.equal(result[0].status, "review-needed");
    const proposal = JSON.parse(await fs.readFile(result[0].proposalPath, "utf8"));
    assert.equal(proposal.needsHumanReview, true);
    assert.equal(proposal.status, "review-needed");
    assert.equal(proposal.result.candidates[0].evidence[0].quote, exact.slice(0, 25));
    assert.ok(!(await fs.readdir(dir)).some(name => name.endsWith(".review.json")));
  } finally { await fs.rm(inbox, { recursive: true, force: true }); }
});

test("two invalid responses reject the whole batch without proposal or source leakage", async () => {
  for (const failure of ["quote", "approval"]) {
    const inbox = await fs.mkdtemp("/tmp/opencode/curator-invalid-");
    try {
      const dir = path.join(inbox, "sample"); await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, "sample.jsonld"), JSON.stringify(payload())); await sourceReceipt(dir, "sample", payload());
      let calls = 0;
      const result = await reviewQueue({ inbox, run: async () => {
        calls++;
        const response = answer();
        if (failure === "approval") response.status = "approved";
        else {
          const invalid = answer().candidates[0];
          invalid.evidence[0].quote = "SECRET invented quotation";
          response.candidates.push(invalid);
        }
        return response;
      } });
      assert.equal(calls, 2);
      assert.equal(result[0].status, "error");
      assert.match(result[0].error, /after one correction retry/);
      if (failure === "quote") assert.match(result[0].error, /candidates\[1\]\.evidence\[0\]\.quote/);
      assert.ok(!result[0].error.includes("SECRET"));
      const files = await fs.readdir(dir);
      assert.ok(!files.some(name => name.includes(".proposal.") || name.endsWith(".review.json")));
      const receipt = JSON.parse(await fs.readFile(path.join(dir, "curator.attempt.json"), "utf8"));
      assert.equal(receipt.error, result[0].error);
    } finally { await fs.rm(inbox, { recursive: true, force: true }); }
  }
});

test("a transient curator outage backs off and never quarantines a draft", async () => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-outage-");
  try {
    const dir = path.join(inbox, "sample"); await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "sample.jsonld"), JSON.stringify(payload())); await sourceReceipt(dir, "sample", payload());
    const receiptPath = path.join(dir, "curator.attempt.json");
    let calls = 0;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const [result] = await reviewQueue({ inbox, run: async () => { calls++; throw new Error("Curator endpoint returned HTTP 503"); } });
      assert.equal(result.status, "error");
      const receipt = JSON.parse(await fs.readFile(receiptPath, "utf8"));
      assert.equal(receipt.error, "Curator endpoint returned HTTP 503", "the outage is recorded honestly");
      assert.equal(receipt.quarantined, false, `retryable outage must not quarantine (attempt ${attempt})`);
      assert.equal(receipt.failures, 0);
      // Only the backoff clock is advanced; a later run sees an unchanged receipt identity.
      await fs.writeFile(receiptPath, JSON.stringify({ ...receipt, nextAttemptAt: 0, lastAttemptAt: 1 }));
    }
    assert.equal(calls, 3, "each run retried the same document instead of quarantining it");
    const [recovered] = await reviewQueue({ inbox, run: async () => answer() });
    assert.equal(recovered.status, "review-needed");
    assert.equal(JSON.parse(await fs.readFile(receiptPath, "utf8")).failures, 0);
  } finally { await fs.rm(inbox, { recursive: true, force: true }); }
});

test("a quarantine recorded for a transient outage is retried; a rejected proposal stays terminal", async () => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-legacy-");
  try {
    const dir = path.join(inbox, "sample"); await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "sample.jsonld"), JSON.stringify(payload())); await sourceReceipt(dir, "sample", payload());
    const receiptPath = path.join(dir, "curator.attempt.json");
    await reviewQueue({ inbox, run: async () => { throw new Error("Source extraction failed"); } });
    const receipt = JSON.parse(await fs.readFile(receiptPath, "utf8"));
    await fs.writeFile(receiptPath, JSON.stringify({ ...receipt, status: "failed", failures: 3, quarantined: true, nextAttemptAt: 0, lastAttemptAt: 1, error: "Curator endpoint returned HTTP 503" }));
    let calls = 0;
    const [retried] = await reviewQueue({ inbox, run: async () => { calls++; return answer(); } });
    assert.equal(calls, 1);
    assert.equal(retried.status, "review-needed");
    await fs.writeFile(receiptPath, JSON.stringify({ ...JSON.parse(await fs.readFile(receiptPath, "utf8")), status: "failed", failures: 3, quarantined: true, nextAttemptAt: 0, lastAttemptAt: 1, error: "Curator validation failed after one correction retry: candidates[0].claim: rejected" }));
    assert.equal((await reviewQueue({ inbox, run: async () => { calls++; return answer(); } }))[0].status, "quarantined");
    assert.equal(calls, 1, "a deterministic rejection is not retried");
  } finally { await fs.rm(inbox, { recursive: true, force: true }); }
});

test("a stale curator lock is taken over; a fresh one defers without touching the draft", async () => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-lock-");
  try {
    const dir = path.join(inbox, "sample"); await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "sample.jsonld"), JSON.stringify(payload())); await sourceReceipt(dir, "sample", payload());
    const lockPath = path.join(dir, ".curator.lock");
    await fs.writeFile(lockPath, "1\n");
    let calls = 0;
    assert.deepEqual(await reviewQueue({ inbox, run: async () => { calls++; return answer(); } }), [{ slug: "sample", status: "retry-deferred" }]);
    assert.equal(calls, 0);
    const old = (Date.now() - 31 * 60 * 1000) / 1000;
    await fs.utimes(lockPath, old, old);
    assert.equal((await reviewQueue({ inbox, run: async () => { calls++; return answer(); } }))[0].status, "review-needed");
    assert.equal(calls, 1);
    await assert.rejects(fs.stat(lockPath), { code: "ENOENT" });
  } finally { await fs.rm(inbox, { recursive: true, force: true }); }
});

test("exact quote guard rejects NBSP normalization and PDF column reflow", () => {
  const exact = "A legal\u00a0condition applies.\nOther column.\nA further condition applies.";
  const segments = [{ text: exact, pageNumber: 2 }];
  const valid = answer(); valid.candidates[0].evidence[0].quote = exact;
  assert.equal(validateResult(valid, segments), valid);
  for (const quote of [exact.replaceAll("\u00a0", " "), "A legal\u00a0condition applies.\nA further condition applies."]) {
    const invalid = answer(); invalid.candidates[0].evidence[0].quote = quote;
    assert.throws(() => validateResult(invalid, segments), /exact contiguous/);
  }
});

test("CLI timeout terminates bounded child invocation", async () => {
  const bin = await fs.mkdtemp("/tmp/opencode/curator-bin-");
  const oldPath = process.env.PATH;
  try {
    await fs.writeFile(path.join(bin, "opencode"), `#!/bin/sh
if [ "$1" = api ]; then
  node -e 'const b=JSON.parse(process.argv[1]);console.log(JSON.stringify({data:{id:"ses_synthetic",metadata:b.metadata,location:b.location}}))' "$5"
else
  exec sleep 30
fi
`, { mode: 0o700 });
    process.env.PATH = `${bin}:${oldPath}`;
    const configHome = path.join(bin, 'config');
    const installed = path.join(configHome, 'opencode/agents/aipharmagent-curator.md');
    await fs.mkdir(path.dirname(installed), { recursive: true });
    await fs.copyFile(path.resolve(import.meta.dirname, '../prompts/aipharmagent-curator.md'), installed);
    await assert.rejects(runCurator("{}", { timeoutMs: 30, configHome }), /timed out/);
  } finally { process.env.PATH = oldPath; await fs.rm(bin, { recursive: true, force: true }); }
});

test("optional inclusive endDate keeps legacy schema and rejects invalid ranges and bounds", () => {
  const segments = evidenceFor(payload());
  for (const endDate of [null, "2024-02-29", "2026-12-09"]) {
    const result = answer(); result.candidates[0].endDate = endDate;
    assert.equal(validateResult(result, segments).candidates[0].endDate, endDate);
  }
  const result = answer();
  assert.doesNotThrow(() => validateResult(result, segments));
  for (const endDate of [undefined, "2026-02-29", "0000-01-01", "2026-1-01", "2026-12-09\n", 20261209]) {
    result.candidates[0].endDate = endDate;
    assert.throws(() => validateResult(result, segments), /endDate/);
  }
  result.candidates[0].effectiveDate = "2026-12-09";
  result.candidates[0].endDate = "2026-12-08";
  assert.throws(() => validateResult(result, segments), /precede/);
  result.candidates[0].endDate = "2026-12-09";
  assert.doesNotThrow(() => validateResult(result, segments));
  for (const [field, max] of [["topic", 120], ["jurisdiction", 200]]) {
    const bounded = answer(); bounded.candidates[0][field] = "x".repeat(max);
    assert.doesNotThrow(() => validateResult(bounded, segments));
    bounded.candidates[0][field] += "x";
    assert.throws(() => validateResult(bounded, segments), new RegExp(field));
  }
  delete result.candidates[0].effectiveDate;
  assert.throws(() => validateResult(result, segments), /fields/);
});

test("prompt migration blocks silent re-extraction and preserves the existing proposal", async (t) => {
  const inbox = await fs.mkdtemp("/tmp/opencode/curator-migration-");
  t.after(() => fs.rm(inbox, { recursive: true, force: true }));
  const dir = path.join(inbox, "source"); await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, "source.jsonld"), JSON.stringify(payload())); await sourceReceipt(dir, "source", payload());
  const [first] = await reviewQueue({ inbox, run: async () => answer() });
  const previous = JSON.parse(await fs.readFile(first.proposalPath, "utf8"));
  previous.promptVersion = "0".repeat(64);
  const oldPath = path.join(dir, `curator-${"0".repeat(64)}.proposal.json`);
  const oldText = JSON.stringify(previous);
  await fs.rename(first.proposalPath, oldPath);
  await fs.writeFile(oldPath, oldText);
  let calls = 0;
  const [blocked] = await reviewQueue({ inbox, run: async () => { calls++; return answer(); } });
  assert.equal(calls, 0);
  assert.match(blocked.error, /resolve migration manually/);
  assert.equal(await fs.readFile(oldPath, "utf8"), oldText);
  assert.equal((await fs.readdir(dir)).filter(name => name.endsWith(".proposal.json")).length, 1);
});
