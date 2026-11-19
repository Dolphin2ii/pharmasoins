# Official legal, education and billing discovery

Verified on **2026-10-30**; transport rechecked **2026-11-19**. Discovery is a research queue, not approval, an assertion that PL 67 is in force, clinical advice, or RAMQ billing eligibility. Existing INESSS, RAMQ and PL 67 seeds remain trusted even when a fetch returns 403. Maximum configuration: 20 sources.

## Added sources and provenance

| Catalog ID | Official seed | Method / observed result |
| --- | --- | --- |
| `opq-practice-documentation` | https://www.opq.org/documentation/ | HTTP 200 using Mozilla user agent; static PDF anchors include delegation, substitution, professional activities and prescription guides. Only same-host dated upload PDFs matching the code-owned relevance filter qualify. |
| `opq-continuing-education` | https://www.opq.org/pratique-professionnelle/formation-continue/formation-continue-obligatoire/ | HTTP 200; actual static anchors to PL 67 education, training calendar and documentation aids. No authenticated Maestro crawl. |
| `ramq-pharmacist-manual` | https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/manuel-pharmaciens | Official current manual identified in search, but every `www.ramq.gouv.qc.ca` URL (robots.txt, HTML, `/SiteCollectionDocuments/`) returns HTTP 403 with the Cloudflare Managed Challenge (`server: cloudflare`, `cf-mitigated: challenge`) to Node fetch, curl, web fetch and headless Chromium. No official non-challenged RAMQ feed was found (données Québec publishes no RAMQ dataset). The challenge is an access control and is not bypassed, so the collector reports the refusal and backs off; manual intake stays the owner path. Direct source mode preserves the complete current manual page as evidence only if a permitted access path exists; no guessed PDF filename or obsolete dated manual. |
| `legis-pharmacy-act` | https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-10 | Full official HTML verified via web fetch; displayed consolidation date **2026-10-15**. |
| `legis-professional-code` | https://www.legisquebec.gouv.qc.ca/fr/document/lc/C-26 | Full official HTML verified via web fetch; linked from OPQ ethics page. Large regulations table is not a reason to crawl all professions. |
| `legis-pharmacist-ethics` | https://www.legisquebec.gouv.qc.ca/fr/document/rc/P-10,%20r.%207 | Full official HTML verified via web fetch; displayed consolidation date **2026-07-01**. Candidate evidence for consent/confidentiality and professional duties requires human interpretation. |
| `legis-pharmacist-records` | https://www.legisquebec.gouv.qc.ca/fr/document/rc/P-10,%20r.%2023 | Full official HTML verified via web fetch; displayed consolidation date **2026-07-01**. |
| `legis-pharmacist-activities` | https://www.legisquebec.gouv.qc.ca/fr/document/rc/P-10,%20r.%203.2 | Full official HTML verified via web fetch; displayed consolidation date **2026-07-01**. Includes historical amendments; does not establish PL 67 commencement. |

LegisQuebec URLs above are verified direct document routes, not search query results. OPQ's [laws and regulations index](https://www.opq.org/protection-du-public/lois-et-reglements/) identifies the Pharmacy Act, professional code, ethics, continuing-education regulation (`P-10, r. 16.1`), records regulation and professional-activities regulations. Its [ethics page](https://www.opq.org/pratique-professionnelle/deontologie/) supplies modern direct document links. Those indexes themselves mostly link off-host, so they are not misrepresented as same-host legislation discovery seeds. The education regulation's older HTTP ShowDoc link is recorded here for provenance, not automatically rewritten or collected as a verified modern route.

Node fetch returned 403 for tested LegisQuebec routes even though web fetch exposed their official full text. **2026-11-19: that was a transport-identification defect, not a block.** LégisQuébec's CloudFront edge refuses a bare product token (`AI-PharmAgent/0.1`) and refuses any non-ASCII header byte; with one shared ASCII identity, `Mozilla/5.0 (compatible; AI-PharmAgent/0.1; +https://aipharmagent.com; open-source Quebec pharmacy evidence collector)`, `robots.txt` and all five direct document routes return HTTP 200 to Node fetch, and `/robots.txt` allows them under `User-agent: *`. The collector now ingests them privately (verified 2026-11-19: `lc/P-10` converted through the Hermes gate and staged in working memory, `shared:false`). RAMQ stays different: its Cloudflare Managed Challenge is a real access control and is not bypassed. Verification of a URL is still distinct from successful collector ingestion. Do not bypass access controls, silently drop these sources, or treat zero collected documents as coverage. Reports retain retry failures.

## Bounds and mapping

- Static discovery follows anchors on the seed only, same host, with code-owned path/relevance patterns. OPQ documentation deliberately excludes unrelated reports and newsletters. No recursive crawl, generated search URLs, cookies or browser execution.
- Direct entries use `mode: "direct"`; seed and mode must exactly match the code catalog. Their page body enters the existing collector/intake guards, not the anchor parser. The collector must support direct mode before a live run.
- Legal authority gaps prioritize consolidated law and activities regulations, then OPQ practice guidance/education and the existing PL 67 statement. Records and communication gaps additionally map to the records regulation and ethics code. Consent maps to ethics, professional code and relevant OPQ guides, not a claimed standalone consent regulation.
- Billing gaps map to the current pharmacist manual plus existing RAMQ communications/news. Education supports legal-condition research only; attendance, competence, effective dates and authorization remain unknown until review.
- No requirement or approval is added based solely on a discovered source. Governance and source-currency checklist items still require human process evidence.

## Required human review

Check retrieved content, official consolidation date, provision-specific commencement, transitional rules, any future-dated OPQ document titles, superseded regulations, and the current RAMQ manual/entente and service dates. OPQ guidance is not legislation, a course announcement is not commencement evidence, and a manual entry is not billing approval. Preserve source URL, retrieval timestamp and content hash in the ordinary intake pipeline. Never publish or promote automatically.

Validation here uses offline tests and feedback dry-run only. Actual collector availability, extraction of large legal pages and up-to-date billing entitlement require a separate guarded live run.
