import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ACTIVITIES_V1_SCHEMA_VERSION, validateProfessionalActivities } from '../clinical/shared/activities.mjs';
import { compileActivitiesToTriples } from '../scripts/compile-protocols-to-dkg.mjs';
import {
  listPracticeQuestions,
  getPracticeQuestion,
  searchClinicalKnowledge,
  listPharmasoinsTopics,
  clearPharmasoinsGraphCache,
} from '../pharmasoins-graph.mjs';
import { fetchClinicalKnowledgeContext } from '../clinical/shared/dkg-rag.mjs';
import { createApp } from '../server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOC_PATH = path.join(ROOT, 'protocols', 'activities', 'quebec-pharmacist-activities.json');

function makeDocWithQuestion() {
  return {
    schemaVersion: ACTIVITIES_V1_SCHEMA_VERSION,
    id: 'test-questions',
    jurisdiction: 'QC',
    effectiveDate: '2026-12-09',
    title: { fr: 'Questions test', en: 'Test Questions' },
    description: { fr: 'Document minimal pour les questions de pratique.', en: 'Minimal document for practice questions.' },
    disclaimer: { fr: 'Aide documentaire seulement.', en: 'Documentation support only.' },
    verificationStatus: 'community-proposed',
    provenance: {
      curationMode: 'automatically curated; not human verified',
      cleanRoomBasis: 'Reconstructed clean-room from the public practice questions.',
      humanVerification: 'unverified',
      lastReviewedAt: '2026-12-09',
      reconstructedFromPrimarySources: true,
    },
    citations: [
      {
        id: 'opq-q',
        authority: 'Ordre des pharmaciens du Québec',
        title: 'Questions de pratique — exemple',
        url: 'https://www.opq.org/pratique-professionnelle/questions-de-pratique/',
        publishedDate: '2026-12-08',
      },
    ],
    activities: [
      {
        id: 'prescription-probleme-sante-courant',
        category: 'prescription',
        status: 'authorized',
        title: { fr: 'Problème de santé courant', en: 'Common health problem' },
        summary: { fr: 'Prescription pour un problème de santé courant.', en: 'Prescribing for a common health problem.' },
        legalBasis: { fr: 'Loi sur la pharmacie', en: 'Pharmacy Act' },
        conditions: [{ fr: 'Vérifier les critères cumulatifs.', en: 'Verify the cumulative criteria.' }],
        exclusions: [],
        documentation: [{ fr: 'Documenter l’évaluation.', en: 'Document the assessment.' }],
        relatedProtocolIds: [],
        relatedBillingActIds: [],
        relatedRuleCodes: [],
        citationRefs: ['opq-q'],
      },
    ],
    practiceQuestions: [
      {
        id: 'contexte-sante-courante',
        question: { fr: 'Dans quel contexte puis-je prescrire?', en: 'In what context may I prescribe?' },
        answer: {
          fr: 'Les critères sont cumulatifs et l’orientation est requise si un critère manque.',
          en: 'The criteria are cumulative and referral is required when one is missing.',
        },
        keyPoints: [
          { fr: 'Critères cumulatifs.', en: 'Cumulative criteria.' },
          { fr: 'Orienter si hors compétence.', en: 'Refer when beyond competence.' },
        ],
        relatedActivityIds: ['prescription-probleme-sante-courant'],
        citationRefs: ['opq-q'],
      },
    ],
  };
}

test('the committed document carries seven practice questions and validates', () => {
  const committed = JSON.parse(fs.readFileSync(DOC_PATH, 'utf8'));
  assert.deepEqual(validateProfessionalActivities(committed), { ok: true, errors: [] });
  assert.equal(committed.practiceQuestions.length, 7);
  const ids = committed.practiceQuestions.map((q) => q.id);
  assert.ok(ids.includes('dysfonction-erectile-sante-courante'));
  assert.ok(ids.includes('obesite-prescription-autonome'));
  assert.ok(ids.includes('promotion-prevention-role'));

  const bad = makeDocWithQuestion();
  bad.practiceQuestions[0].relatedActivityIds = ['missing-activity'];
  assert.match(validateProfessionalActivities(bad).errors.join(' '), /unknown activity/);

  const noCite = makeDocWithQuestion();
  noCite.practiceQuestions[0].citationRefs = [];
  assert.equal(validateProfessionalActivities(noCite).ok, false);
});

