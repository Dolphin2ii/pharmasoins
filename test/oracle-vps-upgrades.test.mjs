import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  HybridSearchReader,
  writeHybridSearchIndex,
} from '../clinical/shared/hybrid-search-index.mjs';
import {
  FullDpdIndexReader,
  writeFullDpdSqliteIndex,
} from '../clinical/shared/full-dpd-index.mjs';
import { assembleMarketedHumanDpdProducts } from '../scripts/build-full-dpd-index.mjs';
import { collectHybridSearchDocuments } from '../scripts/build-hybrid-search-index.mjs';
import { diffSourceHeadState } from '../scripts/oracle-weekly-qa-audit.mjs';
import { checkSwmTtlZero, evaluateBackupFreshness } from '../scripts/oracle-healthcheck.mjs';
import { validateClinicalEvidencePack } from '../clinical/shared/clinical-evidence.mjs';
import {
  clearPharmasoinsGraphCache,
  fetchEntitySubgraphTriples,
  hydratePharmasoinsGraphFromSnapshot,
  SWM_SNAPSHOT_SCHEMA_VERSION,
} from '../pharmasoins-graph.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('HybridSearchReader: bilingual FTS5 + Quebec colloquialisms + vector RRF + PHI guard', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-hybrid-test-'));
  const dbPath = path.join(tmpDir, 'hybrid.sqlite');
  let reader = null;
  t.after(() => {
    if (reader) reader.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const docs = [
    {
      docId: 'protocol:pl67-rgo',
      kind: 'protocol',
      entityId: 'pl67-rgo',
      titleFr: 'Reflux gastro-oesophagien (RGO)',
      titleEn: 'Gastroesophageal reflux disease (GERD)',
      body: 'Pyrosis, regurgitation, inhibiteur de la pompe a protons pantoprazole',
      keywords: 'rgo reflux ipp pantoprazole',
    },
    {
      docId: 'protocol:pl67-herpes-labial',
      kind: 'protocol',
      entityId: 'pl67-herpes-labial',
      titleFr: 'Herpes labial',
      titleEn: 'Cold sore (herpes labialis)',
      body: 'Lesion vesiculaire labiale, valacyclovir acyclovir',
      keywords: 'herpes labial valacyclovir',
    },
  ];
  const embeddings = new Map([
    ['protocol:pl67-rgo', new Float32Array([0.9, 0.1, 0.0, 0.0])],
    ['protocol:pl67-herpes-labial', new Float32Array([0.1, 0.9, 0.0, 0.0])],
  ]);

  const written = writeHybridSearchIndex(dbPath, docs, {
    embeddings,
    embeddingModel: 'test-model',
    embeddingDim: 4,
  });
  assert.equal(written.docCount, 2);
  assert.equal(written.vectorCount, 2);

  reader = new HybridSearchReader(dbPath);

  // Quebec colloquialism "brûlements d'estomac" hits RGO protocol via BM25 synonym expansion
  const rgoHit = await reader.search("brûlements d'estomac");
  assert.equal(rgoHit.ok, true);
  assert.equal(rgoHit.mode, 'fts5-bm25');
  assert.equal(rgoHit.hits[0]?.entityId, 'pl67-rgo');

  // Vector RRF fusion works when a queryVector is supplied
  const vecHit = await reader.search('bouton de fievre', {
    queryVector: new Float32Array([0.05, 0.98, 0.0, 0.0]),
  });
  assert.equal(vecHit.ok, true);
  assert.equal(vecHit.mode, 'fts5+vector-rrf');
  assert.equal(vecHit.hits[0]?.entityId, 'pl67-herpes-labial');
  assert.ok(vecHit.hits[0]?.cosine > 0.95);

  // PHI guard refuses RAMQ identifiers fail-closed
  await assert.rejects(() => reader.search('NAM ABCD12345678'), /Patient-identifying/i);
});

