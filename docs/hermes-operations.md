# Hermes cycle operations (aipharmagent)

Status: **ACTIVE on the pharmacy job `fbfcc5d9ef02`; it has actually run on its six-hour cron since
2026-11-16 and the 2026-11-19 00:00 America/Toronto cycle is the latest observed.** The job is
`enabled: true`, on `0 */6 * * *`, `no_agent: true`, `deliver: local`, script `aipharmagent_cycle.sh`;
`aipharmagent-ingest.timer` is disabled/inactive and the fallback unit gate is `off`, so exactly one
pharmacy schedule exists. Observed reality instead of a clean green: cycles exit 1 because of
long-standing unresolved hard conditions (`intake-ocr-cap`, one quarantined `checkpoint-missing`), so a
non-zero cycle is not proof that nothing was ingested — check `data/collector/last-run.json`,
`data/discovery/last-loop.json` and the actual WM assets. The 2026-11-19 00:00 cycle also exposed a
killed-stage document-reservation leak (fixed the same day; see §2 and
[foundation-loop.md](foundation-loop.md)). No gateway restart, no publication, no VM/chain call, no
new domain. The unrelated enabled job in the same shared profile was not touched (a separation attempt
was assessed and blocked; see §7). §7 of
[hermes-connector-ingestion.md](hermes-connector-ingestion.md) lists the review blockers and fixes.

## 1. One canonical schedule, two possible owners

| Piece | Path |
|---|---|
| Foundation orchestration (versioned) | `scripts/foundation-cycle.mjs` |
| Pharmacy job wrapper (installed and active) | `deploy/hermes/aipharmagent_cycle.sh` → `/root/.hermes/profiles/dkg-edge/scripts/aipharmagent_cycle.sh` |
| Ingestion boundary (all callers) | `scripts/hermes-ingest.mjs` → `ingestThroughGate` |
| Runtime conversion + guard | `scripts/hermes-convert.mjs`, `scripts/hermes-guard.mjs` |
| Bundle path (paused job, unchanged) | `scripts/hermes-run.mjs`, `scripts/hermes-bundles.mjs`, `scripts/hermes-collect.mjs` |
| Versioned unit | `deploy/aipharmagent-ingest.service` (identical to the live unit) |

`scripts/foundation-cycle.mjs` runs exactly the unit's four stages (`vault --limit=10`,
`extract-pl67`, `reclamacie-sources --stage --limit=9`, `foundation-loop`) under the same kernel locks,
so the timer and the job can never double-fetch: the second one exits non-zero instead of reporting a
false success. The wrapper loads `$REPO/.env`, defaults `AIPHARM_HERMES_CONVERT` to **`hermes`**
(explicit for the pharmacy job only) and execs the cycle; it prints only a machine summary. The live
systemd unit keeps the gate at `off`: it is now only the manual/fallback path, not a second schedule,
and a manual `systemctl start` there defers instead of converting.

Current state (**active**): job `fbfcc5d9ef02` is `enabled: true`,
`state: scheduled`, schedule `0 */6 * * *` America/Toronto, `no_agent: true`, `deliver: local`, script
`aipharmagent_cycle.sh`; the latest observed cycle was 2026-11-19 00:00 and ran in 7 minutes.
`aipharmagent-ingest.timer` is **disabled and inactive** and the fallback unit gate is `off`, so
exactly one schedule can convert.
Exactly one owner may be active:

| Option | Cutover |
|---|---|
| A. systemd stays canonical | Keep `aipharmagent-ingest.timer` as the only schedule; set the unit gate to `hermes`; leave the job paused. |
| **B. pharmacy job takes over (current)** | Job enabled on its original six-hour cron, timer disabled and stopped; the wrapper sets the gate to `hermes` for this job only. |

