# Contributor & Agent Guidelines — Pharmasoins

1. **Privacy & Local-First Invariants:**
   - Pharmasoins operates in **local-first mode** by default (`functions/relay/v1/[[path]].js` fails closed with `404 { ok: false, code: 'handoff-disabled', localFirst: true }` unless an operator explicitly enables `CONSULTATION_CLOUD_ENABLED=true` on a self-hosted private deployment).
   - Never log, persist server-side, or transmit real patient names, RAMQ numbers, phone numbers, or clinical narratives in central logs, analytics, or AI MCP tools.
   - Keep `pharmacyVault` encryption (`clinical/shared/vault-crypto.mjs`, `site/pharmacy-vault.js`) purely client-side under keys controlled by the pharmacy.

2. **Clinical & Legal Restraint:**
   - Do not claim automated clinical validation, Law 25 certification, or RAMQ billing adjudication unless independently verified.
   - Always preserve emergency routing (**911**) and **Info-Santé 811** notices on patient-facing workflows.
   - Preserve explicit provenance (`sourceQuote`, `sourceDocument`, dates, and human-verification labels) in the read-only `aipharmagent` reference graph (`server.mjs`, `evidence.mjs`, `catalog.mjs`).

3. **Security & Repository Hygiene:**
   - Never commit secrets, real tokens, `.env` files, Cloudflare resource IDs, personal filesystem paths, internal infrastructure hosts/IPs, or real clinic/patient data.
   - Use only clearly synthetic test data (`*.example`, fictional RAMQ test identifiers, fake names) inside `test/` and seed scripts.

4. **Verification Before Merging:**
   - `npm run check` (syntax checks + `node scripts/build-pages.mjs`)
   - `npm run test:ci`
   - Relevant Playwright browser suites in `test/*-browser.mjs`
   - `git diff --check`
