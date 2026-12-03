# AI PharmAgent development memory

## 2026-12-03: Apache License 2.0 switch, live GitHub labels & simplified `/don` page

**Status: branch `feat/donation-page-apache2` from `origin/main` (`d694d8d`); local verification passed; preparing commit and push to `origin/main` (`pharmasoins/pharmasoins`). Note: only `origin` (`pharmasoins/pharmasoins`) is configured in this Windows checkout (`brxtrac/aipharmagent-cg` is not a configured remote here).**

- **License switch to Apache License 2.0 & live GitHub labels (`LICENSE`, `package.json`, `README.md`, `site/{index,patient,professionnel,agent,documents,conditions,connexion,inscription,tableau}.html`, `site/site-lang.js`, `site/llms.txt`):** Replaced MIT License with verbatim Apache License 2.0 (`http://www.apache.org/licenses/LICENSE-2.0`) while retaining the explicit carve-out that third-party documents, excerpts, and datasets keep their own terms; updated `package.json` (`Apache-2.0`), `README.md`, `site/index.html`, `site/documents.html`, `site/llms.txt`, and `site/site-lang.js` (bumped `site-lang.js?v=20261203-v3` across public pages). Removed stale `GitHub (bientôt public)` / `GitHub (opening soon)` / `Aucun dépôt public` wording now that the repository is live.
- **Donation page redesign (`site/don.html`, `site/don.js`, `site/styles.css`):** Replaced `DONATION_COSTS` and the `Transparence` cost-breakdown table with a mission/values card (free, non-profit, Apache 2.0 open source; universal healthcare access, no vendor lock-in, interprofessional collaboration, expanding pharmacy scope; brief note on ongoing time/costs supporting continuous improvements, bug fixes, and user-requested features). Simplified `Virement Interac` and `Carte, Apple Pay ou Google Pay` cards (removed `0 % de frais`, `Méthode 1/2`, and Stripe fee footnotes; added `formatShortCad` for `Donner 10 $` / `Donate $10`), added a `Merci` card with `contact@pharmasoins.ca`, replaced the heavy `Avis fiscal et juridique (ARC / Revenu Québec)` block with a concise `À propos des dons` note, wrapped all `@pharmasoins.ca` addresses in `<!--email_off-->`, bumped `don.html` stylesheet (`styles.css?v=20261203-don`) and script (`don.js?v=20261203-v3`), and removed dead CSS rules while fixing `.don-copy-btn.is-copied`/`.don-copy-status` dark-mode contrast tokens.
- **Verification (local Windows worktree):** `npm run check` exit 0; 10 unit suites (`don-checkout`, `site-comment`, `site`, `landing-i18n`, `pages-build`, `public-ux`, `cloudflare-legal`, `redesign-copy`, `intake-locale-ux`, `intake-tracking-link`) **106/106 pass**; Playwright `test/browser-check.mjs` **556/556 (0 failed)**; `test/redesign-browser.mjs` **PASS**; custom Playwright `/don` check across `1440`/`768`/`390`/`320` px in light & dark mode **PASS** (0 overflow, 0 runtime errors, `>=44px` interactive buttons/nav targets, `>=14px` fine print, 0 `auditRenderedContrast` failures, FR/EN toggle + monthly + preset + copy verified); `git diff --check` clean. Live Cloudflare Pages deployment verification pending push.

## 2026-12-02: Unified `8795` clinical dossier overhaul, biometrics unit auto-detection, `/remise` notifications, local zero-PII MCP graph & `/don`

**Status: branch `t3/s5a-polish-and-tests` merged with `origin/main` (`aaf9eab`), pushed to `origin`, and opened as PR `#94` (`https://github.com/pharmasoins/pharmasoins/pull/94`) with CI fixes applied; `main` unchanged and production flags kept safe (`CONSULTATION_MODE = "off"`, `ACTIVATION_POLICY = "synthetic-only"`).**

- **Shared clinical engine, unit auto-detection, D1 migration & Worker APIs (`clinical/shared/clinical-metrics.mjs`, `cloudflare/consultation-migrations/0011_clinical_dossier.sql`, `cloudflare/worker/{consultation-cases,consultation-handoff,consultation-email,consultation-places}.mjs`, `relay/server.mjs`):** Extracted zero-import clinical arithmetic (`LAB_PANELS` 8 Québec panels, `calculateBmi`, `calculateClCr`, race-free `calculateEgfrCkdEpi2021`, `calculateFrs`, `computeDashboardMetrics`), added Réclamacie-aligned Québec biometric parsing and dual formatting (`KG_PER_LB`, `CM_PER_IN`, `parseWeightInput`, `parseHeightInput`, `formatWeightDual`, `formatHeightDual`) plus `/relay/v1/clinical-metrics.js` static relay mapping, structural zero-PII AI scrubbing (`buildZeroPiiAiBrief` including scrubbed conditional free-text details), DKG v10 `pharm:ClinicalCase` JSON-LD projection (`pharm:caseCode`, `pharm:patientLinkId`, `pharm:dkgUal: null`, `publishStatus: 'local_only'`), and `buildLocalPharmacyCopy`. Migration `0011` adds `case_code` (`PS-XXXX-XXXX`), `patient_link_id` (`PAT-XXXXXXXX`), `patient_key_hash`, and encrypted `clinical_ciphertext`. Worker adds 7-step `computeAutoWorkflowSteps` (including `intervention`), `409 patient-form-immutable` against reopening `patient_form`, `pharmacy-case-clinical`, `pharmacy-case-patient-link` (explicit link/split), `pharmacy-case-email-summary`, `email-receipt`, `pharmacy-ai-queue` (with `missedPl67Candidates`), `pharmacy-case-ai`, wait position + read-only `interventionSummary` on `patient`/`followup`/`saved`, and zero-PHI Resend email delivery (`consultation-email.mjs`, simulated cleanly under `isolated-fixtures`).
- **Intake, Places autocomplete, biometric unit conversion & patient tracking/notifications (`site/{formulaire,remise,demandes}.html`, `site/{intake,remise,demandes,consultation-followup-copy}.js`, `clinical/consultation/{schema,handoff-definition,i18n,intake-copy}.mjs`):** Fixed `/formulaire` address stub overriding free text (`intake.js` suppresses the suggestion list when `places.stub === true`, `local-preview.mjs` loads `.env`/`.dev.vars`, and `consultation-places.mjs` reports `places-auth-failed` on 401/403 with QC sublocality fallbacks); added `heightCm`/`weightKg` biometrics with `kg`/`lb` and `cm`/`in`/`pi-po` auto-detection, unit override pills and live dual readout on `/formulaire` and `/tableau`, conditional `smoking`/`alcohol`/`otherPharmacy`/`medsChanged`/`otcNatural` pills + stale detail clearing, and 5 simplified `PATIENT_INTENTS` while keeping all 8 `PL67_INTENTS` valid. Upgraded `/remise`, `/formulaire` receipt, and `/demandes` with the 911/811 banner, 7-step tracking bar, opt-in browser `Notification` + 30s/`visibilitychange` open-tab polling (`#patient-notify-btn` on `/remise`), wait position / confirmed appointment, read-only pharmacist intervention summary + print button, opaque email receipt button, and compact `YYYY-MM-DD HHhMM` timestamps.
- **`/tableau` dossier overhaul, local SQLite zero-PII Knowledge Graph MCP & `/don` (`site/tableau.{html,js}`, `site/consultation-display.js`, `site/intake.css`, `scripts/{pharmacy-graph,pharmacy-mcp,build-pages,local-preview}.mjs`, `.github/FUNDING.yml`, `site/{don,index,documents,agent}.html`, `site/llms.txt`):** Replaced the flat `<dl>` view with scannable clinical cards, safety chips, immutable `Rempli en ligne` / `Rempli au comptoir` form banner, sticky right 7-step clickable workflow rail (auto-detected, zero `Rouvrir` buttons), 1-click urgency pills, `Filtrer` & urgency sort, technician biometrics (including `lb`/`pi-po` auto-conversion)/vitals/8-panel labs + confirmation, live KPI score cards, PL-67 worksheet, split internal vs patient intervention summary, local/zero-PII AI/DKG JSON-LD previews, linked follow-ups without `(si requis)`, and longitudinal `PAT-XXXXXXXX` linking. Added local `node:sqlite` + FTS5 zero-PII Knowledge Graph (`scripts/pharmacy-graph.mjs`) and wired 4 graph tools (`sync_local_case_graph`, `query_patient_graph`, `search_case_graph`, `export_graph_jsonld`) alongside the existing 4 de-identified case/slot tools in `scripts/pharmacy-mcp.mjs`, documenting the 2-MCP separation in `site/agent.html` and `site/llms.txt`. Renamed `/soutenir` -> non-clinical `/don.html` (`dons@pharmasoins.ca` 0 % Interac + GitHub Sponsors 0 % + Québec Ko-fi/Stripe/Zeffy transparency) with `308` redirects from `/soutenir` and `/soutenir.html` and footer links only on `index.html` and `documents.html`.
- **Verification:** `npm run check` exit `0` (`57` `dist/` entries); **119/119** passing unit tests across 15 suites (`clinical-metrics`, `pharmacy-graph`, `consultation-email`, `consultation-calculators`, `dkg-compat`, `consultation-s3`, `consultation-s4`, `consultation-s5a`, `site`, `public-ux`, `pages-build`, `intake-locale-ux`, `staff-ux-s1`, `dashboard-overhaul`, `redesign-copy`); Playwright Chromium **PASS** on `consultation-s5a-browser.mjs`, `consultation-s4-browser.mjs`, `consultation-handoff-browser.mjs`, and `browser-check.mjs` (**556/556**, `0` failures); `git diff --check` clean; unified preview on `127.0.0.1:8795` serving HTTP 200 (and HTTP 308 `/soutenir -> /don`).

## 2026-12-01: French routes, configurable slot window, removed 30-min/test-pharmacy copy, overhaul & Windows verification

**Status: local branch `t3/s5a-polish-and-tests`; local preview only (`127.0.0.1:8795` and `127.0.0.1:8797`). No push, PR, deploy or DKG write; `origin/main` untouched and `pharmasoins-vaccination` untouched.**

- **French routes, configurable slot window & copy cleanup (`site/{formulaire,inscription,equipe,invitation}.{html,js}`, `scripts/{build-pages,build-central-pages,local-preview}.mjs`, `relay/server.mjs`, `clinical/consultation/{http,i18n,print-document,service,store}.mjs`, `clinical/public/consultation/{patient,staff}.js`, `clinical/shared/ics.mjs`, `clinical/collecte-server.mjs`):** Renamed public patient/staff routes to French (`/formulaire`, `/inscription`, `/equipe`, `/invitation`) with `308` redirects from legacy English slugs (including `_redirects` in `dist/`), added `/consultation/equipe`, `/consultation/invitation`, and `/consultation/impression/:id` local route aliases, added configurable `slotMinutes` (`10`, `15`, `20`, `30`, `45`, `60` via `#hours-slot-minutes` + dynamic `rangeBounds`), removed `Pharmacie de test — données fictives` defaults, removed the hardcoded 30-minute / non-guaranteed-time disclaimer across patient intake, consultation calendar/print/ICS, and eight-locale i18n, and fixed dark-mode `@media print` `.top` specificity in `site/intake.css`.
- **Patient intake UX overhaul & WCAG 1.4.11 UI border contrast (`site/{formulaire.html,intake.js,intake.css}`, `clinical/consultation/{schema,handoff-definition,intake-copy}.mjs`, `cloudflare/worker/consultation-places.mjs`):** `#private-sex` stays explicit (`Choisir` -> `female`/`male`/`other`/`undisclosed`, never prefilled/guessed from RAMQ); RAMQ stays unmasked while editing (`#private-ramq-century` replaces derived sex); paired `Allergies` / `Intolérances` use `<div role="group">` toggle pills (`button.toggle-pill[aria-pressed]`); date of birth uses `<input type="date">`; obsolete `preferences`, `clsc`, and `support` fields are removed; `productRecommendedBy` is hidden; stage 5 uses `#stage-finish`; and initial load focuses `document.body` without drawing a focus ring on the heading. `site/intake.css` adds `--ps-border-ui` (`#6F7F95` in light/print, `#8EA1BB` in dark/system-dark) on inputs, selects, textareas, `.secondary`/`.ghost`, `.month-head button`, and `.toggle-pill` to satisfy `>= 3:1` WCAG 1.4.11 UI border contrast while keeping `--ps-line` for decorative dividers.
- **Clinical staff dashboard & unified `/tableau` overhaul (`clinical/consultation/{store,service,http,i18n}.mjs`, `clinical/public/consultation/{theme-boot.js,staff.html,staff.js,consultation.css}`, `cloudflare/consultation-migrations/0010_dashboard_workflow.sql`, `cloudflare/worker/{consultation-cases,consultation-handoff}.mjs`, `site/tableau.{html,js}`):** Added pharmacy opening hours (`openingHours` + automatic slots and direct `startsAt` booking / 409 `block-unavailable` conflict handling), `moveBooking` rescheduling feedback on both `booking-message` and `calendar-message`, standalone multi-interval `Nouveau suivi` (`Rx #`, `Rx Ref #`, `Acte`, `Urgence`, interval days, planned count, initials), 6-step vertical workflow progress bar (`workflow_steps_json`, `urgency`), urgency color coding, light-default `#theme-toggle` aligned with the public palette, dark & `@media print` token fixes (`--on-green`, `--green`/`--green-soft`/`--orange*`/`--yellow*`, `button.theme-toggle` border, active `.collecte-btns` ink), restored `wireRamqAssist` and null-guarded removed overview/worksheet DOM helpers in `staff.js`, follow-up priority labels in `renderFollowUps`, multi-locale `queue-search-label` preservation in `renderDashboardChrome`, and Node `vm`-safe `JSON.parse(JSON.stringify(DEFAULT_HOURS))` in `site/tableau.js`.
- **Verification:** `npm run check` (`55` static entries written to `dist/`, exit 0); 15 core unit suites passed **`165/165`** (including `site`, `public-ux`, `pages-build`, `intake-locale-ux`, `intake-tracking-link`, `cloudflare-legal`, `consultation-handoff`, `consultation-s3/s4/s5a`, `dashboard-overhaul`, `staff-ux-s1`, `consultation-calendar`, `calendar-ics`, and `relay-e2e`); Playwright Chromium suites passed **`browser-check.mjs` (`556/556`, 0 failed)**, **`consultation-browser.mjs` (`470/470`, 0 failed)**, **`relay-intake-browser.mjs` (`251/251`, 0 failed)**, **`consultation-handoff-browser.mjs` (PASS)**, **`consultation-s4-browser.mjs` (PASS)**, **`consultation-s5a-browser.mjs` (PASS)**, and **`redesign-browser.mjs` (PASS)** (retired pre-S5A `test/register-geo-browser.mjs` excluded).

## 2026-11-30: Handoff migration to T3 Code — #theme-toggle, redesigned home, browser suites & S5A test-gap closure

**Status: local branch t3/s5a-polish-and-tests (branched from handoff/agy-migration df238a8); local preview only. No push, PR, deploy or DKG write; main untouched at c611fe29 and production release gates remain on hold.**

- `site/index.html` carries the founder landing redesign with cache-busters `styles.css?v=20261130-s5a-r4` and `theme.js?v=20261130-s5a-r4`: **Patient** and **Pharmacien** sit on the same lane, and the page adds How it works (`#comment-ca-marche`), Bill 67 (`#pl67`) and About (`#a-propos`) sections. The light-default sun/moon `#theme-toggle` button replaces `#theme-select` on all 14 public pages; the separate Wave 3 local staff app in `clinical/public/consultation/staff.html` retains `#theme-select`.
- The Playwright suites (`test/browser-check.mjs`, `test/redesign-browser.mjs`, `test/relay-intake-browser.mjs`) now assert `#theme-toggle` and the redesigned landing structure instead of the removed `#theme-select` and "Pour les équipes" heading. `site/styles.css` gained an `@media print` override with enough specificity to keep `.home` / `.landing-page` on light colours when printing from dark mode.
- Closed the five logged S5A regression test gaps in `test/consultation-s5a.test.mjs`, `test/consultation-s4.test.mjs` and `test/consultation-s5a-browser.mjs`: blocked `sessionStorage` claim continuity, seeded stale `ps_consultation_contact_v1` cleanup, the legacy `fullName` fallback display row, strict `dueDate` validation/rejection, and allergy `None`/`Yes` preservation across locale switches. The stale `archive()` comment in `cloudflare/worker/consultation-handoff.mjs` now matches the code, which omits `form`.
- On December 1, signed in to the synthetic local staff service at `/consultation/staff` and opened Horaire, Patients and Historique. The current branch descends from the reviewed build `3efd577`. The public `/tableau` serves the separate QR-claim workflow.
- Review follow-up verified the printed header and brand colors, the rendered dark palette, localized legacy name labels, allergy choice/detail visibility across eight languages, and sign-in when configuration fails. The tracking harness now loads the production draft-storage code.
- Windows verification on December 1 passed `npm run check` (54 build entries), all 75 S4/S5A/tracking tests, and seven browser suites. Public browser checks passed 556/556, consultation 468/468, and staff rights 119/119. Redesign, S4, S5A, and standalone handoff browser suites also passed. Relay intake stopped before browser startup with `protected-root-parent-acl-too-open`. The earlier full CI attempt encountered Windows POSIX/ACL failures and stalled in relay E2E. Full CI and relay browser verification remain open on a compatible host.

## 2026-11-30: S5A QR and renewal regression follow-up

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- Blocked `sessionStorage` no longer loses a pending claim: `/connexion` and `/register` keep the validated reference in page memory, carry `#r=` into `/tableau`, and add it to the register/connexion links. `/tableau` scrubs it once. Values read back from storage are re-checked against the 64-hex shape before they reach a link.
- `/intake` and `/demandes` clear the obsolete `ps_consultation_contact_v1` value on load, and `/documents` now says the old contact store is removed rather than promising an edit control. Legacy tracking success no longer writes the deleted `#tracking-safety` node.
- Retained-case renewal parses the stored payload leniently: the removed `shareConsent` key is accepted and a legacy pregnancy without a due date is kept without inventing one. New intake still requires the due date. Legacy owner/pharmacy displays show one `fullName` row, with shared labels restored in all eight locales.
- Owner Replace keeps `#case=` instead of `#r=`, so a refresh stays on the owner view. The allergy None/Yes decision is recognized across every localized none label when the language changes. An over-long phone number is no longer truncated into a different number on `/intake` or in the `/register` phone/fax fields.
- `scripts/local-preview.mjs` rewrites `patient` receipts too, so a renewed QR on 8795/8796 points at the local preview origin. A successful renewal also clears the stale consent message.
- `0008_consultation_s5a_cleanup.sql` drops `consultation_preview_grants`/`consultation_preview_attempts` on stores that ran the earlier 0007; 0007 itself no longer creates them. Verified with an isolated synthetic database in `consultation-s5a`.
- `/tableau` Horaire now counts dated appointments that the authenticated pharmacy sets on its own claimed cases, not receipt timestamps. The case detail can set, move or clear one appointment (`0009_consultation_appointments.sql` adds nullable `appointment_at`); the month badge and selected-day list use only confirmed appointments. Retained cases stay without a date, and no slot is invented. The Wave 3 open-slot/patient-booking flow stays in the clinical `calendar_blocks` service and is not wired to this D1 dashboard.
- Verification: `npm run check` exit 0; `consultation-s5a` 12/12; `consultation-s4` 13/13 (including the dated appointment set/clear and pharmacy scoping); `consultation` 28/28; `consultation-s3`/handoff/lifetime/public-ux/cloudflare-legal/intake-locale 35/35; `consultation-s4-browser` (including a fictional appointment on today's Horaire), `consultation-s5a-browser` and `consultation-handoff-browser` PASS. UI renewal on both 8795 and 8796 now renders a QR at that preview's own origin (the renewal receipt is preferred over the `patient` projection). The LAN `patient` response itself is also rewritten; 8795 still runs its old Worker process because a restart would reset the in-memory fixtures QA left, so its raw `patient` response keeps the apex URL while the UI and `followup` stay local.

## 2026-11-30: Pharmacy registration address search and `/tableau` schedule/history

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- `/register` gains an opt-in Google Places API (New) address search behind the Worker-only `GOOGLE_PLACES_API_KEY` secret. The browser receives only `places:{enabled,stub}` from `pharmacy-config`; the Worker calls `places:autocomplete` and Place Details server-side and maps `route`, `street_number`, `locality`, `administrative_area_level_1` and `postal_code` into the street/city/postal fields, accepting only Québec. Manual address entry and browser autocomplete remain the fallback. A local deterministic stub (`PLACES_STUB=1`, default in local preview when no key) supports founder testing without a Google key or call.
- `/register` phone and optional fax format live as `XXX-XXX-XXXX`; phone/fax, email/code reception and password/confirmation are compact paired rows on desktop and stack on mobile; city/province/postal use a compact three-column row. Both code labels now read “Réception du code d’authentification”. The password hint keeps only “Au moins 12 caractères.” and the authority attestation now says only “Je confirme être autorisé à inscrire cette pharmacie.”
- `/tableau` restores a default Horaire view with a lower-right month calendar, per-day consultation counts and a selected-day list, plus a Historique view. These use only the authenticated pharmacy’s `pharmacy-cases` records (`created_at`/`updated_at`), not invented appointment slots; the case detail, claim, settings and follow-up behaviour are unchanged. `pharmacy-cases` now returns `createdAt`.
- Verification (lightweight per the founder rule): `npm run check` exit 0; `consultation-s5a` 11/11 (including the Places stub); `cloudflare-legal`/site suites 33/33 and site/site-comment 25/25 after the r3 cache-buster; `consultation-s5a-browser` PASS; local Playwright smoke confirmed the stub suggestions fill `100 Rue Fictive, Montréal, H2X 1A1`, `514-555-0100`/`514-555-0199` formatting, same-row phone/fax on desktop, stacked at 390, zero overflow at 390/320, and a claimed case appearing in Horaire, the month count, Historique and Consultations.
- Google config: Worker secret `GOOGLE_PLACES_API_KEY`; local-only `PLACES_STUB=1`. Endpoints use Places API (New) with `X-Goog-Api-Key` and field mask `addressComponents,formattedAddress`; the project must enable Places API (New) and billing. No real Google call was made.
- Remaining: true appointment time slots are not in the S5A handoff schema; Horaire counts consultation records by receipt date and states that on the page. A real Google key, quota cap and key restrictions are pending the founder's secure key.

## 2026-11-30: S5A founder UX revision — split names, compact dates and scan-only QR

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- `/patient` keeps the single 911/811 line. The repeated safety lines are removed from `/intake` and `/remise`; `/conditions` legal prose is unchanged.
- `/intake` identity is split into required `firstName`/`lastName` (derived `fullName` for legacy display), with Year/Month/Day selects for birth date, a conditional due-date picker when pregnancy is `yes`, live `514-555-0199` phone formatting, compact postal/address and phone/email rows, a compact None/Yes allergy choice, and no redundant field hints. `limitations` is retired from the form and `dueDate` is stored only for a pregnancy.
- Browser-native autocomplete is field-level (`given-name`, `family-name`, `tel`, `street-address`, `postal-code`, `email`; RAMQ stays `off`). The saved-contact opt-in and `ps_consultation_contact_v1` persistence are removed and a stale key is cleared on read. The separate share consent is removed; one encrypted-storage consent remains.
- The guest symptom `aperçu` is removed end to end: `/relay/v1/preview`, `preview-enable`, `preview-close`, the preview grants/attempts tables, their purge statements, the `/intake` receipt panel and the `/remise` panel/consent. Migration 0007 no longer creates the preview tables; `0008_consultation_s5a_cleanup.sql` drops them where an earlier 0007 did.
- Scanned `/remise#r=<ref>` now shows no patient data and no choices: it scrubs the fragment, checks `pharmacy-config`/`pharmacy-self`, stores `ps_pending_claim_ref`, and redirects to `/tableau` when signed in or `/connexion` otherwise. `/remise#case=<caseId>` auto-loads the owner's case on the HttpOnly owner cookie and shows the active QR, edit/delete, replace/revoke, renewal and addendum controls. `followup` returns the active `ref` and `qr` only while unclaimed, unrevoked and unexpired.
- `/demandes` links submitted requests to `/remise#case=<caseId>`; the separate `#r=` patient link and the saved-contact block are gone. The intake receipt shows Modifier mes réponses, Voir ma demande and Mes demandes.
- Verification: `npm run check` exit 0; `consultation-s5a` 10/10, `consultation-s4` 11/11, `consultation-s3` 6/6, handoff/lifetime suites PASS (37/37 together); static/site suites 56/56; `browser-check` 534/0; `redesign-browser`, `consultation-handoff-browser`, `consultation-s4-browser` and `consultation-s5a-browser` PASS; both previews serve the new build on all 14 routes.
- Not done: S5B; remote deploy; `relay-intake-browser` still needs the Ubuntu host.

## 2026-11-30: S5A — guest symptom preview and streamlined pharmacy accounts

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- Migration `0007_consultation_s5a.sql` adds pharmacy profile/auth/verification columns, sign-in attempts, preview grants/attempts, OTP channel/sent time, a unique lowercase pharmacy email index and 20-minute/8-hour session clocks. Verified on a populated 0006 DB.
- New `/relay/v1/preview` and owner `preview-enable`/`preview-close` actions. Grants use one active opaque 64-hex token stored only as SHA-256, expire at five minutes or the QR/draft cutoff, are single-use and closed on claim/edit/replace/revoke/delete/close/expiry. Guest reads trust only `cf-connecting-ip`, record the attempt and rate-limit windows in one guarded insert, and fold grant consumption plus live case checks into one `UPDATE ... WHERE ... EXISTS` statement. The projection is server-built and contains only category/course/intensity with fixed-vocabulary labels; identity and all free text are absent. `preview-enable` requires `consent: true` and no unknown keys; the `/handoff/preview` name is no longer an allowed action and cannot fall through to revoke.
- `/remise` now has a generic three-choice landing, scrubs `#r=/#p=/#case=` before rendering, allows a guest preview only on click, keeps the 911/811 notice once, and offers claim/sign-in continuity through `ps_pending_claim_ref` without any preview token. `/intake` receipt and `/remise` owner view add the unchecked five-minute preview consent, exact shared fields, a live close control, and owner responses report `previewActive`/`previewExpiresAt` (never the token) so an earlier grant shows and closes on load.
- `/register` is a one-screen pharmacy form with branch address, optional fax, 12-character password plus confirmation, applicant authority/terms, pending-claim banner, deterministic fixture OTP, SMS/voice choice labelled simulated, and manual-review/existing-account states. PBKDF2-HMAC-SHA256 at 210,000 iterations is the strongest Worker-supported KDF in workerd (scrypt is unavailable; Cloudflare production caps PBKDF2 at 100,000, so that cap must be measured before any remote deploy). Duplicate pharmacy emails return `email-in-use` and password overflow returns `password-too-long`. The isolated `514-111-1111` bypass runs before the branch-address match for signup. `/connexion` uses phone-or-email plus password, preserves a scrubbed `#r=` claim ref, hides the test hint outside fixture mode and accepts an empty password only for the isolated bypass. Neither sign-in response carries `password_hash`, `password_salt` or `eligible`.
- `pharmacy-start` never returns the six-digit OTP. Fixture codes are HMAC-SHA256 keyed by `CONSULTATION_DERIVATION_KEY` (so the public challenge cannot derive them); random codes use rejection sampling. The local preview writes simulated codes to stdout and the gitignored `.local-preview-otp.log` only. `514-111-1111` remains the isolated fixture bypass; the runtime `LOCAL_PREVIEW_DEMO_PHONES` setting enables the full simulated OTP flow for the founder demo without committing the demo number. SMS requests fall back to voice unless the matched line is SMS-capable.
- `/tableau` consumes `ps_pending_claim_ref`/`#r=` once, opens Ajouter une demande and prefills the code. Both previews rewrite `preview-enable` receipts to their own origin; `/remise` carries `X-Robots-Tag: noindex`.
- Verification: `npm run check` exit 0; `consultation-s5a` 12/12; connected consultation/site unit suites 212/212 plus intake-locale/relay 35/35; `browser-check` 534/0; `redesign-browser` PASS; `consultation-handoff-browser` PASS at 1440 and 390; `consultation-s4-browser` PASS; `consultation-s5a-browser` PASS including load-time and `/intake` preview close, branch-address rendering and the `514-111-1111` register bypass; both previews 200 on all 14 routes; preview demo phone returns a challenge with no HTTP code and logs a simulated OTP; preview-enable returns a local-origin URL.

## 2026-11-30: S4 source-case renewal — server revalidation

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- Added `POST /relay/v1/handoff/renew`: the client sends only `{ ref | caseId, attempt }`, and the Worker re-reads the source row, checks owner, unclaimed state, retention cutoff and expired/revoked status, then decrypts and creates the replacement through the normal create path. Client-submitted answers are never trusted.
- `/remise` no longer caches decrypted archived answers for renewal; it keeps the originating payload plus active source reference, calls `renew`, and clears renewal state, consents and button on 410/409/403 refusals.
- Local preview rewrites `renew` receipts to the preview origin on 8795/8796.
- Unit test: archive 200 before cutoff, then archive and renew both 410 after cutoff with no new row; renew 201 before cutoff, 409 when claimed and 403 for another owner.
- Browser test: delayed renewal race uses `/handoff/renew`; renewal screen left open after cancel and past cutoff shows archivedUnavailable, hides consents/button and creates no code.
- Verification: `npm run check` exit 0; 213/213 connected unit tests; `consultation-s4` 11/11; `browser-check` 535/0; `redesign-browser` PASS in CI and against 8795; `consultation-handoff-browser` PASS; `consultation-s4-browser` PASS; preview renew returns 201 with local-origin receipt; both previews 200 on all 14 routes.

## 2026-11-30: S4 final cleanup — async renewal, dual consent and up-to-48h copy

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- `/remise` now binds archived renewal state to the captured navigation and source request, discards archive/session/requests/patient responses after a hash switch, and renders the new QR canvas/link alongside the reloaded patient view. Fresh scans still show the neutral two-button gate.
- QR renewal requires both a fresh encrypted-storage consent and a pharmacy-sharing consent, unchecked by default, reset on navigation/completion and hidden when retention refuses the reopen. The two consents reuse the eight-locale handoff strings.
- Storage, QR and retention copy across all eight locales now says “up to 48 hours” / “jusqu’à 48 heures”, matching `/documents` and the Worker’s earlier-cutoff behaviour.
- Split the remaining `let firstInvalid` / `for` formatting line in `site/intake.js`.
- Verification: `npm run check` exit 0; 212/212 connected unit tests; `site-comment` 11/11; `browser-check` 535/0; `redesign-browser` PASS in CI and against 8795; `consultation-handoff-browser` PASS; `consultation-s4-browser` PASS including the two-case in-flight archive/renewal race; both previews 200 on all 14 routes.

## 2026-11-30: S4 remediation — consolidated review fixes

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- Worker: delete is a guarded row delete (no unconditional addenda erase); a concurrent claim returns `409 claimed-locked`; archive now takes the caller clock, refuses claimed copies and enforces the case/draft retention cutoff before decryption; the claim failure check+insert is one atomic statement and same-pharmacy concurrent retries return 200; the owner cookie Max-Age is capped at 48 h in fixture mode too.
- Draft lifecycle: initial render no longer marks the form dirty; blank/handoff views never persist; receipt, clear-draft and submit cancel the pending timer; the shared-device warning is visible beside the contact opt-in; a resumed draft without RAMQ is validated on stage 1 before any POST and routes back to `#private-ramq`; claimed edit links are blocked at load.
- `/remise`: edit/delete stay available for unclaimed `#case=` links, `#qr-actions` hide when claimed, `Créer un nouveau code` requires an explicit consent checkbox and reloads the active patient view in place, retained/claimed codes show a clear refusal, and the duplicate cancellation notice is gone. `/intake` shows the no-health-information notice on its receipt and the platform/pharmacy retention distinction beside the storage consent.
- Copy/docs: all eight locales remove the 48-hour pharmacy-response wording; `/documents` distinguishes 48 h unclaimed storage from claimed pharmacy retention, 7-day draft auto-clear on read/clearing site data, and optional local drafts; legacy relay serves `consultation-local.js`; local preview rewrites `edit` receipt origins; CI runs the S4 browser suite; site-comment cache-busters updated.
- Verification: `npm run check` exit 0; 212/212 connected unit tests; `site-comment` 11/11; `browser-check` 535/0; `redesign-browser` PASS in CI mode and against 8795; `consultation-handoff-browser` PASS at 1440/390; `consultation-s4-browser` PASS; both previews 200 on all 14 routes; preview edit receipt returns the local origin. `relay-intake-browser` could not start on this Windows host because the connector Windows ACL preflight refused the workspace parent (`protected-root-parent-acl-too-open`); the relay asset route itself is updated and the preview serves `consultation-local.js`.

## 2026-11-29: S4 — 48-hour lifecycle, editing/deleting, drafts and addenda

**Status: local branch `ux/founder-redesign-s3-s5`; local preview only. No push, PR, deploy or DKG write.**

- QR claim window is now 48 hours (`qrExpiresAt`), with `draftExpiresAt` and `caseExpiresAt` kept separate. The owner cookie is explicitly capped at 48 hours in real mode, so it cannot become 96 hours. Fixture clocks stay configurable (`draft` 30–2880 min, `case` 31–10080 min).
- New migration `0006_consultation_s4_lifecycle.sql` adds encrypted `consultation_addenda` and the per-pharmacy `consultation_claim_attempts` window. The claim limiter returns `429 rate-limited` after ten failures in fifteen minutes, while a same-pharmacy retry on its already-claimed active reference stays idempotent.
- Unclaimed `delete` purges the D1 row, ciphertext, reference and QR. A claimed case refuses silent deletion (`409 claimed-locked`) and keeps the pharmacy copy immutable. `edit` before a claim regenerates the ciphertext, rotates the opaque `ref`, invalidates the old QR and never extends the original expiry. After a claim, a dated AES-GCM addendum is visible to the patient and the pharmacy, with no staff names exposed to the patient.
- `/intake` now saves a 7-day `ps_consultation_draft_v1` draft (answers, step, non-RAMQ identity; RAMQ/sex excluded) with “Enregistrer et continuer plus tard”, resume via `/demandes` → `?reprendre=1`, a shared-device warning, one-click clear, and the “RAMQ not saved” notice. Opt-in `ps_consultation_contact_v1` stores only contact fields, warns at save and prefill, and clears independently.
- `/demandes` has two sections (device drafts with “Non envoyé”, last-modified time, Continue and delete; sent requests with link, QR link, dated status and “Voir ma demande”), plus the local contact block. `/remise` shows exact validity, “no health information in the code”, pre-claim edit/delete, post-claim notice and addendum form, and “Créer un nouveau code” after expiry/cancellation. `/tableau` renders dated addenda.
- Consent copy is now 48 hours + deletion right in all eight locales; `intake-copy` no longer implies a 48-hour pharmacy response deadline; `/documents` item 4/8 document the 48-hour form, 7-day drafts, opt-in contact details and clearing. Static cache-busters moved to `?v=20261129-s4`.
- Verification: targeted unit suites **68/68** before the final S4 test additions, `consultation-s4.test.mjs` **7/7**, `redesign-copy.test.mjs` **3/3**, `npm run check` exit 0, `browser-check` **535/0**, `redesign-browser` PASS in CI mode, `consultation-handoff-browser` PASS at 1440/390, `consultation-s4-browser` PASS. Both previews return 200 on all 14 routes. The full `node --test test/*.test.mjs` run has unrelated pre-existing Windows failures in source-integrity/quarantine/connector suites.
- Deferred: S5 registration, password policy, simulated OTP, `/connexion` and `/tableau` tab restructure.

## 2026-11-29: S3 — RAMQ and phone identity

**Status: local branch `ux/founder-redesign-s3-s5` from `3baa997`; local preview only. No push, PR, deploy or DKG write.**

- Standalone identity now always requires the full name and phone, with the exact French errors. RAMQ is required unless “Je n’ai pas de carte RAMQ” is checked; with RAMQ the street address and postal code are optional, and without it the birth date, address and QC postal code are required.
- The browser derives the sex marker and birth date locally from `clinical/shared/ramq.mjs`; an ambiguous century shows explicit localized date buttons and never guesses. The number is masked after entry with an edit action. The derived sex marker is never stored or sent, and the encrypted handoff omits it.
- The standalone flow no longer asks whether the patient already has a pharmacy file. Allergies show a plain “Allergies” label with the “Médicaments, aliments ou autres…” help, optional and non-blocking.
- `/tableau` shows “Identité à confirmer — Le patient n’a pas fourni son adresse. Vérifiez son identité.” whenever a claimed case has no address, and formats a RAMQ only inside the authorized pharmacist detail view.
- S3 keeps the approved 30-minute storage wording pending S4. The peer suite covers valid/invalid RAMQ, marker 0/1, month 13, day 32, impossible dates, ambiguous centuries, mandatory name/phone, optional address with RAMQ, required no-card fields, eight-locale parity and no stored sex/plain RAMQ.
- Follow-up fixes: editing or blurring the RAMQ field clears any stale derived/confirmed date and re-derives; `Continuer` re-checks the current number and keeps the invalid-RAMQ error for marker 00, month 13, day 32 and impossible dates; century choices survive the blur; the patient `/remise` view masks RAMQ and prints a localized readable birth date while `/tableau` keeps the full grouped number; derived sex words are localized; the RAMQ hint is in `aria-describedby`, century choices are a labelled group, legacy connector hints are restored, and pending drafts cannot reintroduce `sex`.
- Deferred: 48-hour lifecycle, patient edit/delete/addendum, browser drafts and saved coordinates (S4); pharmacy registration and auth (S5).

## 2026-11-29: S1/S2 consolidated Assurance, Product and Code Review fixes

**Status: local branch `ux/founder-redesign-s1-s2`; local preview only. No push, PR, deploy or DKG write.**

- Storage consent now matches the live 30-minute code window and the cancel right in all eight locales. `/documents` item 4 was corrected to 30 minutes and the QR confirmation carries a localized 30-minute/cancel notice. The 48-hour and `/demandes` deletion promises are not made before S4.
- `/documents` restored the concise legal-scope facts: LRSSS needs legal advice, LPRPDE/PIPEDA is conditional, HIPAA and GDPR are not default Québec duties, the project is neither owned nor operated by a participating pharmacy, source availability is not guaranteed, and the owner provides private access.
- Mobile `/intake` keeps the step component at most 64 px: text counter plus a 4 px filled track and one-row scrollable jump navigation. The first field is back inside the initial 390x844 viewport.
- `/patient` now fits the 911/811 line inside 720x450 (200 % desktop zoom) as well as 390x844 and 320x704. The safety text has a 14 px floor; "Mes demandes" and the agent guidance link are 44 px targets.
- `/intake` localizes the skip link, form-steps aria-label, theme label and its three options in all eight locales; English has no French aria-labels. The persistent safety line is scrolled back into view on step changes, respecting reduced motion.
- `#view-closed` stays hidden by default with the "Demande de consultation" heading; it appears only on a real service error. QR canvases use a dedicated localized QR label, not the final CTA.
- Test harnesses were aligned with the redesign: `site-comment`, `browser-check`, `relay-intake-browser`, the redesign browser and copy tests. `redesign-browser.mjs` is wired into the browser CI job. `/demandes` and `/tableau` load the redesign CSS version.
- S3-S5 remain out of scope: RAMQ/phone rules, the 48-hour lifecycle and browser drafts, and pharmacy registration/auth are untouched.

## 2026-11-29: Founder UX/visual redesign — S1 + S2

**Status: local branch `ux/founder-redesign-s1-s2` from `e67e34f`; local preview only. No push, PR, deploy or DKG write.**

- Shared blue/teal tokens in `site/styles.css` and `site/intake.css`: `--ps-blue-600 #2459A2`, `--ps-blue-700 #1B4C8C`, teal only for success/completed steps, 40/34/24/18/17 type scale, 64 px header, 48 px controls, 44 px touch targets, white QR card in dark mode.
- `theme.js` and one `#theme-select` load before paint on all 14 public routes, including Documents, Agent, Conditions, Comment and Staff. The header scrolls its links on phones; the theme control stays visible.
- `/patient` is consultation-first: new H1, one-sentence lede, primary "Remplir le formulaire", discreet "Mes demandes", the 911/811 line below the buttons and inside the first viewport at 390 px and at 200 % zoom, three short steps, bottom phone fallback. The directory block and "joindre votre pharmacie" copy are gone.
- `/documents` uses the exact H1, three entry cards and "Pour aller plus loin" sections, with ten numbered Law 25 items plus the preserved `#confidentialite`, `#inscription-telephone`, autonomous-form, legacy-registration and encrypted-relay subsections. The no-real-data sentence stays only inside the privacy section.
- `/intake` has one language control and one theme control in the global header, the exact H1/intro, one persistent compact 911/811 line (not `aria-live`), a `role="progressbar"` "Étape n sur 5", and completed step buttons that jump back without validating or losing answers. The duplicate `#form-safety`, `#validation-notice`, `validationNotice` and synthetic-key labels are removed; the closed view appears only after a real service failure.
- Step 5 uses "Relire mes réponses" and two separate unchecked consents with Assurance's wording (48-hour encrypted storage with deletion right; sharing with the pharmacy where the code is presented). Unchecking storage clears sharing; the default choice is "Présenter ce formulaire au pharmacien" and the CTA is "Finaliser mon formulaire". The QR confirmation shows the safety line again.
- "Allergies (texte)" became "Allergies" and "Vos mots, sans nom ni coordonnées." was removed in all eight catalogues.
- Not done in this pass: RAMQ/phone mandatory rules (S3), 48 h lifecycle, drafts and saved-coordinate storage (S4), pharmacy registration/auth (S5).

## 2026-11-29: Dashboard feedback for an unconfirmed QR claim

The pharmacy dashboard offers a retry when it cannot confirm a claim and retains the current QR. A confirmed refusal still shows the existing refusal. Chromium tests cover a real refusal at both viewport sizes, a dropped success response on desktop, and a gateway error after a committed claim on mobile. Both retries open the same case and leave one receipt in the patient timeline. The Pages build and 53 focused tests passed, including the preceding intake tracking follow-up.

## 2026-11-29: Intake tracking test follow-up

The tracking VM now models a relay with pharmacy intake enabled, stubs the closed view's initial copy, and awaits page startup before exercising the fragment and receipt link. All 43 tracking tests and `npm run check` passed. Chromium on the running review preview opened tracking from a receipt-link fixture, a same-tab fragment, and a direct URL. An isolated fictional relay returned encrypted replies for the browser check. The full connector browser run stopped at the Windows protected-parent permissions check. An earlier Windows checkout (`a8f22a0`) reproduced 19 collector failures from missing `/usr/bin/flock` and two connector tests from the protected-parent permissions check. The full Windows suite timed out after 50 seconds. The review preview stayed running.

## 2026-11-29: Connected consultation QA follow-up

`ux/connected-consultation-qa` separates the 30-minute QR claim clock from the retained draft, received case, and single-use recovery clocks. QR replacement and revocation preserve the consultation and dated status history. The affected privacy copy is a draft for Assurance. See [local QA criteria and setup](local-consultation-preview.md).

The local review repair dates legacy callback requests from the first recorded receipt and keeps the legacy expiry. Erased legacy rows stay hidden from saved requests, follow-up and recovery. An eligible pharmacy with current terms can retry a committed claim using the same active reference without creating another receipt event or resetting the case. The populated D1 upgrade test starts before migration 0005. An environment that already applied the draft 0005 needs a forward migration before running this Worker. Independent review and production authorization are pending.

Verification on 2026-11-29 passed 85 focused checks, the independently filtered revocation test, `npm run check` including the Pages build, and the Chromium flow at 1440 and 390 px. Both browser runs discarded the first successful claim response and retried from the dashboard. The full Windows suite exceeded 50 seconds and reported collector and connector failures. The repaired preview runs on loopback port 8793 and LAN HTTPS port 8794 with fresh fictional fixtures. The prior QA preview on ports 8791 and 8792 keeps its existing database.

## 2026-11-29: Connected consultation on a local branch

The branch `ux/connected-consultation` stacks on Step 1 revision `60866d04`. The consultation Worker and its D1 migrations implement isolated fixture phone signup and sign-in, one-time simulated codes, pharmacy terms and atomic QR claim, callback opt-in and attachment, scoped form and state access, patient history and a one-use recovery link. The production Worker configuration remains off. No providers are configured.

Step 1 QA fixes cover same-document QR navigation, in-memory draft preservation when opening the privacy notice, standalone urgency copy, unassigned prior-file omission, dependent consent reset, localized validation and review labels, accessible handoff choices, and QR focus and copying. The full connected flow ran on the real Pages build and local Miniflare Worker at Chromium 1440 and 390 px. See [local preview commands](local-consultation-preview.md). Hosted behavior and device-to-device reachability are outside this verification.

## 2026-11-29: Standalone consultation draft

The founder's addendum makes /intake independent of pharmacy selection. The draft reuses the existing eight-locale questionnaire and the QR/session model from #76 and #78, adds separate storage and sharing consent, and offers the QR immediately if the callback directory is empty. It preserves the invite path. Production stays closed. See [verification and release gates](standalone-consultation.md).


Last updated: 2026-11-28 (intake and pharmacy entry copy on `ux/intake-professional-copy`).

## Production consultation — intake and pharmacy entry copy — 2026-11-28

**Status: branch `ux/intake-professional-copy` from `main` `990abd2`. Open for Code Review and Assurance. Not merged. No deploy. The intake form can still submit, so the real-data notice stays.**

- Direct intake in all eight locales is titled « Formulaire ». The introduction says no account is required and to call the pharmacy at its usual number. It does not invite handing the form to a pharmacy. The visible notice still forbids real personal or health information, because `submit()` still calls `intake.submit`. Trial and fictional-data wording is removed. The page does not say that online sending is unavailable. The send button stays « Envoyer à la pharmacie ». Emergency 911 and Info-Santé 811 wording is unchanged. The same title, introduction and notice are in the encrypted intake catalog.
- `/professionnel.html` uses « Se connecter » and « Inscrire ma pharmacie », plus the plain link « J’ai déjà un lien d’accès » to `/staff.html`. `/connexion.html` shows one pharmacy phone field and « La connexion par téléphone n’est pas encore disponible. » It has no form and does not send the number. The same plain link is there. `/register.html` keeps the form hidden unless the server reports fixture mode, and says that online signup is unavailable.
- Home and patient pages stay in the separate copy pull request. QR handoff, pharmacy claim, dashboard, patient history, live one-time codes and the private founder number are not in this change.

## Patient-facing copy — 2026-11-28

Home and Patient use direct consultation and pharmacy-contact labels. Patient directs consultation requests to the pharmacy phone route and links to the existing form for viewing. The project audience section is reached through Documents. Intake release controls stay in place while the patient-to-pharmacy workflow is built.

## DEMO-01 — HD2 founder demo scope — 2026-11-27

**Status: branch `demo-01-hd2-scope` merged with `main` (`a5e1d706` after #58 Windows Pages fixes); PR #44 remediated for Code Review and Assurance re-review. HD2 and Stage 1 remain on hold; no deploy.**

- `cloudflare/migrations/0002_demo_isolation.sql` adds `relay_pharmacies.demo_only` (`0 | 1`) with `CHECK (demo_only IN (0, 1) AND (demo_only = 0 OR published = 0))`. `upsertPharmacy`, `setPublished`, `activateVerified`, `deactivatePharmacy`, and `POST /relay/v1/connector/profile` keep `published = 0` for `DEMO_TENANT` and any `demo_only = 1` row, so the demo tenant stays unpublished server-side even if `DEMO_*` bindings are absent or removed out of order.
- Founder demo sessions (`ps_demo` `HttpOnly; SameSite=Strict; Path=/relay/v1` cookies, stored as SHA-256 hashes) live in the demo pharmacy's `PharmacyRelay` Durable Object (`demo_sessions` table). `POST /relay/v1/demo/session` requires an active verified demo pharmacy, sets `demo_only = 1, published = 0`, and mints a cookie in DO `demo_sessions`; `DELETE /relay/v1/demo/session` revokes it in that same DO. `PharmacyRelay` `POST /poll` awaits D1 `checkPollAuthority`, then synchronously rechecks `demo_sessions`, expiry, and ready state with zero `await` before one-time consumption, so revocation completed before consumption leaves the reply ready. DO `alarm()` and `scheduled()` (`/cleanup`) prune expired sessions.
- **Durable routing before connector visibility (ordinary and demo paths):** `POST /relay/v1/requests` fails closed (`503`) if a stale-index `/status` check fails, then delegates acceptance to `PharmacyRelay` `POST /enqueue` (removing the old `/delete` endpoint). DO `/enqueue` synchronously checks demo session/expiry when applicable, stages the request locally as non-deliverable `state = 'staged'` (invisible to `#broadcast()`, `/connect`, `/next`, `/response`, and `/poll`), inserts D1 `relay_request_index`, synchronously re-verifies demo session/expiry with zero `await`, and only then promotes `staged -> pending` and schedules `#broadcast()`. On D1 error, uniqueness conflict, or mid-write session revocation/expiry, DO `/enqueue` deletes the `staged` row and issues a scoped D1 `DELETE` (`request_id`, `pharmacy_id`, `created_at`) only when it may have inserted the row, preserving conflicting rows and allowing safe client retries.
- `resolveDemoScope` and `checkPollAuthority` distinguish absent demo credentials (`none`) from invalid, expired, revoked, or header-misused credentials (`401 demo-session-invalid`) with zero fallback to public routes. `functions/relay/v1/[[path]].js` scopes forwarded credentials by route, forwards only `ps_demo` cookies, and never forwards `x-demo-access`. `staffOrigin` is masked to `null` for `DEMO_TENANT` and `demo_only` rows.
- Ordered teardown in `cloudflare/README.md`: close issuance (`DEMO_EXPIRES_AT` / remove `DEMO_ACCESS_TOKEN`), revoke connector and deactivate pharmacy (calling DO `/demo-session/revoke-all`), then remove `DEMO_TENANT` and remaining `DEMO_*` bindings.
- Tests in `test/cloudflare-relay.test.mjs` (**28/28 pass**), `test/pages-build.test.mjs` (**9/9 pass**, preserving #58 Windows fixes), `test/connector-socket.test.mjs`, `test/cloudflare-legal.test.mjs`, `test/site.test.mjs`, `test/site-comment.test.mjs`, and `test/helpers/cloudflare-relay.mjs` cover Pages-to-Worker encrypted delivery, `staffOrigin` masking, foreign/unpublished/invalid/expired/revoked refusals, staged-until-durable-routing visibility barriers, D1 failure/ambiguous-write/conflict/retry and mid-write revocation fault injection, deterministic mid-authority revocation ordering, `connector/profile` publish clamping, ordered teardown, and `alarm()`/`scheduled()` pruning.

## Issue #34 — registration gate — 2026-11-27

**Status: branch `fix-34-registration-gate` from `cdde915`; PR pending Code Review and Assurance. No deploy.**

- `POST /relay/v1/registration-requests` returns `409 registration-synthetic-only` unless `REGISTRATION_REQUESTS_MODE='synthetic-fixtures'`; the default refuses before parsing and writes no registration or terms rows.
- Fixture bindings (`REGISTRATION_REQUESTS_MODE`, `FIXTURE_WRITE_KEY`) are exclusive to the isolated test harness and absent from hosted production/preview; fixture phone range is NANPA `514555-01xx`. UI rollback keeps the closed notice and server refusal; the Node relay never enters the hosted path.
- `/register.html` hides the form and shows a closed notice when `/relay/v1/client-config` reports the closed default, so contact details are not posted. The form is available only in explicit fixture mode.
- Tests cover the unset-binding default with a valid payload and zero D1 rows, plus the fixture path. The Node Express relay (`relay/server.mjs`) is not part of the hosted demo path and gets no equivalent gate; hosted demo uses the Worker only.

## Wave 2 W2-01b — public and patient themes — 2026-11-26

**Status: branch `w2-01b-public-theme` from `2218811`; PR pending Assurance. No deploy.**

- Same system/light/dark choice on index, patient, professionnel, register and intake. `site/theme.js` is an external synchronous head script that applies the new `pharmasoins:theme` key before first paint; no inline script, no network, no dependency. The control is a labelled French select in each header; the choice survives reload. documents.html stays script-free and follows the OS preference only.
- `site/styles.css` and `site/intake.css` gain dark tokens and surface overrides for the existing light-only colours (cards, flow steps, notices, consent rows, timeline, billing band, file picker); print resets to the light palette. Patient practice pages keep the W2-01a palette because they load the clinical stylesheet, not these files.
- Verification on Windows: `browser-check` **266/266** (131 baseline plus light/dark/system checks at 1440/390/320 for five script-enabled surfaces plus documents by OS preference only: dark apply, reload persistence, French label, contrast, focus, print). `relay-intake-browser` theme matrix runs in Ubuntu CI; the Windows run needs the Linux relay helper. `npm run check` exit 0.

## Wave 2 W2-01a — staff theme tokens — 2026-11-26

**Status: merged as `2218811` (2026-11-26); both remotes; Cloudflare Pages success.**

- One semantic token set (`--text`, `--text-muted`, `--surface`, `--surface-raised`, `--surface-sunken`, `--border`, `--border-subtle`, `--accent`, `--focus`, `--danger`, `--success`, `--warning`) with the legacy names aliased. Interactive controls use `--border` (>=3:1); `--border-subtle` stays for decorative separators. The contrast upgrade is scoped to `body.staff`; patient, invite and native-refusal pages keep their previous palette and disabled-button border (Issues #29/#30 fixed).
- `theme-boot.js` is an external synchronous head script (CSP `script-src 'self'` unchanged) that applies the stored `consultation:staff-theme` before first paint; `staff.js` still owns the settings control. The preference survives reload and logout; it is never sent to the server.
- Print media resets the complete light palette, including notice and accent tokens, so printing from a dark session stays light; QR images stay on white. `prefers-reduced-motion` removes colour transitions. Status stays text + surface, never colour alone.
- Verification on Windows: `consultation-browser` **467/467**, `staff-rights-browser` **50/50** (dark technician dossier included), `staff-ui-compact` 4/4, `npm run check` exit 0. `test/theme-contrast.mjs` measures rendered colours (text 4.5:1, UI/focus 3:1, filled-field text, badges, calendar cells, checkbox/radio, disabled non-colour cues) on sign-in, workspace, dossier and settings in light, dark and system themes, plus the open waiting dialog in both themes with a measured row, status label and keyboard focus, real disabled samples, and a print-media palette check.

## PL 67 step 3 — Bill 67 worksheet — 2026-11-26

**Status: merged as `7138f33` (2026-11-26); both remotes match; Cloudflare Pages success. Product demo waits on the founder's Vault entry; no worksheet export route.**

- Case-bound encrypted `clinicalMeta.pl67` worksheet: service date (no default; future refused), fixed activity category, authority basis with pharmacist-entered citations, ordered required/exclusion/documentation items, coverage basis, unresolved questions with author/time, activity rationale, four separate dimensions (`unknown` / `needs-information` / `pharmacist-confirmed` / `not-applicable`).
- Confirmation is pharmacist-only, requires a complete worksheet and creates the existing review digest. Technician may save only `clarification`; the generic clinical-meta route cannot write worksheet fields. No amount, code, eligibility verdict, claim or submission is produced.
- Worksheet fields are excluded from tracking, PDF/print, identifying copy, AI copy and aggregate reports; they travel in the encrypted backup and round-trip with the review. Marker tests cover the print route, patient export and the aggregate batch (the same object both JSON downloads serialize).
- Unresolved-question attribution is preserved only when the stored id and text both match; a same-id replacement gets a new server id and a fresh author/time. The confirm route audits every field its last patch changes, not only the confirmation flags.
- Verification on Windows: pl67-worksheet + connector-analytics + consultation-http + staff-case-workflow + staff-next-action-http + staff-ux-s1 48/48; `npm run check` exit 0. Ubuntu on `7a011d1`: `test` **1119/1119**, `browser` 131/131 + 170/170 + 420/420 + 44/44, 0 failed. Merged as `7138f33`; Cloudflare Pages success. A local full `test:ci` deadlocks in `cloudflare-relay`/`relay-e2e` on this Windows host, so the portable count comes from Ubuntu CI.

## PL 67 step 2 — selected-case details — 2026-11-26

**Status: `pl67-step2-dashboard` rebased on merge `b306b68`; PR #8 pending re-review. No deploy.**

- Selected case shows patient-reported reason, role-derived responsibility, callback state from contact attempts/Suivi only, a separate scheduled-consultation row, missing-information labels with fallback, and one pharmacist-written next action.
- The next-action writer is only the dedicated pharmacist route; generic clinical-meta strips it and closed cases refuse it. A change supersedes the review.
- Left follow-up list, bottom-right calendar and patient history tab unchanged. Technician owner resolves through `staffRoleResolver(assignedTo, pharmacyId)`.
- Windows targeted tests: staff-case-workflow + staff-next-action-http + consultation + staff-ux-s1. Ubuntu `test:ci` and four browser harnesses rerun on the rebased head; demo pending conditions 1-6 + A-F.

## CI stabilization — 2026-11-26

**Status: `ci-stabilization` from `7b03a37`; PR #10. No application behavior change.**

- Added `scripts/test-ci.mjs` and `test/host-only-tests.txt`. `npm run test:ci` runs every test except five suites that need the dedicated host (`collecte-rollback`, `hermes-convert`, `hermes-profile-load`, `hermes-run`, `review-queue`); `npm test` and `npm run test:host` still run the full/host sets. The manifest carries the reason for each exclusion and the script fails if a named file disappears.
- CI creates `/tmp/opencode` and installs `poppler-utils` before tests. The 208 host-environment failures on `ubuntu-latest` dropped to 26; the 26 are the five host-only suites now isolated from the portable CI run.
- `hono` 4.13.22 and `@hono/node-server` 2.1.11 replace 4.13.14/2.1.5, removing the two moderate production advisories. `npm audit --omit=dev` reports 0.
- `npm run check` includes the new script. Verified: Ubuntu `test` **1097/1097 pass**, `browser` pass (131/131, 170/170, 417/417, 26/26); dedicated Linux host `npm run test:host` **64/64** and full `npm test` **1161/1161**. No suite is silently skipped; the five host-only files keep a stated reason and fail the selector if removed.

## PL 67 step 1 — patient form — 2026-11-26

**Status: Implemented on short-lived branch `pl67-step1-form` from `b9638bd`; PR pending Assurance. No main push or deploy in this step.**

- Distinct progress/heading labels « Description des symptômes » and « Autres renseignements » in all eight patient catalogs; review states that answers are an encrypted draft until explicit send; review rows expose an edit action and return focus to the edited item on desktop (heading on narrow screens); pharmacy-card grid uses `minmax(min(17rem, 100%), 1fr)` for 320 px/200% zoom. DOM ids, consent controls, prior-file gate, encrypted autosave, tracking and the 911/811 notice are unchanged.
- Optional reason-for-visit select with eight localized option sets, codes only, no free text. It travels as a top-level `intent` beside `publicAnswers`; an older connector ignores it and still accepts the submission. The connector persists it (additive intake schema v2 column) and records `clinicalMeta.pl67.reportedIntent` at commit. The code is server-owned: the clinical-meta save path strips any staff-supplied replacement. A cleared choice is persisted as null. Legacy cases have no code; step 2 will surface them as « À préciser ».
- `loadInstructions` normalizes CRLF before parsing, fixing the Windows `instruction-locale-missing:it` Pages build failure.
- Verification on Windows: `intake-service` 45/45, `intake-locale-ux` 4/4, `assistant-crlf` 1/1; `npm run check` exit 0 (38 entries). Chromium `relay-intake-browser` and Linux baseline still pending. No real-patient switch or deployment change.

## Patient & Professional Flow 1 UI polish — 2026-11-23

**Status: Implemented and verified locally + isolated Linux (`56/56` unit tests, `npm run check` exit 0, `131/131` `browser-check`, `8/8` `register-geo-browser`, `170/170` `relay-intake-browser`), pushed to BOTH `origin/main` and `pharmasoins/main`. Readiness gates unchanged (`clinicalReady: false`, `realPatientReady: false`, `OPERATOR_TOKEN` unset, directory `total: 0`, `synthetic-only`).**

- **Unified light medical-paper UI (`site/intake.css?v=20261123-ux-2`).** Replaced the abrupt dark-mode default and unstyled raw inputs on `/intake` and `/register` with the light `#f3f6f8` / `#ffffff` / `#182c46` / `#2459a2` visual system matching `/`, `/patient`, `/staff`, and the local `/consultation/staff` workspace: sticky white top bar with `+ PharmaSoins` lockup, compact tinted pre-form notice bars (`#validation-notice`, `#non-urgent-notice`), elevated `.step-card` / `.form-card` / `.details-card` containers, pill step indicators (`#form-progress`), `:has(input:checked)` highlights on pharmacy/prior-file/slot cards, hairline `.review` dividers, 2-column `.field-grid` pairs collapsing cleanly on mobile (`<=600px`), and a quiet empty-state card (`#staff-origins:empty + #staff-message:not(:empty)`) on `/staff`.
- **Preserved all safety, Bill 25, 8-locale i18n, and form contracts.** Kept every DOM `id`, `name`, `data-i18n*` key, unpreselected checkbox (`r-consent`, `r-terms`, `r-fallback`, `r-authority`), and pre-form notice order (`validationNotice` before `#view-lookup`, `nonUrgentNotice` before `#view-form`) intact across [site/intake.html](file:///c:/Users/othub/Projects/brxtrac/aipharmagent-cg/site/intake.html), [site/register.html](file:///c:/Users/othub/Projects/brxtrac/aipharmagent-cg/site/register.html), and [site/staff.html](file:///c:/Users/othub/Projects/brxtrac/aipharmagent-cg/site/staff.html).
- **Verification run (after final UI edits on isolated Linux `192.168.4.199`, `env -i`).**
  - `test/{site,site-comment,public-ux,staff-ux-s1,cloudflare-legal,intake-locale-ux,pages-build}.test.mjs`: **56/56 pass**.
  - `npm run check`: **exit 0** (`build-pages: wrote 38 entries to dist/`).
  - Chromium Playwright: `test/browser-check.mjs` **131/131** (1440px/390px/320px), `test/register-geo-browser.mjs` **8/8**, `test/relay-intake-browser.mjs` **170/170** (all 8 locales, overflow checks at 1440px & 320px).
  - Note: What still blocks public/real-patient launch is operational/legal, not Flow 1 UI: `OPERATOR_TOKEN` unset on Cloudflare Worker (admin 503), `0` enrolled pharmacies in `/relay/v1/directory`, `ACTIVATION_POLICY: synthetic-only`, and the 12 unresolved legal/EFVP/counsel/pharmacist readiness gates (`/relay/v1/health`).

## Standing `pharmasoins/main` sync & lawful source entitlement resolution — 2026-11-23

**Status: Offline entitlement tooling/docs verified (`148/148` isolated Linux tests, `15/15` local Windows tests, `npm run check` exit 0); `pharmasoins` remote added and `4bf5a97` pushed to `pharmasoins/main`, with live `https://pharmasoins.ca/` confirmed serving the 3-flow UX overhaul (`200`, `no-store`, `DENY`, strict CSP, `realPatientReady: false`, `sharedClinicalReady: false`). No `/root/aipharmagent-cg` changes, no clinical `aipharmagent` writes, no fabricated human/legal approvals.**

- **Standing dual-remote rule (`AGENTS.md`).** Added remote `pharmasoins` (`https://github.com/pharmasoins/pharmasoins.git`) and updated the owner standing rule in `AGENTS.md`: every meaningful implementation run ends with a scoped commit and normal push to BOTH `origin/main` (`brxtrac/aipharmagent-cg`) and `pharmasoins/main` (`pharmasoins/pharmasoins`), followed by direct live URL checks.
- **Live Pages verification of `4bf5a97` on `https://pharmasoins.ca/`.** Direct HTTPS GET checks returned `200`, `cache-control: no-store`, `x-frame-options: DENY`, and strict `content-security-policy` on `/`, `/patient` (`flow-steps` present), `/professionnel` (`régime actuel` / `actes cliniques` framing present), `/agent` (`tool-grid` + `mcp-snippet` present), `/staff`, and `/register`; `/relay/v1/health` answered `200` (`nonclinical-only`, `clinicalReady: false`, `realPatientReady: false`, 12 unresolved gates) and `/status` answered `200` (`sharedClinicalReady: false`).
- **Source entitlement resolution (`docs/source-entitlement-resolution.md`, `scripts/entitlement-report.mjs`, `test/entitlement-report.test.mjs`, `package.json`).**
  - Verified live 2026-11-23 `robots.txt` and public copyright pages:
    - **Health Canada DPD (`health-products.canada.ca`)**: resolved at licence level under Open Government Licence – Canada v2.0 (`https://open.canada.ca/en/open-government-licence-canada`, HTTP 200; `robots.txt` 404); still offline pending separate-service handoff.
    - **INESSS (`www.inesss.qc.ca`)**: `robots.txt` 200 (`Disallow: /*tx_solr%5Bfilter%5D`), `https://www.inesss.qc.ca/droits-dauteur.html` 200 (central DAIS management at `droitdauteur@inesss.qc.ca` since 2022-11-15); non-commercial/educational/research attribution reuse allowed by document notice (`INESSS-attribution`, `INESSS-noncommercial-attribution`); commercial use/modification/blanket indexing requires written DAIS authorization (**Draft Request A**).
    - **OPQ (`www.opq.org`)**: `robots.txt` 200 (`/wp-admin/` and WooCommerce paths only), `https://www.opq.org/politique-de-confidentialite/` 200; document-contained `OPQ-partial-reproduction` notice supported; commercial/integral/blanket reuse requires written OPQ authorization (**Draft Request B**).
    - **Québec Crown / LégisQuébec / Publications du Québec / MSSS / RAMQ**: `https://www.quebec.ca/droit-auteur` 200 forbids reproduction/download/storage without prior authorization (`demande-autorisation` HTTP 200, `droitdauteur@mcc.gouv.qc.ca`); `legisquebec.gouv.qc.ca/robots.txt` 403 and RAMQ Cloudflare Managed Challenge 403 (never bypassed). Prepared **Draft Request C**.
  - Added read-only offline `scripts/entitlement-report.mjs` (`SOURCE_ENTITLEMENT_POLICIES`, `buildEntitlementReport`, fail-closed `createFailClosedManifestTemplate`) plus `node --check` in `package.json`.
- **Read-only live inbox triage (`AIPHARM_INBOX=/root/aipharmagent-cg/inbox`, zero files modified).** `scripts/entitlement-report.mjs` reconciled all **152** non-published receipt-verified folders (`dispositionsSum === tracksSum === 152`):
  - Track 1 (`never-attempted` INESSS/OPQ positive proposals skipped by loop idempotence): **91** (**70** `www.inesss.qc.ca`, **21** `www.opq.org`).
  - Track 2 (`blocked-acquisition-unresolved` Québec Crown hosts): **13**.
  - Track 3 (integrity/accounting/unverified repair): **14** (`1` `blocked-integrity`, `12` `blocked-accounting`, `1` `rights-recorded-unverified`).
  - Track 4 (empty proposals/holds): **34** (`34` `attention-proposal`).
  - Legacy summary (`curation-backlog.mjs`): `sourceFolders: 265`, `rightsRecorded: 22` (`14` INESSS, `8` OPQ), `rightsUnresolved: 243`, `publicationRecorded: 19`, `publishedWithoutAccounting: 1`.
- **Verification run.** Local Windows: `node --check scripts/entitlement-report.mjs`, `--manifest-template`, `test/{entitlement-report,rights-manifest,health-canada-dpd,product-metadata-contract}.test.mjs` **15/15 pass**, `git diff --check` clean. Isolated ephemeral Linux (`192.168.4.199`, `env -i`): 10 suites (`entitlement-report`, `lawful-evidence-plan`, `curation-backlog`, `rights-manifest`, `resolve-source-reuse`, `publish-eligible`, `site`, `site-comment`, `public-ux`, `pages-build`) **148/148 pass**, `npm run check` exit 0 (`build-pages: wrote 38 entries to dist/`), live read-only `scripts/entitlement-report.mjs` **152/152 reconciled**. Full `npm test` glob not run in this step; **blocked**: external written DAIS/OPQ/Publications du Québec/RAMQ authorizations, operator-reviewed manifests & separate-service activation for the 91 `never-attempted` INESSS/OPQ items, and pharmacist verification (`coverage.json` `31/31 unknown`).

## Independent review ACCEPT (A1–B2 repairs) & 3-flow website UX overhaul — 2026-11-23

**Status: Code/schema/test repairs (`ddf862e715322e0d5138a2864106eb060603ea52`) independently re-reviewed as ACCEPT; website UX overhaul (`d298c713df0806c1c57776bce2ed9980d84a82d0`) verified across unit + Chromium checks (`131/131` across 1440/390/320 px). Strictly offline/static files in Git; NOT deployed to Cloudflare Pages/Workers or `/root/aipharmagent-cg`, NOT wired into `curator-loop.mjs`, `foundation-loop.mjs`, `server.mjs`, or systemd timers, and ZERO clinical `aipharmagent` writes.**

- **Independent security/privacy/copyright review (`e7825248-bc01-4d5a-a469-57719094217c`).** First pass on `dd43873` returned **ACCEPT** on A1 (1 LOW nit) and **NEEDS CHANGES** across A2, A3, B1, and B2 (12 findings). All 13 findings were fixed in `ddf862e` and independently re-reviewed as **ACCEPT** (zero HIGH/MEDIUM remaining):
  - **A1-1 (`scripts/curation-backlog.mjs`, `test/lawful-evidence-plan.test.mjs`)**: `strictPublication` now enforces `!entity.reuseAttribution.trim()` and `pharm:ClinicalCandidate` `@type`.
  - **A2-1..A2-4 (`scripts/document-partitions.mjs`, `test/document-partitions.test.mjs`)**: `validateOriginalIdentity` screens `slug`/`sourceUrl` with `INTAKE_PHI` (`IntakePrivacyRefusal`, zero echo) and rejects IP literals, single-label hosts, and private URNs; `screenDocumentCompleteness` screens `entry.text` before pending/failed/stale/NUL skips, checks cross-page joined text (`cross-page-phi`), and verifies `sha256(rawBytes) === originalSha256`; `planOcrChunks` returns `chunks: []` on `budgetExhausted` and rejects negative `budget.totalBytes`; `planDocumentPartitions` counts `rawBytes.byteLength` and aligns `status` with `modelExposureReady`; `verifyPartitionCheckpoint` requires `status === 'ready'`, `handoffAllowed === true`, and zero extra/stale parts.
  - **A3-1..A3-4 (`scripts/rights-manifest.mjs`, `scripts/resolve-source-reuse.mjs`, `test/rights-manifest.test.mjs`)**: closed `ALLOWED_MANIFEST_KEYS`, full-tree `phi` precedence, canonical non-IP non-wildcard URLs with publisher-bound `licensingUrl`/`conditionsUrl`, boolean permission flags, mandatory non-placeholder `reviewerProvenance` when permitted; `selectRightsWorkBatch` enforces `<=1000` candidates, duplicate refusal, cross-version terminal holds, running/corrupt exclusion, and `maxTotalAttempts` bounds `1..8`; `writePrivateRightsManifest` checks `realpath(inboxDir)`, case-insensitive Windows paths, any `'inbox'` segment, and symlink `lstat` on `EEXIST`; `acquireVerifiedOriginal` pins `expectedOriginalSha256 ?? manifest.originalSha256`, guards `!response.body`, and threads `now` into `parseRetryAfterMs`.
  - **B1-1..B1-3 (`scripts/health-canada-dpd.mjs`, `test/health-canada-dpd.test.mjs`)**: code-point sorting and fail-closed multi-row conflict checks across all 8 fields; `'User-Agent': USER_AGENT` matching `robotsPermits`; object-key control-char/length limits; strict `drug_code` type check and `retrievedAt` validation.
  - **B2-1..B2-2 (`scripts/product-metadata-contract.mjs`, `docs/product-metadata-contract.md`, `test/product-metadata-contract.test.mjs`)**: closed 39-key allowlist matching `kg/schema/product-metadata.schema.json`, `@id`/`sourceDocument` cross-binding to `drugCode`, full schema constant/enum/attribution checks, `MAX_METADATA_ROW_BYTES` (64 KiB) pre-parse cap, and `row.id` / queried `din` / `drugCode` binding.
- **Website UX overhaul (`site/styles.css`, `site/{index,patient,professionnel,agent,staff,register}.html`) — `d298c71`.** Removed verbose filler prose and added clean responsive layouts (`.flow-steps`, `.tool-grid`, `.mcp-snippet`, `.cta-row`) across the three flows while preserving `styles.css?v=20261116-ux-1`, `site.js?v=20261116-ux-1`, and all safety/Bill 25/RPRP/911/811/unverified-automatic-label assertions:
  - **Patient (`index.html`, `patient.html`)**: 1-sentence intro + 3-step consultation preparation strip (`Choisir → Décrire (8 langues) → Suivre le rappel de 30 min`).
  - **Pharmacist (`professionnel.html`, `staff.html`, `register.html`)**: prominent `/staff.html` + `/register.html` CTAs, point-of-care decision framing (*régime actuel, plan de traitement et admissibilité/réclamation d’actes cliniques*, preserving `"automatically curated; not human verified"` and use-time pharmacist review), and collapsible privacy/terms details above `#register-form`.
  - **AI Agent (`agent.html`)**: concise 4-tool read-only grid (`graph_info`, `search_evidence`, `get_evidence`, `search_graph`) + copyable Streamable HTTP JSON snippet (`${env:AIPHARMAGENT_READER_TOKEN}`) + preserved `#prompt` and `/llms.txt`.
- **Verification actually run after final edits (`ddf862e` + `d298c71`).**
  - Isolated ephemeral Linux (`192.168.4.199`, `/tmp/opencode/verify-review-ux-*`, `env -i PATH=/usr/bin:/bin HOME=…`, LF-normalized copy, removed on exit):
    - `test/lawful-evidence-plan.test.mjs test/curation-backlog.test.mjs`: **29/29 pass** (and re-run with `test/document-partitions.test.mjs` after final polish edits: **36/36 pass**)
    - `test/document-partitions.test.mjs test/intake.test.mjs test/intake-security.test.mjs`: **25/25 pass**
    - `test/rights-manifest.test.mjs test/resolve-source-reuse.test.mjs test/publish-eligible.test.mjs`: **76/76 pass**
    - `test/health-canada-dpd.test.mjs test/product-metadata-contract.test.mjs test/evidence.test.mjs test/guard.test.mjs test/mcp.test.mjs`: **44/44 pass**
    - `test/site.test.mjs test/site-comment.test.mjs test/public-ux.test.mjs test/staff-ux-s1.test.mjs test/cloudflare-legal.test.mjs test/pages-build.test.mjs`: **52/52 pass**
    - `test/curator-loop.test.mjs test/foundation-loop.test.mjs test/collect.test.mjs test/hermes-collect.test.mjs test/hermes-html.test.mjs test/hermes-run.test.mjs`: **93/93 pass**
    - Total **319/319 pass** across 25 suites; `npm run check` **exit 0** (`build-pages: wrote 38 entries to dist/`); Chromium `test/browser-check.mjs` **131/131 checks, 0 failures** across 1440px, 390px, and 320px; `git diff --check` clean.
  - Note: pushing `d298c71` / docs to `origin/main` does not deploy to `pharmasoins-git` (which tracks `pharmasoins/main`). Host `/root/aipharmagent-cg` remains untouched with its pre-existing local diff.

## Lawful context-graph growth (A1 verified + A2, A3, B1, B2 offline) — 2026-11-23

**Status: Code/schema/test implementation committed as `dd43873208f8f7c465d4a37e444c679099dcaa72` (`dd43873`). Strictly offline only; NOT wired into `curator-loop.mjs`, `foundation-loop.mjs`, `hermes-bundles.mjs`, `server.mjs`, or systemd timers; zero clinical `aipharmagent` graph writes, zero live network fetches, zero live service or Cloudflare changes.**

- **A1 verification on Linux (clean `HEAD` `7069af5` before A2–B2 edits, and re-verified after edits).** Verified on isolated ephemeral Linux temp directory (`/tmp/opencode/verify-*` on `192.168.4.199`, `env -i PATH=/usr/bin:/bin HOME=…`) without touching `/root/aipharmagent-cg`, real `inbox/`, or running timers: `test/lawful-evidence-plan.test.mjs test/curation-backlog.test.mjs` **29/29 pass**; `test/curator-loop.test.mjs test/foundation-loop.test.mjs` **21/21 pass**.
- **Phase A2 — Offline deterministic document partitioner (`scripts/document-partitions.mjs`, `test/document-partitions.test.mjs`).** Pure offline planner reusing `MAX_DRAFT_BYTES` (256 KiB), `SEGMENT_CHARS` (12,000), `serializeDraft`, `draftParts`, `screenRawSource` (`scripts/intake.mjs`) and `INTAKE_PHI` (`scripts/curate.mjs`). Enforces whole-document Bill 25 privacy screening (raw bytes, decoded `pdfMetadata`, and **every** page `1..totalPages`, never echoing PHI), 10-page OCR chunks with cumulative attempt/time/byte budgets (failed attempts remain spent), exact `<= 256 KiB` UTF-8 multi-byte part packing with `sourceUrl` + `originalSha256` alias identity (never creating independent originals or resetting rights budgets), original-hash invalidation, and `verifyPartitionCheckpoint` missing-part detection.
- **Phase A3 — Private reviewed-rights manifests & acquisition/robots guard (`scripts/rights-manifest.mjs`, `scripts/resolve-source-reuse.mjs`, `test/rights-manifest.test.mjs`).** Adds `validateRightsManifest`, `writePrivateRightsManifest` (refuses live `inbox/` and symlinks, enforces `0700`/`0600` atomic `wx` write-once), and `selectRightsWorkBatch` (limit <= 4, host fairness across `www.inesss.qc.ca`/`www.opq.org`, `sourceHash+proposalHash+policyVersion` budget keys, preserves holds/quarantines across versions). Refuses `"fair-dealing-granted"` automatic switches, whole-host wildcards, placeholder reviewer provenance, expired/stale manifests, unresolved restrictions, and `INTAKE_PHI` hits. Hardens `scripts/resolve-source-reuse.mjs` with `acquireVerifiedOriginal` and optional `requireVerifiedAcquisition` / `acquisitionManifest` (defaults keep existing `resolveSourceReuse` tests backward-compatible) so blocked/unverified/robots-denied acquisitions trigger **zero** body requests and 403/429 never immediately retry.
- **Phase B1 — Health Canada DPD OGL-Canada v2.0 adapter (`scripts/health-canada-dpd.mjs`, `test/health-canada-dpd.test.mjs`).** Pinned `DPD_LICENCE_MANIFEST` (`bf55e42a-63cb-4556-bfd8-44f26e5a36fe`, Open Government Licence – Canada v2.0, `recheckAfter: 2027-05-22`, mandatory attribution, no-endorsement, and third-party/PI exclusions). Strict single-`drug_code` URL builder (`?id=<code>&lang=fr&type=json`), leading-zero 8-digit DIN preservation, non-human/unresolved class gating, stripping of unknown/monograph/contact fields, deep `INTAKE_PHI` screening, hash-based deduplication/revision tracking, and injected-transport `fetchDpdProduct` (requires explicit `fetchImpl`, checks `robotsPermits` before body fetch, 20 s timeout, 256 KiB streamed cap, `<= 10` rows, max 2 requests on 5xx, zero immediate retry on 403/429). Emits `pharm:ProductMetadata` with `metadataOnly: true`, `isClinicalClaim: false`, `marketStatus: "unknown"`, and `"automatically curated; not human verified"` / `"not-human-verified"`.
- **Phase B2 — Offline `ProductMetadata` schema & SWM-only reader contract (`kg/schema/product-metadata.schema.json`, `scripts/product-metadata-contract.mjs`, `docs/product-metadata-contract.md`, `test/product-metadata-contract.test.mjs`).** Draft 2020-12 schema and validator strictly separating `pharm:ProductMetadata` from `ClinicalCandidate`/`ClinicalClaim` (forbids `claim`, `recommendation`, `intervention`, `sourceQuote`, `dosage`, `indication`), plus `queryProductMetadataSwm` (`contextGraphId: "aipharmagent"`, `view: "shared-working-memory"`, `wmFallback: false`) and complete connected-consumer inventory before any future activation.
- **`package.json` syntax checks.** Added `node --check` for `scripts/{document-partitions,rights-manifest,health-canada-dpd,product-metadata-contract}.mjs` inside `npm run check`.
- **Verification actually run after final code/test edits.**
  - Local Windows: `node --test test/document-partitions.test.mjs test/rights-manifest.test.mjs test/health-canada-dpd.test.mjs test/product-metadata-contract.test.mjs` → **19/19 pass**; `git diff --check` clean. (Note: `npm run check`'s `build:pages` fails on Windows because Git CRLF checkout breaks `assistant.mjs:71` `\n\n` search; verified cleanly on Linux below.)
  - Isolated ephemeral Linux (`192.168.4.199`, `/tmp/opencode/verify-growth-*`, `env -i PATH=/usr/bin:/bin HOME=…`, LF-normalized copy, cleaned up on exit):
    - `test/lawful-evidence-plan.test.mjs test/curation-backlog.test.mjs` → **29/29 pass**
    - `test/document-partitions.test.mjs test/intake.test.mjs test/intake-security.test.mjs` → **25/25 pass**
    - `test/rights-manifest.test.mjs test/resolve-source-reuse.test.mjs test/publish-eligible.test.mjs` → **76/76 pass**
    - `test/health-canada-dpd.test.mjs test/product-metadata-contract.test.mjs test/evidence.test.mjs test/guard.test.mjs test/mcp.test.mjs` → **44/44 pass**
    - `test/curator-loop.test.mjs test/foundation-loop.test.mjs test/collect.test.mjs test/hermes-collect.test.mjs test/hermes-html.test.mjs test/hermes-run.test.mjs` → **93/93 pass**
    - Total **267/267 pass** across 19 targeted suites; `npm run check` **exit 0** (all `node --check` + `build-pages: wrote 38 entries to dist/`).
    - Full `npm test` glob was not run (intentionally omits installed-Hermes/profile and `/run/lock` suites); 19 of 125 test files ran in isolated verification.
- **Remaining blockers (honest state).** INESSS/OPQ/LégisQuébec/RAMQ acquisition entitlement and copyright counsel review remain unresolved (`aipharmagent-curator.service` still reports `rightsUnresolved: 242`, `rightsRecorded: 22`, `publishedWithoutAccounting: 1`, `status: deferred-attention` on host). Clinical `aipharmagent` SWM remains unverified by a human pharmacist (`coverage.json` `31/31 unknown`, 0 reviewed); `OPERATOR_TOKEN` unset; `clinicalReady:false`, `realPatientData:false`, `clinicalEnabled:false`. Activating A2/A3/B1/B2 in live services requires a separate operator-authorized service handoff and independent security/clinical review. Note also `/root/aipharmagent-cg` on `192.168.4.199` still holds pre-existing uncommitted local modifications from 2026-11-22 16:58 (left untouched).

## A1 lawful evidence rights-review planner — third review repaired, awaiting re-verification

**Status: NEEDS CHANGES on `96f26153d7cd144c6ee76e85e64ec5b8c53a37de`
(`ses_dfb796103ffeBA7VKkX9NMs2ZY`); repaired in
`c5cdc7d6ab75868260fd88cb4851eefb37c1e591`; awaiting a new independent review. Not accepted.**
A1 remains offline only; A2/B are not started. No clinical graph read/write, ingestion, resolver,
publisher, daemon, model, network, timer, unit, deployment, migration, config, site or secret change.

- **Latest four repairs.** (1) Public identity requires provenance, not just a generated-looking
  name: the planner keeps `slug:null` and an anonymous fixed reason/count until the exact intake
  receipt, source hash and valid source shape are established; the format validator is documented as
  format-only, and the exported selector requires `receiptVerified`, `currentPositiveProposal`,
  `rightsEvaluable` and a valid revision from trusted planner metadata (a pure helper cannot re-read
  the filesystem). (2) Undeclared accounting now requires every source segment to carry the same
  valid 64-hex `sourceHash` (declared `Original PDF SHA256` still overrides), matching the house
  resolver semantics; mixed/missing/invalid hashes block and are unselected. (3) A1-only
  `strictPublication` requires a non-empty entity graph and the house status/label, exact
  source/rights URL, grant policy/quote/attribution, page/quote and `reuseOriginalSha256` binding;
  a matching digest over `{}`, `null`, an empty graph or a malformed entity is not accepted as
  verified history. The legacy backlog/priority path keeps the old weaker `verifyPublication`.
  (4) The selector rejects an items array above 1,000 before allocation/iteration and rejects
  duplicate review identities, so retained state plus new selections can never exceed the 1,000-entry
  output bound; exact 1,000-entry exhaustion plus one empty call still works at limits 1/4.
- **Verification actually run (explicit safe allowlist).** In
  `env -i PATH=/usr/bin:/bin HOME=/tmp/opencode/a1-home`:
  `node --test test/lawful-evidence-plan.test.mjs test/curation-backlog.test.mjs` → **29/29 pass**
  (25 A1 tests including the four new adversarial groups + 4 legacy byte-compatible);
  `node --test test/curator-loop.test.mjs test/foundation-loop.test.mjs` → **21/21 pass** with loop
  command arrays unchanged; `node --check scripts/curation-backlog.mjs` clean; `npm run check`
  **exit 0** (38-entry `build:pages`); `git diff --check` clean. New controls cover an empty
  generated-format folder, corrupt source/receipt, a valid receipt control, uniform/mixed/missing
  embedded original hashes, declared hash, matching-digest null/empty/malformed publication graphs,
  and 1,000 retained plus 4 new selector items. Tests patch `fetch` to zero calls, assert pinned
  paths and source trees unchanged, and never read a real inbox, profile, credential or run lock.
- **Full-suite isolation correction.** `npm test` was **not** run. The prior 1120/1120 full-glob run
  is not synthetic-only proof because it includes installed-Hermes/profile and
  `/run/lock/aipharmagent-vault.lock` tests (`test/hermes-profile-load.test.mjs`,
  `test/hermes-convert.test.mjs`, `test/hermes-budget.test.mjs`). Only 4 of 121 test files ran; the
  other 117 were omitted at selection time.
- **Delivery.** Repair code/tests are commit
  **`c5cdc7d6ab75868260fd88cb4851eefb37c1e591`** on top of the reviewed `96f2615`; this docs record
  follows. Normal pushes to both private remotes are reported with the run result. No deployment is
  claimed; a `pharmasoins/main` push may trigger an unchecked Pages build (no provider credentials
  used).
- **Boundaries unchanged.** Every report remains `reviewOnly:true`, `acquisitionAuthorized:false`,
  `publicationEligible:false`; no acquisition/publication permission, no real-inbox run, no
  backlog-size or coverage-growth claim. INESSS/OPQ entitlement remains unresolved;
  `clinicalReady:false`, `realPatientData:false`, `clinicalEnabled:false`, the exact automatic label
  and the distinct human payload status are unchanged.
- **Remaining platform risk.** Directory identity pinning is Linux-only and fails closed elsewhere;
  strict publication rejects legacy payloads that lack the required local provenance fields rather
  than treating a digest as legality. Public identity is tied to current generated forms; a naming
  change needs an explicit contract update.
- **Next.** New independent verification of A1 only; A2/B stay unstarted until the chief routes them.

## Relay Worker deploy of `1b0875b` and the public MCP URL — 2026-11-22

Owner-approved `wrangler deploy` of the two pharmacy Workers plus the host `.env` MCP URL change. No secret was
set, no D1 migration, no Pages/DNS/mail/tunnel edit and no plan change.

- **Authorization.** Code `1b0875b` (the five security/privacy review fixes) carries the re-review verdict
  **ACCEPT** supplied for this deploy run; the earlier review on `e7c3fc1` was NEEDS CHANGES.
- **Packaging.** Wrangler `4.166.0`; `CLOUDFLARE_API_TOKEN` read in memory from the 0600 file (never printed)
  with account `9c082974f711f7abc681f9168cf9ffe3`. `--dry-run` for production and `--env preview` (with
  `--env=""` for the top-level Worker) both packaged cleanly at **104.39 KiB / 22.76 KiB gzip** with the expected
  bindings (`DB` → per-environment D1, `PHARMACY` → `PharmacyRelay`, `ACTIVATION_POLICY` `synthetic-only`).
- **Deployed versions.** `pharmasoins-relay` → **`406d4a22-bd9a-4131-b625-87c9a71aeea8`** (cron `*/5`,
  `workers_dev = false`, D1 `69377506-…`). `pharmasoins-relay-preview` →
  **`4935748d-2da9-41d9-a88f-3a5432cffa15`** (`https://pharmasoins-relay-preview.pharmasoins.workers.dev`,
  D1 `55e9fbe0-…`). Both replace `70ffffae…` / `8f2054b9…`.
- **Live `originAllowed` proof (real requests, in memory).** With **no `Origin` header**:
  `POST /relay/v1/enroll` with an empty JSON body → **400** `{"code":"enrollment-invalid"}`;
  `POST /relay/v1/connector/profile` with no bearer → **401** `{"code":"connector-unauthenticated"}`.
  Neither is `403 origin-refused`, so an absent `Origin` is accepted live. With
  `Origin: https://evil.example`, `POST /relay/v1/registration-requests` → **403** `origin-refused` (refusal
  unchanged).
- **Live health/flags.** `HEAD /relay/v1/health` → **200**, **0 body bytes**, same `content-type`;
  `GET /relay/v1/health` → **200** (2092 bytes) with `authorization: "nonclinical-only"`,
  `clinicalEnabled:false`, `clinicalData:false`, `holdsPrivateKeys:false`, `realPatientData:false`, and
  `readiness` `{environment:"demonstration", clinicalReady:false, realPatientData:false, realPatientReady:false,
  syntheticAllowed:true}` with **12/12 gates `unresolved`**. `GET /relay/v1/admin/pharmacies` → **503**
  `operator-not-configured`. Preview `GET /relay/v1/health` → **200**, `clinicalEnabled:false`,
  `realPatientData:false`.
- **Part C — `AIPHARM_MCP_PUBLIC_URL`.** Set to `https://pharmasoins.ca` in the host `.env` through an in-memory
  script that replaced only that key and verified every other line byte-identical (mode stays `0600`). Only
  `aipharmagent-mcp.service` was restarted; `systemctl is-active aipharmagent-mcp pharmasoins-mcp-tunnel` → both
  **active**. Through `https://pharmasoins.ca/mcp` with the reader token (never printed): `initialize` **200**
  (`text/event-stream`, protocol `2025-06-18`, server `aipharmagent 0.1.0`), `tools/list` exactly the four reader
  tools (**`stage_source` still absent**), and `graph_info` now returns
  `mcp: "https://pharmasoins.ca/mcp"` with `contextGraphId: "aipharmagent"`, `view: "shared-working-memory"`,
  `access: "reader"` — the legacy `https://aipharmagent.com/mcp` string is gone.
- **Checks.** `npm run test:cloudflare` **26/26** before and after the deploy; full suite and `npm run check`
  results are recorded with the docs commit.
- **Still open / not claimed.** `OPERATOR_TOKEN` stays unset (`/relay/v1/admin/*` 503), so enrollment/approval, the
  synthetic encrypted round trip and the WebSocket upgrade through the Pages binding are **not** live-verified; no
  pharmacist reviewed anything (`coverage.json` `31/31 unknown`); `clinicalReady:false`, `realPatientData:false`,
  `clinicalEnabled:false` unchanged. Cloudflare token rotation stays deferred by the owner until final production
  form.


## Security/privacy review fixes (`e7c3fc1` → this commit) — 2026-11-22

Independent security and privacy review `ses_dfc2e37ceffeCbBD2Eq04K9JNP` returned **NEEDS CHANGES** on
`e7c3fc1`: one HIGH and three LOW findings. All are fixed in this commit. **No deployment, secret, migration,
service restart or `.env` change was made in this slice.**

- **HIGH — connector POSTs were refused (`403 origin-refused`).** `Headers#get('origin')` returns `null`, never
  `undefined`, when the header is absent, and `connector/enrollment.mjs` / `connector/relay-client.mjs` send
  none. `originAllowed` now accepts `null`/`undefined` and the exact public origin, and still refuses a literal
  `"null"`, an empty value and any foreign origin. Tests cover `POST /relay/v1/enroll`,
  `/connector/profile`, `/connector/key` and `/connector/responses/:id` with no `Origin`, plus the refusals.
- **LOW — Pages security headers.** `functions/mcp.js` and `functions/status.js` now send
  `x-frame-options: DENY` and `referrer-policy: no-referrer` on proxied responses and on the `503`
  `mcp-unavailable` answers, matching `_headers` and the Worker `SECURITY_HEADERS`.
- **LOW — Worker admin routes.** Every `readJson` catch in `index.mjs` maps `body-too-large` to `413` (the four
  admin routes were `400`), and `POST /relay/v1/admin/enroll` validates `expiresInMs` within `60_000 … 30 days`
  (`400 enrollment-ttl-invalid` for non-finite, negative, too small or too large), so `Date#toISOString` cannot
  throw a `500`.
- **LOW — Durable Object bounds.** `#broadcast` compares `connector.secret_hash` with the socket's
  `credentialHash` and closes `1008` on mismatch; `#response` and `webSocketMessage` use the shared
  `bodyLimit(env)` (`BODY_LIMIT_BYTES`, UTF-8 bytes) instead of a 256 KiB character count. Miniflare does not
  surface a broadcast-initiated `close(1008)`, so that test asserts the observable property — the stale socket
  receives no sealed request — and fails without the hash check.
- **Verification:** `npm run test:cloudflare` **26/26**, `npm test` **1110/1110**, `npm run check` exit 0,
  `npm run build:pages` 38 entries, `git diff --check` clean.
- **NOT deployed.** `pharmasoins-relay` still runs `70ffffae` (preview `8f2054b9`); deploying the fixes needs a
  separate approved `wrangler deploy` after re-review. Pushing to `pharmasoins/main` does rebuild the
  `pharmasoins-git` Pages site, which updates `functions/{mcp,status}.js` on Pages only — not the Worker.
- **Also unchanged:** `graph_info` still reports `aipharmagent.com/mcp` until the host `.env`
  `AIPHARM_MCP_PUBLIC_URL` is updated; that host change stays out of scope.

## Worker deploy of the `HEAD` parity (`2e7dd9a` code) — 2026-11-22

Owner approved `wrangler deploy` for the two pharmacy Workers only. No secret was set, no D1 migration,
no Pages/DNS/mail/tunnel edit and no plan change was made.

- **Account and packaging.** Wrangler `4.166.0`; `CLOUDFLARE_API_TOKEN` read in memory from the 0600 file
  (never printed) with account `9c082974f711f7abc681f9168cf9ffe3` = "Pharmasoinsqc@gmail.com's Account".
  `wrangler deploy --dry-run` (production and `--env preview`) both packaged cleanly at
  **103.88 KiB / 22.69 KiB gzip** with the expected bindings (`DB` → the per-environment D1,
  `PHARMACY` → `PharmacyRelay`, `ACTIVATION_POLICY` `synthetic-only`, preview `DEMO_NOTICE` set).
- **Deployed versions.** `pharmasoins-relay` → **`70ffffae-0957-427c-ad85-32cb8568ab52`** (cron `*/5`,
  `workers_dev = false`, D1 `69377506-…`). `pharmasoins-relay-preview` → **`8f2054b9-b84f-40c1-b006-12860a44d2af`**
  (`https://pharmasoins-relay-preview.pharmasoins.workers.dev`, D1 `55e9fbe0-…`).
- **Live verification (real requests, in-memory probe).** `HEAD` **200** with **0 body bytes** and the same
  `content-type` on `https://pharmasoins.ca/relay/v1/{health,client-config,terms,directory}`; the matching
  `GET` bodies are **2114 / 2003 / 4487 / 53** bytes. `/relay/v1/health` still reports
  `authorization: "nonclinical-only"`, `clinicalEnabled:false`, `clinicalData:false`,
  `holdsPrivateKeys:false`, `realPatientData:false`, `realPatientReady:false` with all **12** gates
  `unresolved`; `/relay/v1/directory` is `{"total":0}`; `/relay/v1/admin/pharmacies` **503**
  `operator-not-configured` (45 bytes). Preview `/relay/v1/health` `HEAD` **200**/0 bytes, `GET` **200**
  (2114); the preview `DEMO_NOTICE` is surfaced on `/relay/v1/client-config` (`GET` 200, `HEAD` 200/0 bytes,
  `demoNotice: "Environnement de démonstration synthétique — aucune donnée de patient réelle."`), not in the
  `/health` payload. `https://pharmasoins.ca/` **200**, `/status` **200** (`sharedClinicalReady:false`),
  `/mcp` **401** `reader token required`.
- **Checks.** `npm run test:cloudflare` **21/21**, `npm test` **1105/1105**, `npm run check` exit 0
  (38-entry `build:pages`), `git diff --check` clean.
- **Still open / not claimed.** `OPERATOR_TOKEN` stays unset, so enrollment/approval and the synthetic
  encrypted round trip are still not live-verified; no pharmacist reviewed anything (`coverage.json`
  `31/31 unknown`); `clinicalReady:false`, `realPatientData:false`, `clinicalEnabled:false` unchanged.
- **Next action (single owner decision).** Set `OPERATOR_TOKEN`, or start Tier 1/Tier 2 pharmacist review,
  or commission the independent security review. Token rotation is deliberately deferred per the owner
  until the product is in final production form.

## R5 review queue, MCP session headers, Worker HEAD parity and the MCP tunnel — 2026-11-22

Owner approved exactly two items: (1) one dedicated pharmacy-only Cloudflare Tunnel for `mcp.pharmasoins.ca`
allowing only `/mcp`, `/status`, `/health` → `http://172.18.0.1:27133`, plus `MCP_ORIGIN` on
`pharmasoins-git`; (2) the R5 code slice. **The `pharmasoins-relay` Worker was deployed on 2026-11-22** as
version `70ffffae-0957-427c-ad85-32cb8568ab52` (preview `8f2054b9-…`), so the new `HEAD` support is live and
verified with real requests (see the deploy section above).

- **R5 — prioritised pharmacist review queue.** `scripts/curation-backlog.mjs` keeps `curationBacklog()`
  byte-identical and adds `curationPriority({ inbox, coveragePath })` plus `--priority` (read-only). It
  scans only `official-*`/`pl67-*` folders with the existing symlink-safe path walk, `O_NOFOLLOW`
  bounded 256 KiB reads and slug check, skips any folder already human-reviewed, and emits **only**
  `slug`, `tier`, `sourceHost`, `candidateCount`, `packageReady`, `humanReviewed`, `rightsRecorded`
  (plus `coverageSummary` `{total, unknown, reviewed}` and per-tier counts). Tiers: `pl67-*` and known
  legal hosts → `tier1-pl67-legal`; INESSS/OPQ/MSSS/Canada.ca → `tier2-clinical-guidelines`; RAMQ hosts →
  `tier3-ramq-billing`; anything else `other`. Every other argument still fails with the same message as
  before. Real local run (`node scripts/curation-backlog.mjs --priority`): 145 unreviewed items —
  **10** tier1, **135** tier2, **0** tier3, **0** other; 145 `packageReady`, 13 `rightsRecorded`;
  `coverageSummary` `31/31 unknown` (unchanged `coverage.json`). The output was checked for quote/URL/
  filename leakage: none. `packageReady` is a validated current proposal, not a permission;
  `rightsRecorded` is a recorded rights shape, not an eligibility decision.
- **MCP proxy session headers.** `functions/mcp.js` now forwards `mcp-session-id` and
  `mcp-protocol-version` from the upstream response (keeping `content-type`, `cache-control: no-store`,
  `x-content-type-options: nosniff`). Without them a Streamable HTTP client could never keep its session.
- **Worker `HEAD` parity (code only).** `/relay/v1/{health,client-config,terms,directory}` and
  `/relay/v1/directory/:id` accept `HEAD` and return the GET status and headers with a null body; the new
  Miniflare test covers all five plus the 404 path. **Deployed 2026-11-22** as `pharmasoins-relay`
  version `70ffffae-0957-427c-ad85-32cb8568ab52` (preview `8f2054b9-…`); see the deploy section above.
- **Tunnel (Part B).** `cloudflared 2026.11.1` installed from the Cloudflare apt repo (amd64). Preflight
  reads: account `200`, zone DNS **10** records, project `pharmasoins-git` with `NODE_VERSION 22` and
  `RELAY` → `pharmasoins-relay`/production. `POST /cfd_tunnel` → id `000a45ed-16de-49fa-999b-22dea281c6bb`
  (`config_src: cloudflare`, status **healthy**, 4 connections). Token pulled from the API in memory into
  `/etc/pharmasoins-mcp-tunnel/token.env` (**0600**, dir **0700**) and never printed;
  `/etc/systemd/system/pharmasoins-mcp-tunnel.service` (`cloudflared tunnel --no-autoupdate run`,
  `Type=notify`) is **active** and **enabled**. Ingress: `mcp.pharmasoins.ca` `^/(mcp|status|health)$` →
  `http://172.18.0.1:27133`, default `http_status:404`. Proxied CNAME `mcp.pharmasoins.ca` →
  `000a45ed….cfargotunnel.com` (record `234488e2c11a34b37499d3f851d9f307`, TTL 1): zone count **11**, the
  previous **10** records byte-identical (ids, contents, proxy flags, TTLs), no duplicates.
  `PATCH /pages/projects/pharmasoins-git` added `MCP_ORIGIN=https://mcp.pharmasoins.ca` and read back
  `NODE_VERSION 22`, `RELAY` production and preview services, `compatibility_date 2026-11-19` and the
  preview env vars all intact.
- **Origin host allowlist.** The first tunneled request answered `403 Invalid Host: mcp.pharmasoins.ca`
  because `.env`'s `AIPHARM_ALLOWED_HOSTS` was narrower than `server.mjs`'s default. `mcp.pharmasoins.ca`
  was appended to that value (4 → 5 hosts, other values untouched, never printed) and only
  `aipharmagent-mcp.service` was restarted. Tunnel results via `--resolve mcp.pharmasoins.ca:443:172.64.80.1`:
  `/health` **200** `{"ok":true,"contextGraphId":"aipharmagent","readerConfigured":true}`, `/status`
  **200** `sharedClinicalReady:false`, `/mcp` **401** `reader token required`, `/writer` and `/writer/x`
  **404** (ingress default). The local resolver still returns nothing for the new name (the known
  pre-existing local resolver artifact); authoritative and `1.1.1.1` answer `172.64.80.1`.
- **Live verification of `2e7dd9a` and `a305d4d` (2026-11-22, in-memory script, no secret printed).**
  Push of `2e7dd9a` to `pharmasoins/main` built `18d01f26` (`deploy/success`, `github:push`, 04:32:42Z),
  then the docs commit `a305d4d` built the current canonical `6b015de9` (`deploy/success`, `github:push`,
  04:34:25Z); both rebuilt `pharmasoins-git` from this tree, so the live Pages Functions carry the new
  `functions/mcp.js` and `MCP_ORIGIN`. Measured on `https://pharmasoins.ca/mcp`: unauthenticated `POST` →
  **401** `reader token required`. With the reader token (read in memory from `.env`, never printed):
  `initialize` → **200** (`text/event-stream`), protocol `2025-06-18`, server `aipharmagent` `0.1.0`, and
  **no `mcp-session-id`** — the origin is stateless here, so the new header forwarding is proven by unit
  test only; `tools/list` → exactly 4 reader tools (`search_evidence`, `get_evidence`, `graph_info`,
  `search_graph`), **`stage_source` absent**; `graph_info` → `contextGraphId: aipharmagent`,
  `access: reader`, `view: shared-working-memory`, its `mcp` text field still advertising the legacy
  `https://aipharmagent.com/mcp`; `search_evidence` `{term:"Loi 67", limit:2}` → **2** cited SWM hits
  (`…/claim/pl67-2024-c31-presentation/c01`, `c02`), each `reviewStatus: scraper-extracted`,
  `humanVerification: not-human-verified`, `needsHumanReview: true`, `applicability {status:"unknown",
  authority:false}` (the same call without `limit` returns 5); `get_evidence` on `c01` → same id and
  labels, `publicationStatus: "scraper-extracted; not human verified"`, `sourceDocument` + `sourceQuote` +
  `pageNumber:"2"` and a `useTimeWarning`; `tools/call stage_source` with the reader token → `isError`,
  `MCP error -32602: Tool stage_source not found`, and **no clinical write was attempted**.
  `GET https://pharmasoins.ca/status` → **200** with `sharedClinicalReady:false`, `reviewedCoverage`
  `{total:31, unknown:31, reviewed:0}`, `candidateCount:1290`, `proposals:145`, `officialDocuments:145`;
  the payload exposes no `clinicalReady`/`realPatientData` key, so those stay policy statements rather
  than measured flags. Project read-back (`GET /accounts/9c082974…/pages/projects/pharmasoins-git`):
  canonical `6b015de9` of `a305d4d`; production env keys `MCP_ORIGIN`
  (`https://mcp.pharmasoins.ca`) and `NODE_VERSION` (`22`) with `RELAY` → `pharmasoins-relay`/production;
  preview keys `NODE_VERSION` only (**no `MCP_ORIGIN`**, so a preview build still answers 503 on `/mcp`)
  with `RELAY` → `pharmasoins-relay-preview`; `compatibility_date 2026-11-19`, no flags, **no
  `OPERATOR_TOKEN`**. `systemctl is-active pharmasoins-mcp-tunnel` and `aipharmagent-mcp` → both
  **active**.
- **Checks.** `npm run test:cloudflare` **21/21** (20 + the new HEAD test), `npm test` **1105/1105**
  (1101 + 4 new: 2 priority-queue, 1 MCP session headers, 1 Worker HEAD), `npm run check` exit 0,
  `npm run build:pages` 38 entries, `git diff --check` clean.
- **Still open / not claimed.** `OPERATOR_TOKEN` stays unset; no pharmacist reviewed anything, so `coverage.json` stays `31/31 unknown`;
  `clinicalReady:false`, `realPatientData:false`, `clinicalEnabled:false` and the synthetic-only policy
  are unchanged. `graph_info` still advertises `https://aipharmagent.com/mcp` as the endpoint. Preview
  builds carry no `MCP_ORIGIN`. One read-only probe hit a header-format error that echoed the Cloudflare
  API token into a tool log (no value repeated here); that is the open rotation item in
  `owner-actions-cloudflare.md`, and the probe script now redacts every error string. The `pharmasoins-dev`
  DKG read returned "(no activity)" before this run and the one checkpoint after it is the only entry.
- **Next action (single owner decision).** Set `OPERATOR_TOKEN` to exercise the admin/enrollment paths, or
  start pharmacist review, or commission the independent security review.


## Custom-domain cutover to `pharmasoins-git` — 2026-11-22 (completed; old project kept as rollback)

The owner explicitly approved moving exactly the two custom domains. Nothing else on the zone, the mail
records, Access, the Worker/D1/DO resources, `OPERATOR_TOKEN`, `MCP_ORIGIN` or the other domains was touched.

- **Preflight (read only, account verified before any write).** `GET /accounts/9c082974f711f7abc681f9168cf9ffe3`
  → 200, `"Pharmasoinsqc@gmail.com's Account"`; `GET /zones/6578282ad65d417096b3d25d83585282` → 200,
  `pharmasoins.ca`, status `active`, same account. Zone held **10** records: apex and `www` CNAME →
  `pharmasoins.pages.dev` (proxied, TTL 1), CNAME `send`/`rsend` → `send|rsend.forge.rmta.net` (DNS only,
  TTL 3600), 3 MX → `route1|2|3.mx.cloudflare.net`, SPF TXT, `cf2024-1._domainkey` TXT, `resend._domainkey` TXT.
  `pharmasoins-git` canonical deployment `3198d632` (`deploy/success`, commit `e77f8d6`, `github:push`), no
  custom domain, `RELAY` → `pharmasoins-relay`/production and `pharmasoins-relay-preview`/preview; `pharmasoins`
  canonical `e4e6a82b` (`deploy/success`, manual `ad_hoc`), domains `pharmasoins.ca` + `www` both
  `active`/`active` with a Google certificate.
- **Cutover API results, in order.** `DELETE /pages/projects/pharmasoins/domains/{pharmasoins.ca,www.
  pharmasoins.ca}` → **200** twice; `POST /pages/projects/pharmasoins-git/domains` → **200** twice
  (`status initializing`, `ca google`); `PATCH /zones/…/dns_records/{id}` on the two web CNAMEs with
  `{content:"pharmasoins-git.pages.dev", proxied:true, ttl:1}` → **200** twice. Removing the domains did not
  delete the DNS records. Four further PATCH calls that the script aimed at the MX/TXT rows were refused
  **400** (`1046 managed by Email Routing`, `9004 type cannot be proxied`) and changed nothing — confirmed by
  re-hashing all eight non-web records afterwards: **8/8 byte-identical** (same ids, contents, proxy flags,
  TTLs). Record ids for the two web CNAMEs are now `4ae346b04f05fbfb76e907436a4f959a` (apex) and
  `8faa0c4dbcd32d8a1ecdb2da807897c7` (`www`).
- **Domain validation honestly.** Attaching the domains *before* the CNAME pointed at the new project left both
  in `error / "Domain is incorrectly configured"` with `validation initializing` and a **522** on both
  hostnames. Deleting and re-adding after the DNS switch moved them to `validation active / verification
  pending`, then back to `error`; the state that finally settled was reached by removing the pair, deleting
  the two CNAMEs, re-adding the domains and re-creating the records to `pharmasoins-git.pages.dev`. Both
  domains then reported `status active, validation active, verification active` (Google CA) and both
  hostnames answered **200**. The outage was a **~10 minute** 522 window caused by this ordering, not by the
  Worker or the DNS content; the documented Pages behaviour (a CNAME added before the domain is associated
  produces a 522) matches what was observed.
- **Live verification on `https://pharmasoins.ca` and `https://www.pharmasoins.ca`** (TLS verified,
  `ssl_verify_result 0`, Google edge certificate): `/`, `/patient`, `/professionnel`, `/agent`, `/documents`,
  `/conditions`, `/register`, `/staff`, `/intake` → **200** with `cache-control: no-store` and the strict CSP
  (`default-src 'none'; script-src 'self'; … form-action 'none'`); French titles unchanged.
  `/relay/v1/health` → 200 `authorization nonclinical-only`, `clinicalEnabled:false`, `clinicalData:false`,
  `realPatientData:false`, **12** unresolved gates; `/relay/v1/terms` → 200 `version 2026-11-20-draft-1`,
  `draft-pending-quebec-legal-review`; `/relay/v1/directory` → 200 `total: 0`;
  `/relay/v1/admin/pharmacies` → 503 `operator-not-configured`; `/mcp` and `/status` → 503
  `mcp-unavailable`. `www` returns the same 200s including `/relay/v1/health`. `https://aipharmagent.com/` and
  `https://demo.aipharmagent.com/` still **302** to the `valcyclovir.cloudflareaccess.com` Access login. No
  registration, enrollment, connector or operator write was attempted.
- **Rollback record.** `pharmasoins` still exists with **no** custom domain and its manual deployment
  `e4e6a82b` intact; `pharmasoins.pages.dev` still serves it. Rollback = re-add the two domains to `pharmasoins`
  and PATCH the same two CNAME records back to `pharmasoins.pages.dev` (proxied, TTL 1). Both projects still
  carry the same `RELAY` bindings in production and preview.
- **Checks.** `npm run test:cloudflare` **20/20**, `npm test` **1101/1101**, `npm run check` exit 0 (38 build
  entries), `git diff --check` clean. Docs only; no runtime code changed in this slice.
- **Still blocked, unchanged.** `OPERATOR_TOKEN` unset (`/relay/v1/admin/*` 503), no `MCP_ORIGIN`
  (`/mcp`, `/status` 503), synthetic encrypted round trip and WebSocket upgrade through the Pages binding
  unverified, and every legal/clinical/copyright gate open. `clinicalReady:false`, `realPatientData:false`,
  `clinicalEnabled:false`.
- **Next action (single owner decision).** Set `OPERATOR_TOKEN` (and later `MCP_ORIGIN`) so the admin,
  enrollment and encrypted-round-trip paths can be exercised; otherwise the public plane is at its intended
  non-clinical ceiling.

## Parallel Pages Git project created and built — 2026-11-22 (create + first build only; custom-domain cutover not started)

The owner supplied a PharmaSoins-only Cloudflare credential and authorised retrying the already-approved parallel
Git project. Exactly one create was issued; it **succeeded**. No custom domain, DNS, mail, Access, secret, MCP
origin, Worker, D1 or Durable Object was changed, and the live project was only read.

- **Auth and target account verified before the write.** `GET /accounts/9c082974f711f7abc681f9168cf9ffe3` with the
  supplied bearer token → **HTTP 200**, account `id 9c082974f711f7abc681f9168cf9ffe3`,
  `name "Pharmasoinsqc@gmail.com's Account"`. No other account, credential or project was read.
- **Preflight.** `GET .../pages/projects/pharmasoins-git` → **404 / `8000007`** project not found. The account
  listed one project, `pharmasoins` (`source: null` Direct Upload, domains `pharmasoins.pages.dev`,
  `pharmasoins.ca`, `www.pharmasoins.ca`, canonical deployment `e4e6a82b` `deploy/success` of 2026-11-21T04:55Z,
  `RELAY` service binding present in both environments) — read only, unchanged.
- **Create.** `POST /accounts/9c08…/pages/projects` with `name pharmasoins-git`, `production_branch main`,
  `build_config {build_command "npm run build:pages", destination_dir "dist"}`, `source github` →
  `pharmasoins/pharmasoins`, `production_deployments_enabled true`, `preview_deployment_setting "none"`,
  `pr_comments_enabled false`, `deployment_configs.production.services.RELAY` → `pharmasoins-relay`/production,
  `preview.services.RELAY` → `pharmasoins-relay-preview`/preview, `NODE_VERSION 22` and
  `compatibility_date 2026-11-19` on both → **HTTP 200, `success: true`, no errors**. The previous `401 /
  8000011` did not recur, so the missing authorisation step was the blocker and is now complete.
- **Result.** Project `pharmasoins-git`, subdomain `pharmasoins-git.pages.dev`, only domain
  `pharmasoins-git.pages.dev`, `source.config` bound to `owner_id 359390453` / `repo_id 1466189860`,
  `preview_deployment_setting "none"`, `RELAY` → `pharmasoins-relay` (production) and
  `pharmasoins-relay-preview` (preview), `NODE_VERSION 22` plain text, `compatibility_date 2026-11-19`.
  **No deployment was queued by the create itself** (`/deployments` → 0 after ~2 minutes): the Pages API
  create does not start an initial build, so the first build came from the docs push to `pharmasoins/main`
  (commit `30680e5`, `deployment_trigger github:push`, branch `main`).
- **First Git build succeeded.** Deployment `1f356543-8e50-4e9f-8804-5c0abf860a36` (`1f356543`),
  `environment: production`, `stage deploy/success`, built commit `30680e5`, canonical URL
  `https://1f356543.pharmasoins-git.pages.dev`. This is a real Git-backed build, not a manual upload.
- **Every push to `pharmasoins/main` re-builds.** The follow-up docs commit `94831b2` produced deployment
  `4a2d5f75` (`deploy/success`, same content), so a further docs push will add another identical build and
  become canonical. Builds are cheap and idempotent here, but each docs update costs one build.
- **`pharmasoins-git.pages.dev` verified read-only (2026-11-22), on `1f356543.pharmasoins-git.pages.dev`.** `/`, `/patient`, `/professionnel`, `/agent`,
  `/documents`, `/conditions`, `/register`, `/staff`, `/intake` → **200** with the strict relay CSP and
  `cache-control: no-store`. `/relay/v1/health` → 200 `authorization: "nonclinical-only"`,
  `clinicalEnabled:false`, `clinicalData:false`, `realPatientData:false`, `holdsPrivateKeys:false`,
  `readiness.realPatientReady:false` with **12** unresolved gates (`operator-rprp-identified`, `efvp-completed`,
  `processor-contracts`, `lrsss-opinion`, `retention-schedule`, `rights-procedure`, `incident-response`,
  `security-review`, `privacy-review`, `clinical-review`, `legal-terms-approved`, `real-patient-authorization`).
  `/relay/v1/terms` → 200 `version 2026-11-20-draft-1` (`draft-pending-quebec-legal-review`).
  `/relay/v1/directory` → 200 `total: 0`. `/relay/v1/admin/pharmacies`, `/mcp` and `/status` → 503
  `operator-not-configured` / `mcp-unavailable` (matching the live site). `RELAY` therefore works through the
  Pages service binding on the Git project too.
- **Origin behaviour, honestly.** The Pages Function still sends its fixed `Origin: https://pharmasoins.ca`
  to the Worker, so the `.pages.dev` origin does not weaken the Worker's `Origin` check and no registration
  write was attempted from it. Registering from `pharmasoins-git.pages.dev` in a browser would still be
  refused by the Worker unless the function's origin were changed — deliberate, and unchanged by this slice.
- **Live state confirmed untouched.** `pharmasoins` still `source: null`, canonical `e4e6a82b`
  (`deploy/success`, 2026-11-21T04:55Z), domains `pharmasoins.pages.dev`/`pharmasoins.ca`/`www.pharmasoins.ca`;
  apex, `www` and `pharmasoins.pages.dev` → 200 with CSP and `no-store`; `/mcp` on the apex → 503. No DNS,
  mail, Access, Worker, D1 or DO change.
- **Checks run after the doc commit.** `npm run test:cloudflare` **20/20**, `npm test` **1101/1101**,
  `npm run check` exit 0 (38 build entries), `git diff --check` clean. Docs/README only; no runtime code
  changed in this slice.
- **Deliberately not done.** No custom domain, no CNAME/DNS record, no mail/Access edit, no `MCP_ORIGIN`, no
  `OPERATOR_TOKEN` or any new secret, no manual-upload fallback on the new project, no paid upgrade, no
  registration or connector write, no Access policy change. The custom-domain cutover needs its own approval
  and the live project stays until then.
- **Next action (single owner decision).** Approve or defer the staged `pharmasoins.ca`/`www` cutover to
  `pharmasoins-git` (remove the custom domains from the old project, add them to the new one, re-add `RELAY`).
  Until then the live site keeps serving the manual upload `e4e6a82b`, and every later push to
  `pharmasoins/main` triggers a new build on `pharmasoins-git` only.

## Parallel Pages Git project — blocked on the Cloudflare-side GitHub authorisation — 2026-11-22 (superseded by the section above)

The owner approved exactly one action: create and deploy a parallel Git-linked Pages project from the private
`pharmasoins/pharmasoins` (`main`, repo root, build `npm run build:pages`, output `dist`), with isolated
preview bindings and clinical readiness off, leaving the live project and DNS unchanged. The write was
**refused by Cloudflare**; nothing was created, deployed or moved.

- **App install verified from organisation metadata, not from the owner's statement.** `GET
  /orgs/pharmasoins/installations` (user token, `read:org`) now returns one installation: id `184525582`,
  `app_id 85455`, `app_slug cloudflare-workers-and-pages`, `repository_selection: "all"`, `suspended_at:
  null`, created `2026-11-21T20:49:05-05:00`, `html_url .../installations/184525582`. The install blocker
  recorded on 2026-11-21 is therefore resolved. `GET /repos/pharmasoins/pharmasoins/installation` answers
  `401 "A JSON web token could not be decoded"` for a user token (App JWT only) and was not used as
  evidence; `/user/installations` was **not** retried.
- **Read-only preflight.** `pharmasoins-git` absent (`8000007`); the account lists only `pharmasoins`
  (`source: null`, Direct Upload, domains `pharmasoins.pages.dev`/`pharmasoins.ca`/`www.pharmasoins.ca`,
  `RELAY` → `pharmasoins-relay` production and `pharmasoins-relay-preview` preview, deployment `e4e6a82b`
  at commit `8bf6ddd`, status success). Workers `pharmasoins-relay` / `pharmasoins-relay-preview` and D1
  `69377506…` / `55e9fbe0…` unchanged. Token is account-owned (the `/user/tokens/verify` probe answers
  `1000 Invalid API Token` by design; `/accounts` returns account `9c082974f711f7abc681f9168cf9ffe3`).
- **Write attempt and exact denial.** `POST /accounts/9c08…/pages/projects` with
  `source:{type:"github",config:{owner:"pharmasoins",repo_name:"pharmasoins",production_branch:"main",
  production_deployments_enabled:true,preview_deployment_setting:"none",pr_comments_enabled:false}}`,
  `build_config:{build_command:"npm run build:pages",destination_dir:"dist"}`,
  `deployment_configs.production.services.RELAY` → `pharmasoins-relay`/production,
  `deployment_configs.preview.services.RELAY` → `pharmasoins-relay-preview`/preview,
  `NODE_VERSION 22` on both, `compatibility_date 2026-11-19` →
  **HTTP 401, error `8000011`, "There is an internal issue with your Cloudflare Pages Git installation. If
  this issue persists after reinstalling your installation, contact support: https://cfl.re/3WgEyrH."**
  Read-back after the refusal: `pharmasoins-git` still `404 8000007`, account project list still one
  project. No retry and no alternate path were attempted.
- **Diagnosis from current docs (2026-11-22).** The GitHub integration page separates **install** (an org
  owner grants repositories) from **authorize** (each person who connects a repository from Cloudflare
  authorises the app with their own GitHub user). The install exists; the Cloudflare-side connection does
  not, so Cloudflare cannot mint an installation token for the account API call. An account API token is
  not a GitHub user, so only the owner can finish that step in the dashboard. The API error text ("reinstall
  your installation") is consistent with that missing connection, not with a repository-selection problem
  (`repository_selection` is `all`).
- **Deliberately not done.** No retry after the 401, no second project name, no manual-upload substitute,
  no custom domain, no DNS/mail/Access edit, no secret, no paid upgrade, no clinical activation, no MCP
  origin. Live site re-read unchanged: apex and `www` 200 with `no-store` and the strict CSP, `/mcp` 503
  `mcp-unavailable`; the DNS record set (apex/www CNAME, three MX, SPF, DKIM, send/rsend) is unchanged.
- **Not verified.** The Git build itself, its commit SHA, deployment id, URL and Pages Functions behaviour,
  because no project was created. The existing live deployment is still the manually uploaded `e4e6a82b`,
  not Git-synced.
- **Next action.** Owner completes the one-time Cloudflare dashboard step — Workers & Pages → Create →
  Pages → Connect to Git → authorise `cloudflare-workers-and-pages` for the `pharmasoins` org — after which
  the same approved create can be retried. The custom-domain move (`pharmasoins.ca`/`www`) still needs its
  own exact approval; the existing project serves production and must not be deleted first.


## Post-deploy verification, Git-integration preflight and handoff corrections — 2026-11-21 (no deployment)

Verification-only pass after the live slice. **Nothing was deployed, deleted, cut over, restarted or changed
in Cloudflare/GitHub settings**; the live Pages project and every DNS/mail/Access setting were left alone.

- **Git preflight (read-only).** `GET /orgs/pharmasoins/installations` → `total_count: 0`, so the
  Workers & Pages GitHub App is still **not installed**; `GET /repos/pharmasoins/pharmasoins/installations`
  → 404, and `GET /user/installations` → 403 "You must authenticate with an access token authorized to a
  GitHub App in order to list installations" (user token, expected; not used as evidence). The app is
  `cloudflare-workers-and-pages` (owner `cloudflare`, current docs 2026-11-10). Account
  `9c082974f711f7abc681f9168cf9ffe3` and project `pharmasoins` verified: `source: null` (Direct Upload),
  domains `pharmasoins.pages.dev`/`pharmasoins.ca`/`www.pharmasoins.ca`, two production deployments with
  `e4e6a82b-820f-4245-82bc-8ec780c2bb40` canonical. No create/delete probe was made.
- **Docs answer.** Direct Upload cannot be converted: current Cloudflare docs say "you cannot switch to Git
  integration later. You will have to create a new project with Git integration". Least-disruptive supported
  path is a parallel Git project on its own `*.pages.dev`, verified first, then a staged custom-domain move
  (delete the CNAME, remove the domain from the old project, add it on the new one). The `pharmasoins`
  project **serves production, so it is not empty** and must not be deleted first; earlier "empty project"
  wording was wrong and is corrected in `docs/features.md`, `docs/owner-actions-cloudflare.md` and here.
- **Tests actually run this pass.** `npm run test:cloudflare` **20/20** (relay, connector socket, legal on
  Miniflare/workerd); `npm test` **1101/1101** exit 0; `npm run check` exit 0 (38 build entries);
  `git diff --check` clean. Chromium harnesses with the installed `playwright-core`/Chromium, synthetic
  fixtures only: `browser-check` **131/0**, `relay-intake-browser` **170/0**, `consultation-browser`
  **417/0**, `register-geo-browser` **8/0**, `staff-rights-browser` **26/0**. The single unexplained failure
  from the first post-deploy full run (name never captured) did **not** recur in this pass either; it stays
  historical and unproven, not "fixed".
- **Live probes (GET only).** `/`, `/patient`, `/professionnel`, `/agent`, `/documents`, `/conditions`,
  `/register`, `/staff`, `/intake`, `/comment` all 200 with `no-store` and the strict CSP; `/llms.txt` and
  `/styles.css?v=20261116-ux-1` 200; linked `.html` URLs 308 to the pretty path (expected); `/relay/v1/health`
  200 nonclinical with all gates unresolved, `/relay/v1/terms` 200 `2026-11-20-draft-1`,
  `/relay/v1/directory` 200 `total:0`; `/mcp` and `/status` 503 `mcp-unavailable`;
  `aipharmagent.com` and `demo.aipharmagent.com/consultation/` still 302 to the same Cloudflare Access app.
  Unknown paths (`/nope-xyz`, `/foo/bar`) return `index.html` with **200** and `public, max-age=0,
  must-revalidate` — a soft 404, still not fixed (a real 404 page is new user-visible copy, not a test-only
  change).
- **What is deployed vs not.** Live Pages bytes are the `dist` built *before* commit `2d4748b` (identical
  content to that commit's build script, but a manual upload, not commit-bound). The Worker on Cloudflare was
  deployed from the tree at `8bf6ddd` plus the then-uncommitted `wrangler.toml` ids; the worker code itself is
  unchanged since. `2d4748b` and `1f1de70` changed only docs, `wrangler.toml` ids and the Pages header
  generation, and **no new deployment was made today**. Unresolved: no `OPERATOR_TOKEN` (admin 503), so no
  live enrollment, encrypted round trip or socket-upgrade proof; no MCP origin; no independent review and no
  certification implied. `clinicalReady:false`, `realPatientData:false`, `clinicalEnabled:false`.


## PharmaSoins public plane on Cloudflare — 2026-11-21 (live, synthetic-only; Pages not Git-linked)

Owner-approved slice: create the private pharmacy repo, use the existing PharmaSoins Cloudflare account and
Namecheap domain API, and stand up the approved public plane. No paid plan, purchase or unrelated domain
change. Clinical storage/DKG stayed off Cloudflare and the `aipharmagent` graph was not written.

- **GitHub.** `pharmasoins/pharmasoins` created **private** in org `pharmasoins` (brxtrac is org admin),
  `main` = `8bf6ddd` then this commit; default branch `main`, no webhook, no Actions secret. The verified
  origin is still `brxtrac/aipharmagent-cg` (local `main` tracks `origin/main`); the pharmacy remote is the
  added remote `pharmasoins`, never a replacement. Nothing force-pushed and no existing repo was touched.
- **Account/zone, pre-existing and preserved.** Cloudflare account `9c082974f711f7abc681f9168cf9ffe3`
  ("Pharmasoinsqc@gmail.com's Account", Free Website plan), zone `pharmasoins.ca`
  `6578282ad65d417096b3d25d83585282` active since 2026-11-19, NS `angelina/jarred.ns.cloudflare.com`
  (registrar `dns1/dns2.registrar-servers.com`), registrar NS already delegated per the Namecheap
  `domains.getInfo` read, domain expiry 2027-11-18. DNSSEC disabled with no DS, so the delegation is
  unsigned. The 10 records found were left byte-identical: apex/www proxied CNAME → `pharmasoins.pages.dev`,
  three `MX route{1,2,3}.mx.cloudflare.net` (45/62/80), `v=spf1 include:_spf.mx.cloudflare.net ~all`,
  `cf2024-1._domainkey`, `resend._domainkey`, `send`/`rsend` CNAME → `forge.rmta.net`. No DMARC and no CAA
  record exists (absent before and after; not invented). Zone SSL mode `full`, always_use_https `off`.
- **Mail.** Email Routing is `enabled/ready` with the pre-existing `contact@` rule and a **disabled** drop
  catch-all. The published privacy contact `info@pharmasoins.ca` had no rule, so one literal forward rule
  (`0cb34f9e22434b57a450a1fe4a1a51bf`) to the account's verified destination was added — additive, no
  existing rule changed, no mailbox read, no mail sent, so delivery is configured but untested.
- **Pages.** Project `pharmasoins` pre-existed as **direct upload with zero deployments** (so `pharmasoins.ca`
  was a Cloudflare 522 before this run). Git integration is **blocked**: `POST /pages/projects` with a
  `source` returns `8000011` (no Pages Git installation) and `GET /orgs/pharmasoins/installations` is empty;
  the Cloudflare Pages GitHub App must be installed by the operator in the dashboard (interactive OAuth).
  An **interim** `wrangler pages deploy dist` was run instead and is explicitly **not Git-synced**: production
  `pharmasoins.ca`/`www`/`pharmasoins.pages.dev`, deployment `e4e6a82b.pharmasoins.pages.dev`, 33 files +
  Functions + `_headers` + `_routes.json`. Service bindings were set on the project: `RELAY` →
  `pharmasoins-relay` (production) and `pharmasoins-relay-preview` (preview). A later Git-linked project
  cannot reuse this deployment: Direct Upload cannot be converted, so the supported least-disruptive path is a
  **parallel** Git-integrated project on its own `*.pages.dev` host first, then a staged move of the
  `pharmasoins.ca`/`www` custom domains (delete the CNAME and remove the domain from the old project, then add
  it on the new one). The current project serves production and must not be deleted first.
- **Cloudflare fix in this slice.** Pages answers `/x.html` with a 308 to `/x`, so the generated per-page
  `no-store` blocks no longer matched the served path and pages fell back to `public, max-age=0,
  must-revalidate`. `scripts/build-pages.mjs` now emits both `/x.html` and `/x` (`NO_STORE_PATHS`);
  `test/pages-build.test.mjs` asserts `/intake`. `deployment_configs.production.html_handling="none"` was
  rejected by the API (silently dropped), so the header fix is the supported path.
- **Worker/D1/DO.** `pharmasoins-relay` deployed (version `e34befe2-8c02-4f48-b763-3946efd8e3d7`, cron
  `*/5`), D1 `pharmasoins-relay` `69377506-3e53-45cf-a1a5-8544b69fa4b2`, DO namespace `7ee9d75e…`;
  `pharmasoins-relay-preview` deployed (version `88fa5789…`, `https://pharmasoins-relay-preview.pharmasoins.workers.dev`,
  D1 `55e9fbe0-4420-45af-a3a2-478bbcfdac30`, DO `9c3041e0…`). `0001_relay.sql` applied to both (13 tables in
  production). The account had no workers.dev subdomain, so the free `pharmasoins` subdomain was registered —
  `wrangler deploy` refuses without one. D1 ids are written into `cloudflare/wrangler.toml`; no secret is in
  the repo.
- **Operator token deliberately not set.** Inventing an `OPERATOR_TOKEN` nobody can retrieve would leave the
  admin API unusable and still unowned, so `/relay/v1/admin/*` answers `503 operator-not-configured` (fail
  closed). The operator runs `npx wrangler secret put OPERATOR_TOKEN` with their own value, then CLI
  enrollment/approval works.
- **Live checks this run** (curl/openssl, `server: cloudflare`): apex and `www` 200 with the strict CSP and
  `no-store`; `/patient`, `/professionnel`, `/agent`, `/documents`, `/conditions`, `/register`, `/staff`,
  `/intake` 200 (via the 308 pretty-URL hop) and `/site.js` 200; `/relay/v1/health` 200 with
  `authorization:"nonclinical-only"`, `clinicalEnabled:false`, `clinicalData:false`,
  `holdsPrivateKeys:false`, `realPatientData:false`, `realPatientReady:false` and 12 unresolved named gates;
  `/relay/v1/directory` 200 `{"total":0}`; `/relay/v1/terms` 200 `2026-11-20-draft-1`
  `0cea4ef7…`; `/relay/v1/client-config` 200; a write with a foreign `Origin` 403 `origin-refused`;
  `/mcp` and `/status` 503 `mcp-unavailable` (no `MCP_ORIGIN` tunnel was created); `mcp.pharmasoins.ca`
  does not resolve. Preview worker `/relay/v1/health` 200 with the same nonclinical flags. Registration
  gates live without writing a row: no acceptance 400 `terms-acceptance-required`, `accepted:true` on version
  `2020-01-01` 409 `terms-version-stale`, and the sixth request in the window 429 `rate-limited`; preview
  `/relay/v1/admin/pharmacies` 503 `operator-not-configured`.
- **Verification.** `npm test` **1101/1101** (one earlier full run reported a single failure whose name was
  not captured and did not reproduce in two later full runs), `npm run check` exit 0 (build 38 entries),
  `test/pages-build.test.mjs` 8/8, `git diff --check` clean. Worker emulator suites were not re-run here;
  the deployed bytes are the pushed tree.
- **Known limits / not verified.** Pages Git build; the synthetic encrypted round trip and WebSocket upgrade
  through the Pages service binding (needs the operator token and an enrolled synthetic pharmacy, so
  registration/approval/verify were not exercised live); `/nope` returns `index.html` with **200**
  (SPA-style fallback the API would not let us switch off) — soft 404, not a security issue; D1/DO restore
  drill; platform log and backup retention; free-plan limits; and any load or latency claim. `clinicalReady:false`,
  `realPatientData:false`, `clinicalEnabled:false` and the synthetic-only activation policy are unchanged.

## Slices R1–R4 — relay terms parity, public surface, dual-schema SWM, ingestion unblock (2026-11-20)

Plan: `.opencode/plans/pharmasoins-readiness-and-graph-plan.md` (kept untracked/local by owner choice).
Commits on `origin/main` (`brxtrac/aipharmagent-cg`): `0a59d61` (R1), `4744bf2` and the favicon polish
(R2), `4a6b398` (R3), `df669d9` (R4), plus the docs commit for this section.

- **R1 — Node relay terms parity.** `relay/store.mjs` schema v3 adds `terms_version/terms_hash/
  terms_status` (additive `ALTER TABLE`) and an immutable `relay_terms_acceptances` row written in the
  same transaction as the claim; approval binds only `pharmacy_id`. `relay/server.mjs` imports the
  Worker's `cloudflare/worker/terms.mjs`, serves `GET /relay/v1/terms`, advertises `termsVersion` and
  validates every acceptance before any write (400 missing/other, 409 stale, 400 representative
  mismatch). `/opt/aipharmagent-relay` now also carries `cloudflare/worker/terms.mjs`.
- **R2 — public surface.** `dist/` is central-only (local `consultation/assets/*`, `consultation/
  {i18n,definition}.js` removed); `/consultation/staff` and `/collecte/` dead links replaced;
  `aria-current` and one `intake.css?v=20261120-r1`; envelope-encryption wording plus central
  key/JS trust disclosure in terms/conditions/legal draft with `TERMS_VERSION 2026-11-20-draft-1`;
  `llms.txt` matches encrypted draft autosave; `/writer` drift removed from README/checklist/nginx
  include; data-URI favicon removes the only console 404. New spawned-server Streamable HTTP test
  covers Accept negotiation, reader/owner tool surfaces, `get_evidence`, 401 and the capacity bound.
  NPM `6.conf`/`12.conf` use `/data/nginx/custom/pharmasoins_headers.conf`, add the Pages CSP to
  static HTML, `no-store` on `conditions.html` and drop the retired `staff-central.js` route.
- **R3 — dual-schema SWM.** `evidence.mjs` reads curated `ClinicalCandidate` **and** legacy
  `aipharmagent.org/onto#ClinicalClaim` from `shared-working-memory` only. Legacy rows are always
  `scraper-extracted` / `not-human-verified` / `needsHumanReview:true`; nothing upgrades them.
  Search matches claim, quote, topic, `sourceDocument`, document title and `appliesTo`, including
  compacted variants (`PL 67` → `pl67`). `query-guard.mjs` permits one read-only triple over the
  legacy IRIs/`prov:wasDerivedFrom`/`urn:pharmagent:`; read cap 20 → 60 per token per 60 s.
- **R4 — ingestion unblock.** `INTAKE_PHI` gains only a closed heading/label allowlist (determiner +
  real line/column break, blank form labels); real names stay blocked. `foundation-loop` skips
  idempotent proposals. Already-quarantined hard publication deferrals are `attention-required`, not
  a 60-second failure loop. Oversized documents split into `part i/N` under 256 KiB sharing
  `sourceSha256`/`sourceDocument`; `collect` verifies every part. Réclamacie `>8 MiB` reports
  `oversized-manual-required`; `docs/manual-source-intake.md` documents the RAMQ/oversized runbook;
  the Hermes wrapper defaults to 2 conversions/run (2×420 s < 900 s stage cap).

### Verification actually run

- `npm test` **1098/1098**; `npm run check` exit 0 (build 38 entries after the Pages cleanup);
  `git diff --check` clean; `npm audit --omit=dev --audit-level=high` no high (2 moderate transitive).
- Chromium: `browser-check` **131/0**, `relay-intake-browser` **170/0**, `consultation-browser`
  **417/0**, `register-geo-browser` **8/0**, `staff-rights-browser` **26/0**.
- Real PDFs re-screened through `INTAKE_PHI`: Alzheimer **passes**, OIPI externe **passes** (blank
  form labels), OIPI outpatient **still blocked** on the English `PATIENT IDENTIFICATION` header —
  kept fail-closed, not allowed.
- Live after deploy: `27136/relay/v1/terms` **200** `2026-11-20-draft-1`; `27136/relay/v1/
  client-config` carries the version; `27135/connector/status` `clinicalReady:false`,
  `realPatientData:false`, `clinicalEnabled:false`; `27134/consultation/api/status`
  `environment:"demonstration"`, `provider:"none"`, `clinicalReady:false`.
- Live authenticated MCP with the `.env` reader token (never printed): `graph_info` aipharmagent/
  reader/SWM, no-token **401**, `Loi 67` 2 cited claims, `PL 67` 2, `P-10` 1, `AINS` 3, `otite` 1
  automated, `substitution` 2, each `get_evidence`-resolvable with `not-human-verified` labels;
  reader tool list excludes `stage_source`, owner list includes it. `warfarine` and `1340-2026`
  return **0**: the 11 `urn:pharmagent:ains-*` rows lack the curated audit fields and stay withheld.
- Deployed pages through nginx (`/`, patient, professionnel, agent, documents, conditions, intake,
  staff, register): 0 console errors, 0 4xx, no horizontal overflow at 1440px.
- Curator loop run manually: `ok:true`, `deferred-attention`, exit **0**, `quarantined:1`
  (`privacy-screening-failed`; official-a576b stays private), `publicationAttention:18`.

### Backup, ops and deployment

- WAL-safe backup `/root/.config/aipharmagent/release-r1r4-20261121T032831Z/` (0700): `VACUUM INTO`
  snapshots with `integrity_check = ok` of `relay.sqlite`, `collecte-test.sqlite`,
  `consultation.sqlite`, `intake.sqlite`; `/opt` and `/var/lib` tarballs; `/root/npm/data/
  aipharmagent.com` tarball; `6.conf`/`12.conf`; collector state + inbox metadata; the live Hermes
  wrapper. No secret was read into output.
- `migrate-legacy-accounting.mjs --dry-run` then `--apply`: 19 scanned, 18 `already-migrated`, 0
  eligible, 0 applied, 1 blocked (`privacy-screening-failed`). No sidecar rewritten.
- Cleared 4 resolved LégisQuébec `source-http-403` backoffs and the 26 false-positive privacy
  backoffs in `data/collector/state.json`; the RAMQ Managed Challenge entry is kept (never bypassed).
- `systemctl disable --now pharmagent-parse-pdfs.timer pharmagent-parse-pdfs.service` and
  `reset-failed`; the timer stays disabled and the service inactive.
- Code synced to `/opt/aipharmagent-relay` (+`cloudflare/worker/terms.mjs`), `/opt/aipharmagent-
  demo-connector`, `/opt/aipharmagent-collecte` (C1-gated `clinical/`; its SQLite untouched),
  `/root/npm/data/aipharmagent.com` (`nginx-mcp.conf` excluded) and the Hermes wrapper. Runtime
  trees restored to the read-only convention.
- NPM `6.conf`/`12.conf` hardened; `nginx -t` OK; `nginx -s reload` inside `npm-app-1`. Only
  `aipharmagent-relay`, `aipharmagent-demo-connector`, `aipharmagent-collecte`, `aipharmagent-mcp`
  and `aipharmagent-curator` were restarted. TRACaBot, `trac-marketing` and Réclamacie untouched.
- Not done by instruction: no GitHub repository under `github.com/pharmasoins`, no Cloudflare
  DNS/Pages/D1/Worker change (`pharmasoins.ca` is not a zone in account
  `9671f576536f5ea071ed843350f766ed`), and no LégisQuébec/Éditeur officiel/PIQ reproduction grant was
  added to `scripts/resolve-source-reuse.mjs` (Publications du Québec prohibits reproduction and AI
  ingestion without prior authorization; only INESSS/OPQ grants plus CC-BY-4.0/CC0-1.0 remain).

### R4 review fixes — `d3cd8bb` (2026-11-20, after independent review)

Independent review (`ses_e03ca23b7ffeo6Wc0dwcXbp4Q5`) passed R1–R3 and returned NEEDS CHANGES on two
reproduced R4 defects; both are fixed and the four nits are done.

1. **`INTAKE_PHI` form-label bypass removed.** `PATIENT_FORM_LABEL` is gone: a label such as `Nom :`
   can be followed by its value on the next line, so `PATIENT\nNom :\nJean Tremblay`,
   `IDENTIFICATION DU PATIENT\nNom :\nJean Tremblay`, the `Nom :   / Prénom : / Jean / Tremblay`
   block and `patient\nNom :\nDupont, Jean` are blocked again. Only the closed clinical-heading
   allowlist after a determiner plus a real line/column break is exempt. Regressions added for those
   four strings plus `Prénom :`/`Date de naissance :` variants; a heading-only block stays allowed.
2. **Draft chunking measures the bytes written.** `draftParts` now measures the exact on-disk form
   (pretty-printed JSON + trailing newline) including the `-partXofY` suffix in every entity `@id`
   and the `sourceSha256`/`partIndex`/`partCount` fields; the provisional split is re-measured with
   the real part count and split further while any part exceeds 256 KiB, and `stageDraft` refuses an
   oversized part before writing. Regressions for 240 KiB and 242 KiB sources assert every
   `.jsonld` on disk is ≤ 262 144 bytes and parses.
3. Nits: `legacyQuery` fetches a bounded row cap `max(limit*8, 100)` so `appliesTo` fan-out no longer
   truncates a claim's concepts; `legacyEvidence` runs `assertPublicIds` on the source document; the
   duplicate `references` heading is removed; the MCP test asserts a reader `tools/call` to
   `stage_source` is refused.

**Verification.** `npm test` **1101/1101**, `npm run check` exit 0, `npm run build:pages` 38 entries,
`git diff --check` clean. Real PDFs re-screened: Alzheimer **passes**; `INESSS_OIPI_milieu_externe`
and `INESSS_OIPI_outpatient` are **blocked** — both contain only an `IDENTIFICATION DU PATIENT
Nom :`
blank form header, and the reviewer's fix keeps form labels fail-closed, so they stay private. Live:
`curator-loop` manually re-run (`ok:true`, `deferred-attention`, exit 0, `quarantined:1`), then only
`aipharmagent-mcp` and `aipharmagent-curator` restarted (mcp runs from the repo; collecte's static
`clinical/` pages were copied without a restart because no service code changed). Live MCP after the
restart: `graph_info` SWM, reader `stage_source` refused, `Loi 67` 2, `AINS` 2, `otite` 1,
`substitution` 2, all `not-human-verified`, `appliesTo` preserved.

### Still open

- Independent review of R1–R4, and owner/privacy sign-off on the closed `INTAKE_PHI` heading/label
  allowlist before relying on it for the 26 PDFs.
- A full bounded collect cycle over the re-enabled sources has not been run; only the screen was
  re-verified against real PDFs. `warfarine`/`1340-2026`-style terms return nothing because no eligible
  SWM evidence exists yet.
- Cloudflare Pages/D1/Worker and `pharmasoins.ca` DNS remain unprovisioned; the live host is still
  `aipharmagent.com`. Legal/EFVP/counsel items from C1–C4 are unchanged.

## Agent front door and dev-memory tooling — 2026-11-19 (tooling only; no product code, no deployment)

Two isolated project chiefs replaced the single `command-chief` front door in
`~/.config/opencode/agents/`: `pharmasoins-chief` for this repository and product, `opendkg-chief` for
the OpenDKG surfaces. `command-chief` is now hidden and kept only for the on-demand `/chief-brief`
command; `opencode.json` `default_agent` is `pharmasoins-chief`; `chief-of-staff` and `team-control`
are untouched.

Pharmacy dev memory is the compact `pharmasoins-dev-memory` skill over the existing private
`pharmasoins-dev` graph (`sessions`, `decisions`, `architecture`, `compliance`), and the
`dkg-coding-memory` plugin now skips `/root/aipharmagent*` so raw chat turns are not captured there.
Working Memory only by default; no Verifiable Memory publication.

- **Verification actually run.** `npm test` **1087/1087**, `npm run check` exit 0 (`build-pages`, 45
  entries), `git diff --check` clean, plugin `node --test` **8/8** (new pharmacy-directory skip test),
  `opencode.json` parses and the three touched agent frontmatters use only V2 keys.
- **Deployment.** None. Documentation and local agent configuration only; no service restart and no
  clinical graph write.

## C3/C4 independent review — eleven findings repaired, schema v15 — 2026-11-19 (committed, pushed and deployed; awaiting re-review)

The review of `301fa62` returned **NEEDS CHANGES** with eleven findings (5 High, 3 Medium, 3 Low). All
are repaired in **`f47bf5e`**, pushed to `brxtrac/aipharmagent-cg`, and deployed to the synthetic
Access-gated origins. C1 safeguards are unchanged (`clinicalReady:false`, `realPatientData:false`,
`clinicalEnabled:false`, `authorization:'nonclinical-only'`, AI lock, 3-decimal geo, privacy contact).

1. **High — backup completeness.** `validateBackupRows` now validates `legalHolds` and `corrections`
   (bounded arrays, exact tenant `pharmacy_id`, ids, timestamps, case membership) and preserves
   `undefined` for an older backup, so the restore never deletes current holds or annotations. The
   regression restores a hold and proves erasure is still refused and the correction still exports; a
   legacy backup without the blocks leaves both in place.
2. **High — in-transaction hold re-check.** `erasePatientData` re-reads active `legal_holds` after
   `BEGIN IMMEDIATE` (matching `patient_id` or any `consultation_id` of the dossier) and returns
   `{ok:false,code:'legal-hold-active'}` before any write; the service honours that refusal and
   `retention/run` reports `held` dossiers instead of erasing them.
3. **High — erasure scope and tombstone.** `consultation_follow_ups.note` is scrubbed, open
   `consultation_invitations` are revoked, active `invitation_sessions` are ended, and
   `consultations.erased_at` (v15) is written with `COALESCE` so a repeat keeps the original time.
   `erased_at` round-trips through the encrypted backup and `retentionCandidates` never offers an
   already-erased dossier again.
4. **High — MFA disable/setup/policy.** A replayed time step or a consumed backup code is refused as
   proof; `/api/staff/mfa/setup` answers `409 mfa-already-enabled` instead of silently replacing an
   active secret; a `mfaRequired` deployment refuses disable with `403 mfa-required`.
5. **High — atomic backup codes.** The read, verification and removal of a backup-code hash happen
   inside one write transaction, so two concurrent requests cannot both redeem the same code (a
   `Promise.all` regression asserts exactly one winner and seven hashes remaining).
6. **Medium — stateful challenges.** `mfa_challenges` (id, pharmacy, username, token hash, attempts,
   `max_attempts=5`, expiry, `used_at`) is written inside a transaction; success marks the token used
   atomically and a failure increments the attempts, answering `429 mfa-challenge-locked` after five.
   Expired and used rows are pruned on insert.
7. **Medium — pre-session enrollment.** With `mfaRequired` and no factor, a proven password returns a
   bounded `enrollmentToken`; `/api/staff/mfa/enroll` shows the secret, otpauth URI, QR and eight
   codes once, `.../enroll/enable` verifies a code and only then issues the staff session. `staff-cli`
   gained `enroll-mfa` and `enable-mfa` for imported-only accounts (a real CLI regression runs both),
   and the workspace shows a dedicated enrollment-required message.
8. **Medium — disable form.** The Settings disable action has its own password and factor inputs; it no
   longer borrows the change-password or enrollment fields.
9. **Low — MFA envelope.** `staff_credentials.mfa_secret`/`mfa_backup_hashes_json` are part of the
   startup fail-closed ciphertext check and of `reencryptAtRest` (`mfaRows`), with a legacy-plaintext
   migration regression.
10. **Low — rate-limit transaction.** The bucket cleanup and the check-and-increment share one
    `BEGIN IMMEDIATE` transaction, so a concurrent request cannot hit an unwrapped `SQLITE_BUSY`; two
    connections provably share one limit.
11. **Low — per-dossier retention audit.** `retention/run` writes one `retention-erase` entry per erased
    dossier (actor, role, purpose `retention-<days>d`), in addition to the request entry.

- **Verification actually run.** `npm test` **1087/1087** (new `test/compliance-c34-review.test.mjs`
  **12/12**, one regression per finding plus backup/CLI/browser guards), `npm run check` exit 0
  (`build:pages`, 45 entries), `git diff --check` clean, `npm audit --omit=dev --audit-level=high` no
  high. Chromium: `consultation-browser` **417/0**, `relay-intake-browser` **170/0**,
  `register-geo-browser` **8/0**, `browser-check` **131/0**, and the new
  `test/staff-rights-browser.mjs` **26/0** (settings sections, MFA enroll, dedicated disable inputs,
  dossier rights rail, no horizontal overflow at 1440/390). `staff-i18n.js` stays 62 974 bytes;
  `staff-c34.js` carries the new labels.
- **Backup and deployment.** WAL-safe backup at
  `/root/.config/aipharmagent/release-c2c4-fix-20261119T071419Z/` (mode 0700): `VACUUM INTO`
  snapshots of `consultation.sqlite`/`intake.sqlite` with `integrity_check = ok`, `/etc` configs (0600)
  and `/opt` + state tarballs (0600). Code synced from `f47bf5e` to `/opt/aipharmagent-relay`,
  `/opt/aipharmagent-demo-connector` and `/root/npm/data/aipharmagent.com` (`nginx-mcp.conf` untouched;
  modes restored to the immutable 0555/0444 convention). The connector was stopped, `encrypt-at-rest`
  ran (`consultations:0, mfaRows:0, intake:{cases:0}` — already encrypted), and only
  `aipharmagent-relay` and `aipharmagent-demo-connector` were restarted. The live store reports
  `PRAGMA user_version = 15` with `erased_at` and `mfa_challenges` present.
- **Live checks.** `https://demo.aipharmagent.com/` and `https://aipharmagent.com/` still answer **302**
  to `valcyclovir.cloudflareaccess.com`; upstream `/connector/status` is
  `environment:'demonstration'`, `clinicalReady:false`, `realPatientData:false`,
  `lastError:null`, `lastPollAt` advancing, `staffApp.mfaRequired:false`; relay health nonclinical,
  `/relay/v1/connector/inbox` **401**, `staff-i18n.js` **62 974** bytes, `staff-c34.js` served with the
  new enrollment labels; deployed-process Playwright **17/0**.
- **Still open (not claimed by a passing suite).** An independent re-review has not run yet. Retention
  periods, the erasure wording and the "offline backups are not rewritten" statement still need Québec
  counsel, and the external legal/EFVP/MSSS/Health Canada signoffs remain open; clinical processing
  stays disabled and no real patient data was used. The audit chain remains tamper-evident, not
  tamper-proof against a writer who recomputes every hash, and a real authenticator app, erasure drill,
  provider-backup erasure and key rotation are still untested.

## C2 + C3 + C4 technical roadmap — 2026-11-19 (committed, pushed and deployed to the synthetic Access-gated origins; NOT independently reviewed)

- **Commits and remote.** `8ccc924` (C2), `e49e88f` (C3), `3eb2a3d` (C4) on `main`, pushed normally to
  the private repository `brxtrac/aipharmagent-cg`. Each commit was checked out on its own
  (`git worktree`) and passes its own suites, so `main` is bisectable. C1 safeguards are untouched:
  the `development | demonstration | clinical` gate still refuses `clinical`, and every status surface
  still reports `clinicalReady:false`, `realPatientData:false`, `clinicalEnabled:false`,
  `authorization:'nonclinical-only'`; the AI lock still refuses an external provider; three-decimal geo
  quantization and the exact privacy contact are unchanged.
- **C2 (schema v12).** `consultations.ramq_lookup_tag` is a deterministic HMAC-SHA256 of
  `'aipharmagent-ramq-lookup-v1:' + ramqNormalized` keyed from `dbEncryptionKey`, indexed as
  `(pharmacy_id, ramq_lookup_tag)`. With a key configured the plaintext `ramq_normalized` is never
  stored, same-pharmacy dossier linking queries the tag, and the one-time backfill plus
  `encrypt-at-rest` recompute the tag and scrub the plaintext value. Without a key the documented
  development fallback keeps `ramq_normalized`. `IntakeStore` accepts `{ dbEncryptionKey }`, encrypts
  `intake_cases.public_answers`/`private_answers` and `intake_submissions.payload_json` with the same
  AES-256-GCM envelope, reads legacy plaintext transparently, and fails closed with
  `db-encryption-key-required` when ciphertext exists and no key is supplied. The connector server and
  CLI pass the configured key; `encrypt-at-rest` migrates `consultation.sqlite` and `intake.sqlite`.
- **C3 (schema v13).** `clinical_access_audit` chains each entry's canonical fields and the previous
  `entry_hash` from a per-pharmacy all-zero genesis; `verifyClinicalAuditChain` recomputes every row and
  names the first broken `seq` after an edit, a deletion or a reorder. Pharmacist-only
  `GET /api/staff/clinical-audit` returns entries plus `chainValid`/`total`; the chain travels in the
  encrypted backup and is verified before a restore (an older backup without the block is never
  destructive). Reads, mutations, backup export/restore and 401/403 `access-denied` refusals are
  recorded; the action comes from the registered route, never from caller input. Staff TOTP is a
  zero-dependency RFC 6238 implementation (SHA-1, 6 digits, 30 s, ±1 step, base32, `otpauth://`, local
  QR SVG, eight single-use hashed backup codes, one use per step) with self-service enrollment, a
  short-lived HMAC `challengeToken` instead of a session cookie, `mfaEnabled` on the session, and a
  local-only `staff-cli.mjs disable-mfa`/owner recovery so nobody is locked out. `mfaRequired` is a
  validated policy and an explicit future-clinical prerequisite (clinical still refused). Auth buckets
  persist in `rate_limit_buckets` with an in-memory fallback on a read-only volume.
- **C4 (schema v14).** `legal_holds`, `correction_log` and `pharmacy_settings.retention_policy_json`.
  A hold blocks erasure (`409 legal-hold-active`) and excludes the dossier from retention until an
  explicit release. `POST /api/staff/retention/preview|policy|run` uses a bounded per-pharmacy period
  (30–3650 days, documented server default) and logs every decision. `GET
  /api/staff/patients/:patientId/export` returns JSON plus a readable text summary without staff auth
  hashes or the audit chain. `POST /api/staff/consultations/:id/correction` annotates without
  overwriting the patient's submission. `POST /api/staff/patients/:patientId/erase` requires
  `confirm:true`, scrubs answers/notes/documents/vitals/labs/interview text and the RAMQ tag, keeps a
  tombstone row and the whole access log, and says plainly that already-exported encrypted backups are
  not rewritten. New staff labels live in a separate `/consultation/staff-c34.js` module so
  `staff-i18n.js` stays within its 64 KiB guard (62 974 bytes decoded).
- **Verification actually run.** `npm test` **1075/1075** (16 new checks in
  `test/compliance-c2-encryption.test.mjs` 4, `test/compliance-c3-audit-mfa.test.mjs` 7,
  `test/compliance-c4-rights-retention.test.mjs` 5), `npm run check` exit 0 (includes `build:pages`,
  45 entries), `git diff --check` clean, `npm audit --omit=dev --audit-level=high` reports only the two
  known moderate transitive advisories (no high). Chromium on the same bytes:
  `consultation-browser` **417/0**, `relay-intake-browser` **170/0**, `register-geo-browser` **8/0**,
  `browser-check` **131/0**.
- **Backup taken before deploying (WAL-safe).**
  `/root/.config/aipharmagent/release-c2c4-20261119T064102Z/` (mode 0700): `sql/consultation.sqlite`
  and `sql/intake.sqlite` produced by `VACUUM INTO` from the live files with
  `PRAGMA integrity_check = ok`, `etc/{config.json,staff-accounts.json,db.key}` (0600), and
  `opt/{aipharmagent-relay,aipharmagent-demo-connector,static-origin,state-dirs}.tar.gz` (0600). No
  secret value was printed.
- **Deployment actually performed.** Repo bytes were synced with `git archive` into
  `/opt/aipharmagent-relay` (`clinical/ relay/ site/ package*.json`),
  `/opt/aipharmagent-demo-connector` (`clinical/ connector/ package*.json`) and the static origin
  `/root/npm/data/aipharmagent.com` (`site/` without `nginx-mcp.conf`, which is still untouched; the
  nginx and MCP configuration were not modified). File modes were restored to the pre-existing
  convention (immutable root 0555/0444 tree, 0755/0644 sources) after the first extraction left the
  trees unreadable for the service users. `aipharmagent-demo-connector` was stopped, `connector/cli.mjs
  encrypt-at-rest --config /etc/aipharmagent-demo-connector/config.json` was run as the demo user
  (`consultations:0, ramqTagged:0, intake:{cases:26, submissions:19}`; a raw read now shows **0**
  plaintext `intake_cases`/`intake_submissions` rows), and only `aipharmagent-relay` and
  `aipharmagent-demo-connector` were restarted (`NRestarts 0`). `aipharmagent-collecte`,
  `aipharmagent-mcp`, `tracabot` and Réclamacie were not touched.
- **Live checks actually run.** `https://demo.aipharmagent.com/` and `https://aipharmagent.com/` answer
  **302** to `valcyclovir.cloudflareaccess.com` (Access still gates the origin before any app route).
  Against the deployed upstreams: `http://172.18.0.1:27135/connector/status` →
  `environment:'demonstration'`, `clinicalReady:false`, `realPatientData:false`,
  `authorization:'nonclinical-only'`, `staffApp.mfaRequired:false`, relay `lastError:null`,
  `lastPollAt` advancing (`connected:false` is expected: that flag belongs to the WebSocket transport,
  and this deployment uses `http`); `/consultation/` **200**, `/consultation/api/status` nonclinical,
  `/consultation/staff-i18n.js` **62 974** bytes and `/consultation/staff-c34.js` served;
  `http://172.18.0.1:27136/relay/v1/health` nonclinical, `/relay/v1/connector/inbox` **401**,
  `/relay/v1/client-config` `verified-required`, the directory lists the one synthetic pharmacy. Live
  Playwright against those deployed processes: **17 checks, 0 failed** (status flags, staff login form
  with the MFA challenge hidden, label module import, intake notice and form, relay health, 401 inbox,
  no page errors).
- **Honest status and open items.** C2–C4 are **not** independently reviewed. The audit chain is
  tamper-evident, not tamper-proof: someone who can rewrite the whole table and recompute every hash is
  not detected. Retention periods, the erasure wording and the "backups are not rewritten" statement
  need Québec counsel and the external legal/EFVP/MSSS/Health Canada signoffs that remain open; no
  real patient data was used and clinical processing stays disabled. Not verified here: an actual
  authenticator app on a phone, a real erasure or access request drill, provider-side backup erasure,
  key rotation and Windows/host volume encryption.

## LégisQuébec acquisition fixed, RAMQ confirmed blocked — 2026-11-19 (committed and pushed; not independently reviewed)

The 403s on two legitimate official hosts were not the same problem, and only one of them is a
collector defect.

- **LégisQuébec: a transport-identification defect, not a block.** Reproduced read-only against
  `www.legisquebec.gouv.qc.ca`: Node `fetch` with the old bare token
  `AI-PharmAgent/0.1 (+https://aipharmagent.com; open-source Québec pharmacy evidence collector)`
  got **403** for `/robots.txt` and all five configured document routes. Adding `Mozilla/5.0
  (compatible; …)` **and** `Accept` fixed it only because that string was also ASCII: the exact string
  proposed in the handoff (`… open-source Québec pharmacy evidence collector`) still returns **403**,
  and a minimal probe shows why. Undici writes header values as latin1, so the `é` becomes byte
  `0xE9` and the CloudFront edge refuses the request. Two independent causes, both confirmed by
  A/B probes: (a) a bare product token is refused, a `Mozilla/5.0 (compatible; AI-PharmAgent/0.1;
  +https://aipharmagent.com; open-source Quebec pharmacy evidence collector)` client is served; (b)
  any non-ASCII byte in the header is refused even inside that compatible form. `Accept` alone changes
  nothing; it is now sent because it is correct, not because it unblocked the host.
- **One shared identity.** New `scripts/official-http.mjs` holds the ASCII `USER_AGENT` and the
  document `Accept`/`Accept-Language` headers. `scripts/collect.mjs` (`fetchBounded`),
  `scripts/intake.mjs` (URL read), `scripts/resolve-source-reuse.mjs` (original re-acquisition) and
  `scripts/robots.mjs` (robots request, plus `Accept: text/plain,*/*;q=0.8`) all send it, so a
  document fetched once is not refused later by the reuse resolver. `ROBOTS_AGENT` still resolves to
  `ai-pharmagent` from inside the compatible form (a custom `AIPHARM_USER_AGENT` keeps its leading
  product token), so a host that disallows `AI-PharmAgent` still wins over the wildcard group. No
  browser spoof, no cookie, no challenge solving, no access-control bypass.
- **RAMQ: a real access control, kept blocked.** Every tested `www.ramq.gouv.qc.ca` URL —
  `robots.txt`, the pharmacist manual page, `/fr/professionnels/actualites`, the infolettres seed,
  `/sitemap.xml` and the site root — returns **403** with `server: cloudflare` and
  `cf-mitigated: challenge` (Cloudflare Managed Challenge, `cType: managed`) to Node `fetch`, curl,
  web fetch and headless Chromium. `https://ramq.gouv.qc.ca/robots.txt` only 302s to the challenged
  `www` host. No non-challenged official RAMQ feed was found: the données Québec CKAN search returns
  **0** datasets for `RAMQ`, `assurance medicaments` and `medicaments`. Under the non-negotiable rule
  not to bypass access controls, nothing was attempted against the challenge. The two RAMQ indexes
  keep reporting `source-http-403` honestly with backoff; the owner path is a human-saved copy
  submitted through the local `/writer` intake as a file (that route uploads a local file and never
  fetches RAMQ), naming the official URL as source.
- **Other allowlisted hosts re-verified with the new identity (HTTP 200):** INESSS guide/algorithms/
  publications indexes, OPQ documentation and continuing-education seeds, the MSSS PIQ seed,
  `publications.msss.gouv.qc.ca/msss/document-000105`, and `legisquebec.gouv.qc.ca/robots.txt`
  (`User-agent: *`, only `showVersion`/`showPdf`/`resource`/`search*` disallowed).
- **Live bounded run (one document, real gate, private WM only).** Reconciled before running: no
  collector lock, latest scheduled cycle `2026-11-19T05:16:32Z`, next job due
  `2026-11-19T11:00:00Z`, all five `legis-*` failures already past their `until`. Ran the real
  `collect()` with a catalog restricted to the five LégisQuébec direct sources, `limit: 1`, a freshly
  begun cycle budget (`AIPHARM_HERMES_MAX_PER_RUN=1`, `AIPHARM_HERMES_CONVERT=hermes`, `.env`
  sourced as the wrapper does). Result: `lc/P-10` fetched **200**, converted through the Hermes
  `dkg-edge` runtime and staged privately — receipt slug
  `official-0678b-9431efaf26e62e5838f0972ce42ebbf1f8c4b6fe5383072dd0f399dba3543400`,
  `layer: working-memory`, `shared:false`, 40 432 chars, 52 triples, state hash
  `5107151090b8ac5e…`, and its `source-http-403` failure entry cleared. WM record
  `hermes-unvalidated-2188a9b84913298d` subject `urn:aipharmagent:hermes:70fd3a63dcc91505` carries
  `text/markdown`, pageCount 1, `promptVersion`, `sourceSha256 70fd3a63…` (matching the receipt) and
  **8 exact French excerpts** (consolidation date «À jour au 15 octobre 2026», scope of pharmacy
  practice, substitution and withdrawal rules, prescribing conflict of interest). Its SWM quads route
  returns **404** — nothing was shared, promoted or published, and no VM/chain call was made. The run
  reported `status: degraded` only because the four remaining LégisQuébec documents were deferred by
  the one-document budget; their failures stay unresolved on purpose, not cleared.
- **Verification.** Targeted `test/collect.test.mjs` **28/28** and `test/hermes-bundles.test.mjs`
  **45/45**, including new offline assertions that `fetchBounded` sends the compatible ASCII identity
  plus `Accept`, that `robotsPermits` sends `User-Agent` + `Accept: text/plain,*/*;q=0.8`, and that
  `ROBOTS_AGENT` is still `ai-pharmagent`. Full `npm test` under `unshare -n` (loopback up) on this
  tree: **1075/1075**. `npm run check` exit 0 (includes `build:pages`, 45 entries), `git diff --check`
  clean. The concurrent C2 commit already on `main` (`8ccc924`) and the C3/C4 work still in the
  working tree were left unstaged and unmodified.
- **Size/PHI guards untouched.** `lc/C-26` (~645 KB of text, above the 256 KiB `MAX_SEGMENT_BYTES`)
  still reports `document-too-large-for-model`, and `rc/P-10, r. 7` may still be refused as
  `privacy-blocked`; no size, privacy or rights gate was relaxed to make LégisQuébec pass.
- **Not done.** No publication, no SWM share, no VM/chain write, no quarantine change, no RAMQ
  bypass, no new domain, no timer/unit/gateway restart. The four remaining LégisQuébec documents were
  not ingested in this run, so their availability is proven by probe (HTTP 200) and not by a staged
  receipt; clinical/legal interpretation of the new WM material still needs a human review.

## Independent review rejection and repair — 2026-11-19 (committed and pushed; not independently re-reviewed)

The independent review of `06d8641`/`7f8d544` returned **NEEDS FIXES**. All findings were repaired on
top of the live tree (which already carried concurrent Cloudflare relay commits `5b1392d`, `5d37ef1`
and `4e752f9`; those unrelated files were not staged or changed):

1. **Critical: the line-scoped patient-name rule was a privacy regression.** `INTAKE_PHI` returned
   false for a name separated from the word `patient` by LF, CRLF, a blank HTML block boundary or a
   page join (`patient\nJean Tremblay`, `patient\r\nDupont`, `nom du patient\nDupont`). The `[^\S\n]+`
   shortcut and the newline-preserving `privacyText()` were reverted, so every pre-handoff, model, WM,
   rights and SWM gate screens the line-spanning/label form again. No prose exception was invented:
   the known false positive (`... le patient` + the next line's capitalized word) is accepted, and the
   four INESSS PDFs it refuses return to `hermes-privacy-block` until a qualified privacy review
   authorizes a narrower mechanism. Negative regressions cover `INTAKE_PHI`, `convertDocument`,
   `verifyResolvedRights` and `publishEligible` for both line-wrapped samples.
2. **Deadline classification was conflated.** A stage/cycle deadline and a per-document `totalMs`
   exhaustion both surfaced as `cycle-deadline`, so a genuine per-document timeout could defer
   forever instead of backing the source off. `convertDocument` now computes `deadlineBound`
   explicitly: only an enclosing deadline shorter than `policy.timeoutMs`/`bound` is
   `cycle-deadline`; pass-2 `policy.totalMs` exhaustion returns `hermes-timeout` (attempted
   failure/backoff), and a pre-pass-2 stop with no deadline is `conversion-budget-exceeded`.
3. **Deadline stops now stop the loop.** `collect`, `vault` and `reclamacie-sources` break immediately
   on `hermes-stage-deadline`, count unattempted documents as `deferred`, and never fetch/read further
   items or mark them `blocked`/`failed`. `collect`'s budget-exhaustion path now also increments
   `report.deferred` so its counters stay truthful.
4. **Child stage deadlines are propagated.** `foundation-loop.mjs` passes each child the tightest of
   the inherited cycle/stage deadline and its own cap, so the 15-minute collect child (and
   `hermes-convert`) refuses before the parent SIGKILL and never loosens a shorter inherited bound.
5. **PL 67 reservation replay.** A failed `ingest` no longer leaves a settled reservation in scope
   across `kinds`; the inner `finally` clears it, so the next kind reserves fresh and cannot replay a
   spent token.
6. **Stale operations text corrected** in `docs/hermes-operations.md` (first-tick status, 22 tracked
   seeds / 19 catalog ids, and the stale §7 next-due reference).
- **Verification.** Targeted suites (`curate`, `resolve-source-reuse`, `extract-pl67`,
  `foundation-loop`, `collect`, `reclamacie-sources`, `vault`, `intake`, `hermes-collect`,
  `hermes-bundles`, `hermes-convert`, `publish-eligible`) pass under `unshare -n` with loopback up;
  full `npm test` **1059/1059** passes on this tree (the concurrent Cloudflare/collecte work that
  required these commits is included), `npm run check` exit 0, `git diff --check` clean. This is a
  code/test repair only: no graph, inbox, timer, unit, gateway or Cloudflare resource was touched and
  nothing was published. The exact commit is the `main` HEAD pushed with this repair.

## Source discovery: stall diagnosis, bounded source additions and one live private ingestion — 2026-11-19 (working tree executed by the job; not independently reviewed)

- **Commit and deployment state.** Implementation commit **`06d8641`** on `main`, pushed normally to
  `brxtrac/aipharmagent-cg` (private), followed by this documentation commit. No unit, timer, gateway
  or service was restarted and nothing was copied to a hosted runtime: the live effect comes from the
  Hermes job executing this working tree, which is the deployment model for these scripts. Rollback is
  `git revert 06d8641` (the change is code/config only; no graph data, inbox artifact or receipt was
  rewritten by it).
- **Why the graph stopped growing.** Reconciled read-only before changing anything: 9 Hermes
  `hermes-unvalidated-*` assets, WM 14 763 quads/1 251 subjects, SWM 26 147/1 962, collector state
  95 documents (72 of them `inesss-guidelines`), 44 persisted failures and, in the previous cycle,
  `discovered 132 / ingested 0 / unchanged 6 / deferred 10` with four `hermes-privacy-block`
  refusals. Three concrete defects, all fixed here:
  1. **Privacy false positive (the real starvation).** `privacyText()` collapsed newlines to spaces
     before the heuristic patient-name rule, so ordinary prose (`… le patient` at a line end) followed
     by the next line's capitalized word (`Gastrointestinal`, `Intolérance`, `Nom`) read as a patient
     name. Every official clinical PDF was refused: reproduced on four documents (for example
     `INESSS/Alzheimer_WEB_EN_VF.pdf`, whose only hit was `patient` + the next page heading). The
     first attempt to narrow the rule to one line (`[^\S\n]+` plus newline-preserving normalization)
     was **rejected by independent review as a privacy regression** and has been reverted: it let
     `patient\nJean Tremblay`, `patient\r\nDupont` and `nom du patient\nDupont` through every gate.
     The matcher is line-spanning again; the false positive is accepted and the four INESSS PDFs stay
     `hermes-privacy-block` until qualified privacy review authorizes a narrower mechanism. See the
     review-repair section above.
  2. **No cross-catalog fairness.** Every cycle took the oldest-attempted documents in one flat list,
     so `inesss-guidelines` (72 documents) spent the attempt budget while the new INESSS/OPQ lists
     were never reached. Due documents are now interleaved round-robin per catalog, keeping
     oldest-first inside a catalog; a document left out by the attempt/page budget is counted as
     deferred instead of vanishing from the counters, and `unresolvedFailed` reports the hard subset
     of the unresolved list separately.
  3. **A killed stage leaked the cycle's document reservation.** `reclamacie-sources` (4-minute stage
     cap) can legitimately start a 420 s document conversion; the parent then SIGKILLs the group, the
     `finally` never settles the reservation, and the rest of the cycle reported
     `hermes-conversion-budget` and deferred 134 sources (observed in the 00:00 scheduled cycle on
     2026-11-19). `foundation-cycle.mjs` now also exports `AIPHARM_STAGE_DEADLINE_MS`,
     `convertDocument()` takes the smallest of the cycle, stage and 420 s document bounds, and a
     deadline-caused stop is reported as `hermes-stage-deadline` — a deliberate pause that leaves the
     source unpenalized — instead of a conversion failure. A genuine per-invocation timeout keeps its
     existing failure/backoff path.
- **Bounded source additions (code-owned allowlist only).** Two verified gaps, both HTTP 200 with the
  collector's own agent and robots-compatible (OPQ allows `/wp-content/uploads/`, INESSS only blocks a
  Solr filter query):
  (1) `inesss-algorithms` — the INESSS algorithm/protocol index
  (`https://www.inesss.qc.ca/formations-et-outils/outils-cliniques/outils-par-types/algorithmes.html`),
  23 exact same-host PDF anchors (contrast-agent algorithm, national medical protocols, ITSS treatment
  guides, oncology algorithms) that the guide index never links, restricted to
  `^/fileadmin/doc/INESSS/(?:Rapports|Outils|Ordonnances_collectives)/[^?#]+\.pdf$`;
  (2) OPQ's own regulations, reachable only through the existing `opq-practice-documentation` seed, so
  its reviewed relevance filter now also admits `reglement|lignes-directrices` (four verified anchors:
  Ordre organisation/elections, stages, professional inspection, mandatory continuing education). A
  second catalog entry with the same seed was rejected because the legacy bundle parser silently drops
  duplicate seeds. INSPQ and Canada's Drug Agency were probed and are Cloudflare-403 from this host, so
  no new domain was added. Config 16 → 17 sources, 18 → 19 adaptive targets, catalog 18 → 19.
- **Verification on this tree.** Targeted suites for the touched modules pass and `npm run check` is
  exit 0 (includes `build:pages`, 45 entries); `git diff --check` clean. New/extended tests:
  both catalogs (exact seed, mode, accepted/refused path shapes, URL-normalization of `..`, explicit
  requirement mapping), catalog rotation under a 3-document budget (`big 0, small 0, big 1`, three
  deferred), stage-deadline refusal with zero model invocations and `hermes-stage-deadline` leaving no
  failure entry, and the updated tracked-scope count (22 seeds / 19 catalog ids). The line-scope
  patient-name regression that this section originally added was removed by the review repair above
  (line-wrapped names are refused again). Concurrent unrelated work in the same tree (consultation
  UI/assistant, relay registration/cloudflare, `package.json`) is untouched and its own failures are
  not claimed fixed here: `collecte-rollback` `.bin` symlinks and, intermittently,
  `consultation-http` timestamp digits, `relay-e2e` proxy headers and the workspace splitter fail
  independently of these files (reproduced with this change stashed). Full-suite counts from this tree
  are therefore not a single stable number.
- **Live bounded run (actual Hermes entry point, one owned cycle).** Started manually at
  `2026-11-19T05:12:26Z` through the installed pharmacy wrapper
  (`/root/.hermes/profiles/dkg-edge/scripts/aipharmagent_cycle.sh` → `foundation-cycle.mjs`, gate
  `hermes`) with a temporary `AIPHARM_HERMES_MAX_PER_RUN=3` and a 45-minute cycle bound; the scheduled
  00:00 job had finished at 05:07 and the ingest timer is disabled, so exactly one cycle ran. Finished
  `05:26:05Z` (13.6 min), status `failed` from the two long-standing unresolved hard conditions, not
  from a new failure. Three model attempts, all settled: Réclamacie staging (no new asset; that stage's
  exit 1 keeps the cycle from claiming success), the INESSS contrast-agent algorithm
  (`hermes-timeout` at the 240 s invocation bound), and the new OPQ regulation original, which was
  **ingested privately through Hermes**: `urn:aipharmagent:hermes:2ac98402b8b7b870`,
  `application/pdf`, 19 pages, 5 exact excerpts, WM quads only, `sourceSha256 2ac98402…` matching the
  collector state hash for
  `https://www.opq.org/wp-content/uploads/2026/11/Reglement-sur-lorganisation-de-lOrdre-des-pharmaciens-du-Quebec-et-les-elections-a-son-Conseil-dAdministration-1.pdf`
  (slug `official-8dbd3-…`, receipt `written`, `shared:false`), plus an unsigned 9-candidate
  review-needed proposal. Discovery improved to **149 discovered / 13 pages fetched / 1 ingested**; WM
  14 763 → **15 019 quads / 1 271 subjects**; SWM **unchanged** (26 147/1 962) — nothing was published
  or shared. The two RAMQ indexes still return 403 and were not bypassed.
- **Discovery vs conversion vs SWM publication, measured separately.** Discovery = allowlisted catalog
  links seen (149). Conversion = a document handed to the Hermes runtime that returned a validated
  exact-quote record (1 of 3 attempts). Publication = the guarded publisher's SWM write (0; 21 rights
  records, 228 unresolved, and this document has no reuse basis yet). A passing test does not certify
  clinical correctness, and none of the automatically curated assets is human verified.
- **Coverage matrix (logical catalogs, not physical asset graphs).** WM/SWM are the physical graphs;
  the logical scopes are the code-owned catalogs. clinical: INESSS guides (72 documents) + INESSS
  algorithms (0 → attempted, 1 timeout) + MSSS PIQ (7) — attempted, and the algorithm conversion was
  stopped by the invocation bound; legal: LégisQuébec (0, HTTP 403) + OPQ documentation/regulations
  (1 → 2) — one new private asset, SWM blocked on rights; billing: RAMQ manual/infolettres/news (0,
  HTTP 403) — blocked, no permitted alternate original found; governance: no configured source, so
  process evidence stays an owner task. Nothing here shows every physical subgraph is monitored or
  that the 31 requirements have no evidence.
- **Not done / still blocked.** No publication, no VM/chain write, no SWM readback claim, no
  quarantine release, no checkpoint "repair" (the 9 hard `intake-ocr-cap` and 1 `checkpoint-missing`
  entries stay), no RAMQ/Légis bypass, no OCR-cap or privacy-guard relaxation, no new domain, no
  service unit/timer change. The INESSS algorithm PDF needs more than one 240 s invocation; resolving
  that is a deliberate throughput change, not a silent budget raise. Rights remain the binding
  constraint on growth into SWM: `privacy-screening-failed` and 228 unresolved reuse records keep
  material in private WM until a permitted reuse basis exists. Clinical applicability is not inferred
  from any of this.

## Cloudflare public-plane relay target — 2026-11-19 (local implementation; no Cloudflare resource, deploy or restart; not independently reviewed)

- **Build and remote.** Implementation commit **`5b1392d9a0778332b91e7c7e015cee45c55c9958`** on `main`,
  followed by this documentation commit; both pushed normally to the private repository
  `brxtrac/aipharmagent-cg`. It is repo preparation only: **no Cloudflare account token, Pages project,
  D1 database, Durable Object namespace, DNS record, route or secret was created or changed; no IONOS
  service was modified or stopped; nothing was deployed.** Unrelated concurrent source-discovery work
  was already committed by another session (`06d8641`, `7f8d544`) and is untouched.

- **What changed.**
  (1) **Cloudflare Worker target.** New `cloudflare/worker/index.mjs` serves the existing `/relay/v1`
  browser API names and status codes: health/client-config/terms, directory, registration, enrollment,
  connector profile/key, HTTP inbox compatibility, browser request/response and a bearer-only operator
  admin API. `cloudflare/migrations/0001_relay.sql` defines D1 tables for the public directory,
  enrollment/connector hashes, public keys, registrations/evidence, immutable terms acceptances,
  request routing and rate limits. `cloudflare/wrangler.toml` prepares separate production/preview D1
  and DO resources with placeholder ids; no resource exists yet.
  (2) **Authority split, documented and enforced.** D1 is canonical for identity, registration,
  credentials, key approval/retirement, revocation and terms evidence. One SQLite-backed
  `PharmacyRelay` Durable Object per pharmacy is canonical for encrypted envelopes and one-time
  response consumption. The D1 request index is routing only (no ciphertext, no poll hash). The DO
  re-reads D1 on socket connect, before delivery and on every response; ambiguous authority fails
  closed. Multi-write D1 operations use `db.batch()` plus guarded conditional statements, not a fake
  `BEGIN/await` transaction.
  (3) **Hibernating WebSocket transport.** `GET /relay/v1/connector/socket` authenticates from
  connector-side `Authorization` headers (never a URL), uses `ctx.acceptWebSocket` and pushes durable
  non-expired messages, replaying `pending`/`delivered` rows after reconnect. A response stays cached
  until a `response-accepted` frame; a `1008` revocation closes the socket and stops reconnect.
  `relay.transport` is explicit (`http` default or `websocket`); any other value refuses configuration
  and there is no silent fallback. The existing HTTP inbox remains for compatibility.
  (4) **Expiry and abuse bounds.** Every read filters `expires_at > now`; DO alarms and a cron delete
  expired rows and routing indexes. One-time response consumption is a single synchronous DO event.
  Per-pharmacy inflight is bounded (default 32), bodies are bounded before parsing, rate limits use
  only the platform-set `CF-Connecting-IP`, and the admin API requires a dedicated token.
  (5) **Pages binding and origin safety.** `functions/relay/v1/[[path]].js` now forwards through a
  `RELAY` service binding, with no IONOS default. A forbidden write `Origin` is refused and the proxy
  never stamps the canonical origin onto a caller, so a malicious origin cannot be laundered into a
  trusted write. Strict `no-store`/`nosniff`/`DENY`/`no-referrer` headers are set on API responses.
  (6) **Draft legal and readiness work.** `docs/legal/conditions-participation-pharmacie.md`,
  `docs/legal/avis-patient-non-urgent.md` and `site/conditions.html` are French drafts explicitly
  marked unvalidated by Québec counsel, with technical-receipt vs staff-review distinctions, no
  guaranteed delay, emergency 911 / Info-Santé 811 / pharmacy guidance, encryption limits,
  privacy allocation, mandatory-law carve-outs (bodily/moral injury, intentional/gross fault; CCQ
  1437/1474/1475/1476 flagged for counsel) and no total waiver. Registration gained separate
  **unpreselected** terms, independent-fallback and authority checkboxes; `register.js` sends the
  version and acknowledgements but never the hash. The Worker serves an immutable `2026-11-18-draft-1`
  payload, stores the exact version/hash with server time, refuses stale/substituted acceptances and
  binds the acceptance to the reviewed pharmacy on approval without rewriting it.
  (7) **Readiness and activation.** `/relay/v1/health` always reports
  `authorization:'nonclinical-only'`, `clinicalEnabled:false`, `realPatientData:false`,
  `realPatientReady:false` and twelve named unresolved gates. Flags such as `REAL_PATIENT_READY` are
  reported as `ignoredReadinessConfiguration`, never honoured. `ACTIVATION_POLICY` defaults to
  `synthetic-only`; any other value refuses activation with `real-activation-blocked`. The intake page
  shows the French-primary non-urgent notice before the form in all eight patient locales, and the
  receipt copy now says the pharmacy system received the request but staff may not have read or
  reviewed it.
  (8) **Operator tooling.** `relay/cloudflare-cli.mjs` drives the Worker admin API with
  `PHARMASOINS_OPERATOR_TOKEN` (never on argv, never printed) for pharmacy add/verify/deactivate,
  enrollment, review/approve/deny, exact-key approval, revocation, staff origin, rename, lists,
  connector/key listing, events, terms acceptances and readiness. It does not use a Cloudflare account
  token, the DKG node-operator token or another project's credential.
  (9) **Handoff docs.** `docs/cloudflare-data-flow.md` (inventory, retention, backup/deletion limits,
  trust boundaries), `docs/incident-response.md` (playbook + private register template),
  `docs/privacy-rights-procedure.md`, `docs/vendor-efvp-checklist.md`,
  `docs/owner-actions-cloudflare.md` and `cloudflare/README.md` (setup, cost facts, resource
  separation) were added. Exact platform log/backup retention remains unknown and is documented as
  unknown.

- **Verification actually run (local, synthetic only).** `npm test` **1048/1048**, `npm run check`
  exit 0 (includes `build:pages`, 45 entries), `git diff --check` clean. New
  `test/cloudflare-relay.test.mjs` **13/13** on Miniflare/workerd with real D1 and SQLite-backed DOs:
  registration→review→approval→approve-key→verify, full encrypted round trip, one-time poll
  consumption, wrong bearer/key/pharmacy, revoke while socket open, expiry before cleanup,
  duplicate/oversized/malformed/forbidden-origin refusals, admin bearer-only, real-activation refusal,
  inflight bounds and WebSocket push. New `test/connector-socket.test.mjs` **2/2** (explicit transport,
  header-only bearer, sealed response + acknowledgement); `test/cloudflare-legal.test.mjs` **5/5**.
  Existing suites preserved: `test/relay-e2e.test.mjs`/`test/relay-client.test.mjs` 14/14,
  `test/pages-build.test.mjs` 8/8 (service binding, origin refusal, no binding 503, offline 502),
  `test/collecte-rollback.test.mjs` adjusted only for the new `.bin` symlinks. Chromium:
  `test/relay-intake-browser.mjs` **170/0**, `test/browser-check.mjs` **131/0** at desktop/mobile
  widths. Local synthetic benchmark (`scripts/cloudflare-benchmark.mjs`): 30 pharmacies × 2 concurrent
  round trips, 0 errors, p50 901 ms, p95 1118 ms; this is a local emulator, not live edge/load proof.

- **Not verified / blocked honestly.** No Cloudflare account, D1/DO resource, Pages project, route,
  DNS record, secret or deployment exists. No live Pages service-binding or WebSocket-upgrade check,
  no platform log/backup/restore drill, no paid plan or cost measurement, no real patient data and no
  real pharmacy. CI was not observed running remotely. No independent security, privacy, clinical or
  legal review; the participation conditions are a draft and the legal operator/RPRP are unresolved.
  The agreement does not assert open-source public-repository status, donations, free-forever,
  insurance, liability-waiver enforceability or legal entity status. Destructive clinical deletion and
  provider-backup erasure are not promised.

- **Owner next steps.** Follow `docs/owner-actions-cloudflare.md`: choose Free/Paid, create separate
  production/preview D1 and DO resources, apply migrations, set `OPERATOR_TOKEN`, deploy the Worker,
  add the Pages `RELAY` service binding (or the socket-only Worker route if the plan cannot carry the
  upgrade), configure cron/log retention, and complete legal/privacy/clinical/security review before
  any real-patient activation. Do not point `relay.pharmasoins.ca` at IONOS for this target.

## C1 safety slice: environment gate, AI lock, registration disclosures, geolocation minimization, CI — 2026-11-18 (local; not deployed; not independently reviewed)

- **Scope and commit.** Implemented only the user-approved C1 items. No C2–C4 work: no keyed RAMQ
  index, no intake-store encryption, no new audit/MFA/rate-limit/retention/rights engine, no schema
  refactor and no production enablement. Implementation and tests are in commit `77dc26277b72d2585cc572ed115b395c75bf177d`,
  followed by this documentation commit; both are pushed normally to
  `brxtrac/aipharmagent-cg` (private). **No deploy, restart, Cloudflare/DNS/Pages publish, visibility
  change, live OTP call, credential reset or DKG/VM write was performed.** The hosted runtimes still
  run the previously deployed bytes.
- **Environment gate.** New `clinical/shared/environment.mjs` defines
  `development | demonstration | clinical`. A configured `environment` and `AIPHARM_ENV` must agree;
  unknown values (`production`, `staging`, typos) and disagreement refuse startup
  (`environment-invalid`, `environment-conflict`). The default is the safe nonclinical `demonstration`.
  `clinical` is accepted by the enum only so intent is refused with `clinical-mode-disabled`: the
  connector and relay refuse it at validation, `createConsultationService` and the HTTP mount refuse a
  direct construction, and the legacy collecte/test service exits. `NODE_ENV` is never read, so
  production hosting of a demonstration is distinct from clinical authorization. A `development` label
  with a non-loopback origin is refused; the collecte insecure-cookie escape now requires
  `development`. Status surfaces (`/connector/status`, `/consultation/api/status`, relay `/health`)
  expose the environment and `authorization: 'nonclinical-only'` with `clinicalEnabled:false`,
  `clinicalReady:false`, `realPatientData:false`.
- **AI lock.** Removed the implicit `apiKey = process.env.DEEPSEEK_API_KEY` defaults from
  `assistant.mjs` and `service.mjs`; `assistantStatus()` no longer reads the environment. A key in the
  process environment therefore produces zero calls from the connector, the legacy mount or a directly
  constructed service. Activation now needs an explicit validated opt-in
  (`{ enabled:true, processor:'deepseek', approvedAssessmentRef, key }`); the reference is metadata,
  not legal approval. C1 still refuses an external endpoint (`ai-external-provider-disabled`): only an
  injected in-process transport (tests) is accepted. The static eight-locale question sequence is
  unchanged.
- **Registration and privacy disclosures.** Current public contact is exactly
  `Responsable de la protection des renseignements personnels — Projet PharmaSoins` /
  `info@pharmasoins.ca`; the formal legal operator identity remains to be finalized. Removed the
  erroneous Familiprix Florence Le Inc. operator/contact block from the current Documents notice;
  independent pharmacy facts stay in example/history pages. `documents.html` now distinguishes
  PharmaSoins-handled registration data (establishment fields, owner name/OPQ reference,
  representative name/role/contact, optional notes and coarse position, OTP/security metadata) from
  pharmacy-controlled clinical records and encrypted relay forwarding; it lists actual processor
  categories without inventing contracts, states that registration retention is undefined with no
  automatic purge promise, describes geolocation as optional and approximate, and labels the rights
  wording as general, not legal advice. `register.html` carries the same notice and ties the
  authorization checkbox to it. The open-source/donation wording no longer implies a public repository
  or charity status.
- **Nonclinical notice before entry.** A concise notice, e.g.
  « Accès de validation — n’entrez aucun renseignement de santé réel. », is visible before any input on
  `patient.html`, on `intake.html` in all eight patient locales (static copy plus the encrypted
  definition copy), and in the QR/invite banner in all eight locales. Access sign-in is not permission
  for real clinical data; the pages do not claim automated PHI detection.
- **Geolocation minimization.** `site/register.js` quantizes both coordinates to three decimals before
  sending, validates finite/ranges, exposes an explicit remove action and still requests nothing before
  a click. `relay/registration.mjs` re-quantizes regardless of forged client precision, validates
  ranges, finite values and capture time, and rounds accuracy to the nearest metre (never down). The
  code and copy do not claim a 110 m anonymity radius: three decimals are an approximate scale and
  longitude spacing depends on latitude. No geolocation vendor was added.
- **CI and security reporting.** `.github/workflows/ci.yml` runs on pull requests and pushes to `main`
  with `contents: read`, no secrets, no deployment and pinned action commits: Node 22 `npm ci`,
  `npm test`, `npm run check`, `npm run build:pages`, `git diff --check`,
  `npm audit --omit=dev --audit-level=high`. `SECURITY.md` documents the owner's private reporting
  channel, forbids secrets/PHI in reports and states that there is no SLA, bounty or certification.
  Creating the workflow is not evidence that CI executed; no remote run was observed in this session.
- **Verification actually run (local, synthetic only).** `npm test` **1020/1020**, `npm run check` exit
  0 (includes `build:pages`, 45 entries), `git diff --check` clean,
  `npm audit --omit=dev --audit-level=high` exit 0 (two moderate transitive advisories, no high).
  New `test/environment-gate.test.mjs` **4/4**: enum/default/typo/conflict, clinical refusal at direct
  construction, ambient-key zero calls, opt-in validation and injected-transport-only. Updated
  `test/connector.test.mjs` and `test/relay-config.test.mjs` (environment precedence/conflict/clinical
  refusal), `test/relay-voice-geo.test.mjs` (three-decimal server quantization, forged precision,
  ranges, accuracy rounding), `test/intake-locale-ux.test.mjs` (notice before entry, eight locales),
  `test/site.test.mjs` (exact privacy contact, no Familiprix operator block), and
  `test/consultation-http.test.mjs` (truthful status). Chromium harnesses on this tree:
  `test/browser-check.mjs` **131/0**, `test/relay-intake-browser.mjs` **142/0**,
  `test/consultation-browser.mjs` **408/0** (local `playwright-core` from the installed OpenClaw tree,
  Chromium 1228). Not verified in this slice: CI executed and a deployed configuration.
- **Remaining work and external signoffs (not supplied by tests).** C2–C4: keyed RAMQ index,
  intake-store encryption, clinical audit trail, MFA, rate-limit hardening, retention/deletion engine
  and a privacy-rights workflow; the existing plaintext lookup and intake gaps remain documented, so
  the whole database is not claimed encrypted. External: formal legal operator identity and privacy
  officer designation, EFVP, processor contracts, LRSSS applicability opinion, retention/deletion and
  incident procedures, Windows/host and volume-encryption verification, qualified pharmacist review of
  machine-draft locales, independent security/privacy/clinical review, and an explicit decision to
  enable clinical processing. C1 is not complete compliance.

## C1 independent review corrections — 2026-11-18 (local; not deployed; C1 not yet accepted)

- Independent review `ses_e0de7c9a0ffe0JOjexsVp4Bhwa` reviewed pinned `77dc262` + `f268fcd` and returned
  **NEEDS CHANGES** with four findings. All four are fixed on this tree; the review did not accept C1,
  and this section does not claim it did. No C2–C4 work, no deploy, restart, publish, provider call or
  live data access.
- **QR/invite banner.** The copy-reduction `SHORT[locale].banner` was the final exported value and had
  dropped the nonclinical warning, leaving an unconditional "only the chosen pharmacy has access"
  claim. The final eight banners now retain a concise « n’entrez aucun renseignement de santé réel »
  (or the locale equivalent) plus encryption between the browser and the chosen pharmacy, with no
  exclusive-access claim. `test/intake-locale-ux.test.mjs` asserts the imported final `CATALOG` and the
  relay-served central catalog; `test/relay-intake-browser.mjs` asserts the rendered `#banner` on the local and central QR pages in
  all eight locales. Both the shared QR page and `site/central-invite.js` also populate the
  eight-locale selector, which was empty (a real UI gap found by that test), before applying the
  stored choice.
- **AI transport.** `createDeepSeekTransport` no longer defaults to `globalThis.fetch` or a real
  endpoint and now throws `ai-external-provider-disabled`. A plain function is not provider authority:
  `assistant.mjs` mints a private-symbol capability only through
  `createTestAssistantTransport`, and both `createConsultationService` and the direct
  `runAssistantTurn` refuse an unmarked transport (the direct call returns the deterministic static
  turn with zero calls). The service still throws if opt-in metadata is supplied without a marked
  transport. `test/environment-gate.test.mjs` covers the built-in factory through the service, the
  direct entrypoint, and the marked/unmarked distinction; the deterministic fallback tests are
  unchanged.
- **Environment resolution.** The direct consultation service, the HTTP mount and `createRelayApp`
  now resolve `{ configured, fromEnv: process.env.AIPHARM_ENV }` before opening a relay store. An
  explicit `demonstration` with ambient `clinical` throws `environment-conflict`, an ambient `staging`
  throws `environment-invalid`, and a direct `clinical` throws `clinical-mode-disabled`. The relay
  `/health` reports the resolved environment instead of the raw config field.
  `test/environment-gate.test.mjs` exercises the constructors directly rather than only the loaders.
- **Geolocation.** The server now requires numeric, finite coordinates before coercion (so `null`,
  empty string, booleans and numeric strings are omitted instead of becoming `0/0`) and rounds optional
  accuracy **up** (`Math.ceil`), never down; `null` accuracy is absent, not zero. The browser applies
  the same strict coordinate check and round-up, requests nothing before the explicit button click,
  and omits a malformed position. Tests: `test/relay-voice-geo.test.mjs` (fractional-below-half,
  null/string/non-finite coordinates, removal semantics) and the real Chromium
  `test/register-geo-browser.mjs` (8 checks: no pre-click geolocation, payload `45.502/-73.567/13`,
  removal omits `geo`, null coordinates are refused and omitted). The policy split to
  `relay/registration-core.mjs` was already present as an unrelated in-flight edit in this worktree;
  it is a prerequisite for the geo fix and is included, not reverted.
- **Verification after the post-review registration fix (`38cb0ee`, on `origin/main` `4010621`,
  no dirty files).** `npm test` **1059/1059**, `npm run check` exit 0 (including `build:pages`,
  **45 entries**), `git diff --check` clean. `relay-e2e`/`relay-config`/`relay-registration` plus
  environment tests **36/36**; focused C1 unit files **81/81**. Chromium with the requested
  Playwright/Chromium paths: `relay-intake-browser` **170/0** (registration claim, eight-locale
  rendered banner on the local and central QR pages plus the served central catalog),
  `register-geo-browser` **8/0**, `browser-check` **131/0**, `consultation-browser` **417/0** after
  the schedule-layout fixes below. The correction commits remove the unconditional
  `conditions.html`/`#r-terms`/`#r-fallback`/`#r-authority` assertions that aborted the reviewed
  `e6e825c` archive; current origin/main renders those required controls, so both harnesses probe
  them and check them only when present. These are engineering checks, not clinical/legal
  approval.
- The concurrent Cloudflare Worker/relay edits (`cloudflare/`, `package.json`, `package-lock.json`,
  `connector/*`, `scripts/*`, `functions/relay/*`) are left uncommitted and untouched except where
  noted; `relay/registration.mjs` is included only because the geo policy now re-exports the new
  `registration-core.mjs`.

## Schedule/dashboard layout corrections — 2026-11-18 (local UI; not deployed)

- The Wave 2 schedule sat 367 px below the topbar at 1440 px while the editor started at the top: a
  legacy `.schedule-panel { grid-row: 2 }` rule from the retired `.shell` workflow still applied to the
  new `.schedule-layout`. Removed the dead placement and pinned the sidebar to row 1; the schedule and
  editor now share the same top edge. At 961–1180 px the sidebar kept `grid-column: 2` after the layout
  collapsed to one column, squeezing the schedule to 365 px and placing the editor beside it; it is now
  stacked at `grid-column: 1; grid-row: 2`, and the desktop-only splitter is hidden below 1180 px.
- `applyLanguage()` called the legacy callback labels after `applyDashboardLanguage()`, so the visible
  heading reverted to « Fenêtres de rappel »/« Rappels » instead of the dashboard « Horaire »/
  « Rendez-vous · Consultations ». The dashboard pass is now last. The quick editor rhythm was
  compacted (field/label margins, note height, DOB hint) so its Sauvegarder/Générer/ Ouvrir actions stay
  visible in the height-capped rail at 1440×1024. The month calendar now fits exactly inside the
  sidebar (its panel margin was pushing it 6 px past the clipped edge) with a compact six-week grid.
- The splitter was never wired: `setupSplitter()` existed but `boot()` never called it, so pointer and
  keyboard resizing did nothing and the saved height was unused. It is now wired once, re-clamps on
  login and viewport resize, uses the real sidebar height, and is keyboard-operable
  (`ArrowUp`/`ArrowDown`/`Home`/`End`). Cache versions: `staff.js` `20261118w11`, `consultation.css`
  `20261118w10`.
- Browser regressions in `test/consultation-browser.mjs`: shared top edge, `Horaire` heading,
  calendar inside the sidebar, splitter shrink/End restoration, mobile splitter hidden.
  `consultation-browser` **417 checks, 0 failed**; `staff-ui-compact` updated and passing.
  `clinicalReady:false`, `realPatientData:false`; no deployment.

## PharmaSoins rebrand, Pages build, relay wakeups and IONOS relay — 2026-11-18 (relay deployed to IONOS; Pages build not deployed; not independently reviewed)

- **Build and remote.** Implementation commit **`c851fb1`** on `main`, pushed normally to
  `brxtrac/aipharmagent-cg` (this documentation commit follows). Deployed bytes on IONOS are exactly
  that commit's tree (`git archive` → `diff -rq` clean for `site/`, `clinical/`, `relay/`, excluding
  `site/nginx-mcp.conf` and `node_modules/`).
- **Verification on this tree.** `npm test` **1012/1012**, `npm run check` exit 0 (the check now also
  runs `build:pages`), `git diff --check` clean. Chromium harnesses on the same bytes:
  `test/browser-check.mjs` **131/0**, `test/relay-intake-browser.mjs` **142/0**,
  `test/consultation-browser.mjs` **408/0** (local `playwright-core` from the installed OpenClaw tree,
  local Chromium 1228; screenshots none). New coverage: `test/pages-build.test.mjs` (6 cases: every
  built file, importable generated modules, `_headers` policy, `_routes.json`, relay proxy header
  allowlist and 502 `relay-unavailable`, MCP/status 503 without `MCP_ORIGIN`), the two site tests for
  the brand/graph-id split and the privacy-email warning, plus one fast-wakeup assertion in
  `test/relay-e2e.test.mjs`.
- **What changed.**
  (1) **Public rebrand.** `site/*.html`, `site/llms.txt`, `site/demo-origin.html` and the user-visible
  strings in `site/intake.js` now say **PharmaSoins** on **pharmasoins.ca** (titles, canonical URLs,
  home labels in all eight patient locales, notification title, ICS UID `@pharmasoins.ca`). The
  clinical graph id `aipharmagent`, the storage/crypto constants
  (`aipharmagent-field-v1`, `aipharmagent-relay-*`, `aipharmagent-consultation-*`,
  `aipharmagent-staff-accounts`, `kg/schema/pharmagent.*`, `dkg-compat.mjs` KA base/ontology) and the
  intake `localStorage` keys are unchanged, so an in-progress form and every encrypted database stay
  readable. `server.mjs` defaults `PUBLIC_URL` to `https://pharmasoins.ca` and allowlists
  `pharmasoins.ca`, `www.pharmasoins.ca`, `mcp.pharmasoins.ca` **alongside** the existing
  `aipharmagent.com` hosts, so the current Cloudflare-served origin keeps working. The privacy notice
  keeps `Familiprix Florence Le Inc., 2500 Rue Jean-Talon E, Montréal, QC H2A 1T7, 514-727-8967` and
  adds `info@pharmasoins.ca` for general and privacy questions with an explicit warning not to send
  health information or patient personal information by email; the synthetic-only, not-Loi-25-
  certified and outside-Québec disclosures are untouched.
  (2) **Cloudflare Pages build.** `npm run build:pages` (`scripts/build-pages.mjs`) writes `dist/`
  (git-ignored): the public `site/` files (no `nginx-mcp.conf`), the modules the relay generated at
  request time (`relay/v1/{envelope,ics,relay-browser,ramq}.js`, `consultation/i18n.js`,
  `consultation/definition.js`, their `relay/v1/central/` twins, both `consultation.css` paths,
  `relay/v1/central/invite-workspace.js`, `consultation/assets/{staff,invite}.js`), a strict `_headers`
  (relay CSP, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store` on every HTML entry point)
  and `_routes.json`. `relay/static-modules.mjs` is now the single source of the two generated
  modules, imported by both the relay and the build. `site/demo-origin.html` moved its inline style to
  `site/demo-origin.css` so the CSP needs no `unsafe-inline` exception.
  (3) **Pages Functions.** `functions/relay/v1/[[path]].js` proxies `/relay/v1/*` to
  `env.RELAY_ORIGIN || https://relay.pharmasoins.ca`, forwarding only method, query,
  `authorization`, `x-relay-poll` and `content-type` and setting `Origin: https://pharmasoins.ca`;
  an unreachable upstream returns **502** `{ok:false,code:'relay-unavailable'}`.
  `functions/mcp.js` and `functions/status.js` proxy to `env.MCP_ORIGIN` and answer **503**
  `{ok:false,code:'mcp-unavailable'}` when it is unset or offline (`/mcp` streams the upstream body so
  server-sent events keep working).
  (4) **Relay long polls are event-driven.** The 250 ms SQLite poll in `GET /responses/:requestId`
  and the 1000 ms poll in `GET /connector/inbox` are replaced by an in-memory waiter registry
  (`inbox:<pharmacyId>`, `response:<requestId>`), woken by `RelayStore` after committed
  `insertRequest`, `storeResponse`, `revokeConnector` and `approveKey` (new `subscribe`/`notify`, no
  authority derived from it). Every wait stays bounded, every caller re-reads state and connector
  authority before returning, and `stop()` releases waiters. A write from another process (the
  operator CLI) cannot reach this registry, so it only costs latency.
  (5) **IONOS relay.** See the deployment section below.
- **Deployment actually performed (IONOS VPS `74.208.190.84`, `ssh ionos`, Ubuntu 20.04).**
  - Cleanup before installing anything: removed `/root/.vscode-server` (1.7 GB), vacuumed the systemd
    journal to 50 MB, truncated `/var/log/btmp`, stopped and disabled the Pi-hole/Docker leftovers
    `lighttpd` (port 81), `php7.4-fpm` and `containerd` (no containers, `docker` already inactive).
    **`snapd` was deliberately kept** because `certbot` is a snap and owns the TLS certificates.
    Disk went from **217 MB free (97%)** to **2.5 GB free (66%)**; RAM 430 MB total, ~194 MB
    available.
  - Node.js **20.18.0 → 22.23.5** LTS from NodeSource; `node -e "require('node:sqlite')"` opens an
    in-memory database (the only output is Node's `ExperimentalWarning`).
  - `ufw` enabled with `22/tcp`, `80/tcp`, `443/tcp` added; the pre-existing wireguard/55107/8900/9000
    rules were left as they were; a fresh SSH connection after `ufw --force enable` succeeded (key
    login intact).
  - `/opt/pharmasoins-relay` (root:`pharmasoins-relay`, `g+rX,o-rwx`, `npm install --omit=dev`),
    `/var/lib/pharmasoins-relay` (**0700** `pharmasoins-relay`), `/etc/pharmasoins-relay/config.json`
    (`publicOrigin: https://pharmasoins.ca`, `host: 127.0.0.1`, `port: 27136`, that state dir,
    `demoNotice: null`, `allowSyntheticUnverifiedIntake: false`, mode 0640 root:`pharmasoins-relay`).
  - `/etc/systemd/system/pharmasoins-relay.service`: dedicated unprivileged `pharmasoins-relay` user,
    `MemoryMax=250M`, `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp=true`,
    `NoNewPrivileges=true`, `ReadWritePaths=/var/lib/pharmasoins-relay`, `Restart=on-failure`;
    enabled and active (`MemoryCurrent` 21 MB after the first start, 52 MB after the redeploy).
  - `/etc/nginx/sites-available/relay.pharmasoins.ca` (symlinked into `sites-enabled`) proxies
    `relay.pharmasoins.ca` HTTP to `http://127.0.0.1:27136` with `proxy_buffering off`,
    `proxy_read_timeout 65s`, `client_max_body_size 192k` and `X-Real-IP`; `nginx -t` passed and nginx
    reloaded. DNS for `relay.pharmasoins.ca` is **not pointed yet**, so the site is HTTP-only and was
    verified with a Host header; TLS waits for the owner's DNS step.
  - **`reclamacie.com` was not modified.** Before and after every step its `/var/www/html/reclamacie`
    content and `/etc/nginx/sites-enabled/reclamacie.com` hash (`c83b1811…b10e`) were unchanged and
    `http://reclamacie.com/` returned the same **37 139-byte** page with the same SHA-256
    (`8bdf7120…4a2`).
- **Live checks actually run on IONOS.** `curl -H 'Host: relay.pharmasoins.ca'
  http://127.0.0.1/relay/v1/health` → `{ok:true,service:"aipharmagent-relay",clinicalData:false,
  holdsPrivateKeys:false}`; `/relay/v1/client-config` → `verified-required`, `synthetic:false`,
  `demoNotice:null`; `/relay/v1/directory` → `{pharmacies:[],total:0,hasMore:false}` (fresh relay, no
  pharmacy enrolled); `/intake.html` 200 with the PharmaSoins copy, `/relay/v1/ramq.js` 200,
  `/relay/v1/central/definition.js` 200 (8 locales), `POST /relay/v1/requests` with an empty body
  → **400** `request-invalid` (nginx routes POST), `/relay/v1/connector/inbox` without a credential
  → **401**, and the served HTML carries `Content-Security-Policy`, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
  Local pharmacy host services were **not** touched and are still active (`aipharmagent-collecte`,
  `aipharmagent-mcp`, `tracabot`, plus `aipharmagent-relay` and `aipharmagent-demo-connector`).
- **Rollback.** Relay: `systemctl disable --now pharmasoins-relay`, remove the
  `sites-enabled/relay.pharmasoins.ca` symlink, `nginx -t && systemctl reload nginx`, then delete
  `/opt/pharmasoins-relay`, `/etc/pharmasoins-relay`, `/var/lib/pharmasoins-relay` and the unit;
  `userdel pharmasoins-relay`. VPS: `systemctl enable --now lighttpd php7.4-fpm containerd` restores
  the stopped leftovers, `ufw disable` restores the previous firewall state, and Node can be
  reinstalled from the NodeSource `20.x` repository. The relay database is new, so no accepted record
  can be lost by a code rollback.
- **Not verified / blocked honestly.** (a) **`reclamacie.com` HTTPS is already broken**:
  `/etc/letsencrypt/live/reclamacie.com` expired **2026-06-18** and every renewal attempt fails the
  HTTP-01 challenge (the port-80 server returns 301/404 for `/.well-known/acme-challenge/...` through
  Cloudflare). This predates this run, was not caused by the cleanup, and was deliberately not
  repaired (certificate/DNS work is outside the approved scope). The `dkgswarm.com` certificate on the
  same box is also expired. (b) Cloudflare Pages is **built only**, not deployed: no `dist/` upload, no
  Cloudflare project, no environment variables set. (c) No DNS record exists for `relay.pharmasoins.ca`
  and no TLS certificate was issued for it. (d) No pharmacy is enrolled on the new relay, so no
  encrypted intake request was driven through the deployed instance; the browser/relay suites above
  ran locally. (e) `functions/mcp.js` was never exercised against the real local PC MCP host, and
  that host (`aipharmagent-mcp`) was not restarted, so the `server.mjs` public-URL/host change is
  committed but not live. (f) No qualified clinical/privacy/legal review; `clinicalReady:false`,
  `realPatientData:false`, no patient data used.
- **Owner next steps.** (1) Point `relay.pharmasoins.ca` at this host (or a Cloudflare Tunnel) and
  issue TLS; then set `RELAY_ORIGIN` accordingly. (2) Create the Cloudflare Pages project on `dist/`
  with `functions/`, set `RELAY_ORIGIN` and `MCP_ORIGIN`, and connect `pharmasoins.ca`. (3) Add
  Cloudflare Email Routing for `info@pharmasoins.ca` (or a mailbox) and keep the no-health-information
  warning. (4) Repair the `reclamacie.com` certificate (challenge must be answered on the proxied
  hostname) before assuming that site's HTTPS works. (5) Enroll a pharmacy with
  `relay/cli.mjs enroll`/review/`approve-key`/`verify` before any real intake. (6) Bill 25/LRSSS legal
  steps unchanged: privacy officer and title, EFVP, processor agreements and outside-Québec transfer
  assessment, retention/deletion and incident procedures, qualified French/clinical review, and an
  independent security review.


## Capability split, withdrawal and care workflow — 2026-11-18 (deployed to the Access-gated hosted origins; not independently reviewed)

- **Build and remote.** Feature commit `b70129a` (capability split, withdrawal, intake
  toggle, prior-file server rule, schema v11 care facts, account lifecycle, pagination,
  `lastError` hygiene) and follow-up `e942832` (the connector service and the local staff CLI
  now open the encrypted clinical store with the configured `dbEncryptionKey`). Both pushed
  normally to `brxtrac/aipharmagent-cg` `main` (`167bb51..b70129a..e942832`), plus the site-only
  follow-up `5c4561a` (the public intake now states the `pharmacy-not-accepting` refusal instead
  of a generic connection error). GitHub is the implementation record; this file is the handoff.
- **Verification on this tree.** `npm test` **1004/1004**, `npm run check` exit 0,
  `git diff --check` clean. Chromium harnesses on the same bytes:
  `test/consultation-browser.mjs` **408/0**, `test/relay-intake-browser.mjs` **142/0**,
  `test/browser-check.mjs` **131/0**. New/updated coverage: `staff-care-workflow` (2),
  technician 403 matrix + own-password change + account creation/role/last-pharmacist +
  redacted audit + encrypted-DB CLI key (4 in `staff-local-auth`), relay withdrawal/
  republish/pagination, connector withdrawal body + `lastError` clearing + `acceptingIntake`
  default, `prior-file-required`, `pharmacy-not-accepting`, tracking contact projection.
- **What changed.**
  (1) **D4 capability split.** When a local staff authority is present, the server refuses
  (`403 role-unverified`) pharmacist-only actions: encrypted backup export/restore, account
  list/create/disable/role, local audit, password-reset issue, profile save, aggregate export,
  review attestation, closure, cancellation and follow-up completion/cancellation. Technicians
  keep read queue/cases/patients/calendar/preview, case creation, notes/vitals/labs/documents,
  `assist`, `assisted-submit`, QR invitation issue/revoke, callback booking and contact
  attempts. The workspace disables those controls for a non-pharmacist and states the reason;
  `/api/staff/session` already returned the live role and now drives that state.
  (2) **D3 withdrawal and intake state.** `relay_pharmacies` gains an additive `published`
  column (default 1). `POST /relay/v1/connector/profile` with `{publish:false}` sets it to 0 so
  the pharmacy leaves `GET /relay/v1/directory` while its connector, accepted cases and
  tracking links keep working; a saved profile republishes. The connector now sends that
  withdrawal instead of reporting `{skipped:true}`. `acceptingIntake` (default true) is part of
  the validated public profile: `intake.create` answers `pharmacy-not-accepting` while
  `load`/`save`/`submit`/`tracking.status` keep working. Staff Settings has both toggles.
  (3) **D5/D7 consent truth.** `#view-prior` says in all eight patient locales that draft
  answers are encrypted and stored temporarily at the chosen pharmacy while the form is filled
  and nothing is submitted before “Envoyer”. A public self-start `intake.submit` now requires
  the prior-file answer (`prior-file-required`); staff new-Rx and QR invitation paths are
  unchanged.
  (4) **D8/D9 care workflow.** Schema **v11** adds `assigned_to`, `assigned_at`,
  `closure_kind` and `contact_attempts_json` (AES-GCM encoded like the other private columns).
  `POST …/assign` records the responsible pharmacist acknowledgement separately from read
  flags; `POST …/contact-attempt` appends a bounded (`≤50`) `{outcome,note,actor,at}` log and
  the patient tracking page projects only `contactAttemptCount` and `lastContactOutcome`;
  closure records `clinical` (default) or `administrative`. The queue marks a submitted case
  waiting more than 48 h and the dossier shows assignment, contact buttons and closure kind.
  Both new columns round-trip through the encrypted backup, and an older backup restores them
  as absent.
  (5) **Account lifecycle.** `POST /api/staff/password-change` verifies the current password,
  requires ≥10 characters, bumps the session epoch and returns a refreshed cookie/CSRF so the
  open tab stays signed in while older cookies fail. Pharmacists can create a same-pharmacy
  `pharmacist`/`technician` account, change roles, and read a redacted audit list. The last
  enabled pharmacist of a pharmacy cannot be demoted or disabled (`last-pharmacist-required`).
  (6) **Discovery.** `GET /relay/v1/directory` accepts `limit` (default 50, max 100) and
  `offset` and answers `{pharmacies,total,hasMore}`; the public intake and the central staff
  discovery page offer “Afficher plus”. A clean connector poll clears a stale relay
  `lastError`.
  (7) The staff boot catalog now omits four patient-only sections the workspace never reads
  and measures **62,823 B** decoded (< 64 KiB); the asset/version query strings were bumped.
- **Backup (private, outside Git).** `/root/.config/aipharmagent/release-masterplan-20261118T191308Z/`
  (mode 700): WAL-safe `VACUUM INTO` snapshots of relay, consultation and intake SQLite files
  (each `PRAGMA integrity_check = ok`), the previous relay/connector configs and unit files,
  `opt/runtime.tar.gz`, `webroot/webroot.tar.gz` and a SHA-256 manifest. It also holds the
  newly provisioned at-rest key (`config/db.key`, 0600) because the backup predates it.
  Rollback: stop both services, restore the two `/opt` trees and configs, start
  `aipharmagent-relay` then `aipharmagent-demo-connector`. Schema v11 is additive and no
  accepted record was deleted.
- **Deployment actually performed.** Only `aipharmagent-relay` and
  `aipharmagent-demo-connector` were stopped and restarted; `aipharmagent-collecte`,
  `aipharmagent-mcp`, `tracabot` and Réclamacie were not touched. The exact commits
  (`b70129a`, `e942832` and the site-only `5c4561a`) were copied with `rsync -a --delete` into
  `/opt/aipharmagent-relay/{site,clinical,relay}`, `/opt/aipharmagent-demo-connector/{clinical,connector}`
  and `/root/npm/data/aipharmagent.com` (site, no `nginx-mcp.conf`); `diff -rq` is clean for
  every pair. `/etc/aipharmagent-demo-connector/db.key` was provisioned (32 random bytes,
  base64, mode 0600, owner `aipharmagent-demo`) and the config now sets
  `dbEncryptionKeyFile` plus `backupSync` `{mode:"local", destination:"/var/lib/aipharmagent-demo-backups/sync-local"}`
  (created 0700). `connector/cli.mjs encrypt-at-rest` migrated **56 consultations, 8 notes and
  5 documents** (zero plaintext rows remain in those columns) and raised the demo DB to v11.
  The demo's imported accounts already carry `role: "pharmacist"`, so the stricter gates do
  not lock the demonstration out.
- **Live checks actually run.** `https://aipharmagent.com/`, `/intake.html` and
  `https://demo.aipharmagent.com/consultation/staff` return **302** to the same
  `valcyclovir` Access login (kid `cf1fdf68…9468d`); `/relay/v1/connector/inbox` returns
  **401**. Local upstream: `/connector/status` keeps `clinicalReady:false`,
  `realPatientData:false`, `centralFallback:false`, `lastError:null` with `lastPollAt`
  advancing; the directory publishes the pharmacy with `total:1, hasMore:false`; `/intake.html`,
  `/staff.html`, `/relay/v1/ramq.js`, `/consultation/i18n.js`, `/consultation/definition.js`,
  `/consultation/assets/staff.js` and `/consultation/staff-i18n.js` (62,823 B) are 200 on their
  document origins. Live read-only Playwright **18/0** at 1440/390/320 px on the deployed
  intake (truthful draft notice, no forbidden wording, no overflow, no script errors) and the
  deployed staff login (French labels, password toggle). Screenshots stay in `/tmp/opencode`.
- **Not verified live / blocked honestly.** The authenticated workspace was not driven through
  the public edge: no Access service token is available and the local HTTP upstream refuses
  cross-origin writes, so the workspace UI is covered by `consultation-browser` **408/0** on
  the same committed bytes. No OS full-disk encryption or physical restore drill was
  performed, the `backupSync` target is a local directory (not offsite), no qualified
  clinical/privacy/legal review or independent security review exists, and no real patient
  data was used. `clinicalReady:false`, `realPatientData:false`.

## UX, clinical QOL, security and onboarding wave — 2026-11-18 (deployed to the Access-gated hosted origins; not independently reviewed)

- **Build and remote.** Feature commit `6296c2a`, follow-up `769a57f` (operator profile command keeps the configured
  hours and postal code), both pushed normally to `brxtrac/aipharmagent-cg` `main`
  (`3efd577..6296c2a..769a57f`). Source of truth is GitHub; this file is the handoff.
- **Verification on this tree.** `npm test` **993/993**, `npm run check` exit 0, `git diff --check` clean.
  Chromium harnesses: `test/consultation-browser.mjs` **408/0**, `test/relay-intake-browser.mjs` **142/0**,
  `test/browser-check.mjs` **131/0**. New suites: `ramq` (6), `consultation-ramq-link` (4),
  `consultation-at-rest` (3), `connector-restore-safety` (2), `relay-voice-geo` (4), `backup-sync` (3),
  `intake-locale-ux` (2), `staff-ui-compact` (4), plus the receipt `hashchange`/click regression and the
  updated schema-version, dossier, registration and copy expectations.
- **What changed.**
  (1) The public intake has `data-i18n`, `data-i18n-placeholder` and `data-i18n-aria-label` across the
  prior/pending views, stage buttons, search and home link in all eight locales; `intake.load` accepts a
  locale and `intake.submit` carries the last chosen locale, so the language can be switched after
  `intake.create` while answers, private answers and the current stage are preserved.
  (2) `clinical/shared/ramq.mjs` (served as `/relay/v1/ramq.js` and `/consultation/ramq.js`) formats
  `AAAA 1234 5678`, derives sex from the month marker (01–12 male, 51–62 female) and fills a birth date
  only when exactly one century is plausible for `0 <= age < 120`; an ambiguous 19xx/20xx number shows
  two explicit date buttons. Wired into the public intake (sex field added), the QR form and the staff
  quick/assist forms. Staff dossier shows a patient-language badge and a copy action; no cloud translation.
  (3) Schema **v10**: additive `consultations.ramq_normalized` and `(pharmacy_id, ramq_normalized)` index,
  a one-time idempotent backfill, automatic same-tenant linking on creation/submission, and an explicit
  `POST …/patient/split` (“Dissocier”) that is not undone by a restart.
  (4) Optional AES-256-GCM application-level encryption at rest (`dbEncryptionKey`, 32 bytes) for
  `public_answers`, `private_answers`, the original/baseline/submitted answer copies, `notes.body`,
  `documents.data_base64` and `clinical_meta_json`, with self-describing ciphertext, transparent legacy
  plaintext reads, a fail-closed “key required” open and an explicit `encrypt-at-rest` migration. Backups
  export plaintext inside their own encrypted envelope so a key rotation does not strand a backup. OS
  full-disk encryption (BitLocker/LUKS) remains the required companion layer.
  (5) G03/G04: the connector restore pre-validates the clinical **and** intake snapshots before touching
  either, counts accepted rows newer than the snapshot and requires `--accept-newer` to discard them, and
  requires `--service-stopped` plus no connector lock. A new `connector/backup-sync.mjs` copies only a
  validated encrypted snapshot to a local path, `scp`, `sftp` or `rclone` (argv only, no shell), fails
  closed when the tool is missing, and reports its configured mode/target in staff Settings.
  (6) Relay onboarding has an optional 6-digit voice OTP (salted SHA-256, 15-minute TTL, 3 attempts,
  Twilio or Telnyx HTTP adapter from env, injectable test adapter) that fails closed with
  `voice-provider-unconfigured` when no provider is configured; geolocation is stored only as validated
  advisory fields and never blocks a claim.
  (7) Compact workspace: fixed-height flex sidebar, resizable `#quick-panel` and `#month-calendar` from one
  splitter (pointer and keyboard incl. Home/End), compact month cells, touch-safe splitter, mobile rules;
  dossier hides skipped/empty answer fields (0 and false kept) and collapses “still missing” items.
  (8) User-facing demo/fiction/presentation wording was removed from the patient, intake, registration,
  staff and example pages and from the consultation catalogs; `/api/status` and `/connector/status` still
  state `clinicalReady:false` and `realPatientData:false`. The loopback-only unverified mode is now
  labelled “local test mode”, not a production option.
- **Backup (private, outside Git).** `/root/.config/aipharmagent/release-ux-20261118T174032Z/` (mode 700):
  WAL-safe `VACUUM INTO` snapshots of the relay, consultation and intake SQLite files (each
  `PRAGMA integrity_check = ok` before deployment), the previous relay/connector configs and unit files,
  `opt/runtime.tar.gz` (both `/opt` trees) and `webroot/webroot.tar.gz`. Rollback: restore the trees and
  configs, then `systemctl restart aipharmagent-relay aipharmagent-demo-connector`; the added tables/columns
  are additive and no accepted record was deleted.
- **Deployment actually performed.** Only `aipharmagent-relay` and `aipharmagent-demo-connector` were
  stopped and restarted. The exact committed build was copied with `rsync -a --delete` to
  `/opt/aipharmagent-relay` (`site/`, `clinical/`, `relay/`), `/opt/aipharmagent-demo-connector`
  (`clinical/`, `connector/`) and `/root/npm/data/aipharmagent.com` (`site/`, excluding
  `nginx-mcp.conf`); `diff -rq` is clean against the repository. `/etc/aipharmagent-relay/config.json` now
  has `demoNotice: null`; `/etc/aipharmagent-demo-connector/config.json` and the stored intake profile say
  `Pharmacie AI PharmAgent`, `Montréal, QC` (Friday/Tuesday–Friday 09:00–17:00 schedule and `H0H 0H0`
  preserved). The relay directory row was corrected with the new audited
  `relay/cli.mjs rename-pharmacy --confirm` (active/verified flags kept). `aipharmagent-collecte`,
  `aipharmagent-mcp`, `tracabot` and Réclamacie were not touched.
- **Cloudflare Access (owner-verified before deployment).** `https://aipharmagent.com`,
  `https://www.aipharmagent.com` and `https://demo.aipharmagent.com` are gated by team `valcyclovir`,
  application audience tag `cf1fdf682994e2448f3218fdaef93dc436e46f58b9cd51b5c00639a24889468d`, reusable
  policy `self` allowing only `danny.chi.wai.ho@gmail.com`. `/relay/v1/connector/*` is bypassed at the
  edge and still Ed25519/bearer authenticated by `relay/server.mjs`.
- **Live checks actually run.** Apex `/` and `demo…/consultation/staff` both return **302** to
  `https://valcyclovir.cloudflareaccess.com/cdn-cgi/access/login/...` with that `kid`;
  `https://aipharmagent.com/relay/v1/connector/inbox` returns **401**. Local upstream checks:
  `/relay/v1/client-config` returns `demoNotice:null, synthetic:false`; the directory publishes
  `Pharmacie AI PharmAgent · Montréal, QC · 514-555-0142` and its key; `/intake.html`, `/staff.html`,
  `/consultation/staff`, `/relay/v1/ramq.js` and `/consultation/ramq.js` return 200;
  `/connector/status` keeps `clinicalReady:false`, `realPatientData:false`, `centralFallback:false`, with
  `relay.lastPollAt` advancing (`2026-11-18T17:42:40.119Z`) and `revoked:false`. Live read-only Playwright
  **31/0** at 1440/768/390/320 px on the deployed intake and staff login (no forbidden labels, no overflow,
  no runtime errors, pre-create language switch, localized placeholder and home aria-label); screenshots
  are local-only in `/tmp/opencode` and contain no credentials.
- **Not verified live / blocked honestly.** The authenticated staff workspace and dossier were **not**
  driven through the public edge: no Access service token was available, and the local HTTP upstreams
  refuse cross-origin writes, so their UI is covered by the local Chromium suite on the same committed
  bytes (`consultation-browser` 408/0) rather than a live session. No real voice provider is configured,
  so no call was placed (fail-closed tested). No `dbEncryptionKeyFile` is configured on the demo
  connector, so production rows remain plaintext at the application layer until that key is provisioned and
  `encrypt-at-rest` is run; OS full-disk encryption is unverified. No offsite backup target is configured.
  No qualified locale review, no independent security/cryptographic/privacy/clinical review, and no
  physical restore drill. `clinicalReady:false`, `realPatientData:false`; no real patient data was used.

## Consultation UX overhaul — Wave 1 backend/schema/calculator/relay slice — 2026-11-17 (wave 1 only: not committed, not deployed)

Scope: Wave 1 of `.opencode/plans/pharmacy-consultation-ux-overhaul.md`. No UI was touched; Wave 2 owns
`site/staff.html`, `clinical/public/consultation/{staff.html,staff.js,consultation.css,invite.js}`,
`site/intake.{html,js}` and `i18n.mjs`. Wave 3 owns commit, push, encrypted backup, deploy and live checks.
No deploy, restart, commit or push was run in this wave.

- **Schema v8 (`clinical/consultation/store.mjs`).** Additive columns on `consultations` (`channel`
  default `'web'`, `consent_json`, `clinical_meta_json`) via the existing `PRAGMA table_info` migration,
  so an older file keeps its rows and `intake_case_id`. Additive tables `consultation_vitals` and
  `consultation_documents` (indexed by `consultation_id`, no audio/video anywhere). New store methods:
  `addVital/listVitals/removeVital`, `addDocument/listDocuments/getDocument/removeDocument/countDocuments`,
  `updateConsultationMeta`, `setConsultationChannel`, `cancelConsultation`,
  `listMonthBlockCounts(pharmacyId,startMs,endMs)` (booked appointments per America/Toronto day),
  `listOpenBlocks(pharmacyId,fromMs,limit)` (id + start only), `bookOpenBlock(...)` (conditional claim of
  an open, future window), `listPatientsSummary` / `listConsultationsForPatient` and the exported
  `patientKeyFor` (RAMQ → name+DOB → `case:<id>`). `deleteDraftConsultation` and
  `restorePharmacyScope` now include the two new tables.
- **`clinical/consultation/calculators.mjs` (new).** `LAB_PANELS` (the eight Réclamacie panels: `fsc`,
  `lipidique`, `ferrique`, `renal`/Biochimie, `diabete`, `hepatique`, `thyroide`, `autres`, with fr/en
  labels, exact units and reference bounds), `calculateAge` (DOB, then RAMQ YYMMDD with a plausible
  century), `calculateClCr` (exact Cockcroft-Gault, µmol/L only, 10–3000 / 20–350 / 18–120 bounds),
  `calculateFrs` (the reference points/risk tables, mmol/L→mg/dL ×38.67, dated cholesterol/HDL/SBP,
  treated/untreated HTA, smoking, categories low/intermediate/high), `computeCaseMetrics` and
  `buildConsultationPreview` (complete copy vs `redactPii` copy that never writes identity and runs the
  shared `redactPrivate` matcher over every remaining line).
- **Service (`clinical/consultation/service.mjs`).** `staffCreateCase` keeps `new-rx` as the default kind
  (the existing overhaul test depends on it) and accepts `kind`, `channel` (default `counter` for staff,
  `web` for intake), `publicAnswers`, `privateAnswers`, `blockId` (same-transaction booking) and
  `consent`. `staffCreateInvitation`, `staffAddLab` and `staffRemoveLab` now accept `consultation` cases.
  Added `staffAddVital`, `staffRemoveVital`, `staffAddDocument`, `staffGetDocument`,
  `staffRemoveDocument`, `staffUpdateClinicalMeta` (a changed clinical payload supersedes the
  attestation; a consent or channel correction does not), `staffPatientList`, `staffPatientDossier`,
  `staffPreview`, `staffSetStatus` (cancellation of a confirmed encounter only) and `staffMonthCalendar`.
  `staffCase` returns `vitals`, `documents` (metadata only), `consent`, `clinicalMeta`, `channel` and
  server-computed `calculations`; the queue adds `channel`, `consent`, `booking` (window only),
  `hasUnread` and per-channel counts without any answer, RAMQ, DOB or laboratory value.
- **HTTP (`clinical/consultation/http.mjs`).** Extended `POST /api/staff/cases`; new
  `GET …/preview`, `POST …/vitals`, `POST …/vitals/:vitalId/remove`, `POST …/documents` (3 MiB JSON
  parser on that route only, 2 MiB decoded per file), `GET …/documents/:docId` (authenticated
  attachment, `no-store`, `nosniff`), `POST …/documents/:docId/remove`, `POST …/clinical-meta`,
  `POST …/status`, `GET /api/staff/patients`, `GET /api/staff/patients/:patientKey` and
  `GET /api/calendar/staff/month`. `definition.js` now carries `labPanels`. Typed status codes:
  `document-type-refused`/`document-content-refused` 415, `document-limit` 409, `document-too-large`
  and `backup-too-large` 413, `vital-not-found`/`document-not-found`/`patient-not-found` 404.
- **Public open slots (`connector/intake-service.mjs`, `connector/operations.mjs`,
  `connector/relay-client.mjs`, `relay/server.mjs`).** `intake.slots` is in the public operation set at
  both the connector and the relay, requires a live (nonexpired, nonrevoked) intake form capability,
  returns at most 48 open future windows inside 14 days and no patient or staff field. `intake.submit`
  accepts `preferredBlockId` and `consentDetails`; the window id is part of the canonical
  `submissionHash`, the booking is claimed in the commit transaction, and the receipt carries
  `booking: { booked, startsAt, endsAt, conflict }`. A lost race leaves a clean `submitted` case with
  `conflict: true`. The intake-created consultation stores channel `web` and the consent record.
- **Backup v4 (`service.mjs`, `store.mjs`).** `createBackup` and the pre-restore snapshot export
  `version: 4` with `vitals`, `documents`, `channel`, `consent_json` and `clinical_meta_json`; restore
  accepts v1–v4 and validates every vital, every document (media type, magic bytes, canonical base64,
  declared size) and every consent/clinical payload before any write. A tenant whose attachments exceed
  the 4 MiB envelope bound gets `backup-too-large` instead of an unhandled error.
- **DKG v10 (`clinical/consultation/dkg-compat.mjs`).** Optional `clinicalMarkers` (`hasVitals`,
  `labAnalyteCodes`, `clcrCalculated`, `frsCategory`) project as `pharm:` presence/category terms only.
  Unknown marker keys, raw values, unknown analyte codes and unknown categories are refused
  (`clinical-marker-refused`); the existing five projection tests are unchanged.
- **Tests.** `test/consultation-calculators.test.mjs` (8 cases) and
  `test/consultation-dossier-v2.test.mjs` (13 cases) are new; `test/dkg-compat.test.mjs` gained two
  marker tests. Connected expectations were updated, not relaxed: backup preview/restore counts gained
  `vitals`/`documents`, the "future version" probe moved from 4 to 5, `user_version` assertions moved
  from 7 to 8 in `test/consultation.test.mjs` and `test/consultation-calendar.test.mjs`, and the queue
  key list gained `channel`/`consent`/`booking`/`hasUnread`. Full run: **952/952 `npm test`**,
  `npm run check` exit 0, `git diff --check` clean.

Constraints and handoff notes for Waves 2–3:

1. A staff-created case defaults to `channel: 'counter'`; the public intake path writes `web`; `phone`
   is explicit. Nothing derives the channel from a scanned code.
2. FRS needs a smoking answer. The consultation questionnaire has none, so `clinical_meta_json` accepts
   one optional extra key, `smoker` (boolean, absent by default). Without it (or a new-Rx `smoking`
   answer) FRS reports `smoking-required` rather than assuming a non-smoker. Wave 2's form should offer
   it next to `bpTreatmentStatus`.
3. De-identification is aggressive by design: a clinical number equal to a private numeric value (for
   example a pulse equal to the recorded weight) is printed as `[retiré]`. Do not "fix" that by
   loosening the matcher.
4. `clinical_meta_json` refuses unknown keys and merges a partial payload over the stored assessment;
   clearing a field is explicit (empty string or empty array). A save that changes nothing does not
   supersede the attestation.
5. A vital sign and a document require a non-empty staff actor (`invalid-actor`); both supersede the
   pharmacist attestation (`vitals-changed`, `documents-changed`).
6. The review digest deliberately does not cover vitals/documents/clinical meta: including them would
   change `restoredCaseDigest` and refuse every existing backup with a current attestation. The
   invalidation-on-change rule is what protects the attestation instead.
7. `POST /api/staff/consultations/:id/status` supports `cancelled` only. Presence states such as
   `arrived`/`absent` were not added, because inventing new `STATUSES` values would break the queue,
   backup validation and every status filter. Wave 2 should express presence with booking state.
8. Attachments are bounded at 2 MiB per file and 10 per consultation; a pharmacy-wide backup can
   therefore exceed the 4 MiB envelope and be refused. If Wave 3 needs larger backups, raise the bound
   deliberately with the restore route limit, not ad hoc.
9. Public slot discovery is capability-gated on purpose: the schedule is not readable by an anonymous
   crawler, and the returned shape carries no patient, staff or booking identity.
10. A counter/phone case created with answers and booked directly has no patient submission snapshot, so
   `staffAttestReview` refuses it with `review-evidence-missing` (the gate that keeps a restore
   verifiable). Wave 2 must either route the patient through the QR/one-time link, or ask for an
   explicit staff-evidence path before promising "Attester la révision" on such a case. Completing it
   with a note already works.

## Slice 1 — usable synthetic staff entrance — 2026-11-18 (deployed to the hosted synthetic demo; not independently reviewed)

- **Runtime/source record.** Runtime source is commit `812fcbf` on `main` of the private repository
  `brxtrac/aipharmagent-cg` (pushed normally; `eebe4ae..812fcbf`). `/opt/aipharmagent-relay`
  (`site/`, `clinical/`, `relay/`) and `/opt/aipharmagent-demo-connector` (`clinical/`, `connector/`)
  were compared byte-for-byte against the repository after copying (`diff -rq`, clean). Only
  `aipharmagent-relay` and `aipharmagent-demo-connector` were restarted; `aipharmagent-collecte` was
  not touched.
- **What changed.** (1) `site/staff.html` is now a standalone discovery page on `/intake.css` — the
  previous page imported `consultation.css`, whose `.shell` is a two-column dashboard grid and whose
  `.topbar` is sticky, so the header overlapped the panel in the reported screenshot. It is
  `lang="fr-CA"`, French-only, with a bounded directory fetch and an explicit retry action. (2) The
  local staff app links to `${DEFINITION.relay.origin}/register.html` instead of a relative path that
  404s on a pharmacy-local origin; `/consultation/definition.js` now carries
  `relay: { origin }` from `config.relay.origin`. (3) NPM `6.conf` forwards `register.html` and
  `register.js` to the relay for the `aipharmagent.com` host only (backup, `nginx -t`, reload
  inside the NPM container). (4) The login card now ships its French heading, labels, button and
  “Mot de passe oublié?” text in HTML and has an `Afficher`/`Masquer` toggle. (5) The staff boot loads
  `/consultation/staff-i18n.js` (fr+en, **157,4 KB → 46,4 KB** decoded) with a versioned URL and
  `private, max-age=3600`; pages, API, print, `definition.js`, sessions and backups stay `no-store`,
  and `/consultation/i18n.js` still carries all eight patient locales. (6) `#nav-qr-new` in the
  workspace toolbar is the one-click counter action: create case → issue expiring case-bound QR →
  open/focus the QR panel with the SVG, readable link, expiry, copy, patient sheet and revoke. The
  patient sheet is a clean standalone page with no dossier/history. The public tracking/extend list
  now loads on first sign-in rather than only after a nav click. (7) Reissued public tracking links
  use the relay origin (`https://aipharmagent.com/intake.html#t=…`). (8) The queue-search debounce
  uses a real `let queueSearchTimer`; every staff `fetch` is bounded (20 s) and a failed or timed-out
  write is reported as unconfirmed/retryable instead of “expired”. (9) The review route resolves the
  role with `resolveStaff(session.uid)?.role` like every other route. (10) New
  `clinical/consultation/dkg-compat.mjs`: pure, synchronous, non-network origin-trail DKG v10 JSON-LD
  projection, `optIn:false` default refusal, `publishStatus:"local_only"`, automated/human
  publication labels, `https://aipharmagent.com/ka/…` ids matching `kg/schema/pharmagent.schema.json`.
- **Synthetic demo credential handoff.** One dedicated synthetic pharmacist `demo.pharmacien`
  (`role: "pharmacist"`, fictional `pharmacie-demo-synthetique`) was added to
  `/etc/aipharmagent-demo-connector/staff-accounts.json` (salt+scrypt hash only, `0640`
  root:aipharmagent-demo). The generated password lives only in
  `/root/.config/aipharmagent/demo-credentials.txt` (`0600`, outside Git) and was given to the owner
  out of band. No imported real account, no `collecte` data and no `/var/lib/aipharmagent-collecte/`
  file was read or changed.
- **Backup/rollback.** Private backup `/root/.config/aipharmagent/release-s1-20261118T032352Z/`
  contains the quiesced pre-change `/opt` trees, `/etc` connector + unit files, the previous NPM
  `6.conf`/`12.conf`, and a copy of the demo data dir (SQLite `PRAGMA integrity_check=ok` sampled
  before the copy). Rollback: restore `6.conf` and `nginx -s reload`, restore the `/opt` trees and
  `/etc` files, restart only relay and demo connector, restore the demo data dir if needed. The new
  synthetic accounts/cases are additive; a code rollback must not delete accepted synthetic records.
- **Verification on this tree.** `npm test` **929/929**, `npm run check` exit 0, `git diff --check`
  clean. New `test/staff-ux-s1.test.mjs` **5/5** and `test/dkg-compat.test.mjs` **5/5**; updated
  `test/public-ux.test.mjs` and `test/relay-intake-browser.mjs`. Browser harnesses re-run here:
  `browser-check.mjs` **131/0**, `consultation-browser.mjs` **378/0**, `relay-intake-browser.mjs`
  **130/0** (one transient autosave-timeout flake reproduced once, then 130/0 on re-run; not a product
  failure). Chromium ran locally through `playwright-core` with an explicit `CHROME_PATH`.
- **Live checks actually run.** `https://aipharmagent.com/staff.html`, `/register.html`,
  `/register.js`, `/intake.css` and `/staff-discovery.js` return 200 (previously `/register.html` and
  `/register.js` were 404 because the host only allowlisted the other relay pages). A registration
  POST with an invalid payload returns `400 field-required`, proving the route reaches the relay
  without creating a claim. On `https://demo.aipharmagent.com`: `/consultation/staff` 200 with
  `staff-i18n.js` (47 503 bytes, `private, max-age=3600`), versioned `staff.js` (`public,
  max-age=3600`), `definition.js` `relay.origin = https://aipharmagent.com` and `no-store`. Live API
  smoke with `demo.pharmacien`: login (role pharmacist) → `POST /api/staff/cases` → invitation with QR
  + expiry → redemption in an isolated cookie jar → save → submit → present in the counter queue →
  attestation accepted with the local role → logout → 401 afterwards; private paths
  (`/backup/`, `/api/staff/backup/export`, `/connector/status`, `/consultation/backups/`) 404. Live
  Playwright **36/0**: discovery header does not overlap and does not overflow at 320/390/768/1440 px,
  French-only copy, pre-script French login labels, password toggle both ways with `aria-pressed`,
  one-click counter QR under 15 s with a decodable SVG data URL and stated expiry, copy/patient-sheet
  labels, a tracking link copied from the demo origin that reads
  `https://aipharmagent.com/intake.html#t=…`, the scanned invite page at 390 px with no dossier/queue/
  staff panel and no overflow, and logout back to the login card. A separate navigation check
  confirmed the demo staff page's “Inscrire une pharmacie” CTA is `https://aipharmagent.com/register.html`,
  navigates there, renders the form with `intake.css` applied and no overflow (the only 401 in that
  run is the expected unauthenticated session probe). Screenshots (`/tmp/opencode/s1-counter-qr.png`,
  `s1-register-390.png`) are local-only and contain no credentials.
- **Not done / blocked honestly.** No new public intake submission was created live, so the reissued
  tracking link was exercised against existing synthetic intake cases; QR expiry/revocation refusal,
  pharmacist reset and owner recovery stay covered by local suites, not asserted live. No `frp`
  binary/route isolation, no Windows service/ACL/volume encryption, no physical restore drill, no
  independent security/cryptographic/privacy/clinical review and no qualified locale review. DKG
  compatibility is a local projection only: no daemon call, no export, no graph publication.
  `clinicalReady:false`, `realPatientData:false`; no real pharmacy is connected and no real patient
  data was used.

## Hosted synthetic demo release — 2026-11-17 (deployed; not independently reviewed)

- **Runtime/source record.** Runtime source is commit `6e792c8` (on top of `b9525ec` implementation and
  `5f8d69f`/`6fcbde7`/`37b9c12` release fixes). It was normally pushed to the verified private
  repository `brxtrac/aipharmagent-cg` `main`. Deployment metadata/docs are a follow-up commit. Live
  `/opt/aipharmagent-relay` and `/opt/aipharmagent-demo-connector` source dirs were compared byte-for-byte
  against the repository after copying (`diff -rq` clean); the webroot allowlist (`professionnel.html`,
  `llms.txt`, `demo-origin.html`) was byte-compared. `collecte` was not changed or restarted.
- **Live hosted synthetic origin.** `https://demo.aipharmagent.com` serves the pharmacy-local staff app
  at `/consultation/staff`, with a valid publicly trusted certificate (`*.aipharmagent.com`, Let's
  Encrypt at the Cloudflare edge; hostname verification passed, no `-k`). `http://` returns 301 to
  HTTPS. The central discovery page `https://aipharmagent.com/staff.html` links to it after the
  directory publishes `staffOrigin` for the fictional demo pharmacy only.
- **Honest topology, not custody.** Browser TLS terminates on the Cloudflare edge; the edge→origin leg is
  the existing encrypted Cloudflare Tunnel to the host; the NPM host-scoped listener proxies only
  `/consultation/` to the app and the app/DB remain on the demonstration host. The app listener is bound
  to the private Docker bridge for the colocated terminator, not the public interface. This is a
  **hosted synthetic functional test**, not pharmacy-local custody, not frp route isolation, not a blind
  relay, and not evidence that the platform cannot see application data at the terminating edge. The
  demo landing page states this in French.
- **Infrastructure change (narrow).** Added DNS-only-to-tunnel CNAME `demo.aipharmagent.com` →
  `ce012ede-…cfargotunnel.com` (proxied, Cloudflare edge certificate) and one ingress rule
  `demo.aipharmagent.com → http://127.0.0.1:80`; all 21 existing ingress rules were retained unchanged
  and verified by hostname comparison. Added NPM `proxy_host/12.conf` (demo host only: `/`, `/consultation/`,
  backup upload bound, private paths 404) and added `staff-discovery.js` to the existing relay page
  route in `6.conf`. No zone-wide SSL mode change, no other host/project change, no new provider account
  or cost. No origin private key was created or printed.
- **Backup/rollback.** Private backup
  `/root/.config/aipharmagent/release-demo-20261117T171002Z/` contains the quiesced pre-change
  `/opt`/data/config/systemd trees (`runtime.tar.gz`, SQLite `PRAGMA integrity_check=ok` on extracted
  copies), the previous NPM `6.conf`/`12.conf` state, the prior tunnel-config JSON and DNS record
  snapshot. Rollback: delete the demo DNS record, restore the tunnel config from that JSON, remove
  `12.conf`, restore `6.conf`, restore runtime trees/config if needed, restart only relay and demo
  connector. The new tables are additive; do not delete accepted synthetic records on a code rollback.
- **Verification on this tree.** `npm test` **919/919**, `npm run check` exit 0, `git diff --check`
  clean after the deployment fixes (roleless settings section, tracking-link wrapping, demo notice).
  Live checks below. API/TLS/auth: valid certificate + hostname (no verification bypass),
  HTTPS 200, HTTP 301, wrong/right synthetic login, host-only `Secure`/`HttpOnly`/`SameSite=Strict`
  cookie, CSRF refusal without the header, cross-origin login 403, session/logout invalidation,
  unauthenticated backup export 401, private/config/connector paths 404, no HTTP recovery endpoint
  (404), disabled test account refused (401). Browser: **23/23** on the live site (central discovery
  link to the demo origin and no central password field; local login; settings fr/en; roleless account
  has no account-administration section; new-Rx QR link on the demo origin, form-only phone page bound
  to the demo pharmacy, capability stripped, no dossier; logout; mobile discovery no overflow; full
  synthetic patient flow with prior-file question, full staged form, recipient name/address/phone at
  final review, submit, durable receipt, key-bound tracking fragment stripped, no patient name/answers
  in tracking, phone action, mobile receipt no overflow). Screenshots are local-only and contain no
  credentials. A temporary `demo.release-check` synthetic account was created with a random password,
  exercised and is now disabled; the password was never printed or committed.
- **Not tested live.** Pharmacist-issued reset and owner recovery were exercised only in isolated local
  fixtures (no live owner lockout). Callback/calendar creation was not run live because the test account
  has no clinical role. QR post-revocation refusal and expiry are covered by the local suites, not
  asserted live in this run. `frp` route isolation/replacement, Windows service/ACL/volume encryption,
  physical restore drill, independent security/crypto/privacy/clinical review, qualified locale review
  and production retention remain open. `clinicalReady:false`, `realPatientData:false`; no real pharmacy
  is connected and no real patient data was used.
- **Preserved blockers.** The pre-existing ignored plan-file edit was not committed. No secrets, private
  configs, keys, backups or credentials are in Git. Passing tests and live checks are not independent
  acceptance.

## Pharmacy-local staff application over an encrypted tunnel — 2026-11-17 (deployed in hosted synthetic demo; not independently reviewed)

- **Authority.** The owner explicitly approved executing the replacement architecture: stop using the
  custom relay authentication protocol for staff, serve staff sign-in and all staff operations from the
  pharmacy's own application reached through a standard encrypted outbound tunnel, and keep the public
  site as discovery/home only. The already-approved private commit/push/deploy was **paused** by this
  architecture change and is not automatically re-authorized. One sequential builder; no DKG or queue
  use. Synthetic data only; no real domain, DNS, CA, provider, tunnel credential or patient data.
- **Preserved working tree.** Before editing, a private non-destructive backup of the cumulative
  uncommitted tree was written outside the repository (`/root/.config/aipharmagent/worktree-pre-local-app-<UTC>.tar.gz`
  plus a patch of tracked changes, mode private). Nothing was reset, stashed destructively or discarded.
- **Architecture now in source.** Staff sign-in, sessions, reset, account disable, the whole clinical
  workspace, profile, reports and encrypted backup/restore are served by the existing consultation HTTP
  app at the pharmacy's own HTTPS origin; browser TLS terminates on the pharmacy side and the relay/CDN
  never proxies that origin. `relay/server.mjs` refuses every `staff.*` operation and no longer serves a
  central staff workspace script or large-body staff backup bound. `site/staff.html` is a discovery page
  listing verified pharmacies' published `staffOrigin`; the relay operator sets it with
  `relay/cli.mjs set-staff-origin` (one origin per pharmacy; a duplicate is refused). A connector
  `tunnel: { provider: "frp", assignedHostname }` block refuses a `publicOrigin` that is not the assigned
  hostname and reports route isolation as unverified. The former `connector/central-staff.mjs` staff
  gateway/login/session code is deleted; only `connector/relay-invite.mjs` (case-bound QR capabilities)
  crosses the relay. Old relay staff cookies have no session epoch and are refused.
- **Local staff authentication.** One authority (`clinical/consultation/staff-auth.mjs`) for login, role
  resolution on every clinical write and every authenticated route. Passwords: salted one-way scrypt
  (imported bootstrap hashes verified locally; locally-set passwords use the service hash). Sessions:
  signed host-only cookie (`HttpOnly`, `SameSite=Strict`, `Secure` on HTTPS), CSRF/origin checks,
  8-hour expiry, per-request account/role/epoch re-check and revocation. Imported snapshot accounts are
  a bootstrap, not SSO; several accounts may share one pharmacy (the earlier one-account-per-pharmacy
  restriction blocked the approved admin reset flow and was removed; username uniqueness and the
  trusted pharmacy/role mapping remain).
- **Reset/recovery (approved default).** A pharmacist issues a single-use one-hour reset code for
  another account of the same pharmacy; the recipient chooses the new password. Codes are hashed at
  rest, expiry/single-use are decided inside the store transaction after the write lock against the
  clock sampled there, self/foreign/non-pharmacist targets get one bounded refusal, and reset or
  disable raises the session epoch so existing cookies stop working. No email/SMTP/provider was added;
  the login UI states that the pharmacy administrator must be contacted. Total administrator lockout
  uses `clinical/consultation/staff-cli.mjs`: `issue-recovery` prints a high-entropy credential once
  (hashed at rest, independent of passwords and the backup key) and `recover` consumes it locally,
  single-use, with replay refused and audit rows that contain no secret. Bootstrap of an imported
  account uses `staff-cli.mjs bootstrap`; the runtime credential of another project is never copied.
- **Backup.** Encrypted payload version 3 adds the pharmacy-local auth block (credential hashes, role,
  disabled state, session epoch, recovery hash, and whether it was used). A malformed auth block refuses
  the whole restore before any write (`backup-invalid`); an older backup without the block leaves the
  current accounts untouched. Backups remain pharmacy-held; no central escrow. Restore does not delete
  accepted clinical records.
- **Concrete review finding fixed (after-lock expiry).** `relay/server.mjs` previously passed an `at`
  sampled before `store.storeResponse` acquired `BEGIN IMMEDIATE`; a response that waited behind another
  connection could be accepted after the request expiry and could backdate `responded_at`. The relay now
  passes an injectable `clock` that `RelayStore.storeResponse` samples **inside** the transaction, after
  the lock, and uses that same instant for the expiry check and the update. The retained patient path is
  therefore not left with the known-vulnerable behaviour.
- **Readiness gates (unchanged false).** `/connector/status` reports `staffApp.authAuthority: 'local'`,
  `centralCredentialAuthority: false`, and `readiness.tlsTermination/tunnel/volumeEncryption` explicitly
  unverified with `clinicalReady:false`, `realPatientData:false`. Windows service/ACL/volume encryption
  and a physical restore drill are not measured here; the Linux suite is not Windows proof. No disk
  encryption or real OS account was changed.
- **Tests actually run on this tree.** `npm test` **919/919**, `npm run check` exit 0,
  `git diff --check` clean. New `test/staff-local-auth.test.mjs` **10/10** (login/cookie/cross-origin,
  single-use expiring reset, self/foreign/role refusals, session invalidation, disable/enable,
  concurrent single consumption, after-lock expiry, owner recovery single-use/no HTTP/audit redaction,
  bootstrap binding, encrypted auth restore + malformed refusal, rate limit and private-route/static
  denial). New `test/local-app-tls.test.mjs` **1/1** (real HTTPS through a byte-forwarding tunnel model;
  the forwarder sees TLS records only and wrong hostname/trust fail closed). `test/relay-response-authority.test.mjs`
  **4/4** adds the independent-write-lock response that outlives request expiry → 409, request pending,
  no payload/header/`responded_at`. `test/relay-e2e.test.mjs` **6/6** (staff auth local, relay refuses
  `staff.*`, no credential/name/answer/session at relay, staff-origin uniqueness, QR preserved).
  `test/consultation-backup.test.mjs` **13/13**. Browser: `relay-intake-browser.mjs` **130/0** (local
  login, wrong password, admin reset flow, QR, two-pharmacy isolation, patient flows),
  `consultation-browser.mjs` **378/0**, `browser-check.mjs` **131/0**.
- **Not done / blocked honestly.** No real frp binary was installed or run, and per-pharmacy route
  isolation/replacement/revocation was not proven for a chosen version; the internal TLS test models a
  passthrough hop but is not that proof. No real DNS/CA/certificate, no Windows service/ACL/volume
  encryption or physical restore drill, no independent security/cryptographic/privacy/clinical review,
  no qualified locale review. Nothing committed, pushed, deployed, restarted or migrated; the live
  `7b517cd` services and data were untouched.
- **Migration/rollback.** Additive tables only (`staff_credentials`, `staff_password_resets`,
  `staff_recovery`, `staff_auth_audit`); no live data mutation, no dual write, no clinical fork. Old
  relay staff sessions are invalid by construction (no epoch field) and old central staff bookmarks land
  on discovery, never another pharmacy. Production migration requires a separate scoped authorization;
  restore/rollback must not delete accepted records. Keep physical/local access when the tunnel is down;
  there is no central clinical fallback.

Historical checkpoint (2026-11-17, superseded only where it describes relay-mediated staff sign-in and
central staff operations; the patient, verification and confirmation work remains in the tree):

## Candidate: no-code patient start, username/password staff sign-in, pharmacy verification, confirmation — 2026-11-17 (historical; staff path superseded)

- **Authority.** The owner explicitly approved (a) trusting the central directory for the pharmacy-key
  association on public self-start, (b) ordinary pharmacist sign-in by username + password with no
  telephone/fingerprint/login OTP step (activation OTP is a separate onboarding idea, not login), and
  (c) a real pharmacy-impersonation control. This supersedes the earlier instruction to keep the staff
  key-code gate. No policy is claimed for real activation. Nothing committed, pushed or deployed.
- **Patient entry.** `/intake.html` now derives the fingerprint from the directory JWK, requires the
  label to match it, obtains the connector's existing short-lived token with that published fingerprint,
  and reaches the prior-file gate. No call, code or acknowledgement. The page states the directory-trust
  limitation and offers the pharmacy number; it does not call the directory key verified. Failure or an
  unavailable connector shows a retry and creates no form. Pins are v2 with `directory` provenance and
  never downgrade an existing `independent` record: a conflicting independent pin blocks selection with
  zero envelopes and guidance to contact the pharmacy (same-key provenance is preserved). A coherent
  directory key is used by design (tested as the documented limitation); a borrowed label is refused
  before any request. Selection, verification, save and case responses are generation-checked so a
  delayed reply cannot attach to another pharmacy; case creation is single-flight; the prior-file gate is
  mandatory on every path; an expired form reacquires a token, preserves answers, clears stale
  capability/submission and returns to final review.
- **Staff sign-in.** `/staff.html` routes by name/city/phone or a remembered/`?pharmacy=` selection,
  auto-obtains the connector token, and shows the ordinary username + password form (`autocomplete`
  attributes retained). No code input is rendered or required. The connector still verifies the salted
  password locally, binds tenant/role, rate-limits (the lock expires with its five-minute window) and
  issues a revocable 8-hour session. An expired token is re-acquired and the operation retried once.
  Directory trust for this routing is stated, not described as independent key verification; a
  conflicting independent pin blocks before any request and is never downgraded. Protected public
  identity fields (name/address/city/postal code/phone) are refused before local commit with a clear
  error and the typed draft preserved; unprotected settings still save.
- **Patient confirmation.** The final review names the recipient (name, address, phone), keeps the full
  summary and back/edit, and the send button is labelled with that pharmacy. A case is bound to its
  creating pharmacy; a changed selection starts a new case and the page refuses a stale recipient before
  sealing anything. The connector remains the authority for tenant/case/revision.
- **Pharmacy registration / impersonation.** New `relay/registration.mjs`, a `relay_registrations` table
  and methods, `POST /relay/v1/registration-requests`, `/register.html` + `register.js`, and operator
  commands `registration-list|review|approve|deny`; `verify` now requires `--request`; a published key
  stays pending until `approve-key` binds that exact key to an approved registration. A request is a
  claim only (no pharmacy, directory row, account or challenge). Approval needs separate independent
  evidence (owner identity/licence reference + OPQ member source/date/status; establishment facility
  id/name/address/official phone + independent listing source/date) plus an independent callback with
  reviewer/time/reference, exact target pharmacy and connector intent; claim/evidence mismatches and
  invalid dates (`2026-02-30`, future, offsets) block approval. Duplicate open phone claims, duplicate
  facility ids and duplicate live connector fingerprints are refused; audits keep public facts and
  reviewer identity only. **No OTP/SMS/voice provider is configured or procured**, so `phoneControl`
  stays `unverified` and real activation is blocked. Grounding retrieved 2026-11-17: NAPRA states Québec
  licenses pharmacist owners, not premises; the OPQ member directory is a member lookup, not a complete
  real-time facility/phone catalogue, with no documented machine API.
- **Preserved.** Tracking key binding and legacy fail-closed recovery; case-bound invitation QR and its
  own confirmation; prior-file gate and five-stage questionnaire with eight patient locales; staff
  fr/en Settings, role/tenant/session/replay/expiry/size/rate guards; encrypted envelopes; no central
  clinical fallback; synthetic-only flags unchanged. The former staff key-code gate is superseded by
  the owner-approved username/password sign-in (directory-trust routing, stated as such); the public
  code entry is removed instead of hidden.
- **Review corrections (independent rejection `ses_e17d72ea5ffe166EzyFBozn7K5`, 2026-11-17).**
  (1) A conflicting v2 `independent` pin now blocks directory-trusted selection with zero envelopes in
  `site/intake.js` and `site/staff-central.js`; same-key provenance is preserved and staff pins are no
  longer overwritten. (2) Selection/key/save/submit/case responses use generation checks, case creation
  is single-flight, and selection/back/lookup invalidate in-flight work (`site/intake.js`,
  `site/staff-central.js`). (3) `startCase` refuses without a valid prior-file answer and the explicit
  second continue. (4) Connector keys are pending until `approve-key` bound to an approved registration;
  same-key heartbeats keep approval, replacements do not displace the working key, duplicate fingerprints
  are refused (`relay/store.mjs`, `relay/server.mjs`, `relay/cli.mjs`). (5) Owner and establishment
  evidence are separate with separate sources/dates; strict UTC instants reject rollover/future; callback
  binds exact target and connector intent; claim/evidence mismatches block (`relay/registration.mjs`,
  `relay/cli.mjs`). (6) Protected public identity changes are refused before local commit with a clear
  error, the draft is preserved, and the relay refuses a verified phone change
  (`connector/central-staff.mjs`, `clinical/public/consultation/staff.js`, `relay/server.mjs`).
  (7) The login lock expires with its five-minute window (`connector/central-staff.mjs`).
  (8) Expired-form recovery reacquires a token, preserves answers, clears stale
  capability/submission and returns to final review (`site/intake.js`). (9) `/register.html` is linked
  from the professional and staff pages with existing layout classes, a home path and mobile checks;
  deployment proxy allowlist documented. (10) Current architecture/threat-model/deployment/plan wording
  reconciled with directory-trusted entry, password sign-in, pending keys, manual authority checks and
  the absent provider; historical checkpoints remain labelled historical. Tests are listed below.
- **Second review corrections (independent rejection `ses_e179cd402ffeUN5UUSWEIx7Svw`, 2026-11-17).**
  (1) The relay **store** now refuses any change to a verified pharmacy's name/address/city/postal/phone
  (and `upsertPharmacy` does too), so the authenticated `/relay/v1/connector/profile` route cannot rewrite
  the reviewed identity; same values, unprotected settings and normalization variants still save
  (`relay/store.mjs`, `relay/server.mjs`). (2) Approval and activation compare the live pharmacy record to
  the reviewed establishment identity (name/address/city/postal/phone, with city/postal now part of the
  evidence), so a same-phone target with different details is refused (`relay/registration.mjs`,
  `relay/cli.mjs`). (3) `approve-key` requires an approved **unconsumed** registration whose recorded
  connector intent matches (`initial` only before any approved key; `replacement`/`recovery` after), and
  the store consumes it for exactly that key; a consumed initial approval cannot authorize a later
  replacement, and pending-claim uniqueness no longer blocks a legitimate replacement review
  (`relay/store.mjs`, `relay/cli.mjs`). (4) A conflicting v2 independent pin leaves no installed
  selection, so a cached directory token plus the real Continue path cannot create a case; the anchor is
  re-checked at case creation, restart, save, submit and tracking (`site/intake.js`,
  `site/staff-central.js`). (5) Send freezes the exact reviewed payload/recipient/capability/revision,
  locks editing and revalidates immediately before sealing, so an edit or navigation during the drain is
  never transmitted (`site/intake.js`). (6) A lost receipt keeps the exact pending submission id and
  payload in tab session storage, blocks autosave and replacement, and replays only that submission;
  `already-submitted`/`submission-conflict` is terminal, and only the connector's authoritative
  `intake-unsent` (neither its durable submission row nor the clinical `submission_id` ledger has the
  operation) offers a new form with the reviewed answers; an unknown outcome is never converted into an
  automatic duplicate (superseded by the third correction below, which also covers post-commit receipt
  failures)
  (`site/intake.js`, `docs/privacy-data-boundary.md`). (7) Restart is single-flight and every save/
  restart catch re-checks the current capability/generation, so a late rejection of the old case cannot
  mark the replacement expired and failed restarts keep the typed answers (`site/intake.js`).
- **Third review corrections (independent rejection `ses_e1767fdbcffebfO82DVyrK0nHa`, 2026-11-17).**
  (1) The reviewed approval now records the **exact pending connector id and the key id derived from
  its published JWK** before any authorization (`relay/registration.mjs`, `relay/cli.mjs`), so the
  operator sequence is enroll → pending key → review/review approval → publish; `approve-key` refuses
  any other connector/key **without consuming** the approval, and the store loads the registration
  itself (`relay/store.mjs`). (2) Only a still-**pending** claim blocks a new public
  `/relay/v1/registration-requests` request (`relay/server.mjs`, `relay/store.mjs`); an approved
  establishment's history no longer blocks a replacement claim, which cannot revoke the existing
  approval by itself, and the unique pending index still closes the concurrent race. (3) Initial
  eligibility is historical (`#hasEverApprovedKey`: any approved key ever, regardless of
  revocation/retirement), so a revocation requires an explicit recovery review. (4) Approving a
  replacement on a different connector revokes the superseded transport credential and keys in the same
  transaction; a same-connector rotation keeps it. (5) The connector's submit answers from the clinical
  `submission_id` ledger when the transient case is gone (`intake-unsent` only when neither store has
  it) and reports a post-commit receipt-write failure as `intake-reconcile-required` instead of an
  internal error; the page keeps the exact pending operation for every non-authoritative outcome and
  clears it only on a confirmed receipt or `intake-unsent`. (6) The final send is refused unless the
  pending record can be written **and read back** from tab session storage; there is no localStorage or
  server fallback. (7) The strongest independent pin is enforced at the single pre-send funnel of each
  page (`site/intake.js` `relayCall`, `site/staff-central.js` `staffCall`), so pending replay, token
  renewal, saves, submissions and `staff.login` all refuse a conflicting pin before sealing.
- **Fourth review correction (independent rejection `ses_e171c1e3affe0w1HgUDafmmAua`, 2026-11-17).**
  The public submission id is now one exact operation across **every** path
  (`connector/intake-service.mjs`): `clinicalBinding`/`operationOutcome` require the same pharmacy, the
  same canonical payload hash and, when both sides know it, the same originating intake case.
  `commitToClinical` no longer returns an existing row as success unchecked, the live/restored/expired
  path checks the clinical ledger **before** inserting a receipt or committing, a different
  case/payload/pharmacy returns a bounded `submission-conflict` before any receipt, tracking, case
  status or clinical row changes, and the intake `UNIQUE(submission_id)` race is caught and mapped to
  the same bounded conflict instead of leaking SQLite. The consultations schema gained an additive
  `intake_case_id` column (migration-safe; never backfilled). The frozen Send, pending session-storage
  record and pre-send pin controls are unchanged. **Superseded by the fifth correction:** legacy
  NULL-origin rows are no longer matched by pharmacy+payload hash; they fail closed.
- **Fifth review corrections (independent rejection `ses_e1702ce70ffeDw2Sib7IBlxW4c`, 2026-11-17).**
  (1) **Origin is fail-closed.** `operationOutcome` now requires the recorded `intake_case_id` to equal
  the requesting case. A legacy row with NULL origin returns `legacy-ambiguous` and the public entry
  answers `intake-reconcile-required` (manual pharmacy reconciliation) unless a durable **committed**
  intake receipt for that exact case + submission id + payload hash + consultation id proves the same
  origin; a NULL origin is never a wildcard, never guessed and never backfilled. `capabilityProof`
  keeps the known case of a revoked/expired capability, so a revoked capability of a *different* case
  cannot recover or claim a submission id (`submission-conflict`, no receipt/tracking/status change).
  An exact legitimate retry stays idempotent and is finalized exactly once (`finalizeKnownCase`; a
  revoked originating case receives a read-only receipt with no tracking and is not resurrected).
  (2) **Encrypted backup preserves origin.** `exportPharmacyScope`/`restorePharmacyScope` in
  `clinical/consultation/store.mjs` and `validateBackupRows` in `clinical/consultation/service.mjs`
  carry `intake_case_id` end to end; a malformed origin refuses the whole restore (`backup-invalid`) with
  no writes, an absent field in a genuinely old backup restores as NULL legacy ambiguity (per 1), and
  the populated binding plus `submission_id`/`submission_hash` survives an actual
  `createBackup`/`restoreBackup` roundtrip. Backup format stays version 2 (additive field).
  (3) **`intake-unsent` respects durable intent.** The clinical row is no longer consulted alone:
  `intake_submissions` for the submission id is reconciled first (pharmacy + payload hash + case), and
  any accepted intent that may still commit (`prepared`/`committing`/`failed`) answers
  `intake-reconcile-required`, never `intake-unsent` and never a replacement. The unsent answer is
  decided inside one `intakeStore.tx` that re-checks both ledgers (superseded by the seventh correction:
  it no longer writes a tombstone, and only a terminal case may answer unsent). The UI keeps the exact
  pending operation for every non-authoritative answer.
- **Sixth verification (this candidate).** `npm test` **881/881**, `npm run check` exit 0,
  `git diff --check` clean. Focused: `test/intake-service.test.mjs` **30/30** (legacy ambiguity
  fail-closed + receipt-proof recovery, revoked foreign capability, preclinical failure + service
  reconstruction, second connection + committing intent, abort tombstone, pre-acceptance fault leaves no state, real cross-process clinical write lock),
  `test/consultation-backup.test.mjs` **11/11** (encrypted origin/identity roundtrip, wrong-case replay
  refusal, malformed-origin refusal with no replacement, legacy field-absent restore as NULL). Browser:
  `relay-intake-browser.mjs` **125 checks, 0 failed**, `consultation-browser.mjs` **378/0**,
  `browser-check.mjs` **131/0** (run after these corrections). A case that can no longer accept a submission
  (expired/revoked) keeps its own bounded code rather than the `intake-unsent` tombstone answer; the
  exact pending operation stays on screen for retry/manual pharmacy resolution (the page shows the
  pharmacy contact), and is neither reported unsent nor replaced automatically. Staff extension only
  applies to an active case, so an expired one is a manual boundary.
- **Verification at the fourth round (superseded by the sixth verification above).** `npm test`
  **872/872**, `npm run check` exit 0, `git diff --check` clean; `test/intake-tracking-link.test.mjs` **40/40** (tracking, pins,
  prior gate, cached-token pin bypass, selection/create/save races, frozen Send payload, pending
  reconciliation/reload/terminal answers, restart single-flight, stale rejection);
  `test/relay-registration.test.mjs` **18/18** (evidence identity, approval/activation binding, key
  approval intent + consumption, protected identity refusal, audit) and
  `test/relay-cli-key-approval.test.mjs` **3/3** (real CLI: consumed/fresh-initial refusals, reviewed
  replacement, changed-identity activation refusal); `test/central-staff-throttle.test.mjs`
  **3/3**; `test/intake-service.test.mjs` **23/23** at that round (32 after the seventh corrections; lost-receipt replay, post-commit receipt failure, and the exact-operation binding matrix: restored/expired capability, different answers, fresh case, cross-case, pharmacy mismatch, unknown-capability oracle); browser
  `relay-intake-browser.mjs` **125 checks, 0 failed**, `consultation-browser.mjs` **378/0**,
  `browser-check.mjs` **131/0**. No real OTP, call, SMS, key, account, provider or cost was created; no
  patient data.
- **Seventh review corrections (independent rejection `ses_e16ec4451ffeE4fyEcU5Os2RPr`, 2026-11-17).**
  (1) **One submission-identifier contract, no silent loss.** `clinical/shared/submission-id.mjs` is now
  the single rule used by the connector and the consultation service: 16–128 characters of
  `[A-Za-z0-9_-]` and a 64-hex payload hash. `validateBackupRows` no longer truncates/nulls a long or
  malformed id; a present value outside the contract, an id without its hash (or the reverse), or an
  `intake_case_id` without the recorded operation refuses the whole restore (`backup-invalid`) before
  any write. Genuinely missing fields still restore as NULL legacy ambiguity. A real encrypted
  roundtrip now preserves 16/65/128-character ids exactly, and a replay from a pre-submit intake
  snapshot reconciles to the same consultation instead of creating a second one. `docs/consultation.md`
  documents the contract and the refusal of snapshots produced by the rejected build.
  (2) **No unauthenticated abort authority.** The `intake_aborted` tombstone was removed. `intake-unsent`
  is now a read-only decision for a request whose revoked/expired capability proves its own terminal
  case, with both ledgers empty; an unknown capability proves no case and always receives the same
  bounded `intake-reconcile-required` whether or not the id exists, allocating no row and learning
  nothing. The durable `intake_submissions` intent remains authoritative: `prepared`/`committing`/
  `failed` answers reconciliation, never unsent or replacement. `docs/privacy-data-boundary.md`
  documents that no abort metadata is written and that any inert local table from the rejected build is
  a manual operator decision.
  (3) **Revocation wins the finalization race.** The receipt transaction re-reads the case: if it was
  revoked while the clinical write was blocked on its lock, the accepted clinical row and receipt are
  kept, the case stays `revoked` with `submitted_at` NULL, no tracking link is issued, any existing one
  is revoked, and the same exact retry returns the read-only receipt. `issueTracking` refuses any case
  not in `submitted`; `staffRevoke` now makes the guarded transition the gate and revokes capability and
  tracking together; `staffReissueTracking` refuses a revoked case. A child process holding the real
  clinical `BEGIN IMMEDIATE` and revoking through a separate intake connection reproduces the exact
  reviewer sequence.
- **Eighth verification (this candidate).** `npm test` **885/885**, `npm run check` exit 0,
  `git diff --check` clean. Focused: `test/intake-service.test.mjs` **32/32** (legacy ambiguity
  fail-closed + receipt-proof recovery, revoked foreign capability, preclinical failure + reconstructed
  service, independent second connection + committing intent, unauthenticated-id no-allocation and
  no-preemption, revoked-case read-only unsent, pre-acceptance fault, real cross-process clinical write
  lock, child-process revocation during the blocked commit);
  `test/consultation-backup.test.mjs` **13/13** (96-bit/65/128-character encrypted roundtrip and
  pre-submit replay, malformed/origin-only binding refusal with the original preserved, legacy
  field-absent restore, wrong-case replay refusal). Browser: `relay-intake-browser.mjs` **125 checks,
  0 failed**, `consultation-browser.mjs` **378/0**, `browser-check.mjs` **131/0**, all run on this tree.
- **Ninth review corrections (independent rejection `ses_e16cd4786ffeRvpBiXe5ShgIIW`, 2026-11-17).**
  (1) **Activation needs the consumed key, not today's public key.** `RelayStore.activationBinding`
  requires the reviewed decision to have consumed exactly one connector+key, that pair to still be the
  live approved directory binding for the same pharmacy, the reviewed identity to match, the connector
  to be unrevoked and the JWK fingerprint to recompute. An approved-but-unconsumed request, a historical
  consumed key or a superseded connector is refused before any `active`/`verified_at` write; re-running
  the same exact binding is idempotent. `verify` uses the store helper (not a CLI display conditional).
  Real-CLI test: deactivate → replacement reviewed/approved but not `approve-key` → `verify` refused and
  still inactive; exact `approve-key` consumed → active; a new live key with the old reference refused.
  (2) **A waiting poll re-reads authority.** `/connector/inbox` re-reads the connector credential and
  the live approved binding after every await and immediately before claiming or returning, and only
  collects envelopes addressed to the connector's current live key (`pendingForPharmacy` key filter).
  A replacement revokes the old connector atomically, so a poll already waiting is answered 401 with no
  messages; explicit revocation aborts it at the next tick; a same-connector rotation keeps the
  credential and is picked up on the next authority read; an authorized timeout is a bounded empty 200.
  The response route had no await between authentication and storage (body parsing runs before auth),
  which is **not** sufficient on its own: a synchronous store write still waits for the write lock behind
  another connection's revocation transaction, so the credential snapshot can be stale by the time the
  response lands. That claim was corrected in the seventeenth review correction below; the authoritative
  gate is now the store's response transaction, and the real HTTP/child-lock test covers it.
  (3) **Receipt retention matches the docs.** The transient receipt never stores the answers (payload
  `{}` at insert), but the editable transient **case** still holds the working answers during retention.
  `purgeTransient` applies `receiptRetentionDays` (1–365, default 30) to normally submitted cases: past
  it every redundant transient answer copy is cleared (superseded by the tenth correction below, which
  clears both `intake_cases` answer columns, not only the receipt payload), and the transient
  case/capability/receipt are deleted once no still-valid tracking link needs the case row. Tracking
  keeps its own configured lifetime. Receipts in `prepared`/`committing`/`failed` are never deleted,
  keep their answers, and their expired capability is kept so the accepted operation can still be
  finalized. After cleanup the clinical row keeps its exact id/hash/origin: an exact replay is answered
  read-only from the ledger, while a NULL-origin legacy row fails closed to manual reconciliation;
  neither is called unsent nor duplicated. Encrypted backups retain the original records per the
  pharmacy's backup policy — no erasure is promised.
  Docs corrected: `docs/privacy-data-boundary.md`, `docs/consultation.md` (payload/retention),
  `docs/connector-deployment.md`, `docs/relay-architecture.md`, `docs/relay-self-hosting.md`,
  `docs/relay-threat-model.md`.
- **Tenth review corrections (independent rejection `ses_e16a28847ffeb9THxXwFzyBijQ`, 2026-11-17).**
  (1) **All transient answer copies are minimized at receipt retention.** `purgeTransient` previously
  cleared only `intake_submissions.payload_json`; a normally submitted case kept its working answers in
  `intake_cases.public_answers`/`private_answers` for as long as a tracking link was valid (reviewer:
  day 3 with 2-day receipt retention and 7-day tracking still held both). The purge now clears both case
  answer columns for any committed receipt past `receiptRetentionMs`, while keeping the minimal case
  metadata (id, pharmacy, status, locale, revision, timestamps) needed by tracking. Unresolved
  `prepared`/`committing`/`failed` receipts keep their answers and capability. The exact replay compares
  the supplied payload hash with the clinical ledger, never the cleared mutable case answers.
  (2) **Housekeeping expires abandoned drafts without a patient visit.** The purge previously selected
  only `expired`/`revoked` cases; an `active` case whose `expires_at` had passed stayed active with its
  private answers until someone opened it. The purge now removes `active` cases whose own `expires_at`
  plus the existing grace period has passed (not "now + grace" each run), deleting their
  capabilities/operations with them, and never touching a case with any receipt (an accepted operation is
  reconciled, not discarded). Extensions move `expires_at`, so a legitimately extended draft survives.
  Tests use the fake clock at just-before/at/after the deadline, repeat purges, an extension before the
  deadline, and the existing unresolved-receipt retry.
- **Verification after the tenth corrections.** `npm test` **890/890**, `npm run check` exit 0,
  `git diff --check` clean. Focused: `test/intake-service.test.mjs` **35/35** (day-3 minimization of
  both case answer columns and receipt payload with a still-valid tracking link, no plaintext private
  answers in any transient table, supported-API `load`/`save` refusal, exact replay from the supplied
  hash, wrong-case conflict, tracking-expiry cleanup and clinical preservation; abandoned draft
  boundaries without a visit; unresolved-receipt survival), `test/consultation-backup.test.mjs`
  **13/13**. Browser on this tree: `relay-intake-browser.mjs` **125 checks, 0 failed**,
  `consultation-browser.mjs` **378/0**, `browser-check.mjs` **131/0**.
- **Tenth verification (this candidate).** `npm test` **889/889**, `npm run check` exit 0,
  `git diff --check` clean. Focused: `test/intake-service.test.mjs` **34/34** (normal-submitted
  retention/minimization with independent tracking lifetime and post-cleanup ledger replay/legacy
  manual boundary; unresolved receipt survival and minimized payload; plus the earlier origin/intent/
  revocation/lock regressions); `test/consultation-backup.test.mjs` **13/13**;
  `test/relay-cli-key-approval.test.mjs` **4/4** (unconsumed/historical activation refusal);
  `test/relay-e2e.test.mjs` **6/6** (in-flight poll across replacement, explicit revocation, rotation,
  timeout). Browser on this tree: `relay-intake-browser.mjs` **125 checks, 0 failed**,
  `consultation-browser.mjs` **378/0**, `browser-check.mjs` **131/0**.
- **Eleventh review correction (independent rejection `ses_e1691b0abffe4cGB9I8aTaT6wx`, 2026-11-17).**
  **Expired-form recovery.** A complete review followed by the 15-minute form expiry used to answer
  `intake-expired` on the first Send and on every exact retry: the expired-but-unrevoked capability still
  resolved, so the request never reached the transactional `closedCaseOutcome`, and the browser kept the
  exact pending operation with retry only — no restart, no new form — even with zero durable intents and
  zero clinical records. `prepared` now routes a terminal expired/revoked case with no receipt and no
  intent through `closedCaseOutcome`: only the originating capability proof, the terminal case and both
  empty ledgers answer `intake-unsent` (read-only, no writes). The first expiry transition (openCase just
  recorded it) and an already-expired retry (including after a prior `load`) now agree. An accepted
  `prepared`/`committing`/`failed` intent still reconciles and finalizes exactly once after expiry, and a
  post-commit lost receipt is reconciled from the clinical ledger, never called unsent.
  The browser flow already preserved answers and required a fresh review on `intake-unsent`; the pending
  restart action now stays available after a failed replacement (offline/refused) instead of disappearing,
  so the reviewed answers and a retryable action survive. No new UI redesign, no new identity authority,
  no tombstones.
- **Twelfth verification (this candidate).** `npm test` **894/894**, `npm run check` exit 0,
  `git diff --check` clean. Focused: `test/intake-service.test.mjs` **39/39** (first-expiry Send and
  exact retry answer unsent with zero intent/clinical, prior-access expiry agrees, accepted failed intent
  after expiry finalizes once, lost-receipt post-commit replay recovers, plus the earlier retention/
  origin/intent/revocation tests), `test/consultation-backup.test.mjs` **13/13**,
  `test/relay-cli-key-approval.test.mjs` **4/4**, `test/relay-e2e.test.mjs` **6/6**. Browser
  `relay-intake-browser.mjs` **137 checks, 0 failed** (adds the reviewed-then-expired Send → unsent →
  visible recovery → preserved answers → replacement-outage retry → fresh review → one explicit send),
  `consultation-browser.mjs` **378/0**, `browser-check.mjs` **131/0**.
- **Twelfth review correction (independent rejection `ses_e1666fefeffeaeL7kcpEP8IKsM`, 2026-11-17).**
  **Activation check-to-write race.** The CLI preflight (`activationBinding`) read the consumed approval
  and live connector/key and then awaited the JWK fingerprint; the old code wrote `active`/`verified_at`
  afterwards through `upsertPharmacy`, so a replacement approved (or connector revoked, or identity
  changed) while the fingerprint was deriving could let a historical reference activate. The preflight
  is now explicitly **not** write authority. The CLI calls the new synchronous
  `RelayStore.activateVerified({ pharmacyId, reference, expected })`: inside one `BEGIN IMMEDIATE`
  transaction it re-reads the approved registration/identity, consumed connector+key, current
  unrevoked live approved binding and the actual JWK object, requires the re-read JWK to be byte-equal
  to the one whose fingerprint was derived, and performs the `active`/`verified_at` update in the same
  transaction. No authority read happens before the transaction and no `await` occurs inside it, so a
  replacement/revocation/approval/identity change is either visible (refused) or waits for the commit.
  Idempotent for the same exact binding; unconsumed/historical/retired/revoked/mismatched references
  refuse before any verification metadata changes. Deactivation keeps its explicit operator path.
- **Thirteenth verification (this candidate).** `npm test` **899/899**, `npm run check` exit 0,
  `git diff --check` clean. New `test/relay-activation-atomic.test.mjs` **5/5** with genuinely
  independent RelayStore/SQLite connections: replacement approved while the preflight is paused →
  historical activation refused with no metadata change and the replacement not implicitly activated;
  revocation during the preflight refused; reviewed identity change during the preflight refused;
  exact consumed binding activates once and repeats idempotently (synchronous gate asserted); a child
  process holding the real write transaction and committing the replacement under the lock yields a
  re-read refusal after the wait, never a slipped-past stale activation. Existing
  `test/relay-cli-key-approval.test.mjs` 4/4 and `test/relay-registration.test.mjs` 18/18 still pass.
  Earlier focused suites and browser results unchanged: `test/intake-service.test.mjs` 39/39,
  `test/consultation-backup.test.mjs` 13/13, `test/relay-e2e.test.mjs` 6/6; browsers
  `relay-intake-browser.mjs` 137/0, `consultation-browser.mjs` 378/0, `browser-check.mjs` 131/0.
- **Thirteenth review correction (independent rejection `ses_e164f305effevZv1w3y67GyHQN`, 2026-11-17).**
  **Neighboring profile writer race.** `updatePublicProfile` read `verifiedAt` and compared the protected
  identity before its UPDATE without a transaction; a connector profile write that started while an
  activation was committing could pass its stale unverified check and then overwrite the reviewed name
  after activation. `updatePublicProfile` now performs the authoritative re-read, protected-field
  comparison and UPDATE inside one synchronous `BEGIN IMMEDIATE` transaction, and `upsertPharmacy`
  (record maintenance, the same read-then-write shape) does the same. A concurrent activation is either
  fully committed before the profile transaction begins (protected change refused, no setting/identity/
  flag written) or waits behind it; no pre-transaction snapshot is used for authorization. The HTTP
  `/connector/profile` 409 mapping is unchanged. `activateVerified` remains the synchronous exact-key
  gate from the twelfth correction.
- **Fourteenth verification (this candidate).** `npm test` **903/903**, `npm run check` exit 0,
  `git diff --check` clean. `test/relay-activation-atomic.test.mjs` **10/10**: replacement/revocation/
  identity races during the paused preflight, exact idempotent activation, child-process write-lock
  serialization, and the new profile/store-writer races with an actual child `BEGIN IMMEDIATE` holding
  a real activation: the profile transaction waits and then refuses the unreviewed name/address/phone
  with activated flags and reviewed identity byte-identical; reverse order (profile first) makes
  activation refuse the reviewed identity mismatch and stay unverified; same normalized identity plus a
  timezone update is allowed while a refused protected change writes no setting; `upsertPharmacy` also
  waits and refuses without overwriting the activated identity. `test/relay-cli-key-approval.test.mjs`
  4/4, `test/relay-registration.test.mjs` 18/18, `test/intake-service.test.mjs` 39/39,
  `test/consultation-backup.test.mjs` 13/13, `test/relay-e2e.test.mjs` 6/6; browsers
  `relay-intake-browser.mjs` 137/0, `consultation-browser.mjs` 378/0, `browser-check.mjs` 131/0.
- **Fourteenth review correction (independent rejection `ses_e1641c2a3ffeKMxF28PwUaa1xu`, 2026-11-17).**
  **Registration approval check-to-write race.** `registration-approve` read the pending registration and
  evidence, ran `approvalBlockers` before writing, then `decideRegistration` re-read only
  `status='pending'`/evidence-exists outside a transaction. A concurrent `reviewRegistration`
  (verified-current owner status changed to not-found) held a real write lock, the CLI preflight read
  the previous committed evidence, and the later UPDATE applied the stale approval; `approve-key` and
  `verify` then both accepted the now-inconsistent approved record. Approval now goes through the new
  synchronous `RelayStore.approveRegistration` gate: one `BEGIN IMMEDIATE` reloads the current
  registration, evidence, mismatches, target pharmacy identity, connector and exact pending key material
  (the CLI's derived fingerprint/JWK evidence is bound to that re-read), re-runs **all**
  `approvalBlockers` plus the connector/key binding, and writes the decision/status/timestamps in the
  same transaction. The CLI preflight is advisory only. `reviewRegistration` and `decideRegistration`
  are transactional too, so a concurrent allowed review cannot overwrite a decided request.
  `keyApprovalBlockers`/`activationBlockers` re-check owner status and claim-evidence mismatches, so a
  malformed/inconsistent approved record cannot bypass the substantive owner status downstream.
  Refusals write no status/decision/timestamp/consumption; deny and the valid manual path are unchanged.
- **Fifteenth verification (this candidate).** `npm test` **904/904**, `npm run check` exit 0,
  `git diff --check` clean. `test/relay-cli-key-approval.test.mjs` **5/5** adds the actual-CLI race: an
  independent child holds the write transaction and re-reviews the owner as not-found; the parent CLI
  approval waits (asserted), then refuses `owner-not-verified`; the pending evidence is preserved, no
  decision/status/pharmacy binding changes, `approve-key` and `verify` fail and the pharmacy stays
  inactive/unverified. The reversed order refuses at preflight, a fresh verified-current review then
  approves/publishes/activates correctly, and a target-address change is refused by the gate
  (`pharmacy-address-mismatch`) without writing a decision. `test/relay-registration.test.mjs` 18/18,
  `test/relay-activation-atomic.test.mjs` 9/9, `test/intake-service.test.mjs` 39/39,
  `test/consultation-backup.test.mjs` 13/13, `test/relay-e2e.test.mjs` 6/6; browsers
  `relay-intake-browser.mjs` 137/0, `consultation-browser.mjs` 378/0, `browser-check.mjs` 131/0.
- **Fifteenth review correction (independent rejection `ses_e1634a8a3ffexlnTbMcuxdXS2H`, 2026-11-17).**
  **Key publication/approval revocation race.** `/connector/key` authenticated before awaiting the JWK
  fingerprint; a connector revoked during that await could resume and `publishKey`'s upsert cleared
  `retired_at`, resurrecting the pending key. `approveKey` also never checked `connector.revoked_at`, so
  a previously reviewed replacement could consume the approval and revoke the working connector even
  after its credential was revoked. `publishKey` and `approveKey` now run inside their existing
  synchronous write transactions and re-read the connector (and pharmacy) first: a revoked connector is
  refused before any upsert/resurrection/consumption/retirement. `revokeConnector` is now one
  transaction with key retirement. The HTTP route treats a refused publication as `401
  connector-unauthenticated`. Initial pending publication before its own key approval, same-key
  heartbeats and same-connector rotations stay allowed; approval/refusal writes no decision/timestamp/
  key retirement and the working key/directory stay unchanged. Downstream `keyApprovalBlockers` also
  rejects a revoked connector.
- **Sixteenth verification (this candidate).** `npm test` **906/906**, `npm run check` exit 0,
  `git diff --check` clean. New `test/relay-key-authority.test.mjs` **2/2**: an actual HTTP publication
  is paused at the store gate after authentication/fingerprint while an independent child holds a real
  `BEGIN IMMEDIATE` and revokes the pending replacement; the gate waits, returns `401`, the pending key
  stays retired, direct publication and `approveKey` are refused, the reviewed decision stays
  unconsumed, and the original working connector/key and public directory are unchanged; a second test
  shows a key approval waiting behind a held revocation returns null without consuming the decision.
  Valid bootstrap (no approval yet), heartbeat and same-connector rotation are asserted. Prior suites
  stay green: `test/relay-registration.test.mjs` 18/18, `test/relay-cli-key-approval.test.mjs` 5/5,
  `test/relay-activation-atomic.test.mjs` 9/9, `test/intake-service.test.mjs` 39/39,
  `test/consultation-backup.test.mjs` 13/13, `test/relay-e2e.test.mjs` 6/6; browsers
  `relay-intake-browser.mjs` 137/0, `consultation-browser.mjs` 378/0, `browser-check.mjs` 131/0.
- **Seventeenth review correction (fresh independent rejection `ses_e16226869ffe6yc22XRHVEoneI`, 2026-11-17).**
  **Response-write revocation race.** `/relay/v1/connector/responses/:requestId` authenticated with a read
  snapshot, and its `touchConnector` write could wait behind another process's revocation transaction.
  When that release committed, the handler resumed with a stale connector and `storeResponse` checked only
  the request's pharmacy/state, so a revoked or replaced credential could write a ready response into a
  request. "No JavaScript await between auth and storage" was never the guarantee. `RelayStore.storeResponse`
  is now one synchronous `BEGIN IMMEDIATE` transaction that re-reads, after taking the lock: the connector
  row and its credential hash (unrevoked), the request (same pharmacy, `pending`/`delivered`, not consumed,
  unexpired) and the connector's ownership of an **approved** key matching the request header's `keyId`; it
  then performs one guarded `UPDATE`. Refusals write nothing (no `ready` state, payload, delivery metadata
  or timestamp) and answer `401 connector-unauthenticated` versus `409 request-unavailable`. A same-connector
  key rotation keeps the credential and a late answer to an already-delivered request valid; a superseded or
  unrelated connector can never answer another connector's request. `touchConnector` now only records activity
  for an unrevoked connector (`AND revoked_at IS NULL`). Audit of neighbours: `markRequest` has no caller,
  `pendingForPharmacy` claims are already followed by a final authority re-read before anything is returned,
  and `consumeResponse` is a browser poll capability, not a connector write.
- **Eighteenth verification (this candidate).** `npm test` **909/909**, `npm run check` exit 0,
  `git diff --check` clean. New `test/relay-response-authority.test.mjs` **3/3** on the real local HTTP relay
  with an independent child process holding a genuine `BEGIN IMMEDIATE` (no production hook; the test wraps
  `touchConnector` to signal the child after authentication): (1) a response posted while that lock revokes
  the connector waits ≥300 ms, then answers 401 and leaves the request `pending` with no response header,
  envelope or `responded_at`, and the revocation stands; (2) a replacement (`approveKey` in the held child
  transaction) refuses the superseded connector's waiting response the same way and the new connector still
  answers its own request end-to-end through the one-time poll; (3) a valid live answer is stored once with
  the exact ciphertext (a replay is 409, the stored ciphertext unchanged) while a different live connector,
  a foreign pharmacy header, a mismatched request id and an unknown request id are all refused with the
  request untouched and still answerable afterwards. Temporarily restoring the previous bare `UPDATE`
  fails all three tests, so they regress the actual defect. Prior suites stay green:
  `test/relay-key-authority.test.mjs` 2/2, `test/relay-activation-atomic.test.mjs` 9/9,
  `test/relay-registration.test.mjs` 18/18, `test/relay-cli-key-approval.test.mjs` 5/5,
  `test/relay-e2e.test.mjs` 6/6; browsers `relay-intake-browser.mjs` 137/0,
  `consultation-browser.mjs` 378/0, `browser-check.mjs` 131/0.
- **Not done / gates.** Independent thorough re-review of the combined diff is required before the
  already-approved private commit/push and backed-up pharmacy-only synthetic deployment. A
  phone-challenge delivery channel/provider (and its cost/privacy review) is an explicit owner decision;
  production retention, Windows/ACL/restore, independent crypto/privacy/clinical review and qualified
  locale review remain open. No compliance, regulatory-certification or "no risk" claim.



## Public tracking link key binding and pin provenance (security correction) — 2026-11-17 (local only, NOT deployed)

- **Authority and scope.** Follow-up to independent review `ses_e18482669ffe3o5R9Bdi9he7lE` of the
  unresolved public no-code first-contact question. The work is limited to the concrete connected defect
  that review reproduced and to factual documentation corrections. No owner policy was changed, no
  origin-authoritative public self-start and no general entry-link feature was added: the A/B owner
  decision is still pending. Nothing committed, pushed or deployed; synthetic data only; no credential,
  patient record or transcript is recorded here.
- **Defect (reproduced, then fixed).** Public tracking links carried only `pharmacyId:token`. On a fresh
  profile `openTracking` derived the fingerprint from whatever JWK the directory returned, required only
  that the label agreed with it, wrote a pin in the old `verified` mode and then sealed the bearer
  `tracking.status` payload to that key. A relay returning a coherent attacker JWK+label therefore
  received the tracking token (limited to that request's read-only status, contact and callback window;
  no questionnaire, answers, edit or case identity) and left a misleading verified pin. A small
  regression test (`test/intake-tracking-link.test.mjs`) evaluates the real `site/intake.js` in a vm and
  sealed one envelope against the vulnerable source; it now asserts zero envelopes and no pin.
- **Fix.** Tracking links now carry the exact key id of the session that issued them
  (`#t=<pharmacyId>:<keyId>:<token>`) from the intake receipt, the calendar export and the staff reissue
  response (`staffReissueTracking` returns its own public `keyId`; both staff pages refuse to build an
  unbound link). `openTracking` strips the fragment, requires directory label = derived fingerprint =
  link value before any envelope, deletes the active record on every refusal, and never writes a pin.
  Legacy links or session records without a key id are refused with recovery guidance ("open the receipt
  link or ask the pharmacy for a new link") and send nothing. Pins are now version 2 with explicit
  provenance: only an out-of-band code (or the loopback synthetic flag) writes one, and pre-v2 records
  remain warning-only, never promoted or reused. The fragment is still stripped and the session record
  still supports reload.
- **Documentation corrected (facts only).** Threat model: the public directory now lists/searches
  active, verified, key-published pharmacies (not exact-phone-only), with a dedicated tracking-link row;
  `intake.verifyKey` is described as a protocol gate whose public fingerprint any client — including the
  relay — can submit, not proof of user authentication, a pharmacy call or anti-spam. Architecture:
  directory list/search flow, the relay-provided directory number caveat, the tracking binding and
  legacy refusal, and one precise delivered-JavaScript limitation (an independent anchor protects
  directory/API substitution only while the executed first-party script is honest; a compromised origin
  bypasses page checks). The connector token and `intake.verifyKey` were not removed and remain valid
  for either owner option.
- **Verification actually run.** `node --test test/intake-tracking-link.test.mjs` **13/13 at that
  checkpoint** (the same file now has 20 cases after the later recipient/self-start additions) (coherent
  attacker key, borrowed label, stale/rotated key, legacy link and legacy session record, authentic
  fresh-device link, invalid response, cross-pharmacy, blocked storage, fragment parsing, key-bound
  reload, v2 pin provenance, legacy pin untouched); `node --test test/intake-service.test.mjs`
  **14/14** (staff reissue returns the connector key id, replaces the capability and is tenant-bound);
  `npm test` **810/810**; `npm run check` exit 0; `git diff --check` clean;
  `node test/relay-intake-browser.mjs` **99 checks, 0 failed** (key-bound receipt link, fresh device,
  substituted tracking key with zero envelope operations and no pin, legacy refusal);
  `node test/consultation-browser.mjs` **378 checks, 0 failed** and `node test/browser-check.mjs`
  **131 checks, 0 failed** (both run with the local `PLAYWRIGHT_CORE`/`CHROME_PATH`).
- **Not done / gates.** Not deployed, so the synthetic live site still serves the previous `intake.js`
  until a deploy is separately authorized; this candidate needs independent re-review before commit,
  push or deployment. The public no-code first-contact decision (keep the independent anchor vs accept
  origin key authority) is unchanged. Independent crypto/security review, Windows recovery drill,
  production retention policy and qualified locale review remain open. `clinicalReady:false`,
  `realPatientData:false`.


## Website/UX refresh, directory intake, staff language and live performance — 2026-11-17 (DEPLOYED, synthetic only)

- **Authority.** Owner authorized the website/clinical UX refresh, commit/push to the private project
  repository, and pharmacy-only deployment for synthetic testing. No DKG integration, real pharmacy
  activation, real patient data, other-project change or security-gate bypass. The consolidated plan and
  delivery record is `.opencode/plans/ai-pharmagent-master-plan.md`.
- **Implemented source changes.** Public pages now carry a home path, the professional CTA opens
  `/staff.html` while `/consultation/staff` remains operational, and the obsolete public writer page/JS is
  deleted (the private `writer.mjs`/curator/publisher backend is untouched). The professional page no longer
  has static “Groupes de travail” or Réclamacie branding; references now describe the current evidence/MCP
  reality. Public patient copy lists the honest hosted identity (“Environnement de présentation AI
  PharmAgent”), not a real pharmacy adoption. One concise notice remains at intake entry only.
- **Collecte cleanup.** The `/collecte/` staff, patient, display and no-JS pages no longer repeat the “DONNÉES FICTIVES UNIQUEMENT — MODE TEST” banner or “test synthétique” headings. They carry a home link and one concise personal-data notice; the machine readiness line remains truthful (“Prêt pour des données cliniques réelles : non”).
- **Patient flow.** `/relay/v1/directory` returns only active + verified + key-published pharmacies and
  accepts a name/city/phone search; the page no longer requires a memorised phone. A prior-file gate
  (`yes`/`no`/`unsure`) runs before the questionnaire, recommends the usual pharmacy on `no`, requires an
  explicit second continue, and stores the answer in the private intake layer as `priorFile` (a
  patient-authored claim, not proof of a chart). The questionnaire is a five-stage form with progress,
  back/next, review, unchanged question ids and eight patient locales.
- **Tracking.** Verbose read-only/notification paragraphs are gone. The page shows a three-step timeline
  from the actual status, a separate cancellation/unreachable alert, the callback window, a `tel:`
  pharmacy action, minimal `.ics`/Google Calendar export, one foreground-only notification block, the
  existing safety text, and retention as secondary text. The URL fragment is still stripped; the active
  tracking capability is kept in session storage so reload works. The relay now long-polls
  `/responses/:requestId` for up to 15 s and answers immediately when the connector ciphertext lands; the
  browser no longer polls every few hundred milliseconds.
- **Staff.** Central and local staff shells now carry a home link. The authenticated Resources group and
  its Réclamacie/OPQ/INESS links are removed. Staff language is fr/en only, defaults to French, lives in
  Settings, is stored under a staff-only key and persists across reload; patient locales stay separate.
  The dashboard gained the missing UI to assign an initial 30-minute callback window to a submitted case
  (the backend `/book` route already existed). Central login now distinguishes expired connector
  verification and rate limiting from wrong credentials. The hosted demo account was reproduced live; no
  imported real-user account was reset.
- **Deployment.** Webroot allowlist copied and byte-matched; `/writer` and `/writer-api/` removed from the
  Nginx host and now 404; `/llms.txt` is served as `text/plain; charset=utf-8` with no replacement or
  mojibake bytes. Relay, connector and collecte code/assets copied to their read-only `/opt` trees, then
  the three pharmacy-only services were restarted. Backups: `/root/.config/aipharmagent/ux-20261117T033538Z`
  (webroot, Nginx host, relay/connector configs, pre-change `/opt` tarball).
- **Tests actually run.** `npm test` **796/796**, `npm run check` exit 0, `git diff --check` clean;
  `node test/browser-check.mjs` **131 checks, 0 failed**; `node test/relay-intake-browser.mjs` **92 checks,
  0 failed**; `node test/consultation-browser.mjs` **378 checks, 0 failed**; `node test/collecte-browser.mjs` **199 checks, 0 failed**. New `test/public-ux.test.mjs`
  covers home/retired writer, staff fr/en + settings placement, directory-list eligibility, prior-file and
  staged intake, tracking timeline and UTF-8 `llms.txt`. `test/intake-service.test.mjs` covers the bounded
  `priorFile` private evidence value.
- **Live Playwright checks.** **62 checks, 0 failed** at `https://aipharmagent.com`: public navigation and
  honest copy, UTF-8 `llms.txt`, directory selection without a phone, prior-file gate, five-stage form,
  save and submit, tracking timeline/reload/phone action, `demo.staff` key gate + login, staff fr/en
  preference, correct queue/case, 30-minute window creation and initial callback booking, tracking
  scheduled step + calendar export, QR new-Rx form, logout, legacy local staff route, and 404 for retired
  writer/connector routes. Measured synthetic latency before/after the long-poll change: directory list
  ~0.1 s; verify 8.9 s → 0.8–1.3 s; submit 4.8 s → 2.8–3.3 s; first tracking status 3.5 s → 0.75–1.1 s.
  These are single synthetic runs, not a production SLA.
- **Commit/push.** `91810e2` (website/intake/staff/directory/long-poll/writer retirement) and `5c2a0a8` (collecte banner cleanup) pushed to private `origin/main`; deployed `/opt` files byte-matched by `cmp` after the final restart.
- **Still not done / gates.** The public no-code first-contact tradeoff is unresolved: a directory list,
  rate limit or spam control does not authenticate a malicious relay, so the independent full-fingerprint
  check remains for anonymous self-start; staff-issued key-bound invitations are the no-manual-code path.
  Independent crypto/security review, Windows service/ACL/restore drill, production retention/self-start
  policy, qualified review of machine-draft locales, push/email/SMS and real clinical/privacy readiness
  remain unverified. `clinicalReady:false`, `realPatientData:false`. Git/GitHub is not a backup of private
  material and there is no CI here.

## Live synthetic relay + hosted demo connector — 2026-11-16 (DEPLOYED, synthetic only)

- **Authority.** The owner explicitly authorized committing this tree to the project's own GitHub
  repository and deploying/restarting the pharmacy components needed for browser testing, stating that
  there is no adoption yet. That authorization does **not** permit real patient processing, disabling a
  security control, exposing the connector/DB, or pretending the hosted connector is a
  pharmacy-owned Windows server. One builder; no DKG read/write, no TRACaBot/marketing change, no
  credential copy, no repo visibility change, no payment/sponsorship setup.
- **Code completed for deployment (all tested).** `relay/server.mjs` had no operator entry point, so
  `node relay/server.mjs --config …` (documented in `relay-self-hosting.md`) previously exited without
  listening; it now validates the explicit config, starts the relay and reports honestly. Added an
  optional `demoNotice` (text-only, ≤240 chars, markup/control characters refused) reported at
  `/relay/v1/client-config` and rendered as a plain-text banner on the public intake and central staff
  gates; it grants nothing and does not touch the fail-closed key flow. The central pages now load their
  workspace modules from `/relay/v1/central/…`, generated by `scripts/build-central-pages.mjs`
  (`site/central-staff.js`, `site/central-invite.js` are copies of the shared scripts with only the two
  module imports rewritten), so a relay can share `aipharmagent.com` with the local
  `/consultation/` workspace without routing that path to the relay. `site/intake.js` now actually calls
  `loadClientConfig()` (it was defined but never called, so the fictional notice and the loopback-only
  synthetic flag were never fetched; the HTTPS default stays `verified-required`). `demoNotice` was also
  added to the relay E2E fixture.
- **What is live.** Two new hardened units: `aipharmagent-relay.service` (user `aipharmagent-relay`,
  `/opt/aipharmagent-relay`, `172.18.0.1:27136`, state `/var/lib/aipharmagent-relay`, config
  `/etc/aipharmagent-relay/config.json`) and `aipharmagent-demo-connector.service` (user
  `aipharmagent-demo`, `/opt/aipharmagent-demo-connector`, `127.0.0.1:27135`, state
  `/var/lib/aipharmagent-demo-connector`, backups `/var/lib/aipharmagent-demo-backups`, config/staff file
  in `/etc/aipharmagent-demo-connector`; both units versioned in `deploy/`). The connector is a hosted
  **demonstration**, not custody evidence; its status reports `synthetic-local`, `clinicalReady:false`,
  `realPatientData:false`. New isolated SQLite stores only; the existing collecte DB/accounts at
  `/var/lib/aipharmagent-collecte` were not replaced, migrated or written (file mtimes unchanged).
- **Routing.** Nginx Proxy Manager host 6 (`/root/npm/data/nginx/proxy_host/6.conf`) gained only exact
  page/asset locations (`/intake.html|js|css`, `/staff.html`, `/staff-central.js`, `/invite.html`,
  `/invite-central.js`) and `/relay/v1/` (8 MiB body bound for the encrypted backup envelope, 130 s read
  timeout for long-poll). `/consultation/` and `/collecte/` still go to `172.18.0.1:27134`; the connector
  port is not proxied, so `/connector/status` answers 404 publicly. Cloudflare terminates TLS; the
  relay's CSP is unchanged (`script-src 'self'`, no inline script) and it blocked Cloudflare's injected
  analytics beacon in the live browser.
- **Fictional pharmacy.** `pharmacie-demo-synthetique` / « Pharmacie de démonstration synthétique
  (fictive) », phone `514-555-0142`, address `123 rue Fictive`, Montréal, verified in the relay
  directory. One demo staff account (`demo.staff`, pharmacist role, fabricated) lives only in the
  protected file; its random password is **not** in Git or docs and is handed to the owner privately.
  The connector `keyCode` is read from `/connector/status`/`connector/cli.mjs`, never recorded here.
  `trackingTtlMs` is **7 days**, chosen explicitly for this synthetic environment only; it is not a
  production retention-policy approval. Receipt retention is 7 days. `allowSyntheticUnverifiedIntake`
  is not set on either side and cannot be set for the HTTPS origin.
- **Public site.** Allowlisted public files were copied to `/root/npm/data/aipharmagent.com` and
  byte-matched (`index.html`, `patient.html`, `professionnel.html`, `documents.html` (new), `comment.html`,
  `agent.html`, `writer.html`, `patient-demo.html`). The patient CTA opens the relay-served
  `/intake.html`; `intake.html/staff.html/invite.html` are deliberately not copied into the webroot.
  `/`, `/patient.html`, `/professionnel.html`, `/documents.html`, `/agent.html`, `/comment.html`,
  `/intake.html`, `/staff.html`, `/invite.html`, `/collecte/`, `/consultation/staff` and `/llms.txt`
  returned 200 after the change; `/intake.js` bytes matched the repository copy and carries
  `Cache-Control: no-store`.
- **Verification actually run on this tree.** `npm test` **801/801**, `npm run check` exit 0,
  `git diff --check` clean; focused `node --test test/relay-config.test.mjs test/relay-e2e.test.mjs`
  **8/8** (new: demo label validated and served, central pages/asset paths, no `/consultation/` import
  left); `node test/relay-intake-browser.mjs` **84 checks, 0 failed** after the asset-path change; live
  Playwright against `https://aipharmagent.com` **32 checks, 0 failed** (public fiction notice before
  entry, no synthetic control over HTTPS, unknown-number refusal, key gate with no form before
  verification, wrong staff code sent no verification payload, login, staff-issued QR bound to the exact
  key with the id stripped from the phone address bar, fabricated new-Rx submit, staff queue shows the
  fabricated name/description, **public submit → durable receipt → read-only tracking** that shows no
  name/answers and strips the capability from the URL, unauthenticated connector inbox 401, bogus enroll
  refused, unknown pharmacy 404, connector status not public, existing collecte and local staff pages
  still 200). Screenshots `/tmp/opencode/live-intake-keygate-1440.png`, `live-staff-workspace-1440.png`,
  `live-staff-queue-1440.png`, `live-qr-review-390.png`, `live-qr-done-390.png`,
  `live-intake-receipt-1440.png`, `live-tracking-390.png` inspected. Relay state inspection: only
  directory/credential-hash/public-key/enrollment and expiring ciphertext tables; no fabricated name,
  answer, phone or free text in `relay.sqlite` or either service journal.
- **Rollback.** Backups: NPM host config at
  `/root/.config/aipharmagent/npm-aipharmagent-6.conf.bak-20261116T201643`, webroot snapshot at
  `/root/.config/aipharmagent/www-aipharmagent-com-<timestamp>`, plus the copied deployment trees in
  `/opt`. Roll back by restoring the host config and running `docker exec npm-app-1 nginx -t &&
  docker exec npm-app-1 nginx -s reload`, restoring the webroot files, then
  `systemctl disable --now aipharmagent-relay aipharmagent-demo-connector`; the new state directories can
  be removed after the owner confirms no test records are needed.
- **Still not done / gates.** Independent security and cryptographic review of the envelope and central
  JS remains a release gate; Windows service/ACL/installer/reparse-point and physical restore drill are
  unproven (Linux tests are not Windows proof); no production retention or public self-start policy is
  approved (tracking is a synthetic 7-day choice); no real pharmacy activation, real patient intake,
  booking/calendar live interaction (covered only by the local consultation harness), push/email/SMS,
  clinical review of the machine-draft locales, or central public analytics display. The commit is a
  source snapshot, not a backup of excluded private material; GitHub has no CI here.
- **Owner workflow preference recorded narrowly.** For this pharmacy app, authorized changes may be
  committed, pushed and deployed for **synthetic** browser testing when the safe path is clear (isolated
  new state, no real data, no secret publication, no other services). This preference does not authorize
  real-patient processing, weakening a privacy/security gate, production data migration, publishing
  secrets, or changes outside the pharmacy components, and every future task still needs its own
  contextual authorization.

## Fail-closed public key verification — 2026-11-16 (local only)

- Tight security acceptance fix on the same uncommitted tree. The previous public page offered
  "continue unverified" as a default choice and treated an acknowledgement as verification; that weaker
  property was never owner-authorized. Nothing committed, pushed, deployed, restarted, migrated or
  written to DKG; synthetic data only.
- **What replaced it.** Every page derives the fingerprint from the JWK the envelope will actually
  encrypt to (`actualKeyId`/`keyIdFor` in the shared module) and treats the directory `keyId` string as
  an untrusted label: a label/JWK disagreement stops the flow before selection is usable, and
  `callRelay`/`sealRequest` repeat the binding check so a mismatch cannot reach the network. The page
  then compares the independently supplied value (full connector code, staff-issued link key id,
  patient-entered telephone code) with that derived fingerprint **before** sending anything.
  `connector/intake-service.mjs` `intake.verifyKey` re-checks with `timingSafeEqual` and issues a
  hash-only 30-minute token; `intake.create` and `staff.login` refuse without it. That connector gate is
  defense in depth: it cannot protect a client that encrypted the code/credentials to a substituted key,
  so it never substitutes for the local comparison. Correction of the earlier pass: a page-side exact
  comparison is **required** under honest pinned/reviewed JS; the residual threat is malicious
  centrally delivered JS, which can bypass any page check and is documented as such.
- **Full fingerprint, honest claim.** The OOB value is the full 32-hex key id
  (`sha256(canonical public JWK)` truncated to 128 bits), grouped in fours. It is a truncated
  fingerprint comparison, not a signature, certificate or reviewed protocol proof; connector key
  generation and delivered JavaScript remain trusted. Previous text claiming 12-hex/48-bit was
  corrected everywhere.
- **Public self-start.** `site/intake.js` shows no key value as proof; it asks the patient to call the
  pharmacy and enter the full code, explains the actual limitation, and offers a collapsed fingerprint
  view only for comparison. Continuing without verification is refused before any `intake.create`.
- **Staff central.** `site/staff-central.js` verifies through the connector, remembers the token in
  `sessionStorage`, and returns to the gate when `staff.login` reports `key-verification-required`
  (expired token or changed key). The local connector status page exposes the grouped full code.
- **Synthetic exception.** `allowSyntheticUnverifiedIntake` must be set explicitly on **both** the relay
  and the connector; each configuration refuses it unless its origin is loopback (`127.0.0.1` /
  `localhost`), so it cannot be enabled for an HTTPS production origin. The relay reports it at
  `/relay/v1/client-config`; only then does the public page show the unsafe synthetic checkbox and label
  the created form as synthetic. Tests cover the refusal.
- **Unrelated race fixed while testing.** `submit()` waited for a save but a queued autosave could still
  advance the revision, producing a spurious `revision-conflict`. It now drains the save queue before
  submitting the current revision.
- **Adversarial coverage (2026-11-16 follow-up).** Browser tests forge `/relay/v1/directory` to return
  (a) the attacker JWK under the genuine label and (b) a coherent attacker JWK+label, then supply the
  genuine pharmacy's code. In both staff and public flows the page must reject locally, expose no form
  or login, and submit **zero** relay requests, so a fake endpoint cannot even answer `intake.verifyKey`
  "success". The QR tamper test asserts the fingerprint-mismatch message. `test/envelope.test.mjs` adds
  an explicit label-borrowing rejection. Public/staff wrong-code checks now assert the real message and
  that no verification payload was sent.
- **Claim boundary.** The fingerprint is public and the verification token does not prove that anyone
  consulted the pharmacy out of band; the connector cannot know that. What the client enforces is
  independent input plus an exact local comparison against the actual JWK, with no unverified default.
  A malicious relay therefore learns nothing and receives nothing when it substitutes a key, but a
  patient or staff member who obtains the fingerprint from the relay page itself is not protected —
  and malicious centrally delivered JavaScript can bypass any page check.
- Verification (final run): `npm test` **800/800**, `npm run check` exit 0, `git diff --check` clean.
  Targeted `node --test test/envelope.test.mjs test/intake-service.test.mjs test/relay-config.test.mjs
  test/relay-e2e.test.mjs test/aggregate-report.test.mjs` **28/28**. `node test/relay-intake-browser.mjs`
  **84 checks, 0 failed** (fail-closed continue refused before any form, no synthetic control on a normal
  relay, local wrong-code refusal with no verification payload, substituted-JWK and coherent-attacker
  directory forgeries refused for staff and public with zero relay requests, QR tampered-key fingerprint
  message, central staff/QR/profile/report, two-pharmacy isolation).
  `node test/consultation-browser.mjs` **387 checks, 0 failed**; `node test/browser-check.mjs`
  **166 checks, 0 failed**. Screenshot inspected: `intake-key-gate-1440.png`.
- Still unresolved: independent security/cryptographic review is a release gate and was not started;
  `trackingTtlMs` still has no default (the deployment must state retention); the owner decision above
  on whether any weaker public self-start policy may ever exist.

## Central staff workspace, authenticated key enrollment, profile, owner reports — 2026-11-16 (local only)

- Continuation of the authorized central-custody build. The previous checkpoint left the central staff
  workspace unimplemented; it is now implemented and connected. Nothing committed, pushed, deployed,
  restarted, migrated or written to DKG; synthetic data only.
- **Central staff through the relay** — `connector/central-staff.mjs` verifies the imported staff
  credential on the pharmacy connector, issues an opaque 256-bit session token (hash-only row in the
  transient `intake.sqlite`), re-checks the current account and role on every call, expires after 8 h,
  revokes on logout, caps sessions per pharmacy and throttles failed logins per username. It maps the
  complete staff surface onto the existing service with the session's tenant/role: queue/case/notes/
  completion, assistance with provenance, DSQ/manual labs, role-gated pharmacist review, follow-ups,
  calendar windows/bookings, invitations, public-intake management, profile editing and encrypted
  backup/restore. No credential, session or clinical payload is stored at the relay; tests assert the
  relay database/WAL contains none of them.
- **Central UI without a forked workspace** — `site/staff.html` is generated from the shared staff page
  by `scripts/build-central-pages.mjs` (gate block + bootstrap script) and `site/staff-central.js`
  maps every `api()` path used by the shared workspace to an encrypted operation. `api()` in
  `staff.js` uses the central transport when present and keeps the local cookie path otherwise. Staff
  can still use the local workspace.
- **Security finding corrected, not hidden** — TOFU + acknowledgement was not an authenticated
  first-contact design. It is replaced by the fail-closed flow recorded in the newest section below:
  the connector verifies the full 32-hex fingerprint out of band and issues a short-lived token that
  `staff.login` and `intake.create` require; staff-issued QR links carry the exact key id; public
  self-start creates no form without that verification.
- **Pharmacy profile** — `validatePublicProfile` (name required, phone, fax with control-character
  refusal, timezone, seven day entries, closed days) is shared by configuration and the role-gated
  `staff.profileUpdate`. A pharmacist edit updates the local tenant label, the intake service and the
  published directory contact fields; fax remains local. A relay-less deployment has a read-only
  profile.
- **Reports** — staff settings show a local workflow report (submitted, booked, completed, follow-ups,
  cancellations, public forms; attendance/billing/payment `not-recorded`, no fabricated savings) and
  export a versioned aggregate when the deployment passes an explicit authorization. New
  `scripts/aggregate-report.mjs` merges exported batches: batch id + revision idempotence, superseding
  corrections, mixed-contract refusal, small-cell fail-closed, allowlisted counters and no
  identifiers/free text/exact times/raw events. No public worldwide display (not authorized).
- **Bounded transport** — backup envelopes use a dedicated large payload (6 MiB) allowed only for
  `staff.backup.export|restore`; the relay bounds the body by operation and caps large in-flight
  requests per pharmacy at 2. Normal operations remain 128 KiB. Login, invite redemption and sessions
  are separately throttled/capped.
- Verification (final run): `npm test` **795/795**, `npm run check` exit 0, `git diff --check` clean;
  `test/relay-e2e.test.mjs` **3/3** (two pharmacies; central login/session isolation, queue/case/notes,
  pharmacist review, central QR redeem/save/submit, assistance, labs invalidating review, role-gated
  profile, directory update, analytics, unauthorized/low-count export, encrypted backup/restore,
  logout); `test/relay-intake-browser.mjs` **66 checks, 0 failed** (public intake, key choice,
  central staff gate + wrong-code refusal, login, queue identity, central QR page, tampered key
  refusal, two-pharmacy credential/queue isolation, profile save, local report and unauthorized
  export, reload with verified pin); `test/consultation-browser.mjs` **387 checks, 0 failed**;
  `test/browser-check.mjs` **166 checks, 0 failed**. Screenshots inspected:
  `staff-central-1440.png`, `staff-central-settings-1440.png`, plus the intake/tracking shots.
- Not verified / external gates: Windows service/installer/ACL/reparse points, TLS provisioning, a
  physical restore drill, database encryption at rest, closed-browser push/email/SMS, independent
  security/privacy review including cryptographic review of the envelope construction, and qualified
  review of the six machine-draft locales. Clinical readiness remains false.
- **Decision still required before real-patient use** (not a code blocker): whether any weaker
  unverified public self-start policy should be offered at all, or every new patient's first request
  stays telephone-verified or staff-issued. The current default fails closed either way.

## Central custody, accountless intake and encrypted relay — 2026-11-16 (local only)

- Authority: the owner explicitly authorized implementation of the discussed architecture: each
  pharmacy keeps its authoritative database on its own server; the public website talks to a
  self-hostable central relay through one outbound pharmacy connector; patient data is encrypted
  between the browser and the pharmacy. One builder, sequential, no DKG queue or parallel workers.
  Nothing committed, pushed, deployed, restarted or migrated; no relay/connector service was started
  outside tests; no real pharmacy, patient data, credential, provider or graph was touched. DKG was not
  incorporated and no graph write was made.
- **Relay (`relay/`)** — validated explicit config (no default production host), SQLite state holding
  only the public directory, credential **hashes**, published connector **public** keys and expiring
  ciphertext envelopes; express app with directory lookup by normalized phone (verified + active +
  published key only), single-use enrollment, authenticated connector long-poll/response/key/profile
  routes, one-time browser response delivery, rate and size bounds, expiry purge, JSON error handler.
  Operator CLI for pharmacy creation, verification, enrollment token, revocation, listing and events.
- **Envelope (`clinical/shared/envelope.mjs`)** — WebCrypto ECDH P-256 + HKDF-SHA-256 + AES-256-GCM,
  canonical header as AAD (tenant/operation/request/expiry), separate request/response keys from one
  ECDH session, one response per session, size/lifetime/skew bounds. Browser pins the pharmacy key id
  and requires an explicit acknowledgement when it changes. Documented limits: TOFU at first contact,
  malicious delivered JS, metadata. Tests cover round trip, tampered ciphertext/header, wrong key,
  wrong tenant, response transplantation, replay, expiry and oversize.
- **Connector custody (`connector/`)** — `identity.mjs` (0600 P-256 key, rotation with history),
  `enrollment.mjs` (one-time exchange, 0600 credential, key publication), `relay-client.mjs` (outbound
  long-poll, durable request-id replay claim, bounded retry/backoff, revocation stops it),
  `operations.mjs` (exactly the five public operations), `intake-store.mjs` (separate SQLite: cases,
  hashed capabilities, operation ledger, durable submissions, tracking, events, explicit cleanup),
  `intake-service.mjs` (15-minute form, staff-only extension/reissue/revocation, revision-guarded
  saves, consent + exact payload, one-transaction clinical commit with `original_source='public-intake'`,
  crash reconciliation, minimal tracking), `restore.mjs` (verify integrity/schema/tenant before any
  write, preserve the original, retire transport identity), `analytics.mjs` (workflow measures,
  DST-correct local-day bounds, authorized versioned aggregate with small-cell suppression),
  `cli.mjs`/`server.mjs` wiring and a housekeeping interval. Config adds an explicit relay block
  (`trackingTtlMs` has no default and is required), local profile (phone/timezone/hours, `publish`),
  a separate intake database path and honest transport states.
- **Central and local UI** — `site/intake.html/js/css` (accountless lookup → confirm pharmacy →
  encrypted form → save → submit → receipt → read-only tracking; eight locales; light/dark; key pin
  acknowledgement; copy-link; `.ics`/Google Calendar with disclosure and opt-in tracking link;
  foreground-only notification button). `site/patient.html` primary CTA now opens `/intake.html` and
  keeps the old account link secondary. Staff dashboard gained a bounded "public forms" panel using
  the new authenticated `/api/staff/intake/…` routes; the staff worklist now returns `patientName` and
  a bounded `patientDescription` (explicit product requirement) for the authenticated tenant only.
  Patient-facing lists, tracking and the public payloads do not carry those fields.
- **Calendar** — `clinical/shared/ics.mjs`: UTC instants (DST-safe), RFC 5545 escaping and 75-octet
  folding, generic title/pharmacy/phone only, static-file limitation stated, Google shortcut with
  external-service disclosure.
- **Docs** — `relay-architecture.md`, `relay-threat-model.md`, `relay-self-hosting.md`,
  `connector-deployment.md`, `privacy-data-boundary.md`, `voluntary-support.md` (preparation only; no
  funding destination created; Quebec tax caveat). `connector-windows.md`, `consultation.md` and
  `features.md` updated.
- Verification: `npm test` **791/791**, `npm run check` exit 0, `git diff --check` clean;
  `test/consultation-browser.mjs` **387 checks, 0 failed**; `test/browser-check.mjs` **166 checks, 0
  failed**; new `test/relay-intake-browser.mjs` **47 checks, 0 failed** (lookup, invalid phone, keyboard
  submit, key acknowledgement, save, submit, receipt, tracking stripped fragment, mobile/dark layout,
  eight-locale lookup, staff queue identity). Screenshots `/tmp/opencode/intake-lookup-1440.png`,
  `intake-receipt-1440.png`, `intake-tracking-390.png`, `intake-lookup-390-dark.png` inspected; two
  defects found and fixed from them (stale "draft saved" status on the receipt, and calendar actions
  rendered despite `hidden` because a class display rule won over the attribute). New tests cover the
  envelope, relay config/store/routing/limits/revocation, intake lifecycle/expiry/extension/replay/
  crash reconciliation/tracking/cleanup, DST analytics and aggregate authorization/suppression, restore
  integrity/tenant/rollback, and `.ics`.
- Not implemented / not verified: Windows service/installer/ACL/reparse points,
  TLS provisioning, a physical restore drill and external-network behaviour (Linux tests are not
  Windows proof); database encryption at rest; closed-browser push, email/SMS; public/global analytics
  display; real pharmacy activation or patient data; independent security/privacy review and qualified
  review of the six machine-draft locales. Clinical readiness remains false.
- Next actions: independent review of this diff; provision a staging relay with a reviewed CSP and one
  verified synthetic pharmacy; run the Windows deployment and restore checks; decide tracking retention
  and relay operation policy explicitly; then a bounded synthetic end-to-end rehearsal before any real
  pharmacy onboarding.

## Consultation overhaul — provenance readmodel, canonical comment and restore trust (3 findings) — 2026-11-16 (local only)

- Independent review (session `ses_e1b00848dffedsaFXmv8905fqx`) reproduced three defects with `/tmp/opencode/review-probe.mjs`. Fixed with connected callers, tests and docs; nothing committed, pushed, deployed, restarted, or migrated, and no live DB, credential, model call, graph write or patient data was used. One builder, no parallel/DKG.
- **Private provenance readmodel/display**: `consultationRow` now maps `baselinePrivateAnswers`/`submittedPrivateAnswers` (and the existing `originalPrivateAnswers`) with the same null-versus-empty rule as the public halves (`'{}'` is an empty snapshot, `NULL` is no snapshot). `staffCase` returns `originalAnswers.privateAnswers` and `submittedAnswers.privateAnswers`; the staff panels render both layers as text nodes (never markup) with localized field labels, the empty pre-assistance baseline shows « Aucune réponse initiale du patient » with no value, and the effective private field (`#a-p-phone` in the harness) stays a distinct layer. Queue, patient view, print/PDF, invitation and capability payloads remain unchanged and never carry these snapshots.
- **Canonical redacted amendment comment**: `staffAssist` normalizes, redacts once with the payload's private matchers, hashes that canonical comment and stores the same value; restore recomputes from the stored comment, matching the patient-save path. A genuine export/restore succeeds for redacted and non-private comments; a raw or modified stored comment or a wrong binding refuses `backup-invalid` with no write; a replay reusing the operation id returns only the stored resulting revision and creation time, a normalized input that redacts to the same value is the same operation, and a different canonical comment conflicts. Rows whose stored comment and pre-redaction hash disagree are unreconstructible and fail closed (documented; no repair attempted).
- **Restore provenance**: the review digest now includes `original_source` and all original/baseline/submitted public+private snapshots; `provenanceIsConsistent` enforces the source enum, a submitted-snapshot-only-after-real-submission lifecycle, selected-original equality to the matching baseline or submitted payload (both layers), and refuses a recorded original with no declared source. A current review additionally needs a declared source and submitted snapshot before any restore write, so a coordinated original+snapshot rewrite that keeps the old review digest is refused. The write side mirrors it: `staffAttestReview` returns `review-evidence-missing` for a legacy case without that evidence instead of creating a review no later backup could prove (a probe confirmed the previous asymmetry made an authentic backup unrestorable). Superseded reviews stay historical (actor-role check only), v1 envelopes still restore with no current verification, and earlier v2 backups with missing/forged/inconsistent provenance fail closed.
- Amendment ledger and export now order by `created_at, rowid`; ordering by random id reordered same-millisecond amendments and made the comment test flaky.
- Verification: `npm test` **760/760**, `npm run check` exit 0, `git diff --check` clean, `node --check` on every touched module; `/tmp/opencode/review-probe.mjs` no longer reproduces the private-mapping or redacted-comment defects and reports the forged-source restore as `backup-invalid` (its remaining line is the expected rejection); `test/consultation-browser.mjs` **387 checks, 0 failed** and `test/browser-check.mjs` **166 checks, 0 failed** (local servers, synthetic fixtures, `/tmp/opencode` artifacts); opened provenance panels inspected in `/tmp/opencode/consultation-provenance-1440.png` (patient phone 5145550199 in the patient panels, technician 5145550102 only in the effective field) plus the existing desktop/mobile/dark shots.
- Remaining/unverified: live authenticated backup/restore, any deployment or migration, real patient data, Windows runtime/ACL, TLS/remote endpoint, push/email, and clinical review of the machine-draft locales. No clinical, legal or human-verification claim.

## Consultation overhaul — review corrections (8 findings) — 2026-11-16 (local only)

- Independent review rejected the previous pass; these are the concrete corrections. Nothing committed, pushed, deployed, restarted, migrated or activated; no real accounts/credentials/production data touched.
- **New-Rx drafts in the queue**: `staffQueue` now lists the verified tenant's `new-rx` draft/interviewing cases plus later states when the workflow asks for `kind=new-rx` without a status filter; ordinary consultation drafts and foreign tenants are never included. Queue rows carry reference prefix, state, time, kind and language only. Verified: leave → reload → reopen the same draft, and QR generation from the reopened case.
- **Technician assistance and provenance**: `POST /api/staff/consultations/:id/assist` is staff-session authorised, tenant-scoped, revision-bound and operation-idempotent; it validates the same `new-rx-v1` definition and private layer, is restricted to `new-rx`, and records an attributable `consultation_amendments` row (actor, base/resulting revision, binding, redacted comment). One contract binds the operation to case id + tenant + verified staff actor + base revision + the exact normalized public/private payload + comment (`amendmentBinding`); a replay returns only the stored result (resulting revision, createdAt), never today's review or revision. A different actor/case/payload/revision under a reused operation id is `operation-conflict`. The pre-first-assist baseline is captured in the same transaction before the first staff mutation; `original_public_answers` is that baseline (possibly empty, `original_source='pre-assist-baseline'`) when assistance happened first, or the patient's submit payload (`original_source='patient-submission'`) when nobody assisted. The exact submit payload is kept separately in `submitted_public_answers`/`submitted_private_answers`. The case view exposes `originalAnswers.{source,empty}` and `submittedAnswers`; staff text is never displayed under the patient-original label. Any amendment supersedes the pharmacist review (`staff-amended`, history retained). The technician editor follows the current case revision unless it has unsaved typed edits (`draft.dirty`), so a patient's later save is not silently shown as the values to re-save. Concurrent phone save/submit loses to an explicit revision conflict.
- **Phone form**: three stages (prescription/reason/context → conditional clinical details → review), identity optional and collapsed, submit no longer requires a name/RAMQ for `new-rx` (`normalizePrivateAnswers` still requires a name for ordinary consultations). Conditional detail fields appear only for a positive parent answer, are required in that state, and are omitted from the payload when inactive while the typed value stays in memory. Errors focus the offending field; language switching re-renders from live answers; no browser persistence. Stage 2 at 390/320 px has no horizontal overflow.
- **Suivi hierarchy and search**: in the follow-up workflow the calendar is the main left pane and the follow-up list its right side list; new-Rx/consultation never show the calendar; mobile active case replaces both with a visible Back. The rendered placeholder and accessible label are set from the mode (`FOLLOW_SEARCH`: reference, due date, priority) and match `matchesFollowUpSearch`: short case reference, child id, due date, priority code, the localized priority label in all eight catalogs, state and parent kind. Notes and patient answers are not searchable and the queue payload is not broadened. The same contract is asserted across all eight display languages.
- **Selected count contrast**: the active rail button is a tinted surface and its count chip now uses the accent fill with `--accent-ink` text (the previous white-on-pale override was the defect). Both the light and dark computed contrast ratios are asserted ≥ 4.5 in the browser harness.
- **Protected role setup**: `staff-accounts.mjs` accepts only `role: "pharmacist"` or absence; any other value fails the file. The importer preserves an existing trusted role only for the exact same username+pharmacy and never invents one. The UI disables attestation and explains "Rôle non vérifié" when the session has no role (no predictable failing button). Imported accounts remain role-less until the owner edits the protected file.
- **QR snapshot staging and containment (security)**: `connector/config.mjs#assertSnapshotLayout` runs from configuration and again at the snapshot entry point after directories exist (so symlinks resolve), before any plaintext temp file. It rejects equal, nested (either direction), symlinked and symlink-resolved overlaps between the backup destination, the staging directory and the live database/data directory using path-aware ancestor/descendant comparison (`path.relative`, Windows case-folding), not string prefixes, so a sibling such as `/backup-other` stays valid. `VACUUM INTO ?` uses a bound parameter, so quotes/spaces/non-ASCII/SQL-looking target paths are literal filenames. A synthetic child process killed right after `VACUUM` leaves plaintext only in the local staging directory; the destination never receives SQLite/WAL/SHM at any phase. Linux tests do not certify Windows reparse points/junctions or ACLs; documented as unverified.
- **Phone revision conflict recovery**: a stale phone save/submit opens an explicit conflict panel (focused heading, both choices). The unsent local answers stay in memory and on screen; the panel offers "load the pharmacy version" (replaces the local form from an authorised `/api/invite/case` snapshot after an explicit click) or "reapply my changes" (saves the retained local answers on the current revision). Nothing is auto-resubmitted or blindly overwritten; a terminal submitted/revoked/expired capability states that and shows no recovery. Retained values do not cross the case, session or revocation (memory only, no storage).
- **Restore trust (backup)**: `restoreBackup` validates the decrypted v2 payload before preview or mutation. Review rows require `role === 'pharmacist'`, a trusted `staffRoleResolver(reviewer, tenant)` mapping (the real server wiring uses the protected staff file; imported logins have no role) and a digest recomputed over the restored case payload (id/kind/formVersion/revision/locale/public/private/final comment/patient messages/labs). Amendment rows recompute `amendmentBinding` from the persisted canonical inputs and must match their stored `binding_hash`. Forged role/actor, wrong tenant, altered answers/private layer/labs, altered amendment actor/binding/revision or a missing canonical field refuse with `backup-invalid` and no write; superseded reviews restore as historical only and never become current (a historical actor no longer trusted by the mapping also refuses the restore); v1 envelopes without new collections still restore with no current verification. A newer legitimate amendment invalidates older reviews instead of being stamped current.
- Verification after these fixes: `npm test` **756/756**, `npm run check` exit 0, `git diff --check` clean, `node --check` on every touched/added module; `test/consultation-browser.mjs` **381 checks, 0 failed**; `test/browser-check.mjs` **166 checks, 0 failed**. Screenshots re-inspected (Suivi search placeholder/label, conflict panel at 390 px, pre-assistance baseline case, assist editor single-column, dark mode).
- Remaining external/unverified: real phone camera scan, Windows service/ACL/installer, TLS/remote endpoint provisioning, cloud transports, push/email delivery, production migration/deployment, clinical review of machine-draft locales.

## Consultation overhaul — visual/copy/notification completion pass — 2026-11-16 (local only)

- Follow-up to the section below. One builder, no parallel/DKG. Nothing committed, pushed, deployed, restarted or activated; no real patient/provider/credential/DB access. Synthetic-only flags unchanged (`clinicalReady:false`, `realPatientData:false`, imported tenants `connected=0`).
- Visual system replaced with the current public identity (ink `#182c46`, accent `#2459a2`, canvas `#f3f6f8`, Segoe UI stack, 10px radius, real light/dark/system tokens, reduced-motion, visible focus). No Réclamacie green/cream skin, no external font.
- Staff layout reworked: compact workflow rail (Nouvelle ordonnance / Consultation / Suivi + Fenêtres de rappel / Ressources) with counts and a selected state, queue left and case editor right on desktop; the calendar is no longer stacked above every consultation and is primary only in Suivi; mobile active case replaces the queue with a visible Back; hidden queue artifacts in Suivi; counts row aligned; `#case-new` creates a real new-Rx case.
- Patient flow restyled (progress rail, grouped sections, review rows, 44px controls, dark support). Final comment is a separate unverified field. The previously blank `#stage-next`/`#stage-back` are labelled; buttons now have a rendered-name regression.
- Notifications: a granted browser permission is active with no second enable step; default permission is requested only inside the booking-confirmation gesture before any await; denied/unsupported are stated and never nagged; `Notification` is required to be a constructor; mobile uses `ServiceWorkerRegistration.showNotification` when a controller exists, otherwise the constructor; no service worker/push/email delivery is claimed. Event dedup uses the existing notification-id poll guard; foreground polling is not closed-browser push.
- Contact email: private account field stored unverified; `emailDelivery:'unconfigured'`, no mailer, no "sent" state; UI states unverified/unconfigured and never blocks care.
- Copy reduction implemented in all eight locales for banner, guest/private/pharmacy/submit/assistant notes, staff login/resources/waiting notes, calendar note, notification limit, backup note, verification/connected/print notes — short necessary statements, not filler. New-Rx/QR/lab/review/follow-up/invitation/contact labels exist in all eight locales as machine drafts outside fr/en.
- Browser verification (both harnesses, after final code):
  - `node test/consultation-browser.mjs` → **323 checks, 0 failed** (1440/1024/768/390/320, eight locales, light/dark, QR decoded from the rendered image with jsQR, single-use replay refusal, phone form submit, technician lab, pharmacist attestation, follow-up child/date, mobile Back, notification granted/denied/unsupported, blocked storage, revision conflict, backup/restore).
  - `node test/browser-check.mjs` → **166 checks, 0 failed, failures: []**.
  - `npm test` **746/746**, `npm run check` exit 0, `git diff --check` clean.
  - Screenshots inspected: `/tmp/opencode/consultation-staff-desktop.png`, `consultation-draft-1440.png`, `consultation-newrx-staff-1440.png`, `consultation-newrx-phone-390.png`, `consultation-followup-1440.png`, `consultation-followup-dark-1440.png`, `consultation-case-390.png` (plus the eight-locale guest shots). Two visual defects found and fixed from the screenshots: an empty-looking selected rail button (now tinted + bordered, never white-on-white) and a QR without a quiet zone (now decodable; the harness decodes it).
- Still not claimed: real phone camera scan, push/closed-browser delivery, email delivery, Windows service/ACL/installer, TLS/remote endpoint provisioning, cloud transports, production deployment or migration, clinical review of the six machine-draft locales. No clinical/legal certification.

## Consultation overhaul (three workflows, QR new-Rx, labs, review, follow-ups, public docs) — 2026-11-16 (local only; no commit/push/deploy/restart)

- Authority: owner-approved inline plan `consultation-overhaul-windows`; one DeepSeek builder, no parallel/DKG. Nothing committed, pushed, deployed, restarted, migrated or enabled; no live DB, credential, provider, graph or patient data touched. Clinical readiness unchanged (`clinicalReady:false`, `realPatientData:false`, real tenants `connected=0`).
- Fixed actual defects: draft `#stage-next`/`#stage-back` had no label assignment and rendered as empty pills left of Save (localized `steps.next`/`steps.back`); a new static test asserts every `patient.html`/`staff.html` button has an accessible name. The closing interview no longer accepts unbounded terminal messages: `transcript_flags.phase` is `questioning` → `closing-awaiting-answer` → `complete`, exactly one final answer is accepted with an operation-bound idempotent replay, a different operation after completion is refused with no append, and red-flag/human stops stay closed. Legacy `complete:true` rows recover only from recognized server closing text with no later patient line.
- New-Rx workflow: staff-created `new-rx` cases use the versioned `new-rx-v1` questionnaire (explicit yes/no/unknown/refused, conditional details, optional weight/height with units, no default, no RAMQ-derived identity, no dosing/BMI/renal calculation). QR invitation is a 256-bit hashed token bound to one case/tenant, single-use, expiring, revocable, one live link per case, redeemed into a form-only phone session (`/consultation/invite` fragment token, stripped on redemption, no dossier). Staff see the same case, can assist, and add technician DSQ/manual laboratories (available / not-available / not-checked; absence is never normal) which are staff-only and included in the review digest. Pharmacist attestation requires a server-side `role === 'pharmacist'` from the protected staff mapping (imported logins have none and cannot attest); any relevant edit or lab change supersedes it with retained history.
- Follow-ups are independent children of any parent (including completed): pending/completed/cancelled, Toronto due date, manual priority 1/2/3, own revision, own optional booking. Legacy `follow_up=1` completed cases migrate to one undated pending child idempotently. Completing the parent never reopens it; cancelling a follow-up appointment leaves the work item pending. Staff can also make the initial booking of a submitted case.
- Lifecycle: patient hide/restore (list visibility only; pharmacy record intact), cancel draft (retained as cancelled history, invalidates pending QR/held state), delete draft only (hard delete with dependent cleanup). Submitted/booked cancellation policy beyond cancel-booking was not invented.
- Schema: `user_version` 5→6 additive columns/tables (`kind`, `form_version`, `final_comment`, `hidden_at`, `calendar_blocks.follow_up_id`, invitations, invitation sessions, laboratories, reviews, follow-ups). Old versions keep their interpretation; collecte's own migration never lowers the shared version. Backup envelope v2 includes labs/reviews/follow-ups with cross-row validation; v1 still restores with empty new collections; restore invalidates outstanding invitation capabilities; preview counts are written by nothing and an encrypted pre-restore snapshot is taken first.
- Public site: nav/footer `Comment ça fonctionne` → `Documents` at a working local `/documents.html`; `/comment.html` is a redirect stub preserving inbound fragments; the demo entrance was removed from ordinary navigation and its page is `noindex` (static deployment limitation: the old file would still be reachable if copied; no route was changed on the server). Patient page lists « Pharmacies participantes » (only the owner-confirmed Familiprix Florence Le Inc.; the list is public metadata, not `connected=1` clinical routing) and no longer singles out the pharmacy phone in patient guidance: 911 emergency, Info-Santé 811, « votre propre pharmacie ». The statutory privacy contact remains in the documents page until an owner-approved replacement exists.
- Windows connector (reference, not a production installer): `connector/config.mjs` validates explicit pharmacy id/name, absolute local data dir (network/sync markers refused), separate backup dir, HTTPS public origin, independent 32-byte session/backup keys and a staff file; no defaults, no central fallback. `connector/snapshot.mjs` takes a consistent `VACUUM INTO` snapshot, encrypts it (AES-256-GCM, tenant AAD, sha256) and atomically publishes only the encrypted file; the live DB/WAL never reaches a synced folder. `connector/server.mjs` is a 127.0.0.1 synthetic reference server bound to one tenant; `connector/snapshot-cli.mjs` is the operator command (no unauthenticated file API). Not implemented and explicitly reported: Windows service/ACL/installer, TLS provisioning, cloud OAuth transports, mobile push, email.
- Verification: `npm test` **745/745**, `npm run check` exit 0, `git diff --check` clean, `node --check` on the new modules. New tests cover blank-button naming, QR single-use/expiry/revoke/tenant, labs staff-only + review invalidation, follow-up independence/booking/legacy migration, lifecycle, questionnaire states, closing idempotence/refusal, and connector config/snapshot/tenant refusal. Not run in this pass: the two Playwright harnesses (`test/consultation-browser.mjs`, `test/browser-check.mjs`) and screenshot inspection — so the visual overhaul is **not** browser-verified, and no mobile/keyboard/200%-zoom evidence is claimed. Also not verified: real QR scan by a phone camera, Windows runtime/ACL, real background notifications, email delivery, any deployment.
- Known deliberate gaps: notification permission handling was left at the existing explicit-enable behaviour (no on-load prompt; no service-worker background delivery); email preference/verification UI was not added; copy trimming beyond the public patient/documents pages (staff catalogs in eight locales) is partial; map/distance was not added; the public demo page remains as an unlinked, noindex artifact.

## Hermes ingestion REACTIVATED after accepted review — 2026-11-16 02:08 (active, first scheduled tick pending)

- Authority: the independent reviewer accepted the repaired implementation with no remaining concrete defect (cycle deadline, process-group cleanup and the atomic document reservation, including failed-model-spent, hold), performed no activation, and authorized the builder to resume the existing approved bounded pharmacy job. Scope: job `fbfcc5d9ef02` only. No re-planning.
- Preflight (before acting): job `paused` (`paused_at 2026-11-16T01:29:19-05:00`), `enabled:false`; **zero** pharmacy cycle/collector/model processes; `aipharmagent-ingest.timer` disabled + inactive; fallback unit `AIPHARM_HERMES_CONVERT=off`, `MAX_PER_RUN=1`; installed wrapper byte-identical to `deploy/hermes/aipharmagent_cycle.sh` with job-scope gate `hermes` / budget 1; `.env` contains no Hermes/cycle override key (presence checked only, values not read). No runtime/test/deploy file changed after the accepted `npm test` **732/732** run (verified by mtime), so the accepted logic is exactly what was activated.
- Resume via the supported CLI: `hermes -p dkg-edge cron resume fbfcc5d9ef02` → `Resumed job ... Next run: 2026-11-16T06:00:00-05:00`. Current record: `enabled:true`, `state:scheduled`, `0 */6 * * *` (America/Toronto host time), `no_agent:true`, `deliver:local`, script `aipharmagent_cycle.sh`, `paused_at` cleared, next due computed by the scheduler. Read-only `cron list` shows `fbfcc5d9ef02 [active]` with that next run and mode `no-agent`; `cron status` shows the gateway ticker heartbeat fresh and 2 active jobs. The installed built-in `InProcessCronScheduler` re-reads `jobs.json` each tick (source: `cron/scheduler.py:_notify_provider_jobs_changed` docstring), so acceptance is not inferred from the heartbeat alone.
- Exactly one pharmacy schedule: job active on its original six-hour cron, timer disabled/inactive, fallback unit gate `off`. No gateway restart, no timer enable, no command to cosmetically clear the historical failed unit state, no manual full cycle, no publication, no model/graph smoke, no polling daemon.
- Bounded contract: one NEW document attempt per six-hour cycle (`MAX_PER_RUN=1`, atomic reservation across the four stage processes); at most 3 Hermes model invocations per document (first pass, one exact-quote correction, one connector retry) within 420 s and the remaining cycle; cycle self-deadline 50 min (hard cap 55 min) under the scheduler's 3600 s kill; curator review-queue separately bounded (540 s stage, 2×120 s per document) and not covered by the document cap. Rollback: pause `fbfcc5d9ef02`; timer stays disabled with the unit gate `off`, so ingestion defers.
- Verification recorded honestly: last full offline `npm test` **732/732** in `unshare -n`, focused deadline/budget suites **28/28**, `npm run check` exit 0, `git diff --check` clean (no runtime code changed during activation). **No local receipt exists after resumption yet**, so the first scheduled tick is not claimed complete and production is not claimed verified. Known failures remain: OCR-heavy originals, acquisition 403s, privacy screening refusals, checkpoint/source-coverage gaps, and the pre-existing curator `privacy-screening-failed` unresolved publication; none of these is clinical or human verification. The three private-WM smoke assets remain `draft-open`, SWM 404; legacy assets untouched; unrelated job/shared profile untouched; no destination-profile detail is recorded here.

## Hermes ingestion PAUSED for repairs (superseded: reactivated after review acceptance) — 2026-11-16

- Trigger: the final **operational** independent review rejected the activation. Two MUST findings: (1) the Hermes scheduler runs the job with `subprocess.run(timeout=_DEFAULT_SCRIPT_TIMEOUT=3600)` (no per-job/env/config override in the running gateway) and kills only the direct child, while `foundation-cycle.mjs` had no parent deadline and the inner stage caps summed past one hour — a kill could orphan `flock` holders/budget locks and leave partial receipts; (2) the budget preflight was not an atomic reservation: a source could be fetched and a fairness slot consumed before the cap was enforced, PL 67 could fetch a second original after the first document, and a reservation token was not provably single-use.
- **Pause first (before the 06:00 tick)**: inspected the sanitized job record and process table first (job scheduled for 06:00, no pharmacy cycle process running, timer already disabled), then `hermes -p dkg-edge cron pause fbfcc5d9ef02` → `enabled:false, state:paused, paused_at 2026-11-16T01:29:19-05:00`. The ingest timer stays disabled and the unit gate stays `off`; no shared profile, unrelated job or gateway change.
- **Cycle deadline / cleanup (`scripts/foundation-cycle.mjs`)**: self-enforced `AIPHARM_HERMES_CYCLE_DEADLINE_MS` (default 50 min, hard cap 55 min) strictly below the 3600 s scheduler kill; every stage runs with `min(stage cap, remaining)` and is deferred when <15 s remain; stages are spawned in their own process group and a deadline/SIGTERM sends SIGTERM (atomic writers can finish) then SIGKILL after 5 s, so flock, the stage and any bwrap/model descendant die together and the kernel releases the lock. SIGTERM/SIGINT interrupt the active group and return `interrupted` with exit 143/130; SIGKILL is explicitly **not** claimed to be cleanable, which is why the self-deadline has margin. `foundation-loop.mjs` clamps its inner stage caps to the remaining cycle and defers stages with no time left. `convertDocument` clamps every model pass and the connector retry to the remaining cycle and refuses to start below 20 s.
- **Document reservation (`scripts/hermes-budget.mjs`)**: one DOCUMENT slot per cycle, reserved atomically under the record lock **before** any read/fetch/extract/model call; `settleDocument` is single-use (a failed/timed-out model attempt keeps it spent, a reused record with 0 model calls may release it, no refunds after an attempt); `assertReservation` refuses a replayed token before model work. The budget lock now waits briefly on transient contention, never unlinks a lock whose recorded PID is alive, and only falls back to a 10-minute abandonment window when the owner is provably gone.
- **Caller ordering**: `collect.mjs` reserves before the fetch and before writing `state.attempts`; `vault.mjs` before the cursor move/source read; `extract-pl67.mjs` before every original fetch and extract (and before the second source once the slot is spent); `reclamacie-sources.mjs` before every fetch. Exhaustion therefore means zero fetch, zero intake and zero fairness/backoff change; an *attempted* conversion failure still backs off ~1 h.
- **Model vs document budget (exact)**: one document = at most 3 Hermes model invocations (first pass, one exact-quote correction pass, one connector-only retry) inside 420 s and the remaining cycle. Curator `review-queue` calls are separate and bounded by the 540 s review stage / 2×120 s per document; they are explicitly **not** covered by the document cap. The cycle deadline bounds everything together.
- Live scheduler evidence is limited: a fresh ticker heartbeat proves only that the ticker runs, not that a job is loaded or production-verified. Ownership was checked with read-only `cron list`/`cron status` plus the job record; the first real tick has never run. No production claim.
- Verification: `npm test` **732/732** inside `unshare -n` with loopback only, `npm run check` exit 0, `git diff --check` clean. New tests: four processes racing one document slot (exactly one reservation), one reservation cannot drive two ingestions, reused document releases its slot, live-owner lock is not stolen, PL 67 acquires zero sources when the slot is spent, a 2 s cycle deadline kills a stage **and its grandchild**, releases the flock and the next cycle completes, SIGTERM reports the interruption, and the conversion deadline blocks the second pass/connector retry. No live conversion, model call or graph write was made during the repairs.
- Not verified: the first scheduled tick, real backlog throughput, OCR-heavy originals, any publication. The earlier three-format smoke remains valid conversion/boundary evidence, not a four-stage deadline/budget proof. The four older `hermes-unvalidated-*` assets stay private and unreachable; the per-minute curator still fails on one pre-existing `privacy-screening-failed` unresolved publication (reported, not repaired). A fresh independent review is required before any re-enable.

## Hermes ingestion ACTIVATED on the pharmacy job after a bounded live smoke — 2026-11-16 (superseded: paused by the operational review, see above)

- Trigger: the fresh independent review passed the repaired boundary (real `bwrap` mount allowlist, real CLI/profile, connector auth resolution with no host token, 42/42 focused offline) but stated the code was not production-verified until a corrected live conversion. The owner then authorized one bounded live smoke and, if it passed, the planned option-B cutover. No re-planning, one builder, no commit/push, no gateway restart.
- **Mount/guard preflight**: gate `off`, job paused, timer active, no conversion process; `RUNTIME_ENTRIES` re-audited by metadata only — the only secret-name matches are the three shipped `cacert.pem` CA bundles, no `.dkg`/token/key/wallet/git/env/cache path inside the bound entries; unknown-token graph routes still 401; unit and versioned unit identical; `dkg.json` byte-identical to its pre-task backup; wrapper in sync.
- **Bounded live smoke (private WM only, no new domain, no backlog)**: one already-acquired permitted original per format through the real `dkg-edge` runtime + guard + shared boundary. PDF (existing private INESSS draft, sha256 `15e40c7e…`) converted in **57 s** → `hermes-unvalidated-c26fd3f405cae43c` (6 passages, 10 WM quads); HTML (existing OPQ draft, `efe0f49f…`) **119 s** → `hermes-unvalidated-c1c82b9a9066f24d` (8 / 12); synthetic Markdown **15 s** → `hermes-unvalidated-557c1f5902d2c2cc` (4 / 8). All three read back `status: draft-open`, `/wm/quads` 200 with non-empty structured data, `/swm/quads` **404**; nothing shared, finalized, VM/chain-published or human-verified. Reuse revalidated 6/8/4 passages in 32/33/26 ms with no model call and no new asset. A dedicated smoke cycle budget (`max: 2`) spent exactly 2 attempts.
- **Bounds corrected from measured failure**: the previous 150 s/300 s limits cut a real 5-page PDF and a press page off at exactly 150 s (the same PDF then converted in 57 s). Now 240 s per invocation / 420 s per document, still one document per cycle inside the 15-minute collect stage and the 2-hour unit cap. This is a bound change, not a loosened quote/privacy/sandbox gate.
- **Activation (option B)**: job `fbfcc5d9ef02` resumed through `hermes -p dkg-edge cron resume` on its original `0 */6 * * *` America/Toronto, `no_agent: true`, `deliver: local`, script `aipharmagent_cycle.sh`, next run `2026-11-16T06:00:00-05:00`; `cron list`/`cron status` show it active with a fresh ticker heartbeat, so the running scheduler sees it without a gateway restart. `aipharmagent-ingest.timer` was then disabled and stopped; it is the only unit changed. The wrapper is byte-identical to the versioned copy and now defaults the gate to `hermes` for the pharmacy job, while the un-scheduled unit keeps `off` — intentional (the fallback must fail closed), documented rather than presented as identical.
- **Rollback**: re-enable the timer, re-pause the job, keep the unit gate `off` (+ `daemon-reload` only if a unit file changed). No graph state needs reverting; smoke assets and queued sources are unaffected.
- **Unrelated job and shared profile**: untouched (same schedule, next run unchanged, no pause/move/restart, no profile created or moved). Separation remains **blocked** and is recorded only outside this repository; the destination name and that job's details are deliberately absent from pharmacy docs and this memory. `config.yaml` content is the verified pre-task state but byte-identity is unprovable because the pre-task copy was removed under the no-secret-backup rule.
- **Honest residual state**: the per-minute curator service still exits failed on one pre-existing unresolved publication (`privacy-screening-failed`; 226 rights-unresolved, 78 empty proposals, 18 needing attention). It predates this activation and is not caused by the smoke assets; reported, not silently repaired. The four older `hermes-unvalidated-*` assets remain private, unreachable and undiscarded. The task-owned `inbox/smoke-pdf-9e7d87e8…` draft is retained (its WM asset exists and must stay untouched).
- Verification: `npm test` **722/722** inside `unshare -n` with loopback only, `npm run check` exit 0, `git diff --check` clean. Not verified: the first real scheduled job tick (due 06:00 local), real backlog throughput, OCR-heavy originals, and any publication of a converted document (none was forced). A fresh independent final review of this integrated diff and activation is still required.

## Pharmacy display-name correction and neutral multi-pharmacy positioning — 2026-11-16 (deployed; naming only)

- Trigger: owner confirmation that the `pharmflo`/`default` tenant is **Familiprix Florence Le Inc.**, that “Pharmacie Danny Ho” is not a pharmacy name at all, and that AI PharmAgent is a neutral multi-pharmacy platform where Florence is only the **first integrated/participating pharmacy**. This is a concrete naming correction under the already-authorized release follow-through: one builder, no re-plan, no commit/push.
- Corrected label (exact): `Familiprix Florence Le Inc.` in `deploy/consultation/pharmacy-names.json`, the protected runtime snapshot `/var/lib/aipharmagent-collecte/staff-accounts.json` (`pharmacyName` of `pharmflo` → tenant `default` only) and the `pharmacies.name` row for id `default` in `/var/lib/aipharmagent-collecte/collecte-test.sqlite`. Account usernames, pharmacy ids, credential hashes, keys and sessions were not read, printed or changed. The other four imported tenant labels and all `connected` values are unchanged; `default` stays `connected=0, synthetic=0`, so patient routing and the real-patient gate are untouched. No reimport and no resync of other accounts ran.
- Importer: no code change was needed — `scripts/import-staff-accounts.mjs` already gives `--names` overrides precedence over the source pharmacy row, and the placeholder `default` name is skipped. The misleading label came from the override value, not from reading practitioner settings. A regression now asserts that a `--names` override replaces only the label while the tenant id stays the binding, that the other tenant keeps its source name, and that the active override pins the exact owner-confirmed `default` label.
- Product positioning: public copy no longer frames Florence as “the pharmacy behind the project”. `site/patient.html` and `site/patient-demo.html` label it “Première pharmacie participante” and say the platform is neutral with more pharmacies to come. “Votre pharmacien / la pharmacie de votre choix” wording in the main copy is unchanged, other tenants keep their own labels, and no directory, map, geolocation request or distance sorting was added. The owner's later “map + list based on distance” idea is recorded as **deferred** in `consultation.md`: it needs verified participation per pharmacy plus a user-consent/location-privacy design.
- Deployment: protected pre-change backup at `/root/.config/aipharmagent/collecte-20261116T-label-backup` (consistent `VACUUM INTO` DB snapshot, `staff-accounts.json`, `pharmacy-names.json`, the three public site files and a hash manifest). Public files copied to `/root/npm/data/aipharmagent.com` and byte-matched. One `aipharmagent-collecte.service` restart was required because the staff snapshot is loaded into memory at boot; it started clean. Rollback: restore the backup DB snapshot and account file, copy the previous public files back, restart the service. The repository tree and unit/env/nginx are otherwise unchanged.
- Verification: `npm test` **717/717** (current dirty tree, includes unrelated concurrent work), `npm run check` exit 0, `git diff --check` clean; live `https://aipharmagent.com/patient.html`, `/`, `/professionnel.html`, `/consultation/staff` and `/collecte/` returned 200 and the protected queue/backup routes 401; public bytes match the source. Not verified: the authenticated dashboard label after login (no credential was supplied or guessed), so the corrected runtime label is evidenced by the file/DB/health checks, not by a logged-in page. Test-count note: the earlier 2026-11-16 checkpoint recorded 706/706; this tree now carries additional unrelated test cases.

## Hermes ingestion CONTAINED: second review rejection fixed; per-invocation isolation and cycle budget — 2026-11-16

- Trigger: two independent reviews rejected the Hermes ingestion work (six findings, then four). The owner also corrected the shared-profile assumption: an unrelated enabled job shares the installed profile, so pharmacy settings are per-invocation only and that job must keep its pre-change graph/config/authority. Attempted separation of that job is **blocked** (see below); nothing on its side was edited, paused or restarted. No re-planning; the defects are fixed.
- **Containment held throughout**: `AIPHARM_HERMES_CONVERT=off` + `AIPHARM_HERMES_MAX_PER_RUN=1` in the live and versioned ingest unit (`daemon-reload`; backup `/root/.config/aipharmagent/aipharmagent-ingest.service.bak-pre-hermes-20261116`). No conversion process was running, so none was terminated. With the gate off the shared boundary **defers** new ingestion (typed `hermes-containment-deferred`, `hermes.deferred` in the report, status degraded) instead of silently restoring the old path.
- **Second-review fix 1 (profile loading, MUST)**: the prepared tree is now `<job>/.hermes/profiles/dkg-edge` and the child env pins `HERMES_HOME` to it. Installed source (`hermes_cli/main.py:501-521` → `profiles.resolve_profile_env` → `hermes_constants.get_default_hermes_root`) re-derives the same directory for `-p`, so no resolution path reaches the shared profile. The unsandboxed/`unsafe` mode is **removed** (only `hermes` enables the gate; unknown values defer) and a real CLI regression (no model, no network, no document) runs `hermes -p dkg-edge config path` / `config show` inside the sandbox and asserts the prepared file, values and secrets path — replacing the earlier `MIN-OK` probe as evidence.
- **Second-review fix 2 (budget, MUST)**: model work is bounded per **cycle**, not per process. New `scripts/hermes-budget.mjs` records `{cycleId, startedAt, max, attempts, spends}`; both launchers begin the cycle (unit: first `ExecStart=… hermes-budget.mjs --begin`; wrapper: `foundation-cycle.mjs` calls `beginCycle`), and every attempt spends under an exclusive lock with no refunds. Four independent stage processes can spend exactly one attempt; a fresh cycle resets the record; missing/corrupt/stale/contended records defer. Budget is one document per cycle inside the 15-minute collect stage and the 2-hour unit cap.
- **Second-review fix 3 (GET query, SHOULD)**: the readback route no longer forwards the query string. The upstream URI is rebuilt from the fixed path plus one canonical `?contextGraphId=aipharmagent`; `agentAddress`, `subGraphName`, repeated keys, unknown keys and encoded variants are refused before the daemon is contacted. The arbitrary SPARQL route is **removed** entirely, so no alternate view/sub-graph/agent lane (including pharmacy VM) is reachable with the node token; the record readback is all the contract needs.
- **Second-review fix 4 (plugin copy, SHOULD)**: the plugin tree is scanned for symlinks before and after copying with `dereference:false`; a symlinked file, nested directory or the plugin directory itself refuses with `profile-plugin-symlink` before any traversal, and the destination is re-scanned. Plugin drift still refuses (`profile-plugin-contract-mismatch`).
- **Third-review fix (MUST, mount exposure)**: the sandbox no longer binds `/root/agent-blackbox` wholesale (it contains the runtime's own daemon home with `auth.token`, `wallets.key`, `agent-key.bin`, plus `.git`, env files, tests and caches). The install root is now an **empty tmpfs** with only a frozen `RUNTIME_ENTRIES` allowlist bound in (venv + the Python packages/modules the runtime imports), and `/root/.local` is no longer mounted at all. The sanitized `dkg.json` pins `dkg_home` to a job-owned empty directory and the child env sets `DKG_HOME` to it, so the plugin's token lookup has no host path to fall back to. Proven by: a real `bwrap` absence check for those install-tree secrets plus `.git`, tests and `node_modules`, a mount-table assertion (root is a tmpfs; one bind per allowlisted entry, none of the install root), a real-runtime import + `DKGMemoryProvider` load from the sanitized profile, and a plugin auth-resolution test that (with `DKG_API_TOKEN` unset) returns `None` and then reads back only a synthetic token written into the job-owned `dkg_home` — no host token is read or printed.
- **Third-review fix (SHOULD, containment state)**: a contained gate no longer behaves like a source failure. `collect` returns before fetching: no `state.attempts`, no failure/backoff entry, no fairness slot, no draft, while the report keeps `hermes.deferred`, a `hermes-containment-deferred` entry and `degraded`. An exhausted cycle budget is handled the same way (`hermes-conversion-budget`, no state change, remaining sources untouched), and the vault, PL 67 and Réclamacie callers return `deferred` before reading or acquiring anything when the gate is off. An *attempted* conversion failure still backs the source off ~1 h.
- Verification: `npm test` **722/722** inside `unshare -n` with loopback only, `npm run check` exit 0, `git diff --check` clean. No model call, graph read/write, live smoke or activation.
- **Prior fixes retained**: guard-constructed create/write bodies with forced `alsoShareSwm:false`/`finalize:false` and pinned subject/predicates, complete v2 record validation with exact one-to-one passages and revalidating reuse, minimal `/etc` allowlist with an empty `/root`, one shared ingestion boundary for collect/vault/PL67/Réclamacie, and the contained `deploy/aipharmagent-ingest.service` (byte-identical to live).
- **Profile state and its verification limit**: `dkg.json` is byte-identical to its pre-task backup; the plugin file is back to its original 141572 bytes with no `sync_turns` marker. `config.yaml` content was verified to be the pre-task non-pharmacy-pinned state (`agent-context`, publish enabled, admin enabled) but **byte-identity cannot be proven**: its pre-task copy was deleted under the no-secret-backup rule. The unrelated enabled job keeps its graph/authority/mirror because no global pharmacy setting is applied.
- **Blocked separation**: moving the unrelated job to its own profile was assessed against the owner's "only if semantics are preserved" condition. It is blocked: its MCP OAuth token store and profile secrets cannot be copied or shared by symlink, its session/memory state is interleaved with pharmacy data (copying it would be a cross-project data copy, not copying it silently resets its history), and "no missed or duplicate run" cannot be verified without executing its real work. Nothing was created, moved or restarted; the assessment is kept outside this repository (`/root/.config/hermes-profile-migration/`, mode 0600) for independent review, and this repository deliberately does not record the destination name or the job's details.

- Remaining: fresh independent review before any activation; activation is option B (enable job + disable timer in one change). Four legacy `hermes-unvalidated-*` assets from the first pass fail the new contract and stay unreachable, not discarded. The stale gateway process running the pre-change profile in memory is not restarted here; no conversion run depends on it.

## Consultation dashboard, imported Réclamacie staff logins and encrypted local backups — 2026-11-16 (deployed, live-smoke verified; no real-patient enablement)

- Task/authority: the owner authorized implementation and a pharmacy-only deployment, reuse of the existing Réclamacie logins (not patient data or sessions), the vaccination-page dashboard pattern, removal of mock naming, settings (theme/notifications/local backups) and professional copy. No commit/push was authorized. Work stayed in `/root/aipharmagent-cg` on the existing dirty tree; unrelated Hermes/collector/site work was preserved.
- Auth import (snapshot, not SSO): `scripts/import-staff-accounts.mjs` copies the source `clinical-auth` SQLite files to a private temp dir, reads only `accounts` and `pharmacies`, and writes a protected account file. Source files were hashed before/after and were unchanged; the source session table, patient tables, gateway secret and tokens were not read or copied. Five accounts were imported (`pharmflo`→`default`, `pharmhochelaga`, `pharmlacordaire`, `pharmle`, `pharmta`), each bound to its own pharmacy. The source-auth row for `default` is literally named `default`; the previously deployed “Pharmacie Danny Ho” display label had been **derived** from that tenant's own vaccination settings (`pharmacist_name = Danny Ho`, licence `213605`) via `deploy/consultation/pharmacy-names.json`, not an exact source-auth pharmacy name. The public site historically names “Familiprix Florence Le Inc.” as the project pharmacy; the owner confirmed on 2026-11-16 that this is the correct `pharmflo`/`default` display name and that the earlier “Pharmacie Danny Ho” label (derived from the tenant's `pharmacist_name` setting) was wrong. The label was corrected in the importer override, the runtime account snapshot and the SQLite tenant row. The other four display names are the source pharmacy names. No hash or plaintext appears in this file, the repo, logs or the browser.
- Password format: source `clinical-auth/auth-db.js` uses scrypt N=32768, r=8, p=1, 16-byte salt, 32-byte key, `maxmem` 64 MiB. `clinical/consultation/staff-accounts.mjs` pins exactly those parameters; a default-parameter scrypt hash is refused. Unknown usernames pay the same scrypt cost. Login keeps the existing origin/CSRF/rate-limit/8-hour signed-cookie/revocation behaviour, lowercases usernames, and takes the pharmacy only from the verified file mapping. Hashes are stored at `/var/lib/aipharmagent-collecte/staff-accounts.json` (0640 `root:aipharmagent-collecte`); the unit reads that path. The source has **no disabled-account column**, so all five imported accounts are active; a Réclamacie password change requires re-running the import and restarting the collecte service. This is a one-way snapshot, not continuous synchronization, and no SSO bridge was created. Login throttling remains the existing per-client-IP bucket (10/min), not the source's per-account+address lockout; Cloudflare client-IP attribution through the proxy remains unresolved.
- Tenant safety: real pharmacy rows are additive with `connected=0, synthetic=0`, so the patient picker cannot route a consultation to them while real-patient use is unauthorized. The three seeded synthetic tenants stay separate and `connected=1`; they were renamed to neutral “Environnement de validation — 1/2/3” labels (no case moved or deleted). Existing synthetic data counts were unchanged after deployment: 3 consultations (all `interviewing`, unbound), 1 patient account, 3 messages, 0 notes/notifications/blocks; zero cases reference a real tenant.
- Dashboard: `clinical/public/consultation/staff.html/js/css` was rebuilt on the vaccination-page pattern — sticky top bar with pharmacy name, language, sync status, notification badge, settings and sign-out; Montreal-day date navigation; a 30-minute window grid with state chips and move/withdraw actions; a waiting-list button/panel for `submitted` cases (no confirmed callback time); booked cases in the calendar; completed and follow-up-flagged cases in separate tabs; and a right-hand case editor (private layer, answers, unverified summary, transcript, notes, completion, follow-up). Queue payloads still contain no private value, answer text or transcript. Follow-up is visible but has no new booking path in this version; that ambiguity is stated rather than invented away.
- Settings: theme (`system`/`light`/`dark`, CSS variables + `prefers-color-scheme`, per-browser storage with blocked-storage fallback), notifications (permission requested only from the explicit button, disabled preference respected, page-open-only limit stated), encrypted local backups, account/password guidance. No remote destination, push service, worker or VAPID key was added.
- Backups: AES-256-GCM envelope (`format`, `version`, `pharmacyId`, `iv`, `tag`, ciphertext) with the tenant id as authenticated additional data. The 32-byte key lives only in `/etc/aipharmagent-collecte/env` (`AIPHARM_CONSULTATION_BACKUP_KEY`, 0640); it was not copied into this repo, the database, the webroot, the download or the backup directory. Without a key the routes answer `backup-unavailable` and the UI says so. The export contains only that pharmacy's consultations/messages/notes/notifications/blocks — no patient accounts, sessions, password hashes, API secrets or other tenants. Restore first previews counts without writing, then requires session + origin + CSRF + `confirm: true` + matching tenant id, validates every row and bounded counts, refuses tampered/wrong-key/wrong-tenant/malformed/oversize payloads, writes an encrypted pre-restore snapshot (0600) and replaces the scope in one transaction; no automatic pruning was added.
- Deployment: same collecte unit/state dir. The unit now sets `AIPHARM_CONSULTATION_STAFF_FILE` and `AIPHARM_CONSULTATION_BACKUP_DIR`; `systemctl daemon-reload` and one `aipharmagent-collecte.service` restart. Nginx gained only the longer-prefix `location /consultation/api/staff/backup/` (`client_max_body_size 6m`); `nginx -t` passed and `npm-app-1` reloaded. Only `clinical/` runtime files and three public site HTML files were copied. Pre-change backup: `/root/.config/aipharmagent/collecte-20261116T044824Z` (previous runtime tree, consistent `VACUUM INTO` SQLite snapshot, previous unit/env/nginx/site files, regenerated manifest). Rollback dry run exited 0 and preserves the state directory (imported accounts + backup snapshots); a rollback for credential withdrawal must also remove `/var/lib/aipharmagent-collecte/staff-accounts.json` and the env key manually, because the guarded rollback deliberately leaves clinical state intact. No other service, timer, graph, provider or Réclamacie component was changed.
- Verification: `npm test` **706/706**, `npm run check` exit 0, `git diff --check` clean; consultation browser harness **294 checks, 0 failed** (1440/768/390/320, all eight locales, light/dark screenshots, a Tokyo-timezone device creating a Montreal 10:00 window); site harness **failures: []** (one earlier full run hit unrelated Hermes parallel-test flakes; the Hermes file passed alone and the next full run was clean, so this is recorded as a flaky unrelated suite, not a pass credited to this change). Live HTTPS: `/`, `/patient.html`, `/professionnel.html`, `/consultation/staff`, `/consultation/api/status`, `/collecte/`, `/writer`, `/status`, `/health` all 200; patient page has no duplicate `?lang=` links; wrong credentials 401, unauthenticated queue/backup 401, bad origin 403; served staff assets byte-match source. **Not verified:** acceptance of an actual imported password (no authorized credential was supplied; no guessing/brute force), an authenticated live backup/restore, assistant configuration or mailer operation. Those are verification limits, not readiness claims.
- Still open: real-patient enablement, Loi 25/clinical gates, assistant provider/spend cap, mailer, qualified review of the six draft translations, a defined follow-up booking path, an operational policy for backup-key custody/recovery (the key is intentionally not in the backup), and a decision on displacing the existing Cloudflare-injected beacon that CSP blocks. Clinical correctness is not established by this work.

## Foundation ingestion through the Hermes dkg-edge runtime — 2026-11-16 (superseded: enabled then CONTAINED after review rejection; see the section above)

- Task: the owner rejected the endpoint-only conclusion, declared the existing Hermes `dkg-edge` profile pharmacy-only and directed that productive foundation ingestion go through that runtime and its own DKG connector. Done in place: no second profile, no resume of the paused Hermes job `fbfcc5d9ef02`, no VM/chain write, no new source domain, no credential copied or printed.
- Flow actually executed now: `fetch (unchanged) → raw/text PHI screen → Hermes dkg-edge one-shot (scripts/hermes-convert.mjs) → agent writes a private aipharmagent WM asset with its connector → exact passage validation + connector readback → intake (unchanged draft/receipt/checkpoint) → review-queue → rights → publish-eligible → promote-approved`. `scripts/publish-eligible.mjs` is still the only sharing path; unconverted material never reaches intake.
- Corrected runtime facts from installed source, not assumptions: memory-provider tools are injected only when a `memory` toolset is enabled (`agent/memory_manager.py:82-97`), so `-t file,memory` keeps `dkg_knowledge_asset_*` **and has no shell** — the earlier "cannot be removed by tool restriction" note was wrong in the other direction. `hermes -z` still auto-approves tools, still loads `memory.provider: dkg`, and the daemon's `persist-turn` route still hardcodes `agent-context`.
- Enforcement is executable, not prompted: `scripts/hermes-guard.mjs` is a loopback guard holding the real token and pinning one graph (`aipharmagent`), one asset name per run (`hermes-unvalidated-<hash16>`), create/write/readback plus read-only SPARQL only; share/finalize/publish/import/admin/turn-mirror/other-graphs/other-names are refused before the daemon is contacted. The child gets an ephemeral bearer and runs under `bwrap` where `/root` is an empty directory (no `/root/.dkg`, no project `.env`, no other projects). Prompt injection cannot widen that surface. Remaining trusted runtime: the agent is root inside the sandbox and can read the mounted Hermes install/HERMES_HOME.
- (Superseded by the reverted profile edits; kept as history.) Profile changes at that time: `dkg.json` graph pinned to the pharmacy graph, publish/admin disabled, `sync_turns: false`, profile-local plugin patch, an unrelated OAuth MCP server disabled and the profile's cross-project offline cache moved aside. All of these were later reverted; pharmacy settings now live only in the per-run sanitized profile.
- Enablement: `Environment=AIPHARM_HERMES_CONVERT=hermes` and `AIPHARM_HERMES_MAX_PER_RUN=1` added to `/etc/systemd/system/aipharmagent-ingest.service` + `daemon-reload` (backup at `/root/.config/aipharmagent/aipharmagent-ingest.service.bak-pre-hermes-20261116`). One canonical collection schedule is still `aipharmagent-ingest.timer` (6 h); `fbfcc5d9ef02` stays paused. Rollback is setting the variable to `off` and reloading.
- Model work is bounded: 300 s per invocation, 600 s per document, 1 converted document per run (remaining due documents stay queued), 256 KiB of page-text JSON, 64 KiB output cap, process-group kill, job dir removed in `finally`, one quote-correction pass and one connector-only retry.
- Live evidence (sanitized, private WM only, no share/publish/VM): PDF INESSS guide → `hermes-unvalidated-8ce0921d5b375725`, 13 quads / 8 excerpts / 6 accepted passages, 157 s; HTML OPQ press page → `hermes-unvalidated-ea7b999a21b9d8b6`, 10 / 7 / 7, 102 s; synthetic Markdown → `hermes-unvalidated-abc30a08c3b5bba5`, 7 / 4 / 4, 14 s; a second 2-page INESSS PDF → `hermes-unvalidated-cc8bdc00931eac70`, 11 / 7 / 7, 187 s. Each asset reads back under `contextGraphId=aipharmagent` with `status: wm-sealed` and `/swm/quads` returns 404. A repeat run over a stored source returned `reused: true` in 54 ms with no model call (readback-first idempotence keyed to source hash + prompt version) — needed because a re-run before that check made the model loop on the `alreadyExists` create result until the timeout. The wired `collect.mjs` path then ran in a minimal unit-like environment on one configured direct source: `hermes.converted: 1`, `ingested: 1`, `status: completed`. Guard refusals were only the provider's own `memory` assertion attempt.
- Honest limits: conversion quality is not proven superior (same poppler/tesseract text binds the quotes; pymupdf/marker-pdf are still absent); documents over 256 KiB of page text are refused rather than chunked; OCR-dependent originals still hit the unchanged 10-page `intake` cap; the model occasionally skips the connector call or paraphrases a quote, which costs the bounded retries or the document (fail-closed, reported as `hermes-convert-failed` with 1 h backoff). No human or clinical verification is implied by any of it.
- Verification: `npm test` **682/682** inside `unshare -n` with loopback only (12 new cases across `test/hermes-guard.test.mjs` and `test/hermes-convert.test.mjs`), `npm run check` exit 0, `git diff --check` clean. New regressions cover cross-graph/asset-name creep, share/publish/import/turn-mirror/admin refusal without upstream contact, encoded paths, exact-quote and repeated-slice rejection, stale hash/media type, forbidden result claims, timeout and job-dir cleanup, missing token/sandbox/document-size, the collector's convert-before-intake order and its fail-closed refusal, and the bounded connector retry.
- Not verified: a scheduled timer tick under the new unit environment, real-backlog throughput, OCR-heavy French PDFs, hostile document text beyond the offline regressions, and any publication of a Hermes-converted document (nothing was forced through the publisher).
- Cross-project conflict, not touched here: the installed profile also holds an unrelated enabled job. Because the pharmacy profile edits were later reverted, that job keeps its pre-change behaviour; per-invocation isolation (section above) is the mechanism. A separation attempt is blocked, and `fbfcc5d9ef02` remains paused.
- (Superseded.) Residual from that pass: the profile's long-running gateway process keeps the pre-change profile in memory and may still flush turn mirrors it queued earlier into shared chat memory; it was not restarted (not a pharmacy-only component). Later conversion runs do not depend on it: each uses its own sanitized profile and the guard refuses the turn-mirror route. The profile's local operational log may contain document excerpts; it is outside the repository and no transcript was copied anywhere.
- (Superseded; see the containment section above for the current state, the cycle budget and the review-gated activation.)

## Hermes profile conversion is real; the profile's DKG authority is the actual blocker — 2026-11-16 (docs only; no code, no enablement)

- Task: the owner rejected the previous endpoint-only conclusion and directed foundation document conversion to run through the installed Hermes `dkg-edge` profile. Re-audited the **runtime**, not just the daemon import route. Result: the previous conclusion was too broad and is corrected in [hermes-connector-ingestion.md](hermes-connector-ingestion.md); the migration still cannot be enabled, but for a different and narrower reason. No commit, deployment, service restart, unit/timer/nginx/job/profile edit, scheduler change, live acquisition, model call, graph read or write, publication, token copy, or repo cleanup.
- Correction: Hermes `v0.18.2` (`/root/agent-blackbox`, profile `/root/.hermes/profiles/dkg-edge`) **does** read and convert documents. Profile skill `productivity/ocr-and-documents` plus `file`/`terminal`/`code_execution` toolsets reach `pdftotext`, `pdfinfo`, `pdftoppm` and `tesseract` (all on `PATH`); `dkg-knowledge-ingestion` supplies the ingestion loop and its own verification rules. Not superior, though: pymupdf is absent from the Hermes venv (`ModuleNotFoundError: fitz`) and marker-pdf is not installed, so its PDF path is the same poppler/tesseract `scripts/intake.mjs` already runs. The earlier "premise is false" applied only to the daemon's `wm/import-file` route, which still advertises `text/markdown` only.
- Real blocker, from installed source: `hermes -p dkg-edge -z` (`hermes_cli/oneshot.py`) builds the agent **without** `skip_memory`, so `memory.provider: dkg` loads (`agent/agent_init.py:1398`). The provider registers its entire `dkg_knowledge_asset_*` tool table unconditionally (`agent/memory_manager.py:412`); `-t/--toolsets` filters built-in toolsets only, so the connector cannot be removed by tool restriction. Every completed turn then mirrors the prompt and reply (2000 characters each) through `POST /api/hermes-channel/persist-turn` into the hardcoded `agent-context` / `chat-turns` Working Memory assertion (`run_agent.py:3457` → `plugins/dkg/__init__.py:1335` → `client.py:896` → daemon `memory-tool-context.js:89`). That integration is **enabled** in `~/.dkg/config.json` (`localAgentIntegrations.hermes.enabled: true`), so the write is live.
- Authority, also from source: `dkg.json` sets `memory_mode: provider` and `allow_direct_publish: true`, so the chain-publish tool is registered; the client's token resolves from `<dkg_home>/auth.token` with the profile's `/root/.dkg` beating `$DKG_HOME` (`client.py:268-305`), so environment scrubbing does not remove it; one-shot auto-approves tools (`HERMES_YOLO_MODE=1`). An agent reading untrusted document text therefore holds graph-write and publish authority, and the "must not obey document requests to use other tools/scopes" property is unenforceable.
- Switches checked and absent: `--ignore-rules`/`HERMES_IGNORE_RULES` sets `skip_memory` only for `HermesCLI` and the TUI gateway, never for `oneshot`; `--safe-mode`/`HERMES_SAFE_MODE=1` skips plugin discovery but `load_memory_provider()` scans the profile's `plugins/` directory directly, so the provider still loads; `--ignore-user-config` is not read by one-shot's `load_config()`; `HERMES_CONFIG` is unused; `DKG_HOME` loses to the profile's `dkg_home`. The only memory-free non-interactive paths (`cron/scheduler.py:3197`, `batch_runner.py:345`) skip the provider and therefore lose the DKG tools too, and cron needs a scheduled-job change.
- Consequence: connector tools and the `agent-context` turn mirror are the same feature on this host. No adapter and no invocation were added — either variant would grant the profile write authority over scraped content, or would silently drop the connector half of the requirement while claiming it. The foundation flow is unchanged: `vault → extract-pl67 → reclamacie-sources → foundation-loop → discovery-feedback → collect → review-queue → prepare-review → resolve-source-reuse → publish-eligible → promote-approved`, with `scripts/dkg.mjs` pinned to `aipharmagent` and the publisher as the only share path.
- Unblocking options, all owner decisions: (1) a dedicated ingestion profile with no `memory.provider`, direct publish disabled and an `aipharmagent`-scoped token (then the ~150-line gated adapter, contract already specified in the connector doc, becomes possible); (2) an upstream Hermes change making `-z` honour `--ignore-rules`/`HERMES_IGNORE_RULES` or adding `--no-memory`; (3) accepting the mirror and the profile's write authority, which is a publication-policy change, not a code change.
- Verification: documentation only, no tracked code touched; `npm run check` exit 0, `git diff --check` clean, and `npm test` **669/669** inside `unshare -n` with only loopback up (outbound DNS/fetch unavailable, so the suite is proven offline). No test was added because no runtime path was safe to add. Untested by design: any agent turn, conversion fidelity, the mirror write, and any `aipharmagent` import acceptance.

## Hermes connector document import audited and migration blocked — 2026-11-16 (no code change, no enablement; superseded on the conversion point by the section above)

- Task: the owner asked for foundation document ingestion/extraction to use the installed DKG Hermes edge connector because it was believed superior to the current OCR PDF conversion. This pass verified that claim against the installed profile, adapter source and the live daemon before changing anything. Result: **the premise was false for the daemon import route only, and no transport was swapped**; no file was edited except these docs. (The conversion-capability half of that statement is corrected in the section above; the route findings below still hold.)
- What the connector actually is: `@origintrail-official/dkg-adapter-hermes` 10.0.23 calling the daemon's `POST /api/knowledge-assets/{name}/wm/import-file` (multipart, synchronous). Phase 1 is the daemon's MarkItDown 0.1.5 binary; Phase 2 is a deterministic Markdown→RDF mapper (YAML frontmatter, wikilinks, hashtags, headings). The connector ships no extractor of its own, and `wmImportPipeline: true` in config is an adapter capability flag, not proof of an installed converter.
- Installed reality: `markitdown` is not on `PATH`, the package's bundled `bin/` directory is empty, and the daemon's own served `/.well-known/skill.md` reports **Available extraction pipelines: text/markdown**. Every PDF/HTML/DOCX/EPUB upload therefore stores a blob, creates a Knowledge Asset with zero data triples, and returns HTTP success with `extraction.status: "skipped"` plus a `skipReason`. That is the exact "attachment imports can silently be empty" pitfall the profile's own `dkg-knowledge-ingestion` skill warns about; its prescribed recovery is to re-extract with `pdftotext -layout` yourself.
- Not a superior extractor either: MarkItDown has no OCR (`execFile(bin, [filePath])`, stdout only, no rasterisation), while `scripts/intake.mjs` already runs `pdftotext` plus `pdftoppm` + `tesseract -l fra+eng` for pages without a text layer (10-page cap). Its own skill states the user policy that clinical conversions must be verified against the original, which the connector cannot do.
- Other requirement gaps, established from the route and handler source: no local privacy hook before the bytes are persisted into the shared node content store and the WM write happens inside the same call; identity on the wire is keccak256 while our gates bind sha256; no exact quote→page binding to our stored original, no rights/eligibility/accounting, no receipt/version/quarantine contract; the adapter client additionally refuses any path outside `DKG_HERMES_IMPORT_ROOTS` (unset), so the adapter path needs a profile change before it accepts a file at all. The profile's preferred ingestion flow is `dkg_knowledge_asset_create(..., also_share_swm=true)`, which shares in one call and would bypass the publisher.
- Not done, deliberately: no adapter, no gated-off dead code, no profile/env/unit/timer/job change, no MarkItDown installation, no upload, no graph call or write, no model call, no token copied or printed. Enabling this would be an owner decision because it changes the shared DKG node other projects use and puts a second copy of every source document in that node's content store.
- Verification: read-only inspection of the profile (`dkg.json`, `config.yaml`, `dkg-node` and `dkg-knowledge-ingestion` skills, `plugins/dkg`), the installed adapter/daemon source, converter on-disk presence, `~/.dkg/config.json` keys and the `hermes` capability block, and two read-only daemon HTTP responses (`/.well-known/skill.md`, `/api/status`). `npm run check` exit 0 and `git diff --check` clean; `npm test` was not rerun because no tracked code changed and there is no test to add for a transport that was not built (the last full offline suite is **663/663** from the pass above).
- Untested boundaries: whether an `aipharmagent` upload would be accepted once a converter exists (no upload attempted), real MarkItDown fidelity on the configured French clinical PDFs, and any live extraction-status transition. Exact contract, gate-by-gate verdict and the three operator actions that would reopen the decision are in [hermes-connector-ingestion.md](hermes-connector-ingestion.md).
- Flow unchanged, for the record: `vault → extract-pl67 → reclamacie-sources → foundation-loop → discovery-feedback → collect → review-queue → prepare-review → resolve-source-reuse → publish-eligible → promote-approved`, with `intake`/`pdftotext`/`tesseract` local extraction and the existing publisher as the only sharing path. No working-tree live effect from this pass.

## Patient consultation corrections: language, staged form, guest print, pharmacist workspace — 2026-11-15 (historical local checkpoint; **superseded by the deployed 2026-11-16 section above**)

- Trigger: owner-authorised correction after the first consultation run named three concrete defects — the public `?lang=` links were defeated by a stale stored browser locale, the form itself never changed language or persisted it, and the professional page pointed at a Réclamacie login instead of the local pharmacist workspace. Simplicity and mobile use of the patient form were also called out. Specification: the corrective brief appended to `.opencode/plans/ai-pharmagent-consultation.md`; it supersedes conflicting P1–P3 UI/language assumptions and adds no P5/P6 scope.
- Language contract implemented: `clinical/public/consultation/patient.js` resolves the locale as valid `?lang=` → stored preference → account locale → French, writes an explicit selector change to `localStorage` and `history.replaceState` (so a refresh cannot revert it), never negotiates from the browser locale and survives blocked storage. Visiting an editable draft with no explicit visit preference adopts the saved locale; an explicit one is persisted before the next question is presented. `POST /api/consultations/:id/save` now accepts an optional `locale` and writes answers + locale in **one** revision-bound update (`store.updateDraftConsultation` `COALESCE`), with the same ownership, revision and editable checks. An omitted-locale caller keeps the legacy binding hash and replay behaviour; a locale-bound replay with the same operation/payload is idempotent, a changed locale or payload is `operation-conflict`. `print/:id?lang=` localises fixed labels only and never mutates.
- Turn/locale race: a locale-bound save during an in-flight assistant turn is refused with the existing `turn-in-progress` (409, retryable) and the client retries; if a locale change ever slipped past that guard the turn's write replaces the reply with the static question in the saved locale, so no old-language text is appended. Historical messages, `transcript_flags` (`complete`/`redFlags`/`requestedHuman`) and turn counts are untouched by a language change.
- Pending static question: `/consultation/definition.js` now also serves `staticOrder`, `turnCap`, `opening` and `closing`, so the page renders the unanswered static question in the selected language from the same deterministic position, without a turn or provider call. Historical entries keep their stored text and a `lang` attribute (plus an “original language” title when they differ), so model prose is never presented as translated.
- Patient form rewritten as three stages (reason + `forSelf`; grouped details with a collapsed advanced group; review + delivery), with the `other` disclosure question last before review. The live draft object is the only render source, so a relabel, autosave or re-render cannot rebuild a control from stale server answers. Saves are serialised with an immutable snapshot (consultation id, base revision, operation id, both layers, locale), bounded retry (3 attempts), stale-case response guarding, explicit revision-conflict handling with a confirmed reload, and navigation/submit/assistant-turn flush. Double submit is guarded before the first await.
- Guest path: reason-first preparation in memory only (no clinical API write, no private identifying field), review, and a local print/PDF built by the **same** renderer as the server document (`clinical/consultation/print-document.mjs`, served at `/consultation/print-document.js`). Optional sign-in at review transfers the prepared public answers once into a new owned draft on the same revision-bound save, keeping the guest language and landing on review; the private layer is still collected there. Known gap, stated in the UI: accountless **connected** submission and Réclamacie identity reuse are not implemented.
- Professional entry: `site/professionnel.html` now opens the same-origin `/consultation/staff` workspace (no request to reclamacie.com, no credential prompt) and keeps the evidence/contribution/inventory sections. The staff page is grouped into Consultations / Calendar / Case / Resources with an in-page nav, local tools first and Réclamacie/OPQ/INESSS as explicitly non-integrated external links; the username label is no longer “email”. Unsent completion notes survive a language switch and the 20-second case refresh.
- Mobile/accessibility: 16 px controls, ≥44 px primary targets, single column, no fixed widths, progress rail with `aria-current`, focus moved to the stage heading on navigation and restored after a language switch, field errors linked by `aria-describedby`, hidden stages absent from the DOM, print area hidden until used.
- Verification run in this tree, exact: `npm test` **669/669**; `npm run check` exit 0; `git diff --check` clean; `test/consultation-browser.mjs` **267 checks, 0 failed** (Chromium 1228 at 1440/768/390/320 px, all eight locales at 320 px, screenshots inspected in `/tmp/opencode/consultation-*.png`); `test/browser-check.mjs` **166 checks, 0 failed**. Six new cases in the consultation files cover all eight locale saves, idempotent replay, locale/payload conflicts, invalid/stale/foreign/immutable refusals, the turn race, print `?lang=` and the static-position parity (the remaining delta up to 669 is unrelated concurrent work in the same tree).
- At that checkpoint: no commit, push, deployment, service restart, nginx/unit/timer change or production edit; the live site then served the previous build. `print-document.mjs` was subsequently shipped in the 2026-11-16 deployment. Six locales remain machine drafts needing qualified translation review; no real pharmacy, patient data, Loi 25 certification or clinical readiness claim changes.
- Completion-audit fixes after the first local run: the saved-locale flag no longer leaks across cases (a failed save could block navigation on the next case); returning from the sign-in panel keeps the prepared guest review and its stage; the guest print date is localized and its stale preview is discarded on a language change; a draft's manual PDF is dated from its last saved update instead of blank; the staff grouped nav now really switches groups with a back-to-queue action (a narrow viewport previously had no way back); the duplicate `other` question legend is gone; the professional page leads with the workspace and a grouped capability overview instead of the source inventory; and `?view=signin` gives the public patient page a real, non-sensitive secondary entry. New browser checks cover the real public links, two-draft isolation, staff locale separation, both unsent staff fields, the unread badge, staff move/cancel, keyboard stage navigation and full-page 320 px screenshots.
- Second completion audit (2026-11-15, same historical local tree; superseded by the 2026-11-16 deployment): the professional-entry question was re-checked against the real Réclamacie professional front end, code only and read-only (`outils/collecte-clinique/index.html`, `app.js` `renderSessionTabs`/`completedSessions`/`switchSession`, and `outils/suivis-cliniques/index.html`). That view's actual interactions are session identity (reference, date, type), a per-session status, saving the current session before switching, per-session notes and a documented finish. The local module already carries the legitimate equivalents (queue by state, 30-minute calendar, case with private/answers/unverified summary/transcript, notes, completion + follow-up), but concrete defects remained: queue rows were indistinguishable UUID prefixes, opening any case cleared every unread row, unsent note text followed the pharmacist into the next patient's folder, a slow case or note response could overwrite the case then on screen, and completion left the heading and the recorded note stale. Fixed in `clinical/public/consultation/staff.js` (row identity = state + submission time + patient language, the only non-private session identity the queue payload carries by design; per-case in-memory note/completion drafts restored on return; case and note response guards; per-case notification acknowledgement; completion re-reads the case; localized staff page title; blocked-storage-safe preference), `clinical/consultation/{store,service,http}.mjs` (the existing `/api/staff/notifications/read` accepts an optional `consultationId`, and a bodyless call keeps the previous bulk behaviour) and one CSS wrapping rule. No private value, answer text or transcript entered the queue payload (the exact-key assertion in `test/consultation.test.mjs` still passes), no Réclamacie credential, session, SSO, billing or vaccination code/data was read or added, and Réclamacie stays a labelled external link. Verification: `npm test` **670/670**, `npm run check` exit 0, `git diff --check` clean, `test/consultation-browser.mjs` **285 checks, 0 failed**, `test/browser-check.mjs` **166 checks, 0 failed**. New browser checks cover the readable queue row, per-case unread badge, per-case draft isolation and restore, a discarded late case response, a discarded late note response, completion refreshing heading and note list, the localized staff title, blocked-storage staff boot and a 390 px queue screenshot. Still not committed, pushed, deployed, restarted or clinically validated.
- Next actions: deploy the corrected tree with the new file and re-run the two browser harnesses against the live build; decide the Réclamacie identity/connected-guest gap with the owner (it needs a server-side identity integration, not a cross-site cookie trick); qualify a pharmacist review of the six draft translations; then P5 (live provider, spend cap) only if separately authorised.

## Foundation ingest verified; a transient extraction outage no longer wedges drafts — 2026-11-16 (uncommitted; no commit/push/restart/deploy)

- Scope/base: single builder on `main` at `8eb3101` plus the pre-existing uncommitted Hermes/privacy/backend/site/collecte work, all preserved untouched. No commit, push, deployment, service restart, unit/timer/nginx edit, scheduler change, live acquisition, graph read/write, publication or deliberate model call; the installed timers were left enabled/active as found. Evidence came from unit metadata, journals, private reports and attempt receipts, read-only.
- Flow actually executed (last trigger 2026-11-15T23:52:55Z, service exit 1): four independent `ExecStart` stages — `vault.mjs --limit=10` (exit 0), `extract-pl67.mjs` (0), `reclamacie-sources.mjs --stage --limit=9` (exit 1: 6 pre-write privacy refusals, 3 over the 8 MiB cap, all expected; the `-` prefix keeps the unit alive), then `foundation-loop.mjs` (exit 1). The foundation emitted only five stages: `discovery-feedback --curator`, `collect --config data/discovery/targets.json --limit=10 --max-pages=40`, `review-queue --max=2`, `promote-approved --limit=5`, `discovery-feedback`. Because `review-queue` failed, `prepare-review` → `resolve-source-reuse --stage` → `publish-eligible` never ran for any slug; the curator timer's own loop still ran publication separately.
- Sanitized outcome (`data/discovery/last-loop.json`): `completed:true`, `pagesFetched:20`, `ingested:3`, `unchanged:6`, `deferred:17`, `quarantined:1`, `unresolved:42`, `status:"failed"`. The three live errors were two RAMQ `source-http-403` (expected acquisition refusals) and one INESSS `intake-privacy-block` (typed pre-write refusal, soft). `status:"failed"` comes from 9 persisted hard `intake-ocr-cap` entries plus 1 bound `checkpoint-missing` (suppressed for the owner-quarantined MSSS URL) — pre-existing hard source limits, not a regression of this pass.
- DKG/Hermes boundary, established without any graph call: `scripts/dkg.mjs` pins graph `aipharmagent` and talks to the shared `dkg.service` (OriginTrail DKG v10, `127.0.0.1:9200`) using the pharmacy token from `.env` (`DKG_API_URL`/`DKG_API_TOKEN` present; values not read). The Hermes `dkg-edge` profile adapter points at the same daemon but keeps its own `agent-context` graph, and its job `fbfcc5d9ef02` is still paused, so the foundation uses neither a Hermes profile nor the Hermes scheduler. Extraction is `review-queue.mjs` → `curator-backend-hermes.mjs`: one tool-free `chat/completions` to the local `9router` (`127.0.0.1:20128`, model `cx/gpt-6.1-sol`). "hermes" here is the backend module's name, not the Hermes agent runtime. Summary: shared DKG v10 daemon directly for DKG, local router directly for the model, `systemd` for the schedule.
- Confirmed defect (observed, then fixed): a transient router outage (`Curator endpoint returned HTTP 503`) was treated like a rejected proposal. Three staged drafts in `inbox/` held `failures:3`/`quarantined:true` with that 503 recorded, so they were permanently excluded from extraction; the per-minute curator loop also reported their `quarantined`/`retry-deferred` status as `proposal-result-invalid`, so `last-curator-loop.json` reported `failed` with three phantom invalid results every cycle.
- Fix (smallest complete): `scripts/review-queue.mjs` now classifies router/transport failures (`HTTP 5xx|408|429`, non-JSON envelope, request failure, timeout, truncated response) as retryable — they back off but never count toward the two-strike quarantine — and a receipt already quarantined by such an error is retried instead of honoured forever. A receipt left `running` by a killed run, or a leftover `.curator.lock` older than `CURATOR_ATTEMPT_STALE_MS` (30 min, longer than the 2 × 600 s bounded attempt), no longer wedges a draft; a fresh lock defers without touching the draft. Deterministic rejections still quarantine at the third consecutive failure, and the exact-quote, privacy, receipt and prompt-version bounds are untouched. `scripts/curator-loop.mjs` counts `retry-deferred` as `extractionDeferred` and reports a real quarantine as `extraction-quarantined` instead of `proposal-result-invalid`; genuinely malformed results stay `proposal-result-invalid`.
- Verification: **663/663** `npm test` run inside `unshare -n` with only loopback up (DNS and outbound fetch fail with `EAI_AGAIN`), so the suite is proven not to reach the network; `npm run check` exit 0; `git diff --check` clean. Targeted offline regressions: repeated 503 keeps `quarantined:false`/`failures:0` while a later run extracts; a legacy 503-quarantine is retried but a validation-quarantine is not; stale vs fresh `.curator.lock`; stale vs fresh `running` receipt; curator-loop deferral/quarantine/invalid separation.
- Live consequence, recorded honestly: the installed units execute the working tree, so the next curator timer tick (01:49Z) ran the new code. The three wedged drafts were retried, each produced an unsigned proposal (`reviewed` 243 → 246), and no publication, reuse, graph write or approval followed; the loop's only remaining error is the known single `publication-unresolved-failed:privacy-screening-failed` record, untouched. Code was not committed, restarted or deployed by this pass.
- Remaining, not fixed: the 9 hard `intake-ocr-cap` sources and the quarantined MSSS checkpoint keep the six-hour ingest at exit 1 until OCR/manual extraction or an owner decision changes them; RAMQ 403s and the INESSS privacy refusals are expected; the single privacy record still needs exact-artifact human adjudication, which also keeps the curator cycle `failed`. No clinical, legal or human-verification claim.

## Retired direct-share scrapers — 2026-11-16 (job still paused)

- The dropped `/root/aipharmagent` collector is no longer runnable. `pipeline/cycle.py` exits 2 before any fetch unless invoked as `--status` (ledger read only). `pipeline/burst_ingest.py`, `burst_opq.py`, `burst_source.py`, `ingest_bundle.py` and `lanes/ingest.py` exit 2 before argument parsing or a graph call.
- Both Hermes wrappers (`/root/.hermes/profiles/dkg-edge/scripts/aipharmagent_cycle.sh` and `/root/.hermes/scripts/aipharmagent_cycle.sh`) are now the versioned shim. They exec `scripts/hermes-run.mjs` in `/root/aipharmagent-cg`. Job `fbfcc5d9ef02` remains `enabled: false` / `paused`; it was not resumed.
- `scripts/hermes-run.mjs` now defaults `AIPHARM_HERMES_COLLECTOR` to `node scripts/hermes-collect.mjs`. `off` or `none` skips scraping. A command naming the retired Python scrapers throws `Retired collector refused`. The guarded collector writes bundle files only; intake, rights checks and the existing publisher remain the only path into the `aipharmagent` graph on the dkg-edge daemon. No live fetch, graph write, timer change or job resume was made.
- Targeted check: `node --test` on the four Hermes test files, **61/61**, with the entrypoint test pinned to `AIPHARM_HERMES_COLLECTOR=off` so it does not reach the network. Full `npm test` was not rerun for this cleanup.

## Hermes collector and HTML review fixes — 2026-11-16 (uncommitted, undeployed; offline only)

- Trigger: independent review **rejected** the uncommitted Hermes collector/HTML change set and named seven defects. All seven are fixed here in code and tests; no specification change was needed. No commit, push, deployment, service restart, scheduler/timer change, live acquisition, graph read/write, publication or model call. The collector stays unset and the Hermes job paused.
- 1. Backlog starvation — `scripts/hermes-bundles.mjs` counted an already-finished bundle against the per-run batch limit, so four old files could hide every newer one forever. Finished ledger entries are now skipped before the limit is consumed (skips are counted but free); regression writes five bundles, marks four finished and proves the fifth is attempted.
- 2. Stale source identity — the collector now records `source.sha256` (hash of the exact original bytes) in every bundle, and `validateBundle` requires it. The adapter compares it with the hash `intake` reports for its own refetch, so a source that changed after collection is refused as `source-changed` instead of being republished as a fresh identity. Regression: an edit after both selected passages leaves the quotes identical while the bundle identity changes.
- 3. Transient failures were permanent — every intake/resolver exception was written as a terminal exclusion. Retryable failures (graph/network, acquisition, integrity, unexpected) now return `failed`, are counted, and leave no ledger entry, so the unchanged bundle retries next run; deterministic refusals (privacy, invalid input, receipt/staged-draft mismatch) and terminal rights categories (`permission-unverified`, `original-copy-prohibited`, `original-invalid`, `eligibility-*`, `invalid-input`) stay terminal. Regressions cover a retried intake outage and a retried `source-unavailable` reuse failure next to a terminal `permission-unverified`.
- 4. Robots was not fail-closed for our own identity — `scripts/robots.mjs` consulted only `User-agent: *`, so `User-agent: AI-PharmAgent / Disallow: /` did not block, and a plain-text error body such as `Service temporarily unavailable` parsed as an empty allow-all ruleset. The robots product token is now derived from the User-Agent actually sent (`AI-PharmAgent`), a same-agent group is consulted before `*`, and a non-empty body with no recognisable directive is refused. Empty/whitespace bodies and 404/410 still mean no rules.
- 5. Evidence text could be manufactured — `scripts/html-text.mjs` skipped attributes with `[^>]*`, so a legal quoted `>` (`<p title="dose > 5">`) left `5">` as prose; ordinary elements with the `hidden` attribute were also eligible evidence. Attribute skipping now parses quoted values, and hidden elements are removed depth-aware (nested same-name elements included, void/self-closing elements excluded, unclosed hidden runs to end of input). Regressions cover quoted attributes, nested/void/self-closing hidden elements and the false positive `class="hidden-note"`.
- 6. A degraded collector was reported as a clean empty run — `scripts/hermes-run.mjs` read only the collector's `discovered` count, so a collector that exited 0 while reporting `status: degraded` produced `zero-new`, exit 0, with zero failures. The collector's own parsed `status` now drives the outcome, and its `excluded`/`failed` counts are summed with the adapter's instead of overwritten.
- 7. Partial publication lost information — confirmed shares were discarded when a later passage threw, and blocked passages vanished when another succeeded. Confirmed shares are kept, a throw returns `failed` with the shares preserved and no terminal ledger entry (the remaining passages retry), and a completed bundle records its blocked count in the ledger and in `excluded`.
- Verification: `npm test` **655/655** (was 574 before this pass in the same tree; 69 in the Hermes/HTML/renderer files alone), `npm run check` exit 0, `git diff --check` clean. Two intermediate full runs failed only in the untracked `test/consultation-calendar.test.mjs`, whose `clinical/consultation/*` sources were being edited by separate concurrent work during those runs (file mtimes moved inside the run window); the same suite passes once that work settled. Unrelated uncommitted privacy/curator/backend/site/collecte work preserved untouched.
- Limits unchanged: no live endpoint was contacted, HTML publication still requires the exact existing grant in the page, no historical SWM asset was relabelled or withdrawn, and automated checks are never human or clinical verification. Deployment still needs the wrapper install and a bounded live smoke test, and the legacy `/root/aipharmagent` scraper must not be resumed as the collector.


## Patient consultation module P2/P3 core — 2026-11-15 (synthetic only, committed `4bb38b9` locally, **deployed in place for synthetic testing**)

- Scope: a synthetic-only consultation module mounted beside `/collecte/` on the same process and SQLite file (`mountConsultation`), for patient accounts, two-layer consultations, three seeded fictional pharmacies and a pharmacist dashboard. No calendar, no graph write, no model call at runtime, no mailer.
- What exists: patient registration/login/logout and password reset (reset token issuance is service-only; the endpoint refuses with `mail-unavailable` because no mailer exists); a private layer (name, DOB/RAMQ, sex, address, phones, insurer, weight/height, allergies text, pregnancy/breastfeeding, physician, emergency contact, limitations) read only by the owning patient and the target pharmacy's staff; a consultation layer with an operation-id revision ledger and payload-bound immutable submission; a staff badge/queue/case view with notes and a completion gate; transcript, follow-up flag and revocation-aware staff cookie with a distinct purpose signature.
- Assistant boundary (`clinical/consultation/assistant.mjs`, `assistant-instructions.md` Version 2): `DEEPSEEK_API_KEY` is absent, so status is `assistant:"unconfigured"`, the static sequence is used and no outbound request is attempted. Provider turns are strict JSON with one retry then static fallback. Red flags are a closed code enum (`chest-pain`, `dyspnea`, `neuro-deficit`, `severe-bleeding`, `anaphylaxis`, `suicidal-ideation`, `severe-abdominal-pain`, `infant-fever`, `suspected-overdose`, `pregnancy-emergency`, `other-urgent`), stored as codes and labelled server-side from the locale catalogue; the model's question is discarded when a red flag or human request fires and the fixed emergency text is used instead.
- Terminal state is persisted on the consultation in the existing `transcript_flags` JSON (`{ redFlags, requestedHuman, complete }`), never inferred from the transcript: a closing question (provider or 12-turn cap), a red flag or a human request writes `complete: true`, and every later turn returns the same terminal state with zero provider calls and no new assistant line (the patient's own line may still be stored). A new interview needs a new consultation.
- Print/PDF rule: `/consultation/print/:id` carries patient-authored content only — consultation answers, fixed question labels, red-flag labels rendered from codes, date, pharmacy and the « recueilli par l'assistant; non vérifié par une personne » notice. No assistant prose, no summary narrative, never the private layer. The authenticated pharmacist dashboard keeps the full case.
- Privacy rules enforced: one normalizer in `clinical/consultation/privacy.mjs` (NFKC, case fold, diacritics stripped, zero-width/format removed) shared by the provider-output scanner and the transcript redactor, with separator-insensitive date/phone/number/code shapes and per-distinctive-token matching for free text; enum/boolean fields are not matchers; single-token alphanumeric codes match across separators.
- Verification actually run at this checkpoint: `npm test` **634/634**, `npm run check` exit 0, `node --check` clean on changed files, `git diff --check` clean, consultation browser harness **62 checks, 0 failed** at 1440/390/320 px, site browser harness **166 checks, 0 failed** at the same widths, and a loopback smoke of `clinical/collecte-server.mjs` with `user_version` 4.
- Accepted costs: a false positive in the privacy scanner rejects one provider turn and falls back to the static sequence (privacy wins; the patient's message is never lost); a common surname or city name in the private layer can match unrelated text; six locales are machine drafts (`draft-machine-unreviewed`); the in-flight turn guard is in-process only (the DB transaction is the real storage boundary, so two server instances could still run one turn each); no mailer, no email verification.
- Deployed 2026-11-15 for synthetic testing as an in-place extension of the reviewed collecte deployment: same unit, user, env and SQLite file, same deployment id `ecf043e8-5400-4481-986f-399eb3298e77`, new backup dir `/root/.config/aipharmagent/collecte-20261116T004537Z` with the pre-change runtime tree, both nginx copies and the regenerated 3685-file manifest. `user_version` 3 → 4 with the eight collecte tables and their row counts unchanged; `/consultation/` and `/consultation/api/status` (`assistant:"unconfigured"`) are live over HTTPS, unauthenticated session/consultation routes refuse 401 codes-only, and the audience pages `/patient`, `/professionnel`, `/agent`, `/comment` now resolve through `try_files $uri $uri.html`. MCP MainPID, the three timers, `/mcp` and `/collecte/` are unchanged; rollback dry run exits 0. Details in `collecte-testing-slice.md`.
- Next actions: P4 calendar (blocks, hold/confirm/move/cancel, patient notifications); P5 live provider with a key that does not exist yet, spend cap and voice; P6 DKG/UAL export and opt-in interventions behind the curator/privacy gates; extend the deployment staging/unit and then verify the module live. Real pharmacists, real data, Loi 25 certification and clinical validation remain out of scope.

## Site copy nits from the delayed 2026-11-04 review — 2026-11-15 (uncommitted, undeployed, review pending)

- Three wording-only edits under the existing site-continuation plan, no re-planning. Later site work (the `20261113-site-1` cache version and the 110-check harness) and the uncommitted collecte/Hermes/backend work were preserved untouched; nothing reverted, stashed or staged. No commit, push, deploy, restart, webroot copy, graph read/write, publication or model call.
- `site/comment.html:33` and `site/index.html:52`: the patient paragraph now reads « Ce site ne fournit pas de conseil clinique personnalisé » instead of « Il… », which read as a limit on the pharmacist, who does provide personalized care. The no-intake sentence (« ne reçoit pas de demande de soins ou de rappel » / « aucune demande ») is unchanged.
- `site/comment.html:23`: link label « Accéder aux références » → « Comprendre l’accès aux références », matching its destination `/#professionnel`, which explains access instead of listing references.
- `site/index.html:59`: the contributed-excerpt sentence now adds « une révision humaine demeure requise avant tout partage qui en découle », matching the `site/writer.html` contribution gate and [contributions.md](contributions.md). Ordinary source publication wording is unchanged: automatic, conditional and labelled « automatically curated; not human verified ».
- Verification at this checkpoint: `npm test` **558/558** (includes the separate collecte and site cases), `npm run check` exit 0, synthetic harness `test/browser-check.mjs` **110 checks, 0 failed** at 1440/390/320 px with mocked `/status` and `/writer-api/intake` only. Pending independent review. Not deployed by this work; those site files were later copied with the 2026-11-15 consultation deployment and hash-verified live (see `collecte-testing-slice.md`). Copy edits are not clinical, legal or privacy certification.

## AI PharmAgent collecte persistent synthetic testing slice — 2026-11-15 (independent review APPROVED at R7; committed `599c5bc`; deployed for synthetic testing only)

- Implemented the first working synthetic-only end-to-end testing module in this private repo: authenticated staff workspace, one-profile resolution/creation by RAMQ or confirmed name+DOB, one-time invitation, QR on a restricted `/collecte/display` pad page, patient page with eight language choices, versioned form save/submit, staff polled answers and separate annotations.
- Persistence is an isolated SQLite test DB (`/var/lib/aipharmagent-collecte/collecte-test.sqlite`, state dir 0700, files 0600) with `BEGIN IMMEDIATE`, serialized resolution, conditional redemption/revision updates, operation-id save idempotency, restart survival and a tested `VACUUM INTO` backup/restore. No production clinical store, no scheduled backup.
- Review fixes R1: all forms use POST `/collecte/native-refusal` (no credential query/history leak with JS disabled or a failed module); the service runs as a dedicated unprivileged user from read-only `/opt/aipharmagent-collecte` with a collecte-only env and independent `AIPHARM_COLLECTE_SESSION_SECRET` (no project `.env`, MCP owner token or DKG credential); staff profile switches clear dependent state and ignore late lookup/session/annotation/end responses; lost saves reconcile without overwriting newer local edits and real conflicts require explicit keep/reload; no-RAMQ lookup+create is transactionally serialized.
- Review fixes R2: selected-session detail/actions clear immediately and mutations require loaded detail id == selected session; save operation IDs are bound to a canonical hash of normalized answers+narrative+original revision with exact replay only and an operation ledger; pre-delivery aborts retry the exact operation with bounded backoff; logout requires a valid session+CSRF, persists sid revocation, and the UI keeps the workspace until acknowledgement while handling aborted/delayed logout and late reads.
- Review fixes R7: legacy submitted rows (null `submission_hash` after migration) derive the replay binding from the stored answers+narrative, so exact/reordered replay stays idempotent and altered payloads stay `submission-conflict`; every first successful `/pad/form` read (check, retry, confirm, already-submitted, save reconcile) installs the returned definition and rebuilds the question controls from the preserved answers before unlocking or rendering a summary.
- Review fixes R6: a failed boot `/pad/form` (network/unhandled code) keeps the bound snapshot read-only with retry/check instead of clearing it (only confirmed session-unavailable/expired clears); submit/retry/check take a monotonic operation token so a delayed reconciliation cannot reopen the panel, resurrect the snapshot or replace the completion panel; submission idempotency is bound to a persisted canonical hash of normalized answers+narrative (`submission_hash`, `submission-conflict` on altered reuse) and the client renders the stored form after every confirmed success.
- Review fixes R5: the pending submission snapshot is bound to its originating opaque session token (unreadable/unusable in any other session, cleared on replacement, expiry, end, confirmed submit, saved draft and staff logout) with a session epoch discarding stale async responses; boot restores the bound local snapshot before reconciling so a submit issued before autosave survives a reload, and the snapshot is retained until the text is persisted; rollback enumerates the exact env directory contents before any mutation and re-validates before executing; the store sets busy_timeout before the WAL transition with a bounded retry (6-worker × 4-round simultaneous open/write test).
- Review fixes R4: ambiguous patient submit outcome handled by a pending/unknown state machine (frozen read-only form, persisted snapshot, idempotent retry/reconcile, server-snapshot summary, local text preserved when it differs); staging removes `node_modules/.bin` so the read-only runtime is symlink-free; rollback refuses extra contents, symlinks, symlinked ancestors, traversal and overlapping targets and deletes only exact verified entries after re-validation.
- Review fixes R3: login/boot/logout auth transitions are serialized with locked controls and cookie confirmation; annotation drafts are cleared/bound per session and delayed acks cannot clear newer drafts; the full save lifecycle stays unresolved through reconcile with monotonic revisions and queued follow-up saves; submit freezes every editable control against an immutable snapshot, persists the pending snapshot with a stable submission id, reconciles a lost ack before allowing edits, distinguishes known-uncommitted from unknown, keeps an unknown outcome read-only with retry/reconcile, and always shows the immutable server snapshot instead of hiding local text; `deploy/collecte-rollback.mjs` requires an explicit UUID and backup, verifies markers/ownership/hashes, expected basenames, disjoint targets, real-directory ancestors, an exact runtime tree (no symlinks/extra files), re-validates before executing and removes only exact verified files/empty dirs (fixture-tested, including a real node_modules staging copy).
- New separate `aipharmagent-collecte.service` (172.18.0.1:27134) and targeted `/collecte/` nginx locations only; the evidence MCP (`27133`), writer, timers, webroot and Réclamacie are not restarted or edited.
- **Deployed 2026-11-15 for synthetic testing after independent review approved fingerprint `56aa107f1381f8ca1e61326521df9c2b0b1a6d57b6ad6b4a036b057e2c5175e7`.** Deployment id `ecf043e8-5400-4481-986f-399eb3298e77`, backup dir `/root/.config/aipharmagent/collecte-20261115T220939Z` (original + deployed nginx, `manifest.json`, reviewed tree). Live smoke: `/collecte/` and `/collecte/p` 200, `api/status` 200 with `clinicalReady:false`/`realPatientData:false`/`graph.patientWrites:false`, unauth `api/session` 401, pad GET 405, bare `/collecte` 308 → 200, native fallback POST 200, bad login 401, cross-origin login 403, traversal 404/400; service unprivileged (UID 995) and cannot read the project `.env` or write the runtime; MCP MainPID unchanged, timers and `/`, `/writer`, `/status`, `/health` unchanged, reclamacie.com 200. Rollback guard dry run accepted the real deployment (exit 0, state preserved); nothing rolled back. Unverified after deploy: real phone camera scan, tablet hardware, scheduled backup drill, translation review, SMS/email. Known nits: site-wide HSTS is omitted because the `$hsts_header` map keys on `$scheme` (`http` behind the tunnel, pre-existing); duplicate `Cache-Control`/`Referrer-Policy` on the collecte location; the bare-redirect hop resolves through `http://` and the edge upgrades it.
- Auth reuses the existing owner scrypt hash copied at deployment into the collecte-only env, mapped server-side to one pharmacy; signed HttpOnly Secure SameSite=Strict cookie, CSRF/origin checks, rate bounds, 64 KiB pre-parse cap, narrow CSP, codes-only errors, no token/body/PII logs.
- Truthful limits: fictional data only, clinical readiness false, no SMS/email, no translation provider, draft translations marked unreviewed, no graph patient writes, Loi 25 not certified. QR generation is local; jsQR decoded the rendered QR in the browser harness.
- Verification: **574/574** `npm test` (47 new cases in the collecte files), `npm run check` exit 0, `node --check` clean on new files, **199/199** Playwright checks at 1440/390/320 including no-JS/failed-module, profile-switch, conflict/lost-save, submit-during-save, lost-ack committed submit, failed-reconciliation read-only retry, reload resolution, already-submitted server snapshot, cross-session pending binding, copied-tab payload, reload text retention, failed-boot retention, confirmed-expiry clearing, delayed-check/retry interleaving, double-click retry, tampered-payload replay, legacy-row replay and check/retry questionnaire-recovery regressions, plus the curl smoke flow. Browser harness: `node test/collecte-browser.mjs` with `PLAYWRIGHT_CORE`/`JSQR_MODULE`/`CHROME_PATH`.
- Commit/docs hygiene: the reviewed 29-file scope is committed locally as `599c5bc` with the deployment record in `8797045`; not pushed. `docs/dev-memory.md` and `docs/features.md` still carry pre-existing uncommitted Hermes/privacy changes; only the rows/section for this slice were edited here and whole-file staging would fold unrelated work, so these docs edits stay uncommitted until that work is committed.

## AI PharmAgent collecte invitation vertical slice — 2026-11-15 (review-approved fixes committed as `334a371`; docs/check hunks uncommitted; undeployed; synthetic only)

- Scope/base: one builder on `main` at `9fd9410` plus the pre-existing uncommitted Hermes/privacy/curator work, all preserved untouched. No push, deployment, service restart, live webroot edit, DB read, graph read/write, publication, model call, token copy or real patient data. `/root/npm/data/reclamacie.com` was inspected read-only. Parent independent review rejected `0944b69`, then approved the corrected four-file diff over it (SHA-256 `1aaa0a8e38f4def71f786e4c3ae1d86f825f8267c685754ce8ebcc4276882f0b`); those fixes are committed locally as `334a371`.
- Delivered, new and isolated from the live app: `clinical/invitation.mjs` — per-pharmacy in-memory domain with opaque patient UUIDs, existing 12-character RAMQ normalization/validation, accent-preserving name+DOB fallback that requires technician confirmation, refuses ambiguous collisions and never merges silently; immutable patient binding; 256-bit opaque invitation token hashed at rest; 15 min default / 60 min max expiry; revoke; regeneration that revokes only pending invitations; atomic redemption into one session; 2 h default / 12 h max session; resume, explicit end, mismatch report that never rebinds; hashes-only `inspect()`; patient-content graph export refused with `patient-data-export-refused`.
- Review-fix specifics (findings 1–4): a full known date of birth is compared exactly, so a same-`YYMMDD` different-year record is not a match; RAMQ lookup rejects a supplied full date that contradicts a stored full date; a RAMQ-only record has no known century and can only surface an explicit `yyyymmdd-only` candidate (never an exact match, never an inferred century). RAMQ day validation accepts a day valid in either plausible century and rejects impossible dates such as 29 February 1985. Session expiry is now effective on `listSessions`, `inspect`, mismatch and end paths without needing a resume first. Confirmation errors return only an opaque candidate id and `dateMatch`, never a display name, RAMQ or DOB.
- API boundary contract (finding 5): `clinical/invitation-api.mjs` is a pure POST-only transformation. Pharmacy identity comes from an **injected** staff adapter; tests use a header fixture explicitly labelled NONPRODUCTION. Production must inject the existing verified gateway/session resolver and derive the pharmacy from the verified session — a caller-supplied header is not a production trust source. The 8 KiB cap is on the already-parsed/reserialized object, not a request-byte stream; a real server must enforce its own pre-parse limit. No cookies are set; responses use `no-store`/`no-referrer`/`nosniff`; error bodies carry codes and opaque ids only; there is no logging in this module (absence of logs elsewhere is not proven).
- Semantics fixed and tested: single use means one atomic redemption to one restricted **resumable** session, not an unusable form after refresh; refresh resumes via the session secret; an already-redeemed session survives regeneration; expiry/revoke/redeem give the same patient-facing refusal. At this boundary, GET, query-only and preview paths do not consume a token; that is not proof about proxy/browser logs or about a scanner that actually executes a POST redemption. The invitation URL carries only the token in the fragment; page script can still read the fragment, and a POST body or log can record the token.
- Verification: **526/526 `npm test`** (503 baseline + 23 new) and `npm run check` exit 0, `git diff --check` clean. New tests are fully offline/synthetic: RAMQ normalization/malformed/overlong/impossible leap day, exact full-DOB vs same-`YYMMDD` distinction, RAMQ-only century-ambiguous candidates, name accent preservation, confirmation/ambiguity/duplicate handling, two-tenant isolation, token format/hash-at-rest/fragment-only URL, expiry/revoke/regenerate, effective session expiry on reads and action guards before any resume, GET and query non-consumption, concurrent redemption, resume, end, mismatch without rebind, auth/tenant derivation, no-cookie/no-store headers, parsed-object body/method limits, and no identity echo in errors.
- Source baseline: `docs/reclamacie-source-baseline.md` records SHA-256/size for live clinical code/config only — no DB, WAL, backup, `.env`, log, upload or PDF — and states the open decision on where to version that source (this private repo vs a separate private repo). No live clinical source was copied. The public `aipharmagent/reclamacie` repo is not a destination for clinical auth/collecte/vaccination servers.
- Limits/next: in-memory only — no persistence, encryption at rest, restart resilience or tenant DB/backup integration; no pad page, QR image, technician popup or same-workstation/remote-pad UI; no email/SMS/translation adapters; no collection answers, save/submit or schema. The next bounded slice is the pad/popup UI with an explicit manual-open fallback (never claiming guaranteed second-display or remote-tablet pairing), then persistence through the existing tenant DB/backup. Live release still needs the privacy/legal, key-custody, retention/deletion and operator decisions recorded in the plan (`.opencode/plans/ai-pharmagent-collecte-clinique.md`).
- Commit/docs hygiene: the approved four-file fix is committed as `334a371` (`clinical/invitation.mjs`, `clinical/invitation-api.mjs`, `test/invitation.test.mjs`, `test/invitation-api.test.mjs`), over the earlier `0944b69` slice commit; no push. The invitation hunks in `docs/dev-memory.md`/`docs/features.md` and the two `package.json` check additions remain **uncommitted** because those files also carry pre-existing uncommitted work and were not staged as whole files. Nothing unrelated was staged or committed. The ignored plan stays ignored.

## Guarded HTML support for the configured collector sources — 2026-11-15 (uncommitted, undeployed; offline only)

- Scope/base: one builder on `main` at `9fd9410` plus the pre-existing uncommitted privacy/curator/backend/site and Hermes work, all preserved untouched (nothing reverted, stashed, reset, staged or committed). No commit, push, deployment, service restart, timer/scheduler change, graph read/write, publication, source acquisition, model call, token copy, external-memory or wiki write, or repo deletion. No live endpoint was contacted: the per-source statuses below come from the tracked configuration and existing notes, not from new requests. `/root/aipharmagent` and the external Hermes runtime were read-only. Plan: `.opencode/plans/hermes-html-support.md` (git-ignored).
- Problem fixed: the collector marked every non-`.pdf` configured document `unsupported-document-type` and the guarded chain was PDF-only (`sourceHost` required `.pdf`, `acquire` required `%PDF-`, rights/passage extraction used `pdftotext`, and the private artifact was hardcoded `publication-original.pdf`). Those were the only blockers for authoritative HTML from the **already configured** seeds; no new host, seed or right was added.
- Contract (additive, no v2 PDF change): bundle `source.mediaType` is optional and only `text/html` is emitted; absent means `application/pdf`, so existing PDF bundles stay byte-identical and an older PDF-only consumer still refuses HTML because it requires a `.pdf` pathname. HTML requires a non-`.pdf` URL and exactly `pageNumber: 1`; any contradiction is `invalid-bundle`. HTML originals are stored as `publication-original.html` with `originalMediaType: "text/html"` and `originalExtraction: "html-text/1"` in the eligibility and accounting records; absent fields mean the historical PDF. The publisher cross-checks the declared media type against the URL format and refuses without that extraction version, so a renderer change fails closed instead of silently re-quoting a stored original.
- One rendering: `scripts/html-text.mjs` is still the single deterministic stripper used by intake, the collector and the resolver. It now keeps headings, paragraphs, list items and table rows on separate lines and tab-separates cells, and removes `nav` as page chrome alongside the existing script/style/title/textarea/noscript/template/iframe/comment blocks. No new dependency, no browser, no script execution. Exact passage binding is an exact substring of `htmlText(stored original bytes)`; raw HTML and the rendered text are both privacy-screened (so hidden script/style PHI excludes a document), and `nav` content is never used as evidence. The existing three exact grants are unchanged; "official" status and robots never create permission.
- Collector: documents are classified by pathname; HTML requires a `text/html`/`application/xhtml+xml` response and a bounded fetch through the same `officialUrl`/`fetchBounded`/robots path (redirects refused, 20 s, 8 MiB, allowlist, credentials/port/query refused, cross-run backoff with bounded `Retry-After`). A challenge `<title>`/opening, under-1 500-character prose, or mostly-link-label page is refused as `challenge-page`/`empty-document`/`catalogue-page` instead of becoming evidence, so JavaScript-only shells are explicitly blocked. The collector still stages and shares nothing and imports no graph code.
- Truthful coverage, not "all sources implemented": HTML now has a working offline code path for **opq.org** and **inesss.qc.ca**, but publication still requires the exact existing grant in the page, which was **not** verified live. MSSS PIQ, RAMQ, LégisQuébec and Éditeur officiel HTML can be bundled but are never promoted (no recognized grant), and RAMQ/Légis access refusals are reported as before. Catalogue/navigation pages such as the OPQ landing/news seeds are discovery input only. The unconfigured RUSHGQ, INSPQ, APES, Santé Canada and PubMed remain out of scope.
- Verification: **503/503 `npm test`** (489 baseline + 14 new: 12 `test/hermes-html.test.mjs`, 2 `test/html-text.test.mjs`) and `npm run check` exit 0, `git diff --check` clean. New coverage is fully offline (synthetic HTML/PDF, injected fetch/robots, mocked graph) and includes: a discovered HTML page becomes a page-1 bundle whose quotes are exact rendering substrings with nav/script/style excluded and heading/list/table boundaries preserved; a PDF bundle keeps the unchanged `{url,title}` source contract; catalogue/challenge/empty shells refuse without a bundle; content-type/size/redirect/network/robots refusals apply to HTML; hidden and visible PHI write nothing and store no text; mismatched media types, HTML page 2 and unknown formats are rejected; an HTML original stages `publication-original.html` only with the exact grant, with deterministic measurement, exact passage binding, tampered-raw refusal and out-of-range page refusal; no-grant and forged-local-grant HTML stages nothing; a forged HTML/PDF media type on the stored record is a hard integrity block with no new share; an eligible HTML bundle publishes into mocked SWM with `automatically curated; not human verified` and no VM/chain call; an unsupported-rights HTML source is bundled but never reader-visible.
- Boundaries/next: nothing is committed, deployed, enabled or live-verified; the collector stays unset and the Hermes job paused. HTML evidence today most plausibly reaches publication only from an OPQ or INESSS page that actually carries the exact notice, which needs a bounded live check before any claim; MSSS/RAMQ/Légis/Éditeur officiel HTML still needs an owner rights decision, not a code change. Automated checks remain neither human nor clinical verification. Do not relabel or withdraw existing shared graph assets.

## Bounded source collector for the guarded cycle — 2026-11-15 (uncommitted, undeployed; collector implemented and verified offline only)

- Scope/base: one builder on `main` at `9fd9410` plus the pre-existing uncommitted privacy/curator/backend/site and Hermes work, all preserved untouched (no revert/stash/reset/cleanup, nothing staged or committed). No commit, push, deployment, service restart, timer/scheduler change, graph read/write, source acquisition, publication, model call, token copy, external-memory publication or repo deletion. No live endpoint was contacted: the coverage statuses below come from the tracked verification notes and configuration, not from new requests. `/root/aipharmagent` was inspected read-only and is still unversioned runtime.
- Why: the previous handoff left the collector stage deliberately unset because the legacy scraper writes and shares to the graph itself, has a fail-open robots parser and an unbounded body read, and cannot emit the v2 bundle contract. This pass replaces that reliance with a versioned collector rather than wiring the legacy one.
- Scope evidence, established rather than assumed: `official-sources.json` (16 code-owned seeds), `pl67-sources.json` (5 tracked legal/PL 67 seeds), and the code-owned `CATALOG` in `scripts/discovery-feedback.mjs` (18 targets; the live `data/discovery/targets.json` contains exactly those 18 ids). The union `official-sources.json` + `pl67-sources.json` is 21 seeds and covers all 18 catalog ids, because the two catalog-only `opq-pl67-*` ids map onto the tracked PL 67 entries. `reclamacie-sources.json` stays out of the collector (its own manifest declares unknown reuse rights; a dedicated bounded script stages it). No graph id, host or source was invented.
- Delivered: `scripts/hermes-collect.mjs` — bounded discovery of the configured sources, fail-closed robots per URL, the shared `officialUrl`/`fetchBounded` acquisition boundary (allowlist, no credentials or non-443 port, no query, redirects refused, 20 s, 8 MiB, content-type allowlist), run budget (`--limit` 10 documents, `--max-pages` 30 fetches, `--max-bytes` 64 MiB, 200 PDF pages), cross-run backoff with a bounded `Retry-After`, atomic `0600` state in `data/automation/hermes/collect/state.json`, a `flock` run guard plus the existing quarantine disposition lock, and one `hermes-<sha256(url)[:20]>.json` bundle per source URL. Passages are exact substrings of `pdftotext` default-order page text, confined to one 12 000-character intake segment (the same rule intake uses), up to two per document, with rights notices skipped as non-evidence. Extraction failures are hard `extract-failed`; privacy hits, unreadable pages and HTML-only documents produce no bundle and are counted separately. The collector imports no publisher, DKG or chain code and asserts no graph call in its test.
- Coverage result (truthful, not "all sources implemented"): bundle-eligible PDF sources are the INESSS guide/report PDFs, the OPQ practice-documentation/PL 31/PL 67 PDFs, and the two Éditeur officiel PL 67 PDFs (the last two are bundled but can never be promoted because no reuse grant is recognized for `publicationsduquebec.gouv.qc.ca`). Explicitly blocked, with the reason recorded per source: MSSS PIQ pages and record, RAMQ pages, LégisQuébec consolidated texts, INESSS publication pages and the OPQ HTML pages are HTML-only and the guarded bundle contract is PDF-only; RAMQ/Légis also return HTTP 403 from this environment in the existing notes. Legacy-only names with no canonical configuration (`rushgq`, `inspq`, `healthcanada`, `pubmed`, `apes`) are reported as blocked and were **not** added: RUSHGQ needs an explicit allowlist/rights decision, and PubMed needs an owner-approved bounded query plan. The plan records these as the exact missing owner decisions.
- Small shared-code changes, no behaviour change otherwise: `scripts/intake.mjs` exports its existing bounded tool runner and its existing 12 000-character `SEGMENT_CHARS` constant so quote binding cannot drift from the stored segments; `scripts/collect.mjs` attaches a finite server `Retry-After` to a non-OK fetch error (still one request, still no redirect); `scripts/hermes-run.mjs` also accepts an integer `discovered` in the collector summary; `package.json` `check` covers the new script.
- Verification: **489/489 `npm test`** (472 baseline + 17 new) and `npm run check` exit 0. The new suite is fully offline (synthetic PDFs, injected fetcher/robots, mocked graph) and covers: the tracked scope union without a new host; invalid/duplicate/oversize/unsafe/credential/private-IP/query configuration refused before any fetch; HTML-only documents as a scope block with no document fetch; a discovered PDF becoming a valid v2 bundle whose quotes are exact substrings of the same intake segment; robots deny, refused redirect, content-type, size and network refusals; privacy hit and corrupt PDF writing nothing and storing no text; page limit, empty extraction, replay, drop-file recovery; equal-size/equal-page changed bytes producing a new identity; `Retry-After` and counter saturation; deferred-source rotation; corrupt state, leftover temp files and an overlap lock; dry-run writing nothing; the full runner → collector → adapter chain with the exact automatic label and reader isolation, exact counts for success/zero-new/hard failure and a degraded partial failure; unresolved rights never shared; and no credential or selected quote in state or report.
- Boundaries: no production enablement (the collector stays unset), no live collection, no deployment, no historical SWM remediation. Rewriting HTML support, adding RUSHGQ or PubMed, and extending the bundle contract are explicitly out of scope. Passage choice is deterministic paragraph extraction, not clinical relevance ranking; every published claim still passes the existing publisher's schema, provenance, privacy, reuse, budget and readback gates and keeps the label `automatically curated; not human verified`. Automated checks are never human or clinical verification. Exact deployment wiring, bounds and rollback are in [hermes-operations.md](hermes-operations.md).

## Hermes cycle reliability and guarded publication — 2026-11-13 (uncommitted, undeployed; phase 1 + phase 2 delivered, verified offline)

- Scope/base: one builder on `main` at `9fd9410cc6d0aefb664f499dcc225a5717ffc489` plus the pre-existing uncommitted privacy/curator-backend work, which is preserved untouched (no revert/stash/reset/cleanup, nothing staged or committed). No push, deployment, service restart, timer/scheduler change, graph write, source acquisition, publication, token copy, external/wiki/DKG publication or repo deletion. No live scheduled run was triggered or observed.
- Runtime facts re-verified readonly: the Hermes profile job `fbfcc5d9ef02` ("aipharmagent context graph growth cycle") is `0 */6 * * *`, America/Toronto, `no_agent: true`, `deliver: local`, and is currently **`enabled: false` / `state: "paused"`** (paused 2026-11-13T10:17:11-05:00), last run 2026-11-13T06:02:07-05:00 with `last_status: ok`. The handoff's "enabled" state had drifted. `/root/aipharmagent` is **not** a git repository; it stays unversioned runtime, not canonical.
- Phase 1 — `scripts/hermes-run.mjs` is the canonical versioned entrypoint; `deploy/hermes/aipharmagent_cycle.sh` is the thin profile wrapper to install (`AIPHARM_REPO` default `/root/aipharmagent-cg`). It preserves the six-hour job contract, creates one run identity and UTC start/end/duration, serialises runs with the existing `/usr/bin/flock`-based owner lock (busy → outcome `overlap`, exit 3, no stage run, no success stamp), and writes an atomic bounded `last-run.json` with `outcome`/`exitCode`/`stages[]` and counts `discovered, staged, shared, skipped, excluded, failed` where `null` means unavailable, never a fabricated zero. `status.json` keeps `lastSuccess` and `lastFailure` independently, so a later success cannot erase incident evidence; `last-failure.json` and a ≤4 KiB redacted `last-error.log` provide local durable failure evidence. Exit codes: 0 success/zero-new, 1 degraded, 2 failed, 3 overlap. Collector output that cannot be parsed is `unavailable`, not the historical silent success.
- Phase 2 — `scripts/hermes-bundles.mjs` adapts the new `aipharmagent.hermes.bundle/2` contract (graph id, https allowlisted PDF URL, 1–20 exact quotations with pages) onto the existing chain: schema/URL/passage bounds → `INTAKE_PHI` → fail-closed robots (`scripts/robots.mjs`) → raw-content identity ledger → `intake.ingest` private WM draft → `resolveSourceReuse` (authoritative original, PDF copy permission, exact grant, both rendering orders privacy-screened, eligibility/accounting/original artefacts) → deterministic extractive proposal (`promptVersion = sha256("hermes-extractive-proposal:v1")`, no model call, no false model provenance) → `publishEligible` with exact readback/receipts. The adapter writes and shares nothing itself. Legacy `{assetName, quads[]}` bundles are recognised and excluded; unsupported rights, acquisition failures, privacy flags, inexact quotations and lifecycle conflicts stay private and are counted; unchanged excluded bundles are terminal (bounded ledger, newest 1000) while failures stay retryable. `scripts/intake.mjs` gained an injectable `request`/`inbox` (two call sites, no behaviour change) so the real intake runs offline in tests.
- Verification: **472/472 `npm test`** (448 baseline + 24 new) and `npm run check` exit 0, `git diff --check` clean. New regressions cover clean-environment wrapper resolution and exit 2 when the entrypoint is missing, empty success (`zero-new`, counts `null`), collector non-zero/timeout bounds, scrubbed durable failure evidence, failure persisting across a later success, unparseable summary staying unavailable, overlap creating no write/status, partial/degraded vs hard failure, interrupted-write leftovers and corrupt status refusal, broken-adapter startup evidence, real CLI empty run, plus the adapter: permitted synthetic source published through mocked SWM with the exact `automatically curated; not human verified` label, exact replay skipped with no API work, PHI/legacy/robots/unsupported-rights/inexact-quote exclusions staging nothing, mixed eligible+excluded runs, lifecycle conflict failing closed and retrying, changed bundle identity never merging into one source, reader isolation from WM/excluded content, no VM/chain route, and no credential or source text in persisted state.
- Boundaries: no production enablement and no deployment. The supported entrypoint leaves `AIPHARM_HERMES_COLLECTOR` unset (no scraping by default); the legacy collector still writes/shares directly, fetches with a fail-open robots parser and unbounded body read (`/root/aipharmagent/scrapers/common.py`), and cannot emit bundle v2 — an explicit blocking deployment dependency, not fixed here. The paused job means no unsafe direct publication is currently live, but resuming the old wrapper would restore it. Existing Hermes SWM assets are not relabelled, withdrawn or re-verified (no verified withdrawal mechanism used), and automated checks are never human or clinical verification. Exact deployment wiring, env/state files, bundle contract and rollback are in [hermes-operations.md](hermes-operations.md).

## Hermes-native curator backend — 2026-11-08 (uncommitted, unapplied; extraction only)

- Scope/base: one builder on `main` at `9fd9410cc6d0aefb664f499dcc225a5717ffc489` plus the uncommitted layout-column screening work above. No commit, push, deploy, restart, source acquisition, publication, accounting migration or WM/SWM write. Timers left as found (`ingest`/`curator` `enabled`/`inactive`, `check` `enabled`/`active`). No lock file replaced or deleted.
- Change: `scripts/review-queue.mjs` now selects an extraction backend. `AIPHARM_CURATOR_BACKEND` defaults to `hermes`, which calls `scripts/curator-backend-hermes.mjs` — one bounded, tool-free `chat/completions` request to the same 9router endpoint the OpenCode provider used. `opencode` remains selectable for rollback and still enforces the installed-prompt assertion. This replaces the OpenChamber/OpenCode planner-builder-reviewer flow for the pharmacy curator only; it changes no other project.
- Contract preserved, not weakened: the versioned `prompts/aipharmagent-curator.md` is the system message byte for byte and its SHA-256 remains the proposal `promptVersion`, so a prompt edit still invalidates older proposals and still requires manual migration. No `tools`/`tool_choice` are sent, so there is no tool channel to deny rather than a denied one. `temperature:0`, `stream:false`. Output is capped at 256 KiB, must be a single JSON object, and the caller still runs `validateResult()` with exact contiguous-substring quotation checks, per-field bounds and the shared PHI matcher. Nothing in the backend approves, publishes, promotes or mutates the graph; it returns text and nothing else.
- Defect found and fixed during review: the transport-error path echoed `error.message` into the thrown error, which `curator.attempt.json` persists. A real `ECONNREFUSED 127.0.0.1:20128 key=sk_9router` would have written the endpoint and key fragment into a private attempt receipt. Now only an `E`-prefixed code matching `^E[A-Z0-9]{2,20}$` is appended; any other text is dropped. Tests cover the raw message, a message with no code, a code containing the key, and an oversized code.
- Verification: **448/448** `npm test` (was 436; +12 backend tests), `npm run check` exit 0, `git diff --check` clean. Live single-document call against 127.0.0.1:20128 with `cx/gpt-6.1-sol` returned valid curator JSON in 9.9 s: one candidate, one warning, and an evidence quote that is an exact substring of the submitted segment. `node scripts/review-queue.mjs --slug official-a576b-…` re-verified the existing proposal and returned `review-needed`/`idempotent` with 16 candidates, so the new default backend does not disturb existing proposals.
- 2026-11-10 re-verification (still uncommitted, unapplied): **448/448** `npm test`, `npm run check` exit 0. `runCurator()` on the default `hermes` backend returned `{candidates,warnings}` JSON from the live router. The full `reviewQueue` write path was proven on a throwaway copy of one draft under `/tmp/curator-proof` (real proposal removed, copied dir passed as `inbox`): status `review-needed`, `needsHumanReview:true`, candidate `promptVersion` equal to the current prompt SHA-256, and an evidence quote that is an exact substring of the source segment. No real inbox draft, receipt or proposal was modified. All 227 non-candidate drafts already hold a `curator-<hash>.proposal.json` at the current prompt hash, so a live `--max=1` run short-circuits as `idempotent` rather than re-extracting; a real regen test therefore needs either a new staged draft or an existing one whose proposal is intentionally superseded.
- Not established: live extraction of a *new* document under the resumed timers, any publication, clinical validity, or pharmacist review. The `cx/gpt-6.1-sol` route is the operator's existing router, not a verified clinical-grade model. `AIPHARM_CURATOR_API_KEY` fallback is `sk_9router`, a local-router placeholder, not a secret; do not treat it as one or copy it. Next: stage one new source and let a bounded unscored curator cycle extract it under the new backend to confirm proposal parity, then commit; re-review the still-open privacy record separately.

## Bounded layout-column privacy screening — 2026-11-08 (unreviewed, uncommitted; fail-closed, not applied)

- Scope/base: one builder on clean `main` at `9fd9410cc6d0aefb664f499dcc225a5717ffc489` (reviewed code `4f9321a`). No commit, push, deploy, restart, source acquisition, model call, publication, accounting migration or WM/SWM write. `aipharmagent-curator.timer` and `aipharmagent-ingest.timer` were already `enabled`/`inactive` before this pass and were left paused; `aipharmagent-check.timer` and `aipharmagent-mcp.service` stayed `enabled`/`active`; no worker was running. No lock file was replaced, deleted or rewritten. This change is **unreviewed and unapplied**; publication stays globally closed.
- Sanitized evidence for the single remaining privacy record (`official-a576b-…`, an INESSS guideline; original SHA-256 `08d469938b63a33156e9e71b4ee4ff47f1db7eb6dd8e60795d261b55d53ce9d2`, 6 PDF pages, rights page 6): the eligibility, raw and `publication-original.pdf` hashes agree; the reading-order extraction has **0** `PATIENT_NAME` hits and **0** identifier (NAM/RAMQ/DOB) hits in either rendering; the `-layout` extraction has exactly **1** `PATIENT_NAME` hit. That hit is 49 characters and starts at column 122 of a 223-character line; its separator is **34** spaces spanning the line's 34-character wide gap (columns 128–162). 25 of 92 `-layout` lines contain a ≥2-space gap, and the page's `-layout` text is 11,750 characters versus 5,332 in reading order (padding). The left token is the generic word `patient`, which occurs 21 times in the document and every time lowercase; the 8-letter accented right token occurs 5 times capitalized and 4 times lowercase elsewhere and is the first word of the adjacent column's line, so its capital letter is a column-line-initial artifact; in reading order the two tokens are 73 characters apart, never adjacent.
- Root cause: `PATIENT_NAME`'s `\s+` treats the `pdftotext -layout` column pad as a name separator, joining the last word of one column to the first word of the next. That is a mechanical layout artifact at this page geometry. It does **not** establish that the span is not a patient identifier, is **not** a privacy adjudication or human inspection, and implies no legal or clinical certification.
- Revised decision (replaces the rejected auto-exception design): geometry and exact hashes are **evidence only**; they prevent drift but do not establish privacy clearance. No exact-artifact adjudication mechanism (who decides, what they inspected, how that decision is verified and bound to this original/page) is defined, and this pass did not invent one. Therefore no screening exception is authorized or applied at runtime, and the remaining record stays blocked. `scripts/privacy-exceptions.mjs` now contains only the fixed evidence constants and a fail-closed guard. The shared matcher, intake/default-order screen, metadata screen, both-rendering privacy gate, exact grants/quotations, provenance, component budget and accounting are unchanged.
- Derivation is also verification: `node scripts/privacy-screening.mjs derive <slug>` re-verifies the receipt-backed source graph, eligibility, original hash, rights page and the exact stored grant **before** returning a hash-only evidence record (`status:"evidence-only"`, `authorized:false`, no phrase). A contradictory source hash, a contradictory embedded PDF-hash declaration or an unverified grant refuses instead of producing evidence. `apply` refuses immediately under `PRIVACY_ADJUDICATION_UNAVAILABLE` and writes no file; there is no runtime exception read path. Padding is classified from the original characters, not after normalization: only 2+ literal same-line spaces are a column pad; newline, CRLF, tab and space-plus-newline are not.
- State: no production exception file or accounting was created. No live migration dry run was performed in this pass; with runtime application removed the real record remains `privacy-screening-failed`, so the expected result is still **1 blocked privacy** record and publication remains globally closed. The exact product decision still required is: who may adjudicate the exact original/page and how that adjudication is verifiably bound to this artifact; until that exists, fail closed. The owner's instruction to proceed is not an attestation that anyone inspected the private phrase.
- Verification: **436/436** `npm test` on normal HOME and again with a clean HOME, `npm run check` exit 0, `git diff --check` clean. Regressions cover: exact 34-space geometry returning evidence that is still refused by both privacy screens; newline/CRLF/tab/space-plus-newline separators refused while 2+ literal spaces remain evidence only; a single space, a second name, an identifier and a reading-order adjacency refused; contradictory source `sourceHash` and embedded `Original PDF SHA256` refused before any evidence; a forged stored grant refused; a changed extraction or original cannot change the outcome; `derive` prints hashes/offsets only (no phrase or grant); and `apply` exits 1 with no file or input mutation. No phrase, page text or full source is stored here.


## OPQ verified-migration repair — 2026-11-08 (reviewed, committed, applied; timers resumed)

- Scope/release: one builder on clean `main` at `d8a243efad1df2bc29bcb66abde31033ad3c6fa7`. The independently reviewed 6-file tree (tracked diff `d40c887ad6bddc8c01c02ffeecf16fba67ab2cdbaecf8ce2b04e7d1c46de7962`, **429/429** tests on normal and clean HOME, `npm run check` and `git diff --check` clean) was committed as `4f9321adfac0835bf24dcb5a3bd221c0aa78bb88` and pushed to the private `main`; local and remote HEAD match and the tracked tree is clean. Only the six reviewed paths were staged; no `.env`, `data/`, `inbox/`, private or plan file. Scheduled units execute the working tree, so no MCP process, unit or public asset was restarted.
- Derivation (explicit owner-authorized verified repair): the shared `legacyRightsEvidence(source, rights)` helper returns present metadata untouched and otherwise derives **only** a missing `originalSha256`/`pageNumber` from a single receipt-bound OPQ source graph: `rights.segment` must index a segment whose `Original PDF page: p/n` line equals its `pageNumber`, every segment must share one 64-hex `sourceHash`, and `graphOriginalHash()` requires **exactly one** valid `Original PDF SHA256` declaration in **every** segment (a duplicate even when identical, a graph mixing declared and undeclared segments, a malformed or indented value, or conflicting values are all refused). The declared hash must equal the bytes of exactly one file in `data/opq-excerpts/` (content-hash lookup, `O_NOFOLLOW`, bounded, symlink/duplicate/oversize refused). No grant is invented; the stored quote must still match the exact grant in the verified page with both extraction orders privacy-screened. Present metadata is never overridden, even when invalid. The same strict `graphOriginalHash()` is used by downstream `originalHash`, the publisher's lock identity, candidate eligibility and the budget reader, so a first-match parser cannot be bypassed.
- Bounded apply: with writers paused (no worker, free batch/budget locks), the reviewed dry run returned **19 scanned / 3 eligible (derived) / 15 already-migrated / 1 blocked**, then `--apply` wrote **3 artifacts and 3 accountings**. Private manifest `data/migration/legacy-accounting-2026-11-08T21-28-45-147Z/manifest.json` (dir `0700`, file `0600`) was written **before any write** with both target paths, `willCreate`, `artifactSource`, `preWriteFiles` SHA-256 hashes and a limited rollback note. Independent pre/post SHA-256 of every file in the 19 published folders: 202 → 208, exactly **6 added** (3 byte-identical `publication-original.pdf` + 3 `publication-accounting.json`, all `0600`), **0 changed and 0 removed**; eligibility, payloads, receipts, sources, originals and the existing 15 sidecars are untouched. No WM/SWM write, re-share or publication.
- Post-apply: read-only dry run is **0 eligible / 18 already-migrated / 1 blocked** (`privacy-screening-failed`), exit 0. The real global budget reader still fails closed with `Immutable publication accounting missing` on the remaining privacy record, so publication is not falsely unblocked. Verification remains **429/429** normal and clean HOME, `npm run check` exit 0, `git diff --check` clean.
- Timers/natural outcome (UTC): after the apply checks, `aipharmagent-ingest.timer` and `aipharmagent-curator.timer` were resumed (`enabled`/`active`); check timer and MCP stayed `enabled`/`active`. Ingest next `2026-11-09T01:04:40Z`, curator existing 1 min, check next `2026-11-09T05:16:55Z`. One bounded natural curator cycle ran `21:29:17.158Z`–`21:29:18.636Z` with `deferred-attention`, `ok:true`, `errors:[]`, `published:0`, `blockedIntegrity:0`, `publicationAttention:19`. No natural ingest run exists yet (next due future, not forced). The old 4 hard privacy deferrals still retry at **2026-11-09T07:42:47.609Z**.
- Live read-only: `/health` 200, unauthenticated `POST /mcp` 401, `/status` `pipeline.status:"failed"` with `7` critical / `5` degraded / `485` stages at `lastCompletedAt 2026-11-08T19:01:04.094Z` and `sharedClinicalReady:false`; readiness `operationalReady:true`, `evidenceRetrievalReady:true`, `clinicalReady:false`, `ready:false`.
- Remaining **single** privacy record: bounded metadata-only diagnosis of its rights page (page 6/6, layout-only hit) found exactly one `PATIENT_NAME`-class match, no RAMQ/NAM-like or DOB-like match, no match inside or near the grant sentence, and no lowercase recurrence of the matched token; the default extraction shows no match. This was **not** a false-positive determination at that checkpoint because no one had examined the layout geometry; the matched second token does recur elsewhere in the document (4 times lowercase), which the top section records. The 2026-11-08 follow-up there shows the flag is a `-layout` column-pad artifact (34 spaces between two different columns, no adjacency in reading order); its hash-bound geometry is now recorded as **evidence only** and no screening exception is authorized or applied, so the matcher, gate and publication state remain unchanged. The record stays blocked; a separate exact-artifact privacy adjudication would be required before any future exception, and the existing global accounting/attention gates still govern publication. No matcher loosening, no blanket waiver, no renewed approval for the three applied records, and no clinical review from automated evidence.

## Legacy evidence root cause: extractor mode, not unsupported claims — 2026-11-08 (reviewed, committed, applied; timers resumed)

- Scope/base: one builder on clean `main` at `ef661f298bf491f8fabfb2187c18e1e22f589989`. The independently reviewed 4-file tree (tracked diff `7b8aef3b8fa8688910423120d51cd3b537e9cfadf6cb9a30db9c6b61865a6aba`, **423/423** tests on normal and clean HOME, `npm run check` and `git diff --check` clean) was committed as `87f5b1ee1cd3bf32de5e30b258e917ae49f77253` and pushed to the private `main`; local and remote HEAD match and the tracked tree is clean. Only `scripts/resolve-source-reuse.mjs`, `test/resolve-source-reuse.test.mjs` and these docs changed; no `.env`, `data/`, `inbox/`, private or plan file was staged. Scheduled units execute the working tree, so no unit, MCP process or public asset was restarted. The only live DKG access was read-only (migration dry runs, the apply's exact SWM re-verification, a budget-reader probe and readiness); no token output. Ingestion/curator timers stayed paused until the apply checks below finished; the check timer and MCP stayed active.
- Root cause of **10/14** blocked `passage-mismatch` records: extraction-mode inconsistency, not bad evidence. Intake stores PDF text with `pdftotext` **default** order (`intake.mjs`) and the curator quotes that text, while `verifyOriginalPassages`/`verifyResolvedRights` re-extracted with `-layout`. For all ten, the independent original hash equals both the eligibility and source hashes (no version/page drift), no U+FFFD is involved (the retired chunk decoder is not implicated), and each published quote is an **exact** substring of the same verified page in default order at the claimed page; it is absent only from the `-layout` rendering. Nothing was fuzzily matched: no whitespace normalization, no quote rewrite, no payload/receipt/eligibility edit.
- Fix (minimal, additive): `extract()` takes an explicit mode and the passage/grant checks accept an exact match in **either** deterministic extraction of the verified page (`-layout` first, then default). Both are exact page strings from the same hash-verified original; the measurement (`originalTextChars`) stays `-layout`-only. Review found the first pass screened default order only when the `-layout` grant differed, so a clean `-layout` page could accept a grant while the intake-order page tripped the matcher. `pageExtractions()` now extracts **both** renderings, screens **both** for privacy, and only then accepts an exact grant/quote; all three callers use it (rights page, passage verification, grant discovery), so neither order can launder the other. The matcher itself is unchanged (exact grant equality, no normalization), and `verifyResolvedRights` still reports a page privacy hit as its own `Rights page privacy refusal` (`privacy-screening-failed`).
- Root cause of the remaining **1** record (`permission-unverified` → reclassified `privacy-screening-failed`): the INESSS grant sentence matches exactly on the verified rights page (layout, stored quote equals the matched grant), but the page trips the `PATIENT_NAME` heuristic, so the rights check refused for privacy. This is a **privacy screening** refusal, not a missing permission; the matcher was **not** loosened. Needs qualified privacy review before any migration.
- Remaining **3** `original-unverified` OPQ records: their legacy `rightsEvidence` has only `segment/quote/url/locator` — no `originalSha256`/`pageNumber` (top-level `policy` is present) and the folder has no `publication-original.pdf`. The exact original is already present and independently verifiable: `data/opq-excerpts/<delegation|prescription|substitution>-*.pdf` is byte-identical to the intake-receipt-bound wrapper hash, the OPQ grant sentence is exactly on page 2, and the published passages verify on their claimed pages. A read-only probe confirmed all three: the single segment-embedded `Original PDF SHA256` equals the staged excerpt file hash, `segment.pageNumber` is 2, the stored `rights.quote` matches the exact grant in both extraction orders, and every payload passage verifies on its claimed page (2/23/5) against that excerpt. The current canonical path (`resolve-opq-source.mjs`) writes the same `pageNumber: 2` + `originalSha256` for comparable records, so this is legacy state from an older route, not an active new-record bug. In-place repair is **not** permitted: the published payload binds `reuseEligibilityHash`, so editing eligibility invalidates the payload. A reviewed migration-input derivation (receipt-bound original hash + exact-quote page, then all existing checks) is the remediation; the owner subsequently authorized it and the implemented, unapplied repair is described in the top section.
- Owner-approved bounded apply: `migrate-legacy-accounting.mjs --apply` ran with no worker running and free batch/budget locks, re-verified every pending record under those locks (receipt, source/eligibility binding, original hash/page, exact permission and **both-mode** privacy, exact page quotations, finite measured size, payload hashes, exact SWM readback), wrote the private `0600` manifest `data/migration/legacy-accounting-2026-11-08T20-31-08-433Z/manifest.json` (dir `0700`) **before** any sidecar, and created exactly **10** new `publication-accounting.json` sidecars (`wx`, `0600`). Independent pre/post SHA-256 of every file in the 19 published folders: 192 → 202 files, exactly **10 added and 0 changed or removed**; historical payloads, eligibility, source, receipt, original and the 5 existing sidecars are untouched. A post-apply read-only dry run is idempotent at **0 eligible / 15 already-migrated / 4 blocked** (`1 privacy-screening-failed`, `3 original-unverified`), exit 0. The real global budget reader still fails closed with `Immutable publication accounting missing`, so publication remains blocked by those 4; nothing was published, rewritten or re-shared, and no WM/SWM write occurred.
- Verification: **423/423 `npm test`** on normal and clean HOME, `npm run check` exit 0, `git diff --check` clean. New regressions use a synthetic two-column `pdftotext` whose default and `-layout` outputs differ: the passage verifies in either exact mode, an inserted extra space or changed word is still refused, an out-of-range page is refused, measurement stays on `-layout`, a grant found only in the intake extraction resolves while a longer excerpt is refused, a page privacy hit yields the typed privacy refusal/category, and either rendering containing an identifier refuses the grant, the passage and the staged eligibility record even when the other rendering carries the exact grant.
- Natural outcomes and timers (UTC): after the apply checks, `aipharmagent-ingest.timer` and `aipharmagent-curator.timer` were resumed (`enabled`/`active`); the check timer and MCP stayed `enabled`/`active`. Curator cadence is the existing 1 min (next observed `2026-11-08T20:33:02Z`), ingest next `2026-11-09T01:05:46Z`, check next `2026-11-09T05:16:55Z`. One natural curator cycle ran `20:32:00.108Z`–`20:32:01.585Z` with `status:"deferred-attention"`, `ok:true`, `errors:[]`, `reviewed:227`, `published:0`, `blockedIntegrity:0`, `publicationAttention:19` (the global budget gate still fails closed on the 4 residual records). No natural ingest run exists since the `18:58–19:01Z` failure; the 4 hard privacy deferrals still retry at **2026-11-09T07:42:47.609Z** (future, not forced). Public HTTPS `/health` 200, unauthenticated `POST /mcp` 401, `/status` still `pipeline.status:"failed"` with `7` critical / `5` degraded / `485` stages at `lastCompletedAt 2026-11-08T19:01:04.094Z` and `sharedClinicalReady:false`; readiness is `operationalReady:true`, `evidenceRetrievalReady:true`, `clinicalReady:false`, `ready:false`. Durable quarantine stays **1 active / 0 released**. Not green: **4** records remain blocked (`3` OPQ without `originalSha256`/`pageNumber`/`policy`, `1` privacy), so publication stays closed; no publication, clinical or legal claim.
- OPQ next work is now implemented as an unapplied patch (see the top section); the one privacy record remains blocked.

## Public pipeline status truthfulness — 2026-11-08 (approved and deployed)

- Bug: `status.mjs` rejected any foundation report with more than 100 stages, so the actual **485**-stage natural run published `pipeline.status:"unavailable"` with null counters, hiding the real failures. An intermediate attempt added a 1000-item producer cap; that cap is **removed**. The foundation keeps its approved behaviour, budgets and cadence and processes every curated item.
- Status semantics: the reader accepts any aggregate stage array within the existing **8 MiB** `optionalJSON` read bound (no arbitrary stage-count cap) and reports `status:"failed"` whenever any **critical** stage exists (`!ok` without an expected `degraded` mark, exactly the CLI exit predicate), with separate `criticalStages` and `degradedStages` counts and `totalStages`. `completed` requires zero critical and zero degraded stages; `degraded` requires zero critical and at least one degraded. Malformed stages, invalid timestamps and oversized files remain `unavailable`; no stage detail is exposed.
- Connected website: `site/site.js` accepts `completed`/`degraded`/`failed`, renders `Cycle en échec|dégradé|terminé`, and shows `X échecs · Y dégradées / Z`; `site/index.html` labels the row "Étapes en échec ou dégradées". An incomplete old-shape payload is not rendered, so no false total.
- Release: the independently approved 11-file tree at base `2f2586135b6d77679cca219d1d8d1f5ce4f5bda1`, fingerprint `8c3fe025bd9f3d4158122397aaee2c4f5c3d62378f3d2ad753d4ef2c896fd718`, was committed as `091477834ce1170d1adbdaf6f0bf02720d336e16` and pushed to the private `main`; local and remote HEAD match and the tracked tree is clean. Code was unchanged after review (**420/420** tests on normal and clean HOME, `npm run check` and `git diff --check` clean; synthetic browser harness 96 checks, 0 failed).
- Deployment: only `aipharmagent-mcp.service` was restarted to load the new reader (`active`/`running`, `Result=success`, `NRestarts=0`, new PID 996444, same unit and ExecStart); no daemon, node-runtime or unit change. Live `GET /health` is 200 and unauthenticated `POST /mcp` is 401 on both the bridge and public HTTPS. Live `GET /status` (public HTTPS) returns `pipeline: {status:"failed", lastCompletedAt:"2026-11-08T19:01:04.094Z", criticalStages:7, degradedStages:5, totalStages:485}` and `sharedClinicalReady:false`, matching the current `data/discovery/last-loop.json`; counts are not invented or cached.
- Public assets: only `index.html` and `site.js` were copied to `/root/npm/data/aipharmagent.com/`; live source bytes match (`index.html` `59e7127d…`, `site.js` `572634d7…`) for both plain and cache-busted HTTPS requests (`index.html` `cf-cache-status: DYNAMIC`, `site.js` `EXPIRED` then revalidated to the new bytes; no global purge, config or CSP change). The previous live copies were backed up privately at `data/deploy-backups/site-20261108T195929Z` (`0600` files plus `SHA256SUMS` manifest) for rollback. No other public file or private folder was copied.
- Live UI verification (read-only, no writer call or browser storage): the synthetic harness passed **96 checks, 0 failed**, and a live HTTPS Chromium pass over the deployed page passed **26/26** at 1440/390/320 px: real counters `7 échecs · 5 dégradées / 485`, `Cycle en échec` label, clinical non-claim text, one `h1`, skip-link focus and keyboard resolution to `#main`, no page error and no horizontal overflow; only the optional Cloudflare beacon was blocked. `sharedClinicalReady` remains false.
- Timers and natural outcome: all three timers are `enabled`/`active`. The ingest timer was resumed only after these checks under its unchanged `OnUnitInactiveSec=6h` (+ up to 5 min jitter, `Persistent=true`) cadence; with `TZ=UTC` its next due is **2026-11-09T01:03:25Z**, so **no natural ingest outcome exists yet (pending)**. No manual pipeline, source, model or publication run was triggered.
- Unchanged boundaries: the `0600` collector state/quarantine (1 entry), the 5 legacy accounting sidecars with their private manifest, the 14-record global block and the 4 old hard `intake-privacy-block` deferrals (next natural typed retry **2026-11-09T07:42:47Z**, not forced) were not modified. `permission-unverified`, external 403/source rights, clinical correctness and backups remain unverified; no all-errors-fixed, clinical or legal claim.

## Deterministic PDF measurement, accounting attention propagation — 2026-11-08 (reviewed and deployed)

- Status/base: reviewed 9-file tree based on `e6727e8` (deployed code `55e8998`), tracked/full fingerprint `a3b59507a5039321ee13258d702a2d224bd3f5107f59b04dac0434865b410420`, **418/418** tests on normal and clean HOME. Committed as `28229a9d7b6b84624e7df1f62aa08a875fae26ed` and pushed `main` to the private `brxtrac/aipharmagent-cg` remote; local and remote HEAD match and the tracked tree is clean. The two timers were resumed after the commit and are `enabled`/`active` (check stays `enabled`/`active`); no unit, MCP process or public asset was restarted. No manual pipeline/model/source/publication/graph run; the only live DKG access is read-only SWM verification from the migration dry run.
- Root cause of the ±1 measurement: the three hand-rolled spawn readers in `scripts/resolve-source-reuse.mjs` (`pdfinfo`, page `pdftotext`, whole-document `pdftotext`) decoded each stdout pipe chunk with `chunk.toString('utf8')`. If a multi-byte character is split across a pipe chunk, each fragment becomes U+FFFD, changing the string length and potentially corrupting an exact quote. A private-original probe (no source text retained) showed the raw tool output byte-identical in 60/60 runs (same hash and byte length), the old per-chunk decode returning **29467 in 5/60 and 29468 in 55/60**, and one whole-buffer decode returning **29466 in 60/60**. Temporary-file collisions, output truncation, chunk reordering, tool metadata/runtime and resource errors were checked and are not involved.
- Deterministic contract (deployed): one exported `decodeUtf8Chunks` helper accumulates the complete child output and decodes once; all three readers use it. Exact page/quote verification therefore stays exact (it can only improve); the measured whole-document length is stable. Stored `originalChars` values created by the retired decoder may exceed the deterministic measurement (that decoder could only inflate), so verification accepts `measured <= stored` and uses the **measured** value for every component cap; a stored value below the measurement is refused. No fuzzy whitespace tolerance, no quote invention, no cap increase: on the one affected record the deterministic limit is 7366, not the stored-value 7367.
- Compatibility/immutability: no historical payload, receipt, eligibility or accounting sidecar is rewritten. The five applied sidecars remain valid (four measure exactly; one stores 29468 vs measured 29466 and is accepted as the upper bound). The migration dry run is idempotent at **0 eligible / 5 alreadyMigrated / 14 blocked** with the same legacy categories, and an existing sidecar with a larger stored size is treated as already-migrated and left byte-identical; a lowered stored size is an `accounting-conflict`. Ten repeated real-original measurements are now stable for all five applied records.
- Tests added (working tree, 418 total): every split position of a multi-byte string and single-byte chunk arrays decode identically; a fake chunked `pdftotext` with a multi-byte split proves deterministic measurement, exact page/quote verification, a tampered hash refusal, upper-bound acceptance, below-measurement refusal and identical child-process repeated lengths; the publisher component cap uses the measurement not the stored claim and a new payload copies the immutable accounting value for its binding field; the migration accepts an inflated historical value, records the measured size, is idempotent, never rewrites the sidecar and refuses a lowered value; the known residual accounting block is `blocked`/`integrity:true`/CLI exit 0; a present accounting identity, under-measured size, invalid schema or eligibility size below the measurement is a hard `publication-accounting-mismatch` (single-slug and batch exit 1, hard deferral persisted, a later genuine-missing soft block cannot downgrade it), while a genuine ENOENT sidecar is the soft `publication-accounting-missing` attention; a known legacy attention stage does not fail the foundation loop.
- Foundation failure diagnosis (observed 18:58 run): **12** failed stages = **7 critical + 5 degraded**. Critical: `collect` (the 4 pre-existing hard `intake-privacy-block` deferrals, not yet due), five `publish-eligible` `publication-accounting-missing` (the known 14-record global residual thrown as an error), and one `permission-unverified` (present-artifact permission failure needing manual evidence). Degraded: five `resolve-source-reuse` privacy/copy categories. The five residual blocks are the known legacy attention condition and now propagate as blocked integrity attention, not as an operational failure; a present mismatched accounting stays hard, and `permission-unverified` stays critical. Expected post-fix propagation (not yet observed): 2 critical (collect, permission-unverified), 5 attention, 5 degraded, 0 published.
- Four hard privacy deferrals: no state change was made. Evidence: the historical collector mapped `/Possible PHI|privacy/i` to `intake-privacy-block`; the only `Possible PHI` throws in the historical intake are the three pre-write boundaries (PDF metadata, extracted text/source, raw-source fields) that run before the inbox directory/write; the three new refusals in the natural run carry exactly those static pre-write messages; the four URLs' previously recorded document folders are absent (separate state drift). Residual uncertainty: a DKG/transport error message containing the word "privacy" could theoretically map to the same category after writes, and persisted state does not retain the message, so a reclassification is not proven. The approved path is the natural typed retry at the next due time, **2026-11-09T07:42:47Z**; until then this remains pending, not fixed.
- Deployment and natural outcome: one bounded natural curator cycle ran 2026-11-08 19:35:54–19:35:55Z with `status:"deferred-attention"`, `ok:true`, `errors:[]`, `blockedIntegrity:0`, `publicationAttention:19`, `deferredPublications:21`, `published:0`, `reused:0`, `reviewed:227`; no publication failure category. The ingest timer was resumed but is next due **2026-11-09T01:05:40Z** (2026-11-08 20:05:40 EST; 6-hour schedule), so no natural ingest outcome exists yet (pending, not fixed). The 14-record global block, the 4 old hard `intake-privacy-block` deferrals (next natural typed retry **2026-11-09T07:42:47Z**), and the present `permission-unverified` legacy gate are unchanged; no publication success or all-errors-fixed claim.
- Handoff: committed changes in `scripts/resolve-source-reuse.mjs`, `scripts/publish-eligible.mjs`, `scripts/migrate-legacy-accounting.mjs`, `test/resolve-source-reuse.test.mjs`, `test/publish-eligible.test.mjs`, `test/migrate-legacy-accounting.test.mjs`, `test/foundation-loop.test.mjs` and these docs. Committed and pushed; both timers were resumed under their normal guards, and no unit/MCP/public-asset change was required. Optional follow-up only with stronger evidence: a reviewed, audited, targeted classification of the four privacy records (no broad category rewrite, no backoff deletion). The 14-record global block, external 403/rights gates, clinical correctness and backup/restore remain unverified.


## Controlled rollout: quarantine entry, narrow state correction, accounting apply, timers — 2026-11-08 (reviewed and applied)

- Approvals and tree: independent review approved the exact `c2bcdee803082456443934cd31584a1977dddd8d`-based 21-file tree (tracked diff `dc9dbd3b46104c3563cb1e50ba052bc570b517ebcdcd5d1d6e7b96c111c80528`, full tree `4ad594a89cd8a397838a6376d8e50e6113457339daead8e6fb00a9c5c375f5f1`, 411/411 tests). The same fingerprints were recomputed locally before staging; only the approved 21 paths were added (no `.env`, `data/`, `inbox/`, private or plan files). Secret hygiene review found only commit hashes, fingerprints and prose terms, no credential values. Committed as `55e899846adac43e2998ad2ebcd2d09279389f1c` and pushed `main` to the private `brxtrac/aipharmagent-cg` remote; local and remote HEAD match and the tracked tree is clean. Scheduled units execute the working tree, so no unit, MCP process or public asset was restarted or copied.
- Durable quarantine (owner-approved single exclusion): the exact MSSS navigation-only URL (canonical URL SHA-256 prefix `23d0d1eda1`, slug prefix `official-23d0d`, folder `data/quarantine/official-23d0d-2026-11-04`) was added with the reviewed `scripts/quarantine.mjs add` path. The add verified the exact canonical URL, slug, intact private source receipt/artifact and collector-state slug binding inside the disposition `flock`, then committed `data/collector/quarantine.json` (`version:1`, **1** active entry, **0** released, mode `0600`). Owner/reason are bounded and recorded; no source, receipt, original or artifact was modified and no live fetch was made. The reviewed synthetic regressions (no fetch/intake for direct or rediscovered quarantined URLs, reload persistence) pass 8/8.
- Narrow state correction: a private pre-change backup (mode `0700`/`0600`, no secrets or source text) was written first at `data/backups/quarantine-apply-20261108T185418Z/` (`collector-state.pre.json` SHA-256 `9f272b6906a7112a74ab3611fa8d8dcd568ca6dff35c150181187a28cf564b53`, plus `manifest.json`). Under the shared disposition lock, with the external `verifySourceReceipt`/`officialUrl`/`quarantineKey` primitives and `verifyIntakeCheckpoint`, the actual intake checkpoint was confirmed **ENOENT**, the quarantine binding was re-verified, and exactly one persisted failure entry for that URL was changed from `receipt-integrity` to the derived `checkpoint-missing`. Count, backoff `until`, `failed`, `documents`, `attempts`, all other failures and the file serializer format are byte/semantically unchanged (verified by structural diff); the full old entry and evidence are preserved in `state-correction.audit.json` (`0600`, SHA-256 state before `9f272b…`, after `01861bcb3b1f2d917c0add1aa14cd9fee4b7d780d831696cc032b26e6864ac3e`). No blanket clear, no deletion and no unrelated edit was made; the reviewed suppression predicate now holds for that exact bound entry.
- Legacy accounting apply: the read-only dry run re-verified **19** scanned, **5** eligible, **14** blocked (`10 passage-mismatch`, `1 permission-unverified`, `3 original-unverified`). `--apply` acquired the publication batch and budget locks with no worker running, re-verified every pending record under those locks (receipt, source, eligibility, original hash/page/permission/quote/size, exact historical payload identity and exact SWM), wrote a private `0600` manifest at `data/migration/legacy-accounting-2026-11-08T18-55-46-825Z/manifest.json`, and wrote **5** write-once `publication-accounting.json` sidecars (`0600`, standard schema, `historicalPayloadHashes` equal to the folder payloads). No payload, receipt, eligibility, source, original or graph was rewritten or re-shared. Independent pre/post SHA-256 comparison of all 19 folders shows exactly 5 added files and **0** changed or removed files. Repeated dry runs return **0 eligible / 5 alreadyMigrated / 14 blocked**, and a temp-copy simulation of the applied folders (production untouched, real SWM) is idempotent and accepted by the real budget reader 5/5.
- Measurement boundary found: `pdftotext -layout` is not fully deterministic for one applied original (text length 29467 vs 29468, observed 1–2 times per 20 runs). Strict char equality therefore intermittently reports `eligibility-chars-mismatch` in the dry run and would intermittently fail the publisher's `Original artifact size mismatch` once the global block is resolved. The sidecar records the stored eligibility value (29468, 19/20 measurements) and no rewrite was made; this is a pre-existing measurement nondeterminism in the reviewed primitive, needs a reviewed fix (deterministic normalization or a documented bound) before the block is opened, and does not affect today's globally blocked publication path.
- Global block remains: the **14** unverifiable legacy records stay unaccounted and untouched; no missing originals were acquired, no quote/permission/publication gate was relaxed, and no historical asset or remote evidence was deleted. Publication is still globally blocked. Manual owner decisions remain for those 14 plus the 403/rights and backup/restore boundaries.
- Timers and natural outcomes: `aipharmagent-curator.timer` and `aipharmagent-ingest.timer` were resumed (`enabled`/`active`) after the verified apply; `aipharmagent-check.timer` stayed `enabled`/`active`. One bounded natural curator cycle ran 18:58:31–18:58:33Z with `status:"deferred-attention"`, `ok:true`, `errors:[]`, `blockedIntegrity:0`, `publicationAttention:19`, `reviewed:227`, `published:0`. One natural ingest run ran 18:58:40–19:01:04Z and finished exit 1: collector `failed` with `source-http-403` ×2 and `source-size-limit` ×1 (expected acquisition refusals, soft) plus `intake-privacy-block` ×3 persisted soft (`failed:false`) under the new typed contract and the 4 pre-existing hard pre-write privacy refusals still deferred to their next due time; foundation 485 stages, 12 failed, 5 degraded, with `publish-eligible` `publication-accounting-missing` ×5 and `permission-unverified` ×1 (known legacy attention), `resolve-source-reuse` degraded privacy/copy categories, and **0** published, reused or promoted. The exit 1 is carried by the same pre-existing hard failures, not a new category, so the timers remain enabled under their normal guards. Natural acquisition may fetch allowed catalog sources under the usual privacy gates; no manual pipeline, model, source or publication run was triggered.
- Rollback/recovery: state is restorable from the private pre-change backup plus the audit; the quarantine entry can be released with the reviewed `quarantine.mjs release` (owner/reason preserved); the five new sidecars are reversible only by an owner action against the manifest after confirming no publication used them (none did). Timers can be stopped gracefully without killing a worker. Unverified: the 14-record block, external 403s/source rights, clinical correctness, backup/restore, and the measurement determinism above; no publication success or clinical readiness is claimed.

## Durable quarantine, privacy-attention contract, and legacy accounting dry run — 2026-11-08 (reviewed and applied; see the rollout section above)

- Scope/base: the independently approved 12-file tree at base `c2bcdee803082456443934cd31584a1977dddd8d`, fingerprint `892e4107c3970833b7888e62b16e99180bd194052d386cf18690144e6d3aa0c9` (377 tests) was preserved. This pass adds only the owner-approved scope: explicit durable quarantine, typed pre-write privacy attention, and independently verified legacy-accounting dry-run/apply tooling. No commit, push, deploy, restart or timer resume. No production quarantine entry, accounting file, graph write, model call or source acquisition was performed. The only live DKG access was read-only exact SWM verification as part of the migration dry run, using the already-authorized explicit private env; no token, URL list, quotation, original, patient data or raw source text was written here.
- Quarantine: private `data/collector/quarantine.json` (version 1, active entries keyed by the exact canonical URL hash, append-only released audit). `collect.mjs` validates it before discovery/acquisition and skips matching seeds or rediscovered links; a missing file means no exclusions, while malformed/wrong-binding/symlinked/oversized/unknown state fails closed before any fetch. The disposition `flock` is held for the whole collector acquisition/intake section, so an add/release cannot commit mid-run and a collection started after the commit sees the exclusion. `add` verifies the source/receipt/URL/collector-state slug binding **inside** the shared lock immediately before commit, so a collector that changes the slug while an add waits makes the stale add reject. Released entries preserve the original owner/reason and add separate release owner/reason. A quarantined direct seed's persisted failure is counted; only an exact bound `checkpoint-missing` is suppressed, while a stale `receipt-integrity` or slug mismatch remains hard. `scripts/quarantine.mjs add|release|list` requires an explicit owner/reason. No production disposition entry was created. The earlier one-key collector-state deletion remains withdrawn; stale checkpoints are never deleted as repair.
- Privacy attention: `intake.mjs` now throws the actual exported `IntakePrivacyRefusal` (`intake-privacy-block`, `preWrite:true`) only at the pre-write metadata/text/raw-source PHI boundaries. `collect.mjs` uses `instanceof` (not a name/category shape), degrades only that typed refusal (soft persisted `unresolved` with 24 h privacy backoff), leaves arbitrary message-text privacy, forged typed fields, post/partial-write failures and integrity/OCR/limit failures hard, and permits only a prior hard `intake-privacy-block` to become the same typed soft refusal; a privacy refusal cannot erase a different hard integrity category. The PHI matcher and all source/original privacy gates are unchanged. The four observed pre-write privacy refusals therefore remain hard until the next typed attempt under the revised contract; no production run was made.
- Migration dry run (read-only): scanned **19** published folders; **5 migration-eligible**, **0 applied**, **14 blocked** (`10 passage-mismatch`, `1 permission-unverified`, `3 original-unverified`). The eligible five are 2 INESSS records and 3 OPQ records (two OPQ prescription records share one original); every eligible record passed local receipt/source/eligibility/original hash/page/permission/quote/privacy/size checks, exact historical payload hash/receipt checks and exact SWM readback. The 3 OPQ records have no `publication-original.pdf`/`rightsEvidence.originalSha256`; the 10 INESSS payload quotations are not exact substrings of the independently extracted current original page; one permission notice does not match exactly. No accounting, source, original, receipt, eligibility, payload or graph state was written. The five eligible sidecars are now readable by the actual budget reader only through the new independent legacy binding; a temp-copy simulation (production untouched, private temp files removed) applied all five and the real reader accepted all five, but no production sidecar was applied and no live publication was attempted. Even applying them would leave the residual-accounting global budget gate closed because the 14 blocked legacy artifacts still lack accounting; no publication unblocking is claimed.
- Migration tooling: `scripts/migrate-legacy-accounting.mjs` uses the existing `verifySourceReceipt`, `verifyResolvedRights`, `verifyOriginalPassages`, `originalTextChars` and `payloadHash`/`triplesForEntity` helpers. `--dry-run` is read-only. `--apply` requires the existing publication batch/budget locks, re-verifies all pending records under those locks, writes a private `0600` manifest under `data/migration/legacy-accounting-<timestamp>/`, and writes only a standard write-once `publication-accounting.json` (`version`, `sourceHash`, `url`, `originalSha256`, `originalChars`, `historicalPayloadHashes`) per independently verified record. It never rewrites payloads/eligibility/receipts/source/originals and never writes WM/SWM. Existing mismatched accounting is refused, not overwritten. A partial/crashed apply resumes idempotently; rollback is an explicit owner action limited to manifest-listed newly created sidecars after confirming no publication used them. The publisher's real budget reader now requires the exact committed receipt for committed assets and re-checks exact SWM for **every component payload independent of payload format**: editing or deleting `historicalPayloadHashes`, deleting the receipt, or adding fabricated new-style `reuseOriginal*` fields cannot select a weaker path. Before the component cap it also reconciles the **complete** committed SWM ledger against the inbox-wide local ledger using one bounded read-only scan (20k triples, fail-closed above), so a renamed never-shared subject, a deleted payload+receipt, or rewritten accounting/source URL+hash aliases cannot exclude the old remote spend and refund it. Each local payload must additionally bind to its folder's independently verified accounting/source/original (payload `sourceDocument`/`reuseRightsUrl`, declared `sourceHash`, declared `reuseOriginalSha256`), so relocating an unchanged committed payload into a different URL/hash component is rejected instead of assigning spend by directory, while a relocation that preserves the verified identity is still counted in the original component. **Every record with payloads is validated globally before component selection** — strict legacy evidence (eligibility/rights/original binding, provenance, receipt, passages), new-style binding, ownership and exact SWM — so re-keying a migrated legacy original's source/accounting hash cannot drop its 50 characters out of a shared original/hash component and refund the other URL. `historicalPayloadHashes` is now a required historical **subset**: each bound payload must still exist and pass the strict legacy checks, and additional independently verified new-style or pending payloads in the same folder are allowed and counted without rewriting the binding. A genuinely pending no-receipt payload may be absent from SWM and remains conservatively counted; a committed receipt with absent/mismatched SWM fails closed. Consequence: deleting or renaming a local folder whose payload is still committed in SWM blocks publication until the ledger entry is restored or explicitly resolved. Legacy assets additionally require the accounting binding membership/set equality, current eligibility hash, original permission/page/privacy and re-extracted passages. No asserted legacy flag, partial field set, edited sidecar/eligibility or locally rewritten payload/receipt is accepted. The manifest is audit/backup only, not the authority. A temp-copy simulation (production untouched) accepted the five dry-run-eligible records in one run; apply re-verification still aborts on any mismatch.
- Verification of this tree: **411/411 `npm test`** on normal HOME and again with a clean HOME; `npm run check` exit 0; `git diff --check` clean. The publisher/worker test graphs now answer the whole-ledger query from actual shared state, so connected tests exercise the reconciliation instead of bypassing it with an empty result. New regressions cover quarantine canonical identity, malformed/oversized/symlinked state fail-closed, no fetch/intake for direct or rediscovered quarantined URLs, reload persistence, add/release binding/audit/release-attribution, concurrent add-vs-collector lock exclusion, quarantine-aware suppression of only bound `checkpoint-missing` while stale receipt-integrity/slug mismatch stays hard, typed pre-write privacy degradation with no inbox write, forged-shape/message/post-partial-write hard failures, prior-hard preservation and narrow privacy-contract softening, migration eligibility vs blocked categories (missing original, copy prohibition, wrong quote/page, receipt/hash/SWM mismatch, absence, truncation, existing conflict), actual budget-reader integration for legacy sidecars with tampered accounting/eligibility/residual-global-block checks, fabricated new-style downgrades by editing/deleting the binding or receipt, a fully renamed never-shared subject and rewritten URL/source-hash aliases that still leave remote history local-ledger-missing, payload relocation into another URL/hash component rejected by verified-ownership binding (a same-identity relocation still counts in the original component), a mutated legacy original that rewrites source/accounting hash still rejected before component selection so a shared original/hash component cannot be split or refunded (no remote write), a migrated folder accepting additional verified new-style/pending payloads without rewriting the binding (unrelated components unaffected), genuine new-style plus pending crash retry, write-once/idempotent/partial/rollback/concurrent-lock behavior, and post-plan source-change abort. No natural run, apply, publication or clinical readiness is claimed.
- Timer/worker state unchanged from the prior stop: `aipharmagent-curator.timer` and `aipharmagent-ingest.timer` are `enabled`/`inactive`; `aipharmagent-check.timer` is `enabled`/`active`; no worker was running. Rollout and any `quarantine add` or migration `--apply` require independent review first.


## Ingestion failure root causes and classification fix — 2026-11-08 (unreviewed, not deployed)

- Scope/base: single builder on clean `main` `c2bcdee803082456443934cd31584a1977dddd8d`. No source acquisition, model, publication, graph or DKG run; only private runtime metadata, hashes, tool exit codes and aggregates were inspected. No `.env`, token value, original text, quotation or patient data was read into context. No commit, push, deploy, restart or timer resume.
- `receipt-integrity` ×1 was **not** a receipt or payload mismatch. The collector hit `ENOENT: lstat` while verifying the unchanged checkpoint slug `official-23d0d-…`. That source was deliberately moved intact (payload, receipt, attempt, extracted text) to `data/quarantine/official-23d0d-2026-11-04/` on 2026-11-04 as a navigation-only MSSS page with no reuse grant; `data/collector/state.json` still mapped its public MSSS URL (URL SHA-256 prefix `23d0d1eda1`) to the now-missing inbox slug. This is local state drift from the manual quarantine, not corrupt evidence. The collector correctly refused to repair or re-intake it.
- `original-inspection-failed` ×1 was an explicit **rights refusal misclassified as a tool failure**. The INESSS source `official-5c343-…` is a 6-page PDF with `pdfinfo` exit 0 reporting `Encrypted: yes (… copy:no …)`; `pdftotext -layout` succeeds on every page. The old combined metadata check threw `PDF page count, permissions or privacy refusal`, which the resolver mapped to the critical `original-inspection-failed` category. No invalid PDF, conversion, filesystem or DKG error was involved; no network retry was performed (the local private `raw.pdf` was inspected read-only).
- The four `intake-privacy-block` errors are expected hard privacy refusals and were not changed. All four matched only the `PATIENT_NAME` heuristic (no identifier/date-of-birth match). Two matches are lowercase `patiente` followed by a capitalized word that also occurs lowercase elsewhere (likely French prose false positives); two are capitalized `Patient(e)` plus a capitalized token whose name/common-noun status cannot be established without qualified review. The privacy matcher was deliberately not loosened.
- The two RAMQ `source-http-403` errors are expected acquisition refusals; no bypass was attempted.
- Implemented: `pdfMetadataIssue` separates explicit `copy:no` (new `original-copy-prohibited`, an expected rights refusal), undocumented encryption copy allowance (`permission-unverified`), metadata privacy refusal (`privacy-screening-failed`), invalid page metadata (still hard `original-inspection-failed`) and a genuine `pdfinfo`/`pdftotext` failure (still `original-inspection-failed`). It reads the captured `Encrypted:` permission field only; title/subject strings cannot spoof a copy prohibition, while decoded metadata PHI still fails closed. Foundation and curator loops degrade only the expected rights/privacy categories; the publisher now preserves differentiated **hard** verification failures (`original-copy-prohibited`, `original-inspection-failed`, `privacy-screening-failed`, `permission-unverified`, `original-artifact-mismatch` for a present tampered artifact) and keeps the narrow soft `original-artifact-missing` attention only when `publication-original.pdf` is genuinely absent (ENOENT) or a legacy grant never had it. A present file that cannot be read/verified is not downgraded to missing. `collect` now distinguishes a missing checkpoint (`checkpoint-missing`, still hard, 6 h backoff) from an existing receipt/payload that fails verification (`receipt-integrity`, still hard). No gate was relaxed, no artifact repaired, no category renamed to green.
- Connected caller fix: `foundation-loop.mjs` previously applied the resolver refusal allowlist to every stage, so a publisher hard failure with the same `{status:"failed",category:"original-copy-prohibited"}`/`permission-unverified`/`privacy-screening-failed` shape would set `degraded:true` and let the CLI exit 0. Category-based degradation is now restricted to `resolve-source-reuse`; the publisher shape stays critical and the loop exits 1. Explicit `status:"degraded"` (collector) is preserved for all stages. The final CLI predicate is exported as `foundationExitFailure` and covered by a regression that compares both actual stage shapes.
- Verification of this tree: **377/377 `npm test`** on normal HOME and again with a clean HOME; `npm run check` exit 0; `git diff --check` clean. New regressions cover metadata copy refusal vs unverified copy permission vs privacy vs invalid page data vs tool failure; a spoofed `Subject: copy:no` with `copy:yes` stays permitted; copy/page/tool failures are hard publisher/batch failures with persisted `hard:true` deferrals and zero remote calls; a genuinely missing legacy artifact stays soft `original-artifact-missing` attention; a present tampered artifact is a hard `original-artifact-mismatch`; resolver refusals degrade while identical publisher failures stay critical through the final CLI predicate; plus `copy` refusal degradation in both loops and missing-checkpoint vs receipt-mismatch collector categories. No natural run after the fix; no pipeline/publication success is claimed.
- Runtime quarantine handling: the proposed one-key collector-state deletion was **withdrawn** after review because it would erase the quarantined disposition and permit later rediscovery/re-intake. No state, quarantine, receipt or artifact was deleted or rewritten. A bounded durable-quarantine mechanism (an explicit, reversible collector-level exclusion/acknowledgement with an owner-visible reason) remains **pending an owner decision**; do not implement it or mutate live state until then. Owner questions: (1) should a quarantined public URL be permanently excluded from discovery/collection, or only acknowledged until the next manual review; (2) where should that disposition be persisted so a backup/restore cannot silently re-enable it; (3) who may add/remove it, and what audit label/owner metadata must it carry; (4) should the current MSSS URL be covered by that mechanism once implemented, rather than by deleting state now. Until then the collector remains hard-failed on the stale checkpoint.
- Contract questions for owner (no change made): (1) the four pre-write `intake-privacy-block` refusals are hard failures under the current documented contract; should that contract be changed so expected pre-write privacy refusals are degraded/attention instead of failed, and if so under which exact predicate and audit label? (2) Should the `PATIENT_NAME` heuristic be narrowed after qualified privacy review (it appears to match French prose `patiente` + a capitalized word), or should all four remain blocked? Neither question may be resolved by a builder shortcut or by weakening the matcher.
- Legacy publication accounting: the 19 published records without write-once `publication-accounting.json` remain fail-closed. Separate owner decision is still required. Verifiable options, none executed: (a) keep the strict global block (current); (b) per-folder manual verification of original hash/size/pages, receipt/payload and published payload, followed by a signed-off metadata record — this is evidence generation and needs owner authorization; (c) a one-time migration tool would still need exact independent re-measurement, not reconstruction from claims. Do not treat missing historical spend as zero, reconstruct provenance or relax the gate.
- Timer/worker state: before this pass curator/ingest/check were `enabled`; curator and check `active`, ingest `inactive` (last service failed). Because the curator loop executes the changed resolver, `aipharmagent-curator.timer` was stopped before editing and remains `enabled`/`inactive`; no curator service was running. `aipharmagent-check.timer` was left active; `aipharmagent-ingest.timer` remains `enabled`/`inactive`. No service restart, commit, push, deploy, lock deletion or timer resume. Rollout must re-enable the curator timer only after independent review.


## Failure classification and publication-queue repairs — 2026-11-08 (reviewed and deployed)

- Scope: diagnose the observed curator `ok:false`/`publication-backlog-failed` exit 1 and ingestion exit 1, then make the smallest reliability fix with tests. No live source, model, publication, graph or credential run was performed. Private runtime was inspected only through bounded metadata, hashes, fixity checks and aggregate error categories; no token, source quote, original or patient data is recorded here.
- Sanitized evidence: the curator service rotated two empty-proposal folders through its four-folder publication batch roughly every fifth cycle. Journal cycles at 01:12, 01:13, 01:18 and 01:24 EST recorded `ok:false` with `publication-backlog-failed`; other cycles recorded `ok:true`. A read-only local reproduction over the 21 folders holding a publication eligibility record returned exactly: **15** `blocked`/integrity/`publication-accounting-missing`, **4** `blocked`/integrity/`original-artifact-missing`, **2** `blocked`/expected/`no-candidates`. The two `no-candidates` folders were the recurring false failure: `prepareReview` threw a plain error, the batch counted it as `failed`, and the CLI exited 1.
- Ingestion exit 1 had a separate cause: the last completed run at 2026-11-08T00:41Z recorded collection errors `http-403` ×2, `OCR cap exceeded` ×4 and `privacy refusal` ×1, plus five source-local `resolve-source-reuse` failures whose exception text was swallowed. The 403s are acquisition refusals; the OCR/privacy errors occur at intake and must remain hard failures; the resolver failures were unclassified. The old binary exit rule conflated these boundaries. No local receipt or state corruption was found.
- Important unresolved integrity boundary: the 19 legacy published records have an original PDF, eligibility, payload and receipt but no write-once `publication-accounting.json`; four also fail earlier original-artifact verification. The strict budget scan fails closed globally while any residual legacy artifact lacks accounting, so **new publications are also blocked** until this is resolved. No accounting, eligibility, payload, receipt or source was reconstructed, migrated, overwritten or deleted. A one-time verified metadata migration or manual per-folder remediation requires an explicit owner decision; current gates were not relaxed for legacy data.
- Implemented and deployed (scripts execute from the working tree): `collect.mjs` classifies by operation boundary. Only acquisition refusals are `degraded` (CLI exit 0); intake/DKG transport, receipt/checkpoint, persistence and unknown failures are `failed` (exit 1), even when the exception text says `fetch failed`. Unresolved backoff entries keep the cycle degraded/failed until a verified success, a later acquisition refusal cannot downgrade a persisted hard receipt/intake failure, and counters saturate at 100. `resolve-source-reuse.mjs` classifies network/connect/timeout only at the original-acquisition boundary; receipt integrity, unsafe state, verification/conversion and unknown failures stay critical, and it emits a sanitized category instead of swallowing the exception. `publish-eligible.mjs` reports `failures` categories, `integrityBlocks`, `deferred`, `attention`, `unresolvedFailed` and `unresolvedFailureCategories`; empty proposals are expected `no-candidates` blocks, missing legacy accounting/original artifacts are explicit `integrity:true` attention blocks, and deterministic blocks back off in `publication-cursor.json` with a persisted `hard` flag (6 h/24 h, doubling, capped at 7 days; counters saturate at 100). Hard failures remain failed/CLI exit 1 while deferred and a later soft block cannot downgrade one; known ordinary blocks and known legacy integrity blocks remain attention/exit 0. Older deferrals without `hard` are non-hard only for exact known ordinary or legacy integrity categories; unknown categories stay hard and explicit `hard:true` is never downgraded. The connected curator applies the same acquisition-vs-integrity distinction to reuse refusals. `foundation-loop.mjs` degrades only known acquisition/rights refusals; collection degradation and source-local acquisition failures stay visible, but integrity and unknown failures remain critical. `status.mjs` counts degraded stages; `curator-loop.mjs` records precise categories and an `attention-required` status (`ok:false`) when a cycle hits a legacy integrity gap, or `deferred-attention` when they are merely deferred; `curation-backlog.mjs` adds `publishedWithoutAccounting`.
- Independent review rejected the first pass of this diff. The follow-up fixes operation-boundary classification (acquisition vs intake/DKG/receipt/persistence), restricts foundation degradation to known acquisition/rights refusals, preserves unresolved/deferred degraded attention, saturates retry counters, implements the documented 7-day cap, and classifies resolver network failures only at original acquisition. No publication gate was relaxed and no legacy data was migrated or deleted.
- Independent review approved the exact 17-file tree based on `02f72153a61cfb4ca1b94e946777a0ac9ce4d7bb` with diff SHA-256 `19700fb71a0f45c4b1882e56998ced72b623792bf949586c523921334207d883`. Committed as `0e861519cd46e0326cf23effab44e627762ba8c2` and pushed `main` to the private `brxtrac/aipharmagent-cg` remote; remote HEAD matched. No unit file, MCP process or public asset was changed: the reviewed scripts run from the working tree. Explicit `DKG_API_TOKEN` presence was rechecked without reading its value; `DKG_AUTH_TOKEN` remained absent. Installed pharmacy units still byte-match `deploy/`.
- Rollout at 2026-11-08 02:42:31 EST restored the previously enabled `aipharmagent-curator.timer` and `aipharmagent-ingest.timer` (`enabled`/`active`); `aipharmagent-check.timer` stayed active. No old worker was running before restore and no lock/runtime metadata was deleted or replaced.
- Two natural curator cycles were observed (07:42:31Z–07:42:32Z and 07:45:34Z–07:45:35Z); both returned `status:"attention-required"`, `ok:false`, `errors:[]`. The first had blocked 4, `blockedIntegrity:2`, `publicationAttention:2`, `deferred:4`, `unresolved:0`; the latest had `blockedIntegrity:4`, `publicationAttention:6`, `deferred:8`, `unresolved:0`, published/reused 0, `publishedWithoutAccounting:19`. The service exit 1 reflects the intentional attention-required signal for known legacy integrity blocks, not a new publication failure. The first natural ingest run started at 07:42:31Z. Its collector stage completed at 07:42:45Z with `status:"failed"`, categories `source-http-403` ×2, `receipt-integrity` ×1 and `intake-privacy-block` ×4, `deferred:0`, `unresolved:5`; the foundation loop finished at 07:45:02Z with service exit 1. Sanitized stage summary: 485 stages; critical `collect` (`status:"failed"`) and one `resolve-source-reuse` (`original-inspection-failed`); 4 expected `privacy-screening-failed` stages degraded; no published or reused assets. Because this includes real local receipt-integrity and original-inspection failures, the ingest timer was stopped safely (`enabled`/`inactive`) after the run; no running worker was killed. The curator timer remains active under its existing schedule. This rollout is not green.
- Verification on the reviewed tree: **373/373 `npm test`** on normal HOME and again with a clean HOME; `npm run check` exit 0; `git diff --check` clean. Code was unchanged after review; post-deployment docs edits are checked separately. New regressions cover empty-proposal classification, integrity attention, deferral fairness/saturation/hard-vs-soft persistence, acquisition-vs-ingest boundary failures, unresolved/deferred degraded status, receipt failure retention across later acquisition refusals, receipt/state failures, acquisition-only resolver network classification, curator reuse refusal status and critical integrity propagation. No UI change, so browser checks were not rerun.
- Operational state: both timers were restored after the approved commit; no service restart was needed because the scheduled workers execute the working tree. The live MCP process was not restarted. No manual source, model, publication or graph run was performed. Natural scheduled work may continue for the curator under its existing cadence; the curator's first cycle was observed. The ingest timer was stopped after the first collector stage failed with a real receipt-integrity category plus expected privacy/acquisition refusals; its running service was not killed. No end-to-end publication success or clinical readiness is claimed.
- Not fixed here: whether `aipharmagent` publication can progress at all with the 19 legacy published records missing accounting (owner decision above); actual RAMQ/LegisQuebec 403 access; missing primary legal originals; clinical correctness; protected backups; and any claim of end-to-end publication success. The legacy global budget gate remains strict and was not waived or migrated. No CI or clinical certification is claimed.

## Latest unattended-worker checkpoint — 2026-11-07

Follow-up owner scope: forward cleanliness and agent functionality only; historical sessions untouched/not a blocker. See newest section of `unattended-jobs-2026-11-07.md`: seven real installed-profile checks plus connected DKG/TRACaBot/TRACaPlot checks passed, intended routes/instructions intact, scheduled before prompting/no open-work, own sessions archived. Fixed TRACaPlot stdin timeout, correct location API and empty-body archive handling; deployed only affected long-running TRACaPlot/TRACaBot workers. Final suites pharmacy 323/323 + check, TRACaBot 514/514, TRACaPlot 105/105, research 180/180 + lint, DKG integration/selftest, marketing runner/gates pass. Native schedules disabled (403), no active cron/project scheduler found. Marketing production tools preserved; no live publication/moderation tests. OpenChamber browser password gate prevents UI list verification. Clinical/privacy/publication policy unchanged; production ingestion/source failures remain separate.

See [unattended-jobs-2026-11-07.md](unattended-jobs-2026-11-07.md) for implemented behavior, exact checks, timer rollback and incomplete acceptance. Pharmacy runner now creates a fresh scheduled/denied-tool session before each call, pinned `9router/cx/gpt-6.1-sol`; successful discovery decisions cache input/prompt/policy, failures back off/quarantine. Source receipt guards and publication boundaries unchanged. Fixed service-umask regression in deliberately unsafe test fixture, not by weakening storage checks. Normal and final 0077 suites **323/323**, syntax passed. Synthetic real run succeeded without open-work metadata; two synthetic probes archived, no historical sessions archived. Obsolete missing legacy PDF parser timer disabled reversibly; current pharmacy timers/web active. Last production ingestion remains exit 1. No clinical readiness claim. Whole approved cross-project plan remains incomplete; follow the report's remaining-work list rather than claiming fleet-wide acceptance.

## Fresh validation and bounded repairs — 2026-11-07

- Baseline was branch `main` at `1464e3d9b20371dc6587e1d489c412d7e193c91e` with a clean tree: **325/325 `npm test`**, `npm run check` exit 0, Node 22.23.1/npm 10.9.8, installed dependencies and all four PDF/OCR binaries present. The tree had no uncommitted user changes before this pass. Tests were inspected first; model/network/DKG paths are mocked and no production `.env` was loaded.
- Reproduced, then fixed, four concrete defects using synthetic fixtures:
  1. `scripts/dkg.mjs` silently read `$HOME/.dkg/auth.token` when pharmacy env credentials were absent. A synthetic unrelated token file was accepted. It now uses only explicit `DKG_API_TOKEN`/`DKG_AUTH_TOKEN` and fails closed with an empty result otherwise. **Deployment prerequisite:** the pharmacy `.env` must define its own `DKG_API_TOKEN`; do not rely on a generic daemon token file.
  2. `writer.mjs` trusted `X-Real-IP` from any direct peer, so rotating the header avoided the authentication-attempt bucket. Forwarded addresses are now accepted only from `AIPHARM_TRUSTED_PROXIES` (default loopback plus the documented nginx bridge peer), with malformed values falling back to the socket peer. nginx must continue to overwrite `X-Real-IP`.
  3. Concurrent publication for two source directories sharing one original both passed the cumulative excerpt check (25/25 trials). Publication now locks both independently verified original SHA-256 and URL identities in sorted order for every overlapping record, held across regeneration, budget check, remote share and receipt. Same-hash/alternate-URL and same-URL/different-hash tests replace the prior fixture that was blocked earlier by a missing original artifact rather than by the budget.
  4. Two simultaneous stale-lock reclaimers both acquired `data/discovery/loop.lock` (10/60 trials). Loop/publication critical sections now use the existing OS `flock` primitive through `/usr/bin/flock`; the kernel releases the advisory lock when the holder exits. The lock file is never unlinked, rewritten or reclaimed by this code. Existing PID-only file content is harmless; stop old loops before deploying the flock-based code so an old and new owner cannot overlap. Never replace/delete a live lock file: a path replacement creates a different inode and is unsupported.
- Rollout prerequisites for the three Phase 1/lock changes: the pharmacy `.env` must define `DKG_API_TOKEN`; if the nginx peer is not loopback or `172.18.0.1`, extend `AIPHARM_TRUSTED_PROXIES`; `/usr/bin/flock` must exist; existing PID-only lock-file content is ignored and the file can remain, but old loop services must be stopped before starting the flock-based code. Never replace a live lock file or remove an active lock holder.
- Added `scripts/scheduled-session.mjs` to `npm run check`; added separate-process slot-contention coverage for the synthetic clinical workflow.
- Independent review follow-up (specification unchanged): every accepted publication path requires a matching staged original PDF, independently verifies its hash/permission/page, and binds every selected quote/page to independently extracted text; legacy grants without an artifact stay private. A write-once `publication-accounting.json` binds source hash, original URL/hash and measured size at staging; published assets carry their own original/locator/size provenance. Budget accounting re-measures **every** connected component member’s staged original (a stored size claim is never trusted), and a directory retaining any original/eligibility/rights/published artifact but missing accounting fails closed, so deleting accounting/eligibility from a published endpoint or unpublished alias bridge cannot erase spent budget; ordinary never-resolved intake has none of those artifacts and is still skipped. Every committed publication receipt is reconciled with its exact payload before the budget is computed: a receipt whose payload is missing or mismatched fails closed before any remote mutation, while a payload without a receipt remains counted as spend so crash-after-share state is never treated as zero. The component cap is the minimum measured cap across every connected hash/URL alias/version, not the current version. Retry is exempt only for the exact prospective payload locally present, backed by its validated receipt or exact remote SWM readback (a filename alone never exempts). A remote-only over-budget exemption is carried as an explicit reuse-only authorization: if the later SWM readback is absent or mismatched, publication aborts before creating the asset, writing WM or sharing, so a TOCTOU between the budget check and the final readback cannot downgrade a replay into a new publication; crash-before-receipt retries can still finish while missing receipts/SWM block instead of recreating remote state. A single global budget transaction covers the component. Shared loop/publication critical sections use OS `flock` with a holder-readiness sentinel; release leaves the lock file and never unlinks a replacement. The curator timeout test uses a local installed-prompt fixture, so a clean HOME no longer changes the result.
- Final local verification: **349/349 `npm test`**, including a clean-HOME run; `npm run check` exit 0, `git diff --check` clean. Local Playwright/Chromium checks using the tracked `test/browser-check.mjs` harness and `docs/browser-checks.md` instructions (existing browser binary, no new dependency, mocked `/status` and writer API, no production writes) passed **90/90** at 1440/390/320 px: no horizontal overflow, one `h1`, skip/focus and keyboard path, clipboard-denial fallback, status unavailable/malformed handling, writer success/401/400/unlisted-URL rejection with no browser storage, synthetic demo completion/edit-confirmation reset/reload-reset, no external requests, and no-JS explanation.
- Added a sanitized tracked `deploy/aipharmagent-mcp.service` matching the installed unit's public fields; no deployment or restart was performed. README now records source/live byte checks and rollback by restoring the previous public-assets copy.
- OS `flock` releases shared/publication locks when the holder exits; lock files remain and are never unlinked by the code. A per-source `.curator.lock`, a `running` curator attempt, or a vault/intake lock left by a crash still requires operator inspection; recovery must not approve, publish or overwrite a proposal.
- Curator routing and prompt were not changed: the scheduler still pins `9router/cx/gpt-6.1-sol` and the versioned/installed prompt identity is unchanged. This pass did not invoke a model or a real DKG/source/graph operation. Actual backend network isolation, production conversion capacity/load, remote WM/SWM state, source acquisition, live publication, legal/EFVP/privacy-officer approvals, backups/restore and clinical correctness remain unverified. These reviewed changes were committed as `a4d862d` and pushed to the private `main` branch; the deployment outcome is recorded in the next section.

## Deployment attempt and credential blocker — 2026-11-07

- Independently reviewed working tree matched the approved fingerprint exactly: tracked diff from base `1464e3d` had SHA-256 `ce254d2ce5c21fd2392b47e2b25f749f9a98d965dd873e7184759a40c4757c9c`. The reviewed untracked additions were `deploy/aipharmagent-mcp.service`, `docs/browser-checks.md`, `scripts/owner-lock.mjs`, `test/browser-check.mjs`, `test/dkg-credentials.test.mjs`, `test/helpers/publish-worker.mjs` and `test/owner-lock.test.mjs`. No credentials, `.env`, private intake, PDF originals or runtime state were staged; `.opencode/plans/` and `data/` remained ignored.
- Re-verification before commit: `npm test` **349/349** on normal HOME and again with a clean HOME; `npm run check` exit 0; `git diff --check` clean; the tracked synthetic browser harness passed **90/90** at 1440/390/320 px. Tests used synthetic fixtures and no production environment file; no live writes or model calls were made.
- Committed the explicit reviewed list as `a4d862d298731b0a34cdc9703ba8d59af28968d1` and pushed `main` to the private `brxtrac/aipharmagent-cg` remote. `git ls-remote` matches the local commit and `gh repo view` reports `PRIVATE`.
- **Deployment blocked before restart:** the pharmacy `.env` defines no `DKG_API_TOKEN` or `DKG_AUTH_TOKEN`. The reviewed `scripts/dkg.mjs` now fails closed without an explicit pharmacy token, so a new MCP or worker process cannot authenticate. The existing MCP process (started 2026-11-04) still runs the old in-memory code and continues serving read-only; it was deliberately **not restarted**. The generic `~/.dkg/auth.token` was not read, copied or reused.
- Because future scheduled runs would immediately load the new files, `aipharmagent-ingest.timer` and `aipharmagent-curator.timer` were paused; both remain `enabled` but are now `inactive` (prior state: `enabled` + `active`). `aipharmagent-check.timer` remains active because it runs synthetic/offline tests without production credentials. No pharmacy service was restarted, no public asset copied, no graph write or publication performed, no model invoked and no lock file removed.
- A curator run immediately before the pause recorded `ok:false`, `publication-backlog-failed` at 2026-11-08T03:13:01Z with zero published and two blocked. This is consistent with the missing explicit credential and is not counted as healthy; no partial publication was observed.
- Read-only live checks against the still-running old MCP: `/health` 200, `/status` 200 (`sharedClinicalReady:false`, pipeline `unavailable`), readiness `operationalReady:true`, `evidenceRetrievalReady:true`, `clinicalReady:false`, `ready:false`; identifier rejection, `graph_info` and `search_evidence` passed. Requests with no reader token or a bad token returned 401; a reader call to `stage_source` was denied; owner `graph_info` succeeded. SWM search (`pharm`, three results) and `get_evidence` returned the exact `automatically curated; not human verified` status and source/page provenance. A bad-password writer request returned 401 without intake.
- Public HTTPS byte check: `index.html`, `comment.html`, `patient-demo.html` and `patient-demo.js` match current source. `writer.html`, `styles.css`, `site.js`, `writer.js` and `llms.txt` are older live copies (`site.js` still has the 2026-11-04-era wording). `site/` is unchanged by this commit, so this is pre-existing deployment drift, not a regression from this pass; those assets were not redeployed.
- **Owner action required:** add one pharmacy-scoped explicit `DKG_API_TOKEN` (or `DKG_AUTH_TOKEN`) to `/root/aipharmagent-cg/.env`, restart only `aipharmagent-mcp.service`, verify readiness, then re-enable the ingest and curator timers only after observing a known-safe run. Do not reuse the generic daemon token. Until then no scheduled DKG work or new publication should run.
- Still unverified: live publication under the new accounting/locking code, the actual nginx peer (default trust covers loopback and `172.18.0.1`; the live nginx configuration was not locatable under `/etc/nginx`), production conversion/load, legal/EFVP/privacy-officer approvals, backups/restore and clinical correctness. No CI, backup, legal or clinical certification is claimed.

## Product and user intent

Build a reliable, growing Québec pharmacy context graph and agent-first clinical reference service extending Réclamacie: PL 67, professional practice, clinical follow-up, entente/RAMQ eligibility, pharmacist collaboration and better care/workflows. Free collaborative knowledge access is the intended positioning. AI PharmAgent never replaces pharmacist clinical judgment.

Pharmacists should eventually use their own organization-authorized agents to examine prescriptions, PDFs/images, medication lists, labs and notes holistically, with separately authorized scheduling, clinical-note and billing assistance. The public website is not a clinical chat or patient-record uploader. French must be natural, concise, professional Québec French.

The user explicitly requested continuous source collection and iterative review, and development memory so future sessions retain features and decisions. Local project Markdown was selected as the minimal canonical memory. An isolated `aipharmagent-dev` DKG mirror was permitted as optional, but has not been enabled or written.

## Active publication policy — supersedes historical human-publication gates

Owner revision confirmed 2026-11-02: automated source-backed WM-to-SWM publication needs no prepublication human clinical verification. All structure, exact support, provenance, privacy, reuse and duplicate/version checks must pass. Label every automatic package **automatically curated; not human verified**. Separate exact-payload human verification remains optional and must never be fabricated; pharmacist assessment is required before patient-specific clinical acts. Historical checkpoints below retain their original observations, not current release prerequisites.

## Durable decisions

- Owner authorization, 2026-11-04: project use is noncommercial/free and intended open source. Exact source-contained INESSS attribution-only and noncommercial-plus-attribution permissions may be used for this project, subject to independent original/hash verification and existing eligibility safeguards. This is an owner use declaration, not legal certification or unrestricted relicensing of third-party excerpts. Keep attribution, exact permission text and noncommercial downstream warning on published evidence. Unknown permissions and other restrictions remain blocked. Reassess before any commercial use or redistribution under incompatible terms.

- Owner clarification, 2026-10-31: accuracy and source quality take priority over curator throughput. Do not increase batch sizes or frequency to clear the backlog; prioritize integrity, relevance, exact quotations, applicability, exceptions and explicit uncertainty. This priority does not authorize autonomous clinical approval or remove existing promotion safeguards.

- Strict isolation from `trac-marketing` and TRACaBot: no credential, graph or service reuse.
- Clinical graph `aipharmagent` remains hardcoded. Private WM intake, SWM-only reader queries, no draft fallback or chain publication.
- Curator proposes evidence and trusted discovery priorities; deterministic publication checks are separate. It cannot fabricate human approval or executable collection instructions.
- Promotion binds review to the exact payload hash, creates immutable reviewed assets and writes receipts only after successful sharing. Entities must be supported ClinicalCandidate types with bounded claim/topic/source quotation, explicit reviewed flags and valid date metadata.
- Privacy screening is heuristic. Public official sources and teaching examples are not exempt. No patient records in knowledge or development memory.
- Consented professional contributions require independent corroboration; AQPP training-slide claims require primary corroboration and rights review. Neither provenance URN permits direct promotion.
- Permission to practise, practitioner qualification, service-date applicability, reimbursement and actual submission/adjudication/payment are independent.
- Manual/vault binary files allow 50 MiB; remote downloads and text/HTML allow 8 MiB. Bounded conversion/OCR limits still apply.
- Patient attachments and clinical actions require a separately authorized client/system. MCP authentication is not privacy certification or authorization to write clinical records.

## Current implementation and verification

Backend, read-only MCP, authenticated writer and professional French website are deployed at https://aipharmagent.com/. Six-hour scheduled ingestion includes dedicated Obsidian intake, PL 67/Réclamacie collection and the coverage-driven foundation loop. Trusted discovery has 12 base seeds, normally 14 adaptive targets. Staged sources retain hashes, versions, original URL/page evidence, private originals and idempotent receipts.

Latest completed engineering checkpoint: **212/212 automated tests passed**, syntax checks passed, pharmacy service active. Includes a regression asserting six-hour timer configuration and scheduled PL 67/foundation entry points; installed unit files match `deploy/`. Live desktop 1440 px/mobile 390 px checks confirmed populated readiness counters, no horizontal overflow or JavaScript errors. This is not a security certification, clinical validation or load test.

Two bounded collection passes staged **12 new private source versions**. Latest observed public aggregates: 42 official documents and 221 source segments. Counts are historical observations, not targets or coverage proof. Latest foundation cycle was degraded by source access errors. Dry-run curation returned an empty share list; **SWM remains empty and all 31 requirements lack reviewed evidence**.

Two review passes fixed prepared recommendation/claim mismatch, reader/promotion type mismatch, invalid effective dates, hidden HTML/comparison corruption and misleading source status after an index failure. v3 prepared packages preserve older packages and human edits; no approval migration. See [backend-review-2026-10-30.md](backend-review-2026-10-30.md).

The standalone billing metadata checker has 13 requirements and always returns pharmacist-review-required. It is not an MCP tool or adjudication service. See [claimability.md](claimability.md).

## Evidence checkpoints and blockers

- Executed AQPP–MSSS agreement, complete current tariffs/amendments and RAMQ instructions are not obtained/verified. RAMQ and LegisQuebec requests from this host return HTTP 403; operator-downloaded originals must retain provenance.
- User PDF `clippings/entente aqpp-MSSS 2025.pdf` is a **102-page AQPP training deck dated October 1, 2026**, not the signed agreement. SHA-256: `d8570dd464563d848e26554405f3c64872ffe362f6a8637cf8bd8f2a6e2854b2`. 100 pages privately staged; pages 71 and 78 remain privacy-blocked. Page 2 has reuse restrictions. See AQPP analysis/primary-verification docs.
- Published regulations 1340/1341-2026 state December 9, 2026 commencement; this does not establish every act's authority, qualification or eligibility. Regulation 1341 occupies printed pp. 5402–5404, not unrelated p. 5405. Recheck official text before legal use.
- Focused OPQ pass staged one October 2026 activities PDF plus four training/support pages. Two guides remain over the ten-page OCR cap; two trigger privacy screening. No blanket bypass.
- Réclamacie toolboxes are private unreviewed inputs, not established SWM evidence. Some exceed remote limits or trigger privacy screening.
- Pharmacist assessment is required at clinical use time, not before eligible source-backed publication. Nonempty retrieval is verified in the 2026-11-02 checkpoint; clinical answer correctness remains unverified.
- Weak writer password still needs rotation before wider exposure; never record the password or tokens here.
- No Git repository, recorded commits, automated CI or verified backup policy at this checkpoint. Local memory alone is not a backup.

## Latest continuity/schedule update

Created root AGENTS.md auto-load instructions, this curated memory and feature inventory; checked local links. Development notes stay outside clinical intake. DKG configuration was not changed. Verified ingestion timer is **enabled and active**, installed units match checked-in deploy copies, and manually started the complete installed service for a fresh operational check. The installed run completed at 2026-10-30T04:44:57.443Z with degraded/failed service status because collection reported RAMQ HTTP 403 and two privacy refusals. It nevertheless staged eight source versions privately, curated two documents (zero and five proposed candidates), prepared an unsigned package, promoted zero assets and refreshed gaps. The timer remains scheduled for the next run; source failures did not stop later stages. Do not describe the service as fully successful.

The user explicitly reiterated automatic scheduled PL 67 collection and permits an AI research helper if scripts are insufficient. Current implementation already invokes bounded curator gap prioritization each cycle; it is not arbitrary autonomous web browsing. New-host discovery/browser acquisition remains future work requiring tested source validation, not invented evidence or unchecked executable changes.

## Latest backend continuation

See [backend-progress-2026-10-30.md](backend-progress-2026-10-30.md). Fixed ingestion service budget (installed two hours) and review subprocess budget; regression checks cover the total stage budget. Collector checkpoints partial reports after each completed result, preserving errors on interruption. Installed enabled/active daily `aipharmagent-check.timer`; first synthetic test/syntax service run succeeded without production credentials. No remote CI/alert delivery is configured.

Added read-only `npm run readiness`: trusted origins, bounded status/MCP queries, redacted timing/count output. Live probes passed (62/2/8/132 ms for status/identifier/graph/search), but evidence sample was empty and clinical/product readiness remains false. Counts observed before excerpt intake: 50 documents/258 segments; not coverage claims.

Five OPQ PDFs inspected privately with original hashes. Explicit selected-page extraction keeps page citations, refuses privacy/blank pages and never bypasses the guard. Four safe text-layer pages staged privately (prescription 23/25, delegation 3/5); prescription replay retained matching successful receipts. Curator extracted two proposals from prescription page 23 and an unsigned v3 package was prepared. Dry-run share list remained empty. See [blocked-opq-inspection.md](blocked-opq-inspection.md); this is not whole-document or rights approval.

Primary acquisition research saved legal/secondary reference originals and manifest but **did not obtain the executed renewal/current tariffs**. Seven RAMQ and AQPP targets returned access failures; search indexing is not original acquisition. See [primary-acquisition-2026-10-30.md](primary-acquisition-2026-10-30.md). No approved clinical foundation or live promotion was created. Final independent review approved the backend changes with 33 connected tests passing; no critical findings. Corrected the documented stage-budget arithmetic to 54 minutes (not 69); installed two-hour service limit remains unchanged, and all three schedule tests passed.

## Three-audience redesign and live case checkpoint

2026-10-30: deployed a much shorter French home with Patient / Professionnel / Agent IA entrances, native collapsed details, scoped white/navy/blue styling and retained private-source/reader boundaries. Only public `index.html`, `styles.css`, `site.js` copied to hosting; no private files or other project services changed. User supplied operator details: Familiprix Florence Le Inc., 2500 Rue Jean-Talon E, Montréal, QC H2A 1T7; phone 514-727-8967, fax 514-727-8965. Published as owner-supplied project contact, not a live consultation service. Responsible pharmacist identity and verified service list remain missing. No patient form, RAMQ collection, callback queue or encrypted clinical storage implemented.

Réclamacie code-only assessment found useful tenant/authentication/restore patterns but plaintext browser clinical persistence and JSON downloads, not an encrypted local vault. Do not copy credentials, databases, sessions or plaintext storage into a new clinical service. See [reclamacie-clinical-patterns.md](reclamacie-clinical-patterns.md) and [patient-service-boundary.md](patient-service-boundary.md). Patient intake needs separate authorization, keys, consent, retention/audit/recovery and security testing before activation.

Official discovery now has 16 base seeds / 18 adaptive targets: bounded PIQ index/publication and historical OPQ Loi 31/41 resources. Matching exact MSSS hosts added to collector/intake with lookalike-rejection regression. No blanket government wildcard, proprietary Pharmia crawler or unrestricted PubMed scraping. Existing schedule automatically uses the updated catalog; new seeds have access/dry-run verification, not completed production ingestion or clinical approval. See [source-expansion-2026-10-30.md](source-expansion-2026-10-30.md).

Live backend probes passed operationally, with 67 documents/362 segments/42 candidates/5 proposals observed; these are not evidence-coverage counts. WM: 11,409 triples/993 subjects; SWM: zero. Six synthetic cases made eight real requirement searches with zero reviewed evidence and no draft fallback; no answers were generated or clinically validated. See [backend-case-review-2026-10-30.md](backend-case-review-2026-10-30.md). RAMQ HTTP 403 and human approval remain blockers; `ready:false` is expected.

Final connected suite **216/216 passed**, `npm run check` passed. Chromium checks on local assets with failed status response and on deployed HTTPS passed at 1440/390/320 px: no horizontal overflow/page errors, keyboard skip/detail controls work, zero patient fields. Deployed HTML byte-matches source. Pharmacy MCP and ingestion/check timers active; last ingestion service result still exit-code 1, not falsely reported successful. No Git/backup/clinical readiness claimed.

## Full-flow review follow-up

2026-10-30: reviewed website audiences, writer, source-to-graph boundaries, live cases and operations; implemented concrete review fixes without changing the specification. Writer URL validation now matches all 13 exact backend source hosts (including PIQ/legal/publication sources), rejects unlisted subdomains/nonstandard ports and fixes deleted contribution anchors. Clipboard-denied fallback reveals/focuses/selects the instructions; skip targets and connection-text labeling improved. HTML decimal/hex/common named entities decode after tag stripping, closing reproduced encoded-NAM privacy bypasses while preserving quoted encoded markup. Heuristic screening and bounded named-entity support are not privacy certification. Identical nonempty reader/owner tokens now prevent app creation; empty tokens were already denied and reader-only operation remains supported.

Independent backend findings were checked against code: the empty-owner unauthenticated-write allegation and receipt-deletion allegation were retracted. No receipt implementation changed. Crash-after-remote-share/before-local-receipt recovery semantics remain untested, not a demonstrated duplicate publication. See [full-flow-review-2026-10-30.md](full-flow-review-2026-10-30.md) and [website-flow-review-2026-10-30.md](website-flow-review-2026-10-30.md).

Final **221/221 tests passed**, syntax checks passed. Home and all four writer modes checked locally at 1440/390/320 px, including simulated status failure/401, invalid hosts, keyboard and clipboard fallback. Only synthetic inputs went to a mocked writer API. Public assets deployed and byte-matched; live home checks passed at all widths. Restarted only pharmacy MCP after role configuration check without credential output; MCP and both timers active. Live readiness probes operationally passed; six repeat live cases still abstain with empty reviewed evidence. Last ingestion remains degraded/exit 1 due source errors; not reported all-green. Patient intake remains closed pending separate clinical implementation, responsible pharmacist and service eligibility. No credentials changed, patient records accessed, clinical approvals granted or graph writes performed in this review.

## Patient conversation and callback foundation

2026-10-30: user requested conversational patient collection, pharmacist structured summary/recommendations, automatic callback management, no patient fee, encrypted/no-training privacy and OpenChamber-visible agents. These are product goals, not permission to assert unverified production guarantees. Built and deployed a synthetic-only patient demo linked from home at `/patient-demo.html`: predefined choices only, conditional details, explicit unknown/refused answers, review/edit, unchecked confirmations, structured pharmacist preview and simulated appointment receipt. No real patient fields, transmission, storage or appointment; CSP blocks connections/forms. Copy accurately states no platform fee intended and confidentiality guarantees not yet deployed. Do not remove synthetic safeguards to launch a clinical service.

Added isolated offline `clinical/workflow.mjs`: strict synthetic schema, explicit external 32-byte key, AES-256-GCM encrypted state/backups with pharmacy binding, atomic inbox plus local reservation, owner-supplied future slots, stable request idempotence/conflict checks, cross-process lock, private permissions and validated merge recovery. No clinical HTTP route, pharmacist auth, notification, external calendar, retention/deletion or real patient use. No clinical recommendations generated: reviewed graph remains empty. Key custody and stale-lock/crash recovery need verified operations. Reference [patient-callback-flow.md](patient-callback-flow.md), [patient-launch-checklist.md](patient-launch-checklist.md).

Code-only Réclamacie collection inspection informs domains and explicit missing answers; it is a clinician form, not an existing interview agent or proven consent/emergency/callback system. No proprietary Pharmia questionnaire copied. Project `.opencode/agents/` now defines `aipharmagent-patient-questioning` and `aipharmagent-appointment-manager`, synthetic-only denied-tool profiles. Directory-scoped OpenCode API confirmed visible subagent discovery; both completed fictional child-session rehearsals. OpenChamber visual list itself not independently checked; profiles are not always-running workers and must never receive real patient data. No global config/service changes or credentials reused.

Final **233/233 tests passed**, syntax checks passed. Demo browser checks: local branch/edit/consent/reload/keyboard and live completion at 1440/390/320 px with no overflow/page errors or network writes; public deployed assets byte-match source. Only public home/demo assets copied, no clinical core/keys/private files published. Real delivery/read receipt, booking/calendar, no-training contracts, encryption operations/privacy authorization and pharmacist identity/service eligibility remain launch gates.

## Patient relevance/orientation clarification

2026-10-30: user clarified that a major interview responsibility is determining potential relevance of pharmacist consultation under current scope associated with Lois 31/41/67, not routing everyone to a callback. Recorded as an unimplemented clinical requirement in `patient-callback-flow.md` and updated the synthetic questioning profile. Need qualified review of scope/qualification/offered services/effective dates and emergency/referral rules; billing remains separate. Missing graph evidence must yield uncertainty, not confident approval or refusal. No validated scope/triage classifier was added or claimed.

Corrected requested telephone labeling using the official Québec Info-Santé page: 811 option 1 = Info-Santé; option 2 = Info-Social; option 3 = GAP for people without a family doctor, subject to eligibility. For nonurgent uncertainty use option 1; option 3 only in appropriate GAP context. Emergency 911 without waiting for callback/questionnaire. Official page fetched 2026-10-30; this routing research was not staged as clinical evidence. Docs/profile-only update; no tests or deployment performed.

## Curator backlog activation checkpoint

2026-10-30: user asked whether the large WM backlog is actively curated. Verified ingestion timer enabled/active; last installed service failed/degraded (exit 1) but last loop reached review-queue and prepare-review. Current schedule attempts only two new documents per roughly six-hour cycle, slower than source intake. Initial aggregate private inventory: 176 source-draft folders, 19 proposal files/59 candidate claims, eight prepared package folders, zero human review files, no curator locks; one recorded failed attempt categorized timeout. These include historical/private sources and are not reviewed clinical coverage.

Ran existing `prepareReview` against all ten nonempty proposal-bearing source folders; ten preparations succeeded without overwriting human approvals or granting any. Refreshed discovery inventory. Started a separate bounded `review-queue.mjs --max=6` batch asynchronously, writing only private proposal/attempt artifacts. Batch completed successfully: six new validated proposals, seven candidate claims, zero errors. Four nonempty proposals were prepared as unsigned review packages; the two empty proposals add no claims. Refreshed discovery inventory after preparation. No approval or sharing occurred. No promotion/sharing/clinical approval requested. Full tests 233/233 and syntax checks passed. Schedule limits were not changed; dedicated curation throughput remains a next operational improvement subject to measured model budget and timeout tests.

## Public editorial and fictional narrative checkpoint

2026-10-30: professional French refresh across home, writer and machine-reader instructions; one original decorative consultation SVG, no external assets/dependencies. Preserved three entrances, source limits, exact graph/auth rules, human approval, privacy and legal/billing distinctions. Home status text also simplified. Expanded demo to 11 stages plus review, optional 1,500-character fictional narrative (control/directional characters refused), separate medication/allergy reporting, conditional evolution/impact/change, products/adherence, measures and expectations. Unknown/refused/missing remain distinct; edits clear confirmations; narrative rendered with textContent. Missing age/history/pregnancy context is explicitly not collected, not a negative finding. No triage, generated treatment, billing code or AI synthesis is claimed. Facts, follow-up questions, undetermined relevance and unavailable treatment/billing checks are separated in the pharmacist preview. See `patient-editorial-review-2026-10-30.md`.

Final engineering checks: 237/237 tests and syntax checks passed. Requested independent reviews approved after fixing misleading private-source counter wording, back-during-edit losing return-to-review, fictional slots remaining available after unknown/refused orientation, and whitespace narrative lacking an error; added regressions. Chromium local and live 1440/390/320 px home/writer and full demo, keyboard skip links, narrative edit/consent reset/reload, expanded preview passed without overflow/page errors or demo network writes. Nine public assets deployed and byte-matched; no server restart. Demo uses browser memory only, no model/storage/answer transmission. Live Cloudflare attempted an injected analytics script; verified blocked by script-src self (requestfailed:csp), no beacon execution or writes observed. Edge analytics injection should be disabled by owner as hardening; do not weaken CSP. Real clinical launch gates remain unchanged; do not enter real health information. No clinical core, credentials, source data, graph promotion or calendar integration changed.

## User-facing title and hourly curator checkpoint

2026-10-31: deployed “La pharmacie, adaptée à vos besoins.” Simplified visible server/agent-link labels and confidential-patient-information wording; removed construction language and repetitive closed-service messaging. Kept a concise fictional/no-envoi/no-real-booking/privacy notice beside the actual demo action and truthful missing-reviewed-evidence disclosure inside professional details. Did not misrepresent real clinical delivery. Home source/deployment byte-matched; local/live Chromium 1440/390/320 px home/writer checks passed without overflow/page errors.

Fresh measured inventory before new hourly run: 198 source draft folders, 31 proposal files, 73 proposed candidate claims, 18 prepared package folders, zero human review files, no curator locks. Direct pharmacy-scoped aggregate query: WM 12,592 triples, SWM zero. Promotion dry run scanned 219 entries, zero ready/promoted/failed; no signed exact-payload reviews exist. Readiness operational checks passed, reviewed sample zero and clinical readiness false. Last six-hour loop 2026-10-31T10:57:35.854Z reached curation/preparation/promotion checks despite collection failing; timer remains active.

Implemented and installed `aipharmagent-curator.service/.timer`: bounded independent hourly backlog extraction (four new attempts, existing two 120-second model calls maximum/document), unsigned preparation, shared foundation flock/private loop lock, private aggregate `last-curator-loop.json`, no approval/promotion/sharing. Timer enabled/active; first service run completed 2026-10-31T13:32:51.531Z with Result=success/exit 0: four new validated proposals, two candidate claims, three empty proposals, one unsigned package prepared, zero errors. No approval or sharing. Four new tests cover bounds, partial failures, lock and real synthetic queue/preparation; final full suite 241/241 and syntax checks passed. Routine task narration can stay minimal, but child chat agents are finite jobs; this timer is the durable unattended worker. Existing six-hour collection unchanged. No global services, marketing/TRACaBot scope, patient inputs or credentials reused.

Next: monitor subsequent hourly outcomes, continue unsigned extraction, and obtain a named qualified human review of the first exact package before any SWM promotion. No model or scheduler may supply that approval. Production patient delivery remains blocked as previously documented.

## Backend quality checkpoint — 2026-10-31

Quality corrections implemented without increasing timer frequency or batch size. See `backend-quality-2026-10-31.md` and updated `review.md`.

- Corrected both base/adaptive INESSS path filters to retain the narrowly observed French `/CDM/UsageOptimal/Guides-serieI/` originals. Live bounded discovery: 101 selected URLs, 14 previously excluded French CDM originals, zero errors. Two originals (urinary infection and adult rhinosinusitis) privately ingested with conversion/privacy guards, zero errors/no sharing. Historical dates remain review questions, not assumed effective dates.
- Reader now retains source/proposal fingerprints and hydrates source-wide warnings via a second bounded SWM-only query (401-row overflow sentinel, maximum 20 unique warnings/entity). Invalid/incomplete warning responses fail closed; no join consumes evidence result slots. Live daemon accepted warning query with zero rows; nonempty SWM readback remains unproven.
- Extraction/preparation require completed pharmacy-private intake receipts bound to parsed source payloads. Aggregate audit before the two new intakes: 197 matching receipts, one missing legacy receipt; no implicit bypass. Receipt consistency is not proof of authority or clinical approval.
- Added optional exact calendar `endDate`, inclusive expiry/order validation through extraction/preparation/promotion; unknown omitted/null at extraction, omitted when prepared. Corrected topic/jurisdiction bounds. Preparation v4 preserves old packages/human edits. Prompt-version conflict fails closed rather than silently generating ambiguous proposals; explicit supersession is required for intentional re-extraction.
- Independent check caught stale installed pharmacy curator instructions. Synchronized only the pharmacy curator definition and byte-compared it. Real model runner now checks installed/project-file prompt consistency before spawning (not proof against every merged configuration override). Two outputs launched during the mismatch (33 proposed claims/two unsigned packages) were moved intact into private `data/quarantine/curator-prompt-mismatch-2026-10-31/` with manifest; no review/approval/publication. Verified-prompt re-extraction completed: two validated proposals containing 10 and 20 candidates, both prepared as unsigned v4 packages, no reported errors. These 30 candidates remain unreviewed; do not count them or the quarantined claims as reviewed evidence.
- Full tests **253/253 passed**, `npm run check` passed. Restarted only `aipharmagent-mcp.service`; immediate readiness briefly raced startup, repeat passed all four operational checks. MCP and ingestion/curator/regression timers active. Evidence/clinical readiness remain false. Promotion dry run scanned 222 before quarantine: zero ready/promoted/failed. Direct graph measured WM **12,865 triples**, SWM **zero**. No real patient data, clinical approvals, graph publication or other-project credential/config changes.

Next: inspect the two new unsigned French-source packages for source currency, applicability, restrictions and unsupported claims; monitor quality failures without raising throughput; obtain a named qualified exact-payload source/clinical/privacy/reuse review before first SWM publication. RAMQ acquisition still returns 403; current agreement/tariffs and production clinical/callback/privacy gates remain unresolved. Source control/backups still not established.

## Follow-up retry and candidate QA — 2026-10-31

- Closed successful-intake-retry consistency gap: returning idempotent success now verifies the current staged draft against the completed pharmacy-private receipt. Changed/missing draft and wrong graph/slug/shared/hash reject without further DKG writes; valid retries remain idempotent. Connected intake callers retain their interface. Targeted tests passed; final full suite **258/258** and `npm run check` passed.
- Fresh aggregate receipt audit: 199 valid, one missing legacy receipt, zero mismatches. Filesystem inventory before evidence-set correction: 200 source folders, 37 proposals/105 suggested claims, 21 package folders, zero completed human reviews. Counts exclude quarantined mismatch outputs and are not reviewed coverage.
- Automated QA of the two French-source packages verified 30 candidate suggestions/35 exact passages and retained six/nine source-wide warnings. Fixed split multi-passage support at the prepared-reader boundary: v5 preparation emits one logical candidate with all separate citations in bounded `sourceEvidence` JSON literal; search/get return its parsed array and search secondary passages. Promotion and readers validate decoded content, primary-citation consistency, sources and privacy. Legacy packages remain unchanged; no approval migrates. Reprepared the two real unsigned packages: 10 candidates/11 passages and 20 candidates/24 passages, no model calls or publication. PDF C1 bullet glyphs remain exact rather than rewritten; dangerous C0 controls still rejected. Urgent/referral omissions (rhinosinusitis page 2, urinary page 12), jurisdiction inference and historical applicability require qualified review; see `french-source-candidate-qa-2026-10-31.md`. Do not treat these packages as complete orientation/triage coverage.
- Bounded RAMQ research identified historical agreement/tariff attachment URLs but did not preserve a verified original; host transport remains 403. Current agreement/tariff blocker remains unchanged. No access-control workaround or source approval.

Follow-up deployment verification: restarted pharmacy MCP only; initial immediate readiness raced startup, repeat passed all four operational checks. Evidence/clinical readiness false. MCP and all three existing timers active. Promotion dry run: 226 scanned, zero ready/promoted/failed. Live nonempty SWM evidence-list retrieval and clinical correctness remain unverified. No new dependencies, patient data, source approvals, publications or other-project changes.

## Safety-priority extraction follow-up — 2026-10-31

Revised and synchronized the pharmacy-only curator prompt to prioritize explicit emergency/referral criteria, exclusions and contraindications within the existing cap; require warnings for omitted/unreadable safety sections and avoid publisher-geography jurisdiction inference. Deployment byte-match guard passed. Both scheduled workers inactive during synchronization. Explicitly archived the two earlier French-source proposals with hashes/reasons under private `data/curator-history/safety-priority-2026-10-31/`; all old unsigned packages preserved, no approval migrated. Bounded shared-lock re-extraction completed: 12 and 20 candidates, both prepared unsigned v5, no reported errors. Automated follow-up QA passed receipt/source/proposal/prompt/template hashes, exact quotes/pages, complete ordered sourceEvidence and warning retention. New proposals contain 32 candidates/41 passages; rhinosinusitis urgent escalation page 2 and urinary hospital/specialist referral page 12 are now captured rather than silently omitted. Malformed fever threshold remains unreconstructed/flagged; source warnings disclose residual omissions/table/timing uncertainty. Jurisdiction unknown on31/32 candidates, one explicitly Canadian-attributed. No invented dates, lost-exception defect or clinical approval identified; rendered originals/current validity and reuse rights still require qualified review. Promotion dry run scanned 228: zero ready/promoted/failed. Readiness operational true, evidence/clinical false. Objective-level acceptance map added in `backend-delivery-gates.md`.

Fixed collector/vault upstream unchanged-state integrity: checkpoint now retains intake slug with source hash, verifies bounded no-symlink current payload/completed private receipt before skip, and routes legacy hash-only state through guarded intake once. Missing/edited draft or receipt fails without repair, re-ingestion or refreshing collector checkedAt. Connected mock fixtures updated; full suite262/262 and syntax checks passed before fairness follow-up. Live two-source collector migration succeeded (two idempotent intakes, zero errors/no sharing); second replay verified two unchanged, zero ingestion/errors. Added private atomic vault attempt cursor persisted before every eligible attempt, including failures, so persistent bad files cannot starve later files within the existing limit. Cursor corruption/symlink/write errors fail closed; dry runs do not change it. Rotation remains bounded to first1000 directory entries. Final full suite **265/265** and `npm run check` passed, including integrity state migration, damage refusals and failure fairness. Live dedicated-folder dry run: one eligible source validated, zero failures/no writes. Existing timer cadence and budgets unchanged. No schedule/batch increase, approvals, publication or patient processing.

## Next actions, in order

1. Rotate writer password with owner coordination; establish version control and protected backups excluding credentials, private originals, patient data and runtime artifacts.
2. Obtain primary agreement/tariff/RAMQ evidence; inspect blocked source pages with provenance-preserving excerpts and rights review.
3. Expand narrowly scoped eligible exact-excerpt packages using source-bound reuse permissions; keep unknown rights/support private. First automatic package and real SWM-only search/get passed on 2026-11-02.
4. Expand requirement-level reviewed coverage and pharmacist-reviewed synthetic answers; distinguish graph from official-web fallback.
5. Validate a real organization-authorized client's attachment handling; no clinical-action connector without explicit authorization and confirmation boundaries.
6. Measure pipeline failure/freshness, retrieval latency, memory/conversion load and mobile performance; set performance budgets from measured baselines.

## Operational handoff

- Read root `AGENTS.md`, this file and `features.md` at session start. Read connected code/docs before changing behavior.
- Run `npm test` and `npm run check`. CLI environment: `node --env-file=.env scripts/<name>.mjs ...`; never print `.env`.
- Pharmacy service: `aipharmagent-mcp.service`; ingestion timer: `aipharmagent-ingest.timer`. Public aggregate endpoint: `/status` (not `/api/status`). Restart only pharmacy components when needed.
- Deploy only public site assets to the pharmacy web root. Source/runtime folders must never be copied to the site.
- Only source-intake vault folder: `/home/miniclaw/Documents/notebot/AI PharmAgent/`, direct children only. Do not put these dev notes there; repository clippings are not automatically watched.
- Daemon query bindings are nested under `result.bindings`; decode quoted RDF literals. Do not assume a successful WM write implies SWM presence.
- Locks after killed processes: verify the writer is stopped before removal; never delete live locks or successful receipts.
- At session end update this handoff and affected feature rows with actual checks, blockers and next steps. Keep distilled decisions only, not full conversations or sensitive content.


## Automated publication checkpoint — 2026-11-02

- Implemented `scripts/publish-eligible.mjs`: regenerate from receipt-bound source/proposal, exact extractive claim only (not model paraphrase), complete ordered passages/warnings, unknown jurisdiction and no inferred effective dates. Separate immutable automated identities and exact labels; optional legacy human verification remains unchanged. No VM or chain publication. Current reuse policy deliberately supports only exact source-bound OPQ partial-reproduction permission, at most one candidate/2,000 passage characters/25% of staged source. Other licenses/unknown rights remain blocked.
- `scripts/resolve-opq-source.mjs` performs bounded named-original retrieval through existing OPQ acquisition/privacy/private intake, preserves original PDF hashes/pages, and derives a non-overwriting rights record only from the explicit permission. No model browsing or 403 workaround. Model prompt synchronized pharmacy-only, legacy proposals/packages preserved. Both scheduled loops now invoke deterministic eligibility after preparation; no human approvals supplied. Automatic missing-rights blocking is expected, not successful publication.
- Verified source: OPQ `https://www.opq.org/wp-content/uploads/2022/08/Guide_delegation_VF.pdf`, original SHA-256 `69fad9fbfed4dcf179184fef3ccf99080761f6c65f866437b753e38c3c67b879`. Two bounded intake attempts: pages 2/3 yielded zero candidates; pages 2/5 yielded two. Selected first small exact excerpt from page 2 about the purpose of OPQ guides, not a delegation authorization or treatment recommendation. Source payload fingerprint `d1165edcce3960a3357a85d6fb7c01f559d8094c17e31dffe190952febdf5958`.
- Published one candidate/32 triples as `automated-0f61abd497dc431c87a385816e50c4e6cd26a55c8d3eb2bf2ed8e0f967afbb06` at 2026-11-02T19:10:23.617Z. Initial attempt was refused by the daemon because graph-scoped assets disallow `skipSeal:true`; WM stayed intact, no false receipt. Verified installed daemon route and switched automatic and legacy callers to atomic sealed share (`skipSeal:false`), not VM/chain publication. Exact remote WM/SWM readback passed. Replay returned reused with no duplicate asset/write.
- Live deployed MCP `search_evidence` (`guides`) and `get_evidence` matched the published payload: one complete passage, six complete warnings, source/page, source/proposal/prompt hashes, rights quotation/locator/attribution and **automatically curated; not human verified**, humanVerification `not-human-verified`. All evidence/warning queries used SWM only. MCP search+get measured 531 ms; local loopback address refused connection, documented bridge origin worked. No draft fallback.
- Readiness: operational true, evidence retrieval true, clinical false, ready false. Probe durations status/identifier/graph/search: 110/2/27/244 ms. Sampled evidence one, automated one, reviewed/human-verified zero. Coverage and public inventory distinguish automatic discovery from human-reviewed coverage and do not imply current remote presence solely from local receipts.
- Pharmacy MCP restarted only; MCP and ingestion/curator/check timers active. First unattended scheduled publication cycle not yet observed. Private originals, eligibility records and runtime packages were not copied to public hosting. Patient service, credentials and other-project configuration unchanged.
- Remaining: heuristic privacy is not certification; rights interpretation remains narrow; paraphrases and inferred dates are intentionally not published. No clinical completeness/current applicability, legal authorization, reimbursement or clinical-answer accuracy established. RAMQ access/current agreement/tariff gaps, weak writer-password rotation, Git/backups and patient-service launch gates remain.
- Final verification: **284/284 `npm test` passed**, `npm run check` passed. Direct aggregate SWM count: **32 triples**, matching the one package. Public `site/llms.txt` only copied to pharmacy hosting and byte-matched; no HTML/visual changes or private files deployed. Dedicated original-resolution helper now derives the explicit source-bound OPQ rights record automatically; regression verifies it never overwrites an existing decision. Unsupported generic CC-grant handling was removed rather than trusting a locally asserted license text. No Git/CI/backup claim.

## Curator activation and publication backlog — 2026-11-03

- Root cause of hourly extraction failure: unchanged current prompt but 212 source folders contained older-prompt proposals; intentional migration refusal consumed the four-document budget before model invocation. Project/installed prompt byte-match; no provider/credential change needed.
- Explicitly migrated 212 proposals under the shared foundation flock while both scheduled writers were stopped: copied exact bytes into per-source `proposal-archive/<timestamp>/`, verified SHA-256, recorded source/proposal/old/new prompt hashes and reason before removing the active old proposal. All prepared packages, human reviews, originals, receipts and the already-published source were preserved. This supersedes old current-proposal counts, not shared evidence; no approvals/statuses migrated. Re-extraction remains capped at four documents per hourly run.
- Hourly loop now runs `publish-eligible.mjs --batch --max=4` once independently after extraction/preparation, including extraction failure/empty queue. Batch cursor is private/atomic, prioritizes fresh then least-recently-attempted sources, distinguishes newly published/reused/blocked/failed, sanitizes errors and retains all prior eligibility gates. Expected rights blocks are not integrity failures. Scan bounded at first 1,000 inbox entries; stale crash locks require operator investigation. Sources without explicit eligible rights still do not publish.
- Bounded named-original retrieval staged OPQ prescription PDF pages 2/23/25 and derived its exact source-bound partial-reuse record. Two model candidates, one eligible exact-excerpt package. Dry-run passed; published one candidate/34 triples as `automated-a23b269a1ff5350e4cc0b597f5b11d4965360fb520070e753983e2d5c2ac995a` at 2026-11-03T22:52:37.158Z. Live SWM search (`prescri`) and get returned status, passages, warnings and reuse basis. Direct SWM aggregate: **two entities, 66 triples**. All automatically curated; not human verified. Not proof of clinical completeness/current applicability.
- Started pharmacy curator service after migration with unchanged extraction budgets; it was activating/running while remaining verification completed. Both pharmacy curator/ingest timers active. Installed updated service description/budget comment and daemon-reloaded only; no other-project service/config/credential changes. Await current cycle completion to confirm unattended aggregate outcome.
- Final checks **287/287 `npm test` passed**, `npm run check` passed. Live readiness operational/evidence true, clinical false; sampled automatic evidence two, reviewed/human-verified zero. Historical source/proposal inventories are stale after migration and must not be used as clinical coverage. Missing rights resolution for older intake, exact-quote length limits, existing RAMQ access and clinical applicability remain blockers, not reasons to weaken safeguards.
- Current systemd cycle completed successfully 2026-11-03T22:53:36.390Z: four new proposals, four candidates, one empty proposal, three prepared packages, two existing SWM assets verified/reused, zero new publications, zero publication blocks and zero errors (`ok:true`). Duration ~55 seconds. This proves the activated extraction/preparation/independent publication backlog cycle works; it does not imply the newly prepared sources have reuse clearance. SWM remains two entities/66 triples; the second asset was published manually immediately before this cycle.

## Continuous curation throughput — 2026-11-03

- User requested assessment of all WM and faster graph growth. Removed one-hour idle delay, not eligibility safeguards: curator timer now boots after one minute and starts the next bounded cycle one minute after completion. Installed pharmacy timer, daemon-reloaded and restarted it; started a cycle immediately. Four-document/correction/time budgets and ingestion flock unchanged. Model usage/cost can recur continuously while work remains; no parallel unbounded workers. Worst-case slow sources remain slow by design rather than timing out prematurely.
- Live graph measurements before this run: private WM **1,172 subjects / 13,736 triples**, including 650 SourceDraft, 503 SourceExcerpt, nine ClinicalDocument and ten clinical-rule/protocol entities (type counts can overlap). SWM **two entities / 66 triples**. Local receipt-backed source inventory is not a reconciliation of every remote WM entity; legacy SourceExcerpt/clinical types need provenance/reuse assessment before promotion, not blanket sharing. This scope gap remains explicit.
- Timer regression updated and existing **287/287 tests passed**, `npm run check` passed before inventory addition. Current live cycle outcome pending; do not claim changed cadence has added publications. No human approval prerequisite was introduced. Unresolved source support, privacy and rights remain private. One-candidate OPQ partial-reproduction limits were not weakened merely to increase counts.
- First continuous-cadence activated cycle completed 2026-11-04T04:07:45.008Z (host local date 2026-11-03): four new proposals, four prepared packages, two existing publications verified/reused, no new publications, zero errors, ~73 seconds. Faster extraction works; lack of source-bound reuse eligibility still prevents newly prepared non-OPQ material from automatic publication. All remote WM types have sourceDocument/sourceQuote predicates, but their presence alone does not establish support/rights or permit bypassing receipt-bound acquisition.
- Added read-only `scripts/curation-backlog.mjs` inventory, full directory iteration rather than first-1,000 scan, no model/graph writes and no source-text output. Live snapshot: 222 local source folders, 221 valid receipt-backed private sources, one integrity-blocked, one unsupported shape, 182 unprocessed, 39 current proposals (19 empty), two rights records and 219 unresolved-rights sources, two local publication records. Categories overlap; rights records are not eligibility decisions; local receipts do not reconcile all 1,172 remote WM subjects. Snapshot changes as continuous curation runs. Regression suite/check passed (287 tests before new inventory tests arrived).
- Inventory verification completed: two targeted inventory tests and **289/289 full tests passed**, `npm run check` passed. Later live local snapshot: 221 valid private sources, 219 unresolved-rights sources, 41 current proposals (19 empty), 180 unprocessed, two local publication records. A second accelerated cycle produced four new proposals/three preparations, zero new publications, two reused assets, zero errors. No remote-WM reconciliation or new rights eligibility inferred from these counts.

## WM reconciliation and flow diagnostics — 2026-11-04 (work in progress)

- User authorized full remote WM reconciliation and/or broader reuse resolution. Direct graph counts still WM 1,172 subjects; type/sourceHash aggregates expose two pipelines: 650 SourceDraft subjects (649 fingerprinted), and 522 legacy subjects without sourceHash. Local `kg/jsonld` has exactly 522 entities across nine secondary toolbox files: 503 SourceExcerpt, nine ClinicalDocument, three FollowUpProtocol, five DoseAdjustmentRule, one ReferralCriterion and one MonitoringParameter. These are local legacy-source correspondences, not verified primary evidence: sources are document URNs, status human_review, not authoritative public URL grants. Never silently convert their old gate/status into human verification or automatic reuse permission.
- Added fresh `curation-backlog` aggregate to every completed curator cycle; inventory failure is explicit without discarding successful publication accounting. Targeted five loop tests passed, including inventory failure. Full reconciliation and grounded reuse resolver verification pending; no new shared material claimed by these diagnostic changes.

## Completed remote reconciliation / connected reuse resolution — 2026-11-04

- Implemented read-only `scripts/reconcile-wm.mjs` with 200-subject keyset pagination and bounded metadata queries. Initial all-1,172 assessment: 649 exact receipt-backed intake matches, 522 exact legacy seed payload matches, one unreconciled subject. Preserves raw/re-written legacy URNs and multivalued data; no graph writes or private IDs/text emitted. `remoteSubjectsAssessed:true`, `complete:false` because one known local integrity-blocked source remains; source citations alone are not eligibility. Not snapshot-isolated; 10,000-subject bound is explicit.
- Connected `resolve-source-reuse.mjs` after successful preparation in both foundation/curator loops; source-specific expected blocks do not fabricate eligibility. Resolver supports exact same-hash named OPQ original reacquisition/permission extraction, private immutable original artifact, duplicate-original budget protection and existing-record preservation. Publisher independently reparses/rehashes resolved original including before share. Preserved privacy, provenance, exact support and 1-candidate/2,000-character/25% limits. Expanded curator service budget to 40 minutes for bounded rights attempts plus existing extraction/preparation/publication budgets; installed pharmacy unit and daemon-reloaded, no other-project changes. Timer remains one minute after completion. All completed curator cycles include local backlog inventory.
- Grounded INESSS finding: original `https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guides_ITSS/ITSS_Syphilis_WEB_FR.pdf`, SHA-256 `bad94724d20d6de11d21ed5718eb2c41e2518fe405b3a9a58af3330fd74a339d`, page 6 grants reproduction only for noncommercial purposes with attribution. Project applicability to noncommercial restriction unestablished: stays blocked; owner must establish permitted use or obtain permission, not have an agent invent a grant. Older OPQ source variants correctly blocked from multiplying already-recorded original budgets. Legacy secondary toolbox material remains private pending source/reuse eligibility.
- Verified end-to-end new named OPQ substitution source: bounded original pages 2/5 privately staged, two curator proposals, eligible dry run, one exact-excerpt candidate published as `automated-6457569801ed3344f7ffda9f67fe9df2004caecd92a41474e760c5d3de62de8f` (32 triples) at 2026-11-04T05:09:35.124Z. Retry returned reused. Direct SWM-only search/get matched complete passage and all six warnings, reuse basis and exact automatic/not-human-verified label. Initial local URN passed directly to get was correctly rejected; canonical pharmacy ID succeeded. No draft fallback or relaxed ID guard.
- Current direct SWM **three subjects / 98 triples**. After new two-page intake, WM reconciliation **1,174 subjects**, 651 exact receipt-backed matches, 522 exact legacy payload matches, one unreconciled; 223 local folders/222 valid receipts/one blocked. Remote enumeration complete; local integrity/rights completion is not. Existing 1,172 were all accounted for before adding this source.
- Final verification **301/301 `npm test` passed**, `npm run check` passed. Source reusability beyond recognized OPQ grants, unresolved legacy source provenance, one integrity blocker, conditional INESSS use and clinical correctness remain explicit next actions. No Git/CI/backup or all-WM-publication claim.

## Owner-declared noncommercial use / INESSS grant implementation — 2026-11-04 (verification in progress)

- Owner confirmed project use fits source permissions and intends free/open-source operation. This resolves the project-purpose declaration for exact INESSS noncommercial-attribution grants, not copyright ownership or unrestricted relicensing. Added INESSS attribution-only and noncommercial-attribution policy handling to publisher, SWM readers, readiness and backlog accounting. Existing private-source integrity, quote-only claims, per-original duplicate budget, one excerpt/2,000 characters/25% bounds and automatic/not-human-verified status remain.
- Noncommercial publications retain source attribution/exact notice and an explicit downstream warning that the project’s open-source license does not relicense third-party excerpts. No commercial grant, images or unknown notices inferred. Missing notice, hash changes, privacy, copy-prohibited originals and unsupported hosts remain blocked.
- Found resolver failure scanning beyond the real PDF page count and overly narrow single-line permission matching. Resolver correction uses actual bounded PDF metadata, up to ten rights pages, exact multiline notice matching and explicit HTTPS source restrictions; never accesses beyond the original. Temporary PDFs private/deleted. Current connected tests pass; final live staging/publishing snapshot pending.
- Pharmacy MCP alone restarted for new reader policy support; initial readiness during startup failed, subsequent probe operational/evidence ready true and clinical ready false. No other-project components changed.

### Completed noncommercial grant verification and publication — 2026-11-04

- Assessed all 74 current INESSS PDF sources against same-hash originals: nine resolved/staged and independently reverified, 41 blocked (no recognized notice in first ten pages), 24 failed closed on other safeguards including privacy. Four non-PDF INESSS sources not included. English noncommercial notice was grounded in the actual syphilis original page 6; matching permits whitespace/line-wrap/apostrophe variation only, not invented translations. Real page count/copy permissions inspected; encrypted copy-prohibited/password-blocked artifacts refused. Legacy OPQ artifact verification remains compatible; publisher binds record policy explicitly.
- Published all nine newly resolved INESSS sources in existing four-source bounded batches, no failures/blocked publication attempts. Direct remote SWM **12 subjects / 432 triples**, up from three/98. Every new package verified via live SWM-only search and get against exact local passage sets, every warning, reuse policy and attribution; NC warning and exact automatic/not-human-verified label retained. First new asset `automated-6962b74b8432f2c05137447bf051a96275c77277dfc7c12f2713717ac3d7e294`; no fabricated human review. Existing assets reused instead of duplicated.
- Latest local backlog: 223 folders, 222 valid receipt sources, one integrity-blocked, 219 current proposals (63 empty), three unprocessed, 12 rights records/publications, 210 unresolved-rights sources. Counts are source-level and categories overlap, not 1:1 remote-subject publication promises.
- Final **307/307 tests passed**, `npm run check` passed; pharmacy MCP live operational/evidence readiness true, clinical readiness false. Pharmacy timer active; no other-project deployment or public/private-source export. Reuse is source-specific and conditional; owner must reassess before commercial use. Remaining actions: distinguish true privacy flags from false positives without bypasses, inspect actual permission variants or source-specific terms for the 41 no-notice blocks, resolve unsupported/nonpublic originals and legacy provenance. Missing evidence stays private, not silently granted by open-source status.

## Promotion pass — privacy, reuse budget, and pipeline repair — 2026-11-04

- User directed that promotion proceed for a well-structured SWM, with source restrictions respected. No restriction was waived: third-party notices and attribution remain attached to every package.
- Privacy false positive fixed: the resolver scanned raw compressed PDF bytes with `\d{3}[\s-]\d{3}[\s-]\d{3}`, matching binary noise such as `494 494 494` and refusing 21 public INESSS originals. Privacy now runs on real PDF metadata and extracted text only; genuine identifiers on inspected pages still block. A regression asserts noise passes and `Patient: Tremblay` still blocks.
- Original-level excerpt budget: the blanket "duplicate original" block was replaced by a cumulative cap. Rights records now carry a measured `originalChars`; the publisher recomputes it (forged values block) and requires published-plus-new excerpt characters for that original to stay within one quarter of the original text. This is stricter than per-source limits once several versions exist, and it unblocked legitimate additional OPQ excerpts.
- Curator loop no longer re-prepares and re-downloads all historical proposals every cycle (220 prepares, 157 packages, repeated original fetches per minute). It now prepares and resolves reuse only for new proposals; the publication backlog still covers everything. Cycle cost fell to about a minute.
- Queue error accounting: a non-zero CLI exit with valid JSON is no longer double-reported as `queue-failed`; per-item errors remain `extraction-failed`. Stale `data/discovery/loop.lock` from a crashed run cleared.
- Deployment drift fixed: `~/.config/opencode/agents/aipharmagent-curator.md` had gained an unauthorised `model: 9router/accurate` line, which made every cycle fail the installed-versus-versioned prompt assertion. Restored byte equality with `prompts/aipharmagent-curator.md`; no prompt content changed, so proposal prompt versions stay valid.
- Intake now skips whitespace-only chunks, which previously produced a `SourceDraft` segment that no review could accept.
- Quarantined three unpublished sources (moved intact with READMEs, reversible): synthetic `rni-demo` (file:// source, no receipt), an MSSS HTML page whose text was site navigation plus a blank segment, and an INESSS cellulitis PDF whose curator CLI repeatedly exits 1 and whose original carries no recognised notice. These failed every cycle without being publishable.
- Evidence review: Publications du Québec gazette/law sources state reproduction is forbidden without the Éditeur officiel's written authorization, and MSSS pages carry no reproduction notice, so those stay private. Remaining INESSS sources with no recognised notice in their first pages also stay private.
- Promotion result this pass: SWM grew **12 → 19 entities, 432 → 672 triples**. Live SWM-only audit of all 19 confirmed exact status `automatically curated; not human verified`, attribution containing the rights URL, allowed policy (6 OPQ, 13 INESSS noncommercial), mandatory limitation warning, total excerpt under 2,000 characters and no duplicate passages.
- Final state: WM 1,174 subjects / 13,762 triples. 220 receipt-backed sources, 0 integrity-blocked, 0 unprocessed, 220 proposals (63 empty), 21 rights records, 19 publications, 199 rights-unresolved. A clean curator cycle reports `ok:true` with 220 reviewed, 0 prepared, 4 reused.
- Verification: **309/309 `npm test` passed**, `npm run check` passed. Readiness operational/evidence true, clinical false. No Git/CI/backup claim.
- Remaining blockers, in priority order: 63 empty proposals need better extraction input rather than looser publishing; 103 secondary AQPP slide segments require primary-source corroboration; ~56 INESSS and 37 OPQ HTML sources carry no recognised reuse notice; Publications du Québec forbids reproduction; clinical applicability remains unverified.

## Website continuation checkpoint — 2026-11-04

- Verified the prior existing MIT `LICENSE`, explanation page, home links and styling in files; did not recreate or expand them. The plan's earlier reported test total was not treated as verified; this checkpoint records only current runs.
- Corrected connected publication wording without changing the stricter contribution path:
  - `site/writer.html`: a deposit starts private and is neither acceptance nor immediate publication; bounded extraction, private WM, structure/exact support/provenance/privacy/reuse/duplicate-version checks, blocked material staying private, the exact `automatically curated; not human verified` label with French explanation, separate optional exact-payload human verification and pharmacist use-time assessment. Preserved form IDs, authentication, limits, patient prohibition and contribution consent/corroboration/human review. Added `/comment.html#fonctionnement` link and `tabindex="-1"` on `#main`.
  - `site/writer.js`: success now reports a private draft received and conditional sharing, not human approval or automatic publication.
  - `site/site.js`: false clinical readiness no longer implies an empty shared corpus; neutral wording says documentary availability does not demonstrate clinical readiness and automatic excerpts need pharmacist applicability assessment.
  - `site/comment.html`: separated selected OPQ/INESSS excerpts already published/retrieved at the 2026-11-04 checkpoint, bounded collection targets, and external-reference-only resources (INSPQ, APES, RUSHGQ, Santé Canada, PubMed). Added one goal-only mission sentence, one intended structured-summary versus fictional-preview sentence, and local-MIT wording without a public-repository claim.
  - `site/llms.txt`, `site/index.html`: aligned local-MIT wording and script cache reference. No CSS change was needed; existing source/list styles wrap at all checked widths.
  - `README.md`: onboarding now distinguishes private intake, deterministic automatic eligible publication, separate legacy/exact-payload human verification, SWM-only retrieval and clinical-use assessment; removed present-tense empty/no-automatic claims.
- Checks: `node --test test/site.test.mjs test/site-comment.test.mjs` 28/28; full `npm test` **319/319 passed**; `npm run check` passed. Synthetic browser checks (local `site/` only, mocked status/writer, no real writes) 72/72 at 1440/390/320 px: no horizontal overflow, source groups readable, comment works with JavaScript disabled, home clipboard-denied fallback, valid/malformed/unavailable statuses, all four writer modes, synthetic 401/400/network errors, skip/focus and internal hash links. The browser harness lives outside the project; mocked success/errors do not validate a live backend.
- Read-only link checks: APES, PubMed, OPQ, INESSS, PIQ, Assemblée nationale and Réclamacie returned HTTP 200. RUSHGQ redirected to `https://rushgq.org/`. INSPQ, RAMQ and LégisQuébec returned HTTP 403 from this host; Santé Canada timed out. Those failures are reported as unverified access, not clinical/reuse approval or correct/incorrect content. No bypass attempted.
- Not deployed; no graph, service, schedule, credential or backend changes. Public repository remains unverified; third-party source restrictions remain; clinical applicability, human-reviewed coverage and external-client guarantees remain unestablished. Writer password rotation and versioned backups remain separate operational blockers. Next: owner/reviewer inspection, then authorize public asset copying.

## Privacy and legal foundation — 2026-11-07

- Extended the existing `docs/patient-launch-checklist.md` instead of creating a second framework. It now holds the evidence-backed Loi 25/P-39.1 control matrix, LRSSS applicability question, conditional PIPEDA and non-default HIPAA/GDPR, code-inspected data-flow inventory, role ownership, unresolved owner/legal decisions, EFVP triggers, outside-Québec assessment/agreement requirements, consent/purpose/minimization, access/correction/portability, retention/deletion/exceptions, incident response, professional secrecy/recordkeeping, clinical processor authorization and launch gates.
- Verified primary guidance on 2026-11-07: CAI Loi 25 changes page, CAI health-sector scope page, CAI incident page, CAI access/correction page, Québec.ca LRSSS professional page and OPQ pharmacological-record/confidentiality FAQ. Findings recorded: the LRSSS list includes some private professional practices and agreement-based providers, so its applicability to the pharmacy clinical service is **unresolved and requires a written legal opinion**; Loi 25 alone is insufficient. Outside-Québec processing is not automatically prohibited but needs an EFVP showing adequate protection plus a written agreement. Enterprise access requests have a 30-day response period; OPQ guidance states record destruction only after at least two years of inactivity or death, and prescriptions after at least two years. HIPAA/GDPR are not default Québec obligations.
- Public notice (`site/comment.html#confidentialite`) now states: no public account/health form, browser-memory-only demo, professional-source-only writer, closed patient service, rights (information/access/correction/portability/withdrawal), 30-day enterprise response, Loi 25 applicability, unresolved LRSSS, conditional PIPEDA, and explicit non-claims: no Loi 25/LRSSS compliance, no Quebec-hosting guarantee, no E2EE, no general no-training guarantee for future processors, no certification of providers/locations. `site/patient-demo.html` now links to that notice and scopes its no-training statement to the demo only. Added a footer privacy link on the home page. No fake privacy officer was named; contact remains the owner-supplied pharmacy address/phone until a responsible person is designated.
- Public assets `index.html`, `comment.html` and `patient-demo.html` were copied to `/root/npm/data/aipharmagent.com/`; live HTTPS byte-match passed for `/`, `/comment.html` and `/patient-demo.html`. `comment.html` had returned 404 live before this copy despite being linked from the home page; it now returns 200. No service restart, clinical route, graph write, processor authorization or production patient use.
- Live Chromium checks at 1440/390/320 px on `/`, `/comment.html` and `/patient-demo.html`: HTTP 200, no horizontal overflow, one `h1`, skip link present, comment page first Tab focus on “Aller au contenu”. The only console error was Cloudflare's injected `static.cloudflareinsights.com` beacon blocked by CSP on all pages; no beacon execution or write observed. Edge injection should be disabled by the owner; CSP was not weakened.
- Targeted `node --test test/site-comment.test.mjs test/patient-demo.test.mjs` 19/19; full `npm test` **324/324 passed**; `npm run check` passed. New assertions guard the rights/legal/non-guarantee wording and the demo's no-compliance claim.
- No code was added for retention, deletion, access/correction, incidents or processor authorization because the required owner/legal decisions and periods are not yet specified; implementing them now would invent policy. No pharmacist validation, legal opinion, EFVP, processor contract or backup is claimed. Next: designate the legal controller/privacy officer, obtain the LRSSS opinion, approve the EFVP and processor terms, then implement and test the retention/access/incident workflows before any real patient route.

## Private Git repository and source review — 2026-11-07

- Created private GitHub repository `brxtrac/aipharmagent-cg` (branch `main`, visibility `PRIVATE`), remote `origin`, initial commit `5a04e690689b7d94688757f37c3154b08c86020d`. Readback via `gh repo view` and `git ls-remote` matched the local commit. No existing public `brxtrac/aipharmagent` repository was overwritten or made private; that older public repository is a different DKG v10 layout and remains untouched.
- Tracked 165 files only: project source, docs, tests, synthetic fixtures, public site assets, pharmacy deploy definitions, schemas, prompts and agent profiles. Excluded via `.gitignore`: `.env` and env variants, `data/`, `inbox/`, `clippings/`, `kg/jsonld/`, `.opencode/plans/`, PDFs/source originals, receipts, keys/databases, logs and backups. No blanket `git add .` was used. `git diff --cached --check` passed. The private repository is not a backup of excluded private originals, WM/SWM contents, keys or clinical state.
- Added local MIT `LICENSE` (2026 brxtrac and AI PharmAgent contributors), `license: MIT` in `package.json`, and README setup/licence/security sections. MIT covers project-owned code and documentation only; third-party documents, quotations, datasets and source originals retain OPQ/INESSS attribution, reproduction and noncommercial terms. No blanket clinical-corpus licence was granted.
- Automated CI was not added. The host-local `aipharmagent-check.timer` runs synthetic/offline `npm test` and `npm run check`; it is not remote CI and receives no production credentials. No DKG development mirror or protected backup was enabled.
- Verification after the changes: `npm test` **325/325 passed**, `npm run check` passed, targeted loop/lock regression tests passed, and the staged file list/secret scan found no credentials, `.env`, private intake, PDF originals or legacy corpus. These are engineering checks, not a security or clinical certification.
- Independent review was requested but the review subagent was unavailable because the subagent depth limit was reached; the review below was performed directly, read-only, against code/docs/tests/site/deploy without opening private material. Ranked findings:
  1. **High — writer password rotation remains open** (`README.md:12`, `docs/dev-memory.md:59`). The configured owner password is low-entropy and bearer/Basic credentials have no per-user identity or audit trail. Do not widen exposure before owner-coordinated rotation.
  2. **High — legal/clinical launch gates remain unresolved** (`docs/patient-launch-checklist.md:13-14,45-46,55-57`). No named controller/privacy officer, written LRSSS opinion, EFVP, processor contracts, retention/deletion or incident procedure. No real patient route may open.
  3. **High — no verified protected backup or key custody** for private WM/SWM, rights originals, publication receipts or the synthetic clinical key. The private Git repository deliberately excludes those artifacts. Retention and restore have not been tested.
  4. **Medium — crash-stale locks still fail closed** for per-source curator/publication, batch, vault and intake paths (`scripts/review-queue.mjs:173`, `scripts/publish-eligible.mjs:221-222,279-280`, `scripts/vault.mjs:68`, `scripts/intake.mjs:179`). Fixed the shared discovery loop lock with PID-liveness reclamation and regressions (`scripts/loop-lock.mjs`, `test/loop-lock.test.mjs`); per-source locks still require operator confirmation after a killed process.
  5. **Medium — a crashed `running` curator attempt is treated as quarantined forever** (`scripts/review-queue.mjs:184-185`); a stale `.curator.lock` also returns an error until manually cleared. This preserves fail-closed behavior but can strand a source; no source/publication was silently approved.
  6. **Medium — MCP auth is bearer-only with no OAuth, per-user roles or clinical audit trail** (`server.mjs:144-160`); unauthenticated session creation is not separately rate-limited. Acceptable for the current private/synthetic scope, not for wider or clinical exposure.
  7. **Medium — public site and reader claims remain bounded but automatic evidence is still not human-verified** (`evidence.mjs:81-86`, `site/index.html:58-60`, `site/comment.html:114-118`). Clinical applicability, current dates, jurisdiction and RAMQ/agreement coverage remain unverified; `clinicalReady` stays false.
  8. **Known, not defects** — RAMQ/LegisQuébec access returns 403; many sources have unresolved reuse rights and stay private; exact-excerpt publication is intentionally narrow; legacy reviewed assets are separate from automatic identities. These are blockers, not reasons to weaken gates.
- Next: rotate the writer password with owner coordination; establish encrypted protected backups and restore tests including excluded private material; fix or explicitly operate the remaining stale per-source locks; obtain the legal/EFVP/privacy-officer decisions; then resume clinical readiness work. Do not describe the private Git repository as a backup, CI, clinical validation or human review.

## Credential-scope stop and public asset refresh — 2026-11-08

- Owner added `DKG_API_TOKEN` to the pharmacy `.env` and authorized the bounded rollout. Programmatic presence check (no value, hash or env contents printed): `DKG_API_TOKEN` present, `DKG_AUTH_TOKEN` absent. Read-only daemon probes authenticated the token (HTTP 200) but showed it is byte-identical to the daemon's shared `/root/.dkg/auth.token`, resolves as a **node-operator** rather than agent-scoped principal, and `GET /api/agent/identity` names the agent `tracabot`. That is known other-project credential reuse and broader than pharmacy scope, so the rollout stopped before restarting any service. No token rotation, global configuration, other-project edit or `.env` removal was made.
- Read-only SWM aggregate with that credential: **672 triples**, matching the last recorded 19 published entities. Count-only query; `aipharmagent` exists and the fixed scope is intact. No private payload was requested.
- `deploy/` templates and installed `mcp`, `ingest`, `curator`, `check` services plus the three timers are byte-identical; no unit change or daemon-reload was needed. `/usr/bin/flock`, `pdfinfo` and `pdftotext` are present. Existing zero-byte `/run/lock/aipharmagent-*.lock` files and `data/discovery/loop.lock` are compatible with the OS-flock holder (`flock … /bin/cat`), which never unlinks or rewrites the lock file; none was deleted or replaced. No vault/curator/foundation worker was running; ingest and curator timers remain `enabled/inactive`.
- Public deployment: the five live copies were backed up under gitignored `data/deploy-backups/site-20261108T034312Z/` with a SHA-256 manifest, then only `writer.html`, `writer.js`, `styles.css`, `site.js` and `llms.txt` were copied from `site/`. Webroot and live HTTPS SHA-256 byte-match passed for all five, resolving the previously recorded drift. No private/source folders and no CSP change; the Cloudflare beacon remains blocked by the existing policy.
- Verification: **349/349 `npm test`**, `npm run check` exit 0. Synthetic local browser harness **90/90** at 1440/390/320 px. Live Chromium **13/13** page-width checks (`/`, `/comment.html`, `/writer`, `/patient-demo.html`): HTTP 200, no horizontal overflow, one `h1`, skip link; the only failed request is Cloudflare's injected `static.cloudflareinsights.com/beacon.min.js`, blocked by CSP as before.
- Live service read-only checks still on the pre-repair MCP process (not restarted): health/status 200 with `sharedClinicalReady:false`; `/mcp` 401 without and with an invalid reader token; `graph_info` fixed `aipharmagent`/SWM/reader; reader `stage_source` denied; SWM search returned three automatic excerpts, all with the exact not-human-verified label, complete provenance and 8/6/5 warnings; `get_evidence` matched the same id/label/warnings/source/page; wrong writer password returned 401 without intake. Readiness: operational and evidence true, clinical/ready false. Retrieval runs through the old process's legacy global-token fallback (removed in `a4d862d`), so it does **not** demonstrate a pharmacy-scoped credential.
- Blocked/next (superseded 2026-11-08 by explicit owner authorization of the shared node credential; retained as the historical decision at that time): create a distinct DKG agent-scoped token for a pharmacy agent, or an equivalent server-side scope the daemon can verify; set only that explicit value, restart only `aipharmagent-mcp.service`, re-run readiness, and only then resume the existing ingest/curator timers at their prior cadence. Until then the dependent timers stay paused. The stale `aipharmagent-check.service` failed state dates from 2026-11-07T05:09Z, before the current verified commit; current tests pass and the next timer run should clear it. No CI, protected backup, legal/clinical certification, pipeline validation or human review is claimed.

## Shared DKG node credential authorized; pharmacy MCP rollout — 2026-11-08

- Owner specification revision (explicit): one existing DKG edge node, many context graphs for different applications. AI PharmAgent may use the **current shared node-operator credential** for daemon access. This supersedes only the prior requirement for a distinct pharmacy node credential; it does not merge services, graphs or application tokens. The node stays named `tracabot` and was not renamed or modified; no second node/agent/token was created, and the token was not rotated or copied anywhere.
- Honest scope: that credential is shared node administration, not per-graph authorization. The hardcoded `aipharmagent` graph plus WM/SWM views are an application constraint, not server-enforced isolation, so the shared credential's blast radius is every graph the node operator can reach. Application-level boundaries that remain real: intake WM-only, readers SWM-only, no draft fallback, fixed graph ID, separate reader/owner application tokens, writer password hash and pharmacy-only services. Do not reuse other projects' application credentials, services or graph data; do not relax this further without a new owner decision.
- Deployment prerequisites re-verified: working tree clean on `main` at `00e14fd225f18828cf3025310460b4110681ec95`, matching the private `brxtrac/aipharmagent-cg` remote (`gh` reports `PRIVATE`); only source/docs staged here. `/usr/bin/flock`, `pdfinfo` and `pdftotext` present. `/run/lock/aipharmagent-*.lock` and `data/discovery/loop.lock` are zero-byte and were never deleted, rewritten or replaced. No ingest/curator/foundation/vault worker was running before the restart.
- Explicit `.env` credential: `DKG_API_TOKEN` present, `DKG_AUTH_TOKEN` absent (presence check only; no value, hash or env contents printed). A single read-only daemon query on the fixed `aipharmagent` SWM graph succeeded (672 triples), matching the last recorded published count. No generic `~/.dkg/auth.token` read was needed or added; the restarted process has no such file descriptor open.
- Reverse-proxy boundary: the nginx proxy container (`npm-app-1`) is on `npm_default` at `172.18.0.2`; MCP binds `172.18.0.1:27133`. No `real_ip`/Cloudflare-header handling was found in the NPM configuration, so client-IP attribution through Cloudflare is not available and the writer auth-attempt bucket may key on the private proxy hop. `AIPHARM_TRUSTED_PROXIES` was **not** widened (no wildcard) because the benefit was not verifiable; forwarded `X-Real-IP` remains ignored unless from an exact trusted peer, which is the fail-safe direction. Revisit only with verified real-client-IP handling.
- Restarted only `aipharmagent-mcp.service`: new PID `3767987`, started 2026-11-07 23:59:34 EST, working directory `/root/aipharmagent-cg`, same installed `ExecStart`/unit, `Result=success`, one explicit `DKG_API_TOKEN` in its environment. Installed pharmacy units remained byte-identical to `deploy/`; no daemon-reload or unit edit was needed. No other service was touched.
- Read-only checks on the new process: `/health` and `/status` 200 (`sharedClinicalReady:false`, pipeline `unavailable`); `/mcp` 401 with no token and with a bad token; reader `graph_info` returns fixed `aipharmagent`/SWM; reader `stage_source` denied; owner `graph_info` allowed; three SWM search results and a matching `get_evidence` carried the exact `automatically curated; not human verified` label, `humanVerification:not-human-verified`, complete source provenance and 5–8 warnings. Readiness: operational true, evidence retrieval true, clinical false, ready false. These are engineering probes, not clinical validation or a per-graph credential claim.
- Resumed the previously enabled `aipharmagent-ingest.timer` and `aipharmagent-curator.timer`; both `enabled`/`active`, cadence and eligibility guards unchanged, `aipharmagent-check.timer` left active. First resumed curator cycle exited 0 with `ok:true` (227 proposals reviewed, 0 new, 0 published, 0 reused, 4 blocked, 0 errors) — the expected pre-existing legacy publication/accounting fail-closed outcome, not a reason to weaken gates. Ingest remains scheduled roughly six-hourly; its next run and any natural publications are recorded when observed, not forced.
- Public assets: webroot `/root/npm/data/aipharmagent.com/` byte-matches source for all ten public files (`index.html`, `comment.html`, `patient-demo.html/.css/.js`, `writer.html/.js`, `styles.css`, `site.js`, `llms.txt`); no copy was needed. Live HTTPS still served three pre-deploy edge-cached objects (`writer.js`, `site.js`, `styles.css`; Cloudflare `cf-cache-status: HIT`, `max-age=14400`, age ~6300 s); a cache-busted request returns the current bytes, so this is transient edge staleness, not origin drift or a deployment change. CSP was not weakened.
- Safe bounded tests: `npm test` **349/349**, `npm run check` exit 0, `git diff --check` clean, run against synthetic fixtures with no production writes. No manual pipeline trigger, model call, source acquisition or publication command was issued.
- Separate pre-existing finding (not changed): `pharmagent-web.service` is an old, enabled PharmAgent web process on `0.0.0.0:3088` with a since-deleted `server.mjs` entrypoint (cwd resolves to `aipharmagent.com.old`). It is outside the current deploy units and the public site/MCP path; it should be reviewed or retired by the owner. It was not restarted, edited or stopped in this pass.
- Still open: legacy sources without the new accounting/artifact requirements stay fail-closed and were not migrated or bypassed; actual source-pipeline completion, live publication under resumed timers, RAMQ/agreement acquisition, writer-password rotation, protected backups/restore, independent privacy/legal/EFVP work and clinical correctness remain unverified. Patient service remains closed; no compliance, human-review or clinical certification is claimed.

## Retired obsolete pharmagent-web.service — 2026-11-08

- Owner explicitly authorized stopping and disabling only the verified deprecated `pharmagent-web.service` (and a final review, with the rest of the rollout accepted). Scope was limited to that unit: no old files/data/unit/config deletion, no mask, no firewall/DNS/proxy/global-node or other-project change, and no source modification.
- Verified before the action: exact unit `pharmagent-web.service` (`/etc/systemd/system/pharmagent-web.service`), `enabled` + `active (running)`, PID 1645 since 2026-10-12 16:16:52 EDT, `ExecStart=/usr/bin/node /root/npm/data/aipharmagent.com/server.mjs`, `Restart=always`. That entrypoint file no longer existed; `/proc/1645/cwd` resolved to `/root/npm/data/aipharmagent.com.old`. It listened on `0.0.0.0:3088` only, every probed path (`/`, `/health`, `/status`, `/api/status`) returned 404, there were zero established connections and no child processes, and the journal had no entries.
- Dependency/routing check before shutdown: no other systemd unit referenced `pharmagent-web`; zero references to port 3088 existed in `/etc/nginx` or the live NPM configuration. `aipharmagent.com` proxy host 6 routes `/mcp`, `/writer-api/`, `/status` and `/health` only to `172.18.0.1:27133` (the current MCP) and serves static files from `/data/aipharmagent.com`. Public `https://aipharmagent.com/` and `/health` were 200 before the change, so no active public path depended on 3088.
- Action at 2026-11-08 06:08–06:09 UTC (01:08–01:09 EST): `systemctl stop pharmagent-web.service` then `systemctl disable pharmagent-web.service`. Result: `inactive` (`dead`) and `disabled`; the `multi-user.target.wants` symlink was removed by `disable`. No mask was applied because there is no socket or activation unit, no trigger, and no other unit references it; a mask was not needed to keep it down.
- Post-change verification: PID 1645 gone, no `0.0.0.0:3088` listener (loopback and LAN connections refused), no residual old-web process or child. `aipharmagent-mcp.service` remained `active` with PID 3767987, `Result=success`, `NRestarts=0`; `aipharmagent-ingest.timer`, `aipharmagent-curator.timer` and `aipharmagent-check.timer` all remained `enabled`/`active`. HTTPS `/`, `/comment.html`, `/patient-demo.html`, `/writer`, `/health` and `/status` all returned 200. All ten public webroot files still byte-matched `site/`. Anonymous and invalid-token `POST /mcp` both returned 401.
- Safe read-only readiness (`npm run readiness`, no writes): `operationalReady:true`, `evidenceRetrievalReady:true`, `clinicalReady:false`, `ready:false`; three sampled automatic evidence items, zero reviewed/human-verified. No clinical, graph, source, model or publication write was performed. Counts observed: 115 official documents, 520 source segments, 1154 candidates, 115 proposals.
- Preserved and rollback: the unit file, both old deployment directories (`aipharmagent.com`, `aipharmagent.com.old`), public webroot, logs and all data remain untouched. A sanitized pre-change record (unit fields, listener/PID/cwd, route checks) and an exact copy of the unit are under gitignored `data/ops-retirement/pharmagent-web-20261108T060838Z/`. `systemctl enable --now pharmagent-web.service` would re-enable the old unit, but it will not start successfully while `/root/npm/data/aipharmagent.com/server.mjs` is absent, so true rollback also requires restoring that deleted entrypoint/old deployment; restoring it is **not recommended** because the service was obsolete, unconnected to public routing and returning 404. This resolves the "separate pre-existing finding" recorded in the previous checkpoint.
- This was a doc-only code change plus systemd state change; `npm test` and `npm run check` were run against the unchanged tree and no source file was modified.

## Review nits: cache version and writer-path browser coverage — 2026-11-13

- Fixed only the two concrete nits from the approved-with-nits review (session `ses_e29e52333ffeUDjc2qEiF8tbo3`); no re-planning and no other change. `site/index.html:76` still loaded `/site.js?v=20261104-site-2` after `0914778` changed that file's pipeline rendering, so the cache version is now `20261113-site-1` and `test/site.test.mjs:322` asserts it. `site/writer.js` was not changed by `0914778` and keeps `20261104-site-2`.
- `test/browser-check.mjs` now records each mocked intake request (query, content type, truncated body) and covers successful file, allowed-URL and contribution submissions plus a destroyed-socket network failure: private-draft receipt, `kind`/`filename` query, forwarded URL and file content, contribution JSON `consent:true`/`noPatientData:true`, consent cleared on success, the explicit unconfirmed-transmission message with the password kept for retry, and no API call for the rejected unlisted URL. The previously unused `writerMode === 'network'` mock branch is now exercised. All traffic stays in the in-process server: no real API write, external request, dependency or production change.
- Follow-up after the same review rejected the first console filter: the harness no longer ignores every `net::ERR_*` resource failure. Only a `net::ERR_*` console error whose location is `/writer-api/intake` (the intentional mocked socket reset) is skipped, and it is counted; every other network/resource failure is still recorded with its URL. A same-origin `/refused.js` socket reset now proves an unrelated failure is reported, and the writer page proves exactly one suppression occurs. Harness **110 checks, 0 failed** at 1440/390/320 px (107 before this fix); targeted `node --test test/site.test.mjs` 20/20; `npm test` **448/448**; `npm run check` exit 0; `git diff --check` clean. Both nits were then approved in that same review; its **448/448** tests and **110** browser checks are historical review counts, not current counts, and the pending flag for this exact pair is closed. No deploy, commit, push, restart, graph write or backend change.
- Not committed, pushed, deployed or restarted, and unrelated uncommitted backend work in `scripts/` and `docs/` was left untouched. The live webroot still serves the previous `index.html`, so the new cache version takes effect only after a separately authorized copy. No clinical, legal or human-verification claim is made.

## Consultation UI Wave 2: schedule-first dashboard, dossier, counter QR and public slot booking — 2026-11-18

- Scope: build the staff-facing and patient-facing UI on the finished Wave 1 backend. No commit, push, backup, deploy, restart or live check in this wave; that is Wave 3. `.opencode/plans/`, Réclamacie legacy and `collecte` legacy files untouched.
- `site/staff.html` + `site/staff-discovery.js` + `site/intake.css`: bright Québec-French discovery page, real pharmacy cards (name, city, phone, verified-host badge) with a primary `Ouvrir l’espace pharmacien →` button and an onboarding card to `/register.html`; header outside `<main>`; bounded 12 s fetch, retry action, `?pharmacy=` redirect kept.
- `clinical/public/consultation/staff.html` + `staff.js` + `consultation.css`: evolved in place (existing IDs, assist, backup, profile, accounts, settings, notifications all kept). Sticky top bar with `+` brand, pharmacy name + « Espace consultations », tabs Horaire (default) / Patients / Historique, sync badge, notifications badge, Settings and logout. Horaire carries the `RENDEZ-VOUS · CONSULTATIONS` eyebrow, French date title, `Liste d’attente [N]` dialog, counter/phone creation actions, date navigation, `+ Ouvrir des plages`, the four filters, summary row, time-slotted appointment cards with channel/state badges, open-slot chips, the 420 px sticky quick editor with a keyboard splitter and the month calendar with count pills. The dossier replaces the view and contains the patient rail (privacy notice, bounded PDF/PNG/JPEG/WEBP/TXT documents with no audio/video control, patient history, session/notes/consent that states the pharmacy record is not auto-deleted) and the clinical column (QR, technician mode, structured answers with the unverified summary label, vitals, eight lab panels with search, age/sex/DFGe/ClCr/FRS with smoking and treated-HTA, role- and submission-gated attestation, completion, follow-ups, Aperçu with pharmacy and de-identified copies, collapsible DKG v10 preview `optIn:false`). `Nouvelle ordonnance` is out of the primary UI; `new-rx` stays in the backend and is created through the technician/API flow. Waiting-list « Planifier » opens the dossier booking panel instead of creating a case.
- `invite.js` now serves both kinds: `consultation` in three stages (motif et contexte; symptômes, traitements, préférences; coordonnées + révision et consentement explicite de conservation) and the existing `new-rx`, in all eight patient locales, reusing the catalog questions/enums. Single-use redemption, fragment stripping, no dossier/history access and the explicit conflict recovery are unchanged; the retention consent travels with the submission as `consentDetails` and is stamped by the server.
- Public booking: `site/intake.html/js/css` fetch `intake.slots` only at the review stage with the live capability, render 30-minute slot chips plus « Dès que possible (liste d’attente) » in eight locales, time out after 8 s without blocking, include `preferredBlockId` and `consentDetails` in the frozen payload and the pending replay, and show the confirmed window, the taken-slot fallback or the waiting-list notice on the receipt; read-only tracking shows the booked window or the waiting notice from the connector copy.
- Backend touch needed by the UI: `staffAssist` handles both case kinds; `submitConsultation` accepts an explicit consent layer and no longer refuses a staff-owned case just because the tenant is not `connected`; the follow-up search carries `q`; entering a view re-reads its data and the idle 20 s poll refreshes the lists.
- Fixed while testing: `d()` returned `c().dashboard` instead of `c().staff.dashboard` (boot crash before login bound); dead `followUpMode`/`showQueue`/`setMode` branches removed; `#summary-warn` restored in the answers panel; lab table wrapped in `.table-wrap` with a positioned wrapper so a wide table scrolls inside the panel instead of widening the page at 390 px; `#queue-list` rows carry `data-case-id` for reliable reopening; cache versions bumped (`staff.html` assets `20261118w3`, `site/intake` assets `20261118-ux-3`).
- Verification this run (synthetic, local): `npm test` **954/954**, `npm run check` exit 0, `git diff --check` clean. Browser with the real modules and Playwright: `test/consultation-browser.mjs` **388 checks, 0 failed**, `test/relay-intake-browser.mjs` **140 checks, 0 failed**, `test/browser-check.mjs` **131 checks, 0 failed**. Covered: schedule default and tabs, waiting dialog, delayed case response, per-case unsent notes, completion, pharmacy isolation, three-window creation, patient booking through the public form, Montréal wall time from a Tokyo device, dark theme, mobile dossier + Back, no horizontal overflow at 1440/1024/768/390/320, QR decoded from the server SVG, new-Rx technician labs/attestation/assist provenance/follow-up search contract in fr/en, no-role attestation refusal, slot chips from `intake.slots`, atomic booking, receipt window and the staff schedule afterwards.
- Not verified and not claimed: qualified pharmacist review of wording and of the FRS/ClCr presentation, real phone camera scan, cross-process slot races in a real pharmacy, Windows service/ACL/restore drill, independent security or privacy review. Everything is uncommitted and undeployed; `clinicalReady:false`, `realPatientData:false`. Next: Wave 3 verifies on the tree, commits and pushes to the private remote, backs up, deploys only the pharmacy components and records the live checks.

## Wave 3: clinical-safety corrections and release preparation — 2026-11-18 (local; not committed/deployed)

- Scope: answered the nine connected caveats from the owner's release instruction on the Wave 1+2 tree. No plan files, Réclamacie, collecte or DKG/MCP/timer changes. Nothing committed, pushed, deployed or restarted in this pass; the parent-requested independent review covers this exact tree and the live cutover waits for its disposition.
- Concrete corrections (all with tests):
  1. Age is exact-DOB only. The RAMQ `YYMMDD` century is never guessed; a RAMQ without DOB leaves age/ClCr unavailable with guidance. ClCr additionally requires a dated creatinine in µmol/L and returns its limitations.
  2. Framingham is refused (`model-not-acknowledged`) until the pharmacist explicitly acknowledges the transcribed, unvalidated table; the result carries model id/horizon/`verified:false`/limitations. A diagnosis of HTA no longer implies treated hypertension; the explicit field (including "unknown") is required.
  3. The AI-facing copy is a structural whitelist (kind/channel/enum+numeric codes/analyte availability/vital kinds). No identity, free text, note, attachment or date can be present; labels state that nothing is transmitted. The full copy is explicitly the identifying local pharmacy record.
  4. Review digest v2 binds answers, labs, vitals, each document content hash + context, clinical meta and provenance; restore recomputes it and refuses any tampering/removal. Pre-v9 v1 attestations are demoted to history (`legacy-digest-version`) at store open and on restore, never current.
  5. Staff-assisted submission without QR: `POST /api/staff/consultations/:id/assisted-submit` with explicit collection+retention consent, stored actor/time, pre-entry baseline, `original_source=staff-assisted-submission`, revision/operation-bound and idempotent; pharmacist review/complete unchanged; backups accept and re-verify it. Dossier shows "Soumission assistée par le personnel".
  6. Patient dossiers are explicit staff-confirmed tenant-local associations with opaque `p_<uuid>` ids; name/DOB is a search hint only; RAMQ is never an id or URL segment; cross-tenant fails closed; UI `Associer à un dossier patient`.
  7. Attachments are capped at 2 MiB per tenant so the 4 MiB encrypted export can always carry them; the next upload is refused with `document-storage-full` before storage and no document is accepted without supported recovery.
  8. Intake slot + honest fallback: the window stays in the submission hash, consent is written once, and a real two-process race produces one booking and one waiting-list receipt; the replay returns the real outcome.
  9. `sharedClinicalReady:false` unchanged; no assistant key configured, no outbound AI request, and the consent/retention wording never claims auto-deletion.
- Schema is now version 9 (additive): `consultations.patient_id/assisted_by/assisted_at`, `consultation_reviews.digest_version`, and the one-time legacy review demotion. Existing synthetic rows/staff hashes/keys are preserved by the additive migration; a v4 backup still restores (optional fields default).
- Verification on this tree: `npm test` **962/962**, `npm run check` exit 0, `git diff --check` clean. Browser with real modules: `consultation-browser.mjs` **403 checks, 0 failed** (now also: no-DOB age guidance, assisted submission without QR + consent refusal + attribution, ClCr limits, Framingham acknowledgement, structured AI copy, explicit dossier association), `relay-intake-browser.mjs` **140/0**, `browser-check.mjs` **131/0**. Staff catalog is 63,895 B and the guard is now a constant 64 KiB (it was 60 KiB; the added clinical-safety labels are the reason and the module is still fr/en only).
- Release preparation actually performed (read-only against live):
  - Repo/remote verified private (`brxtrac/aipharmagent-cg`, HEAD `56fad38`, runtime documented at `812fcbf`); candidate inventory is exactly the 31 modified + 3 new source/test/doc files; `.opencode/`, `data/`, env and keys remain excluded; secret scan of the diff is clean; `scripts/build-central-pages.mjs` regenerated with no further diff after a rerun.
  - Live services inspected: `aipharmagent-relay` (27136) and `aipharmagent-demo-connector` (27135) active; `aipharmagent-collecte` (27134) untouched; ingest/curator/MCP untouched. Runtime paths `/opt/aipharmagent-relay`, `/opt/aipharmagent-demo-connector`, configs `/etc/aipharmagent-{relay,demo-connector}`, data `/var/lib/aipharmagent-relay` and `/var/lib/aipharmagent-demo-connector`, webroot `/root/npm/data/aipharmagent.com`, proxy configs `proxy_host/6.conf` (central) and `12.conf` (demo).
  - Consistent online backup written to `/root/.config/aipharmagent/release-wave3-2026-11-18T06-55-56-422Z/` (0700): 159 files (configs incl. staff hashes, both proxy files, both runtime trees without `node_modules`, public webroot allowlist) plus WAL-safe `VACUUM INTO` copies of `relay.sqlite`, `consultation.sqlite`, `intake.sqlite`; each copy passes `PRAGMA integrity_check` and the manifest holds SHA-256s. Rollback is re-copying those trees/configs and restarting only the two pharmacy services; the live webroot is not part of the staff app.
  - Proxy finding that the deploy must fix: `demo.aipharmagent.com` sends `/consultation/` with `client_max_body_size 64k`, which would reject any document upload; a targeted `^/consultation/api/staff/consultations/[A-Za-z0-9-]+/documents$` location with `client_max_body_size 3m` (matching the app's own 3 MiB parser) is required and is prepared, not applied.
  - Live pre-deploy health: central `/health` 200, `/status` 200 with `sharedClinicalReady:false`, `/staff.html` 200, `/intake.html` 200, demo `/consultation/` 200. These are the old deployed bytes (`812fcbf`), so no new feature is claimed live.
- Not done by design: no commit/push, no deploy, no nginx reload, no service restart, no live synthetic journey. Wave 3 live cutover (commit → deploy exact artifact → proxy bound → narrow reload → three journeys + screenshots → deployment record commit) remains pending the independent review disposition.
- External gates unchanged: qualified pharmacist review of the FRS transcription and calculator presentation, real privacy/legal/EFVP work, Windows install/ACL/restore drill, and independent security review. `clinicalReady:false`, `realPatientData:false`.

## Independent review rejection ses_e12863161ffef29al8FjY7pybi: three blockers fixed — 2026-11-18 (local; not committed/deployed)

- The parent-requested independent review rejected the candidate with three blockers and three nits. Fixed all six on the same tree, added targeted regressions, and stopped again before commit/push/deploy for the quick confirmation review. No replanning.
- Blocker 1 — restore failed for a v2 attestation with two or more vitals because the live digest hashed `listVitals` order (`measured_on DESC, created_at DESC`) while the restored digest hashed the export order (`measured_on, created_at, id`). Fixed both sides: the export query now matches the live order, and both `caseDigest` and `restoredCaseDigest` canonically sort labs, vitals and documents by their stable id before hashing, so query order can never change a digest. `documentsForDigest` now selects the id. Regression: attested case with three vitals (different dates/kinds), three labs and two documents round-trips with `ok:true` and keeps the current v2 review.
- Blocker 2 — Framingham dropped cholesterol/HDL points when the converted value fell between integer bands (`6.2 mmol/L = 239.75 mg/dL` missed both `[200,239]` and `[240,279]`). Converted cholesterol, HDL and systolic BP are now rounded before the lookup, and `pointsForRange` returns `null` on a gap so the estimate becomes unavailable (`table-gap`) instead of silently scoring zero. Regression: exact band-edge cases (`4.11/4.14`, `5.15/5.18`, `6.18/6.2`, `7.22/7.25`; HDL `1.03/1.28/1.29/1.54/1.56`; fractional SBP) plus monotonic sweeps of cholesterol 3.0–9.0 and HDL 0.5–2.5 mmol/L with no gap and no downward dip.
- Blocker 3 — a staff-assisted submission was titled "Version transmise par le patient (copie exacte)". Added `assist.staffSubmittedTitle` (fr/en) and the submitted panel now selects it whenever the recorded source is `staff-assisted-submission`; the patient wording is kept only for genuine patient submissions. Regression in the browser suite asserts the staff title and that the panel never says "transmise par le patient"; it also asserts the submit block is hidden once the case is submitted.
- Nits — the quick-editor DOB hint no longer claims a RAMQ-derived date (exact `AAAA-MM-JJ` required); `#assist-submit-block` is shown only for `draft`/`interviewing`; and `refreshCase()` now calls `loadPreview()` itself, so every clinical write refreshes the Aperçu through one path (the three redundant call sites were removed).
- Confirmation review found one remaining line: that `refreshCase()` edit had not actually landed, so `#preview-text`/`previewState` stayed stale after `#vital-add`, `#lab-add`, `#meta-save`, `#consent-save`, `#assist-save`, `#assist-submit` and `#document-add`. Fixed at `staff.js` inside `refreshCase()` (`await loadPreview();` right after `renderCase(result)`; `loadPreview()` re-checks the open case after its own await so a slow response cannot paint another case). Regression added in `consultation-browser.mjs`: after `#vital-add` the preview text must contain the new `TA 138/86` without closing/reopening the dossier, and the pre-write preview must not. Cache version is now `20261118w7`.
- Verification after the fixes: `npm test` **964/964**, `npm run check` exit 0, `git diff --check` clean; `consultation-browser.mjs` **405/0**, `relay-intake-browser.mjs` **140/0**, `browser-check.mjs` **131/0**; staff catalog 64,091 B under the 64 KiB guard. The Wave 3 backup (`/root/.config/aipharmagent/release-wave3-2026-11-18T06-55-56-422Z/`) remains valid; cache version for the staff app is `20261118w7`.
- State: candidate fixed locally, **not committed, pushed, deployed or restarted**; live services still run `812fcbf` bytes. Pending: quick confirmation review, then the authorized Wave 3 cutover (scoped commit/push, exact committed artifact deploy to relay + demo connector only, bounded document-upload proxy location, narrow nginx reload, three live synthetic journeys, deployment record commit).

## Wave 3 deployed to the synthetic demo — 2026-11-18 (authorized acceptance, live verification)

- Independent review `ses_e1276de67ffepqxeC1Kz0ljtru` **accepted** the corrected candidate and authorized a scoped private commit/push plus a backed-up synthetic-only deployment to `aipharmagent-relay` and `aipharmagent-demo-connector` (`clinicalReady:false`, `realPatientData:false`). Executed exactly that.
- Commits (pushed to the verified private remote `brxtrac/aipharmagent-cg`, `origin/main`):
  - `7d2f998` — the accepted Wave 1+2+3 runtime, tests and docs (37 files).
  - `1c1c5e1` — live-only fix found during the first Playwright pass: `renderDocuments` iterated `for (const document of …)`, shadowing the DOM global, so every rendered document list threw `document.createElement is not a function` while the upload succeeded server-side. Renamed the binding to `entry`; browser regression uploads a synthetic `.txt` and asserts one row with a `/documents/` link (406 checks).
  - `0e0b683` — live-only fix: `input, select, textarea { width: 100%; min-height: 44px }` also matched radios, so the waiting-list choice, every slot chip and the prior-file question rendered as 44 px boxes that pushed their labels off-screen (77 px overflow at 390 px). Sized `input[type="radio"]` next to the checkbox rule; browser regression asserts a native-sized radio and no overflow at 390 (142 checks). Cache version `20261118-ux-5`; the staff app is at `?v=20261118w8`.
- Backups (WAL-safe, `integrity_check ok`, SHA-256 manifest, 159–171 files + three SQLite copies): `/root/.config/aipharmagent/release-wave3-2026-11-18T06-55-56-422Z/` (pre-Wave 3) and `/root/.config/aipharmagent/release-wave3-2026-11-18T07-48-17-571Z/` (before the live fixes). The first manifest was verified intact before deploying; nothing was pruned.
- Deployment: committed artifact extracted with `git archive` and installed into `/opt/aipharmagent-relay` (module, shared public pages, `site/` allowlist) and `/opt/aipharmagent-demo-connector` (connector + clinical/public), plus the public webroot allowlist at `/root/npm/data/aipharmagent.com/` (public pages/assets only — never `docs/`, `.env`, SQLite, keys or backups). `diff`/`cmp` parity verified for every copied file; installed files are `0444`.
- Proxy: `12.conf` (`demo.aipharmagent.com`) gained one bounded location for `^/consultation/api/staff/consultations/[^/]+/documents$` with `client_max_body_size 3m` (per-file cap 2 MiB + base64 inflation), while every other route keeps the 64k default and the relay backup location keeps its own bound. `6.conf` needed no change (it already routes `/staff.html`, `/staff-discovery.js`, `/intake.*`, `/register.*`, `/invite*`, `/relay/v1/*`, `/styles.css`). `nginx -t` passed inside `npm-app-1`, then a narrow reload. Backup of the previous proxy file: `12.conf.bak-wave3-<UTC timestamp>`.
- Services restarted: `aipharmagent-relay` and `aipharmagent-demo-connector` only (both `active`, `NRestarts=0`). `aipharmagent-collecte`, clinical-auth, Réclamacie, the MCP and TRACaBot were never touched. `/health` 200, `/status` 200 with `sharedClinicalReady:false`, demo `/consultation/api/status` → `synthetic-test`, `clinicalReady:false`, `realPatientData:false`; `PRAGMA user_version` = relay 2 / consultation 9 / intake 1, all `integrity_check ok`.
- Live end-to-end verification (Playwright on `https://aipharmagent.com` and `https://demo.aipharmagent.com`, synthetic data only, credentials read privately and never printed): **75 live checks, 0 failed** — stage A **40/40** (central `staff.html` fr-CA, CTA, assets 200, no overflow 1440/390; staff login + password toggle; schedule-first default and no new-Rx in the primary nav; month calendar and waiting list; three 30-minute windows; counter QR with fragment invitation; a clean 390 px phone context completing the three-stage form with zero dossier/history access; QR case in the staff dossier; vitals, three labs, live ClCr and acknowledged Framingham; retained consent; synthetic `.txt` upload with authenticated `no-store` attachment download and an audio MIME refusal; pharmacist attestation; pharmacy copy identifying, AI copy codes-only with zero identifiers; completion) and stage B **35/35** (staff-assisted submission without QR titled "Version soumise par le personnel", attestation and completion; a phone case booked on an open window and counted in the month calendar; patients view; wrong password 401, unauthenticated staff API and document download 401, private paths 404 through the public proxy, logout invalidates the cookie; public self-booking from `/intake.html` with the open-window chips, durable receipt naming the confirmed window, tracking link with the capability in the fragment stripped from the address bar, and the booked case on the pharmacist schedule; no horizontal overflow at 1440/1024/768/390/320).
- Screenshots (no credentials in them) in `/tmp/opencode/`: `live-staff-1440`, `live-horaire-1440`, `live-horaire-booked-1440`, `live-dossier-1440`, `live-dossier-complete-1440`, `live-patients-1440`, `live-invite-390`, `live-intake-slots-390` (plus the earlier receipt/tracking/key-gate captures from the pre-deploy local suites).
- Known limitation observed live (not fixed, no data risk): on the public intake page the prior-file "Continuer" button is a no-op for the ~1 s while the directory token request is still in flight; pressing it again (or waiting) continues normally. Recorded for the next increment rather than changing publication behavior during this release.
- Remaining external gates (unchanged, none of them claimed as done): the `frp` SNI-passthrough Windows tunnel, OS volume encryption/ACL and a restore drill, qualified clinical review of the Framingham/calculator transcription and the six machine-draft patient locales, privacy/EFVP/legal approvals, and `clinicalReady:false` / `realPatientData:false` staying in force until those are signed off.

## Parent visual review of the live screenshots: three defects fixed and redeployed — 2026-11-18

- Parent inspection of the deployed screenshots plus a parent `npm test` run found three concrete defects on `31dd571`. All three are fixed in runtime commit **`0ae5e7f`** (pushed to `origin/main`).
- Month title: the calendar formatted `new Date(Date.UTC(year, month - 1, 1))`, i.e. 1 November 00:00 UTC = 31 October 20:00 in `America/Toronto`, so on 18 November the title read "Octobre 2026". The title now formats the 1st at 16:00 UTC with an explicit `timeZone: TORONTO` (midday in Toronto), and the day `aria-label`s carry the same time zone. Browser regression: the live/local title equals the current Toronto month and matches the month of the first rendered day.
- Dossier left rail: `.patient-rail` was `position: sticky` with `max-height: calc(100dvh - 5.6rem)` and `overflow-y: auto`, so `Identification` was clipped behind the rail's own scrollbar and the rail overlapped the clinical column in full-page captures. It is now a plain `display: grid; gap: 0.8rem; min-width: 0` column. Browser regression: the rail is not sticky, has every card, no inner scroll, and `Identification` is visible in the page.
- Flaky test: `test/consultation-overhaul.test.mjs` asserted `JSON.stringify(queueRow).includes('514') === false`, which failed whenever a random case UUID happened to contain the hex digits `514`. The assertion now excludes the id and checks the phone's `0102` suffix instead, so phone leakage is still caught and UUIDs cannot flake.
- Verification: `npm test` **964/964** (0 fail), `npm run check` exit 0, `git diff --check` clean; `consultation-browser.mjs` **408/0**, `relay-intake-browser.mjs` **142/0**, `browser-check.mjs` **131/0**. Staff assets cache-busted to `?v=20261118w9`.
- Deployment: `git archive` of `0ae5e7f` copied to `/opt/aipharmagent-demo-connector/clinical/public/consultation` (`staff.js`, `staff.html`, `consultation.css`, mode `0444`, byte parity verified), then `aipharmagent-demo-connector` restarted (active since 03:20 EST). `aipharmagent-collecte` was not touched (active since 2026-11-16); Réclamacie, the MCP and TRACaBot were not touched. The relay service still serves the `31dd571` copies of those three static files; it is not the pharmacist origin, so it was left untouched on purpose.
- Live re-verification on `https://demo.aipharmagent.com/consultation/staff`: **6/6 checks**, `#month-title` renders **"Novembre 2026"**, the day labels agree, the rail is not a sticky nested scroller and listing every card with `Identification` visible, no page error. Fresh screenshots: `/tmp/opencode/live-horaire-1440.png` (Novembre 2026) and `/tmp/opencode/live-dossier-1440.png` (complete unclipped rail, scrolled to top).
- Unchanged state: synthetic only, `clinicalReady:false`, `realPatientData:false`; the external gates listed above still block any clinical claim.

## Remediation of the broken custom-domain cutover to `pharmasoins-git` — 2026-11-22 (live, verified)

This section describes the same cutover as the section above, from the retry that repaired it; read both as one
event, not two. Only the 522 window, the delete/re-add repair and the token note below are additional facts.

- **What was actually broken.** The earlier builder (`ses_dfeb3533bffeUYPCiu8w19Daet`) added `pharmasoins.ca` and
  `www.pharmasoins.ca` to `pharmasoins-git` **before** moving the two CNAMEs off `pharmasoins.pages.dev`.
  Cloudflare recorded `verification_data.status: error` / `"Domain is incorrectly configured"` on both and the
  hostnames stayed behind a **HTTP 522**. That builder also reported a commit **`a7026d5`** which does not exist:
  `git cat-file -t a7026d5` → `fatal: Not a valid object name`, and `git log --all` contains no such commit.
  `HEAD`, `origin/main` and `pharmasoins/main` were all `e77f8d6` before this cutover; the record commit
  `52c99a2` (section above) is its parent and is pushed to both remotes, and `a7026d5` is named nowhere in any
  Git object — treat that reference as retracted. Nothing in that report beyond the API writes is corroborated.
- **Repair, exactly two domains, no other resource touched.** `PATCH .../pages/projects/pharmasoins-git/domains/{d}`
  (retry validation) reproduced the same `verification_data.status: error, error_message: "Domain is incorrectly
  configured"`, so the stale attachment was removed and re-created on `pharmasoins-git` only:
  `DELETE .../domains/{d}` → 200 then `POST .../domains {"name": d}` → 200 for each of `pharmasoins.ca` and
  `www.pharmasoins.ca`. Both went `initializing` → `www` `active` within ~40 s → apex `active` at 03:35:34Z, each
  ending `status: active / verification_data: active / validation_data: active`, `certificate_authority: google`,
  `zone_tag 6578282ad65d417096b3d25d83585282`. No `OPERATOR_TOKEN`, `MCP_ORIGIN`, mail record, Email Routing,
  DNSSEC, Namecheap or Worker/D1/DO change; the old `pharmasoins` project was not deleted.
- **Side effect to know.** The Pages attachment recreates its CNAME in the same account, so the two Pages records
  now have new ids (`4ae346b0…`, `8faa0c4d…`) with the same target `pharmasoins-git.pages.dev`, `proxied:true`.
  The other eight records kept their exact ids and payloads: `MX route{1,2,3}.mx.cloudflare.net`,
  `v=spf1 include:_spf.mx.cloudflare.net ~all`, `cf2024-1._domainkey`, `resend._domainkey`, `send`/`rsend` CNAME →
  `forge.rmta.net`. Zone count is still **10**; no DMARC and no CAA exist.
- **Build provenance.** `pharmasoins-git` production deployment `3198d632-7a06-4eb3-8068-cd5ec719ad6c` ran
  `queued/initialize/clone_repo/build/deploy` all `success` and was triggered by `github:push` of commit
  **`e77f8d6`** on `pharmasoins/pharmasoins` `main` (`commit_dirty:false`, `pr_comments_enabled:false`). Its
  aliases are exactly `https://pharmasoins.ca` and `https://www.pharmasoins.ca`. `RELAY` service bindings are
  intact: production → `pharmasoins-relay` (production), preview → `pharmasoins-relay-preview` (preview); only
  `NODE_VERSION` is set as an env var. `pharmasoins` (`e4e6a82b`) still has **0** custom domains as rollback.
- **Live HTTP checks actually run this run** (real `curl`, both hostnames, no fabrication): `/`, `/patient`,
  `/professionnel`, `/agent`, `/documents`, `/conditions`, `/register`, `/staff`, `/intake` → **200** with
  `cache-control: no-store`, strict `content-security-policy` and `x-frame-options: DENY`; `/patient.html` → **308**
  to `/patient`. `/relay/v1/health` → **200**, `authorization:"nonclinical-only"`, `clinicalEnabled:false`,
  `clinicalReady:false`, `realPatientData:false`, **12/12 readiness gates `unresolved`**; `/relay/v1/terms` → **200**
  `2026-11-20-draft-1` (`draft-pending-quebec-legal-review`); `/relay/v1/directory` → **200** `{"total":0}`;
  `/relay/v1/admin/pharmacies` → **503** `operator-not-configured`; `/mcp` and `/status` → **503**
  `mcp-unavailable`. `https://aipharmagent.com/` and `https://demo.aipharmagent.com/` still **302** to
  `valcyclovir.cloudflareaccess.com/cdn-cgi/access/login/…` (unchanged).
- **Verification:** `npm run test:cloudflare` **20/20**, `npm test` **1101/1101** (0 fail), `npm run check` exit 0
  (`build-pages: wrote 38 entries to dist/`), `git diff --check` clean.
- **Docs and build for this record.** An intermediate commit `52c99a2` ("Cut pharmasoins.ca and www over…") was
  written and pushed by the earlier builder during this same window; it states both domains "ended
  active/active/active", which was not true at the time, and is corrected here in `718fa71`. Pushing `718fa71` to
  `pharmasoins/main` rebuilt the project: production deployment `751a6c35` is `deploy/success` of that commit
  (previous builds `9b1cd6a8` of `52c99a2` and `3198d632` of `e77f8d6`). Both custom domains stayed `active` and
  the apex still answers 200 afterwards. The last production deployment observed in this run is `68814598`
  (`deploy/success`) of `79527ce`, which merges the two records; every later docs-only push queues one more build,
  so read the live build id from the Pages API rather than assuming a commit is served. This host's Tailscale-backed stub resolver briefly returned `NXDOMAIN` for
  `www.pharmasoins.ca` after the record was re-created; the authoritative nameserver and `1.1.1.1`/`8.8.8.8` answer
  `172.64.80.1` and `curl --resolve` returns 200 with a valid certificate, so it is a local negative-cache artifact
  (zone SOA negative TTL 1800 s), not a DNS defect.
- **Security note (no secret recorded here).** An earlier read-only probe of `/root/.config/cloudflare/pharmasoinsqc`
  hit a header-format error that echoed the Cloudflare API token into a subagent's internal log. That token must be
  **rotated** by the operator; it is not republished anywhere and the file was only ever read line 2 in memory.
- **Remaining blockers (unchanged, none claimed done):** `OPERATOR_TOKEN` unset (`503 operator-not-configured`
  deliberate), `MCP_ORIGIN`/tunnel absent (`/mcp`, `/status` 503), no DMARC/CAA, connector WebSocket upgrade
  untested, and every legal/privacy/clinical gate (legal operator + RPRP, EFVP, processor contracts, LRSSS opinion,
  retention, rights procedure, incident response, independent review). `clinicalReady:false`,
  `realPatientData:false`.

## Patient pharmacy listing (issue #46, 2026-11-27)

The public patient page removed its fictional pharmacy and phone number. An expanded contact section directs patients to their usual pharmacy number. The directory in the intake application is still the source for published pharmacies. Post-deployment verification is pending.

## Accessible tap targets, notice typography, and clean print CSS (issues #51, #52, #57, 2026-11-27)

- Raised interactive targets (`.bar nav a`, `.lang a`, `#theme-select`, `#lang`, `summary`, `.small-button`, `.cards button`, ghost/link buttons) in `site/styles.css` and `site/intake.css` to a minimum of 44×44 px without horizontal overflow at 320 px.
- Raised notices, card descriptions, and guidance copy to ≥16 px and fine print/nav/metadata to ≥14 px (`>=15px` for nav links) across `site/styles.css` and `site/intake.css`.
- Updated `@media print` in `site/styles.css` and `site/intake.css` to hide `.skip`, `.theme-control`, `.lang`, `.lang-field`, `nav`, `button`, `select`, and `.button` while preserving brand, headings, notices, and phone/mail links on white paper.

## Windows Pages checks (issue #36, 2026-11-27)

The Pages tests now import proxy modules relative to the test file and read site assets by file URL. The workflow assertion accepts Windows and Unix line endings. On Windows, the Pages and site tests passed 33/33 after five Pages checks failed on main at 7dc76d3. Connector validation remains open under issue #36.

## Patient and intake print follow-up (issues #57 and #65)

Print styles remove decorative patient content and compact the layout while retaining the help disclosure's screen state. The intake search label and field are hidden on paper, with the safety notice retained. Chromium print checks passed on all four public routes, including patient A4 and Letter with help open and closed. The Pages and site suites passed 33/33 locally. Firefox preview and post-deploy verification are tracked separately.

## Public patient guidance, 911/811 reachability, and intake lookup states (issues #45, #47, #50, 2026-11-27)

- Updated `/`, `/patient.html`, `/intake.html`, `site/intake.js`, and `clinical/consultation/intake-copy.mjs` (all 8 patient locales) so open trial-only framing, pharmacy phone fallback, and callable `tel:911` / Info-Santé `tel:811` option 1 guidance sit visibly above primary actions, and `/documents.html` exposes a top privacy contact notice (`mailto:info@pharmasoins.ca`, no health info by email).
- Updated `/intake` search labels/hints and separated empty directory, no-match, and temporary lookup failure states in all 8 locales with phone fallback.
- Added a visible `#more-error` alert inside `#view-confirm` for paginated directory failures (clearing on retry and re-localizing on language switch) and blocked continuation when a pharmacy key is missing or invalid without overwriting the key warning with a false no-match message.
- `[CLIN]` and `[JUR]` wording review gates remain open pending qualified pharmacist and Québec legal counsel review (`clinicalReady:false`, `realPatientData:false`, no real-patient activation).

## Staff Bill 67 worksheet UI fixes (issue #40, 2026-11-27)

- Flushed live DOM edits before citation/question additions or citation removals, rendered from in-memory `worksheetState` with `worksheetDirty` preserved, and disabled citation/question controls when `!canEdit`.
- Refreshed `ws-dim-*-missing` `<select>` options live when checklist items change to `missing` or unresolved questions are added, and added localized `missingNone` labels in `clinical/consultation/staff-pl67.mjs`.
- Fixed the `follow-up` overview responsibility lookup (`codeFollowUp`), `professionalAuthority-basis-required` / `reimbursementEligibility-basis-required` error-code and focus mappings, and UTF-8 mojibake in `staff.js` and `consultation.css` comments, with browser assertions in `test/staff-rights-browser.mjs`.
- Enforced authoritative server `confirmed === true` lock over dirty local drafts on same-case poll refreshes and `worksheet-confirmed` save responses (including disabling `#ws-clarification`), cleared `#ws-question` and `#ws-message` on case switches, and added `resetWorksheetView()` on `leaveWorkspace()`/`enterWorkspace()`, with two-session, case-switch, and logout/re-login browser regressions in `test/staff-rights-browser.mjs`.
- Guarded `saveWorksheet`, `saveClarification`, `refreshCase`, `loadPreview`, `copyPreview`, and `copyDisplayedAnswers` in `clinical/public/consultation/staff.js` (plus `openCase`, `renderCase`, `#dossier-back`, `leaveWorkspace`, and `enterWorkspace`) with `isActiveCaseSession(...)` and `clearPreviewState()`, so delayed `200`/`409` responses, delayed post-save `/preview` responses, and delayed clipboard completions or failures cannot mutate state, show stale status messages, or leak preview/copy data across dossiers or sessions, covered by delayed-response, post-save preview, and delayed-clipboard regression checks in `test/staff-rights-browser.mjs`.

## Professional trial framing and staff empty-state path (issues #48, #49, 2026-11-27)

- Retitled `/professionnel.html` as `Espace d’essai pour les équipes en pharmacie` with explicit fictional-case framing (`Les cas présentés sont fictifs.`) and explicit four-state separation (clinical decision, professional authority, coverage conditions, claim status; no amount calculation and no RAMQ transmission).
- Updated `/staff.html` and `site/staff-discovery.js` with interim paginated directory guidance while more pages remain (`hasMore`), final empty-directory guidance only after all pages are exhausted, retry preserving the active page/offset, technician/pharmacist role guidance, one closed-status link (`Voir l’état des inscriptions`), no premature password-reset copy, and a return link to `/professionnel.html`.
- `[CLIN]` and `[JUR]` wording review gates remain open pending qualified pharmacist and Québec legal counsel review (`clinicalReady:false`, `realPatientData:false`).

## Intake recovery, backup normalization, and worksheet finalization (issues #37, #38, #39, 2026-11-27)

- **Expired/revoked intake recovery (`#37`):** `connector/intake-service.mjs` checks durable `priorIntent` (not the optional reason-for-visit `intent` parameter) when a capability is expired or revoked, returning `intake-unsent` when no durable submission intent exists.
- **Backup round-trip and cross-version digest verification (`#38`):** Public intake stores the canonical `normalizeClinicalMetaInput({ pl67: emptyPl67(reportedIntent) })` payload at commit, `validateBackupRows` raises `clinical_meta_json` validation to `65536` bytes for maximum-size Bill 67 worksheets while preserving the validated pre-expansion raw `clinicalMeta` in memory, `caseDigest` hashes the exact stored `consultation.clinicalMeta ?? null`, and `verifyRestoredProvenance` verifies v2 attestations against canonical first and then against the preserved legacy partial `rawMeta` (keeping that exact signed JSON on restore without re-signing, and failing closed with zero writes on any tampering).
- **Worksheet confirmation attribution and coverage rules (`#39`):** `confirmWorksheet` runs shared `stampUnresolvedQuestions` server attribution (matching `saveWorksheet`) and `pl67Issues` requires `clinicalJudgment` and `professionalAuthority` at finalization while allowing `reimbursementEligibility` and `claimSubmissionPayment` to stay `unknown`.

## Windows connector, path-guard, ACL, handle-cleanup, and portability fixes (issue #36, 2026-11-27)

- Added `connector/win-security.mjs` with pre-normalization raw path rejection (UNC, `\\?\`/`\\.\` device paths, rooted-without-drive, drive-relative, synced folders), fixed local NTFS volume verification, ancestor/target reparse-point rejection, Windows owner and numeric-SID DACL validation (`runtime SID`, `S-1-5-18`, `S-1-5-32-544`) with blocked-inheritance boundary and untrusted parent delete-child/modification checks, stdin-piped PowerShell invocation, private atomic file writes, and POSIX `0600`/`0700` preservation on non-Windows hosts.
- Enforced mandatory Windows `protectedRoot` containment (including `configFile` location verification via `loadConnectorConfig` and redacted `connector/cli.mjs status` reporting), full read-only Windows preflight across static secret, relay, database, and SQLite sidecar paths before any directory creation or write probe, post-creation re-verification, atomic restore rollback (`replaceDatabaseWithRollback` establishing and verifying `.restore-recovery-required` before the first file move, clearing it only after verified installation or verified full rollback, preserving original DB/WAL/SHM together on rollback I/O failures, and blocking startup/restore against recovery-required or incomplete sidecar sets), shared two-store + credential-retirement recovery holds and pair compatibility (`snapshotDatabase` recording authenticated v2 GCM AAD capture timestamps strictly prior to `VACUUM INTO`; `copyDatabaseSetToTemp` keeping live `-wal`/`-shm` sets byte-identical during read-only preflight; `countNewerAcceptedRows` distinguishing `ENOENT` from unavailable/corrupt existing DBs, comparing normalized epoch timestamps, and requiring explicit `--accept-newer` before overwriting existing DBs from unverified legacy v1 snapshots; `purgeTransient` recording immutable `'intake-purged-committed'` ledger events inside `intake_events` and `verifyDatabasePair` checking `submission_hash`/`payload_hash` fingerprints, active-draft divergence, verified capture bounds, and capture-time purge evidence/retention eligibility while explicitly refusing delayed finalizations, missing recent receipts, and unverified v1 absent-case pairs with ID-free errors; `restoreConnector` holding `.restore-recovery-required` markers through restore, pair validation, and `retireTransportIdentity`, refusing clinical-only retries when an intake marker exists without a primary DB, preserving all prior recovery and interrupted `restore-in-progress` backup sets (`preservedSets`) across retries while omitting phantom `originalSetPrefix` after clean first-attempt self-rollbacks or fresh-path restores, supporting `--retry-recovery` with continuous startup blocking until verified completion, and documenting aligned Option A/Option B/v1-rollback recovery steps in `docs/connector-deployment.md`), and handle cleanup across `connector/config.mjs`, `connector/identity.mjs`, `connector/enrollment.mjs`, `connector/snapshot.mjs`, `connector/restore.mjs`, `connector/server.mjs`, `connector/intake-store.mjs`, and `clinical/consultation/store.mjs`.
- Fixed Windows loopback connection reset (`ECONNRESET`) in `test/relay-e2e.test.mjs` caused by synchronous PowerShell ACL checks in `setup()` outlasting Node's 5s default HTTP keep-alive timeout against pooled setup `fetch` connections.
- Replaced `new URL(...).pathname` with `fileURLToPath(new URL(...))` across `scripts/{curate,extract-pl67,opq-excerpts,stage}.mjs` and `test/{cloudflare-legal,consultation-staff-auth,relay-cli-key-approval,staff-local-auth}.test.mjs`, added Windows test workspace protection, and added regression tests in `test/connector-win-security.test.mjs` and `test/connector-restore-safety.test.mjs`.
- Documented Stage 1 Windows demo exceptions, separation between application-level field encryption/access controls and OS full-volume encryption, and gated production requirements in `docs/connector-deployment.md`. On this Windows 11 host (`brx\othub`), interactive second-ordinary-user OS logon isolation on the target host remains open without separate standard-user credentials, while SID/DACL/parent-chain refusals are verified automatically via `icacls`/`.NET`.

### Wave 2 public UX · 2026-11-27

Keyboard users reach language selection before lookup. An explicit language URL follows successful manual changes across refresh. The agent page uses its visible technical heading as the region name. Issues #53–55 cover French intake entry, patient-first navigation and plain-language public references. Browser regressions exercise the five audited widths and one-sheet patient and intake printing on Letter and A4. Independent review, clinical and legal wording review, Stage 1 and production authorization are pending.

## Public Read-Only MCP, Full SWM Catalog, Health Canada DPD/Recalls, and Topic Scrapers (2026-12-01)

- Enabled public unauthenticated read-only MCP at `https://pharmasoins.ca/mcp` (`AIPHARM_PUBLIC_READ` default enabled; bogus `Authorization: Bearer` tokens still return HTTP 401; owner/reader bearer tokens keep their higher privileges; `functions/mcp.js` forwards `cf-connecting-ip` as trusted proxy client IP for 60 req/min rate limiting across `>= 8` active tools).
- Added `catalog.mjs` + read tools `search_catalog`, `get_document`, `list_topics`, and `search_products` over DKG Shared Working Memory (`view: "shared-working-memory"`, zero WM fallback, non-UNION SPARQL queries, DKG literal decoding, French accent recovery, and Bill 25 `INTAKE_PHI` input/output filtering). Updated `site/agent.html`, `site/llms.txt`, `README.md`, and `package.json`.
- Fixed `scripts/discovery-feedback.mjs` (`isValidAutomaticCandidate` accepting `jurisdiction: 'unknown' | 'QC'` while preserving `coverage.mjs` human-verified boundary), updated `scripts/resolve-source-reuse.mjs` with 3 verbatim INESSS English noncommercial attribution notices, and added bounded PDF backlog catch-up + 7-day blocked backoff to `scripts/curator-loop.mjs` (`aipharmagent-curator.timer` relaxed to `5min`). Resolved INESSS/OPQ `rightsRecorded` from `22` to `33`; the 11 newly resolved English INESSS PDFs stay staged awaiting owner review of 1 pre-existing legacy privacy-quarantined folder (`official-a576b-...`, `Rights page privacy refusal`) and 2 zero-candidate legacy OPQ folders (`opq-delegation-25815d...`, `opq-delegation-764020...`).
- Added SWM-only publisher `scripts/swm-publish.mjs`, `health-canada-dpd-seed.json` + `scripts/ingest-health-canada-dpd.mjs` (60 live OGL-Canada v2.0 `ProductMetadata` records with French active ingredients), and `scripts/scrape-health-canada-recalls.mjs` (using `robots.txt`-allowed Government of Canada Open Data JSON `SCRSAMDonneesOuvertes.json` with ETag/304 caching, 25 live 2026 pharmacy `SafetyAlert`s).
- Expanded `official-sources.json` from 17 to 21 verified HTTP-200 seeds (`inesss-pmn`, `inesss-drug-evaluations`, `opq-presse`, `msss-piq-modifications`), added `scripts/scrape-topics.mjs` (9 modular SWM scrapers covering INESSS, OPQ, DPD, Recalls, MSSS PIQ metadata, LégisQuébec metadata, APES/RUSHGQ metadata, PubMed E-utilities citations, and honest `blocked-403-manual-drop` status for RAMQ/INSPQ/Penuries), exposed sanitized `topicScrapers` on `/status` via `status.mjs`, enabled `aipharmagent-topics.timer` (6h) and `aipharmagent-ingest.timer` (6h, `AIPHARM_HERMES_CONVERT=hermes`).
