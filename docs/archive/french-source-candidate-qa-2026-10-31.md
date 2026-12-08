# French INESSS candidate QA — 2026-10-31

Automated candidate QA, **not** source, clinical, privacy or reuse-rights approval. Both packages remain unsigned. No private quotations or patient records are included here.

## Observed output

| Public original | Candidate suggestions | Exact supporting passages | Source-wide warnings |
|---|---:|---:|---:|
| Adult rhinosinusitis | 10 | 11 | 6 |
| Urinary infection, age 14+ | 20 | 24 | 9 |

Receipts/source hashes and exact-substring/page validation passed. No effective or end dates were invented. Historical publication/update tokens remained warnings, not legal effective dates.

Public sources:
- https://www.inesss.qc.ca/fileadmin/doc/CDM/UsageOptimal/Guides-serieI/Guide-Rhinosinusite-Adulte.pdf
- https://www.inesss.qc.ca/fileadmin/doc/CDM/UsageOptimal/Guides-serieI/Guide_InfectionUrinaire.pdf

## Required engineering correction

Preparation v4 repeats a compound claim for each supporting quotation; search/get may return only one part of its support. Five multi-passage candidates become 11 independent entities, and repeated fragments can consume search slots. Preserve the full set of separately cited passages for one logical candidate; never concatenate disjoint passages into a purported contiguous source quotation. Test search limit one and single-item get with a compound synthetic claim, complete quotations and independent page references. Old packages/human edits must remain untouched; new preparation identities require fresh review.

Engineering correction completed: v5 now emits one logical entity per claim and retains every separately cited passage in `sourceEvidence`. Search/get return the parsed array, search secondary passages and preserve result limits by logical claim. Shared validation checks bounds/primary citation; reader/promotion additionally screen decoded privacy and source identifiers. Reprepared both unsigned packages (10/11 and 20/24 candidates/passages); old v4 packages remain untouched, not recommended for new review. Synthetic multi-passage roundtrips and failure cases pass within the 258-test suite. No live approved SWM retrieval or clinical accuracy certification.

## Required qualified review

- Rhinosinusitis: public PDF page 2 has urgent hospital-escalation material not explicitly extracted or flagged as an omitted safety section. A specialist-referral candidate does not substitute for urgent escalation.
- Urinary infection: public PDF page 12 has hospital/specialist referral conditions not extracted into candidates; generic follow-up is not equivalent. The 20-candidate cap is not evidence of full-document coverage.
- Urinary candidates all use Québec jurisdiction; nine rhinosinusitis candidates use unknown and one attributes a Canadian recommendation. Publisher location does not establish every statement's territorial applicability. Verify applicability statement by statement; use unknown where unsupported.
- Historical rhinosinusitis statements and conflicting antibiotic positions require currency/context review. Current index placement is not current clinical authority.
- Verify exclusions, exceptions, timing and table layout against the rendered originals, not only extracted text. No rendered-layout or clinical-accuracy proof was obtained in this QA.

## Operational action

Do not increase cadence or candidate cap to cover omissions. Within the existing cap, future prompt revisions should prioritize explicit emergency/referral criteria and exclusions, and flag omitted or unreadable safety sections. Any prompt revision needs synchronized deployment and explicit proposal disposition; do not silently re-extract or migrate approval. Current source-specific QA remains a review aid, not shared clinical evidence.
