# PharmaSoins Development Handoff (`agy` Migration)

**Repository:** `https://github.com/pharmasoins/pharmasoins` (private)  
**Handoff Branch:** `handoff/agy-migration` (frozen from local `ux/founder-redesign-s3-s5`, 28+ commits ahead of `origin/main`)  
**Production Branch:** `main` (at `c611fe29` — **auto-deploys to `https://pharmasoins.ca` via Cloudflare Pages `pharmasoins-git`**)

---

## 1. Project Overview & Stack

PharmaSoins is a Québec pharmacy consultation intake, encrypted relay, pharmacy dashboard, and reference-library platform built with **Node.js 22 (ESM)**, **Cloudflare Pages**, **Cloudflare Workers + D1 + Durable Objects**, and **vanilla HTML/CSS/JS** (zero frontend build bundler).

### Key Directories & Entry Points

- **`site/` -> `dist/` (Static Web App & Assets):** Built by `scripts/build-pages.mjs` (writes `dist/`, `_headers` with strict CSP, and `_routes.json`).
  - Public & landing pages: `site/index.html`, `site/patient.html`, `site/professionnel.html`, `site/documents.html`, `site/conditions.html`, `site/agent.html`
  - Patient consultation & QR flow: `site/intake.html` (`site/intake.js`, `site/intake.css`), `site/remise.html` (`site/remise.js`, `site/consultation-handoff.js`, `site/consultation-handoff-copy.js`), `site/demandes.html`
  - Pharmacy onboarding, auth & dashboard: `site/register.html` (`site/register.js`), `site/connexion.html` (`site/connexion.js`), `site/tableau.html` (`site/tableau.js`), `site/staff.html` (`site/staff-discovery.js`)
  - Shared UI/theme: `site/styles.css`, `site/theme.js`, `site/site.js`
- **`functions/` (Cloudflare Pages Functions):**
  - `functions/relay/v1/[[path]].js` — proxies `/relay/v1/*` to the bound `RELAY` Worker service
  - `functions/status.js` — status endpoint
  - `functions/mcp.js` — MCP endpoint proxy
- **`cloudflare/` (Workers, D1 Migrations & Durable Objects):**
  - `cloudflare/worker/index.mjs` — `pharmasoins-relay` Worker (`cloudflare/wrangler.toml`, `cloudflare/migrations/0001_relay.sql`–`0002_demo_isolation.sql`)
  - `cloudflare/worker/consultation.mjs` — `pharmasoins-consultation` default-off Worker (`cloudflare/wrangler.consultation.toml`)
  - Consultation handlers: `cloudflare/worker/consultation-handoff.mjs`, `cloudflare/worker/consultation-cases.mjs`, `cloudflare/worker/consultation-phone.mjs`, `cloudflare/worker/consultation-places.mjs`
  - Consultation D1 migrations: `cloudflare/consultation-migrations/0001_handoffs.sql` through `0009_consultation_appointments.sql`
  - Core relay handlers: `cloudflare/worker/pharmacy.mjs`, `cloudflare/worker/authority.mjs`, `cloudflare/worker/readiness.mjs`, `cloudflare/worker/terms.mjs`, `cloudflare/worker/util.mjs`
- **`clinical/`, `relay/`, `connector/` (Local Pharmacy Connector, Shared Crypto/Validation & Wave 3 Staff App):**
  - Shared browser/Worker modules: `clinical/shared/envelope.mjs`, `clinical/shared/ramq.mjs`, `clinical/shared/phone.mjs`, `clinical/shared/ics.mjs`, `clinical/shared/relay-browser.mjs`, `clinical/shared/submission-id.mjs`
  - Windows-hardened local connector: `connector/win-security.mjs`, `connector/server.mjs`, `connector/cli.mjs`, `connector/restore.mjs`
  - Separate Wave 3 clinical staff workflow/calendar: `clinical/consultation/`
- **`server.mjs`, `scripts/`, `kg/` (PharmaSoins Context Graph / MCP / Curator):**
  - Read-only MCP server and curation pipeline for the `aipharmagent` graph, deployed separately on the Linux host (`192.168.4.199:/root/aipharmagent-cg`, mirrored in `brxtrac/aipharmagent-cg`).