test('practice questions compile to PracticeQuestion with key points and activity links', () => {
  const doc = makeDocWithQuestion();
  const triples = compileActivitiesToTriples(doc);
  const text = triples.join('\n');
  assert.match(text, /PracticeQuestion/);
  assert.match(text, /hasPracticeQuestion/);
  assert.match(text, /relatesToActivity/);
  assert.match(text, /#question\/contexte-sante-courante\/keyPoint\/0/);
});

test('graph, server, and rag expose practice questions', async () => {
  const env = process.env;
  env[['DKG', 'API', 'TOKEN'].join('_')] ||= 'node-token';
  env[['AIPHARM', 'READER', 'TOKEN'].join('_')] ||= 'test-reader-token';
  env[['AIPHARM', 'GRAPH', 'ID'].join('_')] = 'aipharmagent';
  clearPharmasoinsGraphCache();

  const doc = makeDocWithQuestion();
  const q = doc.practiceQuestions[0];
  const baseUri = `https://pharmasoins.ca/ka/activities/${doc.id}`;
  const qUri = `${baseUri}#question/${q.id}`;
  const activityUri = `${baseUri}#activity/prescription-probleme-sante-courant`;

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
    if (sparql.includes('?q a ps:PracticeQuestion') && sparql.includes('dcterms:identifier "')) {
      return { result: { bindings: [{ q: { value: qUri } }] } };
    }
    if (sparql.includes('?q a ps:PracticeQuestion') && sparql.includes('dcterms:identifier ?id')) {
      return {
        result: {
          bindings: [{
            q: { value: qUri },
            id: { value: q.id },
            question: { value: q.question.fr, 'xml:lang': 'fr' },
            answer: { value: q.answer.fr, 'xml:lang': 'fr' },
            activity: { value: activityUri },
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
            c: { value: `${baseUri}#citation/opq-q` },
            authority: { value: 'Ordre des pharmaciens du Québec' },
            title: { value: doc.citations[0].title },
            url: { value: doc.citations[0].url },
            date: { value: doc.citations[0].publishedDate },
          }],
        },
      };
    }
    if (sparql.includes('GROUP BY ?type')) {
      return { result: { bindings: [{ type: { value: 'https://pharmasoins.ca/ontology#PracticeQuestion' }, count: { value: '1' } }] } };
    }
    return { result: { bindings: [] } };
  };

  await assert.rejects(() => listPracticeQuestions({ query: 'ABCD12345678', request: mockRequest }), /Patient-identifying/i);
  await assert.rejects(() => getPracticeQuestion('bad id', { request: mockRequest }), /Invalid practice question id/i);

  const listed = await listPracticeQuestions({ query: 'contexte', request: mockRequest });
  assert.equal(listed.total, 1);
  assert.equal(listed.questions[0].id, q.id);

  const byActivity = await listPracticeQuestions({ activityId: 'prescription-probleme-sante-courant', request: mockRequest });
  assert.equal(byActivity.total, 1);

  const detail = await getPracticeQuestion(q.id, { request: mockRequest });
  assert.equal(detail.question.id, q.id);
  assert.deepEqual(detail.question.keyPoints, q.keyPoints.map((k) => k.fr));
  assert.deepEqual(detail.question.relatedActivityIds, ['prescription-probleme-sante-courant']);
  assert.equal(detail.question.citations[0].url, doc.citations[0].url);

  const sem = await searchClinicalKnowledge({ query: 'contexte prescrire', includeCatalog: false, request: mockRequest });
  assert.equal(sem.matchedPracticeQuestions.length, 1);
  assert.equal(sem.matchedPracticeQuestions[0].id, q.id);

  const topics = await listPharmasoinsTopics({ request: mockRequest });
  assert.equal(topics.totalPracticeQuestions, 1);
  assert.equal(topics.entityCounts.PracticeQuestion, 1);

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
    const rpcGet = await origFetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 95,
        method: 'tools/call',
        params: { name: 'get_practice_question', arguments: { id: q.id } },
      }),
    });
    assert.equal(rpcGet.status, 200);
    assert.match(await rpcGet.text(), /cumulatifs/);

    const ragRes = await fetchClinicalKnowledgeContext({
      env: { PHARMASOINS_MCP_ORIGIN: 'https://mcp.pharmasoins.test' },
      scrubbed: { locale: 'fr', category: 'consultation', motif: 'contexte prescrire problème de santé courant' },
      fetchImpl: (u, init) => origFetch(String(u).replace('https://mcp.pharmasoins.test', origin), init),
    });
    assert.ok(ragRes);
    assert.equal(ragRes.knowledgeMeta.practiceQuestionCount, 1);
    assert.equal(ragRes.promptBlock.practiceQuestions[0].id, q.id);
  } finally {
    global.fetch = origFetch;
    clearPharmasoinsGraphCache();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
