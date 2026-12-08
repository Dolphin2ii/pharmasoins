import test from 'node:test';
import assert from 'node:assert/strict';
import { runReadiness, trustedOrigin } from '../scripts/readiness.mjs';

const TOKEN = 'synthetic-reader-secret';
const status = { officialDocuments: 42, sourceSegments: 221, candidateCount: 0, proposals: 0, sharedClinicalReady: false };
const graph = { contextGraphId: 'pharmasoins', legacyArchiveContextGraphId: 'aipharmagent', view: 'shared-working-memory', access: 'reader' };
const item = { id: 'https://aipharmagent.com/ka/synthetic-test', type: 'https://aipharmagent.com/ontology#ClinicalCandidate', reviewStatus: 'reviewed', needsHumanReview: false, claim: 'Synthetic pharmacy reference', topic: 'pharmacy', sourceQuote: 'Synthetic pharmacy reference', sourceDocument: 'https://example.org/source' };

function fixture({ evidence = [item], graphValue = graph, sse = true } = {}) {
  const calls = [];
  return {
    calls,
    request: async (url, options) => {
      calls.push({ url, options });
      assert.equal(options.redirect, 'error');
      if (url.endsWith('/status')) {
        assert.equal(options.headers?.authorization, undefined);
        return Response.json(status);
      }
      assert.equal(options.headers.authorization, `Bearer ${TOKEN}`);
      const body = JSON.parse(options.body);
      assert(['graph_info', 'search_evidence'].includes(body.params.name));
      const value = body.params.name === 'graph_info'
        ? graphValue
        : { contextGraphId: 'aipharmagent', view: 'shared-working-memory', access: 'reader', evidence };
      const payload = { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } };
      return sse ? new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : Response.json(payload);
    },
  };
}

test('bounded read-only smoke supports actual stateless SSE and JSON transports', async () => {
  for (const sse of [true, false]) {
    const { request, calls } = fixture({ sse });
    const report = await runReadiness({ token: TOKEN, request });
    assert.equal(report.ready, false);
    assert.equal(report.evidenceRetrievalReady, true);
    assert.equal(report.operationalReady, true);
    assert.equal(report.clinicalReady, false);
    assert.equal(report.counts.sampledReviewedEvidence, 1);
    assert.equal(calls.length, 3);
    assert(report.checks.every(check => check.status === 'passed' && check.durationMs >= 0));
    assert(!JSON.stringify(report).includes(TOKEN));
    assert(!JSON.stringify(calls).includes('ABCD12345678'));
    const search = JSON.parse(calls[2].options.body);
    assert.deepEqual(search.params.arguments, { term: 'pharm', limit: 3 });
  }
});

test('empty reviewed corpus is operationally reachable but never ready', async () => {
  const report = await runReadiness({ token: TOKEN, request: fixture({ evidence: [] }).request });
  assert.equal(report.operationalReady, true);
  assert.equal(report.ready, false);
  assert.equal(report.clinicalReady, false);
  assert.equal(report.counts.sampledReviewedEvidence, 0);
});

test('automated evidence is retrieval-ready without claiming human or clinical verification', async () => {
  const automated = {
    ...item, reviewStatus: 'automatically-curated', needsHumanReview: true,
    reuseEligibilityHash: 'd'.repeat(64), reusePolicy: 'CC-BY-4.0',
    reuseRightsUrl: 'https://example.org/rights', reuseRightsQuote: 'Synthetic permission quotation retained exactly.',
    reuseRightsLocator: 'Rights page, paragraph 1', reuseAttribution: 'Synthetic publisher attribution',
    publicationStatus: 'automatically curated; not human verified', humanVerification: 'not-human-verified',
    sourceHash: 'a'.repeat(64), proposalHash: 'b'.repeat(64), promptVersion: 'c'.repeat(64),
    sourceDraft: `urn:aipharmagent:source-draft:${'a'.repeat(64)}`,
    curatorProposal: `urn:aipharmagent:curator-proposal:${'b'.repeat(64)}`,
    sourceEvidence: [{ sourceDocument: item.sourceDocument, sourceQuote: item.sourceQuote, pageNumber: null }],
    curatorWarnings: [], useTimeWarning: 'A pharmacist must verify clinical applicability at use time.',
  };
  for (const reusePolicy of ['INESSS-attribution', 'INESSS-noncommercial-attribution']) {
    const supported = await runReadiness({ token: TOKEN, request: fixture({ evidence: [{ ...automated, reusePolicy }] }).request });
    assert.equal(supported.evidenceRetrievalReady, true);
    assert.equal(supported.clinicalReady, false);
  }
  const report = await runReadiness({ token: TOKEN, request: fixture({ evidence: [automated] }).request });
  assert.equal(report.operationalReady, true);
  assert.equal(report.evidenceRetrievalReady, true);
  assert.equal(report.counts.sampledEvidence, 1);
  assert.equal(report.counts.sampledAutomaticallyCuratedEvidence, 1);
  assert.equal(report.counts.sampledReviewedEvidence, 0);
  assert.equal(report.counts.sampledHumanVerifiedEvidence, 0);
  assert.equal(report.clinicalReady, false);
  assert.equal(report.ready, false);
  for (const key of ['publicationStatus', 'humanVerification', 'sourceHash', 'proposalHash', 'promptVersion', 'sourceDraft', 'curatorProposal', 'sourceEvidence', 'useTimeWarning', 'curatorWarnings', 'reuseEligibilityHash', 'reusePolicy', 'reuseRightsUrl', 'reuseRightsQuote', 'reuseRightsLocator', 'reuseAttribution']) {
    const invalid = { ...automated }; delete invalid[key];
    const failure = await runReadiness({ token: TOKEN, request: fixture({ evidence: [invalid] }).request });
    assert.equal(failure.checks.find(check => check.name === 'search_evidence').status, 'failed', key);
  }
});

