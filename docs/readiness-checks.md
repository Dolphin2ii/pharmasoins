# Read-only operational readiness smoke check

Run from the project root using Node's existing environment-file support:

```sh
node --env-file=.env scripts/readiness.mjs
node --env-file=.env scripts/readiness.mjs http://127.0.0.1:27133 25000
node --test test/readiness.test.mjs
```

The optional first argument is an **exact** allowlisted origin: `http://172.18.0.1:27133` (default), `http://127.0.0.1:27133`, `http://localhost:27133`, or `https://aipharmagent.com`. No trailing slash, URL credentials, path, alternate port, alternate hostname or HTTP public origin is accepted. Local aliases only work if the existing service listens there. Redirects are disabled for every request, including `/status`; never change the allowlist to test an untrusted destination. Local-address/DNS integrity remains an operator responsibility.

The optional second argument is the per-request timeout in milliseconds (integer 1–30000; default 25000). There are at most three sequential HTTP requests, no retries and no concurrency/load generation. Responses are bounded to 512 KiB each. There is no latency pass/fail budget; output measures each check's elapsed milliseconds, not capacity or a performance guarantee.

## Publication and verification contract

SWM supports source-backed discovery/retrieval, not clinical certification. Automated publication may proceed without prepublication human clinical approval only after deterministic structure, exact source support, provenance, privacy, reuse and duplicate/version checks pass. Unresolved or blocked material stays private; no draft fallback. Automatically published evidence must retain the exact label `automatically curated; not human verified`. Human verification is separate and exact-payload-bound; confirm platform VM semantics before representing it with VM. Pharmacists verify applicability and patient-specific actions at use time; patient-service launch requires separate authorization.

`scripts/publish-eligible.mjs` passed connected tests and one live publication/readback on 2026-11-02. Live readiness measured operational/evidence retrieval true, clinical/overall ready false; see `dev-memory.md`. A readiness check must distinguish eligible automatically curated evidence from genuinely human-verified evidence; it must never infer human verification from SWM presence or successful automated checks. Legacy output names below describe the existing smoke interface, not a publication approval prerequisite.

## Checks and output

- `status`: unauthenticated `GET /status`; report only four validated bounded counts (official documents, source segments, candidate count and proposals). Does not trust inventory or its readiness flag as clinical proof.
- `identifier-rejected-before-query`: exercise the actual local `searchEvidence` validator using the existing synthetic fixture `NAM: ABCD12345678` and a query spy. Assert rejection and zero daemon calls. The synthetic identifier never enters an HTTP payload. This proves the imported validator, **not** the deployed server build or complete PHI detection.
- `graph_info`: authenticated read-only MCP tool call; assert graph `aipharmagent`, view `shared-working-memory`, and `reader` access. An owner credential is not accepted as reader readiness.
- `search_evidence`: authenticated MCP query for fixed non-patient term `pharm`, limit three; assert SWM scope, bounded eligible `ClinicalCandidate` items with explicit curation/human-verification status and no detectable draft marker/private raw paths in the returned envelope. Evidence itself is not printed. No query of WM/drafts and no fallback.

The existing server uses stateless Streamable HTTP (`sessionIdGenerator: undefined`) at `/mcp`, accepting direct JSON-RPC `tools/call` requests with JSON/SSE Accept headers. The smoke tool supports the actual SSE response and JSON mode; it does not create a persistent MCP session. It never calls graph creation, intake, staging, promotion, sharing, publication or writer endpoints.

`AIPHARM_READER_TOKEN` is read from the environment and sent only to authenticated `/mcp` calls at the allowlisted origin. It is never printed. If absent, authenticated checks are explicitly `skipped`, and readiness is false. Do not paste a token in CLI arguments. Errors deliberately contain only generic failure text: no raw error messages, response bodies, source quotations or credentials.

- `operationalReady`: every check passed (no failures or skips).
- `evidenceRetrievalReady`: operational checks passed **and this one bounded evidence sample is nonempty**; this is not a clinical release decision.
- `ready`: requires both evidence retrieval and clinical readiness. This engineering-only command cannot clear the clinical gate and therefore currently exits one even when all operational checks pass. Inspect the explicit fields rather than treating exit one alone as a service outage.
- `clinicalReady`: always false. A smoke test cannot certify pharmacist-reviewed answer correctness, legal authority, date applicability, eligibility or payment.
- `sampledReviewedEvidence`: legacy field name for the bounded query count, not proof of human verification or a corpus total. Zero may reflect an empty corpus or simply no matching term. Explicit per-payload status must distinguish automated curation from human verification. The command never makes a second broader query to turn an empty result green.

## Verification checkpoint

On 2026-10-30, the live default local origin passed all four checks. Measured status/identifier/graph/search durations were 56/2/28/35 ms, respectively. Public aggregates were 50 official documents, 258 source segments, 42 candidates and five proposals; the reviewed sample was zero. `operationalReady` was true, `ready` and `clinicalReady` false; exit one was expected. These are observations, not fixed targets or freshness/coverage guarantees.

Focused tests cover JSON/SSE success, empty evidence, missing token, allowlist rejection before network access, timeout cancellation, redacted errors, draft/private-path rejection, scope/role mismatch, bounds, redirect responses and identifier rejection before query. The tool adds no dependencies.

## Limits

This is not clinical approval, a source/privacy audit, an exhaustive PHI detector, a backup check, service/timer verification, browser/mobile testing, ingestion/conversion benchmarking or load testing. Private-path detection is a bounded smoke assertion, not proof that every private URI/field is impossible. The existing local validator is exercised in-process; no synthetic identifier is sent remotely. No graph data is changed. Read requests can consume the server's normal query-rate budget and create ordinary access logs/cache entries. Only a qualified pharmacist and separate authorization processes can clear clinical release gates.
