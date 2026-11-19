# Hermes dkg-edge runtime ingestion — contract, review rejection and containment (2026-11-16)

Status: **ACTIVE on the pharmacy job `fbfcc5d9ef02` since 2026-11-16 02:08 America/Toronto; scheduled
ticks have run (latest observed 2026-11-19 00:00 America/Toronto, next due 06:00).** The bounded three-format smoke and the
boundary/security review passed; the operational review then rejected the first activation for the
missing cycle deadline and the preflight-not-reservation budget; those were repaired and the independent
reviewer accepted the implementation and authorized resumption. The job is `enabled: true`,
`state: scheduled`, `0 */6 * * *` America/Toronto, `no_agent: true`, `deliver: local`, wrapper gate
`hermes`, cycle budget 1. The ingest timer is disabled/inactive and the fallback unit keeps
`AIPHARM_HERMES_CONVERT=off`, so exactly one schedule can convert. Production is **not** verified until
the first real tick produces a local receipt (none exists yet).

This file supersedes every earlier conclusion in it. The previous pass enabled the gate and was
**rejected on review** (one blocker per finding, all confirmed in code and fixed here). No commit, no
push, no chain publish, no re-enablement.

## 1. What was rejected and what changed

| # | Finding | Fix in this tree |
|---|---|---|
| 1 | The guard forwarded the child's whole create body, so `alsoPublishVm` (chain publish) and `finalize` (seal) could ride along with the pinned create. | The upstream request is **rebuilt** from validated fields: `contextGraphId`, pinned `name`, quads normalized to `{subject,predicate,object}`, plus forced `alsoShareSwm:false` and `finalize:false`. Unknown/extra body keys, share/publish/finalize aliases, other graphs/names/subjects/predicates and duplicate quads are refused before the daemon is contacted (`scripts/hermes-guard.mjs`). |
| 2 | Readback only counted a predicate suffix and `excerpts >= passages`; reuse returned `passages: []`. | The stored record is validated as a complete contract against the exact original: pinned subject, five known predicates only, exactly one metadata row per field matching sha256 / media type / page count / prompt version, and one `page\|quote` excerpt per accepted passage that is itself an exact, unique slice of that page's text. Missing, duplicate, extra, unknown, duplicated-metadata and mismatched records fail closed. Reuse re-validates and returns the same validated passages, never an empty success. |
| 3 | `bwrap` exposed `/etc` and `/root/.hermes` wholesale to a root child, and the whole Hermes install (which contains its own daemon home with `auth.token`, `wallets.key` and `agent-key.bin`) was bind-mounted. | `/root` is an empty directory; only `/usr`, `/bin`, `/sbin`, `/lib`, `/lib64`, nine named non-secret `/etc` files, `/etc/ssl/certs` and `/etc/ssl/openssl.cnf` are mounted. The install root is an **empty tmpfs** with only `RUNTIME_ENTRIES` bound into it (`scripts/hermes-convert.mjs`), so the install's daemon home, `.git`, env files, tests, `node_modules` and caches do not exist inside the run; the child runs a sanitized per-run profile (§3). Third-review follow-up: the install tree was still exposed wholesale, so the allowlist overlay above replaces that bind, and the sanitized `dkg.json` now pins `dkg_home` to a job-owned empty directory. |
| 4 | The versioned unit lacked the enablement env the live unit had. | `deploy/aipharmagent-ingest.service` is now the byte-identical versioned copy of the live unit with the gate **off** and `MAX_PER_RUN=1`; the final enabled form is documented in §7 and is not committed as enabled. |
| 5 | The conversion budget could exceed the collect stage deadline. | Per-invocation 240 s, per-document 420 s (covering the first pass, one quote-correction pass and the connector retry), one converted document per cycle. The 150 s/300 s first choice was measured against the real runtime and **cut real documents off at exactly 150 s** (a 5-page INESSS PDF and a press page both hit the timeout; the same PDF then converted in 57 s), so the bounds were raised rather than the documents weakened. Worst case ≈7 min conversion + ≤1 min fetch + ≤2 min OCR intake inside the 15-minute collect stage; the unit's 2-hour cap is untouched. A real spawn test proves a timed-out child is killed with its process group and leaves no orphan. |
| 6 | The other foundation stages (vault, PL 67 extraction, Réclamacie staging) still called `intake` directly. | One shared boundary: `scripts/hermes-ingest.mjs` → `ingestThroughGate`. `collect.mjs`, `vault.mjs`, `extract-pl67.mjs` and `reclamacie-sources.mjs` all default to it; each keeps its own originals, privacy screen, receipt and checkpoint, and there is exactly one conversion per document (its extracted text is reused by `intake`). No legacy fallback exists: with the gate off the boundary throws a typed `HermesGateRefusal` and the source stays queued. |
| 7 | A contained gate was still treated like an attempted source failure: collect wrote a 1 h backoff and consumed the fairness slot for every due source even though nothing was fetched or converted. | Containment is now a state-free pause: no fetch, no `state.attempts`, no failure/backoff entry, no draft; the report carries `hermes.deferred`, a `hermes-containment-deferred` entry and `degraded`. The same applies to an exhausted cycle budget (`hermes-conversion-budget`) and to the vault/Réclamacie/PL 67 callers, which return `deferred` before reading or acquiring anything. An attempted conversion failure (timeout etc.) still backs off ~1 h. |
| 8 | Operational review: the job had no wall-clock deadline below the scheduler's 3600 s `subprocess.run` kill, which terminates only the direct child; an aggregate of inner caps could exceed an hour and orphan `flock`/budget holders. | `foundation-cycle.mjs` self-enforces a 50-minute cycle deadline (55-minute hard cap) with per-stage remaining caps, own process groups, SIGTERM then SIGKILL after 5 s, and graceful SIGTERM/SIGINT interruption (exit 143/130). SIGKILL is not claimed cleanable. Inner stage caps and every model pass/retry are clamped to the remaining cycle. |
| 9 | Operational review: the budget was a preflight, not a reservation, so a source could be fetched and a fairness slot consumed before the cap; PL 67 could fetch a second original after the first document; a token was not single-use. | `scripts/hermes-budget.mjs` reserves one DOCUMENT slot atomically before any read/fetch/extract/model call, settles it exactly once (reuse may release, an attempted conversion keeps it spent, no refunds), refuses a replayed token, and never unlinks a lock owned by a live PID. `collect`, `vault`, `extract-pl67` and `reclamacie-sources` stop without fetching or touching fairness state when the slot is gone. |
| — | Owner correction: the installed profile is shared with an unrelated enabled job. | Pharmacy settings are per-invocation only (§3). `dkg.json` was restored **byte-identically** against its pre-task backup; the plugin file was restored to its original size with no added marker; `config.yaml`'s current content was verified to be the pre-task, non-pharmacy-pinned state (`agent-context`, publish enabled) but byte-identity cannot be proven because the pre-task copy was removed under the no-secret-backup rule. No unrelated job was edited, moved, paused or restarted, and the attempt to move it to a separate profile is recorded as blocked in an external assessment (see §7). |