test('collectHybridSearchDocuments indexes all domains with zero [object Object] or + corruptions', () => {
  const docs = collectHybridSearchDocuments(ROOT);
  assert.ok(docs.length >= 1500, `expected >= 1500 indexed entities across all domains, got ${docs.length}`);
  const kinds = new Set(docs.map((d) => d.kind));
  for (const expected of [
    'protocol',
    'guideline',
    'clinical-evidence',
    'drug-reference',
    'drug-interaction',
    'billing-act',
    'decision-tree',
    'piq-vaccine',
    'travel-destination',
    'practice-note',
    'professional-activity',
    'practice-question',
    'lab-interval',
    'lab-requisition',
    'lactation-pregnancy',
    'pediatric-dosing',
    'renal-hepatic-dosing',
    'counter-matrix',
    'safety-alert',
    'ramq-code',
    'reference-catalog',
  ]) {
    assert.ok(kinds.has(expected), `missing kind ${expected}`);
  }
  for (const d of docs) {
    assert.equal(d.titleFr.includes('[object Object]'), false, `${d.docId} has corrupted titleFr`);
    assert.equal(d.titleEn.includes('[object Object]'), false, `${d.docId} has corrupted titleEn`);
    assert.equal(d.body.includes('[object Object]'), false, `${d.docId} has corrupted body`);
    assert.notEqual(d.titleFr.trim(), '+', `${d.docId} has literal "+" titleFr`);
    assert.notEqual(d.titleEn.trim(), '+', `${d.docId} has literal "+" titleEn`);
  }
  const sampleInter = docs.find((d) => d.kind === 'drug-interaction');
  assert.ok(sampleInter && sampleInter.titleFr.length > 5 && sampleInter.body.length > 20);
  const sampleRef = docs.find((d) => d.kind === 'drug-reference');
  assert.ok(sampleRef && sampleRef.titleFr.length > 3 && sampleRef.body.length > 20);
  const samplePiq = docs.find((d) => d.kind === 'piq-vaccine');
  assert.ok(samplePiq && samplePiq.body.length > 20);
  const sampleTravel = docs.find((d) => d.kind === 'travel-destination');
  assert.ok(sampleTravel && sampleTravel.body.length > 20);
});

