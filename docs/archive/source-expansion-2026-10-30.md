# Bounded official source expansion — 2026-10-30

Development handoff, not clinical evidence, source approval or a claim about current authority.

## Added and verified

Four code-owned seeds added identically to `official-sources.json` and `scripts/discovery-feedback.mjs`. Base catalog grows from 12 to 16 seeds; normal adaptive dry-run has 18 targets, below the unchanged maximum of 20. Existing RAMQ, INESSS, PL 67 and consolidated-law targets remain intact.

| ID | Verified URL | Bounded use |
|---|---|---|
| `msss-piq-index` | https://msss.gouv.qc.ca/professionnels/vaccination/protocole-d-immunisation-du-quebec-piq | Seven exact same-host chapter paths only: modifications, practical vaccinology, professional/legal responsibilities, calendars, vaccines, administration, emergencies. No recursive whole-site crawl. |
| `msss-piq-publication` | https://publications.msss.gouv.qc.ca/msss/document-000105 | Direct publication metadata/description record, not the complete protocol. The record links the electronic PIQ using a legacy HTTP URL; selected HTTPS live index is separately verified, not silently followed across hosts. |
| `opq-pl31-history` | https://www.opq.org/nouvelles-activites/pharmaciens/ | Three exact public documentation anchors only: activity guide, activity summary, vaccination guide. No Maestro, video, ABCPQ or login crawl. |
| `opq-pl31-guide-history` | https://www.opq.org/wp-content/uploads/2020/12/Guide_exercice_nouv_act_16dec2020.pdf | Direct December 2020 guide. Historical comparison: its introduction says it replaces the June 2015 Loi 41 guide. Not current-law evidence by label alone. |

All four endpoints returned HTTP 200 via Node fetch with a Mozilla user agent on 2026-10-30; PDF content type was `application/pdf`. Public HTML and actual chapter/document anchors were inspected with Defuddle. The PL 31 index without a trailing slash redirects to the chosen canonical URL. This verifies access and bounded paths, not clinical accuracy, full-document privacy/reuse clearance or applicability.

PIQ seeds use existing clinical mappings, not RAMQ billing mappings. Historical OPQ seeds use existing legal discovery mappings after current-law/current-guidance seeds in default priority order; discovery only, not confirmation that an act remains authorized. No requirement, automatic approval or promotion safeguard changed. PIQ index chapter collection is one hop; nested vaccine-specific protocols are not claimed covered.

### Collector/intake host coordination

New exact hosts `msss.gouv.qc.ca` and `publications.msss.gouv.qc.ca` are now accepted consistently by discovery, collector and intake; connected regression checks reject lookalike host suffixes. No wildcard `*.gouv.qc.ca`, `www.msss.gouv.qc.ca`, PubMed or Pharmia addition is requested. Connected allowlists are updated and tested; new-source production ingestion remains unverified. Source inspection used read-only HTTP; no ingestion was run in this task.

## Primary legal references, separate from historical guidance

Official Assembly bill-history/text-link pages returned HTTP 200 through Node on 2026-10-30:

- Loi 41: https://www.assnat.qc.ca/fr/travaux-parlementaires/projets-loi/projet-loi-41-39-2.html
- Loi 31: https://www.assnat.qc.ca/fr/travaux-parlementaires/projets-loi/projet-loi-31-42-1.html
- Loi 67: https://www.assnat.qc.ca/fr/travaux-parlementaires/projets-loi/projet-loi-67-43-1.html

These are research references, **not new executable seeds**, and page access is not verification of every linked enacted text. Defuddle could not extract the Loi 41 page; no invented original PDF URL was added. Use the already configured consolidated Pharmacy Act (`https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-10`), Professional Code and regulations together with original amendments, commencement and service dates. Historical bill numbers/OPQ labels do not establish current permission, qualification, reimbursement or payment. RAMQ access failures remain visible; this expansion does not obtain the signed agreement/current tariff or resolve HTTP 403.

## PubMed: scoped future adapter, not an unrestricted seed

No PubMed crawler, host or broad keyword feed added. PubMed is a literature index, not a Québec guideline issuer: primary studies can inform a separately reviewed clinical question but cannot establish Québec practice authority, local guideline adoption or RAMQ eligibility. Do not turn all citations into guideline evidence.

Reviewed official policy references:

- https://www.ncbi.nlm.nih.gov/home/about/policies/
- https://eutilities.github.io/site/API_Key/usageandkey/

Future implementation needs an owner-approved narrow question/population/intervention/date range, fixed allowed query, small result/page/document cap, deduplicated PMID/DOI provenance and publication type, retraction/update checks, primary-study versus guideline classification and qualified pharmacist appraisal. Use E-utilities rather than scraping PubMed UI; identify `tool` and `email`, respect aggregate IP limits of no more than 3 requests/second without a key (default 10 with a key), bounded retries/backoff and documented off-peak handling for large jobs. Any API key must be pharmacy-owned and kept out of logs. NCBI requires its disclaimer/copyright notice to be evident to service users; abstracts/full text can retain publisher/author rights, so public accessibility does not grant unrestricted redistribution. Full text needs its own license/rights review and privacy checks. No uncontrolled publisher-link traversal.

No Pharmia proprietary material, account-only content or clinical/patient data was crawled.

## Verification

- `node --test test/discovery-feedback.test.mjs`: **9/9 passed**. Includes exact code/catalog matching for all seeds, bounded PIQ/OPQ filters, escaped PDF suffix, rejected broad-filter mutations, mapped clinical/legal but not billing roles, maximum 20 and write-free dry-run checks.
- `node scripts/discovery-feedback.mjs --dry-run`: 18 targets, all four new IDs, zero rejected catalog entries, zero covered requirements, `clinicalApproval: false`, `shared: false`. Output stored outside intake under `/tmp/opencode/`; no collector run, source staging, curator call or promotion.
- Full-suite/check verification belongs to the parent session after merging parallel changes. No service restart or production collection performed by this task.