- **Canonical Repo Docs:** Read `AGENTS.md`, `docs/dev-memory.md`, `docs/features.md`, and `cloudflare/README.md` first.

---

## 2. Local Setup & Verification (Windows PowerShell)

**Prerequisites:** Node.js `22` (for `node:sqlite` + Miniflare/`workerd`), Git, `gh` CLI authenticated as `brxtrac`, and Playwright browsers (for browser suites).

```powershell
# 1. Install locked dependencies
npm ci

# 2. Syntax-check all JS/MJS files and build static Pages output into dist/
npm run check

# 3. Start local production-identical preview (localhost + Miniflare D1)
# Default port is 8788; recent dev testing used 8795 (localhost) and 8796 (LAN HTTPS).
$env:LOCAL_PREVIEW_PORT = "8795"
node scripts/local-preview.mjs serve

# Optional LAN HTTPS preview (separate terminal, using your LAN IPv4):
$env:LOCAL_PREVIEW_LAN_PORT = "8796"
node scripts/local-preview.mjs serve-lan --lan-host 192.168.7.190
```

- **Local preview seed data:** Seeded synthetic pharmacy account `514-555-0100` has one fictional claimed case and confirmed appointment for `/tableau`. Simulated OTP codes log to stdout and gitignored `.local-preview-otp.log`.
- **Running tests (MUST set a short `TEMP`/`TMP` on Windows so `workerd` SQLite can open DB files):**

```powershell
$env:TEMP = "C:\tmp\ps"
$env:TMP  = "C:\tmp\ps"
New-Item -ItemType Directory -Force C:\tmp\ps | Out-Null

# Portable CI test suite (excludes dedicated Linux-host tests in test/host-only-tests.txt)
npm run test:ci

# Focused site, public UX, S3-S5A consultation, and legal tests (86/86 passing at freeze):
node --test test/site.test.mjs test/site-comment.test.mjs test/staff-ux-s1.test.mjs test/redesign-copy.test.mjs test/public-ux.test.mjs test/intake-locale-ux.test.mjs test/consultation-s3.test.mjs test/consultation-s4.test.mjs test/consultation-s5a.test.mjs test/cloudflare-legal.test.mjs

# Passing consultation Playwright suites (Playwright required):
node test/consultation-s5a-browser.mjs
node test/consultation-s4-browser.mjs
node test/consultation-handoff-browser.mjs
```

---

## 3. Current State

### Working (Verified at Freeze on `handoff/agy-migration`)
- `npm run check` passes (`54` entries written to `dist/`) and `86/86` focused unit/integration tests pass (`site`, `site-comment`, `staff-ux-s1`, `redesign-copy`, `public-ux`, `intake-locale-ux`, `consultation-s3`, `consultation-s4`, `consultation-s5a`, `cloudflare-legal`).
- **S1–S5A Consultation Redesign:**
  - Modernized landing page (`site/index.html` with `styles.css?v=20261130-s5a-r4`) placing **Patient** and **Pharmacien** on the same lane, adding Bill 67 & About sections, and replacing `#theme-select` with a `#theme-toggle` light/dark button (`site/theme.js`, `site/intake.js`).
  - 8-locale patient intake (`site/intake.html`, `site/intake.js`) with S3 RAMQ/phone rules (derived sex stays client-side only), live `XXX-XXX-XXXX` phone auto-format, and field-level `autocomplete`.
  - S4 48-hour QR/draft lifecycle (`cloudflare/consultation-migrations/0006_consultation_s4_lifecycle.sql`), pre-claim edit/delete, post-claim addenda, and server-authoritative QR renewal (`site/remise.js`, `site/demandes.html`).
  - S5A scan-only QR flow (guest preview removed; `0008_consultation_s5a_cleanup.sql` drops preview tables), `/register` paired desktop rows + optional fax formatting + opt-in address autocomplete, and `/tableau` with `Horaire`, lower-right monthly confirmed-appointment calendar (`0009_consultation_appointments.sql`), and `Historique`.

