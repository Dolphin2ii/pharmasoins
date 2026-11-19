import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runVault as ingestVault } from "../scripts/vault.mjs";
import { createHash, randomUUID } from "node:crypto";
import { MAX_BYTES, MAX_FILE_BYTES } from "../scripts/intake.mjs";


async function syntheticReceipt(inbox) {
  const slug = `synthetic-${randomUUID()}`;
  const payload = { "@id": "urn:synthetic:reference", text: "Public synthetic reference" };
  const dir = path.join(inbox, slug);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${slug}.jsonld`), JSON.stringify(payload));
  const receipt = { slug, status: "written", contextGraphId: "aipharmagent", layer: "working-memory", shared: false, payloadHash: createHash("sha256").update(JSON.stringify(payload)).digest("hex") };
  await fs.writeFile(path.join(dir, "intake.receipt.json"), JSON.stringify(receipt));
  return receipt;
}

function runVault(options) {
  const mock = options.ingestFn;
  return ingestVault({ ...options, ...(mock ? { ingestFn: async (...args) => {
    const receipt = await mock(...args);
    if (args[1].dryRun) return receipt;
    return receipt ?? syntheticReceipt(options.inbox);
  } } : {}) });
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, "vault", "AI PharmAgent");
  const inbox = path.join(root, "private-inbox");
  await fs.mkdir(folder, { recursive: true });
  return { root, folder, inbox };
}

test("incremental intake checkpoints successful contents only and preserves originals", async (t) => {
  const options = await fixture(t);
  const file = path.join(options.folder, "guide.md");
  await fs.writeFile(file, "Public reference content");
  let calls = 0;
  const ingestFn = async (input, flags) => {
    calls++;
    assert.equal(await fs.readFile(input.file, "utf8"), "Public reference content");
    assert.equal(input.source, "urn:aipharmagent:vault:guide.md");
    assert.equal(flags.dryRun, false);
    if (calls === 1) throw new Error("temporary graph failure");
  };
  assert.equal((await runVault({ ...options, ingestFn })).failed.length, 1);
  assert.equal((await runVault({ ...options, ingestFn })).ingested, 1);
  assert.equal((await runVault({ ...options, ingestFn })).unchanged, 1);
  assert.equal(calls, 2);
  assert.equal(await fs.readFile(file, "utf8"), "Public reference content");
  await fs.writeFile(file, "Updated public reference");
  assert.equal((await runVault({ ...options, ingestFn: async () => { calls++; } })).ingested, 1);
  assert.equal(calls, 3);
  assert.equal((await fs.stat(path.join(options.inbox, "vault-state.json"))).mode & 0o777, 0o600);
});

test("dry-run creates no checkpoint and does not suppress later intake", async (t) => {
  const options = await fixture(t);
  await fs.writeFile(path.join(options.folder, "clip.txt"), "Public source");
  assert.equal((await runVault({ ...options, dryRun: true, ingestFn: async (_, flags) => assert.equal(flags.dryRun, true) })).ingested, 1);
  await assert.rejects(fs.stat(options.inbox), { code: "ENOENT" });
  assert.equal((await runVault({ ...options, ingestFn: async () => {} })).ingested, 1);
});

test("ignores hidden files, README, unsupported files, subfolders and symlinks", async (t) => {
  const options = await fixture(t);
  for (const name of ["README.md", "readme.txt", ".private.md", "archive.zip"]) await fs.writeFile(path.join(options.folder, name), "Do not ingest");
  await fs.mkdir(path.join(options.folder, "nested"));
  await fs.writeFile(path.join(options.folder, "nested", "private.md"), "Do not ingest");
  const outside = path.join(options.root, "personal.txt");
  await fs.writeFile(outside, "Do not ingest");
  await fs.symlink(outside, path.join(options.folder, "link.txt"));
  let calls = 0;
  const result = await runVault({ ...options, ingestFn: async () => { calls++; } });
  assert.equal(calls, 0);
  assert.equal(result.failed.length, 0);
  await fs.symlink(options.folder, path.join(options.root, "alias"));
  await assert.rejects(runVault({ ...options, folder: path.join(options.root, "alias") }), /real directories/);
  await assert.rejects(runVault({ ...options, inbox: path.join(options.folder, "state") }), /outside the vault/);
  await assert.rejects(runVault({ ...options, folder: `${options.folder}/../AI PharmAgent` }), /traversal/);
});

test("bounds intake count, validates limits and rejects corrupt state", async (t) => {
  const options = await fixture(t);
  for (let i = 0; i < 3; i++) await fs.writeFile(path.join(options.folder, `${i}.txt`), "Public reference");
  let calls = 0;
  const result = await runVault({ ...options, limit: 1, ingestFn: async () => { calls++; } });
  assert.equal(calls, 1);
  assert.equal(result.truncated, true);
  await assert.rejects(runVault({ ...options, limit: 101 }), /Limit/);
  await fs.writeFile(path.join(options.inbox, "vault-state.json"), "not JSON");
  await assert.rejects(runVault({ ...options, ingestFn: async () => assert.fail("must not ingest") }), SyntaxError);
});

test("accepts PDFs above 8 MiB using mocked intake without conversion", async (t) => {
  const options = await fixture(t);
  const file = await fs.open(path.join(options.folder, "large.pdf"), "w");
  await file.truncate(MAX_BYTES + 1);
  await file.close();
  let calls = 0;
  const result = await runVault({ ...options, ingestFn: async (input) => {
    calls++;
    assert.equal(input.name, "large.pdf");
    assert.equal((await fs.stat(input.file)).size, MAX_BYTES + 1);
  } });
  assert.equal(calls, 1);
  assert.equal(result.ingested, 1);
  assert.deepEqual(result.failed, []);
});

test("rejects PDFs above 50 MiB and text above 8 MiB without ingesting", async (t) => {
  const options = await fixture(t);
  for (const [name, size] of [["large.pdf", MAX_FILE_BYTES + 1], ...["md", "txt", "html", "csv"].map((extension) => [`large.${extension}`, MAX_BYTES + 1])]) {
    const file = await fs.open(path.join(options.folder, name), "w");
    await file.truncate(size);
    await file.close();
  }
  const result = await runVault({ ...options, ingestFn: async () => assert.fail("must not ingest") });
  assert.equal(result.ingested, 0);
  assert.equal(result.failed.length, 5);
  for (const failure of result.failed) assert.match(failure.error, failure.name.endsWith(".pdf") ? /50 MB/ : /8 MB/);
});

test("rejects symlink state without ingesting", async (t) => {
  const options = await fixture(t);
  await fs.mkdir(options.inbox);
  await fs.writeFile(path.join(options.root, "state.json"), "{}");
  await fs.symlink(path.join(options.root, "state.json"), path.join(options.inbox, "vault-state.json"));
  await assert.rejects(runVault({ ...options, ingestFn: async () => assert.fail("must not ingest") }), { code: "ELOOP" });
});

test('unchanged vault contents require intact completed draft and receipt without repair', async t => {
  for (const damage of ['payload', 'draft', 'receipt', 'receipt-status', 'draft-link', 'receipt-link', 'directory-link', 'oversized']) {
    const options = await fixture(t);
    await fs.writeFile(path.join(options.folder, 'guide.md'), 'Public synthetic reference');
    let calls = 0;
    options.ingestFn = async () => { calls++; };
    assert.equal((await runVault(options)).ingested, 1);
    const statePath = path.join(options.inbox, 'vault-state.json');
    const state = await fs.readFile(statePath, 'utf8');
    const { slug } = JSON.parse(state)['guide.md'];
    assert.equal((await runVault(options)).unchanged, 1);
    const dir = path.join(options.inbox, slug);
    const draft = path.join(dir, `${slug}.jsonld`);
    const receipt = path.join(dir, 'intake.receipt.json');
    if (damage === 'payload') await fs.writeFile(draft, JSON.stringify({ changed: true }));
    else if (damage === 'draft') await fs.rm(draft);
    else if (damage === 'receipt') await fs.rm(receipt);
    else if (damage === 'receipt-status') {
      const value = JSON.parse(await fs.readFile(receipt, 'utf8'));
      value.status = 'pending';
      await fs.writeFile(receipt, JSON.stringify(value));
    } else if (damage === 'directory-link') {
      await fs.rename(dir, `${dir}-outside`);
      await fs.symlink(`${dir}-outside`, dir);
    } else if (damage === 'oversized') {
      const file = await fs.open(draft, 'w');
      try { await file.truncate(32 * 1024 * 1024 + 1); } finally { await file.close(); }
    } else {
      const file = damage === 'receipt-link' ? receipt : draft;
      await fs.rename(file, `${file}.outside`);
      await fs.symlink(`${file}.outside`, file);
    }
    const result = await runVault(options);
    assert.equal(result.failed.length, 1, damage);
    assert.equal(result.unchanged, 0);
    assert.equal(result.ingested, 0);
    assert.equal(calls, 1);
    assert.equal(await fs.readFile(statePath, 'utf8'), state);
    if (damage === 'draft') await assert.rejects(fs.stat(draft), { code: 'ENOENT' });
  }
});

test('legacy vault hash-only state migrates through guarded intake only after success', async t => {
  const options = await fixture(t);
  const bytes = 'Public synthetic legacy source';
  await fs.writeFile(path.join(options.folder, 'guide.md'), bytes);
  await fs.mkdir(options.inbox);
  const statePath = path.join(options.inbox, 'vault-state.json');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const legacy = JSON.stringify({ 'guide.md': hash });
  await fs.writeFile(statePath, legacy);
  let calls = 0;
  options.ingestFn = async () => { calls++; throw new Error('Guarded intake refused'); };
  assert.equal((await runVault(options)).failed.length, 1);
  assert.equal(await fs.readFile(statePath, 'utf8'), legacy);
  options.ingestFn = async () => { calls++; };
  assert.equal((await runVault(options)).ingested, 1);
  const migrated = JSON.parse(await fs.readFile(statePath, 'utf8'))['guide.md'];
  assert.equal(migrated.hash, hash);
  assert.equal(typeof migrated.slug, 'string');
  assert.equal((await runVault(options)).unchanged, 1);
  assert.equal(calls, 2);
});

test('persistent failures rotate behind later eligible files and remain retryable', async t => {
  const options = await fixture(t);
  for (const name of ['a-bad.md', 'b-good.md']) await fs.writeFile(path.join(options.folder, name), 'Public synthetic reference');
  const seen = [];
  options.limit = 1;
  options.ingestFn = async input => {
    seen.push(input.name);
    if (input.name === 'a-bad.md') throw new Error('Persistent intake refusal');
  };
  const first = await runVault(options);
  assert.equal(first.failed.length, 1);
  assert.equal(first.truncated, true);
  await assert.rejects(fs.stat(path.join(options.inbox, 'vault-state.json')), { code: 'ENOENT' });
  const cursor = path.join(options.inbox, 'vault-cursor.json');
  assert.deepEqual(JSON.parse(await fs.readFile(cursor, 'utf8')), { lastAttempt: 'a-bad.md' });
  assert.equal((await fs.stat(cursor)).mode & 0o777, 0o600);
  assert.equal((await runVault(options)).ingested, 1);
  assert.deepEqual(seen, ['a-bad.md', 'b-good.md']);
  assert.equal((await runVault(options)).failed.length, 1);
  assert.deepEqual(seen, ['a-bad.md', 'b-good.md', 'a-bad.md']);
  const state = JSON.parse(await fs.readFile(path.join(options.inbox, 'vault-state.json'), 'utf8'));
  assert.deepEqual(Object.keys(state), ['b-good.md']);
});

test('vault cursor rejects corrupt, oversized and symlink files before ingestion', async t => {
  for (const value of ['not JSON', '{}', '{"lastAttempt":"../outside.md"}', ' '.repeat(4097), 'symlink']) {
    const options = await fixture(t);
    await fs.mkdir(options.inbox);
    await fs.writeFile(path.join(options.folder, 'guide.md'), 'Public synthetic reference');
    const cursor = path.join(options.inbox, 'vault-cursor.json');
    if (value === 'symlink') {
      const target = path.join(options.root, 'cursor.json');
      await fs.writeFile(target, JSON.stringify({ lastAttempt: 'guide.md' }));
      await fs.symlink(target, cursor);
    } else await fs.writeFile(cursor, value);
    await assert.rejects(runVault({ ...options, ingestFn: async () => assert.fail('Must fail before intake') }));
    await assert.rejects(fs.stat(path.join(options.inbox, '.vault.lock')), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(options.inbox, 'vault-state.json')), { code: 'ENOENT' });
  }
});

test('dry-run leaves existing cursor untouched and cursor write failures reject the run', async t => {
  const options = await fixture(t);
  await fs.mkdir(options.inbox);
  await fs.writeFile(path.join(options.folder, 'guide.md'), 'Public synthetic reference');
  const cursor = path.join(options.inbox, 'vault-cursor.json');
  const previous = JSON.stringify({ lastAttempt: 'earlier.md' });
  await fs.writeFile(cursor, previous);
  await runVault({ ...options, dryRun: true, ingestFn: async () => {} });
  assert.equal(await fs.readFile(cursor, 'utf8'), previous);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === cursor) throw new Error('Cursor persistence failed');
    return rename(from, to);
  });
  await assert.rejects(runVault({ ...options, ingestFn: async () => assert.fail('Cursor must persist before intake') }), /Cursor persistence failed/);
  assert.equal(await fs.readFile(cursor, 'utf8'), previous);
  assert.deepEqual((await fs.readdir(options.inbox)).sort(), ['vault-cursor.json']);
});

test('a stage-deadline deferral stops reading later vault files', async t => {
  const options = await fixture(t);
  await fs.writeFile(path.join(options.folder, 'a.md'), 'First public synthetic note');
  await fs.writeFile(path.join(options.folder, 'b.md'), 'Second public synthetic note');
  const { HermesGateRefusal } = await import('../scripts/hermes-ingest.mjs');
  let calls = 0;
  const result = await runVault({ ...options, ingestFn: async () => {
    calls += 1;
    throw new HermesGateRefusal('cycle deadline reached; conversion deferred', 'hermes-stage-deadline');
  } });
  assert.equal(calls, 1, 'only the first file is read');
  assert.deepEqual(result.failed, []);
  assert.equal(result.deferred, 1, 'the unread file is deferred, not failed');
  assert.equal(result.truncated, true);
});
