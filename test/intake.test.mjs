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
