import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROTOCOL_SCHEMA_VERSION,
  RAMQ_SCHEMA_VERSION,
  validateClinicalProtocol,
  validateRamqCodeCatalog,
  filterIntakeQuestions,
  evaluateProtocolRedFlags,
} from '../clinical/shared/protocols.mjs';
import { validateAllProtocols } from '../scripts/validate-protocols.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TEMPLATE = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'protocols', 'conditions', 'example-pl67-minor-ailment.template.json'), 'utf8'),
);

test('validateAllProtocols passes on committed protocol and RAMQ files', () => {
  const res = validateAllProtocols();
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.ok(res.conditionFiles >= 1);
  assert.ok(res.ramqCodes >= 5);
});

test('validateClinicalProtocol rejects missing citations, http links, bad severity, and PII patterns', () => {
  const bad = structuredClone(TEMPLATE);
  bad.citations = [{ authority: 'OPQ', title: 'Test', url: 'http://example.com', publishedDate: '2026-12-04' }];
  bad.redFlags[0].severity = 'unknown-level';
  bad.summary.fr = 'Patient RAMQ TEST12345678 test@example.com';

  const res = validateClinicalProtocol(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('https://')));
  assert.ok(res.errors.some((e) => e.includes('severity')));
  assert.ok(res.errors.some((e) => e.includes('RAMQ identifier')));
  assert.ok(res.errors.some((e) => e.includes('email')));
});

test('filterIntakeQuestions gates age-specific pediatric weight question', () => {
  const adultQs = filterIntakeQuestions(TEMPLATE, { age: 35, sex: 'female' }).map((q) => q.id);
  const childQs = filterIntakeQuestions(TEMPLATE, { age: 8, sex: 'male' }).map((q) => q.id);

  assert.equal(adultQs.includes('pediatric_weight_kg'), false);
  assert.equal(childQs.includes('pediatric_weight_kg'), true);
});

test('evaluateProtocolRedFlags is deterministic for matches and clean when absent', () => {
  assert.deepEqual(
    evaluateProtocolRedFlags(TEMPLATE, { severe_pain_or_vision_loss: false, persistent_days: 2 }),
    [],
  );

  const urgent = evaluateProtocolRedFlags(TEMPLATE, { severe_pain_or_vision_loss: true, persistent_days: 9 });
  assert.deepEqual(urgent.map((x) => x.code), ['acute-urgent-symptom', 'prolonged-course-72h']);
  assert.equal(urgent[0].severity, 'urgent-911');
  assert.equal(urgent[0].citationRef, 'opq-pl67-ref');
});

test('validateRamqCodeCatalog validates starter catalog and rejects duplicates or empty citations', () => {
  const valid = {
    schemaVersion: RAMQ_SCHEMA_VERSION,
    updatedAt: '2026-12-04',
    codes: [
      {
        code: 'O',
        category: 'service-exception',
        label: { fr: 'Code O', en: 'Code O' },
        summary: { fr: 'Résumé valide', en: 'Valid summary' },
        verificationStatus: 'needs-official-verification',
        effectiveDate: '2026-12-04',
        conditions: ['Condition 1'],
        exclusions: [],
        citations: [
          {
            authority: 'RAMQ',
            title: 'Manuel',
            url: 'https://www.ramq.gouv.qc.ca/',
            publishedDate: '2026-12-04',
          },
        ],
      },
    ],
  };
  assert.equal(validateRamqCodeCatalog(valid).ok, true);
  assert.equal(PROTOCOL_SCHEMA_VERSION, 'pharmasoins-protocol-v1');

  const dup = structuredClone(valid);
  dup.codes.push(structuredClone(valid.codes[0]));
  dup.codes[1].citations = [];
  const res = validateRamqCodeCatalog(dup);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('duplicate code')));
  assert.ok(res.errors.some((e) => e.includes('primary HTTPS citation')));
});