The gate-off default is retained in the unit because it is not scheduled and is the safe fallback:
starting it must not create a second converter owner. The independent reviewer accepted the repaired
deadline/reservation contracts and authorized resumption. The first scheduled ticks have since
happened (latest observed `2026-11-19 00:00` America/Toronto); that cycle also exposed a killed-stage
document-reservation leak, which was fixed the same day (see §2 and [foundation-loop.md](foundation-loop.md)).
A fully clean automatic cycle is still not claimed: cycles remain exit 1 on the long-standing hard
conditions above.

The previous two divergent wrappers (`/root/.hermes/profiles/dkg-edge/scripts/` and
`/root/.hermes/scripts/`) both parsed the legacy pipeline's last JSON block with a regex and treated
`no-summary` as success. That is removed from the supported path: the entrypoint writes its own
machine summary and never infers success from absence of output.

## 2. Run guard and outcomes

One OS `flock` (`<state>/run.lock`, kernel-released, file never unlinked) serialises runs. A
concurrent run writes an `overlap` summary, runs no stage and exits `3`; it is never reported as a
collection.

| Outcome | Meaning | Exit |
|---|---|---|
| `success` | at least one staged draft or one exact-readback publication | 0 |
| `zero-new` | stages ran, nothing new or publishable | 0 |
| `degraded` | partial failure (collector failed with progress, or a bundle failed) | 1 |
| `failed` | startup, collector or adapter failure without progress | 2 |
| `overlap` | another run holds the lock | 3 |

`shared` is only counted from a publisher result that reports an exact SWM readback
(`published`/`reused` with `shared: true`). A DKG HTTP acceptance is not sharing.

## 3. State files (`AIPHARM_HERMES_STATE`, default `data/automation/hermes/state`)

| File | Content |
|---|---|
| `last-run.json` | atomic, ≤ 16 KiB: `version`, `runId`, UTC `startedAt`/`finishedAt`, `durationMs`, `outcome`, `exitCode`, `stages[]`, `counts{discovered,staged,shared,skipped,excluded,failed}` |
| `status.json` | `lastSuccess` and `lastFailure` kept independently; a later success never erases the failure record |
| `last-failure.json` | bounded failure evidence (`stages`, redacted tail) |
| `last-error.log` | ≤ 4 KiB redacted tail (`Bearer …`, `token/key/secret = …`) |
| `bundles.json` | bundle identity ledger (`shared`/`excluded` terminal states, pruned to the newest 1000) |
| `run.lock`, `adapter.lock` | advisory lock files |

`counts` values are `null` when the stage did not produce them — never a fabricated `0`.
An interrupted atomic write (`.<name>.<hash>.tmp`) is ignored; an unreadable `status.json` fails the
run closed rather than overwriting incident evidence.

Failure delivery is local only. The Hermes `api_server` adapter error (“API server uses HTTP
request/response, not send()”) is a delivery boundary in Hermes, not something this entrypoint tries
to route around. No recipient or channel is invented.

## 4. Environment

