# Clinical evidence coverage model

`coverage.json` is a Québec evidence-requirements inventory, not a clinical protocol, a list of permitted activities, or a RAMQ fee schedule. It makes no finding about PL67, current entry into force or reimbursement. Each requirement starts at `unknown`; absence of evidence stays a gap. Source audit and qualified human review are required before making substantive claims.

## Checklist

Each topic groups explicit requirements with:

- `id`: stable, exact requirement identifier, used as the evidence `coverageTopic`.
- `domain`: `legal`, `clinical`, `billing` or `governance`.
- `requirement`: the question that the human must substantiate, not a clinical rule.
- `sourceAuthorityNeeds`: acceptable source categories for evidence addressing this requirement. These are review needs, not an automatic whitelist of authoritative URLs. A matching category alone does not establish a source's authority.
- `status`: `unknown` in the inventory. Runtime coverage is computed from evidence, not edited into this field.

Legal authority and entry into force, professional conditions, clinical inclusion/exclusion and referral, therapeutic safety, tests, follow-up, consent, documentation and communication are separate requirements. RAMQ eligibility, codes, fees and effective dates are independent of clinical authorization. One source excerpt must not silently satisfy adjacent requirements.

`sourceAuthorityNeeds` lists categories that may contribute evidence, not a claim that a single excerpt completes every aspect of a requirement. A covered requirement is an evidence-inventory signal, not proof that every activity, condition or population has adequate coverage. Broad requirements need further per-activity source collection and clinical review before operational use.

## Explicit evidence annotation

`assessCoverage(payloads)` in `scripts/coverage.mjs` accepts an array of compact candidate entities or JSON-LD payloads containing `@graph`. It has no network, publishing or approval side effects. Its output reports `total`, `covered`, `missing`, `byDomain`, and per-requirement `status`/`evidenceCount`.

The existing candidate JSON-LD context (`pharm` and `@vocab` set to `https://aipharmagent.com/ontology#`) can carry the extra scalar properties below. Keep existing provenance, source hashes, uncertainties and review records. Do not substitute these annotations for the existing payload-bound human approval process.

```json
{
  "@type": "pharm:ClinicalCandidate",
  "recommendation": "A precise source-backed statement, including its limits.",
  "topic": "Free-text extraction label; never used to count coverage",
  "coverageTopic": "legal-in-force",
  "coverageDomain": "legal",
  "sourceAuthority": "official-legislation",
  "jurisdiction": "QC",
  "sourceDocument": { "@id": "https://example.org/replace-with-exact-official-source" },
  "sourceQuote": "Replace with a verbatim, relevant excerpt.",
  "reviewStatus": "reviewed",
  "needsHumanReview": false,
  "reviewedBy": "Replace with accountable human reviewer identifier",
  "reviewedAt": "2026-10-29"
}
```

This is a schema illustration, not evidence. Do not ingest it as an approved candidate. `claim` may be used instead of the existing `recommendation` property. `sourceDocument` may also be an HTTP(S) URI string. The full ClinicalCandidate type URI is accepted. Expanded JSON-LD arrays, SPARQL bindings and stringified boolean flags are not normalized by this function; pass the original compact JSON payload. Review annotations must be made in the controlled human workflow before payload hashing/approval; a change after approval requires renewed review.

An entity counts only if it is a ClinicalCandidate with `reviewStatus: "reviewed"`, boolean `needsHumanReview: false`, a nonempty `reviewedBy`, a date-only `reviewedAt`, exact `jurisdiction: "QC"`, a source URI, source quote and claim/recommendation. It must explicitly name one exact requirement ID, its matching domain and an applicable source category. AI-generated `topic` labels, parent topic IDs, unknown IDs, draft review states and other jurisdictions never count. To support multiple requirements, use separately reviewed annotations/entities, with each mapping justified by the source.

## Human workflow and limitations

1. Obtain the actual authoritative source. For legal questions, inspect the relevant provisions and commencement instruments, not an announcement or billing manual. For billing questions, inspect current official RAMQ material independently.
2. Verify jurisdiction, scope, version, dates, exceptions, applicability and quoted text. Evaluate whether the category and exact requirement mapping are justified. Clinical evidence must not be treated as statutory authority.
3. Complete qualified source/clinical/privacy review using the existing approval mechanism. Keep candidates unreviewed while authority, applicability or interpretation remains unresolved. Never let the AI assign reviewed coverage to itself.
4. Add accountable human review metadata and the explicit requirement mapping in the reviewed payload, then run the inventory. Inspect remaining `unknown` entries and collect missing evidence. Review and renew stale evidence through the same workflow.

The assessor validates metadata presence and exact mappings; it cannot authenticate reviewer identity, verify source authority, resolve contradictory claims, determine whether a law is in force, or assess clinical adequacy. Call it only on evidence obtained from a trusted, human-reviewed workflow. Merely supplying forged review fields cannot create genuine human approval. It does not verify expiry or refresh schedules; a date alone does not establish currency. It does not grant permission, decide patient eligibility, recommend doses or authorize RAMQ billing. `covered` can even describe reviewed evidence of an exclusion or prohibition.

Tests: `node --test test/coverage.test.mjs`.