test('HybridSearchReader filters kinds in SQL before LIMIT and fetchEntitySubgraphTriples rejects malformed IRIs', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-hybrid-kinds-'));
  const dbPath = path.join(tmpDir, 'hybrid.sqlite');
  let reader = null;
  t.after(() => {
    if (reader) reader.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const docs = [];
  for (let i = 0; i < 40; i += 1) {
    docs.push({
      docId: `drug-ref:d${i}`,
      kind: 'drug-reference',
      entityId: `d${i}`,
      titleFr: `Warfarine ref ${i}`,
      titleEn: `Warfarin ref ${i}`,
      body: 'warfarine anticoagulant',
      keywords: 'warfarine warfarin',
    });
  }
  docs.push({
    docId: 'protocol:anticoag',
    kind: 'protocol',
    entityId: 'anticoag',
    titleFr: 'Suivi warfarine',
    titleEn: 'Warfarin monitoring',
    body: 'suivi clinique',
    keywords: 'anticoagulation',
  });
  writeHybridSearchIndex(dbPath, docs);
  reader = new HybridSearchReader(dbPath);
  const res = await reader.search('warfarine', { limit: 5, kinds: ['protocol'] });
  assert.equal(res.ok, true);
  assert.equal(res.hits.length, 1);
  assert.equal(res.hits[0].entityId, 'anticoag');

  await assert.rejects(
    () => fetchEntitySubgraphTriples('https://pharmasoins.ca/ka/bad> } UNION { ?s ?p ?o #'),
    /Invalid entity IRI/i,
  );
});

test('FullDpdIndexReader + assembleMarketedHumanDpdProducts: OGL-Canada filtering, DIN/term lookup, PHI guard', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-dpd-test-'));
  const dbPath = path.join(tmpDir, 'dpd.sqlite');
  let reader = null;
  t.after(() => {
    if (reader) reader.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const assembled = assembleMarketedHumanDpdProducts({
    drugProducts: [
      { drug_code: 1001, class_name: 'Human', drug_identification_number: '02242923', brand_name: 'SYNTHROID 50 MCG', company_name: 'BGP PHARMA' },
      { drug_code: 1002, class_name: 'Veterinary', drug_identification_number: '02299999', brand_name: 'VET ONLY', company_name: 'VET CORP' },
      { drug_code: 1003, class_name: 'Human', drug_identification_number: '02244106', brand_name: 'TEVA-PANTOPRAZOLE 40 MG', company_name: 'TEVA CANADA' },
    ],
    activeIngredients: [
      { drug_code: 1001, ingredient_name: 'LEVOTHYROXINE SODIUM', strength: '50', strength_unit: 'MCG' },
      { drug_code: 1003, ingredient_name: 'PANTOPRAZOLE SODIUM', strength: '40', strength_unit: 'MG' },
    ],
    forms: [
      { drug_code: 1001, pharmaceutical_form_name: 'TABLET' },
      { drug_code: 1003, pharmaceutical_form_name: 'TABLET (ENTERIC-COATED)' },
    ],
    routes: [
      { drug_code: 1001, route_of_administration_name: 'ORAL' },
      { drug_code: 1003, route_of_administration_name: 'ORAL' },
    ],
    schedules: [
      { drug_code: 1001, schedule_name: 'Prescription' },
      { drug_code: 1003, schedule_name: 'Prescription' },
    ],
    therapeuticClasses: [
      { drug_code: 1001, tc_atc_number: 'H03AA01', tc_atc: 'LEVOTHYROXINE SODIUM' },
    ],
  });
  assert.equal(assembled.length, 2, 'Veterinary products must be excluded');
  writeFullDpdSqliteIndex(dbPath, assembled);

  reader = new FullDpdIndexReader(dbPath);

  const byDin = reader.search({ din: '02242923' });
  assert.equal(byDin.items.length, 1);
  assert.equal(byDin.items[0].brandName, 'SYNTHROID 50 MCG');
  assert.equal(byDin.items[0].atcNumber, 'H03AA01');

  const byTerm = reader.search({ term: 'pantoprazole' });
  assert.equal(byTerm.items.length, 1);
  assert.equal(byTerm.items[0].din, '02244106');

  assert.throws(() => reader.search({ term: 'ABCD12345678' }), /Patient-identifying/i);
});

test('hydratePharmasoinsGraphFromSnapshot validates schema and hydrates index/detail caches', () => {
  clearPharmasoinsGraphCache();
  const bad = hydratePharmasoinsGraphFromSnapshot({ schemaVersion: 'wrong' });
  assert.equal(bad.ok, false);

  const ok = hydratePharmasoinsGraphFromSnapshot({
    schemaVersion: SWM_SNAPSHOT_SCHEMA_VERSION,
    graphId: '0xE1c9E8C85fBA8FE36cb448dD94662e338D4E7155/pharmasoins-curated',
    builtAt: '2026-12-26T00:00:00Z',
    indexCaches: {
      protocols: {
        '0xE1c9E8C85fBA8FE36cb448dD94662e338D4E7155/pharmasoins-curated::fr': [{ id: 'pl67-uti', title: 'UTI' }],
      },
    },
    detailCache: {
      'protocol::0xE1c9E8C85fBA8FE36cb448dD94662e338D4E7155/pharmasoins-curated::pl67-uti::fr': { protocol: { id: 'pl67-uti' } },
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.indexEntriesLoaded, 1);
  assert.equal(ok.detailEntriesLoaded, 1);
  clearPharmasoinsGraphCache();
});

test('diffSourceHeadState and evaluateBackupFreshness work deterministically', (t) => {
  const diff = diffSourceHeadState(
    {
      a: { url: 'https://a.example/', etag: '"v1"', lastModified: null },
      b: { url: 'https://b.example/', etag: '"same"', lastModified: null },
    },
    {
      a: { url: 'https://a.example/', etag: '"v2"', lastModified: null, status: 200 },
      b: { url: 'https://b.example/', etag: '"same"', lastModified: null, status: 200 },
      c: { url: 'https://c.example/', etag: '"new"', lastModified: null, status: 200 },
    },
  );
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].id, 'a');
  assert.equal(diff.unchanged.length, 1);
  assert.equal(diff.added.length, 1);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-backup-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(tmpDir, 'pharmasoins-state-20261226T020000Z.tar.gz.age'), 'x'.repeat(512));
  const fresh = evaluateBackupFreshness(tmpDir, { maxAgeHours: 36 });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.encrypted, true);

  // Plaintext backup must fail closed even when fresh
  const plainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-backup-plain-'));
  t.after(() => fs.rmSync(plainDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(plainDir, 'pharmasoins-state-20261227T020000Z.tar.gz'), 'x'.repeat(512));
  const plainRes = evaluateBackupFreshness(plainDir, { maxAgeHours: 36 });
  assert.equal(plainRes.ok, false);
  assert.equal(plainRes.encrypted, false);
  assert.equal(plainRes.reason, 'latest-backup-unencrypted');
});

test('checkSwmTtlZero passes only when shared-memory-ttl is permanently disabled (0) and resolves local .env token without leaking it', async (t) => {
  const okRes = await checkSwmTtlZero({
    dkgApiUrl: 'http://127.0.0.1:9200',
    dkgApiToken: 'test-token',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ttlMs: 0, ttlDays: 0 }) }),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.ttlMs, 0);

  const badRes = await checkSwmTtlZero({
    dkgApiUrl: 'http://127.0.0.1:9200',
    dkgApiToken: 'test-token',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ttlMs: 2592000000, ttlDays: 30 }) }),
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.ttlDays, 30);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-hc-env-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const fakeToken = 'synthetic-local-healthcheck-token';
  const envFile = path.join(tmpDir, '.env');
  fs.writeFileSync(envFile, `DKG_API_TOKEN="${fakeToken}"\n`, 'utf8');
  let seenAuth = '';
  const prevApiToken = process.env.DKG_API_TOKEN;
  const prevAuthToken = process.env.DKG_AUTH_TOKEN;
  delete process.env.DKG_API_TOKEN;
  delete process.env.DKG_AUTH_TOKEN;
  try {
    const envRes = await checkSwmTtlZero({
      dkgApiUrl: 'http://127.0.0.1:9200',
      envPaths: [envFile],
      tokenPath: '',
      fetchImpl: async (_url, init) => {
        seenAuth = init?.headers?.authorization || '';
        return { ok: true, status: 200, json: async () => ({ ttlMs: 0, ttlDays: 0 }) };
      },
    });
    assert.equal(envRes.ok, true);
    assert.equal(seenAuth, `Bearer ${fakeToken}`);
    assert.equal(JSON.stringify(envRes).includes(fakeToken), false);
  } finally {
    if (prevApiToken !== undefined) process.env.DKG_API_TOKEN = prevApiToken;
    if (prevAuthToken !== undefined) process.env.DKG_AUTH_TOKEN = prevAuthToken;
  }
});

