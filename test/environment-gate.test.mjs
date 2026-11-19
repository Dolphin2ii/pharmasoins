// C1 environment gate and AI lock: an explicit nonclinical environment is required, `clinical` is
// refused everywhere, and no ambient provider key can activate an external call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { assistantStatus, runAssistantTurn, validateAiProcessor } from '../clinical/consultation/assistant.mjs';
import {
  ENVIRONMENTS, resolveEnvironment, resolveNonclinicalEnvironment, environmentStatus,
} from '../clinical/shared/environment.mjs';

function store() {
  return new ConsultationStore(':memory:');
}

test('the environment enum is explicit, defaults to nonclinical and rejects unknown or conflicting values', () => {
  assert.deepEqual([...ENVIRONMENTS], ['development', 'demonstration', 'clinical']);
  assert.equal(resolveEnvironment(undefined), 'demonstration');
  assert.equal(resolveEnvironment(' DEVELOPMENT '), 'development');
  assert.throws(() => resolveEnvironment('production'), /environment-invalid/);
  assert.throws(() => resolveEnvironment('staging'), /environment-invalid/);
  assert.throws(() => resolveEnvironment({ configured: 'demonstration', fromEnv: 'clinical' }), /environment-conflict/);
  assert.equal(resolveEnvironment({ configured: 'demonstration' }), 'demonstration');
  // `clinical` is a valid enum member so intent is refused clearly, never silently downgraded.
  assert.equal(resolveEnvironment('clinical'), 'clinical');
  assert.throws(() => resolveNonclinicalEnvironment('clinical'), /clinical-mode-disabled/);
  const status = environmentStatus('demonstration');
  assert.equal(status.clinicalEnabled, false);
  assert.equal(status.clinicalReady, false);
  assert.equal(status.realPatientData, false);
  assert.equal(status.authorization, 'nonclinical-only');
});

test('a directly constructed service refuses clinical mode and an external AI endpoint', () => {
  const first = store();
  try {
    assert.throws(() => createConsultationService({ store: first, environment: 'clinical' }), /clinical-mode-disabled/);
    assert.throws(() => createConsultationService({ store: first, environment: 'staging' }), /environment-invalid/);
    // A complete opt-in is still not enough for C1: no external endpoint may be reached without an
    // injected in-process transport.
    assert.throws(() => createConsultationService({
      store: first,
      assistant: { enabled: true, processor: 'deepseek', approvedAssessmentRef: 'assessment-2026-11', key: 'k'.repeat(32) },
    }), /ai-external-provider-disabled/);
  } finally {
    first.close();
  }
});

test('an ambient DEEPSEEK_API_KEY configures nothing and produces zero provider calls', async () => {
  const previous = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'k'.repeat(40);
  try {
    assert.equal(assistantStatus().assistant, 'unconfigured');
    assert.equal(assistantStatus().provider, 'none');
    let calls = 0;
    const transport = async () => { calls += 1; return '{}'; };
    const turn = await runAssistantTurn({ locale: 'fr', assistantTurns: 0, answeredCount: 0 }, { transport });
    assert.equal(turn.status.assistant, 'unconfigured');
    assert.equal(turn.fallback, 'static');
    assert.equal(calls, 0);

    const instance = store();
    try {
      const service = createConsultationService({ store: instance, assistantTransport: transport });
      const view = service.assistantStatus();
      assert.equal(view.assistant, 'unconfigured');
      assert.equal(view.turns, 'static');
      assert.equal(view.environment, 'demonstration');
      assert.equal(calls, 0, 'key availability alone never calls an external provider');
    } finally {
      instance.close();
    }
  } finally {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previous;
  }
});

test('AI opt-in requires an explicit provider, approval reference and key; an injected test transport is the only permitted path', () => {
  assert.equal(validateAiProcessor(undefined), null);
  assert.throws(() => validateAiProcessor({}), /ai-opt-in-required/);
  assert.throws(() => validateAiProcessor({
    enabled: true, processor: 'deepseek', approvedAssessmentRef: '', key: 'k'.repeat(32),
  }), /ai-assessment-ref-required/);
  assert.throws(() => validateAiProcessor({
    enabled: true, processor: 'other', approvedAssessmentRef: 'ref', key: 'k'.repeat(32),
  }), /ai-processor-unsupported/);
  assert.throws(() => validateAiProcessor({
    enabled: true, processor: 'deepseek', approvedAssessmentRef: 'ref', key: 'short',
  }), /ai-key-required/);
  const valid = validateAiProcessor({
    enabled: true, processor: 'deepseek', approvedAssessmentRef: 'assessment-2026-11', key: 'k'.repeat(32),
  });
  assert.equal(valid.processor, 'deepseek');
  assert.equal(valid.approvedAssessmentRef, 'assessment-2026-11');

  const instance = store();
  try {
    const service = createConsultationService({
      store: instance,
      assistant: { enabled: true, processor: 'deepseek', approvedAssessmentRef: 'test-fixture', key: 'k'.repeat(32) },
      assistantTransport: async () => '{}',
    });
    assert.equal(service.assistantStatus().assistant, 'configured');
    assert.equal(service.assistantStatus().provider, 'deepseek');
    assert.equal(service.assistantStatus().authorization, 'test-injected-transport');
    assert.equal(service.assistantStatus().externalProvider, false);
  } finally {
    instance.close();
  }
});
