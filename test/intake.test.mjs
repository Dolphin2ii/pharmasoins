import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { draft } from "../scripts/intake.mjs";

const root = path.resolve(import.meta.dirname, "..");

test("draft stays unreviewed and rewrites nothing public", () => {
  const payload = draft({ name: "note-test", source: "file://note.txt", text: "Ligne directrice publique sur le suivi du RNI, sans patient.", mediaType: "text/plain" });
  const entity = payload["@graph"][0];
  assert.equal(entity.reviewStatus, "draft");
  assert.equal(entity.needsHumanReview, true);
  assert.equal(entity["@id"], "https://aipharmagent.com/ka/note-test/doc");
});

test("intake dry-run accepts text and rejects a foreign URL", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "aipharm-in-"));
  writeFileSync(path.join(dir, "suivi.txt"), "Extrait public: le pharmacien espace les RNI lorsque la dose de warfarine se stabilise. Ceci est un texte de test.");
  const ok = spawnSync(process.execPath, ["scripts/intake.mjs", "--dry-run", "--file", path.join(dir, "suivi.txt"), "--slug", "suivi-test"], { cwd: root, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  const summary = JSON.parse(ok.stdout);
  assert.equal(summary.contextGraphId, "aipharmagent");
  assert.equal(summary.shared, false);
  const bad = spawnSync(process.execPath, ["scripts/intake.mjs", "--dry-run", "--url", "https://example.com/guide"], { cwd: root, encoding: "utf8" });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /not an allowed/);
});

test("an oversized document is split into deterministic <= 256 KiB parts sharing one source identity", async () => {
  const { ingest, MAX_DRAFT_BYTES } = await import("../scripts/intake.mjs");
  const { readFileSync, readdirSync, existsSync } = await import("node:fs");
  const inbox = mkdtempSync(path.join(tmpdir(), "aipharm-split-"));
  const line = "Le pharmacien vérifie la posologie, la surveillance et les contre-indications avant de poursuivre. ";
  const text = line.repeat(Math.ceil((300 * 1024) / line.length));
  const calls = [];
  const request = async (method, route, body) => {
    calls.push({ method, route, body });
    return {};
  };
  const result = await ingest({ text, name: "gros-document", source: "https://www.inesss.qc.ca/gros-document.html" }, { inbox, request });
  assert.ok(Array.isArray(result.parts) && result.parts.length >= 2, `expected parts, got ${JSON.stringify(result.slug)}`);
  assert.equal(result.slug, result.parts[0].replace(/-part\d+of\d+$/, ""));
  const hashes = new Set();
  const sources = new Set();
  for (const [index, part] of result.parts.entries()) {
    const file = path.join(inbox, part, `${part}.jsonld`);
    const bytes = readFileSync(file);
    assert.ok(bytes.length <= MAX_DRAFT_BYTES, `${part} is ${bytes.length} bytes`);
    const payload = JSON.parse(bytes.toString("utf8"));
    assert.ok(payload["@graph"].length > 0);
    for (const entity of payload["@graph"]) {
      assert.equal(entity.reviewStatus, "draft");
      assert.equal(entity.partCount, result.parts.length);
      assert.equal(entity.partIndex, index + 1);
      assert.match(entity["@id"], new RegExp(`/ka/${part}/`));
      hashes.add(entity.sourceSha256);
      sources.add(JSON.stringify(entity.sourceDocument));
    }
    assert.match(part, new RegExp(`-part${index + 1}of${result.parts.length}$`));
    assert.ok(existsSync(path.join(inbox, part, "intake.receipt.json")), `${part} receipt`);
  }
  assert.equal(hashes.size, 1, "every part keeps the same source sha256");
  assert.equal(sources.size, 1, "every part keeps the same sourceDocument");
  // The raw original is stored once, not once per part.
  assert.equal(readdirSync(path.join(inbox, result.parts[0])).includes("raw.txt"), true);
  assert.equal(readdirSync(path.join(inbox, result.parts[1])).includes("raw.txt"), false);
  assert.ok(calls.some((call) => call.route === "/api/knowledge-assets" && call.body.name === result.parts[1]));
});

test("a 240-242 KiB source still writes every part under 256 KiB on disk", async () => {
  const { ingest, MAX_DRAFT_BYTES } = await import("../scripts/intake.mjs");
  const { readFileSync } = await import("node:fs");
  const HARD = 256 * 1024;
  assert.equal(MAX_DRAFT_BYTES, HARD);
  const line = "Le pharmacien vérifie la posologie, la surveillance et les contre-indications avant de poursuivre. ";
  for (const kib of [240, 242]) {
    const inbox = mkdtempSync(path.join(tmpdir(), `aipharm-${kib}-`));
    const text = line.repeat(Math.ceil((kib * 1024) / line.length));
    const request = async () => ({});
    const result = await ingest({ text, name: `gros-${kib}`, source: "https://www.inesss.qc.ca/gros.html" }, { inbox, request });
    const parts = result.parts ?? [result.slug];
    assert.ok(parts.length >= 2, `${kib} KiB should split, got ${parts.length}`);
    for (const part of parts) {
      const file = path.join(inbox, part, `${part}.jsonld`);
      const bytes = readFileSync(file);
      assert.ok(bytes.length <= HARD, `${part} wrote ${bytes.length} bytes`);
      // Both the review and publication stages read this exact file with the same 256 KiB bound.
      const parsed = JSON.parse(bytes.toString("utf8"));
      assert.ok(parsed["@graph"].length > 0);
      assert.equal(parsed["@graph"][0].partCount, parts.length);
    }
  }
});
