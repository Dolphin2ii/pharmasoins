# Pharmasoins Retail Pharmacy Weekly Curation Backlog & Runbook

This file guides the recurring **Weekly Pharmasoins Context Graph Curator & SWM-Guard Routine** (running every Sunday morning after `oracle`'s `06:30 UTC` `pharmasoins-weekly-qa.timer`).

## Weekly Routine Checklist (Strict Safety & Quality Gates)
1. **Live Oracle Health & SWM-Never-Expire Check:**
   - SSH `oracle` and inspect `/root/pharmasoins-cg/data/healthcheck-status.json` and `/root/pharmasoins-cg/data/weekly-qa-report.json`.
   - Assert `checks.swmTtl.ok === true` (`ttlMs === 0`, `ttlDays === 0`). If a DKG daemon update ever reset SWM TTL, immediately restore `PUT /api/settings/shared-memory-ttl` with `{"ttlDays":0}` and report it loudly.
   - Assert `checks.parity.ok === true` (`0` mismatches, `0` duplicates), `checks.backup.ok === true` (`encrypted: true`), and `checks.disk.usedPct < 80`.
2. **Upstream Change Triage & Freshness Refresh:**
   - Review `weekly-qa-report.json` (`freshness.stalePacks` and `upstreamChangeDetection.changed`).
   - Prioritize refreshing any pack within 30 days of `freshnessTtlDays` or affected by a real upstream clinical update (ignoring transient CDN/ETag noise when clinical content did not change).
3. **Incremental Retail Pharmacy Knowledge Growth (1 Compact Pack / Week Max):**
   - Pick the highest-priority `queued` item from the Retail Backlog below (keep each pack focused, counter-ready, bilingual `fr-CA`/`en`, `3–6` bite-sized items).
   - Obey **strict legal & safety gates**:
     - `0` `cite-only` verbatim `sourceQuote` strings (`sourceQuote: null` on all `cite-only` sources).
     - Zero forbidden domains, zero copied proprietary tables (`CPS`/`RxTx`, `UpToDate`, `Vigilance`, `Lexicomp`).
     - Zero WAF/CAPTCHA bypass or authenticated scraping without explicit operator credentials.
     - Explicit pharmacist point-of-care verification + **911** / **Info-Santé 811** notices in both `fr` and `en`.
     - Lowercase `Pharmasoins` spelling everywhere; zero PHI/PII.
4. **Deterministic Verification & Live Oracle Deployment:**
   - Run `node scripts/validate-protocols.mjs`, `npm run check`, `git diff --check`, and relevant `node --test` suites (including `CITE_ONLY_QUOTES=0` check).
   - Commit cleanly on `main` under `brxtrac` `<280772190+brxtrac@users.noreply.github.com>` (zero AI trailers).
   - Upload changed/new packs (LF-normalized) to `oracle:/root/pharmasoins-cg/`, push ONLY changed KAs via `compile-protocols-to-dkg.mjs --push-local --force-update`, rebuild `data/swm-snapshot.json` + `data/hybrid-search.sqlite` (`--with-embeddings`), restart `pharmasoins-mcp.service`, and verify `oracle-healthcheck.mjs` (`ok: true`, `0` parity mismatches).

---

## Retail Pharmacy Growth Backlog

| Priority | Status | Target Pack / Integration | Retail Counter Scope | Source Rights Posture |
|---|---|---|---|---|
| **P1** | `done` (`2026-12-26`) | `protocols/clinical-evidence/diabetes-devices-insulin-cgm-counter.json` | 4 mm pen needles & lipohypertrophy, basal insulin switching (`U100`/`U300`/`degludec`/`NPH`), CGM TIR/lag/interferences/RAMQ notes, emergency glucagon (`Baqsimi` vs injectable) | `cite-only` clean-room (`Diabetes Canada`) + `open` (`Health Canada DPD`) |
| **P1** | `done` (`2026-12-26`) | `protocols/clinical-evidence/retail-therapeutic-substitution-equivalences.json` | PPI, ACEi, ARB, CCB, thiazide/thiazide-like dose-equivalence matrices + Québec Pharmacy Act drug-shortage substitution checklist | `open` (`Health Canada DPD`) + `attribution` (`LégisQuébec`) + `cite-only` clean-room (`Hypertension Canada`, `SQHA`, `CAG`, `OPQ`) |
| **P1** | `done` (`2026-12-26`) | `protocols/clinical-evidence/oat-controlled-substances-retail-safety.json` | Methadone & buprenorphine-naloxone missed-dose re-titration rules, methadone QTc/CYP3A4-2B6 hazards, fentanyl patch & `< 18 y` codeine/tramadol exclusions, CDSA/OPQ boundaries | `open` (`Health Canada CDSA / Safety Reviews`) + `cite-only` clean-room (`CRISM`, `CAMH`, `ISMP Canada`, `OPQ`) |
| **P2** | `done` (`2026-12-27`) | `protocols/clinical-evidence/anticoagulant-doac-bleeding-missed-dose-counter.json` | DOAC missed-dose timing rules (apixaban, rivaroxaban, edoxaban, dabigatran), food/crushing rules, minor bleeding triage vs 911, switching DOAC <-> warfarin/LMWH | `cite-only` clean-room (`Thrombosis Canada`) + `open` (`Health Canada DPD`) |
| **P2** | `queued` | `protocols/clinical-evidence/thyroid-osteoporosis-oral-bisphosphonate-counter.json` | Levothyroxine spacing/brand-consistency & TSH recheck intervals; oral bisphosphonate administration, drug holidays (3–5 yr), calcium/vitamin D co-spacing & ONJ counseling | `cite-only` clean-room (`Osteoporosis Canada`) + `open` (`Health Canada DPD`, `NIH NIDDK`) |
| **P2** | `queued` | `protocols/clinical-evidence/dermatology-acne-rosacea-eczema-otc-counseling.json` | Retail counter skin pearls: retinoid irritation ramp-up & benzoyl peroxide bleaching/incompatibility, emollient-before/after-steroid sequencing, sunscreen & photosensitizing drugs | `cite-only` clean-room (`CDA Dermatology`) + `open` (`Health Canada DPD`, `MedlinePlus`) |
| **P2** | `queued` | `protocols/clinical-evidence/antibiotic-stewardship-penicillin-allergy-and-diarrhea.json` | Practical counter counseling for oral antibiotics: C. difficile red flags, probiotics evidence timing, alcohol myth vs real disulfiram reactions (metronidazole/TMP-SMX/linezolid), sun protection & chelation | `cite-only` clean-room (`INESSS`, `Choosing Wisely Canada`) + `open` (`Health Canada DPD`, `PubMed`) |
| **P3** | `queued` | `protocols/clinical-evidence/pregnancy-postpartum-otc-first-line-counter.json` | First-line safe OTC/prescription counter options for nausea/GERD/constipation/allergies/pain/headache in pregnancy & postpartum (linking to LactMed & SOGC) | `open` (`NIH LactMed`, `Health Canada`) + `cite-only` clean-room (`SOGC`) |
| **P3** | `blocked-needs-account` | Health Product Shortages Canada (`healthproductshortages.ca`) API feed | Automated Canadian drug-shortage status lookup by DIN. Platform migrated from `drugshortagescanada.ca` to `healthproductshortages.ca` and requires an authenticated user account with 90-day rotating password for `/api/v1` access (no unauthenticated scraping permitted). Enable only if operator supplies an account token. | `open` licence (`OGL-Canada-2.0`), authenticated API required |