| Variable | Default | Notes |
|---|---|---|
| `AIPHARM_HERMES_STATE` | `data/automation/hermes/state` | private run state |
| `AIPHARM_HERMES_BUNDLES` | `data/automation/hermes/bundles` | drop directory for bundle files |
| `AIPHARM_HERMES_COLLECTOR` | `node scripts/hermes-collect.mjs` | `off` or `none` skips scraping; a command naming the retired Python scrapers is refused |
| `AIPHARM_HERMES_COLLECTOR_TIMEOUT_MS` | 1800000 | whole-process-group bound |
| `AIPHARM_HERMES_MAX_BUNDLES` | 4 | per-run bundle cap |
| `AIPHARM_INBOX` | `inbox` | existing guarded intake/publisher inbox |
| `AIPHARM_HERMES_CONVERT` | `off` | Only `hermes` enables the runtime gate; **everything else, including unset and unknown values, defers new ingestion** — there is no legacy or unsandboxed mode |
| — (no variable) | — | The sandbox mount set is fixed: an empty `/root`, an empty install root with only `RUNTIME_ENTRIES` bound in, named `/etc` files and the job directory. It cannot be widened by environment |
| `AIPHARM_HERMES_INSTALL` | `/root/agent-blackbox` | mounted read-only; the venv python runs the profile |
| `AIPHARM_HERMES_PROFILE` | `dkg-edge` | profile name; the per-run sanitized copy reuses the name |
| `AIPHARM_HERMES_SOURCE_PROFILE` | `/root/.hermes/profiles/dkg-edge` | source of the model block and `plugins/dkg`; never modified |
| `AIPHARM_HERMES_TOOLSETS` | `file,memory` | keeps the connector tools **and** removes the shell |
| `AIPHARM_HERMES_CONVERT_TIMEOUT_MS` | 240000 | per Hermes invocation (150 s cut real 5-page PDF/HTML documents off at exactly the bound) |
| `AIPHARM_HERMES_CONVERT_TOTAL_MS` | 420000 | per document, across correction/connector retries |
| `AIPHARM_HERMES_MAX_PER_RUN` | 1 (unit and wrapper) | DOCUMENT conversions per **cycle**, shared by all four stage processes through `scripts/hermes-budget.mjs`. A slot is reserved atomically before any fetch/extract/model call, settled once (spent or released), never refunded after a model attempt; the remainder is deferred without fetching or touching fairness state |
| `AIPHARM_HERMES_CYCLE_DEADLINE_MS` | 3000000 (50 min) | absolute wall-clock budget self-enforced by `foundation-cycle.mjs`, capped at 55 min — strictly below the scheduler's 3600 s script kill; per-stage caps and per-attempt model time are clamped to what remains |
| `AIPHARM_HERMES_BUDGET` | `data/automation/hermes/state/budget.json` | cycle budget record; the launchers run `hermes-budget.mjs --begin` |

The collector stage is a plain bounded command. The supported command is the versioned collector,
and it is the default. Set `AIPHARM_HERMES_COLLECTOR=off` to run publication only. Do not point it
at the retired scraper:

```
AIPHARM_HERMES_COLLECTOR='node scripts/hermes-collect.mjs'
```

Optional arguments: repeated `--config <file>`, `--bundles`, `--state`, `--quarantine`, `--limit`,
`--max-pages`, `--max-bytes`, `--dry-run`. Do **not** wire the legacy collector
(`/root/aipharmagent/pipeline/cycle.py`, unversioned, `share_to_swm: true`): it writes and shares to
the graph itself, its robots parser is fail-open and its body read is unbounded, and it cannot emit
bundle v2.

## 4.1 Bounded source collector (`scripts/hermes-collect.mjs`)

It discovers the existing configured sources and writes `aipharmagent.hermes.bundle/2` drop files;
it never stages, shares, publishes, calls a model or touches a graph.

**Scope** — the union of the tracked configurations, read as-is (no new seeds, no new hosts):
`official-sources.json` (17) + `pl67-sources.json` (5) = 22 seeds, which covers all 19 code-owned
`CATALOG` ids including the two `opq-pl67-*` targets. `reclamacie-sources.json` stays out: its own
manifest declares `rightsStatus: unknown-human-source-rights-check-required` and it is fetched only
by `scripts/reclamacie-sources.mjs`.

