# Blocked OPQ guides: bounded private inspection

Inspected 2026-10-30. Engineering/source-acquisition checkpoint only. No clinical, privacy or reuse-rights approval; no promotion or SWM write. No patient text or matched identifier values are reproduced here.

## Originals and provenance

All five exact public HTTPS URLs downloaded successfully with redirects refused, 30-second request timeout, streamed **8 MiB** maximum and PDF signature validation. Originals are private `data/opq-excerpts/<id>-<SHA256>.pdf`; adjacent `.pdf.json` records retain URL, original SHA-256, acquisition time, byte count and PDF page count. Directory mode is 0700; originals and JSON records are 0600. Never copy this folder to public assets or source intake.

| ID | Original OPQ URL | Bytes / PDF pages | Original SHA-256 |
|---|---|---|---|
| `exercise` | https://www.opq.org/wp-content/uploads/2020/12/Guide_exercice_nouv_act_fev_2022.pdf | 3,371,687 / 27 | `24005958c103c2fe7d82c6a9fa7ad30c08d4608e08cf274778ccecc9e28481ed` |
| `prescription` | https://www.opq.org/wp-content/uploads/2026/10/Guide_prescription_ph_avant_9_dec.pdf | 373,071 / 28 | `a14811157a3422e4f5d124e19e3204719f8f10014ec45793fdd3bad063449e58` |
| `delegation` | https://www.opq.org/wp-content/uploads/2022/08/Guide_delegation_VF.pdf | 916,661 / 34 | `69fad9fbfed4dcf179184fef3ccf99080761f6c65f866437b753e38c3c67b879` |
| `substitution` | https://www.opq.org/wp-content/uploads/2021/08/Guide_substitution_OPQ_VF_modifs_nov_2022.pdf | 147,628 / 14 | `fcb35b5833ff5748bdcf5ab9c7364305e39c8e77ee80875208c05ca1b93a1887` |
| `activities` | https://www.opq.org/wp-content/uploads/2026/10/Guide_act_prof_ph_avant_9_dec.pdf | 1,007,065 / 40 | `b2ee4e2be3a8645abaae8f85bfc45b3a5ba3356955d1d554c5b6d11698da6de8` |

## Findings without matched text

Page numbers below are **original PDF pages, 1-based**, not verified printed pagination. Category names describe heuristic matches, not a conclusion that actual patient records exist or that examples are safe to publish.

- `exercise`: PDF pages **17 and 24** match `capitalized_patient_name`. Other text-layer pages did not trigger this diagnostic scan. These pages remain blocked, with no redaction or exemption.
- `prescription`: PDF page **24** matches `labelled_patient_name`. It remains blocked.
- `delegation`: pages **4 and 34** have no extracted text. On a 34-page input these trigger the existing whole-document ten-page OCR cap. Other text-layer pages did not trigger the diagnostic screen. Blank text does not establish whether a page is intentionally blank or image-only.
- `substitution`: page **14** has no extracted text, triggering the cap on this 14-page input. Pages **4, 8 and 11** additionally match `capitalized_patient_name`; the earlier OCR failure can mask later privacy refusals.
- `activities`: no blank text-layer pages in the downloaded 40-page version; page **35** matches `capitalized_patient_name`. Treat this as an additional current-version privacy blocker, not an OCR-cap document.
- PDF metadata and labelled raw-byte screening found no additional blocker on the acquired versions. This is heuristic screening, not confidentiality certification.

Diagnostic scans emitted page numbers/categories/blank status only; they did not save full extracted documents or print matches. Source dates and the phrase `avant_9_dec` in filenames are not converted into an effective date or proof of current authority.

## Small manual selected-page workflow

`scripts/opq-excerpts.mjs` reuses existing `ingest`, `INTAKE_PHI`, the diagnostic-only `phiCategories` helper, and the form-feed pagination pattern used by the agreement staging script. No generic selected-page mechanism was available: that agreement wrapper is hardcoded to its own hash, page count, source URN and five-page batches. Intake and collector are unchanged.

```sh
# Default: download/inspect and validate selected text-layer excerpts; no WM writes.
node scripts/opq-excerpts.mjs --source exercise --pages 16,17,18,24,25
node scripts/opq-excerpts.mjs --source prescription --pages 23,24,25
node scripts/opq-excerpts.mjs --source delegation --pages 3,4,5

# Optional operator action only: selected pages into private unreviewed WM.
node --env-file=.env scripts/opq-excerpts.mjs --source exercise --pages 16,18,25 --stage
```

Each run accepts **1–10 distinct explicitly selected PDF pages**. Conversion is page-specific, 30 seconds and 1 MiB output per process; input to intake is capped at 256 KiB per selected page. Blank pages remain blocked for OCR/manual inspection; **this tool does not OCR** or claim image-content completeness. It does not process the rest of the document for intake. PDF metadata/raw labelled-field blockers hold every selected page; text-layer privacy blockers hold the affected page and continue later selections. Errors use fixed non-source-bearing reasons; no subprocess diagnostic, match or patient text is returned. A report with any blocked page exits nonzero, even when later pages validate.

Every selected page retains the source URL, original PDF hash, original PDF page and `#page=N` citation in its quote. Form-feed padding preserves intake's actual `pageNumber` and citation. Intake's `sourceHash` hashes the excerpt input, **not the original PDF**. Reports retain both original provenance and excerpt version/hash. Retry/idempotence is delegated to existing intake receipts, not an independent promotion path. Reports under `data/opq-excerpts/*-last-run.json` describe only the last explicit selection, not all pages or coverage.

No successful privacy screen grants reuse rights. Human review must assess rights, exact quotations, historical/current applicability and clinical accuracy separately. This tool neither creates clinical candidates nor approves, shares or promotes anything; `--stage` can only call existing private-WM intake.

## Verification and next action

- `node --test test/opq-excerpts.test.mjs`: **4/4 passed**. Synthetic tests cover original page/hash/URI preservation, real-intake PHI refusal, page-local continuation, diagnostic non-disclosure, selection/provenance bounds and rejection of nonprivate receipts.
- Live default dry runs: `exercise` pages 16/18/25 validated; 17/24 privacy-blocked. `prescription` pages 23/25 validated; 24 privacy-blocked. `delegation` pages 3/5 validated; 4 remained blocked. Each report retained original hashes and page numbers. No `--stage` execution in this inspection.
- `npm test`: **210/210 passed** at this concurrent workspace checkpoint; includes other-session additions. `npm run check` passed. New script also parsed during the targeted tests; package check's explicit file list has not been expanded here because it is outside assigned ownership.
- Parent follow-up: prescription pages 23/25 and delegation pages 3/5 successfully staged in private WM. Explicit prescription replay reports `idempotent:true` for both pages. Curator produced two proposed candidates from prescription page 23 and an unsigned v3 review package was prepared. No source/privacy/clinical approval or promotion; live nonempty SWM retrieval remains untested. No service restart or deployment required.

Next: operator selects a small source-relevant page set for optional private staging, then qualified human reviewers inspect exact payload, original images, restrictions and date applicability. Keep blocked pages held; do not override the shared privacy guard or infer full-document coverage from selected pages.