## 2. Executable boundary (not the prompt)

`scripts/hermes-guard.mjs` is a per-run loopback HTTP guard. The child gets
`DKG_DAEMON_URL=http://127.0.0.1:<ephemeral>` and a random per-run bearer; the guard holds the real
node token (read from the environment; never written, printed or passed to the child).

| Allowed | Enforced shape |
|---|---|
| `POST /api/knowledge-assets` | body keys exactly `contextGraphId`, `name`, `quads`; `name` = the run's pinned `hermes-unvalidated-<hash16>`; `contextGraphId` = `aipharmagent`; every quad's subject = the run's pinned `urn:aipharmagent:hermes:<sha16>`, predicate ∈ the five record predicates, object ≤4096 chars, no duplicate quad. Forwarded as `{contextGraphId, name, quads, alsoShareSwm:false, finalize:false}` — an unsealed draft. |
| `POST /api/knowledge-assets/<pinned>/wm/write` | same graph/subject/predicate/quad rules; forwarded as `{contextGraphId, quads}` |
| `GET /api/knowledge-assets/<pinned>` + `/wm/quads` | readback for the pinned asset only, `contextGraphId=aipharmagent` |
| `POST /api/query` | `{sparql, contextGraphId}` only, read-only SPARQL, pinned graph |
| `GET /api/status`, `GET /openapi.json` | the provider's own reachability probes, only with an empty query string (no token; otherwise Hermes starts offline and does nothing) |

Refused without contacting the daemon: `swm/share`, `wm/finalize`, `vm/publish`, `wm/import-file`,
`wm/discard`, semantic enrichment, context-graph admin/join, `hermes-channel` / `openclaw-channel` /
`prime-agent-channel` persistence, other graphs, other asset names (including our validated intake
drafts), other subjects and unknown predicates. Refusals keep method, path, reason and the requested
asset name only — never a body or source text.

