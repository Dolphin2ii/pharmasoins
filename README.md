# PharmaSoins

**Gratuit à perpétuité · Open source (Apache 2.0) · Zéro donnée patient sur nos serveurs · Auditable et forkable.**

PharmaSoins est une plateforme québécoise libre pour la pratique clinique en pharmacie (accueil patient par code QR, tri clinique et calculateurs déterministes, coffre chiffré local sur le poste de travail de la pharmacie, et **PharmaSoins context graph** public et traçable accessible via MCP).

## Architecture de souveraineté locale

- **Site Web public (`https://pharmasoins.ca`) :** Héberge uniquement l’interface publique, l’annuaire **public** des pharmacies participantes (nom, téléphone, télécopieur, adresse, heures d’ouverture) et un relais chiffré de bout en bout à courte durée de vie — **aucun dossier patient n’est jamais stocké sur les serveurs PharmaSoins**, et aucune donnée n’est vendue ni utilisée pour entraîner une IA.
- **Poste de travail de la pharmacie (100 % local) :** Les dossiers patients, évaluations cliniques et sauvegardes restent chiffrés localement sur l’ordinateur ou le dossier partagé contrôlé par la pharmacie. Voir [l’architecture de souveraineté locale](docs/local-sovereignty-architecture.md).
- **Serveur MCP public du PharmaSoins context graph (`/mcp`) :** Accès public en lecture seule (Streamable HTTP, graphe `aipharmagent`) connectant n’importe quel harnais IA (Claude, OpenCode, OpenChamber, Cursor, clients locaux Ollama, etc.) à des sources québécoises traçables et vérifiables — sans jamais envoyer de données nominatives.

## Live & Fork Entry Points

- `https://pharmasoins.ca/` — Public portal, setup instructions, and architecture overview.
- `https://pharmasoins.ca/patient.html` & `/formulaire` — Patient consultation intake & QR handoff.
- `https://pharmasoins.ca/equipe` & `/tableau` — Pharmacy workspace & local encrypted workflow.
- `https://pharmasoins.ca/llms.txt` — Machine-readable setup contract for AI clients.
- `https://pharmasoins.ca/mcp` — Public read-only Streamable HTTP MCP (`graph_info`, `list_topics`, `search_evidence`, `get_evidence`, `search_catalog`, `get_document`, `search_products`, and bounded diagnostic `search_graph`; optional bearer token for dedicated reader or owner `stage_source`).
- Owner source intake uses authenticated `stage_source` or CLI (`scripts/intake.mjs`); limit: manual files up to 50 MiB, remote downloads and text up to 8 MiB.
- See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) to fork, audit, run locally, or contribute clinical protocols and translations.

Reader and owner tokens plus the writer password hash live only in private `.env`. Never distribute owner/node credentials. This service uses bearer authentication for privileged roles (public read access on `/mcp` needs no token), **not OAuth**.

Daemon access uses one explicit `DKG_API_TOKEN` from private `.env`; there is no generic `~/.dkg/auth.token` fallback. Anyone holding it can act as node operator, so it stays out of clients, logs and Git and is not copied elsewhere.

## Development continuity

Start with [AGENTS.md](AGENTS.md), [development memory](docs/dev-memory.md) and the [feature inventory](docs/features.md). Keep these curated local notes outside clinical intake; update them after meaningful work. No DKG development mirror or backup is configured by these files. This repository is built for open auditing and forkability; any Git clone or fork is not a backup of excluded private originals, patient data, credentials or runtime state.

## Local setup

Requires Node.js 20 or newer. PDF and OCR paths also need `pdftotext`, `pdfinfo`, `pdftoppm` and `tesseract`.

```bash
cp .env.example .env   # replace every blank placeholder; never commit .env
npm ci
npm test
npm run check
```

The example file contains placeholders and local bind defaults only. Production tokens, the writer password hash and node credentials stay in an untracked `.env` with private permissions.

## Pipeline

1. Writer, owner MCP, official collector, or dedicated Obsidian folder supplies a professional public source.
2. Intake preserves private raw content, source SHA-256, acquisition time, page and segment references. PDF text extraction and French/English image OCR are bounded. Scanned/mixed PDFs needing OCR are capped at ten pages; split larger scans. Drafts and successful receipts stay in `inbox/` with private permissions.
3. Draft triples enter **working-memory only**. Completed receipts make replay idempotent. Identical failed partial writes safely retry using RDF-set semantics. A deposit is private and is neither acceptance nor immediate publication.
4. `aipharmagent-curator` is a separate tool-denied OpenCode/OpenChamber agent. The bounded queue supplies untrusted source evidence and validates exact quotations/page references. It writes `review-needed` proposals, never approvals.
5. Separately, deterministic automatic publication checks require validated structure, exact source support, complete provenance, privacy, source-specific reuse rights, and duplicate/version handling; blocked or unresolved material stays private. Any automatically published package carries the exact label `automatically curated; not human verified`. Separate optional human verification is bound to the exact payload and is never fabricated. For legacy reviewed packages, a named human reviews clinical accuracy, source validity, and privacy; promotion requires a payload-bound review receipt with `reviewStatus: "reviewed"` and `needsHumanReview: false`, plus a source quotation. Contributions remain stricter: they cannot be promoted directly, and a human must independently obtain and verify official source material. Automated privacy screening is an additional heuristic gate, not proof of anonymization. `curate.mjs` writes a separate immutable reviewed asset before sharing, so stale source-draft triples cannot leak into the promoted asset. See `docs/review.md` for preparing structured proposals.
6. Readers query **shared-working-memory only** and never fall back to private drafts. Automatically curated excerpts are not human verification; the pharmacist assesses applicability at use time. Shared content is not a prescribing or reimbursement decision engine.

