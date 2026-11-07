# Primary-source acquisition — 2026-10-30

## Outcome and boundaries

**No executed AQPP–MSSS renewal, current tariff annex or complete amendment/RAMQ implementation set was acquired.** Do not mark that blocker resolved. This pass preserved two publicly downloadable PDFs: an official legal regulation (not payment terms), and a regional health-network training presentation that supplies a verifiable historical agreement link (not an agreement). Neither establishes current remuneration.

Read `AGENTS.md`, `dev-memory.md`, `features.md` and `aqpp-primary-verification.md`. Changes are confined to this report and new `clippings/primary-acquisition/` files; parent session owns canonical memory/inventory updates. No scripts, runtime configuration, intake receipts or graph records changed. No automatic staging, approvals, publication, authentication or access-control bypass. Search results were used for discovery only; search-generated text was not saved as an original.

## Preserved originals

Acquisition manifest: `../clippings/primary-acquisition/acquisition-manifest.json`. It contains exact requested/final URLs, UTC GET timestamps, status and selected non-sensitive HTTP response headers, plus successful-file bytes, SHA-256 and page counts. Headers intentionally exclude cookies and request identifiers. Original PDFs are byte-for-byte response bodies, not reconstructed search text.

| File under `clippings/primary-acquisition/` | Acquired UTC | Bytes / pages | SHA-256 | Classification |
|---|---|---|---|---|
| `gazette-decret-1340-2026.pdf` | 2026-10-30T04:49:49.020988+00:00 | 237327 / 4 | `f41748880d1f51edfcd3669efc88e57ebf4c4650112e1a0c4ca6a94e61dbb60b` | Official primary legal publication; already identified in prior verification. Not an agreement, tariff or new billing proof. |
| `monteregie-link-provenance.pdf` | 2026-10-30T04:48:21.860818+00:00 | 11589326 / 66 | `3d364311692b7e59945513677f05d9ea00a4cd234eb15f0818038c74f2860178` | Public regional health-network educational presentation, June 13, 2023; secondary practice explanation. Preserved only as provenance for discovered links. Not executed AQPP–MSSS text. |

### Official legal original

URL: https://www.publicationsduquebec.gouv.qc.ca/fileadmin/gazette/pdf_encrypte/lois_reglements/2026F/88947.pdf

HTTP 200, `application/pdf`, Last-Modified `Tue, 01 Sep 2026 18:08:45 GMT`. Inspected with `pdfinfo` and bounded `pdftotext` output. *Gazette officielle du Québec*, September 2, 2026, printed pp. 5398–5401; Décret 1340-2026, August 19, 2026. PDF p. 4 / printed p. 5401, article 19: « Le présent règlement entre en vigueur le 9 décembre 2026. » This identifies this regulation's commencement only; it does not authorize billing or prove an agreement rate.

### Historical agreement link provenance

URL: https://extranet.santemonteregie.qc.ca/app/uploads/2023/12/la-prise-en-charge-des-patients-orphelins-en-pharmacie-un-pas-a-la-fois.pdf

HTTP 200, `application/pdf`, Last-Modified `Tue, 05 Dec 2023 19:13:42 GMT`. PDF is unencrypted, 66 pages. Pages 9 and 65 explicitly cite the historical AQPP agreement URL below (line-wrapped in the presentation). No patient-level content was intentionally extracted, retained as text, or sent to research tools. The complete PDF has **not** received privacy, clinical or reuse-rights review; public hosting is not a waiver. Its 11.59 MB size exceeds the 8 MiB remote-download intake limit; manual binary intake permits 50 MiB but must retain conversion/page/privacy limits. It is not a substitute for primary billing evidence and should not be staged merely to increase source counts.

## Concrete blocked targets

All URLs below were already in primary verification or returned by search/cited by the downloaded regional presentation. No guessed renewal filename, media ID or bucket listing was used. Direct anonymous host GET on October 30 returned **403** for these nine targets:

