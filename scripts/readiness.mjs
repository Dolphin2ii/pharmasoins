#!/usr/bin/env node
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { searchEvidence } from '../evidence.mjs';
import { parseSourceEvidence } from './source-evidence.mjs';
import { assertPublicIds, INTAKE_PHI } from './curate.mjs';

const ORIGINS = new Set(['http://172.18.0.1:27133', 'http://127.0.0.1:27133', 'http://localhost:27133', 'https://aipharmagent.com']);
const MAX_BYTES = 512 * 1024;
const LIMIT = 3;

// Exact origins only: credentials must never follow a configurable destination or redirect.
export function trustedOrigin(value) {
  assert(ORIGINS.has(value), 'Origin is not allowlisted');
  return value;
}

async function readResponse(response) {
  assert(response.ok, 'HTTP request failed');
  const reader = response.body.getReader();
  let bytes = 0;
  const chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      assert(bytes <= MAX_BYTES, 'Response exceeded limit');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const text = Buffer.concat(chunks).toString('utf8');
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    const messages = text.split(/\r?\n\r?\n/).map(frame => frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')).filter(Boolean).map(data => JSON.parse(data));
    assert.equal(messages.length, 1, 'Expected one stateless MCP response');
    return messages[0];
  }
  assert(response.headers.get('content-type')?.includes('application/json'), 'Unexpected response format');
  return JSON.parse(text);
}

