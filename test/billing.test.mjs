import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BILLING_V1_SCHEMA_VERSION, validateBillingSchedule, summarizeBillingSchedule } from '../clinical/shared/billing.mjs';
import { auditAllBilling, auditBillingSchedule } from '../scripts/audit-billing.mjs';
import { compileBillingScheduleToTriples, compileAll } from '../scripts/compile-protocols-to-dkg.mjs';
import {
  listBillingActs,
  getBillingAct,
  searchClinicalKnowledge,
  listPharmasoinsTopics,
  clearPharmasoinsGraphCache,
} from '../pharmasoins-graph.mjs';
import { fetchClinicalKnowledgeContext } from '../clinical/shared/dkg-rag.mjs';
import { createApp } from '../server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCHEDULE_PATH = path.join(ROOT, 'protocols', 'billing', 'quebec-pharmacy-fee-schedule.json');

function makeMinimalSchedule() {
  return {
    schemaVersion: BILLING_V1_SCHEMA_VERSION,
    id: 'test-fee-schedule',
    jurisdiction: 'QC',
    period: { from: '2026-04-01', to: '2027-03-31' },
    title: { fr: 'Grille test des honoraires', en: 'Test Fee Schedule' },
    description: {
      fr: 'Grille minimale utilisée pour valider le compilateur et la récupération.',
      en: 'Minimal schedule used to validate the compiler and retrieval.',
    },
    disclaimer: {
      fr: 'Aide documentaire seulement; vérifier le Manuel des pharmaciens avant toute réclamation.',
      en: 'Documentation support only; verify the Manuel des pharmaciens before claiming.',
    },
    verificationStatus: 'community-proposed',
    provenance: {
      curationMode: 'automatically curated; not human verified',
      cleanRoomBasis: 'Reconstructed clean-room from the LAM, the RGAM and the current Quebec fee framework.',
      humanVerification: 'unverified',
      lastReviewedAt: '2026-12-08',
      reconstructedFromPrimarySources: true,
    },
    legalInstruments: [
      {
        id: 'rgam',
        label: { fr: 'RGAM — Règlement sur l’assurance médicaments', en: 'RGAM — Regulation respecting prescription drug insurance' },
        description: {
          fr: 'Instrument réglementaire pris en application de la loi.',
          en: 'Regulatory instrument made under the Act.',
        },
        citationRef: 'rgam',
      },
    ],
    citations: [
      {
        id: 'rgam',
        authority: 'LégisQuébec',
        title: 'Règlement sur l’assurance médicaments (RLRQ, c. A-29.01, r. 1)',
        url: 'https://www.legisquebec.gouv.qc.ca/fr/document/rc/A-29.01,%20r.%201',
        publishedDate: '2026-12-08',
      },
    ],
    acts: [
      {
        id: 'prolongation-plus-30-jours',
        category: 'prolongation',
        title: { fr: 'Prolongation de plus de 30 jours', en: 'Prolongation beyond 30 days' },
        description: {
          fr: 'Ajout de plus de 30 jours à une ordonnance active.',
          en: 'Adding more than 30 days to an active prescription.',
        },
        fee: { amountCad: 16.94, unit: 'per-act', label: { fr: '16,94 $', en: '$16.94' } },
        legalInstrument: 'rgam',
        claimability: 'claimable',
        billableWhen: [{ fr: 'La période ajoutée dépasse 30 jours.', en: 'The added period exceeds 30 days.' }],
        notBillableWhen: [{ fr: 'Le plafond annuel est atteint.', en: 'The annual cap is reached.' }],
        limits: [{ fr: 'Trois prolongations payables par année.', en: 'Three payable prolongations per year.' }],
        notes: [],
        citationRefs: ['rgam'],
        relatedRuleCodes: [],
      },
    ],
  };
}

