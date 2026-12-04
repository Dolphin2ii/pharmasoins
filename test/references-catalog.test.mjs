import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REFERENCES_SCHEMA_VERSION,
  validateReferencesCatalog,
  validateLocalReferenceEntry,
  searchReferences,
  mergeLocalReferences,
} from '../clinical/shared/references-catalog.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'protocols', 'references-catalog.json'), 'utf8'));

test('committed references-catalog.json passes validation with 7 categories and >= 80 entries', () => {
  const res = validateReferencesCatalog(CATALOG);
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(CATALOG.schemaVersion, REFERENCES_SCHEMA_VERSION);
  assert.equal(CATALOG.categories.length, 7);
  assert.ok(CATALOG.references.length >= 80, `Expected >= 80 references, got ${CATALOG.references.length}`);
  const aqpp = CATALOG.references.find((r) => r.id.startsWith('aqpp-'));
  assert.equal(aqpp?.accessType, 'free-account-required');
});

test('searchReferences supports bilingual PL 67 synonyms, accent folding, and title-first ranking', () => {
  const acneHits = searchReferences(CATALOG, { query: 'acne' });
  assert.ok(acneHits.some((r) => r.authority === 'ABCPQ' && r.accessType === 'free-account-required'));

  const pinkEyeHits = searchReferences(CATALOG, { query: 'pink eye' });
  assert.ok(pinkEyeHits.some((r) => r.id === 'abcpq-pl67-conjonctivite-bacterienne'));

  const inesssHits = searchReferences(CATALOG, { query: 'INESSS' });
  assert.ok(inesssHits.length >= 2);
  assert.equal(inesssHits[0].title.toLowerCase().includes('inesss'), true);
});

test('validateReferencesCatalog rejects non-HTTPS URLs, storage mirrors, duplicate URLs, and PII', () => {
  const bad = structuredClone(CATALOG);
  bad.references[0].url = 'http://insecure.example.com/guide.pdf';
  bad.references[1].url = 'https://mirror.example.supabase.co/storage/v1/object/public/docs/a.pdf';
  bad.references[2].url = bad.references[3].url;
  bad.references[4].title = 'Patient TEST12345678 note@example.com';

  const res = validateReferencesCatalog(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('https://')));
  assert.ok(res.errors.some((e) => e.includes('object-storage mirror')));
  assert.ok(res.errors.some((e) => e.includes('duplicate URL')));
  assert.ok(res.errors.some((e) => e.includes('RAMQ identifier')));
  assert.ok(res.errors.some((e) => e.includes('email address')));
});

test('mergeLocalReferences filters unsafe URLs/PII, namespaces IDs, and preserves accessType', () => {
  const originalLen = CATALOG.references.length;
  assert.equal(validateLocalReferenceEntry({ title: 'Bad', url: 'javascript:alert(1)' }).ok, false);

  const merged = mergeLocalReferences(CATALOG, [
    {
      id: CATALOG.references[0].id,
      title: 'Protocole interne anticoagulation',
      url: 'https://intranet.pharmacie.local/anticoag.pdf',
      category: 'populations-particulieres',
      accessType: 'free-account-required',
    },
    {
      title: 'XSS link',
      url: 'javascript:alert(1)',
    },
    {
      title: 'Insecure HTTP link',
      url: 'http://intranet.pharmacie.local/a.pdf',
    },
    {
      title: 'Mirror leak',
      url: 'https://cdn.example.com/storage/v1/object/public/a.pdf',
    },
    {
      title: 'Leak RAMQ TEST12345678 test@example.com',
      url: 'https://intranet.pharmacie.local/b.pdf',
    },
  ]);

  assert.equal(CATALOG.references.length, originalLen);
  assert.equal(merged.length, originalLen + 1);
  const localItem = merged[merged.length - 1];
  assert.equal(localItem.sourceScope, 'local');
  assert.equal(localItem.id.startsWith('local-'), true);
  assert.notEqual(localItem.id, CATALOG.references[0].id);
  assert.equal(localItem.accessType, 'free-account-required');
  assert.equal(localItem.isPdf, true);
});