| Scope group | Bundle-eligible | Status |
|---|---|---|
| INESSS PDF guides/reports, OPQ PDF documentation, OPQ PL 67 guide PDF | yes | supported (exact reuse grants exist per original) |
| Éditeur officiel PL 67 statute/gazette PDFs | yes (private) | bundled, never promoted: no recognized grant |
| INESSS publication HTML pages, OPQ statement/landing HTML pages | only with the exact existing grant in the page | HTML path implemented; unverified today |
| MSSS PIQ chapter/record HTML, RAMQ HTML pages, LégisQuébec consolidated HTML | bundled as HTML only where fetched | never promoted: no recognized grant for MSSS/RAMQ/Éditeur officiel; RAMQ still 403 here (Cloudflare Managed Challenge), LégisQuébec 200 since the shared acquisition identity was fixed on 2026-11-19 |
| Catalogue, challenge, login, error, empty or JavaScript-only shells | no | `catalogue-page` / `challenge-page` / `empty-document`, no bundle |
| Réclamacie toolbox PDFs | no | rights unknown, own dedicated script |
| RUSHGQ (`sqgeriatrie.org` / `rushgq.org`), INSPQ, APES, Santé Canada, PubMed | no | no canonical configuration; needs an explicit owner decision before any host is added |

**Bounds** — per run: `--limit` documents (10 default), `--max-pages` fetches (30), `--max-bytes`
(64 MiB), 200 PDF pages, 2 passages per document, 20 s per request, 8 MiB per response, content-type
allowlist, one robots decision per URL (fail-closed), redirects refused entirely (`redirect:
"error"`), URL allowlist re-checked by the shared `officialUrl` (no credentials, no non-443 port, no
query). Retries are cross-run: per-URL failure `{count, until, category, hard}`, 1 h doubling to a
7-day cap, a finite `Retry-After` honoured up to 7 days, counters saturating at 100.

