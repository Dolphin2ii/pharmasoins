import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeDpdProduct } from '../scripts/health-canada-dpd.mjs';
import {
  SWM_ONLY_VIEW,
  queryProductMetadataSwm,
  validateProductMetadataRecord,
} from '../scripts/product-metadata-contract.mjs';

const NOW = Date.parse('2026-11-23T12:00:00.000Z');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMetadata(overrides = {}) {
  const base = normalizeDpdProduct({
    drugCode: 54321,
    rawPayload: {
      drug_code: 54321,
      drug_identification_number: '02245678',
      brand_name: 'METFORMINE TEST FR',
      class_name: 'Human',
      company_name: 'PHARMA SYNTHÉTIQUE LTÉE',
      last_update_date: '2026-10-01',
    },
    now: NOW,
  });
  return { ...base, ...overrides };
}

test('schema file exists and defines strict non-clinical ProductMetadata contract', async () => {
  const schemaText = await fs.readFile(path.join(root, 'kg/schema/product-metadata.schema.json'), 'utf8');
  const schema = JSON.parse(schemaText);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.metadataOnly.const, true);
  assert.equal(schema.properties.isClinicalClaim.const, false);
  assert.equal(schema.properties.marketStatus.const, 'unknown');
  assert.equal(schema.properties.humanVerification.const, 'not-human-verified');
  assert.equal(schema.properties.publicationStatus.const, 'automatically curated; not human verified');
});

test('queryProductMetadataSwm uses shared-working-memory only with zero WM fallback and stamps uncertainty', async () => {
  const record = makeMetadata();
  const calls = [];
  const res = await queryProductMetadataSwm({
    din: '02245678',
    request: async (method, route, body) => {
      calls.push({ method, route, body });
      return {
        results: {
          bindings: [
            {
              id: { value: record['@id'] },
              recordJson: { value: JSON.stringify(record) },
            },
          ],
        },
      };
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.contextGraphId, 'aipharmagent');
  assert.equal(calls[0].body.view, SWM_ONLY_VIEW);
  assert.equal(res.view, 'shared-working-memory');
  assert.equal(res.wmFallback, false);
  assert.equal(res.count, 1);
  assert.equal(res.items[0].din, '02245678');
  assert.equal(res.items[0].applicability.status, 'unknown');
  assert.equal(res.items[0].applicability.authority, false);
  assert.equal(res.items[0].applicability.reimbursementStatus, 'unknown');
  assert.ok(res.items[0].useTimeWarning.includes('not human verified'));
});

test('rejects ClinicalCandidate/ClinicalClaim spoofing, unknown keys, cross-field ID mismatch, human-verified promotion, missing provenance, exclusions, and PHI', () => {
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ '@type': 'pharm:ClinicalCandidate' })),
    /Unsupported ProductMetadata @type/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ claim: 'Should never appear' })),
    /cannot carry clinical claim field/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ 'rdf:type': 'pharm:ClinicalCandidate' })),
    /Unsupported ProductMetadata field/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ clinicalGuidance: 'Take with food' })),
    /cannot carry clinical claim field/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ reimbursement: 'covered' })),
    /Unsupported ProductMetadata field/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ drugCode: 99999 })),
    /mismatched ProductMetadata @id/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ sourceDocument: { '@id': 'https://health-products.canada.ca/api/drug/drugproduct/?id=99999&lang=fr&type=json' } })),
    /mismatched ProductMetadata sourceDocument/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ humanVerification: 'human-verified' })),
    /unverified automatic status/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ publicationStatus: 'human reviewed' })),
    /unverified automatic status/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ marketStatus: 'marketed' })),
    /marketStatus must remain unknown/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ attribution: 'short' })),
    /exact licence attribution/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ exclusions: ['personal-information'] })),
    /exclusions/,
  );
  assert.throws(
    () => validateProductMetadataRecord(makeMetadata({ brandName: 'patient Tremblay RAMQ ABCD12345678' })),
    /Patient-identifying information/,
  );
});

test('queryProductMetadataSwm binds returned row id/DIN/drugCode to query, bounds JSON size, and fails closed on invalid input', async () => {
  await assert.rejects(
    queryProductMetadataSwm({ din: '123', request: async () => ({}) }),
    /8-digit/,
  );
  await assert.rejects(
    queryProductMetadataSwm({
      drugCode: 54321,
      request: async () => ({
        results: {
          bindings: [{
            id: { value: 'https://aipharmagent.com/ka/dpd-product/54321' },
            recordJson: { value: JSON.stringify(makeMetadata({ humanVerification: 'human-verified' })) },
          }],
        },
      }),
    }),
    /unverified automatic status/,
  );

  // Wrong DIN returned for queried DIN fails closed
  const otherDrug = normalizeDpdProduct({
    drugCode: 99999,
    rawPayload: {
      drug_code: 99999,
      drug_identification_number: '99999999',
      brand_name: 'AUTRE MEDICAMENT',
      class_name: 'Human',
      company_name: 'LABO AUTRE',
      last_update_date: '2026-10-01',
    },
    now: NOW,
  });
  await assert.rejects(
    queryProductMetadataSwm({
      din: '02245678',
      request: async () => ({
        results: {
          bindings: [{
            id: { value: otherDrug['@id'] },
            recordJson: { value: JSON.stringify(otherDrug) },
          }],
        },
      }),
    }),
    /DIN mismatch with query/,
  );

  // Mismatched row.id fails closed
  const record = makeMetadata();
  await assert.rejects(
    queryProductMetadataSwm({
      din: '02245678',
      request: async () => ({
        results: {
          bindings: [{
            id: { value: 'https://aipharmagent.com/ka/dpd-product/99999' },
            recordJson: { value: JSON.stringify(record) },
          }],
        },
      }),
    }),
    /row id mismatch/,
  );

  // Oversized row JSON (>64 KiB) fails closed before JSON.parse
  await assert.rejects(
    queryProductMetadataSwm({
      din: '02245678',
      request: async () => ({
        results: {
          bindings: [{
            id: { value: record['@id'] },
            recordJson: { value: 'x'.repeat(70 * 1024) },
          }],
        },
      }),
    }),
    /exceeds size bound/,
  );
});
