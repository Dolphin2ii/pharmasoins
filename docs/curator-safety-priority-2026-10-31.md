# Curator safety-priority correction — 2026-10-31

## Why

Automated QA found omitted urgent/referral sections in two French INESSS extraction proposals despite exact quotations passing. The candidate cap and quotation fidelity do not establish complete support, coverage or clinical validity. See `french-source-candidate-qa-2026-10-31.md`.

## Narrow correction

The curator prompt now prioritizes explicit emergency/escalation/referral criteria, exclusions and contraindications before optional treatment details within the **existing** 20-candidate cap. Present but unreadable/unextracted safety sections must be explicitly flagged with page references. Publisher geography is not recommendation applicability; unknown jurisdiction remains unknown. No prior-knowledge gap filling, extra cadence, larger batch or approval power.

The pharmacy-only installed agent was synchronized and byte-compared; the real runner's deployment check passed. Both scheduled workers were inactive at that update. No other agent or global service definition changed.

## Explicit proposal disposition

The two earlier French-source proposals were preserved outside source intake under private `data/curator-history/safety-priority-2026-10-31/`, with exact SHA-256 fingerprints and reason in a manifest. This is explicit supersession for a concrete omission, not silent re-extraction or deletion. Their unsigned v4/v5 packages remain unchanged. No human reviews or approvals were present or migrated.

Bounded two-document re-extraction completed with synchronized prompt/shared lock: rhinosinusitis 12 candidates/16 passages/seven warnings; urinary infection 20 candidates/25 passages/nine warnings. Both v5 packages unsigned. Follow-up automated QA verified receipt/source/proposal/prompt/template hashes, exact quotations/pages and complete ordered sourceEvidence sets. Rhinosinusitis urgent hospital-escalation page 2 is now captured with three separate passages; the malformed fever threshold remains explicitly unreconstructed and flagged. Urinary hospital/specialist referral page 12 is now captured with conditional judgment preserved. All 20 urinary candidates and 11/12 rhinosinusitis candidates use unknown jurisdiction; one explicitly attributes Canadian recommendations. No effective/end dates were invented. Previously silent omissions are now retained, but this is extraction retention, not clinical validity or complete triage coverage. Even explicit extracted referral facts require qualified clinical review against rendered originals/current evidence.

## Next proof

- Completed automated retention checks for the previous urgent/referral omissions, exception qualifiers, jurisdiction/date uncertainty and complete sourceEvidence sets; no concrete lost-exception defect identified.
- Verify rendered originals and unresolved fever threshold, historical applicability, interleaved tables, omitted renal/lactation details and follow-up timing with a qualified pharmacist; no automated reconstruction.
- Obtain qualified source/clinical/privacy/reuse review before publication. SWM remains empty; nothing here certifies clinical service readiness.
