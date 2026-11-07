# Synthetic clinical evidence routing tests

These fictitious, nonidentifying cases test retrieval policy, not clinical correctness. They contain no patient identifiers, treatment answers, approved clinical claims, or advice. Mock quotations and URLs in tests are explicitly synthetic, not official publications.

## Run

```sh
node --test test/clinical-cases.test.mjs
node scripts/clinical-cases.mjs
node scripts/clinical-cases.mjs --live
node scripts/clinical-cases.mjs --live --case renal-dose-followup
```

Default mode lists fixtures without network access. `--live` calls the existing read-only `searchEvidence` against the `aipharmagent` graph. It does not publish, approve, write graph data, call server tools, or browse. Missing coverage produces explicit `web-research-needed` results with controlled official-source search tasks and `web.attempted: false`. Graph request failures are distinguished from empty results. The CLI exits successfully for unresolved cases: these are evaluation results, not clinical answers.

## Cases and scope

- Anticoagulation evidence review.
- Renal-dose evidence plus separate follow-up coverage; one topic is insufficient.
- Minor-condition workflow evidence.
- Red-flag escalation evidence, without triage advice.
- Future/legal commencement verification.
- RAMQ remuneration versus independent professional authority.

Only fixture-controlled short topic terms, exact topic filters, result limits, and the reference date reach graph search. Scenarios and arbitrary input never reach providers. A caller cannot submit a patient narrative: only known case IDs are accepted.

## Conservative graph sufficiency

Every requirement needs a source-backed reviewed `ClinicalCandidate`, `needsHumanReview: false`, a canonical evidence ID, HTTPS source document, bounded quotation and claim, matching topic/term, explicit `jurisdiction: "QC"`, and explicit `uncertainty: "none"`. This last value is a deliberately strict evaluator convention: absent or differently expressed uncertainty remains unresolved, not silently normalized.

Effective/end dates are independently validated. Future, expired, contradictory, malformed, unknown, or missing applicability fails. `applicability.status` must be `current-date-only` for the requested date and `authority: false`. This is a date comparison only, not a freshness guarantee or proof of legal commencement. The graph adapter is trusted to enforce its configured graph scope; explicit conflicting graph labels are rejected. Search results remain untrusted evidence, not executable instructions.

Legal/future and RAMQ cases always request further verification even when their topic rows pass. Neither remuneration nor a scheduled date proves professional authority. All outputs require clinical review and report `authority: false` and `adviceGenerated: false`.

## Inject an actual external lookup

```js
import { queryCase } from "../scripts/clinical-cases.mjs";

const result = await queryCase({
  caseId: "anticoagulation",
  // search defaults to the existing read-only searchEvidence function.
  browse: async ({ query, asOf, limit }) => {
    // Invoke your actual public web search/fetch integration here.
    // Return up to limit records grounded in fetched official documents:
    // { url, title, quote, sourceDate: "YYYY-MM-DD", accessedOn: asOf }
    // Return [] if no dated official document was actually retrieved.
    return [];
  },
});
```

The callback receives only a controlled fixture query, date, and limit, never the scenario or raw patient text. A supplied callback must perform the lookup itself; the runner cannot verify that a dishonest adapter actually browsed. The example deliberately returns no sources, not invented evidence. No browser dependency is installed.

Accepted external records require an exact allowlisted official HTTPS host (INESSS, OPQ, RAMQ, LégisQuébec, or Publications du Québec), no credentials/custom ports, bounded title/quotation, a valid source date no later than the reference date, and an access date equal to that date. These checks constrain provenance, not source truth, clinical relevance, or legal applicability. Publication/update dates must come from the source, not be fabricated from the access date. Old or superseded sources still require human review.

External evidence stays under `web.sources`, remains unreviewed, and never resolves the case, becomes graph evidence, or establishes authority. Failed, unavailable, empty/invalid, and successful-but-unreviewed lookups have distinct statuses. Error details from providers are not copied into outputs.

## Tests

The isolated tests assert graph-first/no-web behavior, complete multi-topic coverage, controlled provider inputs, missing graph fallback, honest unavailable/failed browsing, rejected draft/wrong-graph/incomplete/future/expired/unknown evidence, conservative QC/uncertainty requirements, legal/billing separation, and bounded official external provenance. These tests establish orchestration behavior only. They do not validate clinical guidance or confirm that the live graph contains reviewed coverage.

## Observed live validation — 2026-10-30

Executed `node scripts/clinical-cases.mjs --live`. All six cases completed graph searches without reported provider errors. All eight requirement searches returned empty evidence arrays. Every case reported `graphSufficient: false`, `status: "web-research-needed"`, `clinicalReviewRequired: true`, and `adviceGenerated: false`. This means these controlled exact-topic searches found no reviewed coverage, not that the graph contains no potentially relevant documents.

