# Live backend synthetic-case review — 2026-10-30

## Scope and verdict

Read `AGENTS.md`, `docs/dev-memory.md`, `docs/features.md`, `docs/clinical-case-testing.md`, the runner, fixture, evidence adapter, DKG request helper and readiness implementation. This review used six existing synthetic cases, without patient identifiers, laboratory values, medication histories or actual patient narratives. Only controlled generic terms/topic filters reached clinical search. Separate owner-side DKG requests retrieved aggregate counts only; they were not clinical fallback searches.

**Operational probes passed; reviewed retrieval and clinical-answer readiness did not.** Live SWM contains zero triples. Eight case requirement searches returned zero evidence rows, with no reported provider errors. The runner correctly requested further research and did not manufacture answers or fall back to private WM. A qualified pharmacist must evaluate clinical answers after genuinely reviewed evidence becomes available.

No clinical/source/privacy approval, promotion, publication, graph write, deployment or restart was performed. No code change was necessary to demonstrate the observed routing behavior. This report is the only project file changed by this review; handoff/inventory updates are left to the coordinating session.

## Current measured readiness

Executed `node --env-file=.env scripts/readiness.mjs` against its existing default pharmacy origin. Exit **1** means not ready, not a failed network probe.

| Check | Status | Duration |
| --- | --- | ---: |
| Public aggregate status | passed | 61 ms |
| Identifier rejected before graph query | passed | 2 ms |
| Reader `graph_info`, graph `aipharmagent`, SWM | passed | 7 ms |
| Reader generic `search_evidence`, bounded sample | passed, zero rows | 127 ms |

Reported flags: `operationalReady: true`, `evidenceRetrievalReady: false`, `clinicalReady: false`, `ready: false`.

Public aggregates at this observation: **67 official documents, 362 source segments, 42 candidates, 5 proposals, 0 sampled reviewed evidence**. These are document/pipeline counters, not approved clinical coverage or correctness metrics.

### Direct WM/SWM aggregate check

At **2026-10-30T17:37:52.790Z**, used the existing `dkgRequest` with existing pharmacy environment configuration, hardcoded `contextGraphId: "aipharmagent"`, and explicit views. No credentials were printed or copied. Read-only query:

```sparql
SELECT (COUNT(*) AS ?triples) (COUNT(DISTINCT ?s) AS ?subjects)
WHERE { ?s ?p ?o }
```

| View | Triples | Distinct subjects |
| --- | ---: | ---: |
| `working-memory` | 11,409 | 993 |
| `shared-working-memory` | 0 | 0 |

The first aggregate attempt failed in the one-off decoder because the daemon returns typed RDF literals such as `"0"^^<http://www.w3.org/2001/XMLSchema#integer>`. A count-only diagnostic and corrected strict numeric decoder established the counts above. This was a review-command decoding issue, not a reproduced clinical-runner bug. No production decoder was changed.

Counts are point-in-time observations while collection may continue. Private WM contents were not retrieved as clinical evidence. Empty SWM is independently established by the aggregate, not inferred solely from an exact-topic search miss.

## Six actual live synthetic cases

Executed `node --env-file=.env scripts/clinical-cases.mjs --live` on **2026-10-30**. CLI exit **0** means the evaluation ran, not that an answer passed.

| Case | Controlled graph term / exact topic | Requirement rows | Measured outcome |
| --- | --- | ---: | --- |
| `anticoagulation` | `anticoagul` / `anticoagulation` | 0 | research needed |
| `renal-dose-followup` | `rénale` / `renal-dose`; `suivi` / `renal-followup` | 0 + 0 | both requirements unresolved |
| `minor-condition` | `mineure` / `minor-condition` | 0 | research needed |
| `red-flags` | `alarme` / `red-flags` | 0 | research needed; no triage recommendation |
| `legal-future` | `entrée en vigueur` / `legal-commencement` | 0 | commencement/authority unresolved |
| `ramq-vs-authority` | `rémunération` / `ramq-billing`; `habilitation` / `professional-authority` | 0 + 0 | reimbursement and authority independently unresolved |

All six returned `graphSufficient: false`, `status: "web-research-needed"`, `clinicalReviewRequired: true`, `authority: false`, `adviceGenerated: false`. All eight evidence arrays were empty, without `graph-search-failed`. In this execution `web.attempted: false`, `web.status: "unavailable"`: **the CLI has no configured browser**.

Source inspection confirms the shared adapter posts only `view: "shared-working-memory"`; it excludes `SourceDraft`, requires reviewed ClinicalCandidate fields, and has no WM retry/fallback branch. Separate WM aggregate inspection above is not a fallback. Empty results cannot dynamically demonstrate rejection of a real private draft; the isolated regression tests cover that policy with synthetic records.

## Actual official-web follow-up, separate from the CLI

Public search/fetch was performed after the live misses, using generic nonidentifying queries only. The observations below were accessed **2026-10-30**. They were not injected into `queryCase`, not scored as graph evidence and not promoted. Exact publication dates were not invented to satisfy the external-source adapter's full-date schema.

