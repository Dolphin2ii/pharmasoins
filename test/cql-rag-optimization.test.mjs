// Unit tests for Digby-Dart-1 + Pharmasoins MCP RAG optimization (Phases 2–4):
// - Locked top-level reasoning_effort helper + per-task model/effort env overrides + xhigh multi-factor routing
// - Local deterministic allergy & cross-reactivity screening (fixing silent MCP allergiesScreeningPerformed:false)
// - Safety-first promptBlock ordering, quarantined anecdotalPracticeNotes, and structured clinical trigger hints
// - Post-LLM deterministic identifier validator (URL/PMID/DIN/labCode/CAD fee) + 911/811/CAPQ invariants
// - Byte-identical static system prompt across follow-up templates for CQL KV prefix caching
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildCqlReasoningPayload,
  computeClinicalReasoningEffort,
  invokeClinicalAi,
  readCqlEnv,
} from '../clinical/shared/ai-provider.mjs';
import {
  clearDkgRagCache,
  fetchClinicalKnowledgeContext,
  screenAllergiesLocally,
} from '../clinical/shared/dkg-rag.mjs';
import {
  buildGroundingTraceAllowlist,
  CAPQ_NUMBER,
  validateGroundedClinicalOutput,
} from '../clinical/shared/clinical-output-validator.mjs';
import { generateFollowUpSoapDraft } from '../clinical/shared/ai-workflow-assist.mjs';

test('buildCqlReasoningPayload locks top-level reasoning_effort and readCqlEnv supports per-task overrides', () => {
  assert.deepEqual(buildCqlReasoningPayload('xhigh'), { reasoning_effort: 'xhigh' });
  assert.deepEqual(buildCqlReasoningPayload('OFF'), { reasoning_effort: 'off' });
  assert.deepEqual(buildCqlReasoningPayload('invalid-value', 'low'), { reasoning_effort: 'low' });

  const cfg = readCqlEnv({
    CQL_API_KEY: 'test-key',
    CQL_MODEL_ANALYZE: 'DeepSeek-V4.1-Flash-1214',
    CQL_EFFORT_FOLLOWUP_SOAP: 'high',
    CQL_XHIGH_REASONING_EFFORT: 'xhigh',
    CQL_CACHE_SCOPE_SALT: 'clinic_mtl_01',
  });
  assert.equal(cfg.taskModels.analyze, 'DeepSeek-V4.1-Flash-1214');
  assert.equal(cfg.taskEfforts['followup-soap'], 'high');
  assert.equal(cfg.xhighEffort, 'xhigh');
  assert.equal(cfg.cacheScopeSalt, 'clinic_mtl_01');
});

test('computeClinicalReasoningEffort escalates multi-factor severe cases to xhigh while keeping light tasks at off/0.0', async () => {
  const complex = computeClinicalReasoningEffort({
    task: 'analyze',
    scrubbed: {
      motif: 'Ajustement warfarine et metformine en insuffisance rénale',
      pregnant: 'yes',
      medications: ['warfarine', 'metformine', 'ramipril', 'furosemide', 'atorvastatine', 'apixaban'],
      labs: [{ name: 'DFGe', value: '34' }, { name: 'INR', value: '4.6' }],
    },
    extra: { metrics: { egfr: 34 } },
  });
  assert.equal(complex.effort, 'high');
  assert.equal(complex.multiFactorSevere, true);
  assert.equal(complex.cqlEffort, 'xhigh');

  const sentBodies = [];
  const mockFetch = async (_url, init) => {
    sentBodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      model: 'Digby-Dart-1',
      choices: [{ message: { content: JSON.stringify({ ok: true }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 200, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 180 } },
    }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-cql-serving-region': 'CA-BC',
        'x-cql-capacity-class': 'cql-hardware',
      },
    });
  };
  const env = { CQL_API_KEY: 'test-key' };

  const xhighRes = await invokeClinicalAi({
    env,
    task: 'analyze',
    reasoningEffort: complex,
    messages: [{ role: 'system', content: 'Static sys' }, { role: 'user', content: 'Case' }],
    fetchImpl: mockFetch,
  });
  assert.equal(sentBodies[0].reasoning_effort, 'xhigh');
  assert.equal(xhighRes.aiMeta.tokenCounts.cachedTokens, 180);
  assert.equal(xhighRes.aiMeta.tokenCounts.cacheHitRate, 0.9);

  await invokeClinicalAi({
    env,
    task: 'translate',
    reasoningEffort: 'low',
    messages: [{ role: 'system', content: 'Static trans' }, { role: 'user', content: 'Text' }],
    fetchImpl: mockFetch,
  });
  assert.equal(sentBodies[1].reasoning_effort, 'off');
  assert.equal(sentBodies[1].temperature, 0);
});

