import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DPD_LICENCE_MANIFEST,
  DpdTransportError,
  buildDpdProductUrl,
  fetchDpdProduct,
  normalizeDpdProduct,
  validateDpdLicenceManifest,
} from '../scripts/health-canada-dpd.mjs';
import { USER_AGENT } from '../scripts/official-http.mjs';

const NOW = Date.parse('2026-11-23T12:00:00.000Z');

function sampleRow(overrides = {}) {
  return {
    drug_code: 12345,
    drug_identification_number: '00123456',
    brand_name: 'AMOXICILLINE TEST FR',
    class_name: 'Human',
    company_name: 'LABORATOIRE SYNTHÉTIQUE INC.',
    last_update_date: '2026-10-15',
    ...overrides,
  };
}

test('validates drug_code bounds, builds strict URL, and preserves leading-zero DIN in object and array payloads', () => {
  assert.equal(
    buildDpdProductUrl(12345),
    'https://health-products.canada.ca/api/drug/drugproduct/?id=12345&lang=fr&type=json',
  );
  for (const bad of [0, -1, 1.5, '0123', '123&brandname=x', 'abc', 1000000000, '', true, [12345]]) {
    assert.throws(() => buildDpdProductUrl(bad), /drugCode/);
  }

  const fromObj = normalizeDpdProduct({ drugCode: 12345, rawPayload: sampleRow(), now: NOW });
  const fromArr = normalizeDpdProduct({ drugCode: 12345, rawPayload: [sampleRow()], now: NOW });

  assert.equal(fromObj.din, '00123456');
  assert.equal(fromArr.din, '00123456');
  assert.equal(fromObj['@type'], 'pharm:ProductMetadata');
  assert.equal(fromObj.metadataOnly, true);
  assert.equal(fromObj.isClinicalClaim, false);
  assert.equal(fromObj.marketStatus, 'unknown');
  assert.equal(fromObj.publicationStatus, 'automatically curated; not human verified');
  assert.equal(fromObj.humanVerification, 'not-human-verified');
  assert.equal(fromObj.needsHumanReview, true);
  assert.equal(fromObj.licenceVersion, '2.0');
  assert.ok(fromObj.attribution.includes('Open Government Licence'));
  assert.ok(fromObj.noEndorsementNotice.includes('No endorsement'));
  assert.equal(fromObj.scopeStatus, 'human');
});

test('handles null/malformed dates, non-human/unknown classes, strips unknown fields, rejects conflicting rows & control keys, and blocks PHI', () => {
  const nullDate = normalizeDpdProduct({
    drugCode: 12345,
    rawPayload: sampleRow({ last_update_date: null }),
    now: NOW,
  });
  assert.equal(nullDate.lastUpdateDate, null);
  assert.equal(nullDate.lastUpdateDateStatus, 'absent');

  const badDate = normalizeDpdProduct({
    drugCode: 12345,
    rawPayload: sampleRow({ last_update_date: '2026-13-45' }),
    now: NOW,
  });
  assert.equal(badDate.lastUpdateDate, null);
  assert.equal(badDate.lastUpdateDateStatus, 'malformed');

  const vet = normalizeDpdProduct({
    drugCode: 12345,
    rawPayload: sampleRow({ class_name: 'Veterinary' }),
    now: NOW,
  });
  assert.equal(vet.scopeStatus, 'excluded-non-human');

  const unresolved = normalizeDpdProduct({
    drugCode: 12345,
    rawPayload: sampleRow({ class_name: 'CustomClass' }),
    now: NOW,
  });
  assert.equal(unresolved.scopeStatus, 'unresolved');

  const stripped = normalizeDpdProduct({
    drugCode: 12345,
    rawPayload: sampleRow({
      monograph_fulltext: 'Should be dropped',
      company_contact_email: 'x@example.invalid',
      indication: 'Should be dropped',
    }),
    now: NOW,
  });
  assert.deepEqual(stripped.droppedFields, ['company_contact_email', 'indication', 'monograph_fulltext']);
  assert.equal(JSON.stringify(stripped).includes('Should be dropped'), false);

  // Conflicting multi-row metadata (e.g. Human vs Veterinary) fails closed
  assert.throws(
    () => normalizeDpdProduct({
      drugCode: 12345,
      rawPayload: [sampleRow({ class_name: 'Human' }), sampleRow({ class_name: 'Veterinary' })],
      now: NOW,
    }),
    /conflicting product metadata/,
  );

  // Control characters or oversized object keys refused
  assert.throws(
    () => normalizeDpdProduct({ drugCode: 12345, rawPayload: sampleRow({ 'bad\x00key': 'x' }), now: NOW }),
    /Invalid or oversized key/,
  );

  // Boolean/array drug_code coercion and malformed retrievedAt refused
  assert.throws(
    () => normalizeDpdProduct({ drugCode: 1, rawPayload: sampleRow({ drug_code: true }), now: NOW }),
    /drug_code mismatch/,
  );
  assert.throws(
    () => normalizeDpdProduct({ drugCode: 12345, rawPayload: sampleRow(), retrievedAt: 'not-a-date', now: NOW }),
    /Invalid retrievedAt/,
  );

  assert.throws(
    () => normalizeDpdProduct({ drugCode: 12345, rawPayload: sampleRow({ brand_name: 'patient Tremblay RAMQ ABCD12345678' }), now: NOW }),
    /PHI/,
  );
  assert.throws(
    () => normalizeDpdProduct({ drugCode: 12345, rawPayload: sampleRow({ drug_code: 99999 }), now: NOW }),
    /drug_code mismatch/,
  );
  assert.throws(
    () => normalizeDpdProduct({ drugCode: 12345, rawPayload: sampleRow({ drug_identification_number: 123456 }), now: NOW }),
    /8-digit string/,
  );
});