test('missing reader token skips authenticated probes and cannot be green', async () => {
  const { request, calls } = fixture();
  const report = await runReadiness({ token: ' ', request });
  assert.equal(report.ready, false);
  assert.equal(report.operationalReady, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(report.checks.filter(check => check.status === 'skipped').map(check => check.name), ['graph_info', 'search_evidence']);
});

test('untrusted origins rejected before any request including lookalikes and credentials', async () => {
  for (const origin of ['https://evil.example', 'https://aipharmagent.com.evil.example', 'https://aipharmagent.com@evil.example', 'https://aipharmagent.com/redirect', 'http://localhost:8080', 'http://172.18.0.1:27133/', 'http://aipharmagent.com']) {
    assert.throws(() => trustedOrigin(origin));
    await assert.rejects(runReadiness({ origin, token: TOKEN, request: () => assert.fail('Unexpected network request') }));
  }
});

test('timeouts bound even an uncooperative injected request and never expose errors', async () => {
  let signal;
  const report = await runReadiness({ token: '', timeoutMs: 5, request: (_url, options) => { signal = options.signal; return new Promise(() => {}); } });
  assert.equal(signal.aborted, true);
  assert.equal(report.checks[0].status, 'failed');
  const errors = await runReadiness({ token: TOKEN, request: async () => { throw new Error(`${TOKEN} /root/private/source.txt`); } });
  assert.equal(errors.ready, false);
  assert(!JSON.stringify(errors).includes(TOKEN));
  assert(!JSON.stringify(errors).includes('/root/'));
});

test('reject drafts, private paths, wrong scope, owner token and excessive result counts', async () => {
  for (const evidence of [[{ ...item, type: 'https://aipharmagent.com/ontology#SourceDraft' }], [{ ...item, sourceDocument: 'file:///root/private/raw.pdf' }], [{ ...item, sourceQuote: '/home/operator/inbox/raw.txt' }], [item, item, item, item], [{ ...item, needsHumanReview: true }]]) {
    const report = await runReadiness({ token: TOKEN, request: fixture({ evidence }).request });
    assert.equal(report.ready, false);
    assert.equal(report.checks.find(check => check.name === 'search_evidence').status, 'failed');
  }
  for (const graphValue of [{ ...graph, view: 'working-memory' }, { ...graph, contextGraphId: 'other' }, { ...graph, access: 'owner-staging' }]) {
    const report = await runReadiness({ token: TOKEN, request: fixture({ graphValue }).request });
    assert.equal(report.ready, false);
  }
});

test('identifier guard must reject before query; a rejection after querying fails the check', async () => {
  const report = await runReadiness({ token: '', request: fixture().request, search: async (_input, query) => { try { await query(); } catch {} throw new Error('Patient-identifying information'); } });
  assert.equal(report.checks.find(check => check.name === 'identifier-rejected-before-query').status, 'failed');
});

test('HTTP redirects, malformed MCP and oversized streams fail closed with redacted output', async () => {
  for (const response of [new Response('', { status: 302, headers: { location: 'https://evil.example' } }), new Response(TOKEN, { headers: { 'content-type': 'application/json' } }), new Response('x'.repeat(512 * 1024 + 1), { headers: { 'content-type': 'application/json' } })]) {
    const report = await runReadiness({ token: '', request: async () => response });
    assert.equal(report.ready, false);
    assert.equal(report.checks[0].status, 'failed');
    assert(!JSON.stringify(report).includes(TOKEN));
  }
});
