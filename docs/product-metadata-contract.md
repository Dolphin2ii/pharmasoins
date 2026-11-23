# ProductMetadata Schema and Reader Contract (Phase B2 — Offline)

Status: **Offline schema & reader contract implemented; NOT activated in live MCP/curator pipelines.**

## Purpose and strict separation

`pharm:ProductMetadata` represents federal Health Canada Drug Product Database (DPD) product identity metadata licensed under **Open Government Licence – Canada (Version 2.0)**. It is **explicitly separated** from clinical evidence (`pharm:ClinicalCandidate`, `onto:ClinicalClaim`) and **must never** be promoted into clinical claims or recommendations without separate schema, clinical, and operator authorization.

Key invariants enforced by [kg/schema/product-metadata.schema.json](../kg/schema/product-metadata.schema.json) and [scripts/product-metadata-contract.mjs](../scripts/product-metadata-contract.mjs):

- `metadataOnly === true` and `isClinicalClaim === false`
- Closed property schema (`additionalProperties: false`) forbidding `rdf:type` and clinical claim fields (`claim`, `recommendation`, `intervention`, `sourceQuote`, `dosage`, `indication`, `clinicalGuidance`)
- Exact cross-field binding between `@id`, `drugCode`, `sourceDocument`, and the queried DIN/drugCode
- `reviewStatus === "automatically-curated"`, `needsHumanReview === true`, `publicationStatus === "automatically curated; not human verified"`, `humanVerification === "not-human-verified"`
- `marketStatus === "unknown"` (never inferred from a DIN)
- SWM-only query contract (`contextGraphId: "aipharmagent"`, `view: "shared-working-memory"`, `wmFallback: false`)
- Mandatory OGL-Canada v2.0 attribution, no-endorsement notice, and third-party/PI exclusions
- Bill 25 / `INTAKE_PHI` deep screening on all keys and values

## Connected Consumer Disposition Inventory (Before Any Future Activation)

| Module | Disposition in B2 | Required Action Before Any Future Live Activation |
| --- | --- | --- |
| `evidence.mjs` | **Unchanged** | Keep clinical candidate/claim queries separate, or add a dedicated read-only metadata tool only after separate review. Never widen `sourceQuote` for DPD JSON. |
| `query-guard.mjs` | **Unchanged** | If direct triple queries for `pharm:ProductMetadata` are later permitted, explicitly allowlist its read-only predicates without allowing `SourceDraft` or WM writes. |
| `server.mjs` | **Unchanged** | Do not expose a new MCP tool or writer tool until separate security/clinical review approves read-only metadata exposure. |
| `status.mjs` | **Unchanged** | Keep `clinicalReady: false`, `realPatientData: false`, `sharedClinicalReady: false` invariant. |
| `scripts/dkg.mjs` | **Unchanged** | Keeps `GRAPH_ID = "aipharmagent"` hardcoded. |
| `scripts/source-evidence.mjs` | **Unchanged** | Applies to passage-backed `ClinicalCandidate` artifacts only; DPD metadata does not fabricate `sourceQuote` / `pageNumber`. |
| `scripts/prepare-review.mjs` | **Unchanged** | Curator review proposals remain for clinical text sources only. |
| `scripts/resolve-source-reuse.mjs` | **Hardened in A3** | `acquireVerifiedOriginal` / `requireVerifiedAcquisition` enforces verified rights manifest + `robotsPermits` before body requests; DPD uses `scripts/health-canada-dpd.mjs`. |
| `scripts/publish-eligible.mjs` | **Unchanged** | Never add generic OGL/CC0 bypasses to clinical `publish-eligible.mjs`; DPD metadata requires a dedicated metadata publication gate if promoted later. |
| `scripts/coverage.mjs` | **Unchanged** | `coverage.json` (`31/31 unknown`) tracks Québec PL 67 clinical practice gaps and requires qualified Québec pharmacist review. |
| `scripts/readiness.mjs` | **Unchanged** | Readiness gates stay fail-closed (`clinicalReady: false`, `realPatientData: false`). |
| `scripts/hermes-bundles.mjs` | **Unchanged** | Separate Hermes runtime packaging; not wired to DPD adapter. |