## 3. Per-invocation isolation (shared profile untouched)

`prepareProfile()` builds a throwaway `HERMES_HOME` per conversion, from the shared profile's model
block and `plugins/dkg` only:

- `config.yaml`: the same provider/model/base URL, `api_key: local-router` (the local router accepts
  any key — verified — so **no host model credential is copied**), `memory.provider: dkg`, and no
  `mcp_servers` (the shared profile's unrelated OAuth MCP is never contacted by these runs).
- `dkg.json`: `daemon_url` = the guard, `context_graph: aipharmagent`, publish/admin disabled,
  `sync_turns: false`.
- `plugins/dkg`: a copy with the `sync_turns` guard inserted; if the adapter's code moves so the
  insertion cannot be verified, the run refuses (`profile-plugin-contract-mismatch`) instead of
  running unprotected.
- Refusals that fail closed: a non-loopback model endpoint (`model-endpoint-not-loopback`), a missing
  model block, a missing profile.

Nothing in the shared profile is read except those two sources, and nothing is written to it, so the
unrelated enabled job keeps its own graph, publish authority and turn mirror.

The child is started as `python -m hermes_cli.main -p dkg-edge …` with `HOME=<job>` and
`HERMES_HOME=<prepared profile>`. The installed CLI resolves `-p` through
`profiles.resolve_profile_env` → `hermes_constants.get_default_hermes_root` (`hermes_cli/main.py:501-521`);
with `HERMES_HOME` pointing at `<root>/profiles/<name>` that function returns the same prepared tree, so
no resolution path can reach the shared profile. This is proven by a real CLI regression (no model, no
network, no document): `hermes -p dkg-edge config path` prints the prepared file and
`config show` prints the prepared values and secrets path (§6).

Residual, stated plainly: these runs still execute as root inside `bwrap`. The enforcement is the
mount set plus the guard; the agent can read the mounted Hermes install and its own job directory.
The profile's `logs/agent.log` is local operational logging and may contain document excerpts; it is
outside the repository.

## 4. Ingest flow and the exact record

```
fetch (unchanged bounds/robots/allowlist) → raw + text PHI screen (pre-handoff)
  → prepareProfile (per-run, sanitized) → guard (pinned graph/name/subject)
  → hermes -p dkg-edge -t file,memory -z "<contract>"  (bwrap; 240 s/420 s budgets)
  → result.json validated (graph/sha/media/1..8 exact unique quotes per page)
  → connector record validated (complete contract, one excerpt per passage, prompt version bound)
  → intake (unchanged draft, receipt, checkpoint; reuses the already-extracted text)
  → review-queue → rights → publish-eligible (the only SWM share path)
```

Record contract (`CONVERT_PROMPT_VERSION = sha256("hermes-runtime-knowledge:v2")`):

```
subject   urn:aipharmagent:hermes:<sha256[:16]>
quads     sourceSha256  = <sha256 of the exact original bytes>
          mediaType     = application/pdf | text/html | text/markdown
          pageCount     = <n>
          promptVersion = <CONVERT_PROMPT_VERSION>
          excerpt       = "<pageNumber>|<exact quote>"   one per accepted passage, 1..8
```

The asset is an **unsealed** private WM draft: no seal, no SWM, no VM, no chain. It is explicitly
unvalidated by name (`hermes-unvalidated-*`), is not an intake draft, has no receipt and is never
handed to the publisher. `intake` still stages the validated draft from the same bytes.

## 5. Accounting for assets written before this fix

Four assets from the earlier enabled pass used the old (weak) record shape and one `excerptPage`
predicate:

| Asset | Source class |
|---|---|
| `hermes-unvalidated-8ce0921d5b375725` | INESSS ITSS guide (PDF) |
| `hermes-unvalidated-ea7b999a21b9d8b6` | OPQ press page (HTML) |
| `hermes-unvalidated-abc30a08c3b5bba5` | synthetic Markdown fixture |
| `hermes-unvalidated-cc8bdc00931eac70` | 2-page INESSS sheet (PDF) |

They are **not** discarded, overwritten or relabelled by this repair (that would need separate
authorization). They fail the new contract and are therefore unreachable/unreusable: a run over the
same source sees `connector-metadata-missing`/`connector-predicate-mismatch` and fails closed. Because
the asset name is keyed to the prompt version, a later accepted run would create a **new** name for the
same source under v2 instead of touching these. None of them is reader-visible (SWM read returns 404)
or publishable.

## 6. Verification (repair stage, offline only)

- `npm test` **717/717** inside `unshare -n` with loopback only, `npm run check` exit 0,
  `git diff --check` clean.
- `npm test` **732/732** (includes the real-CLI profile-loading regression, the real-runtime provider
  import, the plugin auth-resolution proof, the allowlist mount-structure assertions, the
  four-process reservation race, the one-reservation-one-ingestion proof, the live-owner lock test,
  the PL 67 zero-fetch-on-exhaustion and one-document-path tests, the cycle-deadline process-group kill with lock release and
  next-cycle success, the SIGTERM interruption, and the conversion deadline/retry bound). New regressions: guard payload reconstruction (malicious create/`alsoPublishVm`/`finalize`/aliases
  never reach the upstream; forced `finalize:false`/`alsoShareSwm:false` asserted on the forwarded
  body), subject/predicate/duplicate pinning, exact record matching (text, page, hash, media, page
  count, prompt version, missing/extra/duplicate/unknown), reuse returning validated passages, legacy
  record refusal without overwrite, per-run sanitized profile (no host `.env`, no host model key, no
  MCP servers, graph/publish/mirror pins, drift refusal, remote endpoint refusal), a real `bwrap`
  mount self-check (representative secret paths absent, runtime and job dir visible — existence tests
  only, no contents read), process-group kill with no orphan, the shared boundary/callers
  (containment defers, dry run performs no conversion, vault and Réclamacie defaults), query-parameter
  hardening (`agentAddress`, `subGraphName`, duplicates and unknown keys refused; upstream URI rebuilt),
  symlinked plugin-tree refusal, a **cycle-scoped** budget (four independent stage processes spend
  exactly one attempt; begin resets it; stale/missing/corrupt/contended records defer), the
  **install-allowlist mount strategy** (install-tree secrets, `.git`, tests and `node_modules` absent;
  the root is a tmpfs; one bind per allowlisted entry), containment **state neutrality** (two due
  sources: nothing fetched, no attempts/failures/documents written, both immediately eligible after
  enabling; an attempted conversion failure still backs off ~1 h; an exhausted budget defers the
  same way), the vault/Réclamacie containment preflights, and the **operational** contracts: a
  document slot reserved atomically before acquisition and settled once across processes (no refund
  after a model attempt, reuse releases), one reservation unable to drive two ingestions, PL 67
  stopping before a second fetch/extract when the slot is spent, the cycle deadline killing the stage
  process group (including a grandchild) and releasing flock, SIGTERM interruption, and no new model
  pass or connector retry past the remaining cycle time.
- No model call and no graph read/write was made during the repair pass. The earlier trivial `MIN-OK`
  probe is **not** counted as evidence that the prepared profile is used; the CLI regression above
  replaces it.

### Bounded live smoke under the corrected contract (2026-11-16, run after the fix reviews passed)

One already-acquired permitted original per format, no new domain, no backlog, private WM only:

| Format | Source (sanitized identity) | Result |
|---|---|---|
| PDF | existing private INESSS draft `official-fa37a-…` (5 text segments, sha256 `15e40c7e…`) | converted in **57 s** through the shared `ingestThroughGate` boundary; WM asset `hermes-unvalidated-c26fd3f405cae43c` (6 reused passages, **10 WM quads**) |
| HTML | existing private OPQ draft `pl67-opq-state-…` (sha256 `efe0f49f…`) | converted in **119 s**; `hermes-unvalidated-c1c82b9a9066f24d` (8 passages, **12 WM quads**) |
| Markdown | synthetic non-clinical fixture (no acquired content) | converted in **15 s**; `hermes-unvalidated-557c1f5902d2c2cc` (4 passages, **8 WM quads**) |

- Every asset read back under `contextGraphId=aipharmagent` with `status: draft-open`, `/wm/quads`
  HTTP 200 and non-empty structured data, and `/swm/quads` **404** — nothing was shared, finalized,
  published to VM/chain or marked human-verified. The first attempt at 150 s/300 s failed as described
  in §1 row 5; that failure is what set the current bounds.
- Reuse revalidated every stored record (`reused: true`, 6 / 8 / 4 non-empty passages in 32 / 33 / 26 ms)
  with no model call and no new asset.
- Anonymous graph routes still answer 401 and the child never holds the parent token; a stored record
  from another prompt version is refused rather than overwritten (offline assertion, not a live probe).
- Budget: a dedicated smoke cycle file with `max: 2` spent exactly 2 attempts for the two new
  conversions; the Markdown asset came from the earlier cycle. No full-backlog or scheduled-run
  conversion was performed.
- Not verified: any live conversion under the corrected contract, a scheduled run, real backlog
  throughput, OCR-heavy PDFs, hostile document text beyond the offline regressions.

## 7. Final (not yet active) state and rollback

Current, contained:

| Item | State |
|---|---|
| `aipharmagent-ingest.service` | timer disabled (manual fallback only); `AIPHARM_HERMES_CONVERT=off`, `AIPHARM_HERMES_MAX_PER_RUN=1`; the cycle begins one budget then all four stages defer |
| versioned `deploy/aipharmagent-ingest.service` | identical to the live unit |
| Hermes job `fbfcc5d9ef02` | **active** (`enabled: true`, `state: scheduled`), resumed 2026-11-16 02:08 America/Toronto on schedule `0 */6 * * *`, `no_agent: true`, `deliver: local`, next due `2026-11-19T06:00:00-05:00`; scheduled ticks have run (latest observed 2026-11-19 00:00) |
| wrapper `aipharmagent_cycle.sh` | byte-identical to the versioned copy; execs `scripts/foundation-cycle.mjs`; loads `.env` (no gate override present); explicitly sets `AIPHARM_HERMES_CONVERT=hermes` and the cycle budget to 1, and the cycle self-enforces its own deadline. The live ingest unit keeps `off` because its timer is disabled and it is only the manual fallback |
| `aipharmagent-ingest.timer` | **disabled and inactive** — the job is the only pharmacy schedule |
| shared profile | `dkg.json` byte-identical to its pre-task backup, plugin marker-free; `config.yaml` content verified pre-task but byte-identity unprovable (backup removed); unrelated job untouched |

Activation history: option B was activated briefly on 2026-11-16 after the bounded live smoke, rejected by
the operational review (no self-enforced deadline below the scheduler's 3600 s kill; a budget preflight
was not a reservation), paused, repaired, and then accepted by the independent reviewer, who authorized
resumption. It was resumed at 2026-11-16 02:08 America/Toronto; scheduled ticks have since run and
production is not claimed until a clean cycle is observed.

Repairs now in the tree: `foundation-cycle.mjs` enforces a 50-minute cycle deadline (55-minute hard
cap) with per-stage remaining caps and process-group SIGTERM→SIGKILL cleanup; `hermes-budget.mjs`
implements an atomic per-cycle DOCUMENT reservation that callers take before any fetch/extract/model
work and settle exactly once (a reused record may release it, an attempted conversion keeps it spent);
and every caller (`collect`, `vault`, `extract-pl67`, `reclamacie-sources`) stops without fetching or
touching fairness state when the slot is gone. The budget lock never removes a lock whose recorded PID
is alive. A 2026-11-19 independent review of the source-discovery change also found and fixed two
contract details here: a stage/cycle deadline is now classified separately from a per-document
`totalMs` timeout (only the enclosing deadline is `cycle-deadline`; a real document timeout stays
`hermes-timeout` and backs the source off), the three loop callers stop at `hermes-stage-deadline`
instead of reading later items, and `foundation-loop` propagates the tightest child stage deadline.
That same review reverted a line-scoped patient-name relaxation in `scripts/curate.mjs`: line-wrapped
names are refused again, so affected INESSS PDFs remain `hermes-privacy-block` until a qualified
privacy review authorizes a narrower mechanism.

Rollback: pause `fbfcc5d9ef02`; the timer stays disabled with the unit gate `off`, so ingestion is
deferred. To return to the service-owned schedule, enable the timer, keep the gate `off`, and leave the
job paused. No graph state has to be reverted.

Separation of the unrelated job: an attempt to move it to its own profile was assessed and **blocked**
(its MCP OAuth token store, profile `.env` and shared session/memory state cannot move without copying
credentials/state, and "no missed or duplicate run" cannot be verified without executing its real work).
It therefore remains enabled in the shared profile; the assessment is kept outside this repository for
independent review. Pharmacy isolation does not depend on that separation.
