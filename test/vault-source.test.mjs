import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runVault as ingestVault } from "../scripts/vault.mjs";
import { createHash, randomUUID } from "node:crypto";

function runVault(options) {
  const mock = options.ingestFn;
  return ingestVault({ ...options, ingestFn: async (...args) => {
    const value = await mock(...args);
    if (args[1].dryRun || value) return value;
    const slug = `synthetic-${randomUUID()}`;
    const payload = { sourceDocument: args[0].source, text: 'Synthetic reference only.' };
    const dir = path.join(options.inbox, slug);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, `${slug}.jsonld`), JSON.stringify(payload));
    const receipt = { slug, status: 'written', contextGraphId: 'aipharmagent', layer: 'working-memory', shared: false, payloadHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
    await fs.writeFile(path.join(dir, 'intake.receipt.json'), JSON.stringify(receipt));
    return receipt;
  } });
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-capture-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, "vault", "AI PharmAgent");
  await fs.mkdir(folder, { recursive: true });
  return { root, folder, inbox: path.join(root, "state") };
}

test("preserves official source_url frontmatter and original Markdown bytes", async (t) => {
  for (const newline of ["\n", "\r\n"]) {
    const options = await fixture(t);
    const url = "https://www.opq.org/nouvelles/pl-no-67-processus-et-prochaines-etapes/";
    const text = ["---", `source_url: \"${url}\"`, "review_status: unreviewed", "---", "# Official source", "> Quoted source content."].join(newline);
    await fs.writeFile(path.join(options.folder, "OPQ.md"), text);
    const result = await runVault({ ...options, ingestFn: async (input) => {
      assert.equal(input.source, url);
      assert.equal(await fs.readFile(input.file, "utf8"), text);
    } });
    assert.equal(result.ingested, 1);
    assert.equal((await runVault({ ...options, ingestFn: async () => assert.fail("unchanged") })).unchanged, 1);
  }
});

test("rejects malformed, credentialed and duplicate source URLs before intake", async (t) => {
  for (const property of ["source_url: http://www.opq.org/", "source_url: https://user:password@www.opq.org/", "source_url: not-a-url", "source_url: https://www.opq.org/\nsource_url: https://www.opq.org/other", "source_url: https://www.opq.org/ bad"]) {
    const options = await fixture(t);
    await fs.writeFile(path.join(options.folder, "bad.md"), `---\n${property}\n---\nPublic material`);
    const result = await runVault({ ...options, ingestFn: async () => assert.fail("must reject") });
    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0].error, /source_url/);
    assert.equal(result.ingested, 0);
  }
});

test("direct files only: no templates, nested notes, embedded files or symlink targets", async (t) => {
  const options = await fixture(t);
  const outside = path.join(options.root, "private.md");
  await fs.writeFile(outside, "Never read personal material");
  await fs.mkdir(path.join(options.folder, "Templates"));
  await fs.writeFile(path.join(options.folder, "Templates", "Source capture.md"), "Do not ingest templates");
  await fs.symlink(path.dirname(outside), path.join(options.folder, "Sources"));
  await fs.symlink(outside, path.join(options.folder, "linked.md"));
  await fs.writeFile(path.join(options.folder, "clip.md"), "# Public clip\n![[private.md]]\n![[Templates/Source capture.md]]");
  await fs.writeFile(path.join(options.folder, "public.pdf"), "%PDF-test-attachment");
  const names = [];
  const result = await runVault({ ...options, ingestFn: async (input) => {
    names.push(input.name);
    assert.match(input.source, /^urn:aipharmagent:vault:/);
    if (input.name === "public.pdf") assert.equal(await fs.readFile(input.file, "utf8"), "%PDF-test-attachment");
  } });
  assert.equal(result.ingested, 2);
  assert.deepEqual(names.sort(), ["clip.md", "public.pdf"]);
  assert.equal(await fs.readFile(outside, "utf8"), "Never read personal material");
});
