import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ingest, draft, MAX_BYTES, MAX_FILE_BYTES } from "../scripts/intake.mjs";
import { assertShareable, payloadHash, reviewedAssetName } from "../scripts/curate.mjs";

const text = "Public pharmacy guidance on monitoring medication safely. ".repeat(600);
const response = (value, status = 200) => new Response(JSON.stringify(value), { status });

test("full source retained as bounded segments with page citations", () => {
  const source = `${text}\fSecond page of public guidance without identifying information.`;
  const graph = draft({ name: "test", source: "urn:test", text: source, mediaType: "application/pdf" })["@graph"];
  assert.equal(graph.filter((e) => e.pageNumber === 1).map((e) => e.sourceQuote).join(""), text);
  assert.equal(graph.at(-1).pageNumber, 2);
  assert.match(graph.at(-1).citation, /#page=2$/);
  assert.ok(graph.every((e) => e.sourceQuote.length <= 12000 && e.reviewStatus === "draft"));
});

test("content versions change even when the operator reuses a name", async () => {
  const first = await ingest({ text, name: "same" }, { dryRun: true });
  const again = await ingest({ text, name: "same" }, { dryRun: true });
  const changed = await ingest({ text: `${text} Revised.`, name: "same" }, { dryRun: true });
  assert.equal(first.slug, again.slug);
  assert.notEqual(first.slug, changed.slug);
  assert.equal(first.shared, false);
});

test("URL boundary rejects foreign hosts, credentials, ports, redirects and oversized streams", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = () => { throw new Error("must not fetch"); };
    for (const url of ["http://inesss.qc.ca/a", "https://example.com/a", "https://user:pass@inesss.qc.ca/a", "https://inesss.qc.ca:444/a", "https://inesss.qc.ca.evil.test/a"]) {
      await assert.rejects(ingest({ url }, { dryRun: true }), /not an allowed/);
    }
    globalThis.fetch = async (_url, options) => { assert.equal(options.redirect, "error"); throw new Error("redirect rejected"); };
    await assert.rejects(ingest({ url: "https://inesss.qc.ca/a" }, { dryRun: true }), /redirect rejected/);
    let cancelled = false;
    globalThis.fetch = async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024)); controller.enqueue(new Uint8Array(1)); },
      cancel() { cancelled = true; },
    }));
    await assert.rejects(ingest({ url: "https://inesss.qc.ca/a" }, { dryRun: true }), /exceeds 8 MB/);
    assert.equal(cancelled, true);
  } finally { globalThis.fetch = original; }
});

