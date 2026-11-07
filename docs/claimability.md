# Claimability evidence checklist

This is a **reference-coverage checker, not automated claims adjudication**. The user-facing question is “what must a pharmacist verify before deciding whether this service can be claimed?”, not “does a guideline authorize payment?”. Clinical appropriateness, professional authority, coverage and remuneration are separate questions.

`assessClaimEvidence({ serviceDate, evidence })` in `scripts/billing-evidence.mjs` always returns `decision: "pharmacist-review-required"`. No fee, claim code, yes/no claimability conclusion, submission or promotion is produced. `referenceChecklistComplete: true` means only that reviewed reference metadata covers the checklist; it is not permission to practise, charge a patient or submit a claim. Actual **billed, submitted or paid** status cannot be known without an authorized billing record.

## Minimal workflow

1. Identify the exact service and service date. Retrieve relevant reviewed references, not a clinical guideline alone.
2. Independently verify primary documents, their exact clauses, versions, commencement and payment implementation dates. A signed agreement is not professional scope-of-practice legislation; legislation is not a payment instruction.
3. Supply separately reviewed references for each checklist field. Inspect returned missing-evidence questions and rejected-source reasons.
4. A pharmacist reviews the actual authorized encounter, patient coverage, history, documentation and service delivery against those references. Obtain billing records separately if asking whether an act was billed, submitted or paid.

The checker accepts no patient or encounter object and performs no network requests or writes. Do not put patient identifiers in reference quotations. It is not an API route and does not fetch drafts or alter any review/promotion workflow.

## Evidence contract and trust boundary

The two top-level keys are `serviceDate` (real `YYYY-MM-DD`) and `evidence` (at most 200 reference objects). Unknown keys/fields and structured nested values are rejected. Missing/incorrect source details or review flags leave the corresponding checklist question unanswered.

Each reference uses:

- `field`: one of the fields in `billing-requirements.json`.
- `serviceType`: the same exact service identifier across all supplied references. Mixed services cannot complete a checklist. Separate assessments are needed for distinct services.
- `claim`, `sourceQuote`, `sourceLocator`, `sourceVersion`: nonempty bounded reference text, exact quotation and clause/page locator, and explicit version identifier.
- `sourceDocument`: HTTPS primary-document URL; no credentials or custom port. `law` accepts the exact hosts `www.legisquebec.gouv.qc.ca` or `www.publicationsduquebec.gouv.qc.ca`; `entente` accepts `www.ramq.gouv.qc.ca`, `www.msss.gouv.qc.ca`, `publications.msss.gouv.qc.ca`; `ramq-instruction` accepts `www.ramq.gouv.qc.ca`.
- `sourceRole`: `law`, `entente` or `ramq-instruction`, matching that checklist field's allowed roles. Professional authority requires law; payment fields require entente or RAMQ instructions. A communiqué on an accepted host is **not** an entente/instruction merely because its URL matches.
- `primarySource: true`, `sourceVerified: true`, `reviewStatus: "reviewed"`, `needsHumanReview: false`, `jurisdiction: "QC"`, with exact booleans rather than string flags.
- `sourceDate`: exact publication/issue date; never substituted for commencement.
- `effectiveDate` and optional `endDate`: exact applicability dates for the specific referenced rule/version, not the generic agreement term. End date is inclusive. Missing, invalid, reversed, future-for-service or expired windows do not cover a field. Absence of an end date means no known endpoint supplied, **not** proof that no later amendment exists. A publication after the service date can document retroactive terms; the checker does not reject it solely for its publication date.

**Trusted-input contract:** the function validates metadata, host, role and dates, not document truth, signatures, completeness, semantic correspondence or reviewer identity. Call it only with independently vetted references. Never turn user-supplied approval flags into verified evidence. Synthetic metadata can complete the reference checklist in tests; this deliberately demonstrates why completion cannot authorize a claim. Host allowlisting is not authentication or primary verification.

### Existing evidence API relationship

`evidence.mjs` exposes reviewed `ClinicalCandidate` items via `searchEvidence`/`getEvidence`, filters drafts and converts the stored string `needsHumanReview` flag to a boolean. Its `applicability.status: "current-date-only"` is explicitly not authority. Those records currently lack the independent primary-verification/role/version/service-field contract above. **Do not mechanically cast API responses into qualifying billing evidence** or derive missing primary verification from a reviewed clinical status. A separate human primary-source review must establish the missing metadata. This module does not change that API or promote AQPP candidates.

