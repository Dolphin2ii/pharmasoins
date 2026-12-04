# Community Clinical Protocols & RAMQ Reference Schemas

Welcome to PharmaSoins' open, auditable clinical rule layer. Any Québec pharmacist or contributor can propose updates to condition screening rules, deterministic red flags, and RAMQ billing code guides via Pull Request **without writing JavaScript**.

## Design Principles

- **Deterministic & $0 cost:** Intake branching (`showWhen`) and red-flag triggers run locally in the pharmacy browser using `clinical/shared/protocols.mjs` — zero LLM calls, zero server cost, zero hallucinations.
- **Evidence-traceable:** Every protocol and RAMQ catalog entry requires at least one primary official HTTPS citation (`INESSS`, `OPQ`, `RAMQ`, `Santé Canada`, `PIQ`, `LégisQuébec`) and an explicit `verificationStatus`.
- **Zero copyrighted wholesale text:** Summarize eligibility criteria and parameters cleanly; never paste full third-party copyrighted manuals or member-gated guides.
- **Zero PII:** Automated validation rejects RAMQ-like identifiers, email addresses, and phone numbers in protocol definitions.

## Structure

- `protocols/schema/clinical-protocol.schema.json` — JSON Schema (Draft 2020-12) for condition workflows.
- `protocols/schema/ramq-codes.schema.json` — JSON Schema (Draft 2020-12) for deterministic RAMQ service/exception code catalogs.
- `protocols/conditions/*.json` — Condition protocol definitions and templates.
- `protocols/ramq-codes.json` — Baseline RAMQ service/exception code structure (`O`, `N`, `6`, `P`, `G`) awaiting primary-source verification per billing update.

## Validate Locally

```bash
node scripts/validate-protocols.mjs
node --test test/protocols.test.mjs
```
