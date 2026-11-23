# AI PharmAgent development handoff

## Load first

1. Read `docs/dev-memory.md` for current state, decisions, release gates and next actions.
2. Read `docs/features.md` for the feature inventory and acceptance checks.
3. Read the relevant linked implementation/review docs and connected code before changing it. Memory is a handoff, not evidence that a feature works today.

## Non-negotiable boundaries

- Pharmacy services and graph scope must remain separate from `trac-marketing` and TRACaBot. One explicit owner-authorized exception: DKG daemon access may use the existing shared node-operator token already used by the `tracabot` node. That is shared node administration, not per-graph authorization; the hardcoded `aipharmagent` graph is an application constraint, not server-enforced isolation. Do not reuse another project's application credentials, services or graph data, and never copy this token elsewhere.
- Clinical graph ID stays `aipharmagent`: intake writes private WM; readers query SWM only. No fallback to drafts.
- SWM is a source-backed discovery and retrieval layer, not a certification of clinical correctness. Automatic WM-to-SWM publication is authorized without prepublication human clinical review, provided all automated eligibility checks pass.
- Automated publication requires validated structure, exact source support, complete provenance, duplicate/version handling, and existing privacy and source-reuse safeguards. A citation alone is insufficient. Unsupported, unresolved, privacy-blocked or reuse-blocked material stays in private WM.
- The curator may perform bounded retrieval of permitted authoritative originals to resolve missing evidence. It must never invent citations, reconstruct unsupported claims or bypass acquisition restrictions.
- Automatically published material must be explicitly labeled "automatically curated; not human verified". Never fabricate human approvals or mark automated checks as human review.
- Human-reviewed evidence must retain a separate, exact-payload-bound verification status. Verify the platform's VM semantics before using VM as that status.
- Clinical applicability and proposed patient-specific actions require pharmacist verification at use time. An agent's automated assessment is not human verification.
- This policy authorizes coordinated changes to publication gates, curator behavior, reader contracts, schemas, readiness checks, tests and documentation. Do not enable automatic publication until connected safeguards and status labeling have been implemented and tested.
- No patient records or identifiers in shared knowledge, development memory or conversation exports. Do not save credentials, private raw source text or full chat transcripts here.
- Patient attachments and clinical actions belong in a separately organization-authorized client/system. MCP access does not certify confidentiality or authorize clinical writes.
- Permission to practise, date applicability, reimbursement eligibility and actual claim submission/payment are separate questions.
- Never place development memory in `inbox/`, `clippings/` or the dedicated Obsidian source intake folder. Development notes are not clinical evidence.
- Keep primary-source provenance, exact quotations, effective dates, restrictions and source-reuse checks. Never bypass privacy checks because a source is official.

## Work and verification

- Make the smallest complete change, including connected callers, tests and fixtures. Fix concrete review findings without re-planning unless the specification is wrong.
- Run `npm test` and `npm run check`; use targeted tests while iterating. Record failures and untested boundaries honestly.
- For UI changes, check desktop/mobile, keyboard access, errors and overflow. For ingestion/retrieval changes, check limits, privacy, provenance, retry behavior and WM/SWM isolation.
- Clinical accuracy needs a qualified pharmacist, not a passing test suite. Use synthetic cases, never patient records, for development checks.
- Restart/deploy only pharmacy components. Copy only public site assets; never publish private folders or environment files.
- End meaningful work by updating `docs/dev-memory.md` and affected rows in `docs/features.md`: changed behavior, verification, blockers and next action. Do not copy chat histories.
- **Owner standing rule (2026-11-17; updated 2026-11-23):** every meaningful implementation run ends with a scoped commit and a normal push to BOTH verified private project repositories — `origin/main` (`brxtrac/aipharmagent-cg`) and `pharmasoins/main` (`pharmasoins/pharmasoins`) — unless specified otherwise. GitHub source is the canonical implementation record; local Markdown is the factual handoff, not a substitute for the commit. Exclude secrets, patient data, private backups, local runtime configuration and unrelated files. Note that pushing to `pharmasoins/main` triggers the `pharmasoins-git` Cloudflare Pages build; always record the exact commit and verify live URLs directly rather than assuming a deploy succeeded.
- This directory is a Git repository. Never claim a commit, CI, backup or deployment exists without checking the actual remote, command result and live URL in that run.

## Optional external memory

Local Markdown is the canonical development handoff: `docs/dev-memory.md` and `docs/features.md` are updated every meaningful run, and DKG memory is only a fast hint, never evidence. Do not enable global MCP services or reuse another project's credentials merely for memory.

- Development DKG mirror: `pharmasoins-dev` (`did:dkg:context-graph:pharmasoins-dev`), private Working Memory only, subgraphs `sessions`, `decisions`, `architecture`, `compliance`, used through the `pharmasoins-dev-memory` skill in `/root/.config/opencode/skills/`. Write one compact structured summary at a checkpoint; no raw chat turns, no full diffs, no patient data, no secrets.
- `pharmasoins-dev` is invite-only. A strictly non-secret, non-PHI, verified summary may be shared to its Shared Working Memory only when the operator asks; never publish to Verifiable Memory.
- Never put development memory in `inbox/`, `clippings/` or the Obsidian source intake folder.
- The clinical `aipharmagent` graph stays strictly separate: read-only SWM retrieval for the product, never development writes, and never relax the clinical server's hardcoded graph.
