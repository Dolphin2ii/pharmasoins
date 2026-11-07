# End-to-end flow review and improvements — 2026-10-30

Engineering review, not clinical or privacy certification. Scope: AI PharmAgent home, patient/professional/agent entrances, owner writer, source ingestion/discovery, curator/review/promotion, SWM reader, operational status and timers. Réclamacie itself was not modified; its architecture assessment remains in `reclamacie-clinical-patterns.md`.

## Reproduced and fixed

1. Writer rejected valid configured sources: browser URL validation supported only INESSS/RAMQ/OPQ while intake also supported PIQ/MSSS, legal/publication sources and Réclamacie. An MSSS PIQ URL failed before the network request. Browser now matches the backend's exact host set, rejects unknown subdomains, lookalikes, credentials and nonstandard ports; source labels/help updated. This does not bypass server validation.
2. Writer contribution links still targeted deleted `/#obsidian`. Both now target the professional entrance. Tests verify cross-page fragment destinations.

3. Clipboard-denied connections left the copyable text hidden. Fallback now opens the instructions and focuses/selects the text for manual copying. Connection text has an accessible name and skip targets accept focus.
4. HTML numeric entities could hide identifiers from privacy screening. Decimal/hex and common named whitespace/punctuation entities now decode after tag removal and before existing checks; synthetic encoded NAMs are refused by both the matcher and draft builder. This remains heuristic, not proof of anonymity or a complete HTML decoder.
5. Identical nonempty reader/owner tokens collapsed reader access into owner access. App creation now fails closed on this configuration; regressions preserve reader-only operation and empty-token refusal. Empty tokens were already rejected; no unauthenticated-writer defect was established.

Website review details: `website-flow-review-2026-10-30.md`.

Review recheck: an initial allegation that temporary-file cleanup deleted a successful promotion receipt was retracted after tracing the exact paths. No receipt code changed. Crash-after-remote-share/before-local-receipt remains an untested daemon recovery boundary; duplicate-share effects were not established.

## Checks performed

- Read-only live status, identifier refusal, graph identity and evidence search all passed. Operational readiness true; evidence/clinical readiness false. Public counts at observation: 67 documents, 362 segments, 42 candidates, five proposals, zero sampled reviewed evidence. Counts are not clinical coverage.
- Repeated the six live synthetic cases. All require further research, without graph sufficiency or generated clinical advice. Routing/schedule tests: 10/10 passed. No patient identifiers, real cases, graph writes or approvals used.
- Pharmacy MCP and ingestion/check timers active. Last foundation loop completed at 2026-10-30T16:51:43.927Z with collection degraded; later preparation/promotion/report stages completed. Collector report has two errors. Last ingestion exit code remains 1. Scheduled does not mean every source succeeded.
- Public `/`, `/writer`, `/llms.txt`, `/status`, `/health` returned 200. `/.env`, `/docs/dev-memory.md`, `/inbox/` returned 404. This is a limited routing probe, not a penetration test.
- Browser writer checks at 1440/390/320 px: all four modes switch correctly, no horizontal overflow or page errors. Synthetic PIQ submission reached only a mocked local API, received a simulated 401 with useful feedback; an unlisted OPQ subdomain was rejected before any network request. No production intake submitted.

## Remaining gates

- No patient questionnaire, RAMQ-number collection or callback queue is live. Confirm responsible pharmacist, exact covered services and organization-authorized clinical architecture before building/enabling confidential intake. Never reuse the knowledge writer/graph for patient records.
- Reviewed SWM is empty; real clinical-answer correctness cannot pass. Need exact-payload-bound qualified source/clinical/privacy review and permitted sharing before testing genuine evidence-backed answers.
- Current executed agreement/tariff evidence and blocked official-source access remain unresolved. Do not substitute historical guides or slides for present authority/payment eligibility.
- Writer credential rotation requires owner coordination. No credentials changed during this review.
- Sustained load, independent privacy/security assessment, recovery drill, nonempty clinical retrieval and organization-authorized attachment workflows remain unverified. No Git history or protected project backup claimed.

## Final verification

Final full suite: **221/221 passed**; `npm run check` passed. Local home status-error and writer mocked-API checks passed at 1440/390/320 px. Deployed public home/writer assets; byte-matched five deployed files against source and repeated live home keyboard/overflow/error checks at all three widths. Restarted only `aipharmagent-mcp.service` after safely checking actual token configuration without printing credentials. Live status/identifier/graph/evidence probes passed; clinical/evidence readiness remain false as expected. No clinical source approvals, shares, patient-data collection or unrelated service changes.