## Source gaps mapped to original PDF pages

Basis: [full 102-page analysis](aqpp-msss-2025-analysis.md) and [primary verification, cutoff 2026-10-30](aqpp-primary-verification.md). These are documentary research notes, not approvals. All page references below are **original PDF pages**, not printed-slide offsets. Source URN: `urn:aipharmagent:aqpp-msss-2025:d8570dd464563d848e26554405f3c64872ffe362f6a8637cf8bd8f2a6e2854b2#page=N`.

The local AQPP deck is secondary training material. It is never an accepted primary source, even with review flags. The checklist contains questions, not extracted secondary fee rules.

| Checklist field | Original PDF pages guiding review | Actual primary/record gap |
|---|---|---|
| `service-type` | 14–74; summaries 78–79; tariff items 91–100 | Authenticated current entente and exact service rule, distinct from annex tariff item number. Summary/OCR alone is insufficient. |
| `eligibility` | 24–28, 37–38, 50–60, 67–70 | Complete applicable eligibility/exclusion clauses and RAMQ instructions; pharmacist must compare actual clinical circumstances. |
| `professional-authority` | PL 67 mentions 6, 24, 37, 50, 52, 78–79 | Provision-specific legal authority and commencement. Inspected Gazette decree 1340-2026, article 19, printed p. 5401, starts that regulation on 2026-12-09; it is not yet effective at the research cutoff and establishes no payment start date. |
| `patient-insurance` | 80; 65–66 | Actual payer/coverage category and authorized patient insurance record. Universal, RGAM, drug-insurance and free-program columns must not be collapsed into “RAMQ pays”. |
| `encounter-modality` | 50–51, 65–74 | Official provider, setting, encounter and modality restrictions plus actual encounter record. No universal remote/in-person rule verified. |
| `restrictions` | 20, 24–28, 38, 52–60, 63, 76, 78–79 | Applicable exclusions and accessory/insured-zero-tariff treatment; a non-remunerated act is not automatically privately chargeable. |
| `prior-authorization` | 62–74 discuss requests/plans, not a complete authorization specification | No universal prior-authorization rule was verified. Obtain service-specific instructions establishing requirement or non-applicability; do not assume absent means unnecessary. |
| `frequency` | 48–49, 67–74 | Verified limits, exact measurement windows, transfers and authorized prior-service history; no secondary numerical cap is executable here. |
| `cumulative-fees` | 54–60, 76, 81–83 | Primary non-cumulation/bundling rules and other services already rendered/claimed. Summary “Yes” entries do not override service exclusions. |
| `required-documentation` | 15–16, 47–48, 54, 62, 71–74 | Complete official documentation/invoice/transmission requirements and authorized encounter records. PDF 71 remains blocked by existing privacy screening; never bypass it. |
| `follow-up` | 47, 67–74 | Official follow-up plans, intervention, duration, transfer and termination provisions, plus actual documented follow-up. |
| `service-delivered` | 45–46, 50–51, 67–76 | Exact primary definition of completed service; actual delivery cannot be established from a guideline or slide and requires an authorized encounter record. |
| `effective-date-version` | 6–7, 9–11, 23, 48, 64–65, 88–100 | Current authenticated renewal, annexes, amendment inventory and RAMQ implementation/retroactivity instructions. Agreement duration, publication, legal commencement and tariff changes are different dates. |

Primary verification found renewal/ratification announcements, but no complete current signed/consolidated renewal, current tariff table or complete amendment inventory. RAMQ's older indexed 2022–2025 material was not a downloaded current renewal; some direct URLs returned 403/404. It must not silently fill current payment gaps. Annex image pages 91–100 and image decision aids require human visual and primary-source corroboration. PDF 78 is also privacy-blocked. None of those gaps is cured by private staging.

## Check

`node --test test/billing-evidence.test.mjs`

Tests cover missing evidence, future/expired/invalid boundaries, exact review flags, source/role/jurisdiction rejection, secondary URN exclusion, mixed service types, inclusive endpoints, publication versus commencement dates and synthetic completion that still never authorizes payment.

Not implemented: live integration, patient-record access, semantic legal interpretation, tariffs, claim submission or adjudication. Risk: caller-forged or mislabeled metadata can appear reference-complete; independent primary review and final pharmacist review remain mandatory.
