import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPharmacyCaseGraph } from '../scripts/pharmacy-graph.mjs';
import { createPharmacyMcpServer } from '../scripts/pharmacy-mcp.mjs';

test('pharmacy-graph enforces zero-PII, indexes longitudinal cases in SQLite+FTS5, and supports Law 25 deletion', () => {
  const graph = createPharmacyCaseGraph({ dbPath: ':memory:' });
  try {
    assert.throws(
      () => graph.upsertCase({
        caseCode: 'PS-9999-0001',
        firstName: 'Jean',
        aiBrief: { answers: {} },
      }),
      (err) => err.code === 'pii-fields-present',
    );
    assert.throws(
      () => graph.upsertCase({
        caseCode: 'PS-9999-0002',
        aiBrief: { text: 'Joindre ABCD95031500 ou 514-555-0199 ou patient@example.com' },
      }),
      (err) => err.code === 'pii-detected-in-payload',
    );

    const v1 = graph.upsertCase({
      caseCode: 'PS-1111-2222',
      patientLinkId: 'PAT-AAAA1111',
      status: 'done',
      urgency: 'non-urgent',
      approach: 'counter',
      intent: 'follow_up',
      updatedAt: '2026-12-01T12:00:00.000Z',
      workflowSteps: { patient_form: true, triage: true, intervention: true, completed: true },
      metrics: { bmi: { category: 'overweight' }, frs: { category: 'moderate' } },
      aiBrief: {
        intent: 'follow_up',
        labs: [{ analyte: 'creatinine', value: 95 }],
        vitals: [{ kind: 'blood_pressure' }],
        pl67: { activityCategory: 'ajustement_posologie', confirmed: true },
        intervention: { actType: 'ajustement', summary: 'Renal monitoring note' },
        text: 'Ajustement dose renale selon creatinine stable',
        answers: { allergy: 'none' },
      },
    });
    assert.equal(v1.graphId, 'findings');
    assert.ok(v1.tripleCount > 5);

    const v2 = graph.upsertCase({
      caseCode: 'PS-2222-3333',
      patientLinkId: 'PAT-AAAA1111',
      status: 'in_progress',
      urgency: 'urgent',
      approach: 'web',
      intent: 'renewal',
      updatedAt: '2026-12-02T12:00:00.000Z',
      workflowSteps: { patient_form: true, triage: true },
      metrics: { bmi: { category: 'normal' } },
      aiBrief: {
        intent: 'renewal',
        labs: [{ analyte: 'hba1c', value: 7.4 }],
        pl67: { activityCategory: 'prolongation', confirmed: false },
        text: 'Suivi glycemie hba1c avant prolongation',
      },
    });
    assert.equal(v2.graphId, 'inputs');

    graph.upsertCase({
      caseCode: 'PS-3333-4444',
      patientLinkId: 'PAT-BBBB2222',
      status: 'done',
      urgency: 'non-urgent',
      approach: 'web',
      intent: 'minor_ailment',
      updatedAt: '2026-12-02T10:00:00.000Z',
      workflowSteps: { patient_form: true, intervention: true, completed: true },
      aiBrief: {
        intent: 'minor_ailment',
        pl67: { activityCategory: 'prescription_mineure', confirmed: false },
        text: 'Affection mineure dermatologique',
      },
    });

    const timeline = graph.queryPatientGraph('PAT-AAAA1111');
    assert.equal(timeline.ok, true);
    assert.equal(timeline.visitCount, 2);
    assert.deepEqual(timeline.distinctAnalytes, ['creatinine', 'hba1c']);
    assert.deepEqual(timeline.pl67Summary, { confirmed: 1, unconfirmed: 1 });
    assert.ok(timeline.triples.length >= 10);

    const ftsMatch = graph.searchCases({ query: 'creatinine' });
    assert.equal(ftsMatch.ok, true);
    assert.equal(ftsMatch.queryMode, 'fts5');
    assert.deepEqual(ftsMatch.matches.map((m) => m.caseCode), ['PS-1111-2222']);

    assert.deepEqual(
      graph.searchCases({ analyte: 'hba1c' }).matches.map((m) => m.caseCode),
      ['PS-2222-3333'],
    );
    assert.deepEqual(
      graph.searchCases({ pl67Unconfirmed: true }).matches.map((m) => m.caseCode).sort(),
      ['PS-2222-3333', 'PS-3333-4444'],
    );
    assert.deepEqual(
      graph.searchCases({ urgency: 'urgent' }).matches.map((m) => m.caseCode),
      ['PS-2222-3333'],
    );
    assert.deepEqual(
      graph.searchCases({ metricCategory: 'bmi:overweight' }).matches.map((m) => m.caseCode),
      ['PS-1111-2222'],
    );
    assert.deepEqual(
      graph.searchCases({ stage: 'completed' }).matches.map((m) => m.caseCode).sort(),
      ['PS-1111-2222', 'PS-3333-4444'],
    );

    const exported = graph.exportJsonLd({ patientLinkId: 'PAT-AAAA1111' });
    assert.equal(exported.publishStatus, 'local_only');
    assert.equal(exported.zeroPii, true);
    assert.equal(exported.count, 2);
    assert.equal(exported['@graph'][0]['pharm:dkgUal'], null);

    assert.equal(graph.deleteCase('PS-2222-3333').deletedCases, 1);
    assert.equal(graph.queryPatientGraph('PAT-AAAA1111').visitCount, 1);

    const wiped = graph.deletePatientLink('PAT-AAAA1111');
    assert.equal(wiped.deletedCases, 1);
    assert.deepEqual(wiped.deletedCaseCodes, ['PS-1111-2222']);
    assert.equal(graph.queryPatientGraph('PAT-AAAA1111').visitCount, 0);
    assert.equal(graph.stats().caseCount, 1);
  } finally {
    graph.close();
  }
});

