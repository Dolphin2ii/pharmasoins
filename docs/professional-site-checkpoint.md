# Professional site and contribution checkpoint — 2026-10-30

## Public purpose and copy

The French homepage describes a free collaborative knowledge base for Québec pharmacists, agent connection for clinical reference and follow-up, care quality and workflow support, and the primacy of pharmacist clinical judgment. Access still requires a privately provided reader token and a compatible client. No anonymous access, open-data licence, universal client compatibility, completed clinical corpus or clinical certification is claimed.

OPQ/INESSS/RAMQ source roles and the supplementary role of Réclamacie were checked against retrieved sources. See `public-claims-audit.md`. No specific dose, billing code, treatment instruction or current authorization is published on the landing page. The source audit does not guarantee all publisher pages are current; it identified stale OPQ wording and inaccessible RAMQ originals.

## Réclamacie

Targeted local inventory found 47 publicly served PDFs; the bounded ingestion manifest includes nine exact toolbox PDFs only. Original public URL, SHA256, size and page count are recorded. Legacy WM lacked original URL provenance for those imports. Read-only live checks found toolbox content in WM and no toolbox content in SWM. No unreviewed material was promoted to make the UI look complete.

The scheduler now attempts all nine manifest entries before the foundation loop. Oversized or PHI-screened documents remain blocked. SHA mismatch requires explicit manifest review rather than silently ingesting changed unreviewed bytes. See `reclamacie-corpus.md` for constraints and ownership/rights review.

## Clinical case checks

Six synthetic, nonidentifying scenarios exercise eight requirement searches. All live searches returned no reviewed evidence, so the result is `web-research-needed`. Mocked tests exercise graph sufficiency, unsafe evidence rejection and injected web fallback. Actual INESSS/OPQ browsing and a narrow reference-answer trace are documented in `clinical-case-testing.md`; the CLI itself has no browser configured. Neither automated clinical answers nor treatment correctness were certified.

## Consented contributions

The authenticated writer supports a separate conversation-excerpt mode. Explicit participant consent and no-identifying-data confirmations are enforced server-side. Its primary provenance is always an unverified contribution URN, not an official source URL. Direct promotion of that URN is rejected even with otherwise passed human-review flags. Corrections require separately corroborated source evidence, then qualified review. No automatic conversation harvesting or mutation of existing shared evidence is implemented.

Validated curator warning summaries can inform discovery priorities, but raw discussions do not enter the discovery report or prompt. A synthetic browser submission successfully produced a private WM contribution receipt. This is workflow verification, not a real pharmacist contribution or clinical evidence.

## Deployment checks

- Updated homepage and writer deployed.
- Desktop 1440px and mobile 390px checks passed with no horizontal overflow or page JavaScript errors.
- Fixed a stale CDN writer script by changing its versioned asset URL; contribution browser test then passed.
- Service definition updated and systemd validation passed.

Remaining gates: qualified source/clinical/privacy review, lawful source reuse, blocked PDF extraction, current RAMQ billing access, and successful nonempty retrieval from genuinely approved SWM evidence.
