# Backend progress and completion audit — 2026-10-30

## Concrete work

- Installed daily `aipharmagent-check.timer`: synthetic regression suite and syntax checks, without loading production credentials. First installed service execution succeeded. This is local scheduled verification, not remote CI or alert delivery.
- Corrected ingestion service budget from 30 minutes to two hours. Foundation subprocess budgets total up to 54 minutes; a regression requires unit headroom exceeding that sum plus 30 minutes. Review-queue budget now permits two documents with one correction each at 120 seconds per model attempt.
- Collector atomically checkpoints its report after acquiring the lock and after every completed index/document result. In-progress reports have `completed:false`; termination retains the last checkpoint, not results from an unfinished operation. Only completed runs acquire `finishedAt` and `completed:true`.
- Added `npm run readiness`: bounded read-only status and authenticated MCP graph/search probes, exact trusted origins, no redirect credentials, redacted output and local identifier-before-query assertion. Operational/evidence-retrieval readiness is separate from clinical readiness; a nonempty sample cannot certify product release.
- Investigated five blocked OPQ PDFs without exposing matched teaching-example identifiers. Added an explicit, at-most-ten-page selected text-layer workflow preserving original URL/hash/PDF page, retaining guards and holding blocked/blank pages.
- Privately staged four selected OPQ pages: prescription PDF pages 23/25, delegation PDF pages 3/5. Repeated prescription intake reused successful receipts. Curator extracted two proposed claims from prescription page 23; an unsigned v3 review package was prepared. No promotion.
- Acquisition research preserved two public originals with manifests/hashes, but did not obtain the executed Entente MSSS–pharmaciens renewal/current tariff set. Gazette regulation is legal evidence, not payment terms; regional training deck is secondary link provenance and remains unstaged.

## Verification

- Full tests **212/212 passed** and syntax checks passed at this checkpoint.
- Installed daily check service returned success; both check and ingest timers enabled/active, ingestion unit timeout verified as two hours.
- Live read-only probe before selected-page staging: status 62 ms, local identifier guard 2 ms, graph info 8 ms, evidence search 132 ms. All probes passed; 50 documents/258 segments observed, zero sampled reviewed evidence. This is a single sample, not load/capacity measurement.
- Four selected-page WM intake receipts succeeded; replay checked receipt reuse. Real curator returned two candidates and unsigned preparation succeeded. Dry-run promotion still returned an empty share list.
- Two review passes: scheduler budget and report-loss findings fixed. A proposed completed-proposal-loss finding was retracted: atomic proposal write already precedes return; no redundant receipt path added.

## Objective completion audit

| Requirement | Evidence / remaining gate |
|---|---|
| Working backend and authorized read MCP | Live read-only probes pass; approved nonempty corpus still absent |
| Continuous scheduled population | Enabled six-hour timer, previously exercised installed workflow, trusted collector/curator feedback, retry/checkpoint regressions |
| Rich structured knowledge | Private WM populated with provenance; 31 requirements still lack approved coverage; not clinically complete |
| Dedicated AI PharmAgent curator | Extraction and discovery agent exercised; never grants clinical/source/privacy approvals |
| Manual PDF/image/text/link intake | Existing authenticated writer and bounded converters; actual large-file conversion/load unverified |
| Dedicated Obsidian source intake | Existing narrow folder pipeline with provenance, security and size tests; no personal-vault scan |
| Safe WM-to-SWM progression | Gates and unsigned packages exercised; first qualified pharmacist approval required; no fake approval performed |
| Professional website | Existing deployed UI; no UI redesign in this pass |
| Reliable tested operation | 212 tests, syntax and local scheduled checks; no remote alerting, Git/backup or load certification |
| Clinical/billing accuracy | Not achieved: primary payment originals, qualified review and real answer/provenance evaluation remain |

## Remaining work

Operator-assisted permitted acquisition of the executed agreement/tariffs is still necessary unless an accessible official route is found. Human reviewers must assess original-page context, teaching examples, reuse rights and actual commencement. Selected-page intake does not imply whole-guide coverage. Clinical connectors, patient attachment processing and scheduling remain outside this MCP's current capabilities.

See `primary-acquisition-2026-10-30.md`, `blocked-opq-inspection.md` and `readiness-checks.md` for detailed limits. No graph credentials, raw patient text, automatic approval, clinical graph-scope relaxation or marketing-service changes were introduced.