test('screenAllergiesLocally fixes silent allergy gap and detects direct & cross-reactivity collisions', () => {
  const missing = screenAllergiesLocally({ allergies: [], medications: ['amoxicilline'], language: 'fr' });
  assert.equal(missing.status, 'missing-patient-allergies');
  assert.equal(missing.allergiesScreeningPerformed, true);
  assert.equal(missing.alerts.length, 0);

  const direct = screenAllergiesLocally({ allergies: ['Pénicilline'], medications: ['Amoxicilline 500 mg'], language: 'fr' });
  assert.equal(direct.status, 'checked-locally');
  assert.equal(direct.alerts.length, 1);
  assert.equal(direct.alerts[0].kind, 'direct-class-match');

  const cross = screenAllergiesLocally({ allergies: ['Penicillin'], medications: ['Cephalexin 500 mg'], language: 'en' });
  assert.equal(cross.status, 'checked-locally');
  assert.equal(cross.alerts.length, 1);
  assert.equal(cross.alerts[0].kind, 'cross-reactivity-check');
});

test('fetchClinicalKnowledgeContext puts safetyPriority first, quarantines practiceNotes, enriches structured triggers, and builds mcpTrace', async () => {
  clearDkgRagCache();
  const capturedPayloads = [];
  const mockFetch = async (_url, init) => {
    capturedPayloads.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      contextGraphId: '0xE1c9E8C85fBA8FE36cb448dD94662e338D4E7155/pharmasoins-curated',
      allergiesScreeningPerformed: false,
      matchedProtocols: [{
        id: 'proto-hta',
        title: 'Hypertension artérielle',
        redFlags: [{ severity: 'urgent-911', label: 'TA >= 180/120 avec symptômes neurologiques' }],
        regulatoryEligibility: { legalExclusions: ['Instabilité hémodynamique'] },
        citations: [{ authority: 'INESSS', title: 'HTA', url: 'https://www.inesss.qc.ca/hta' }],
      }],
      matchedBillingActs: [{
        id: 'ramq-r32',
        title: 'Prise en charge maladie chronique',
        feeAmountCad: 21.50,
        pseudoDin: '00991122',
        claimability: 'claimable',
      }],
      matchedSafetyAlerts: [{
        id: 'hc-recall-1',
        recallClass: 'Type I',
        title: 'Rappel lot valsartan',
        dins: ['02244781'],
      }],
      matchedPracticeNotes: [{
        id: 'pn-r32-tag',
        title: 'Note pairs Règle 32 TAG',
        consensusLevel: 'mixed',
        practicalTakeaway: 'Anecdote de terrain à valider au Manuel RAMQ.',
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const res = await fetchClinicalKnowledgeContext({
    env: { PHARMASOINS_MCP_ORIGIN: 'http://127.0.0.1:27133' },
    scrubbed: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Ajustement valsartan',
      pregnant: 'yes',
      allergies: 'Pénicilline',
      extractedMeds: ['valsartan', 'amoxicilline'],
      labs: [{ name: 'DFGe', value: '42' }],
    },
    task: 'analyze',
    fetchImpl: mockFetch,
  });

  // Structured triggers auto-enriched into wirePayload.query
  assert.match(capturedPayloads[0].query, /grossesse pregnancy/);
  assert.match(capturedPayloads[0].query, /renal dfge clcr sadmans/);

  // safetyPriority appears BEFORE matchedProtocols; practiceNotes quarantined with notice
  const keys = Object.keys(res.promptBlock);
  assert.ok(keys.indexOf('safetyPriority') < keys.indexOf('matchedProtocols'), 'safetyPriority must precede matchedProtocols');
  assert.equal(res.promptBlock.safetyPriority.allergyScreening.status, 'checked-locally');
  assert.equal(res.promptBlock.safetyPriority.allergyScreening.alerts.length, 1);
  assert.match(res.promptBlock.anecdotalPracticeNotesQuarantine, /ANECDOTAL PEER NOTES ONLY/i);

  // mcpTrace captures exact verbatim identifiers
  assert.ok(res.mcpTrace.dins.includes('02244781'));
  assert.ok(res.mcpTrace.pseudoDins.includes('00991122'));
  assert.ok(res.mcpTrace.feeAmountsCad.includes('21.50'));
  assert.equal(res.mcpTrace.urgent911Required, true);
});

test('validateGroundedClinicalOutput flags hallucinated identifiers and enforces 911 / 811 / CAPQ invariants', () => {
  const allowlist = buildGroundingTraceAllowlist({
    mcpTrace: {
      urls: ['https://www.inesss.qc.ca/hta'],
      pmids: ['31234567'],
      dins: ['02244781'],
      labCodes: ['CHUM-106620'],
      feeAmountsCad: ['21.50'],
      urgent911Required: true,
    },
    scrubbed: {
      motif: 'Ingestion accidentelle chez enfant 3 ans avec K+ à 6,3 mmol/L',
    },
  });

  const sample = [
    'Source valide : https://www.inesss.qc.ca/hta (PMID:31234567, DIN 02244781, CHUM-106620, 21,50 $).',
    'Hallucinations : https://fake.example/bad PMID:99999999 DIN 88887777 CHUM-999999 tarif 48,75 $.',
  ].join('\n');

  const validated = validateGroundedClinicalOutput(sample, allowlist, { locale: 'fr' });
  assert.equal(validated.unverifiedItems.length, 5);
  assert.match(validated.text, /https:\/\/www\.inesss\.qc\.ca\/hta/);
  assert.doesNotMatch(validated.text, /https:\/\/fake\.example\/bad/);
  assert.match(validated.text, /\[NON VÉRIFIÉ — HORS TRACE\]/);
  assert.match(validated.text, /911/);
  assert.ok(validated.text.includes(CAPQ_NUMBER), 'must inject CAPQ number on poisoning context');
  assert.ok(validated.injectedSafetyNotices.includes('urgent-911'));
  assert.ok(validated.injectedSafetyNotices.includes('capq'));
});

test('generateFollowUpSoapDraft keeps system prompt 100% static across templates for identical prompt_cache_key', async () => {
  const captured = [];
  const mockFetch = async (_url, init) => {
    captured.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      model: 'Digby-Dart-1',
      choices: [{ message: { content: JSON.stringify({ soapNote: 'S — Subjectif : Stable.\nP — Plan : Suivi 811/911.' }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 400, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 350 } },
    }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-cql-serving-region': 'CA-BC',
        'x-cql-capacity-class': 'cql-hardware',
      },
    });
  };
  const env = { CQL_API_KEY: 'test-key' };
  await generateFollowUpSoapDraft({ locale: 'fr', template: 'soap', rawNotes: 'Stable TA 124/76' }, { env, fetchImpl: mockFetch });
  await generateFollowUpSoapDraft({ locale: 'fr', template: 'ajustement', rawNotes: 'Stable TA 124/76' }, { env, fetchImpl: mockFetch });

  assert.equal(captured[0].messages[0].content, captured[1].messages[0].content, 'system prompt must be byte-identical across templates');
  assert.equal(captured[0].prompt_cache_key, captured[1].prompt_cache_key, 'prompt_cache_key must match across templates');
});
