# Public copy and richer fictional intake

2026-10-30. Engineering/editorial change, not pharmacist approval or clinical evidence.

## Scope

- Keep the restrained three-entrance layout; add one original decorative consultation illustration without remote assets.
- Replace generic promotional wording with concrete French describing what exists, what remains in development and who makes clinical decisions. Preserve source intake restrictions, exact graph/authentication instructions, provenance, dates, privacy and billing distinctions.
- Expand the fictional interview with a bounded optional narrative and structured symptom/medication/allergy/context questions. Answers stay in browser memory. No clinical endpoint, model call, persistence or patient record is introduced.
- Separate reported facts, missing information, consultation relevance still undetermined, unavailable treatment recommendations and billing checks in the pharmacist preview. Do not advertise a validated complete clinical collection or generated AI clinical assessment.

## Clinical-assistant boundary

`searchEvidence`/`getEvidence` read reviewed SWM only. `queryCase` handles predefined nonidentifying scenarios and does not generate advice. `assessClaimEvidence` provides a 13-question reference checklist and always requires pharmacist review; clinical evidence cannot automatically be cast into verified billing metadata. The browser demonstration deliberately makes none of these calls and does not send narrative into graph/search/development tools.

A future authorized assistant must collect patient facts without inventing negatives; allow review/correction; distinguish patient report from inference; retrieve applicable reviewed evidence using nonidentifying terms; retain quotations, provenance and dates; expose missing information and uncertainty; and separate treatment considerations, legal scope, qualifications, reimbursement requirements and actual claim submission/payment. Clinical/privacy/source approval must remain human and exact-payload-bound.

Real-patient use remains blocked by responsible pharmacist/service confirmation, authorized clinical hosting and model processing, privacy/security review, validated urgency/relevance/referral rules, authenticated inbox, scheduling/notification arrangements and reviewed source coverage. No treatment, dose, code, payable amount or entitlement is inferred in this change.

## Review corrections

The public-copy review found that “Documents officiels” overstated what the private unreviewed-source counter establishes. Renamed it “Sources en mémoire privée · non révisées” with a regression assertion; counter/API unchanged. Removed two remaining generic slogans from the demo heading/sidebar and avoided implying that a real pharmacist takes over this prototype. The writer URL label now says “source autorisée,” not “source officielle,” because its allowlist includes supplementary Réclamacie material.

Questionnaire review also corrected back-during-edit losing the direct return to review, fictional callback slots offered after unknown/refused orientation, and whitespace-only narrative showing no validation error. State and renderer regressions cover all three; reviewers rechecked and approved the fixes.

## Verification

237/237 tests and syntax checks passed. Local/live Chromium home, writer and full demo checks passed at 1440/390/320 px, including narrative editing, consent reset, reload, keyboard access and expanded previews. Nine public assets deployed and byte-matched. Cloudflare attempts an injected analytics script on the live demo, but CSP blocks it (`requestfailed:csp`); no answer transmission or network writes observed. Owner should disable edge analytics injection rather than relax CSP. No clinical review, model integration or real-patient operation occurred.

See the final checkpoint in `dev-memory.md` for test counts, browser checks, review fixes and deployment. Browser-only behavior does not establish production confidentiality, no-training terms, clinical accuracy or reliable delivery.