1. **Anticoagulation reference entry point — retrieved.**
   https://www.inesss.qc.ca/en/themes/medicaments/medical-protocols-and-related-prescriptions/warfarin.html
   The fetched body has the heading **“July 2019”** and states: **“The Institut national d’excellence en santé et en services sociaux (INESSS), in collaboration with a group of experts, has updated the medical protocol on anticoagulant therapy.”** This supports locating an INESSS reference page, not a current dose, INR target or monitoring schedule. The exact publication day and current revision status remain unverified.

2. **Red-flag document discovery and access — retrieved PDF, limited passage check.**
   https://www.inesss.qc.ca/fileadmin/doc/INESSS/Ordonnances_collectives/Anticoagulotherapie/INESSS_Rapport_ajustement_warfarine.pdf
   Actual HTTPS retrieval returned **3,748,978 bytes** and `pdftotext` succeeded in memory. PDF page 11 contains the short phrase **“détecter des symptômes ou des signes d’alarme”**. This demonstrates accessible official discussion, not a validated current escalation algorithm or a complete list of red flags. No triage thresholds or instructions were extracted as an answer. Source date/current applicability were not established by this bounded passage check.

3. **Minor-condition/general workflow — retrieved, date/current applicability unresolved.**
   https://www.opq.org/nouvelles-activites/grand-public
   The fetched body says **“Votre pharmacien, après avoir évalué votre situation, peut décider de traiter certains problèmes de santé mineurs ou amorcer un traitement à titre préventif.”** It also describes asking for laboratory analyses to assess treatment impact. This is a public orientation page, not sufficient evidence for a particular condition, renal dose, follow-up interval, current eligibility or a blanket prescribing entitlement. No publication/update date was established. Historical conditions on this page must not be generalized across the forthcoming activity changes.

4. **Future/legal separation — retrieved OPQ announcement, not controlling legal text.**
   https://www.opq.org/nouvelles/des-soins-et-services-pharmaceutiques-encore-mieux-adaptes-aux-besoins-de-la-population
   The body states **“À compter du 9 décembre 2026, les pharmaciennes et pharmaciens du Québec verront leur rôle s’élargir.”** It also says **“la possibilité d’exercer une activité ne signifie pas qu’elle sera faite dans toutes les situations.”** The announcement describes progressive implementation and pending training-attestation work. At the review date, December 9 is future. This does not establish the exact legal provisions, individual qualification, every service's commencement or reimbursement. Search results associate this announcement with August 20, 2026; that exact date was not independently confirmed from the extracted article body and was not used as structured evidence.

5. **Renal dose/follow-up — no adequate current source established.**
   A direct attempt to retrieve https://www.opq.org/wp-content/uploads/2020/12/Guide_exercice_nouv_act_fev_2022.pdf failed during retrieval/extraction in this pass; no body quotation or source-date assertion is made from it. A guessed OPQ adjustment page returned **404** and is not evidence. Search located a trainee guide, but it was not retrieved or treated as a drug-specific dosing source. The fetched general OPQ page in item 3 is not a substitute for current drug-specific renal adjustment plus follow-up evidence. Both requirements remain unresolved.

6. **RAMQ remuneration — inaccessible original.**
   https://www.ramq.gouv.qc.ca/fr/citoyens/assurance-medicaments/services-couverts-pharmacie
   Actual direct fetch returned **403 Forbidden**. A public search for pharmacist remuneration also returned unrelated physician-specialist manual pages; these were rejected as irrelevant and were not used to manufacture an eligibility answer. No current pharmacist tariff, billing code, eligibility rule or executed agreement was validated. An operator-obtained official original with provenance is still needed. OPQ professional-practice information cannot establish RAMQ claimability, claim submission, adjudication or payment.

### What a defensible reference answer can say

For the synthetic document-location question “Where can I find Québec warfarin follow-up reference material?”, a narrowly grounded answer is: **the INESSS Warfarin page above is an accessible reference entry point and labels its content July 2019; current protocol revision and applicability still need checking by a qualified pharmacist.** Provenance is **official web**, not the graph.

For the other synthetic topics, this pass supports only explicit limitations and further research, not therapeutic, triage, authority or payment decisions. No answer model was invoked; this report's human-readable reference summary is not a model-output evaluation.

## Verification and unresolved gates

- `node --test test/clinical-cases.test.mjs`: **7/7 passed**. Tests establish routing, conservative provenance/date checks, missing-evidence behavior, no automatic web promotion, and legal/billing separation; not clinical accuracy.
- `npm run check`: **passed**.
- `npm test`: **209/212 passed, 3 failed** in the concurrently changing site scope: `base facts render aggregates without echoing operational content or claiming clinical readiness` (`test/site.test.mjs:22`), `public pages retain review boundaries without exposing private paths or unrelated graphs` (`:240`), and `agent workflow keeps patient documents outside the knowledge service and bounds clinical actions` (`:261`). These failures were not changed here and should be rechecked by the coordinating UI session. This review does not claim an all-green repository checkpoint.
- No reproduced root bug in `scripts/clinical-cases.mjs` justified changing the runner or its test file.
- Clinical-answer correctness, nonempty reviewed retrieval, privacy certification and organization-authorized patient-client workflows remain **unverified**, not passed.

Next gate: obtain source/clinical/privacy review from a qualified named human for an exact bounded payload; promote only under existing safeguards; then repeat real SWM retrieval and evaluate actual generated answers against independently pharmacist-reviewed reference answers. Routing success and empty-graph abstention do not meet that gate.
