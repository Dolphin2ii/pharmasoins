import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ACTIVITIES_V1_SCHEMA_VERSION, validateProfessionalActivities, summarizeProfessionalActivities } from '../clinical/shared/activities.mjs';
import { auditAllActivities, auditActivitiesDoc } from '../scripts/audit-activities.mjs';
import { compileActivitiesToTriples, compileAll } from '../scripts/compile-protocols-to-dkg.mjs';
import {
  listProfessionalActivities,
  getProfessionalActivity,
  searchClinicalKnowledge,
  listPharmasoinsTopics,
  clearPharmasoinsGraphCache,
} from '../pharmasoins-graph.mjs';
import { fetchClinicalKnowledgeContext } from '../clinical/shared/dkg-rag.mjs';
import { createApp } from '../server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOC_PATH = path.join(ROOT, 'protocols', 'activities', 'quebec-pharmacist-activities.json');

function makeMinimalActivities() {
  return {
    schemaVersion: ACTIVITIES_V1_SCHEMA_VERSION,
    id: 'test-activities',
    jurisdiction: 'QC',
    effectiveDate: '2026-12-09',
    title: { fr: 'Activités test', en: 'Test Activities' },
    description: {
      fr: 'Document minimal pour valider le compilateur et la récupération.',
      en: 'Minimal document used to validate the compiler and retrieval.',
    },
    disclaimer: {
      fr: 'Aide documentaire seulement; vérifier la loi et les règlements avant d’agir.',
      en: 'Documentation support only; verify the law and regulations before acting.',
    },
    verificationStatus: 'community-proposed',
    provenance: {
      curationMode: 'automatically curated; not human verified',
      cleanRoomBasis: 'Reconstructed clean-room from the public professional-activity framework.',
      humanVerification: 'unverified',
      lastReviewedAt: '2026-12-09',
      reconstructedFromPrimarySources: true,
    },
    citations: [
      {
        id: 'opq-hub',
        authority: 'Ordre des pharmaciens du Québec',
        title: 'Activités professionnelles',
        url: 'https://www.opq.org/pratique-professionnelle/activites-professionnelles/',
        publishedDate: '2026-12-08',
      },
    ],
    activities: [
      {
        id: 'prolongation-ordonnance',
        category: 'prescription',
        status: 'authorized',
        title: { fr: 'Prolongation d’une ordonnance', en: 'Prescription prolongation' },
        summary: {
          fr: 'Le pharmacien peut prolonger une ordonnance lorsqu’un traitement ne doit pas être interrompu.',
          en: 'The pharmacist may prolong a prescription when treatment should not be interrupted.',
        },
        legalBasis: { fr: 'Loi sur la pharmacie', en: 'Pharmacy Act' },
        conditions: [{ fr: 'Déterminer la durée selon les besoins du patient.', en: 'Set the duration according to patient need.' }],
        exclusions: [{ fr: 'Les substances désignées gardent leurs règles propres.', en: 'Designated substances keep their own rules.' }],
        documentation: [{ fr: 'Consigner la durée et le suivi.', en: 'Record the duration and follow-up.' }],
        relatedProtocolIds: ['chronic-hypertension-arterielle'],
        relatedBillingActIds: ['prolongation-plus-30-jours'],
        relatedRuleCodes: [],
        citationRefs: ['opq-hub'],
      },
    ],
  };
}

test('validateProfessionalActivities accepts the committed document and rejects unsafe variants', () => {
  const committed = JSON.parse(fs.readFileSync(DOC_PATH, 'utf8'));
  assert.deepEqual(validateProfessionalActivities(committed), { ok: true, errors: [] });

  const summary = summarizeProfessionalActivities(committed);
  assert.equal(summary.totalActivities, 16);
  assert.equal(summary.byStatus.authorized, 14);
  assert.equal(summary.totalPracticeQuestions, 7);
  assert.deepEqual(summary.futureActivities, ['pharmacotherapie-avancee']);

  const valid = makeMinimalActivities();
  assert.deepEqual(validateProfessionalActivities(valid), { ok: true, errors: [] });

  const badStatus = structuredClone(valid);
  badStatus.activities[0].status = 'maybe';
  assert.equal(validateProfessionalActivities(badStatus).ok, false);

  const unknownCitation = structuredClone(valid);
  unknownCitation.activities[0].citationRefs = ['missing'];
  assert.match(validateProfessionalActivities(unknownCitation).errors.join(' '), /unknown citation id/);

  const httpCitation = structuredClone(valid);
  httpCitation.citations[0].url = 'http://example.test/guide';
  assert.equal(validateProfessionalActivities(httpCitation).ok, false);

  const pii = structuredClone(valid);
  pii.activities[0].documentation = [{ fr: 'Dossier ABCD12345678', en: 'File ABCD12345678' }];
  assert.match(validateProfessionalActivities(pii).errors.join(' '), /RAMQ identifier/);
});

