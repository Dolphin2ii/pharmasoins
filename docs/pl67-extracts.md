# PL67 selected legal extracts

Run:

```sh
node --env-file=.env scripts/extract-pl67.mjs --dry-run
node --env-file=.env scripts/extract-pl67.mjs
node --test test/extract-pl67.test.mjs
```

Dry-run fetches bounded originals and saves private snapshots, then runs normal intake validation without writing working memory. Each original is capped at 8 MiB; redirects are rejected. Conversion uses `pdftotext -layout -enc UTF-8`, retains page form feeds, and performs no OCR. Blank unselected final pages are not submitted to intake. Selection fails closed on missing or ambiguous printed labels, decree headings, statute sections 51/87, or decree commencement sections.

Only the S1/S2 URLs in `pl67-sources.json` are fetched. Directory `data/legal-sources` has mode 0700; hash-addressed original PDFs have mode 0600. Original bytes are never staged as extracted text. Each selected page carries the original URL, original PDF SHA256, 1-based original PDF page index, printed page, extraction method, and explicit original `#page=` citation in its preamble. Intake `sourceHash` hashes the selected text, **not** the original PDF; original SHA256 remains in each page preamble and the extraction report. Intake's generated `pageNumber`/`citation` use extract sequence; use the explicit original page mapping in `sourceQuote` for original-PDF citations.

## Verified selection, 2026-10-29

| Extract | Printed pages | Original PDF pages (1-based) | WM triples |
| --- | --- | --- | --- |
| Law | 16–18, 24–25 | 16–18, 24–25 | 65 |
| Décret 1340-2026 | 5398–5401 | 22–25 | 52 |
| Décret 1341-2026 | 5402–5404 | 26–28 | 39 |

Law page 16 is included because it begins `LOI SUR LA PHARMACIE`; pages 17–18 include section 51 and page 25 includes section 87. Page 24 supplies adjacent transitional provisions. Whole selected pages are retained without silent redaction.

The manifest's broad Gazette reference ends at 5405, but **printed page 5405 starts Décret 1342-2026**, not 1341. It is deliberately excluded. Décret 1341's section 8 is on printed page 5404. No other scripts or manifest were changed.

Original hashes:

- S1 (441,988 bytes): `100a88a776e41ec3472f1b4dbe1be6600b7bb51c9919dc63289e389f57f19f0e`
- S2 (3,232,323 bytes): `8e6c0c91184af742f87d0eedf6b3a7f1b1c1f4c49ce23640554da0d388653a18`

All three actual extracts passed the unchanged full intake PHI guard and were written to private working memory (`shared: false`). No matched PHI category was observed. Local execution evidence is in `data/legal-sources/extract.receipt.json`, with individual intake receipts under the corresponding `inbox/pl67-*-extr*` directories.

If a later snapshot is rejected, diagnostics name the matched category only; they do not emit the matching text, automatically redact it, or weaken the shared guard. Public statutory text receives no exception. The diagnostic patterns only classify rejection; intake remains authoritative.

These are unreviewed source drafts, not clinical approvals, publication, billing eligibility, or activation of future authority. Human legal/clinical/privacy review remains mandatory. The scheduled regulations must not be represented as currently effective merely because their extracts were staged.