Automated PHI screening is heuristic, not anonymization. Never submit patient records. Blank patient forms may be refused. No patient-data bypass exists for official websites.

## Continuous inputs

`official-sources.json` contains bounded INESSS/RAMQ discovery filters. INESSS indexes and PDFs were fetched successfully. RAMQ returns HTTP 403 from this host; errors are reported and retried, never counted as success. Manually downloaded RAMQ PDFs go through the CLI intake or the Obsidian folder; preserve their official URL when using CLI `--source`.

The only Obsidian input is `/home/miniclaw/Documents/notebot/AI PharmAgent/`. Put public professional clips, PDFs, images, or text directly inside this folder. PDF/images allow 50 MiB; text/HTML allow 8 MiB. Extraction and OCR limits still apply. README, hidden files, subfolders, symlinks, and all other vault folders are ignored. Do not put personal or patient information there. This dedicated folder is a narrow user-requested exception to the vault's older general project-dump exclusion.

`aipharmagent-ingest.timer` runs approximately every six hours with jitter: vault intake, provenance-preserving PL67 primary-text extraction, then the [coverage-driven foundation loop](docs/foundation-loop.md). The curator reviews gaps and collection failures, prioritizes trusted discovery targets, collects WM drafts, extracts two documents, prepares review packages, attempts deterministic automatic publication for eligible sources, and resolves source-specific reuse before refreshing coverage and backlog inventory. Scheduled publication never invents approval; exact-payload human verification remains separate and optional. Independent input failures are logged while remaining stages continue. Units are in `deploy/`; existing marketing/TRACaBot services are not changed.

```bash
npm test
npm run check
node --env-file=.env scripts/intake.mjs --file /path/guide.pdf --source https://www.inesss.qc.ca/path/guide.pdf
node --env-file=.env scripts/intake.mjs --url https://www.inesss.qc.ca/path/guide.pdf
node --env-file=.env scripts/collect.mjs --dry-run
node --env-file=.env scripts/collect.mjs --limit=10 --max-pages=20
node --env-file=.env scripts/vault.mjs --dry-run
node --env-file=.env scripts/vault.mjs --limit=10
node --env-file=.env scripts/review-queue.mjs --max=2
node --env-file=.env scripts/curate.mjs --dry-run --slug REVIEWED_DROP
journalctl -u aipharmagent-ingest.service -n 100 --no-pager
systemctl list-timers aipharmagent-ingest.timer
```

CLI scripts do not load `.env` implicitly; use `--env-file`. Locks prevent overlap. Shared loop/publication locks use `/usr/bin/flock`: the kernel releases them when the holder exits, and the lock file is never deleted or rewritten by this code. Stop old loop services before deploying flock-based code, and never replace or delete a live lock file; a path replacement creates a different inode and is unsupported. Never delete live locks or private intake receipts.

## Operations and limits

MCP: `aipharmagent-mcp.service`, bridge bind `172.18.0.1:27133`. Static site deploy: copy public HTML/CSS/JS/llms.txt only to `/root/npm/data/aipharmagent.com/`; never copy `.env`, `inbox`, collector state, or vault content. Record `sha256sum` of the source and live copies, keep the previous live copy until the byte match passes, and roll back by restoring that copy. Nginx locations: `site/nginx-mcp.conf`. Restart only pharmacy service for code changes.

Nine legacy clinical toolboxes remain unreviewed in WM. Verified corpus checkpoint: 25 official INESSS/PL67 document versions and extracts, 133 cited segments; clinical proposals include 42 candidates awaiting human review. Primary legal extracts preserve original PDF page references and hashes. These counts are an initial checkpoint, not a permanent coverage claim. Automatically curated source-backed excerpts have been published in SWM and verified through SWM-only retrieval at a dated checkpoint; they carry the exact label `automatically curated; not human verified`. That checkpoint is not current inventory, clinical coverage or human verification. Clinical readiness requires qualified human review and wider source coverage, including a working RAMQ acquisition route.

## Security reporting

Do not include credentials, patient identifiers, private source originals or confidential clinical material in issues, commits, logs or review prompts. Report security or privacy concerns privately to the repository owner (`brxtrac`) with a minimal synthetic reproduction. No bug bounty, response SLA or compliance certification is offered.

## Licence

Project-owned source code and documentation are licensed under the [Apache License 2.0](LICENSE), copyright 2026 PharmaSoins / brxtrac and contributors.

The Apache 2.0 licence does not apply to third-party documents, quotations, excerpts, datasets or source originals. Those materials retain their own attribution, reproduction and noncommercial terms, including INESSS and OPQ restrictions. Nothing in this repository relicenses them, grants permission for commercial use, or turns automatically curated excerpts into human-verified or clinically certified content. See `site/documents.html#collaboration` and the source-specific rights records before redistributing any excerpt.