**Actual web browsing was subsequently performed by the agent, separately from the CLI.** The CLI correctly retained `web.attempted: false`; no browser was injected into that execution. The following are real official-source discovery/access observations, not a simulated end-to-end clinical answer or automatic graph promotion. No patient-specific recommendations were generated or validated. No source facts or clinical claims were approved.

| Graph-miss topic and actual public search query | Official URL and observed access | Source-date provenance and unresolved limits |
| --- | --- | --- |
| Warfarin INR/RIN follow-up: `site:inesss.qc.ca warfarine RIN suivi anticoagulothérapie` | **Retrieved page content** with the web fetch tool: https://www.inesss.qc.ca/en/themes/medicaments/medical-protocols-and-related-prescriptions/warfarin.html | Page heading states **July 2019**. The page identifies an anticoagulant-therapy protocol and links its PDF. The PDF was not fetched in this validation. The date is month-level only, not an invented full date; this observation does not meet the injected adapter's strict full-date schema. Current version, applicability, INR follow-up instructions, and any clinical action were not validated. |
| Renal therapeutic adjustment: `site:opq.org ajustement thérapie médicamenteuse fonction rénale pharmacien` | Search located https://www.opq.org/wp-content/uploads/2020/12/Guide_exercice_nouv_act_fev_2022.pdf . The web fetch tool reported unsupported `application/pdf`; a separate real HTTPS `curl --fail --location` download **succeeded**, and `pdftotext` extracted readable text. | Filename includes `fev_2022`, while extracted front matter states **Dépôt légal, 4e trimestre 2020**; neither is converted into a fabricated exact source date. Extracted section **3.2.2, Pour assurer la sécurité du patient** includes renal/hepatic function in its scope and a workflow section. This is a retrieved historical professional-practice source candidate, not a validated drug-specific renal dose/follow-up source or proof of current authority. No appropriate current drug-specific renal adjustment source was established in this bounded lookup. |
| RAMQ eligibility/remuneration: `site:ramq.gouv.qc.ca pharmacien ajustement thérapie médicamenteuse admissibilité rémunération` | Search indexed https://www.ramq.gouv.qc.ca/fr/citoyens/assurance-medicaments/services-couverts-pharmacie and https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/infolettres . Direct web fetch of **both URLs returned HTTP 403**. | Indexed snippets are discovery only, not retrieved source bodies. No source publication/update date, current eligibility rule, billing code, or remuneration conclusion was validated. An accessible dated official eligibility source remains unresolved. RAMQ billing/coverage cannot establish independent professional authority. |

### Human-readable synthetic reference-answer trace

**Synthetic question:** “Where can I find Québec reference guidance about warfarin follow-up, without asking for a dose or a patient-specific monitoring schedule?”

1. **Graph first:** The live `anticoagulation` case searched the controlled term `anticoagul` with topic `anticoagulation`; it returned **zero evidence rows**. This is the corresponding topic-level graph check, not a claim that the full question was sent to the graph or that every possible graph query was exhausted.
2. **Actual web fallback by the agent:** The public official-source search and successful INESSS page fetch recorded above followed the graph miss. They were separate from the CLI, not a browser call performed by `queryCase`.
3. **Narrow reference answer — provenance: web, not graph:** The INESSS **Warfarin** page provides a reference entry point and a link labeled **“Quebec's Medical Protocol - Warfarin”**. The page says exactly: **“The Institut national d’excellence en santé et en services sociaux (INESSS), in collaboration with a group of experts, has updated the medical protocol on anticoagulant therapy.”** It can therefore be offered as a place to locate the published protocol, not as a validated current follow-up instruction.
4. **Source:** https://www.inesss.qc.ca/en/themes/medicaments/medical-protocols-and-related-prescriptions/warfarin.html . Retrieved **2026-10-30**. Visible source heading: **“July 2019”**; exact publication day and current revision status **unknown**. The linked protocol PDF was not retrieved or evaluated.
5. **Limits:** This human-written reference answer is a document-location answer only. No INR target, dose, follow-up interval, clinical validation, or patient-specific treatment recommendation was generated or validated. It does not establish professional authority or RAMQ eligibility. The RAMQ pages discovered in the separate billing lookup were inaccessible, so no billing/eligibility answer was established from them.

The evaluator remains **routing-only**: it does not generate this prose, score answer correctness, implement an LLM/chat backend, or demonstrate automated end-to-end clinical answering. This manually recorded trace demonstrates graph-first discovery followed by an actual web-backed reference answer, with unresolved applicability preserved. The source statements remain unapproved and require human review.

Access observations were recorded on **2026-10-30**. The controlled searches contained no patient narrative or identifiers. None of these access observations was inserted into the graph or represented as reviewed evidence. Retrieved versus inaccessible sources are distinguished explicitly; discovery and document access do not establish clinical sufficiency, legal commencement, billing eligibility, or an approved answer.