test('new retail counter clinical-evidence packs validate cleanly with zero cite-only quotes', () => {
  const packs = [
    'protocols/clinical-evidence/diabetes-devices-insulin-cgm-counter.json',
    'protocols/clinical-evidence/retail-therapeutic-substitution-equivalences.json',
    'protocols/clinical-evidence/oat-controlled-substances-retail-safety.json',
    'protocols/clinical-evidence/anticoagulant-doac-bleeding-missed-dose-counter.json',
  ];
  for (const rel of packs) {
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    const v = validateClinicalEvidencePack(doc);
    assert.deepEqual(v, { ok: true, errors: [] }, `${rel} failed validation`);
    for (const item of doc.items) {
      assert.equal(item.sourceQuote ?? null, null, `${rel} item ${item.id} must keep sourceQuote null`);
    }
  }
});

test('new Oracle VPS systemd units use strict LF and contain zero secrets or personal paths', () => {
  const unitFiles = [
    'deploy/oracle-vps/pharmasoins-backup.service',
    'deploy/oracle-vps/pharmasoins-weekly-qa.service',
    'deploy/oracle-vps/pharmasoins-weekly-qa.timer',
    'deploy/oracle-vps/pharmasoins-healthcheck.service',
    'deploy/oracle-vps/pharmasoins-healthcheck.timer',
  ];
  for (const rel of unitFiles) {
    const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(raw.includes('\r'), false, `${rel} must use strict LF`);
    assert.equal(raw.includes('PharmaSoins'), false, `${rel} must spell Pharmasoins with lowercase s`);
    assert.doesNotMatch(raw, /[A-Za-z]:\\|\/Users\/|\/home\/|DKG_API_TOKEN=|Bearer\s+|AGE-SECRET-KEY/i, `${rel} must not contain secrets or local paths`);
  }
});