| Target | Exact discovered URL | Meaning / next requirement |
|---|---|---|
| RAMQ manual landing page | https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/manuel-pharmaciens-guide-transactions/manuel-pharmaciens | Search index labels older 2022–2025 entente and tariff links. Need actual current landing-page snapshot and linked raw files. |
| Official agreement publication page | https://www.ramq.gouv.qc.ca/fr/professionnels/media/22381 | Indexed as 2022–2025, updated February 15, 2023. No downloaded execution/authentication proof. |
| Historical agreement PDF | https://www.ramq.gouv.qc.ca/SiteCollectionDocuments/professionnels/manuels/260-pharmaciens/historique/Entente-AQPP-MSSS-2022-2025.pdf | Search text includes blank signature/date placeholders. Even a successful future download would require execution/publication characterization, not an assumption of signatures. |
| Historical tariff publication page | https://www.ramq.gouv.qc.ca/fr/professionnels/media/24846 | Indexed as annex III 2022–2025 dated September 25, 2023; not current 2026 tariff proof. Actual attachment URL was not recovered. |
| RAMQ manual PDF | https://www.ramq.gouv.qc.ca/SiteCollectionDocuments/professionnels/manuels/260-pharmaciens/manuel-pharmaciens.pdf | Exact link also present in regional presentation references. Need dated original plus later updates. |
| RAMQ technical implementation bulletin | https://www.ramq.gouv.qc.ca/SiteCollectionDocuments/professionnels/infolettres/2022/info266-22.pdf | Search index describes interactive-pharmacy implementation February 15, 2023 and historical tariff table. Not downloaded. |
| RAMQ owner implementation bulletin | https://www.ramq.gouv.qc.ca/SiteCollectionDocuments/professionnels/infolettres/2023/info336-22.pdf | Search index identifies January 31, 2023 bulletin to owner pharmacists. Historical renewal instructions, not the 2026 renewal. Not downloaded. |
| AQPP resource page | https://www.monpharmacien.ca/espace-pharmaciens/outils/ententes-facturation/entente-avec-le-msss/ | CloudFront 403. Cannot determine from this response alone whether member authentication, CDN policy or another restriction caused refusal. No login attempted. |
| AQPP historical PDF on S3 | https://aqpp-monpharmacien-production.s3.ca-central-1.amazonaws.com/app/uploads/2022/11/24143314/Entente-AQPP-MSSS-2022-2025.pdf | AmazonS3 403 `application/xml`; exact URL corroborated in downloaded regional PDF. Do not equate this with Cloudflare or assume it is publicly downloadable today. |

Additional discovered third-party mirror https://reclamacie.com/Entente-2022-2025.pdf returned HTTP 403; no file acquired. It would remain an unauthenticated mirror unless compared to an official original, not proof of execution or currency.

### Host versus tool observations

- Host Python anonymous GET returned Cloudflare 403 for all seven RAMQ targets; timestamps and headers are recorded individually. Previous documentation's historical PDF 404 was not reproduced on this host pass; status is route/time-specific.
- `webfetch` independently returned 403 for RAMQ media/22381 and info266-22.pdf. No raw file was obtained through that tool.
- Code Mode `fetch` returned 403 for media/24846 and **404** for info336-22.pdf, while the host GET of that same bulletin returned 403. This is an observed difference, not evidence that a bulletin was downloaded or that it does not exist.
- `websearch` returned indexed text for RAMQ pages/PDFs, including historical tariff material. Index visibility is **not** a successful live GET, verified original, complete document or hashable official payload. Do not report RAMQ as universally inaccessible to every tool, or search text as acquired official bytes.
- Nested Research delegation was unavailable (subagent depth limit); no second research agent ran.

## Renewal and amendment gaps

Targeted searches for official AQPP 2025–2030 PDFs, 2026 tariff/renewal instructions and letters did not return an acquirable signed renewal or complete amendment inventory. June 2026 principle/ratification announcements remain the prior report's documentary context, not executed terms. No press release was acquired or relabelled as an agreement in this pass.

The RAMQ manual search listing mentions letters 10, 11 and 12 in its previous-version context. This is not a verified current amendment inventory. Obtain each applicable letter and establish its exact parent agreement, signature/publication status and service-date effect. A.P.E.S. 2026–2028 employment agreements appeared in search; excluded because hospital pharmacist employment terms are not AQPP community-owner reimbursement terms. Likewise RAMQ media/29066 (optometrist renewal) is not relevant evidence.

## Bounded next step — not performed

1. Operator with normal permitted official-site access opens the RAMQ manual and AQPP agreement resource page, records final page URLs and timestamp, then downloads only the executed/authenticated 2025–2030 agreement, annexes II/III, applicable signed letters/amendments and corresponding dated RAMQ implementation instructions. No credential sharing, scraping authenticated content without authorization or inferred attachment URLs.
2. Preserve each untouched original, referring official page/attachment URL, UTC download timestamp and available response metadata; compute SHA-256. Distinguish signed originals from administrative/consolidated copies and explain any missing signature page. Reconcile the older RAMQ listing with the announced renewal before making current-term claims.
3. Candidate first staging package: **one primary clause and its directly governing RAMQ instruction**, using selected pages within existing conversion limits. Run existing raw/extracted privacy checks and source-rights review; do not upload this development report, manifest or regional training deck as clinical proof. The Gazette PDF may be considered separately as legal commencement evidence only after deduplication and review.
4. Stage private WM only if those checks pass. Keep source, clinical and privacy approvals pending for a named qualified human; exact-payload approval remains required before any SWM promotion. Service-date legal authority, payment eligibility, submission and adjudication stay separate.

## Verification

Both saved PDFs passed `%PDF` magic, on-disk byte-count and SHA-256 rechecks and `pdfinfo`; limited local text inspection confirmed the Gazette commencement and regional link locations. No intake/conversion pipeline, privacy scanner, staging, live retrieval or billing acceptance was run. `npm test` / `npm run check` were not run for this source/documentation-only subtask; no code changed. Parent should update the canonical handoff with **acquisition still blocked**, rather than claim completion.
