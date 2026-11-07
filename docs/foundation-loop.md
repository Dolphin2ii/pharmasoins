# Coverage-driven foundation loop

The six-hour intake service runs a bounded feedback loop, not just a fixed scraper. `scripts/publish-eligible.mjs` checks eligibility after preparation in the foundation loop; the hourly curator independently scans a fair bounded publication backlog even if extraction fails. Connected tests and one manual live publication/readback passed on 2026-11-02; the first unattended publication cycle remains unobserved.

1. **Inventory:** inspect the 31 evidence requirements, private draft/proposal backlog, collector successes/errors, and publication receipts. Only hash-matching, eligibility-validated published evidence counts as source-backed coverage; track exact-payload human verification separately, never infer it from coverage.
2. **Curator discovery review:** the distinct tool-denied AI PharmAgent curator receives aggregate gaps, source failures, backlog count and trusted catalog IDs. It may prioritize at most six supported source/requirement pairs. It cannot supply executable URLs, regexes, code, permissions or clinical approvals. One 45-second attempt; invalid output falls back to deterministic gap rotation.
3. **Update collection targets:** atomically write `data/discovery/targets.json`. Existing trusted seeds, including blocked RAMQ indexes, remain. Unknown gaps rotate fairly as collection runs advance. OPQ guide/statement indexes augment INESSS and RAMQ discovery.
4. **Scrape and stage:** bounded static-anchor discovery on official HTTPS hosts, no redirects, existing download/PHI/conversion limits and content-version idempotency. New sources go to private WM only. Failures remain retryable. Unchanged source bytes are skipped only after verifying the saved intake slug's current payload and completed private receipt; legacy hash-only state passes through guarded intake once. Local damage is a failure, not an unchanged success or automatic repair.
5. **Curate and prepare:** extract up to two documents, enforce exact quotations and page references, then prepare unsigned candidate packages for successful proposals. Preparation is neither publication nor human verification. Invalid extraction is not promoted. The curator prioritizes explicit emergency/referral criteria and exclusions within its unchanged 20-candidate cap, and must flag safety sections that cannot be reliably extracted; exact quotations alone do not prove complete clinical coverage.
6. **Publish eligible material:** deterministic structure, exact source support, complete provenance, privacy/reuse and duplicate/version checks must all pass; a citation alone is insufficient. No prepublication human clinical approval is required. Unsupported, unresolved or blocked packages stay private. Every automatically published payload carries `automatically curated; not human verified`; no model or queue may fabricate human attestations. Isolate failures and retain bounded fair retries.
7. **Refresh inventory:** record remaining gaps and source needs after processing. Missing evidence remains unknown; source-backed coverage is not clinical certification.

## Schedule and verification

Installed units: `aipharmagent-ingest.timer` and `aipharmagent-ingest.service`; checked-in copies live in `deploy/`. The timer starts ten minutes after boot, then about six hours after the previous run finishes, with up to five minutes of jitter. This is an interval schedule, not fixed wall-clock times. A degraded run does not disable the timer. The installed service allows two hours: bounded foundation stages total up to 54 minutes, with headroom for prior input stages. Regression tests check that the unit budget exceeds the stage sum plus 30 minutes.

```sh
systemctl is-enabled aipharmagent-ingest.timer
systemctl is-active aipharmagent-ingest.timer
systemctl list-timers aipharmagent-ingest.timer --no-pager
systemctl show aipharmagent-ingest.service -p Result -p ExecMainStatus
journalctl -u aipharmagent-ingest.service -n 60 --no-pager
```

Inspect journals privately; do not publish raw source text or credentials. `data/discovery/last-loop.json` distinguishes curator-selected priorities, deterministic fallback, collection failures and successful WM intake. `/status` exposes only aggregate readiness/freshness. No arbitrary browsing agent is scheduled: the existing curator-guided collector is the bounded implementation. HTTP 403, dynamic/authenticated material and unsupported indexes remain explicit acquisition tasks, not justification to bypass access/privacy limits.

## Dedicated backlog curation

The six-hour source cycle is not the only curation cadence. The dedicated `aipharmagent-curator.timer` runs a bounded backlog job one minute after its previous completion (initial boot delay one minute). This is continuous bounded processing, not four documents per hour; it also means recurring model usage while the queue has work. Each batch still has the same four-new-document limit, correction/time budgets and shared ingestion lock. It attempts at most four new documents, reuses validated existing proposals and prepares unsigned review packages. It never fabricates human approval or downloads sources. After preparation it runs `publish-eligible.mjs --batch --max=4` independently of extraction success, allowing existing rights-eligible packages to progress. Fresh eligible source folders are attempted first, then least recently attempted; reused assets, expected blocks and failures are counted separately. Missing rights/support remain blocked. Its 40-minute service budget exceeds four documents × two 120-second model attempts (16 minutes), plus four 120-second rights-resolution attempts, four 120-second publication attempts and preparation/startup headroom. It uses the same `/run/lock/aipharmagent-foundation.lock` as ingestion so scheduled jobs cannot overlap; a busy lock skips that run and the timer retries at the next interval. Inspect `data/discovery/last-curator-loop.json` and the service result for actual outcomes; each completed cycle now includes a fresh local receipt-backed backlog inventory, separate from publication counts. Inventory failure is explicit and does not erase successful publication accounting. A configured timer is not proof a batch succeeded.