**Acquisition identity** — every request to an allowlisted host sends one shared identity
(`scripts/official-http.mjs`): `Mozilla/5.0 (compatible; AI-PharmAgent/0.1; +https://aipharmagent.com;
open-source Quebec pharmacy evidence collector)`, an explicit `Accept`, and `Accept-Language:
fr-CA,fr`. LégisQuébec's CloudFront edge answers `403` to a bare product token but serves the same
public document to this compatible form, and it refuses any non-ASCII byte in the header (undici writes
header values as latin1, so `é` in `Québec` was enough to be blocked). The robots request sends the same
`User-Agent` plus `Accept: text/plain,*/*;q=0.8`, and its group matching still uses the product token
`ai-pharmagent`. This is identification, not a browser spoof or an access-control bypass: a host that
still refuses (RAMQ's Cloudflare Managed Challenge) is reported and backed off.

**Passages** — documents are classified by pathname: `.pdf` uses `pdftotext -q -enc UTF-8` (the same
default rendering intake stores); everything else is fetched only if served as `text/html` or
`application/xhtml+xml` and rendered with the shared `htmlText()` (`scripts/html-text.mjs`), the same
rendering intake and the resolver use. The renderer keeps headings, list items, rows and paragraphs
on separate lines and separates table cells with a tab, while removing script/style/title/textarea/
noscript/template/iframe/nav blocks and comments. A page whose `<title>`/opening text is a challenge,
whose prose is under 1 500 characters, or whose text is mostly link labels is refused as
`challenge-page`, `empty-document` or `catalogue-page` instead of being treated as evidence; a
JavaScript-only page therefore yields no bundle. Quotes are exact substrings of that rendering, each
wholly inside one 12 000-character intake segment, up to two per document, rights notices/disclaimers
skipped as non-evidence. A page with no extractable text yields no excerpt; extraction failures are
hard `extract-failed`, never invented text. Raw HTML is also screened for PHI, so hidden script/style
content cannot pass.

**Output** — one file per source URL, `hermes-<sha256(url)[:20]>.json`, atomic `0600` write and
rename into `AIPHARM_HERMES_BUNDLES`. Unchanged bytes write nothing; changed bytes replace the same
file, so the directory stays bounded while the adapter's raw-content hash still treats new bytes as
a new identity. The bundle carries only the v2 contract fields (`source.url`, `source.title`, exact
quotations with page numbers) and, for HTML only, `source.mediaType: "text/html"`; it asserts no
hash, rights or verification claim. Original identity, receipt binding, exact grant and eligibility
are established downstream by intake and `resolveSourceReuse` from freshly acquired bytes, so a
collector claim can never shortcut them.

**State** — `AIPHARM_HERMES_COLLECT_STATE` (default `data/automation/hermes/collect/state.json`),
`0700`/`0600`, atomic, 4 MiB read bound, per-URL content hash/page count/bundle name and failure
backoff. Corrupt, symlinked or oversized state fails closed and is never overwritten. One
`collect.lock` (`/usr/bin/flock`) serialises manual and scheduled invocations; `run.lock` still
serialises whole cycles. Quarantine is the existing `data/collector/quarantine.json`, loaded
fail-closed, and the collector holds its disposition lock for the run.

**Reporting** — one JSON object on stdout: `{version,status,discovered,bundles,unchanged,excluded,
deferred,failed,blocked,bytes,sources[],errors[]}` with `sources[]` carrying `id, mode, status,
reason, documents, bundles, excluded, failed`. `discovered` is the number of candidate document URLs
seen for the first time. Status is `completed`, `degraded` (acquisition/robots refusals, deferrals,
extraction limits) or `failed` (extraction/write errors); the CLI exits `1` only for `failed`.
No quotation, source text, credential or identifier is written to state or the summary.

**Deployment / rollback** — keep `AIPHARM_HERMES_COLLECTOR` unset until the paused-job decision is
taken. Rollback is unsetting the variable and removing the collector state/bundles; no graph state
is involved.

## 4.2 Ingestion boundary and the runtime gate (contained)

Every source-driven foundation caller uses one boundary — `scripts/hermes-ingest.mjs` →
`ingestThroughGate` — so no caller can quietly keep the previous path while another is gated:

```
fetch/read (unchanged bounds, robots, allowlist) → raw + text PHI screen
  → per-run sanitized profile + loopback guard (pinned graph/name/subject)
  → Hermes dkg-edge one-shot (bwrap, file,memory) → unsealed private aipharmagent record
  → exact passage + complete-record validation → intake (draft, receipt, checkpoint)
  → review-queue → rights → publish-eligible (the only SWM share path)
```

Callers: `collect.mjs`, `vault.mjs`, `extract-pl67.mjs`, `reclamacie-sources.mjs`. Each keeps its own
originals, privacy screen, provenance and checkpoint; the extracted text is reused by `intake`, so a
document is converted once. There is no legacy mode:

| Gate | Behaviour |
|---|---|
| `off` / unset | `HermesGateRefusal` (`hermes-containment-deferred`): nothing fetched, staged, attempted or backed off; no per-source state changes at all; report carries `hermes.deferred` + `degraded`; vault/Réclamacie/PL 67 return `deferred` before any read/acquire; dry runs still validate and stage nothing |
| `hermes` | convert + validate + store + intake; any refusal (`privacy-blocked`, `hermes-timeout`, `result-passage-not-exact`, `connector-*`, `document-too-large-for-model`, `sandbox-unavailable`, `source-changed`, `profile-*`) is fail-closed with 1 h backoff |
| budget | `AIPHARM_HERMES_MAX_PER_RUN` conversion attempts per **cycle**, shared by all four stage processes; the rest stays queued untouched (no fetch, no backoff) |
| idempotence | a complete record bound to the same source hash + prompt version is re-validated and reused (no model call); an incomplete/foreign record is refused, never overwritten |

Boundary, budgets and the record contract are in
[hermes-connector-ingestion.md](hermes-connector-ingestion.md) §2–§5.

Timing: 240 s per invocation, 420 s per document, and **one document per cycle across all four
stages** — inside the 15-minute collect stage and the unit's 2-hour cap, with the collector's own
fetch/intake time left as margin. Measured: the worst live conversion was 119 s (one HTML page); the
5-page PDF took 57 s and its 150 s predecessor failed, so ~50 % headroom remains per invocation.
Throughput is therefore at most **one newly converted document per six-hour cycle**; the rest stays
queued untried (no backoff, no fairness slot). A process-group kill test proves no orphan survives a timeout; the
budget test proves four independent stage processes can spend only one attempt, that a fresh cycle
resets the record, and that a stale, missing, corrupt or contended record defers instead of converting.

## 5. Bundle contract and the guarded chain

Bundle files (the paused job's path) are unchanged by this work; they still use the contract below.
The runtime gate above is **not** applied on that path: do not resume `fbfcc5d9ef02` without wiring
the same conversion/guard step into `scripts/hermes-bundles.mjs` first.

Input files are `*.json` in `AIPHARM_HERMES_BUNDLES`:

```json
{
  "schema": "aipharmagent.hermes.bundle/2",
  "contextGraphId": "aipharmagent",
  "source": { "url": "https://www.opq.org/example.pdf", "title": "…" },
  "passages": [ { "quote": "exact excerpt", "pageNumber": 3 } ]
}
```

`source.mediaType` is optional and additive: absent means `application/pdf`; `text/html` is accepted
for a non-`.pdf` URL with exactly one page. Any other value, or a media type contradicting the URL,
is excluded as `invalid-bundle`. Existing PDF bundles and older PDF-only consumers are unchanged.

Per bundle, in order:

1. size/shape/URL/passage bounds; the legacy `{assetName, quads[]}` shape is recognised and excluded;
2. `INTAKE_PHI` on title and quotations → `privacy-excluded`, nothing staged;
3. fail-closed robots (network error, 5xx, 401/403, oversized or HTML body → refusal);
4. raw-content hash is the bundle identity; terminal ledger entries are skipped without work;
5. `intake.ingest` → private WM draft + receipt (reused); HTML is stored as `htmlText()` text with
   `mediaType: text/html` and page 1, and the raw HTML is privacy-screened;
6. `resolveSourceReuse` → authoritative original re-acquisition (PDF copy-permission metadata only
   applies to PDFs), exact grant on a bounded PDF page or on the single HTML rendering, both PDF
   extraction orders privacy-screened and HTML raw+rendered text privacy-screened, eligibility +
   accounting + original artefacts (reused). An HTML original is stored as
   `publication-original.html` with `originalMediaType: "text/html"` and
   `originalExtraction: "html-text/1"`; a renderer change therefore fails closed instead of silently
   re-quoting the stored original;
7. deterministic extractive proposal from the bundle quotations, each mapped to an exact draft
   segment; `promptVersion = sha256("hermes-extractive-proposal:v1")` so no model provenance is
   claimed;
8. `publishEligible` per passage — schema, provenance, privacy, reuse, budget, accounting, exact
   readback and receipts all remain the publisher's. It re-verifies the artifact matching the
   record's declared media type and refuses a media type that contradicts the source URL.

The adapter never writes or shares graph data itself. Unsupported, unresolved, acquisition-blocked,
reuse-blocked and privacy-flagged material stays private and is counted `excluded`. A terminal
`excluded` entry means an unchanged bundle is not retried; failures are not terminal and retry on the
next run. The same source URL always maps to one draft: a second bundle for that source with
different passages is excluded as `proposal-conflict` rather than merged.

Published assets keep the established label `automatically curated; not human verified`;
automated checks are never human or clinical verification. No VM/chain call is made.

## 6. Scheduler contract, run budget and deployment state (ACTIVE, ticks observed)

### Scheduler kill behaviour (actual installed source, read-only)

`/root/agent-blackbox/cron/scheduler.py` runs a `no_agent` script with
`subprocess.run(..., timeout=_get_script_timeout())`. `_DEFAULT_SCRIPT_TIMEOUT` is **3600 s**, and the
resolution order is module override → `HERMES_CRON_SCRIPT_TIMEOUT` env → `cron.script_timeout_seconds`
config. The running gateway was not given the env/config override, so the effective bound is 3600 s.
`subprocess.run` kills only the **direct child** on timeout, so orphans are possible; a per-job timeout
would need a shared-profile config change and a gateway restart, both out of scope. This is handled
without touching the shared profile:

| Mechanism | Implementation |
|---|---|
| Cycle deadline | `foundation-cycle.mjs` self-enforces `AIPHARM_HERMES_CYCLE_DEADLINE_MS` (default 50 min, hard max 55 min), so it returns before the scheduler's 3600 s kill |
| Per-stage cap | each stage runs with `min(stage cap, remaining cycle)`, and is skipped as `deferred` when less than 15 s remains |
| Inner bounds | `foundation-loop.mjs` clamps its stage timeouts (collect 900 s, review-queue 540 s, others 360 s) to the remaining cycle and defers stages with no time left; `convertDocument` clamps every model invocation, correction pass and connector retry to the remaining cycle and refuses to start below 20 s |
| Process-group cleanup | stages are spawned in their own process group; on deadline/SIGTERM the group gets SIGTERM (so atomic state writers can finish), then SIGKILL after 5 s. `flock` and the stage die together, and the kernel releases the lock |
| Signals | SIGTERM/SIGINT stop the active group and return a summary with `interrupted`/exit 143 or 130. SIGKILL is not catchable: it is not claimed as cleanable, which is why the self-deadline stays well under the scheduler kill |

Persistent state stays safe because state files are written temp+`fsync`+rename; a killed stage can
leave a `.tmp` file, never a half-written target.

### Budget contract (document cap vs model passes)

- One DOCUMENT slot per cycle (default 1), reserved atomically **before** any read/fetch/extract/model
  call, across all four processes and the orchestrator. Release is allowed only when no model call was
  made (for example a validated record reused with `modelAttempts: 0`); a failed or timed-out attempt
  keeps the slot spent. No refunds after an attempt.
- One document may use at most **three** Hermes model invocations: the first pass, one exact-quote
  correction pass, and one connector-only retry, all inside 420 s (and the remaining cycle). A document
  whose text the model cannot copy verbatim fails closed as `hermes-convert-failed` with ~1 h backoff.
- The curator `review-queue` calls are **not** covered by the document cap and are not claimed to be:
  they run separately, at most 2 documents, two 120 s calls each, inside the 540 s review stage and the
  cycle deadline.
- Each caller reserves before its acquisition: `collect.mjs` before the fetch, `vault.mjs` before the
  cursor move/source read, `extract-pl67.mjs` before every original fetch and extract, and
  `reclamacie-sources.mjs` before every fetch. Budget exhaustion therefore means zero fetch, zero
  intake and zero fairness-state change.

### Live state (active, latest observed 2026-11-19 00:00 America/Toronto)

| Item | Live state |
|---|---|
| Job `fbfcc5d9ef02` | **active** (`enabled: true`, `state: scheduled`), `0 */6 * * *` America/Toronto, `no_agent: true`, `deliver: local`, script `aipharmagent_cycle.sh`, next due `2026-11-19T06:00:00-05:00`; it has run on schedule since 2026-11-16, with the `2026-11-19 00:00` cycle the latest observed |
| `aipharmagent-ingest.timer` | **disabled and inactive**; unit gate `off` (manual fallback only) |
| Job wrapper | installed, byte-identical to `deploy/hermes/aipharmagent_cycle.sh`; explicitly `AIPHARM_HERMES_CONVERT=hermes`, `AIPHARM_HERMES_MAX_PER_RUN=1`, execs `foundation-cycle.mjs` |
| Shared `dkg-edge` profile | untouched: `dkg.json` byte-identical to its pre-task backup, plugin marker-free; `config.yaml` content verified pre-task but byte-identity cannot be proven (pre-task copy removed under the no-secret-backup rule). The unrelated enabled job keeps its schedule and was not paused, moved or restarted. |
| Gateway | not restarted. A fresh ticker heartbeat only proves the ticker process is alive, **not** that a job is loaded or production-verified; scheduler ownership must be shown by `cron list`/`cron status` plus the job record. Scheduled ticks have run; a clean cycle is still not claimed. |

Rollback: pause the job (`hermes -p dkg-edge cron pause fbfcc5d9ef02`), keep the timer disabled and the
unit gate `off` (a manual service start still defers). To return to the service-owned schedule instead:
enable the timer (`systemctl enable --now aipharmagent-ingest.timer`), keep the unit gate `off` and leave
the job paused; `daemon-reload` only if a unit file changed. No graph state needs reverting.

Verification: offline `npm test` **732/732** in `unshare -n` with loopback only, focused deadline/budget
suites 28/28, `npm run check` exit 0, `git diff --check` clean. The bounded three-format live smoke and
the boundary/security review remain valid conversion/boundary evidence, but they are **not** a four-stage
deadline/budget proof; the deadline, reservation and process-group tests are the evidence for those
contracts. Not verified: a fully clean scheduled cycle (cycles still exit 1 on the long-standing hard
conditions above), real backlog throughput, OCR-heavy originals, any publication.

## 7. Outstanding boundaries (not fixed by this work)

- **Activation history and current state.** The earlier boundary/smoke review passed and option B was
  briefly active; the operational review then rejected it for the cycle-deadline and budget-reservation
  gaps, which were repaired and accepted, and the job has run on its six-hour cron since. The
  `2026-11-19 00:00` cycle exposed a killed-stage reservation leak, fixed the same day. Remaining
  boundary: no fully green cycle yet, because the long-standing unresolved hard conditions above keep
  the exit status non-zero. Model dependency is unchanged: one document per cycle, and a document the
  model fails (including a genuine per-document timeout) costs its own backoff, never a fallback to the
  old path; only an enclosing stage/cycle deadline is a deferral.
- **Curator backlog, unchanged and honest.** The independent per-minute curator service is failing its
  exit status on one pre-existing unresolved publication (`privacy-screening-failed`), with 226
  rights-unresolved proposals, 78 empty proposals and 18 items needing attention. That predates this
  activation and is not caused by the smoke assets (all three stay `draft-open`, SWM 404). It is
  reported, not silently repaired. New-source coverage is currently enabled with the active job; the
  unresolved publication backlog remains an honest boundary, not a claimed success.
- **Review rejection** and the six fixes are recorded in
  [hermes-connector-ingestion.md](hermes-connector-ingestion.md) §1. Confirmed exposure paths are
  fixed; no compromise or credential exfiltration is claimed or established.
- **Legacy assets** from the earlier enabled pass (`hermes-unvalidated-8ce0921d5b375725`,
  `-ea7b999a21b9d8b6`, `-abc30a08c3b5bba5`, `-cc8bdc00931eac70`) fail the new record contract and stay
  unreachable/unpublishable. They are not discarded or overwritten; a later accepted run creates a new
  prompt-version name for the same source. Removing them is a separate owner decision.
- **Shared profile / unrelated job.** The profile is shared with an unrelated enabled job; no global
  pharmacy setting is applied any more and per-run isolation is the mechanism. A separation attempt
  (own profile) was assessed and **blocked**: its OAuth token store, profile secrets and shared
  session/memory state cannot move without copying credentials/state, and "no missed or duplicate run"
  cannot be verified without executing its real work. It stays in place; the assessment is kept
  outside this repository. A stale gateway process may still run the pre-change profile in memory; it
  is not restarted here and no conversion run depends on it.
- **One schedule only.** The pharmacy job is canonical now; the timer is disabled. Do not enable both.
  A manual unit start is a fallback that defers (gate off).
- Existing Hermes SWM content is not relabelled, withdrawn or re-verified. No VM/chain call is made.
- `publishReady`, automated eligibility and the automatic label are not clinical or human
  verification; a pharmacist assesses applicability at use time.
