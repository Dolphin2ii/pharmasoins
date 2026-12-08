# Backend, collection and safety review — 2026-10-30

## Scope and changes

- Official discovery expanded to 12 base seeds (normally 14 adaptive targets): OPQ practice documentation and continuing education, Pharmacy Act, Professional Code, ethics, record keeping, professional activities, and RAMQ manual alongside existing INESSS/RAMQ/PL 67 discovery.
- Direct source mode uses the same bounded download, original URL provenance, private staging, privacy guard, retry rotation and content hashing as discovered documents. Catalog matching includes mode; curator output cannot invent hosts or executable code.
- HTML intake and collector share removal of non-evidence blocks, including unclosed scripts/styles/title/textarea/noscript and comments. This is extraction hygiene, not a guarantee against prompt injection. Curator inputs remain untrusted.
- Promotion now requires explicit reviewed entity flags, source quotation, accepted source identifiers and full-payload PHI screening, including common encoded identifiers. Named source, clinical and privacy approvals stay bound to the exact payload hash. Regex screening cannot prove absence of patient information.
- The reference-only billing checklist covers 13 evidence questions. It does not decide whether an act can be billed, authenticate caller-supplied review metadata, inspect patient encounters or establish submission/payment. See `claimability.md`.
- Public status only reports bounded aggregate fields; missing or corrupt optional reports degrade status rather than expose internal errors. Website distinguishes source eligibility from actual claim submission/payment.

## First live expanded cycle

The bounded foundation cycle discovered 108 candidate URLs and fetched 18 pages/documents. Seven new INESSS document versions entered private WM, including adult/pediatric cellulitis and respiratory guidance. These are unreviewed source drafts, not current clinical recommendations.

The curator extracted three proposed claims from one previously staged secondary training page; another page produced zero candidates. One unsigned review package was prepared. No approved packages were ready and **zero promotions occurred**. All 31 coverage requirements remained unfilled by reviewed evidence.

The collector reported HTTP 403 from RAMQ indexes/manual and attempted LegisQuebec pages. Partial success is reported as a degraded cycle, not silently counted as full success. Legal acquisition and executed agreement/tariff verification remain open.

## Focused legal/OPQ collection

A second bounded pass used only the validated OPQ/LegisQuebec subset of adaptive targets. It discovered 16 URLs and staged five source versions privately: OPQ October 2026 professional-activities PDF, PL 67 required-training page, continuing-education supporting-documents page, calendar and declaration aide-mémoire. Thus these two passes staged **12 new source versions** in total, without sharing.

The Professional Code returned HTTP 403. Two OPQ guides exceeded the existing ten-page OCR cap, and two guides triggered privacy screening. These refusals remain intact: inspect page-level material and teaching examples before any selected extraction; do not add an official-source privacy exemption. Successful intake of a training index does not mean its authenticated course content was collected.

## Review findings and follow-up

1. Fixed prepared candidate `recommendation`/reader `claim` mismatch; preparation now emits both and a connected triples/retrieval regression covers the path. Versioned v3 output preserves old packages/human edits; regenerated the live cycle's unsigned package separately without migrating approvals.
2. Restricted promotion to reader-supported `ClinicalCandidate` entities with required bounded claim/topic/quotation metadata. Updated only synthetic fixtures and bound test hashes.
3. Shared calendar validation rejects impossible promotion dates; valid future commencement remains permitted metadata and labelled future by readers.
4. Hidden HTML blocks now excluded by a shared extraction helper and regression tests.
5. Second review confirmed the suggested retry-starvation issue was already addressed: attempt timestamps are written before sharing, never-attempted drops sort first, and the limit-one regression passes. No redundant retry machinery added.
6. Second review found a failed index overwrote successful source status. Status now preserves prior ingestion and separately retains the latest attempt time; a regression covers this case.
7. Second review identified template/iframe hidden text and plain-text comparison loss. Extraction now removes these blocks and only strips tag-shaped markup, preserving `dose < 5 mg and title > 2`.

## Final checks

- Full automated suite: **194/194 passed**; syntax checks passed, including new billing and HTML modules.
- Dry-run curation: empty share list; no live promotion performed.
- Pharmacy service restarted and active. Only public pharmacy HTML/CSS/JS deployed; no marketing service changes.
- Live desktop (1440 px) and mobile (390 px): 42 official-document counter, 31/31 evidence requirements unresolved, degraded cycle 1/6, no horizontal overflow or JavaScript errors.
- Dedicated vault binary limits aligned to 50 MiB, text/HTML retained at 8 MiB; sparse-file/mock tests preserve bounded reads and symlink guards. Actual 50 MiB conversion was not exercised.

## Remaining boundaries

No patient record ingestion, automatic clinical approvals, chain registration, billing connector or personal-vault scanning was added. Patient-like teaching examples must be held, not silently scrubbed. Rights and primary-source corroboration remain human responsibilities; a public URL does not establish redistribution rights.

The writer password still requires operator rotation before wider exposure. There is still no qualified-pharmacist-approved shared clinical foundation. Source freshness and larger intake limits do not establish clinical readiness.