test("manual files allow 50 MiB while text stays at 8 MiB", async () => {
  assert.equal(MAX_BYTES, 8 * 1024 * 1024);
  assert.equal(MAX_FILE_BYTES, 50 * 1024 * 1024);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-file-limit-"));
  const oldPath = process.env.PATH;
  const originalOpen = fs.open;
  const file = path.join(dir, "guide.pdf");
  let size = MAX_FILE_BYTES;
  let overflow = false;
  let closed = false;
  await fs.writeFile(path.join(dir, "pdftotext"), `#!${process.execPath}\nconsole.log("Public pharmacy guidance on safe medication monitoring without identifying information.");\n`, { mode: 0o700 });
  await fs.writeFile(path.join(dir, "pdfinfo"), `#!${process.execPath}\nconsole.log("Pages: 1");\n`, { mode: 0o700 });
  process.env.PATH = `${dir}:${oldPath}`;
  fs.open = async (name, ...args) => name !== file ? originalOpen(name, ...args) : {
    stat: async () => ({ isFile: () => true, size }),
    createReadStream: async function* () {
      if (overflow) { yield Buffer.alloc(MAX_FILE_BYTES); yield Buffer.from("x"); }
      else yield Buffer.from("%PDF mock");
    },
    close: async () => { closed = true; },
  };
  try {
    assert.equal((await ingest({ file }, { dryRun: true })).shared, false);
    assert.equal(closed, true);
    const sparsePdf = path.join(dir, "sparse.pdf");
    await fs.writeFile(sparsePdf, "%PDF mock");
    await fs.truncate(sparsePdf, MAX_FILE_BYTES);
    assert.equal((await ingest({ file: sparsePdf }, { dryRun: true })).shared, false);
    size = MAX_FILE_BYTES + 1;
    await assert.rejects(ingest({ file }, { dryRun: true }), /over 50 MB/);
    size = MAX_FILE_BYTES;
    overflow = true;
    await assert.rejects(ingest({ file }, { dryRun: true }), /exceeds 50 MB/);
    await assert.rejects(ingest({ text: "x".repeat(MAX_BYTES + 1) }, { dryRun: true }), /under 8 MB/);
    const textFile = path.join(dir, "large.txt");
    await fs.writeFile(textFile, "");
    await fs.truncate(textFile, MAX_BYTES + 1);
    await assert.rejects(ingest({ file: textFile }, { dryRun: true }), /Text source exceeds 8 MB/);
  } finally {
    fs.open = originalOpen;
    process.env.PATH = oldPath;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("allowlisted source does not bypass PHI guard", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(`<p>${text} NAM: ABCD12345678</p>`);
  try { await assert.rejects(ingest({ url: "https://inesss.qc.ca/public" }, { dryRun: true }), /PHI/); }
  finally { globalThis.fetch = original; }
});

test("official publication dates and institutional contacts stage, patient identifiers do not", async () => {
  const official = "Communication officielle publiée le 2026-10-29 : directives publiques de pharmacie. Contact institutionnel : communications@ramq.gouv.qc.ca, 418-555-0199.";
  assert.equal((await ingest({ text: official, source: "https://www.ramq.gouv.qc.ca/communication" }, { dryRun: true })).shared, false);
  for (const patient of ["NAM: ABCD12345678", "NAS 123 456 789", "NAS: 123456789", "Patient: Jean Tremblay", "Nom du patient: Jean Tremblay", "Date de naissance: 1980-03-12", "DOB: 03/12/1980", "née le 12 mars 1980"]) {
    await assert.rejects(ingest({ text: `${official} ${patient}` }, { dryRun: true }), /PHI/, patient);
  }
});

test("receipt appears only after all writes; retry is private, complete, and idempotent", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-receipt-"));
  const oldInbox = process.env.AIPHARM_INBOX;
  const oldToken = process.env.DKG_API_TOKEN;
  const original = globalThis.fetch;
  process.env.AIPHARM_INBOX = dir;
  process.env.DKG_API_TOKEN = "test";
  let writes = 0;
  let fail = true;
  globalThis.fetch = async (url, options) => {
    assert.doesNotMatch(String(url), /swm\/share/);
    if (String(url).endsWith("/wm/write")) {
      writes++;
      assert.ok(JSON.parse(options.body).quads.length);
      if (fail) return response({ error: "temporary failure" }, 503);
    }
    return response({});
  };
  try {
    const preview = await ingest({ text }, { dryRun: true });
    const receiptPath = path.join(dir, preview.slug, "intake.receipt.json");
    await assert.rejects(ingest({ text }), /503/);
    await assert.rejects(fs.access(receiptPath), /ENOENT/);
    fail = false;
    const receipt = await ingest({ text });
    assert.equal(receipt.status, "written");
    assert.equal(receipt.sourceHash, preview.sourceHash);
    assert.equal(JSON.parse(await fs.readFile(receiptPath, "utf8")).version, receipt.version);
    assert.equal((await fs.stat(path.join(dir, preview.slug, "raw.txt"))).mode & 0o777, 0o600);
    assert.equal((await fs.stat(path.join(dir, preview.slug))).mode & 0o777, 0o700);
    const before = writes;
    assert.equal((await ingest({ text })).idempotent, true);
    assert.equal(writes, before);
    const stagedPath = path.join(dir, preview.slug, `${preview.slug}.jsonld`);
    const originalPayload = await fs.readFile(stagedPath, 'utf8');
    const edited = JSON.parse(originalPayload);
    edited['@graph'][0].sourceQuote = 'Edited synthetic source quote.';
    await fs.writeFile(stagedPath, JSON.stringify(edited));
    await assert.rejects(ingest({ text }), /completed private intake receipt/);
    assert.equal(writes, before);
    await fs.rm(stagedPath);
    await assert.rejects(ingest({ text }), /ENOENT/);
    assert.equal(writes, before);
    await fs.writeFile(stagedPath, originalPayload);
    const originalReceipt = await fs.readFile(receiptPath, 'utf8');
    for (const change of [{ contextGraphId: 'other' }, { shared: true }, { slug: 'other' }, { payloadHash: '0'.repeat(64) }]) {
      await fs.writeFile(receiptPath, JSON.stringify({ ...JSON.parse(originalReceipt), ...change }));
      await assert.rejects(ingest({ text }), /completed private intake receipt/);
      assert.equal(writes, before);
    }
    await fs.writeFile(receiptPath, originalReceipt);
    assert.equal((await ingest({ text })).idempotent, true);
    assert.equal(writes, before);
  } finally {
    globalThis.fetch = original;
    if (oldInbox === undefined) delete process.env.AIPHARM_INBOX; else process.env.AIPHARM_INBOX = oldInbox;
    if (oldToken === undefined) delete process.env.DKG_API_TOKEN; else process.env.DKG_API_TOKEN = oldToken;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("NUL text fails before screening and invalid UTF8 cannot hide ASCII identifiers", async () => {
  await assert.rejects(ingest({ text: `${text} NAM: ABCD\u000012345678` }, { dryRun: true }), /NUL/);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-encoding-"));
  try {
    const file = path.join(dir, "invalid.txt");
    await fs.writeFile(file, Buffer.concat([Buffer.from(text), Buffer.from([0xff]), Buffer.from(" NAM: ABCD12345678")]));
    await assert.rejects(ingest({ file }, { dryRun: true }), /PHI/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("draft exceeding 400 triples retries committed chunk without duplicate RDF statements", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-chunks-"));
  const oldInbox = process.env.AIPHARM_INBOX;
  const oldToken = process.env.DKG_API_TOKEN;
  const original = globalThis.fetch;
  process.env.AIPHARM_INBOX = dir;
  process.env.DKG_API_TOKEN = "test";
  const input = { text: Array.from({ length: 31 }, () => text.slice(0, 100)).join("\f") };
  const stored = new Set();
  const sizes = [];
  let fail = true;
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith("/wm/write")) {
      const quads = JSON.parse(options.body).quads;
      sizes.push(quads.length);
      if (quads.length < 400 && fail) return response({ error: "temporary failure" }, 503);
      for (const quad of quads) stored.add(JSON.stringify(quad));
    }
    return response({});
  };
  try {
    const preview = await ingest(input, { dryRun: true });
    await assert.rejects(ingest(input), /503/);
    assert.equal(stored.size, 400, JSON.stringify(sizes));
    await assert.rejects(fs.access(path.join(dir, preview.slug, "intake.receipt.json")), /ENOENT/);
    fail = false;
    const receipt = await ingest(input);
    assert.equal(receipt.triples, 403);
    assert.equal(stored.size, receipt.triples);
    assert.deepEqual(sizes, [400, 3, 400, 3]);
    assert.equal((await ingest(input)).idempotent, true);
    assert.ok(preview.slug);
  } finally {
    globalThis.fetch = original;
    if (oldInbox === undefined) delete process.env.AIPHARM_INBOX; else process.env.AIPHARM_INBOX = oldInbox;
    if (oldToken === undefined) delete process.env.DKG_API_TOKEN; else process.env.DKG_API_TOKEN = oldToken;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("conversion output is bounded and failures do not stage receipts", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-conversion-"));
  const oldPath = process.env.PATH;
  await fs.writeFile(path.join(dir, "source.pdf"), "%PDF mock");
  await fs.writeFile(path.join(dir, "pdftotext"), `#!${process.execPath}\nprocess.stdout.write(Buffer.alloc(17 * 1024 * 1024, 65));\n`, { mode: 0o700 });
  process.env.PATH = `${dir}:${oldPath}`;
  try {
    await assert.rejects(ingest({ file: path.join(dir, "source.pdf") }, { dryRun: true }), /output exceeds 16 MB/);
    await fs.writeFile(path.join(dir, "pdftotext"), `#!${process.execPath}\nprocess.exit(2);\n`, { mode: 0o700 });
    await assert.rejects(ingest({ file: path.join(dir, "source.pdf") }, { dryRun: true }), /failed/);
  } finally {
    process.env.PATH = oldPath;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("binary PDF syntax is not prose, but labelled metadata and extracted PHI still fail", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-pdf-screen-"));
  const oldPath = process.env.PATH;
  const file = path.join(dir, "guide.pdf");
  const script = async (name, code) => fs.writeFile(path.join(dir, name), `#!${process.execPath}\n${code}\n`, { mode: 0o700 });
  const safe = "Public clinical guidance on medication monitoring without identifying information.";
  const syntax = "%PDF-1.7\n/Widths [278 333 444 555 666 777]\nstream\n\\x00\\xff\nendstream\n";
  await script("pdftotext", `process.stdout.write(${JSON.stringify(safe)});`);
  await script("pdfinfo", 'console.log("Pages: 1");');
  process.env.PATH = `${dir}:${oldPath}`;
  try {
    await fs.writeFile(file, syntax, "latin1");
    assert.equal((await ingest({ file }, { dryRun: true })).shared, false);
    for (const field of ["NAM: ABCD12345678", "RAMQ: ABCD12345678", "NAS: 123456789", "SIN: 123 456 789", "Patient: Jean Tremblay", "DOB: 1980-03-12"]) {
      await fs.writeFile(file, `${syntax}/Title (${field})`, "latin1");
      await assert.rejects(ingest({ file }, { dryRun: true }), /PHI/);
    }
    await fs.writeFile(file, syntax, "latin1");
    for (const field of ["123 456 789", "ABCD12345678", "Patient: Jean Tremblay"]) {
      await script("pdftotext", `process.stdout.write(${JSON.stringify(`${safe} ${field}`)});`);
      await assert.rejects(ingest({ file }, { dryRun: true }), /PHI/);
    }
    await assert.rejects(ingest({ text: `${safe} 123 456 789` }, { dryRun: true }), /PHI/);
  } finally {
    process.env.PATH = oldPath;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("decoded PDF metadata is screened before intake, including hex titles", async () => {
  function pdfWithHexTitle(title) {
    const utf16 = Buffer.from(title, "utf16le"); utf16.swap16();
    const hex = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16]).toString("hex").toUpperCase();
    const stream = "BT /F1 10 Tf 20 700 Td (Public clinical guidance on medication monitoring without identifying information.) Tj ET";
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`, `<< /Title <${hex}> >>`];
    let value = "%PDF-1.4\n"; const offsets = [0];
    for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(value, "latin1")); value += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
    const start = Buffer.byteLength(value, "latin1");
    value += `xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${start}\n%%EOF`;
    return Buffer.from(value, "latin1");
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-hex-metadata-"));
  try {
    const safe = path.join(dir, "safe.pdf");
    await fs.writeFile(safe, pdfWithHexTitle("Public pharmacy guidance metadata"));
    assert.equal((await ingest({ file: safe }, { dryRun: true })).shared, false);
    for (const title of ["Patient: SyntheticExample", "NAM: ABCD12345678", "Date de naissance: 1980-03-12"]) {
      const file = path.join(dir, "private.pdf");
      await fs.writeFile(file, pdfWithHexTitle(title));
      await assert.rejects(ingest({ file }, { dryRun: true }), /PHI/);
      await assert.rejects(fs.stat(path.join(dir, "private.pdf.receipt.json")), { code: "ENOENT" });
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("scanned PDF OCR preserves page citations and rejects over-cap documents", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-ocr-"));
  const oldPath = process.env.PATH;
  const script = async (name, code) => fs.writeFile(path.join(dir, name), `#!${process.execPath}\n${code}\n`, { mode: 0o700 });
  await fs.writeFile(path.join(dir, "scan.pdf"), "%PDF scanned mock");
  await script("pdftotext", 'process.stdout.write("\\f\\f");');
  await script("pdfinfo", 'console.log("Pages: 2");');
  await script("pdftoppm", 'if (!process.argv.includes("-scale-to") || !process.argv.includes("2000")) process.exit(2);');
  await script("tesseract", 'process.stdout.write("Public scanned pharmacy guidance for safe monitoring without identifying information.");');
  process.env.PATH = `${dir}:${oldPath}`;
  try {
    const result = await ingest({ file: path.join(dir, "scan.pdf") }, { dryRun: true });
    assert.ok(result.chars > 100);
    await script("pdfinfo", 'console.log("Pages: 11");');
    await assert.rejects(ingest({ file: path.join(dir, "scan.pdf") }, { dryRun: true }), /10-page OCR cap/);
    await script("pdfinfo", 'console.log("Pages: 2");');
    await script("tesseract", 'process.stdout.write(" ");');
    await assert.rejects(ingest({ file: path.join(dir, "scan.pdf") }, { dryRun: true }), /no extractable text after OCR/);
  } finally {
    process.env.PATH = oldPath;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("review is bound to exact payload and requires each explicit review", () => {
  const payload = { "@graph": [{ "@id": "urn:test:reviewed", "@type": "pharm:ClinicalCandidate", claim: "Synthetic test claim, not clinical advice.", topic: "Synthetic test", sourceDocument: { "@id": "https://inesss.qc.ca/guide" }, sourceQuote: "Synthetic source quote for hash-bound review tests.", reviewStatus: "reviewed", needsHumanReview: false }] };
  const review = { status: "pass", noPhi: true, reviewer: "Pharmacist operator", sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true, payloadHash: payloadHash(payload) };
  assert.ok(assertShareable(payload, review, "test").length);
  assert.equal(reviewedAssetName(payload), `reviewed-${review.payloadHash}`);
  for (const field of ["reviewer", "sourceReviewed", "clinicalReviewed", "privacyReviewed", "payloadHash", "noPhi"]) {
    const incomplete = { ...review }; delete incomplete[field];
    assert.throws(() => assertShareable(payload, incomplete, "test"));
  }
  const changed = structuredClone(payload);
  changed["@graph"][0].sourceQuote += " Changed.";
  assert.throws(() => assertShareable(changed, review, "test"), /payloadHash/);
  assert.notEqual(reviewedAssetName(changed), reviewedAssetName(payload));
  changed["@graph"][0].sourceQuote += " NAM: ABCD12345678";
  assert.throws(() => assertShareable(changed, { ...review, payloadHash: payloadHash(changed) }, "test"), /PHI/);
});