test('deduplicates identical canonical data across JSON key orderings and tracks new revisions without erasing history', () => {
  const rowOrderA = {
    drug_code: 12345,
    drug_identification_number: '00123456',
    brand_name: 'AMOXICILLINE TEST FR',
    class_name: 'Human',
    company_name: 'LABO TEST',
    last_update_date: '2026-10-15',
  };
  const rowOrderB = {
    last_update_date: '2026-10-15',
    company_name: 'LABO TEST',
    class_name: 'Human',
    brand_name: 'AMOXICILLINE TEST FR',
    drug_identification_number: '00123456',
    drug_code: 12345,
  };
  const rev1 = normalizeDpdProduct({ drugCode: 12345, rawPayload: rowOrderA, now: NOW });
  assert.equal(rev1.revisionRelation, 'initial');

  const dup = normalizeDpdProduct({ drugCode: 12345, rawPayload: rowOrderB, previousRevision: rev1, now: NOW + 5000 });
  assert.equal(dup.canonicalRecordHash, rev1.canonicalRecordHash);
  assert.equal(dup.revisionRelation, 'unchanged-duplicate');
  assert.equal(dup.previousCanonicalHash, rev1.canonicalRecordHash);

  const rev2 = normalizeDpdProduct({
    drugCode: 12345,
    rawPayload: { ...rowOrderB, brand_name: 'AMOXICILLINE NOUVEAU NOM' },
    previousRevision: rev1,
    now: NOW + 10000,
  });
  assert.notEqual(rev2.canonicalRecordHash, rev1.canonicalRecordHash);
  assert.equal(rev2.revisionRelation, 'new-revision');
  assert.equal(rev2.previousCanonicalHash, rev1.canonicalRecordHash);
});

test('licence spoof, version drift, expiry, robots refusal, User-Agent parity, 403/429/5xx, invalid JSON, and oversized stream fail closed', async () => {
  assert.throws(
    () => validateDpdLicenceManifest({ ...DPD_LICENCE_MANIFEST, licenceVersion: '1.0' }, { now: NOW }),
    /OGL-Canada 2.0/,
  );
  assert.throws(
    () => validateDpdLicenceManifest({ ...DPD_LICENCE_MANIFEST, attribution: '' }, { now: NOW }),
    /attribution/,
  );
  assert.throws(
    () => validateDpdLicenceManifest({ ...DPD_LICENCE_MANIFEST, recheckAfter: '2026-11-22' }, { now: NOW }),
    /expired/,
  );

  let bodyCalls = 0;
  await assert.rejects(
    fetchDpdProduct({
      drugCode: 12345,
      now: NOW,
      robotsImpl: async () => false,
      fetchImpl: () => { bodyCalls++; assert.fail('fetch should not run on robots refusal'); },
    }),
    /Robots policy refused/,
  );
  assert.equal(bodyCalls, 0);

  // Verify User-Agent matches USER_AGENT used by robotsPermits
  let sentHeaders = null;
  await fetchDpdProduct({
    drugCode: 12345,
    now: NOW,
    robotsImpl: async () => true,
    fetchImpl: async (_url, init) => {
      sentHeaders = init.headers;
      return new Response(JSON.stringify(sampleRow()), { status: 200 });
    },
  });
  assert.equal(sentHeaders['User-Agent'], USER_AGENT);

  let calls429 = 0;
  const err429 = await fetchDpdProduct({
    drugCode: 12345,
    now: NOW,
    robotsImpl: async () => true,
    fetchImpl: async () => { calls429++; return new Response('slow down', { status: 429, headers: { 'retry-after': '30' } }); },
  }).catch((e) => e);
  assert.equal(calls429, 1);
  assert.ok(err429 instanceof DpdTransportError);
  assert.equal(err429.status, 429);
  assert.equal(err429.retryAfterMs, 30000);

  let calls403 = 0;
  await assert.rejects(
    fetchDpdProduct({
      drugCode: 12345,
      now: NOW,
      robotsImpl: async () => true,
      fetchImpl: async () => { calls403++; return new Response('forbidden', { status: 403 }); },
    }),
    /refused \(403\)/,
  );
  assert.equal(calls403, 1);

  let calls503 = 0;
  const okAfterRetry = await fetchDpdProduct({
    drugCode: 12345,
    now: NOW,
    robotsImpl: async () => true,
    fetchImpl: async () => {
      calls503++;
      if (calls503 === 1) return new Response('busy', { status: 503 });
      return new Response(JSON.stringify(sampleRow()), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal(calls503, 2);
  assert.equal(okAfterRetry.din, '00123456');

  await assert.rejects(
    fetchDpdProduct({
      drugCode: 12345,
      now: NOW,
      robotsImpl: async () => true,
      fetchImpl: async () => new Response('{not json', { status: 200 }),
    }),
    /not valid JSON/,
  );

  const oversizedStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(200 * 1024));
      controller.enqueue(new Uint8Array(100 * 1024));
      controller.close();
    },
  });
  await assert.rejects(
    fetchDpdProduct({
      drugCode: 12345,
      now: NOW,
      robotsImpl: async () => true,
      fetchImpl: async () => new Response(oversizedStream, { status: 200 }),
    }),
    /exceeded/,
  );
});