export async function runReadiness({ origin = 'http://172.18.0.1:27133', token = process.env.AIPHARM_READER_TOKEN, timeoutMs = 25000, request = fetch, search = searchEvidence } = {}) {
  trustedOrigin(origin);
  assert(Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 30000, 'Timeout must be 1..30000 ms');
  const report = { ready: false, operationalReady: false, evidenceRetrievalReady: false, clinicalReady: false, checks: [], counts: {} };
  const check = async (name, operation) => {
    const started = performance.now();
    try {
      await operation();
      report.checks.push({ name, status: 'passed', durationMs: Math.round(performance.now() - started) });
    } catch {
      // Never echo server errors, response bodies, assertion values, credentials or source text.
      report.checks.push({ name, status: 'failed', durationMs: Math.round(performance.now() - started), error: 'Check failed or timed out; inspect service privately.' });
    }
  };
  const http = async (route, options = {}) => {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(async () => readResponse(await request(`${origin}${route}`, { ...options, redirect: 'error', signal: controller.signal }))),
        new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('Timeout')); }, timeoutMs); }),
      ]);
    } finally { clearTimeout(timer); }
  };
  let id = 0;
  const tool = async (name, args) => {
    const requestId = ++id;
    const payload = await http('/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token.trim()}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-03-26' },
      body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method: 'tools/call', params: { name, arguments: args } }),
    });
    assert.equal(payload.id, requestId);
    assert.equal(payload.jsonrpc, '2.0');
    assert(!payload.error && !payload.result?.isError, 'MCP tool failed');
    const content = payload.result?.content;
    assert(Array.isArray(content) && content.length === 1 && content[0].type === 'text');
    return JSON.parse(content[0].text);
  };
  await check('status', async () => {
    const status = await http('/status');
    for (const key of ['officialDocuments', 'sourceSegments', 'candidateCount', 'proposals']) {
      assert(Number.isSafeInteger(status[key]) && status[key] >= 0 && status[key] <= 1_000_000_000);
      report.counts[key] = status[key];
    }
    assert.equal(typeof status.sharedClinicalReady, 'boolean');
  });
  await check('identifier-rejected-before-query', async () => {
    let calls = 0;
    await assert.rejects(search({ term: 'NAM: ABCD12345678' }, async () => { calls++; throw new Error('Unexpected query'); }), /Patient-identifying/);
    assert.equal(calls, 0);
  });
  if (!token?.trim()) {
    for (const name of ['graph_info', 'search_evidence']) report.checks.push({ name, status: 'skipped', reason: 'AIPHARM_READER_TOKEN is missing.' });
    return report;
  }
  await check('graph_info', async () => {
    const graph = await tool('graph_info', {});
    assert.equal(graph.contextGraphId, 'aipharmagent');
    assert.equal(graph.view, 'shared-working-memory');
    assert.equal(graph.access, 'reader');
  });
  await check('search_evidence', async () => {
    const result = await tool('search_evidence', { term: 'pharm', limit: LIMIT });
    assert.equal(result.contextGraphId, 'aipharmagent');
    assert.equal(result.view, 'shared-working-memory');
    assert(Array.isArray(result.evidence) && result.evidence.length <= LIMIT);
    assert(!/(?:ontology#SourceDraft|file:\/\/|\/root\/|\/home\/|(?:^|["\s/])inbox\/|(?:^|["\s/])clippings\/)/i.test(JSON.stringify(result)), 'Private path or draft exposed');
    for (const item of result.evidence) {
      assert.equal(item.type, 'https://aipharmagent.com/ontology#ClinicalCandidate');
      if (item.reviewStatus === 'automatically-curated') {
        assert.equal(item.needsHumanReview, true);
        assert.equal(item.publicationStatus, 'automatically curated; not human verified');
        assert.equal(item.humanVerification, 'not-human-verified');
        for (const key of ['sourceHash', 'proposalHash', 'promptVersion', 'reuseEligibilityHash']) assert(/^[a-f0-9]{64}$/.test(item[key]));
        assert.equal(item.sourceDraft, `urn:aipharmagent:source-draft:${item.sourceHash}`);
        assert.equal(item.curatorProposal, `urn:aipharmagent:curator-proposal:${item.proposalHash}`);
        assert(['OPQ-partial-reproduction', 'INESSS-attribution', 'INESSS-noncommercial-attribution', 'CC-BY-4.0', 'CC0-1.0'].includes(item.reusePolicy));
        for (const [key, max] of [['reuseRightsUrl', 2000], ['reuseRightsQuote', 12000], ['reuseRightsLocator', 500], ['reuseAttribution', 2000]]) {
          assert(typeof item[key] === 'string' && item[key].trim() && item[key].length <= max);
          assert(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(item[key]) && !INTAKE_PHI.test(item[key]));
        }
        assert(item.reuseRightsUrl.startsWith('https://'));
        assertPublicIds({ sourceDocument: item.reuseRightsUrl }, 'reuseRightsUrl');
        assert(Array.isArray(item.sourceEvidence));
        assert(parseSourceEvidence({ ...item, sourceEvidence: JSON.stringify(item.sourceEvidence) }));
        assert.equal(typeof item.useTimeWarning, 'string');
        assert(item.useTimeWarning.includes('pharmacist'));
        assert(Array.isArray(item.curatorWarnings));
      } else {
        assert.equal(item.reviewStatus, 'reviewed');
        assert.equal(item.needsHumanReview, false);
        assert(item.publicationStatus === undefined || item.publicationStatus === 'human reviewed');
        assert(item.humanVerification === undefined || item.humanVerification === 'human-verified');
      }
      assert(/^https:\/\/aipharmagent\.com\/ka\/[^\s<>]+$/.test(item.id));
      for (const key of ['claim', 'topic', 'sourceQuote', 'sourceDocument']) assert.equal(typeof item[key], 'string');
      assert(item.claim.trim() && item.sourceQuote.trim() && item.sourceDocument.trim());
    }
    report.counts.sampledEvidence = result.evidence.length;
    report.counts.sampledAutomaticallyCuratedEvidence = result.evidence.filter(item => item.reviewStatus === 'automatically-curated').length;
    // Legacy review flags are reported separately, not re-certified as exact-payload human verification.
    report.counts.sampledReviewedEvidence = result.evidence.filter(item => item.reviewStatus === 'reviewed').length;
    report.counts.sampledHumanVerifiedEvidence = 0;
  });
  report.operationalReady = report.checks.every(check => check.status === 'passed');
  report.evidenceRetrievalReady = report.operationalReady && report.counts.sampledEvidence > 0;
  // Engineering probes cannot certify professional review or overall product readiness.
  report.ready = report.evidenceRetrievalReady && report.clinicalReady;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assert(process.argv.length <= 4, 'Too many arguments');
    const report = await runReadiness({ origin: process.argv[2] || 'http://172.18.0.1:27133', timeoutMs: process.argv[3] === undefined ? 25000 : Number(process.argv[3]) });
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ready ? 0 : 1;
  } catch {
    console.error('Readiness configuration failed. Use an exact documented origin and timeout of 1..30000 ms.');
    process.exitCode = 1;
  }
}
