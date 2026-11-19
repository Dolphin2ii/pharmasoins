import test from "node:test";
import assert from "node:assert/strict";
import { selectPages, makeExtract, phiCategories, extractPl67 } from "../scripts/extract-pl67.mjs";
import { ingest } from "../scripts/intake.mjs";

const law = [
  "LOI SUR LA PHARMACIE\n48. Texte\n       16\n",
  "51. L’article 17 de cette loi est modifié\n       17\n",
  "Modification de pharmacie\n       18\n",
  ...Array.from({ length: 5 }, (_, i) => `Autre page\n       ${19 + i}\n`),
  "83. Dispositions transitoires\n       24\n",
  "87. La présente loi entre en vigueur le 7 novembre 2024\n       25\n",
].join("\f") + "\f\f";
const gazette = (kind) => {
  const first = kind === "1340" ? 5398 : 5402;
  const count = kind === "1340" ? 4 : 3;
  return Array.from({ length: count }, (_, i) => `Partie 2 GAZETTE OFFICIELLE DU QUÉBEC   ${first + i}\n${i === 0 ? `Décret ${kind}-2026, 19 août 2026      autre colonne\n` : ""}${i === count - 1 ? `autre colonne      ${kind === "1340" ? 19 : 8}. Le présent règlement entre en vigueur le\n9 décembre 2026.\n` : "Texte du règlement\n"}`).join("\f") + "\f";
};

test("statute selects pharmacy and commencement pages, not trailing blank pages", () => {
  const pages = selectPages(law, "law");
  assert.deepEqual(pages.map(({ pdfPage, printedPage }) => [pdfPage, printedPage]), [[1, 16], [2, 17], [3, 18], [9, 24], [10, 25]]);
  assert.throws(() => selectPages(law.replace("51. L’article", "52. L’article"), "law"), /Missing or ambiguous/);
  assert.throws(() => selectPages(law + "\f" + law.split("\f")[1], "law"), /Missing or ambiguous/);
  assert.throws(() => selectPages(law.replace("       18", "       99"), "law"), /printed page 18/);
});

for (const kind of ["1340", "1341"]) test(`decree ${kind} requires exact unique heading, page labels and commencement`, () => {
  const text = gazette(kind);
  assert.equal(selectPages(text, kind).length, kind === "1340" ? 4 : 3);
  assert.throws(() => selectPages(text.replace("19 août", "20 août"), kind), /Missing or ambiguous decree/);
  assert.throws(() => selectPages(text + "\f" + text.split("\f")[0], kind), /Missing or ambiguous/);
  assert.throws(() => selectPages(text.replace("Le présent règlement", "Ce règlement"), kind), /commencement/);
});

test("every extract page preserves original URL, hash and original page mapping", async () => {
  const pages = selectPages(law, "law");
  const url = "https://www.publicationsduquebec.gouv.qc.ca/law.pdf";
  const hash = "a".repeat(64);
  const text = makeExtract(pages, { url, originalSha256: hash, kind: "law" });
  for (const [i, page] of text.split("\f").entries()) {
    assert.ok(page.includes(`Original PDF SHA256: ${hash}`));
    assert.ok(page.includes(`Original citation: ${url}#page=${pages[i].pdfPage}`));
    assert.ok(page.includes(`printed page: ${pages[i].printedPage}`));
  }
  const receipt = await ingest({ text, source: url, name: "pl67-law-extract" }, { dryRun: true });
  assert.equal(receipt.shared, false);
  assert.equal(receipt.layer, "working-memory");
  await assert.rejects(ingest({ text: text + "\nPatient Tremblay", source: url }, { dryRun: true }), /Possible PHI/);
});

test("PHI diagnostics expose categories, never matched content", () => {
  assert.deepEqual(phiCategories("Patient Tremblay"), ["capitalized_patient_name"]);
  assert.deepEqual(phiCategories("patient : Tremblay"), ["labelled_patient_name"]);
  assert.deepEqual(phiCategories("ABCD12345678"), ["health_card_identifier"]);
  assert.deepEqual(phiCategories("DOB: 2000-01-01"), ["labelled_birth_date"]);
  assert.deepEqual(phiCategories("un patient doit consulter"), []);
});

test("a failed kind never replays its settled reservation into the next kind", async () => {
  let reserved = 0;
  const seen = [];
  const report = await extractPl67({
    dryRun: false,
    acquireSource: async () => ({ text: "", originalSha256: "a".repeat(64), originalFile: "/tmp/opencode/synthetic.pdf", originalBytes: 5 }),
    selectPages: () => [],
    reserve: async () => ({ id: `r${++reserved}` }),
    ingest: async (input, options, { reservation }) => {
      seen.push(reservation.id);
      if (input.name === "pl67-1340-extract") throw new Error("synthetic conversion failure");
      return { shared: false, layer: "working-memory", slug: "synthetic" };
    },
  });
  // S1 (law) reserves r1; S2 1340 reserves r2 and fails; S2 1341 must reserve a fresh r3.
  assert.deepEqual(seen, ["r1", "r2", "r3"]);
  assert.equal(report.errors.length, 1);
});