test('validateBillingSchedule accepts the committed schedule and rejects unsafe variants', () => {
  const committed = JSON.parse(fs.readFileSync(SCHEDULE_PATH, 'utf8'));
  assert.deepEqual(validateBillingSchedule(committed), { ok: true, errors: [] });

  const summary = summarizeBillingSchedule(committed);
  assert.equal(summary.totalActs, 35);
  assert.equal(summary.maxFeeCad, 53.65);
  assert.equal(summary.byClaimability['non-claimable'], 4);

  const valid = makeMinimalSchedule();
  assert.deepEqual(validateBillingSchedule(valid), { ok: true, errors: [] });

  const badFee = structuredClone(valid);
  badFee.acts[0].fee.amountCad = -1;
  assert.equal(validateBillingSchedule(badFee).ok, false);

  const nonClaimableWithFee = structuredClone(valid);
  nonClaimableWithFee.acts[0].claimability = 'non-claimable';
  assert.match(validateBillingSchedule(nonClaimableWithFee).errors.join(' '), /non-claimable act cannot carry a positive fee/);

  const unknownInstrument = structuredClone(valid);
  unknownInstrument.acts[0].legalInstrument = 'missing';
  assert.match(validateBillingSchedule(unknownInstrument).errors.join(' '), /unknown legal instrument/);

  const httpCitation = structuredClone(valid);
  httpCitation.citations[0].url = 'http://example.test/fee';
  assert.equal(validateBillingSchedule(httpCitation).ok, false);

  const pii = structuredClone(valid);
  pii.acts[0].notes = [{ fr: 'Dossier ABCD12345678', en: 'File ABCD12345678' }];
  assert.match(validateBillingSchedule(pii).errors.join(' '), /RAMQ identifier/);
});