### Partially Implemented / Pending
- **Google Places API (New) on `/register`:** `cloudflare/worker/consultation-places.mjs` works with deterministic `PLACES_STUB=1` in local preview. Live Google calls return `403 ACCESS_DENIED` until Places API (New) and billing/key restrictions are enabled in Google Cloud for `GOOGLE_PLACES_API_KEY`.
- **Open-Slot / Patient Self-Booking:** Currently lives only in the separate clinical `calendar_blocks` service (`/api/calendar/staff`), not wired into D1 `/tableau`.
- **Production Release Gates (ON HOLD — `main` untouched at `c611fe29`):** Law 25 EFVP (PIA), finalized legal operator & Privacy Officer (RPRP), Québec counsel review of `site/conditions.html` and OPQ/RAMQ/LRSSS boundaries, verified D1 purge/backups, named-staff MFA / Telnyx SMS OTP (open GitHub PR `#92` on `feat/telnyx-sms-otp`), and clinical pharmacist review.
- **Donations (`/soutenir`):** Research complete; awaiting founder choice between Québec OBNL + Zeffy (`0%` fee) vs sole-proprietor Stripe Payment Link (outbound hosted link only, off patient care screens).

### Known Bugs, Failing Tests & Test Gaps
- **Stale Playwright Selectors (Will Fail Until Updated):** After the latest `#theme-toggle` and `site/index.html` update, `test/browser-check.mjs`, `test/redesign-browser.mjs`, and `test/relay-intake-browser.mjs` still assert `#theme-select` (and `test/browser-check.mjs` checks removed `Pour les équipes` heading).
- **Windows ACL Preflight Block:** `test/relay-intake-browser.mjs` aborts at `connector/win-security.mjs` (`protected-root-parent-acl-too-open`) under default Windows user profile parent ACLs.
- **5 Logged S5A Unit Test Gaps:** Missing assertions for blocked `sessionStorage` claim continuity, seeded stale `ps_consultation_contact_v1` cleanup, legacy `fullName` fallback display row, strict `dueDate` rejection, and allergy `None`/`Yes` preservation across locale switches.
- **Minor Doc & Comment Lag:** `docs/dev-memory.md` and `docs/features.md` have not yet been updated for S1–S5A; comment above `archive()` in `cloudflare/worker/consultation-handoff.mjs` still mentions returning the decrypted form even though `archive()` omits `form`.
- **Open GitHub PRs:** `#76`, `#78`, `#80`, `#81`, `#82`, `#84`, `#86`, `#88` (ancestors/superseded by `handoff/agy-migration`) and `#92` (`feat/telnyx-sms-otp`, separate branch to reconcile).

---

## 4. Immediate Next Tasks

1. **Update Browser Test Selectors & Run Full Playwright Matrix:**
   - Replace `#theme-select` and legacy home-page heading checks in `test/browser-check.mjs`, `test/redesign-browser.mjs`, and `test/relay-intake-browser.mjs` with `#theme-toggle` and the new landing structure.
   - Re-run all browser suites across desktop (`1440px`) and mobile (`390px`, `320px`) in light and dark themes.
2. **Close S5A Test Gaps & Sync Canonical Docs:**
   - Add the 5 missing S5A regression assertions in `test/consultation-s5a.test.mjs` and `test/consultation-s4.test.mjs`.
   - Sync `docs/dev-memory.md`, `docs/features.md`, and the stale comment on `archive()` in `cloudflare/worker/consultation-handoff.mjs`.
3. **Verify Live Google Places API (New) on `/register`:**
   - Once the founder enables Places API (New) + billing in Google Cloud, test `cloudflare/worker/consultation-places.mjs` and `site/register.js` with `GOOGLE_PLACES_API_KEY` set and `LOCAL_PREVIEW_PLACES_STUB` unset.
4. **Full Pre-PR Audit, Telnyx OTP Reconciliation & PR to `main`:**
   - Once the founder signs off on local UI/flow, run `npm run test:ci`, security/privacy audit, and code review across `handoff/agy-migration`, reconcile PR `#92` (`feat/telnyx-sms-otp`), open a PR into `main`, and verify `https://pharmasoins.ca` only after production gates are cleared.
