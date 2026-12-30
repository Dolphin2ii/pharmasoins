#!/usr/bin/env node
// Zero-PHI empirical probe for CQL direct.api.cql.ca/v1 reasoning_effort payload shapes.
// Prints metadata ONLY (zero secrets, zero prompts, zero clinical payloads).

const apiKey = String(process.env.CQL_API_KEY || '').trim();
if (!apiKey) {
  console.error('CQL_API_KEY is required in environment.');
  process.exit(1);
}
const baseUrl = String(process.env.CQL_BASE_URL || 'https://direct.api.cql.ca/v1').replace(/\/+$/, '');
const model = String(process.argv[2] || 'Digby-Dart-1').trim();

const messages = [
  { role: 'system', content: 'Return strict JSON only: {"crcl_ml_min": number, "formula": string}.' },
  { role: 'user', content: 'Compute Cockcroft-Gault CrCl (mL/min, integer) for a synthetic 78-year-old male, 70 kg, SCr 140 umol/L.' },
];

const cases = [
  { label: 'top:off', extra: { reasoning_effort: 'off' } },
  { label: 'top:low', extra: { reasoning_effort: 'low' } },
  { label: 'top:high', extra: { reasoning_effort: 'high' } },
  { label: 'top:xhigh', extra: { reasoning_effort: 'xhigh' } },
  { label: 'ctk:off', extra: { chat_template_kwargs: { reasoning_effort: 'off' } } },
  { label: 'ctk:low', extra: { chat_template_kwargs: { reasoning_effort: 'low' } } },
  { label: 'ctk:high', extra: { chat_template_kwargs: { reasoning_effort: 'high' } } },
];

for (const tc of cases) {
  const started = Date.now();
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        max_tokens: 2048,
        response_format: { type: 'json_object' },
        ...tc.extra,
      }),
    });
    const latencyMs = Date.now() - started;
    const data = await res.json().catch(() => null);
    const msg = data?.choices?.[0]?.message || {};
    const usage = data?.usage || {};
    console.log(JSON.stringify({
      model,
      shape: tc.label,
      status: res.status,
      latencyMs,
      region: res.headers.get('x-cql-serving-region') || '',
      capacityClass: res.headers.get('x-cql-capacity-class') || '',
      promptTokens: Number(usage.prompt_tokens) || 0,
      cachedTokens: Number(usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens ?? 0) || 0,
      completionTokens: Number(usage.completion_tokens) || 0,
      reasoningContentChars: typeof msg.reasoning_content === 'string' ? msg.reasoning_content.length : 0,
      contentChars: typeof msg.content === 'string' ? msg.content.length : 0,
      finishReason: data?.choices?.[0]?.finish_reason || '',
    }));
  } catch (err) {
    console.log(JSON.stringify({
      model,
      shape: tc.label,
      status: 0,
      latencyMs: Date.now() - started,
      error: err?.name || 'error',
    }));
  }
}
