import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSourceEvidence } from '../scripts/source-evidence.mjs';
import { assertShareable, payloadHash } from '../scripts/curate.mjs';

const passage = { sourceDocument: 'https://www.inesss.qc.ca/synthetic.pdf', sourceQuote: 'Synthetic disjoint evidence passage only.', pageNumber: 2 };
const entity = { '@id': 'urn:pharmagent:synthetic', '@type': 'pharm:ClinicalCandidate', claim: 'Synthetic compound claim.', topic: 'Synthetic', sourceDocument: { '@id': passage.sourceDocument }, sourceQuote: passage.sourceQuote, pageNumber: 2, needsHumanReview: false, reviewStatus: 'reviewed' };
const withPassages = passages => ({ ...entity, sourceEvidence: JSON.stringify(passages) });
const share = value => { const payload = { '@graph': [value] }; return assertShareable(payload, { payloadHash: payloadHash(payload), reviewer: 'Synthetic reviewer', sourceReviewed: true, clinicalReviewed: true, privacyReviewed: true, noPhi: true, status: 'pass' }, 'synthetic'); };

test('complete sourceEvidence parses disjoint passages without merging quotations and preserves legacy evidence', () => {
  assert.equal(parseSourceEvidence(entity), undefined);
  const passages = [passage, { ...passage, sourceQuote: 'Separate synthetic exception on another page.', pageNumber: 5 }];
  assert.deepEqual(parseSourceEvidence(withPassages(passages)), passages);
  assert.ok(share(withPassages(passages)).length);
  const glyphs = [passage, { ...passage, sourceQuote: 'Exact PDF bullet \u0084 is retained for review.' }];
  assert.deepEqual(parseSourceEvidence(withPassages(glyphs)), glyphs);
});

test('sourceEvidence rejects malformed, unbounded or primary-citation mismatched evidence sets', () => {
  for (const value of [null, 'not JSON', '[]', 'null', JSON.stringify(Array(11).fill(passage)), ' '.repeat(128 * 1024 + 1)]) {
    assert.throws(() => parseSourceEvidence({ ...entity, sourceEvidence: value }), /sourceEvidence/);
  }
  for (const change of [{ sourceQuote: '' }, { sourceQuote: 'x'.repeat(4001) }, { sourceQuote: 'control\u0000text' }, { pageNumber: 0 }, { pageNumber: '2' }, { sourceDocument: 'x'.repeat(2001) }, { extra: true }]) {
    assert.throws(() => parseSourceEvidence(withPassages([passage, { ...passage, ...change }])), /sourceEvidence/);
  }
  for (const pageNumber of [true, '02', '2e0', 0, 2.5]) assert.throws(() => parseSourceEvidence({ ...withPassages([passage]), pageNumber }), /primary page/);
  for (const change of [{ sourceDocument: 'urn:test:other' }, { sourceQuote: 'Different primary quote.' }, { pageNumber: 3 }]) {
    assert.throws(() => parseSourceEvidence(withPassages([{ ...passage, ...change }])), /primary citation/);
  }
});

test('promotion checks each decoded supporting passage for private sources and encoded identifiers', () => {
  for (const sourceDocument of ['file:///private/source', 'https://user:secret@example.org/doc', 'http://example.org/doc', 'https://127.0.0.1/doc', 'urn:aipharmagent:contribution:synthetic', 'urn:aipharmagent:aqpp-msss-2025:synthetic', 'urn:patient:synthetic']) {
    assert.throws(() => share(withPassages([passage, { ...passage, sourceDocument }])));
  }
  const encoded = withPassages([passage, { ...passage, sourceQuote: 'NAM: ABCD12345678' }]);
  encoded.sourceEvidence = encoded.sourceEvidence.replaceAll('A', '\\u0041');
  assert.throws(() => share(encoded), /PHI/);
});
