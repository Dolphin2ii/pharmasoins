import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ALLOWED_HOSTS } from '../scripts/intake.mjs';
import { stageReclamacie, validateManifest } from '../scripts/reclamacie-sources.mjs';

const bytes = Buffer.from('%PDF-1.4\nPublic clinical toolbox fixture.');
const sourceHash = createHash('sha256').update(bytes).digest('hex');
const manifest = () => ({ version: 1, sourceHost: 'reclamacie.com', rightsStatus: 'unknown-human-source-rights-check-required', documents: [{ id: 'hta-boite-a-outil', url: 'https://reclamacie.com/ajustements/HTA-boite-a-outil.pdf', sha256: sourceHash, bytes: bytes.length, pages: 1 }] });

test('only explicit public toolbox URLs and complete provenance are accepted', () => {
  assert.equal(validateManifest(manifest()).documents.length, 1);
  for (const url of ['https://evil.example/ajustements/HTA-boite-a-outil.pdf', 'https://reclamacie.com.evil.example/ajustements/HTA-boite-a-outil.pdf', 'http://reclamacie.com/ajustements/HTA-boite-a-outil.pdf', 'https://reclamacie.com/outils/collecte-clinique/patient.pdf', 'https://reclamacie.com/ajustements/HTA-boite-a-outil.pdf?patient=x', 'https://user@reclamacie.com/ajustements/HTA-boite-a-outil.pdf']) {
    const m = manifest(); m.documents[0].url = url;
    assert.throws(() => validateManifest(m), /Untrusted/);
  }
  const m = manifest(); m.documents.push(m.documents[0]);
  assert.throws(() => validateManifest(m), /provenance/);
});

test('intake allowlist is required, provenance is stable on retry, changed content never stages', async () => {
  const allowed = ALLOWED_HOSTS.has('reclamacie.com');
  try {
    ALLOWED_HOSTS.delete('reclamacie.com');
    await assert.rejects(stageReclamacie({ manifest: manifest() }), /explicitly allow/);
    ALLOWED_HOSTS.add('reclamacie.com');
    await assert.rejects(stageReclamacie({ manifest: manifest(), limit: 0 }), /Limit/);
    const receipts = new Map();
    let calls = 0;
    const ingestDocument = async (input, { dryRun }) => {
      calls++;
      assert.equal(dryRun, false);
      assert.equal(input.source, manifest().documents[0].url);
      assert.deepEqual(await fs.readFile(input.file), bytes);
      const key = `${input.source}:${sourceHash}`;
      const idempotent = receipts.has(key);
      receipts.set(key, true);
      return { sourceHash, version: key, shared: false, idempotent };
    };
    const fetchSource = async (url, options) => {
      assert.equal(url, manifest().documents[0].url);
      assert.equal(options.redirect, 'error');
      return new Response(bytes, { headers: { 'content-type': 'application/pdf' } });
    };
    const options = { manifest: manifest(), dryRun: false, ingestDocument, fetchSource };
    const first = await stageReclamacie(options);
    const retry = await stageReclamacie(options);
    assert.equal(first.results[0].sourceHash, sourceHash);
    assert.equal(first.results[0].receipt.idempotent, false);
    assert.equal(retry.results[0].receipt.idempotent, true);
    assert.equal(receipts.size, 1);
    assert.equal(retry.shared, false);
    const changed = await stageReclamacie({ ...options, fetchSource: async () => new Response(Buffer.from('%PDF-1.4\nChanged PDF')) });
    assert.equal(changed.results[0].status, 'blocked');
    assert.equal(calls, 2);
    const large = manifest(); large.documents[0].bytes = 9 * 1024 * 1024;
    const blocked = await stageReclamacie({ ...options, manifest: large, fetchSource: () => assert.fail('Oversized source must not fetch') });
    // A known >8 MB manual source is reported for manual bounded intake, never as a cycle block.
    assert.equal(blocked.results[0].status, 'oversized-manual-required');
    assert.equal(blocked.results[0].error, 'manual-bounded-intake-required');
  } finally {
    if (allowed) ALLOWED_HOSTS.add('reclamacie.com');
    else ALLOWED_HOSTS.delete('reclamacie.com');
  }
});

test('a stage-deadline deferral stops staging and is never reported as a source block', async () => {
  const { HermesGateRefusal } = await import('../scripts/hermes-ingest.mjs');
  const m = manifest();
  m.documents.push({ ...m.documents[0], id: 'mpoc-boite-a-outil', url: 'https://reclamacie.com/ajustements/MPOC-boite-a-outil.pdf' });
  const fetched = [];
  const result = await stageReclamacie({
    manifest: m, dryRun: false,
    fetchSource: async (url) => { fetched.push(url); return new Response(bytes, { headers: { 'content-type': 'application/pdf' } }); },
    ingestDocument: async () => { throw new HermesGateRefusal('cycle deadline reached; conversion deferred', 'hermes-stage-deadline'); },
  });
  assert.deepEqual(fetched, [m.documents[0].url], 'the second document is never fetched');
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].status, 'deferred');
  assert.equal(result.results.some((item) => item.status === 'blocked'), false);
  assert.equal(result.deferred, 2);
});