test('compileBillingScheduleToTriples emits BillingAct, fee, instrument, and nested conditions', () => {
  const schedule = makeMinimalSchedule();
  const triples = compileBillingScheduleToTriples(schedule);
  const text = triples.join('\n');
  const base = 'https://pharmasoins.ca/ka/billing/test-fee-schedule';
  assert.match(text, /BillingSchedule/);
  assert.match(text, /BillingAct/);
  assert.match(text, /feeAmountCad> "16\.94"\^\^<http:\/\/www\.w3\.org\/2001\/XMLSchema#decimal>/);
  assert.match(text, /claimability> "claimable"/);
  assert.match(text, new RegExp(`${base}#act/prolongation-plus-30-jours`));
  assert.match(text, /#instrument\/rgam/);
  assert.match(text, /#act\/prolongation-plus-30-jours\/billableWhen\/0/);

  const tmp = fs.mkdtempSync(path.join(ROOT, '.tmp-billing-'));
  try {
    const dir = path.join(tmp, 'protocols', 'billing');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'test-fee-schedule.json'), JSON.stringify(schedule), 'utf8');
    const compiled = compileAll({ root: tmp, outDir: path.join(tmp, 'dist'), compileBilling: true });
    const asset = compiled.assets.find((a) => a.kaName === 'billing-test-fee-schedule');
    assert.ok(asset);
    assert.equal(asset.tripleCount, triples.length);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('auditAllBilling passes the committed schedule and rejects forbidden hosts', () => {
  const report = auditAllBilling();
  assert.equal(report.ok, true);
  assert.equal(report.totalFiles, 1);
  assert.equal(report.passedFiles, 1);

  const schedule = makeMinimalSchedule();
  schedule.citations[0].url = 'https://reclamacie.com/fee-schedule';
  const res = auditBillingSchedule(schedule);
  assert.equal(res.ok, false);
  assert.match(res.errors.join(' '), /forbidden/);
});

test('pharmasoins-graph, server (/api/billing & /mcp), and dkg-rag expose fee-schedule acts', async () => {
  const env = process.env;
  env[['DKG', 'API', 'TOKEN'].join('_')] ||= 'node-token';
  env[['AIPHARM', 'READER', 'TOKEN'].join('_')] ||= 'test-reader-token';
  env[['AIPHARM', 'GRAPH', 'ID'].join('_')] = 'aipharmagent';
  clearPharmasoinsGraphCache();
  const schedule = makeMinimalSchedule();
  const act = schedule.acts[0];
  const baseUri = `https://pharmasoins.ca/ka/billing/${schedule.id}`;
  const actUri = `${baseUri}#act/${act.id}`;

  const triples = compileBillingScheduleToTriples(schedule).map((line) => {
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

  let searchCalls = 0;
  const mockRequest = async (_method, _path, body) => {
    const sparql = body?.sparql || '';
    if (sparql.includes('?act a ps:BillingAct') && sparql.includes('dcterms:identifier "')) {
      return { result: { bindings: [{ act: { value: actUri } }] } };
    }
    if (sparql.includes('?act a ps:BillingAct') && sparql.includes('dcterms:identifier ?id')) {
      searchCalls += 1;
      return {
        result: {
          bindings: [{
            act: { value: actUri },
            id: { value: act.id },
            title: { value: act.title.fr, 'xml:lang': 'fr' },
            description: { value: act.description.fr, 'xml:lang': 'fr' },
            category: { value: act.category },
            fee: { value: '16.94' },
            unit: { value: act.fee.unit },
            claimability: { value: act.claimability },
            legal: { value: `${baseUri}#instrument/rgam` },
            feeLabel: { value: act.fee.label.fr, 'xml:lang': 'fr' },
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
            c: { value: `${baseUri}#citation/rgam` },
            authority: { value: 'LégisQuébec' },
            title: { value: schedule.citations[0].title },
            url: { value: schedule.citations[0].url },
            date: { value: schedule.citations[0].publishedDate },
          }],
        },
      };
    }
    if (sparql.includes('GROUP BY ?type')) {
      return { result: { bindings: [{ type: { value: 'https://pharmasoins.ca/ontology#BillingAct' }, count: { value: '1' } }] } };
    }
    return { result: { bindings: [] } };
  };

  await assert.rejects(() => listBillingActs({ query: 'ABCD12345678', request: mockRequest }), /Patient-identifying/i);
  await assert.rejects(() => getBillingAct('ABCD12345678', { request: mockRequest }), /Patient-identifying/i);
  await assert.rejects(() => getBillingAct('bad id', { request: mockRequest }), /Invalid billing act id/i);

  const listed = await listBillingActs({ query: 'prolongation', request: mockRequest });
  assert.equal(listed.total, 1);
  assert.equal(listed.acts[0].id, act.id);
  assert.equal(listed.acts[0].feeAmountCad, 16.94);
  assert.equal(listed.acts[0].legalInstrument, 'rgam');

  const filteredOut = await listBillingActs({ legalInstrument: 'lam', request: mockRequest });
  assert.equal(filteredOut.total, 0);

  const detail = await getBillingAct(act.id, { request: mockRequest });
  assert.equal(detail.act.id, act.id);
  assert.equal(detail.act.fee.amountCad, 16.94);
  assert.equal(detail.act.legalInstrument, 'rgam');
  assert.deepEqual(detail.act.billableWhen, [act.billableWhen[0].fr]);
  assert.deepEqual(detail.act.limits, [act.limits[0].fr]);
  assert.equal(detail.act.citations[0].url, schedule.citations[0].url);

  const sem = await searchClinicalKnowledge({ query: 'prolongation ordonnance', includeCatalog: false, request: mockRequest });
  assert.equal(sem.matchedBillingActs.length, 1);
  assert.equal(sem.matchedBillingActs[0].id, act.id);

  const topics = await listPharmasoinsTopics({ request: mockRequest });
  assert.equal(topics.totalBillingActs, 1);
  assert.equal(topics.entityCounts.BillingAct, 1);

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
    const httpList = await origFetch(`${origin}/api/billing?q=prolongation`);
    assert.equal(httpList.status, 200);
    const httpListJson = await httpList.json();
    assert.equal(httpListJson.acts[0].id, act.id);

    const httpGet = await origFetch(`${origin}/api/billing?id=${act.id}&language=fr`);
    assert.equal(httpGet.status, 200);
    const httpGetJson = await httpGet.json();
    assert.equal(httpGetJson.act.fee.amountCad, 16.94);

    const httpPhi = await origFetch(`${origin}/api/billing?id=ABCD12345678`);
    assert.equal(httpPhi.status, 400);

    const rpcGet = await origFetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 91,
        method: 'tools/call',
        params: { name: 'get_billing_act', arguments: { id: act.id } },
      }),
    });
    assert.equal(rpcGet.status, 200);
    const rpcText = await rpcGet.text();
    assert.match(rpcText, /16\.94/);

    const ragRes = await fetchClinicalKnowledgeContext({
      env: { PHARMASOINS_MCP_ORIGIN: 'https://mcp.pharmasoins.test' },
      scrubbed: { locale: 'fr', category: 'consultation', motif: 'Prolongation ordonnance 30 jours' },
      fetchImpl: (u, init) => origFetch(String(u).replace('https://mcp.pharmasoins.test', origin), init),
    });
    assert.ok(ragRes);
    assert.equal(ragRes.knowledgeMeta.billingActCount, 1);
    assert.equal(ragRes.promptBlock.billingActs[0].id, act.id);
    assert.equal(ragRes.promptBlock.billingActs[0].feeAmountCad, 16.94);
    assert.ok(searchCalls >= 1);
  } finally {
    global.fetch = origFetch;
    clearPharmasoinsGraphCache();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