test('compileActivitiesToTriples emits activities, conditions, and cross-links', () => {
  const doc = makeMinimalActivities();
  const triples = compileActivitiesToTriples(doc);
  const text = triples.join('\n');
  const base = 'https://pharmasoins.ca/ka/activities/test-activities';
  assert.match(text, /ProfessionalActivities/);
  assert.match(text, /ProfessionalActivity>/);
  assert.match(text, /activityStatus> "authorized"/);
  assert.match(text, new RegExp(`${base}#activity/prolongation-ordonnance`));
  assert.match(text, /relatesToProtocol/);
  assert.match(text, /relatesToBillingAct/);
  assert.match(text, /#activity\/prolongation-ordonnance\/condition\/0/);

  const tmp = fs.mkdtempSync(path.join(ROOT, '.tmp-activities-'));
  try {
    const dir = path.join(tmp, 'protocols', 'activities');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'test-activities.json'), JSON.stringify(doc), 'utf8');
    const compiled = compileAll({ root: tmp, outDir: path.join(tmp, 'dist'), compileActivities: true });
    const asset = compiled.assets.find((a) => a.kaName === 'activities-test-activities');
    assert.ok(asset);
    assert.equal(asset.tripleCount, triples.length);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('auditAllActivities passes the committed document and rejects forbidden hosts and unknown links', () => {
  const report = auditAllActivities();
  assert.equal(report.ok, true);
  assert.equal(report.totalFiles, 1);

  const doc = makeMinimalActivities();
  doc.citations[0].url = 'https://reclamacie.com/guide';
  const blocked = auditActivitiesDoc(doc);
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors.join(' '), /forbidden/);

  const unknownProtocol = makeMinimalActivities();
  unknownProtocol.activities[0].relatedProtocolIds = ['does-not-exist'];
  const unknown = auditActivitiesDoc(unknownProtocol, {
    protocolIds: new Set(['chronic-hypertension-arterielle']),
    billingActIds: new Set(['prolongation-plus-30-jours']),
  });
  assert.equal(unknown.ok, false);
  assert.match(unknown.errors.join(' '), /unknown protocol/);
});

test('pharmasoins-graph, server (/api/activities & /mcp), and dkg-rag expose professional activities', async () => {
  const env = process.env;
  env[['DKG', 'API', 'TOKEN'].join('_')] ||= 'node-token';
  env[['AIPHARM', 'READER', 'TOKEN'].join('_')] ||= 'test-reader-token';
  env[['AIPHARM', 'GRAPH', 'ID'].join('_')] = 'aipharmagent';
  clearPharmasoinsGraphCache();

  const doc = makeMinimalActivities();
  const act = doc.activities[0];
  const baseUri = `https://pharmasoins.ca/ka/activities/${doc.id}`;
  const actUri = `${baseUri}#activity/${act.id}`;

  const triples = compileActivitiesToTriples(doc).map((line) => {
    const m = /^<([^>]+)>\s+<([^>]+)>\s+(.+)\s+\.$/u.exec(line);
    const s = { value: m[1] };
    const p = { value: m[2] };
    const rawO = m[3];
    if (rawO.startsWith('<')) return { s, p, o: { value: rawO.slice(1, -1) } };
    const langM = /^"(.*)"@([a-z-]+)$/u.exec(rawO);
    if (langM) return { s, p, o: { value: JSON.parse(`"${langM[1]}"`), 'xml:lang': langM[2] } };
    const typeM = /^"(.*)"\^\^<[^>]+>$/u.exec(rawO);
    if (typeM) return { s, p, o: { value: JSON.parse(`"${typeM[1]}"`) } };
    return { s, p, o: { value: JSON.parse(rawO) } };
  });

  const mockRequest = async (_method, _path, body) => {
    const sparql = body?.sparql || '';
    if (sparql.includes('?act a ps:ProfessionalActivity') && sparql.includes('dcterms:identifier "')) {
      return { result: { bindings: [{ act: { value: actUri } }] } };
    }
    if (sparql.includes('?act a ps:ProfessionalActivity') && sparql.includes('dcterms:identifier ?id')) {
      return {
        result: {
          bindings: [{
            act: { value: actUri },
            id: { value: act.id },
            title: { value: act.title.fr, 'xml:lang': 'fr' },
            summary: { value: act.summary.fr, 'xml:lang': 'fr' },
            category: { value: act.category },
            status: { value: act.status },
            legalBasis: { value: act.legalBasis.fr, 'xml:lang': 'fr' },
          }],
        },
      };
    }
    if (sparql.includes('STRSTARTS(STR(?s), "')) {
      return { result: { bindings: triples } };
    }
    if (sparql.includes('hasCitation')) {
      return {
        result: {
          bindings: [{
            c: { value: `${baseUri}#citation/opq-hub` },
            authority: { value: 'Ordre des pharmaciens du Québec' },
            title: { value: doc.citations[0].title },
            url: { value: doc.citations[0].url },
            date: { value: doc.citations[0].publishedDate },
          }],
        },
      };
    }
    if (sparql.includes('GROUP BY ?type')) {
      return { result: { bindings: [{ type: { value: 'https://pharmasoins.ca/ontology#ProfessionalActivity' }, count: { value: '1' } }] } };
    }
    return { result: { bindings: [] } };
  };

  await assert.rejects(() => listProfessionalActivities({ query: 'ABCD12345678', request: mockRequest }), /Patient-identifying/i);
  await assert.rejects(() => getProfessionalActivity('ABCD12345678', { request: mockRequest }), /Patient-identifying/i);
  await assert.rejects(() => getProfessionalActivity('bad id', { request: mockRequest }), /Invalid professional activity id/i);

  const listed = await listProfessionalActivities({ query: 'prolongation', request: mockRequest });
  assert.equal(listed.total, 1);
  assert.equal(listed.activities[0].id, act.id);
  assert.equal(listed.activities[0].status, 'authorized');

  const filteredOut = await listProfessionalActivities({ status: 'not-authorized', request: mockRequest });
  assert.equal(filteredOut.total, 0);

  const detail = await getProfessionalActivity(act.id, { request: mockRequest });
  assert.equal(detail.activity.id, act.id);
  assert.deepEqual(detail.activity.conditions, [act.conditions[0].fr]);
  assert.deepEqual(detail.activity.exclusions, [act.exclusions[0].fr]);
  assert.deepEqual(detail.activity.documentation, [act.documentation[0].fr]);
  assert.deepEqual(detail.activity.relatedProtocolIds, ['chronic-hypertension-arterielle']);
  assert.deepEqual(detail.activity.relatedBillingActIds, ['prolongation-plus-30-jours']);
  assert.equal(detail.activity.citations[0].url, doc.citations[0].url);

  const sem = await searchClinicalKnowledge({ query: 'prolongation ordonnance', includeCatalog: false, request: mockRequest });
  assert.equal(sem.matchedProfessionalActivities.length, 1);
  assert.equal(sem.matchedProfessionalActivities[0].id, act.id);

  const topics = await listPharmasoinsTopics({ request: mockRequest });
  assert.equal(topics.totalProfessionalActivities, 1);
  assert.equal(topics.entityCounts.ProfessionalActivity, 1);

  const origFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (!String(url).includes('/api/query')) return origFetch(url, opts);
    const body = JSON.parse(opts?.body || '{}');
    return new Response(JSON.stringify(await mockRequest('POST', '/api/query', body)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const httpList = await origFetch(`${origin}/api/activities?q=prolongation`);
    assert.equal(httpList.status, 200);
    const httpListJson = await httpList.json();
    assert.equal(httpListJson.activities[0].id, act.id);

    const httpGet = await origFetch(`${origin}/api/activities?id=${act.id}&language=fr`);
    assert.equal(httpGet.status, 200);
    const httpGetJson = await httpGet.json();
    assert.equal(httpGetJson.activity.status, 'authorized');

    const httpPhi = await origFetch(`${origin}/api/activities?id=ABCD12345678`);
    assert.equal(httpPhi.status, 400);

    const rpcGet = await origFetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 93,
        method: 'tools/call',
        params: { name: 'get_professional_activity', arguments: { id: act.id } },
      }),
    });
    assert.equal(rpcGet.status, 200);
    const rpcText = await rpcGet.text();
    assert.match(rpcText, /Prolongation/);

    const ragRes = await fetchClinicalKnowledgeContext({
      env: { PHARMASOINS_MCP_ORIGIN: 'https://mcp.pharmasoins.test' },
      scrubbed: { locale: 'fr', category: 'consultation', motif: 'Prolongation ordonnance' },
      fetchImpl: (u, init) => origFetch(String(u).replace('https://mcp.pharmasoins.test', origin), init),
    });
    assert.ok(ragRes);
    assert.equal(ragRes.knowledgeMeta.professionalActivityCount, 1);
    assert.equal(ragRes.promptBlock.professionalActivities[0].id, act.id);
  } finally {
    global.fetch = origFetch;
    clearPharmasoinsGraphCache();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
