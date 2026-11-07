# Continuing-education PDFs: private intake and human review

Use the existing intake, not a second course parser. A formation PDF is **secondary educational material**, not automatically an official guideline, permission to practise, signed agreement, or approved billing rule. Repeated uploads create review work, not automatic clinical approval.

## Where to drop each document

- **Manual:** open `https://aipharmagent.com/writer`, authenticate as owner, choose the original PDF, and confirm the privacy attestation only after checking the entire document. File uploads accept up to **50 MiB**; pasted text and fetched URLs retain an **8 MiB** limit. Nginx's checked-in `/writer-api/` limit is `50m`; the deployed proxy must match. The writer does not expose a source-URL field; use CLI when an exact source identifier must be supplied.
- **Scheduled vault intake:** put eligible files directly in **`/home/miniclaw/Documents/notebot/AI PharmAgent/`**. Only that approved folder's direct children are scanned. No personal-vault traversal, subfolder recursion, hidden files, README files, or symlinks. The checked-in timer runs approximately every six hours with jitter; this is not an immediate filesystem watcher. Check the run report for failures or truncation.
- **Operator staging:** repository **`clippings/` is not automatically scanned** by `vault.mjs` or the scheduled ingest service. A PDF left there requires explicit manual intake. Do not broaden scanning to the entire vault or repository.

`scripts/vault.mjs` accepts PDFs and supported binary images up to **50 MiB**, using intake's shared file limit. Text files (`.md`, `.txt`, `.html`, `.csv`) remain limited to **8 MiB**, including when supplied as files. Reads stay bounded if a file grows during intake. A successful copy does not mean successful ingestion; check the run report. A private persisted attempt cursor rotates failed files behind later eligible files without increasing the per-run budget. Rotation is limited to the first1000 scanned directory entries; keep this dedicated folder bounded and investigate truncation. Corrupt/symlink cursor state fails closed, and dry runs do not update it.

For a rights-cleared, privacy-checked local document, preserve the source identifier explicitly:

```sh
node --env-file=.env scripts/intake.mjs --file '/path/to/course.pdf' --slug course-name --source 'urn:aipharmagent:course:provider-title-version' --dry-run
node --env-file=.env scripts/intake.mjs --file '/path/to/course.pdf' --slug course-name --source 'urn:aipharmagent:course:provider-title-version'
```

Use the exact verified HTTPS original when available, otherwise an opaque stable URN, never an invented official URL. A successful dry run validates extraction/privacy checks but writes no draft; the second command writes private working memory, not shared clinical evidence. A source identifier is provenance, not evidence of authority.

## Before submitting: rights and privacy

1. Check the licence, audience restriction and permission to retain/process the document. Access through a course subscription does not imply permission to reproduce, redistribute, send to a model, or publish quotations. Where permission is unclear, hold the document outside intake until resolved. Keep restricted originals and extracts out of public site deployment and shared knowledge.
2. Inspect examples, images, notes, appendices and metadata for patient-like information. A purportedly fictional case may still include a name, birth date, identifier or screenshot that triggers screening. **Hold it for human privacy/rights review; do not automatically scrub or weaken screening to force acceptance.** Intake rejects suspicious sources rather than manufacturing a sanitized copy. If an authorized human makes a genuinely de-identified derivative, retain its separate provenance and explicitly review it before resubmitting.
3. Record provider/author, visible title, version, original course/publication date, acquisition date, restrictions and source identifier in a private source inventory. Keep unknowns explicit. The current generic intake does not populate a course-specific authority/rights/date schema automatically.

The existing AQPP example illustrates these boundaries: [AQPP–MSSS analysis](aqpp-msss-2025-analysis.md). `clippings/entente aqpp-MSSS 2025.pdf` is a restricted secondary slide deck, not the signed agreement. Its visible content date is October 1, 2026 despite the filename's “2025” and stale PDF metadata. Patient-like teaching details are not a reason to bypass the PHI gate. The specific `urn:aipharmagent:aqpp-msss-2025:` provenance is blocked from promotion pending primary-source corroboration and reuse-rights review; **that special-case guard is not a general licence/secondary-source detector for every future course**.

## Extraction, dates and citations

- The existing PDF path uses `pdftotext`/`pdfinfo`, with French/English OCR for pages without extracted text. A PDF needing OCR with more than ten total pages is refused. Extraction is bounded to 16 MiB output and each converter invocation has a 30-second timeout. The 50 MiB upload ceiling does not guarantee conversion success.
- A page with some extractable text can still hide image-only tables or diagrams. Inspect clinically relevant visuals manually. OCR is unverified transcription, especially for amounts, units, footnotes and table alignment.
- Preserve exact quotations, original **PDF page numbers**, segment numbers and `source#page=N` citations. Record printed slide/page numbers separately when different. If an authorized derivative is split for OCR, retain its mapping to original PDF pages; never cite the split file's page number as the original page silently.
- Keep the source's original publication/course date and version separate from acquisition time and each claim's **effective date/end date**. A course date, filename, PDF creation date or upload time does not establish legal force or current clinical validity. A deck can discuss several future effective dates; preserve each condition and exception.
- A newly uploaded version does **not** automatically supersede an older course, rule or approved claim. A qualified human compares versions against current primary sources, records what is superseded and from when, and explicitly retires/replaces affected evidence. Do not delete the old provenance or carry an old approval receipt forward.

## From draft to evidence

Intake creates `pharm:SourceDraft` segments with `reviewStatus: "draft"` and `needsHumanReview: true`, preserves raw bytes/source hash, and does not share them. Repeating the same intake is idempotent; changed bytes produce a new version, not an approval or automatic supersession. Collector/vault checkpoints now retain the intake slug and verify the current staged draft against its completed private receipt before reporting unchanged. Legacy hash-only entries pass through guarded intake once. Missing or altered drafts/receipts report failure instead of being silently repaired or treated as fresh success.

Use the existing review queue and [review-package workflow](review.md). A human must verify each clinical/billing claim against appropriate current primary evidence, jurisdiction, dates, exclusions, privacy and reuse rights. Retain the training source's secondary role; do not relabel it primary because it quotes an official body. Attach independently verified primary quotations and page/section citations where authoritative conclusions are needed.

`curate.mjs` requires explicit entity review plus a payload-bound human receipt, including `noPhi: true`. Neither a course marker, source URL, hash, successful extraction nor model output supplies these attestations. Passing this technical gate does not itself establish authority or reuse rights. Keep review packages private; share only separately authorized, rights-cleared evidence, never the whole course by default.

## Minimal maintenance follow-ups

1. Check the deployed Nginx configuration rather than assuming the checked-in `50m` is live.
2. Use a small private source inventory for course role, rights, original dates and human supersession decisions. Do not add a watcher, duplicate parser or automatic authority promotion to solve a documentation/review problem.