## Operations

```sh
node --env-file=.env scripts/foundation-loop.mjs --dry-run
node --env-file=.env scripts/foundation-loop.mjs
node --env-file=.env scripts/discovery-feedback.mjs --dry-run
# Legacy optional human-reviewed publication gate:
node --env-file=.env scripts/promote-approved.mjs --dry-run
```

Private operational files:
- `data/discovery/targets.json`: executable collector configuration, drawn only from code-owned catalog.
- `data/discovery/report.json`: coverage inventory, rotating priorities, failures, backlog and audit decisions.
- `data/discovery/last-loop.json`: complete stage results including curator decision/fallback and promotion report.
- `inbox/publication-cursor.json`: private atomic least-recently-attempted automatic backlog ordering (bounded 1,000-entry scan).
- `inbox/<slug>/promotion.attempt.json`: legacy fair promotion ordering.
- `inbox/<slug>/promotion.receipt.json`: successfully completed, hash-bound promotion.

The loop lock prevents overlapping loop invocations. A killed process can leave a lock; verify its PID is no longer running before removing it. Independent vault and legal-source extraction run before the loop in the scheduled service. A failing collection stage does not itself prevent curation of existing drafts or publication of independently eligible packages; unresolved source/support failures must not be bypassed.

## Boundaries

This is adaptive selection within a reviewed official-source catalog, not arbitrary autonomous web crawling or scraper-code rewriting. New domains, new parser code and new official indexes require an operator change and tests. Clinical coverage, currency, applicability and billing eligibility are not inferred from document counts. A successful promotion receipt is a local completion record, not continuous remote-existence verification. Source retirement/retraction and replacement of previously approved evidence remain explicit human governance work; this loop does not automatically revoke older shared assets.

The first shared source-backed corpus may be published automatically once all connected eligibility safeguards and status labeling are implemented and tested. Genuine human verification remains separate and exact-payload-bound; verify platform VM semantics before using VM for it. A pharmacist verifies clinical applicability and patient-specific actions at use time. Patient-service launch still requires separate authorization.

## Backlog assessment versus blanket sharing

Every source should receive an automated disposition, not guaranteed publication. The continuous timer drains extraction work without the previous one-hour wait. Publication is still limited to demonstrated source support, provenance, privacy and reuse eligibility; the current deterministic rights resolver recognizes only the explicit OPQ partial-reproduction notice. Most existing INESSS/legal/secondary material therefore needs a source-specific permitted-reuse basis before it can grow SWM. Increasing model calls alone cannot resolve that missing input.

`node --env-file=.env scripts/curation-backlog.mjs` reports aggregate receipt-backed local intake dispositions without exposing source text. Counts may overlap (for example, a source can have a proposal and unresolved rights). It is not a remote-WM reconciliation or proof of publication eligibility; `publicationRecorded` is a local record, not current remote readback. Legacy WM entity types outside intake still require a separate integrity/provenance/reuse assessment. Do not silently equate all WM triples with publishable clinical claims.

## Remote reconciliation and automatic reuse resolution

`node --env-file=.env scripts/reconcile-wm.mjs` enumerates remote WM/SWM subjects in 200-subject keyset pages (10,000-subject bound), compares full WM payloads with receipt-backed local intake and original/re-written legacy seed identities, and emits aggregate dispositions only. `remoteSubjectsAssessed:true` means enumeration/comparison completed; `complete:false` can still indicate known local integrity blockers. This is not snapshot-isolated, rights approval or clinical certification. Legacy seed payload matches remain private pending eligibility; no graph writes occur.

Both scheduled loops now invoke `resolve-source-reuse.mjs SOURCE_SLUG --stage` after successful preparation. It can reacquire a recognized OPQ or INESSS HTTPS PDF original, require exact original hash/provenance, inspect actual page/copy permissions, scan at most ten pages for an exact permission notice, and preserve an immutable private PDF artifact without changing source/proposal bytes. Publication independently rehashes/reparses it; existing rights records are preserved and duplicate source versions cannot obtain fresh partial-reproduction budgets. Owner confirmed noncommercial project use on 2026-11-04. Exact original-contained INESSS attribution-only and noncommercial-plus-attribution grants are now supported, with attribution and a downstream noncommercial/no-relicensing warning retained. Unknown or incompatible conditions remain blocked; the owner declaration is not a blanket grant or legal certification. No official-host exemption or generic license assertion was added.
