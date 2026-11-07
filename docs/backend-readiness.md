# Backend readiness checkpoint

Verified 2026-10-30: 100 automated tests passed; expanded syntax checks passed. Operational backend readiness is not clinical approval.

## Implemented and exercised

- Separate writer password and owner MCP token, reader isolation and no patient-data bypass.
- Official-source drafts with content versions, source hashes, page/segment evidence, private raw storage and receipts.
- Bounded source collection with attempt rotation, durable success state and last-run errors; failed early documents cannot starve later sources.
- Narrow Obsidian capture folder, source_url frontmatter provenance, real OPQ note ingested and unchanged-file idempotency verified.
- PL67 primary statute and final regulations extracted at original-page granularity. Original files and hashes retained privately; guard unchanged. See pl67-extracts.md.
- AI proposals require exact evidence quotes and explicit human review. No automatic approval or clinical sharing.
- Prepared candidates use opaque hash-bound provenance URNs, never private filesystem paths. Promotion rejects unsafe URI identifiers before DKG access.
- Hash-bound promotion receipts are written only after successful sharing; replay rechecks human approvals.
- Typed reviewed-evidence retrieval is fixed to aipharmagent SWM, has bounded output, and does not fall back to drafts. Handles the node's quoted-literal result representation.
- Date applicability handles future/expired/unknown separately and never asserts clinical authority or reimbursement.
- 31 machine-readable coverage requirements in 10 topics: legal, clinical, billing, governance. Evidence must map explicitly; source presence and AI topics never imply coverage.
- Public status exposes aggregate official-source processing counts only, no draft quotes, owner filenames, private reviewer names or tokens.
- Responsive French reference UI and writer deployed; desktop/mobile browser checks and actual owner submission passed.

## PL67 temporal boundary

The source audit as of 2026-10-29 distinguishes assent of 2024 chapter 31 from provision-level commencement. Final implementing regulations 1340/1341-2026 schedule 2026-12-09; advanced attestation and payer criteria remain separate. Read docs/pl67-source-audit.md and authoritative sources, not this operational summary, for legal evidence. No ability is activated by the date comparator alone.

## Unresolved release gates

1. Qualified pharmacist validation and promotion of a first reviewed clinical/legal corpus. Shared clinical memory is intentionally empty; search returns no reviewed evidence.
2. Condition-by-condition therapeutic, red-flag, monitoring, special-population and documentation coverage mapped to the 31 requirements. A checklist is not completed coverage.
3. RAMQ automated access: host returns 403. Manual official downloads are accepted. No billing-code or payable-claim completeness claim.
4. OPQ guide illustrative scenarios can trigger PHI screening and require selected, provenance-preserving privacy-reviewed excerpts. No blanket exemptions.
5. Real nonempty reviewed evidence retrieval needs a safely approved asset; current positive response tests use synthetic fixtures, not unreviewed clinical promotions.
6. Weak requested writer password must be rotated before broader owner use. PHI patterns remain heuristic; patient records must never be supplied.

No claim of exhaustive clinical assistance, legal advice, zero vulnerabilities, or production clinical certification is made.