test('pharmacy-mcp exposes sync_local_case_graph, query_patient_graph, search_case_graph and export_graph_jsonld', async () => {
  const graph = createPharmacyCaseGraph({ dbPath: ':memory:' });
  const fetchImpl = async (url, init = {}) => {
    const pathname = new URL(url).pathname;
    if (pathname === '/relay/v1/handoff/pharmacy-ai-queue') {
      return new Response(JSON.stringify({
        ok: true,
        cases: [
          {
            id: 'a'.repeat(64),
            caseCode: 'PS-4444-5555',
            patientLinkId: 'PAT-CCCC3333',
            status: 'done',
            urgency: 'urgent',
            approach: 'counter',
            updatedAt: Date.parse('2026-12-02T11:00:00.000Z'),
          },
        ],
        followUps: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (pathname === '/relay/v1/handoff/pharmacy-case-ai') {
      const body = JSON.parse(init.body);
      assert.equal(body.caseCode, 'PS-4444-5555');
      return new Response(JSON.stringify({
        ok: true,
        zeroPii: true,
        caseCode: 'PS-4444-5555',
        patientLinkId: 'PAT-CCCC3333',
        status: 'done',
        approach: 'counter',
        urgency: 'urgent',
        workflowSteps: { patient_form: true, intervention: true, completed: true },
        metrics: { bmi: { category: 'normal' } },
        aiBrief: {
          format: 'pharmasoins-zero-pii-brief-v1',
          zeroPii: true,
          caseCode: 'PS-4444-5555',
          intent: 'follow_up',
          labs: [{ analyte: 'potassium', value: 4.3 }],
          pl67: { activityCategory: 'ajustement_posologie', confirmed: true },
          text: 'Suivi potassium stable',
        },
        dkgJsonLd: { '@graph': [{ '@type': 'pharm:ClinicalCase', 'pharm:caseCode': 'PS-4444-5555', 'pharm:dkgUal': null }] },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };

  const server = createPharmacyMcpServer({
    origin: 'http://127.0.0.1:8795',
    staffCookie: 'dummy-cookie-value',
    fetchImpl,
    graph,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-graph-client', version: '0.1.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const synced = JSON.parse((await client.callTool({ name: 'sync_local_case_graph', arguments: { limit: 10 } })).content[0].text);
    assert.equal(synced.ok, true);
    assert.equal(synced.syncedCount, 1);
    assert.deepEqual(synced.syncedCodes, ['PS-4444-5555']);

    const queried = JSON.parse((await client.callTool({ name: 'query_patient_graph', arguments: { patientLinkId: 'PAT-CCCC3333' } })).content[0].text);
    assert.equal(queried.visitCount, 1);
    assert.deepEqual(queried.distinctAnalytes, ['potassium']);

    const searched = JSON.parse((await client.callTool({ name: 'search_case_graph', arguments: { analyte: 'potassium', urgency: 'urgent' } })).content[0].text);
    assert.equal(searched.count, 1);
    assert.equal(searched.matches[0].caseCode, 'PS-4444-5555');

    const jsonLd = JSON.parse((await client.callTool({ name: 'export_graph_jsonld', arguments: { caseCode: 'PS-4444-5555' } })).content[0].text);
    assert.equal(jsonLd.publishStatus, 'local_only');
    assert.equal(jsonLd.count, 1);
    assert.equal(jsonLd['@graph'][0]['pharm:dkgUal'], null);
  } finally {
    await client.close();
    await server.close();
    graph.close();
  }
});