5. **Founder-Authorized Product Additions:**
   - Wire open-slot / patient self-booking from `clinical/` into `cloudflare/worker/consultation-cases.mjs` + `site/tableau.js` if requested; add a static `site/soutenir.html` outbound donation page once entity/processor is chosen.

---

## 5. Constraints & Gotchas

- **Never push unreviewed work directly to `main`:** Pushing to `origin/main` triggers live deployment of `https://pharmasoins.ca` via Cloudflare Pages (`pharmasoins-git`).
- **Strict Content Security Policy (`scripts/build-pages.mjs`):** `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` plus `Referrer-Policy: no-referrer`. Never add inline scripts, inline event handlers, or external scripts/iframes.
- **Windows Short `TEMP`/`TMP` Requirement:** Miniflare/`workerd` D1 tests fail with `SQLITE_CANTOPEN` (`_ec == 14`) if `TEMP` points to a long Windows path; always set `TEMP` and `TMP` to a short path like `C:\tmp\ps`.
- **Git & Attribution Rules:** Use `git` and `gh` CLI signed in as `brxtrac`. Never commit `.env` files, real patient data, personal phone numbers, or any AI-tool co-author trailers.
- **Clinical & Privacy Boundaries:** Keep clinical DKG graph ID `aipharmagent` read-only SWM with zero PHI; derived RAMQ sex stays client-side only; keep `ACTIVATION_POLICY = "synthetic-only"` and `CONSULTATION_MODE = "off"` in config until release gates pass; use **PharmaSoins** in user-facing text and **PharmaSoins context graph** for the DKG graph.
- **Ports:** Local preview defaults `127.0.0.1:8788` (`LOCAL_PREVIEW_PORT`, recently `8795`) and LAN HTTPS `8789` (`LOCAL_PREVIEW_LAN_PORT`, recently `8796`); Linux MCP port `27133`.
- **Required Environment Variable Names (No Values):**
  - **Cloudflare Worker / Pages (`cloudflare/wrangler*.toml` & workers):** `OPERATOR_TOKEN`, `GOOGLE_PLACES_API_KEY`, `PLACES_STUB` (local stub only — never set in prod), `PUBLIC_ORIGIN`, `ACTIVATION_POLICY`, `DEMO_NOTICE`, `DEMO_ACCESS_TOKEN`, `DEMO_EXPIRES_AT`, `REQUEST_TTL_MS`, `BODY_LIMIT_BYTES`, `INFLIGHT_PER_PHARMACY`, `CONSULTATION_MODE`, `CONSULTATION_PHARMACY_MODE`, `CONSULTATION_DERIVATION_KEY`, `CONSULTATION_ENCRYPTION_KEY`, `CONSULTATION_EXPIRES_AT`, `CONSULTATION_FIXTURE_CASE_MINUTES`, `CONSULTATION_FIXTURE_DRAFT_MINUTES`, `CONSULTATION_FIXTURE_RECOVERY_MINUTES`, `FIXTURE_WRITE_KEY`, `REGISTRATION_REQUESTS_MODE`.
  - **Local Preview (`scripts/local-preview.mjs`):** `LOCAL_PREVIEW_PORT`, `LOCAL_PREVIEW_LAN_PORT`, `LOCAL_PREVIEW_PLACES_STUB`, `LOCAL_PREVIEW_DEMO_PHONES`, `LOCAL_PREVIEW_CASE_MINUTES`, `LOCAL_PREVIEW_DRAFT_MINUTES`, `LOCAL_PREVIEW_RECOVERY_MINUTES`, `LOCAL_PREVIEW_TLS_DIR`.
  - **Linux DKG / MCP Host (`server.mjs`, `.env.example`):** `DKG_API_URL`, `DKG_API_TOKEN`, `AIPHARM_GRAPH_ID`, `AIPHARM_MCP_PORT`, `AIPHARM_MCP_HOST`, `AIPHARM_MCP_PUBLIC_URL`, `AIPHARM_WRITER_PASSWORD_HASH`, `AIPHARM_OWNER_TOKEN`, `AIPHARM_READER_TOKEN`, `AIPHARM_ALLOWED_HOSTS`, `AIPHARM_TRUSTED_PROXIES`.
