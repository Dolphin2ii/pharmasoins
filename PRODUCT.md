# Pharmasoins — Product Context

## Mission & Audience
Pharmasoins is a free, open-source (GNU GPLv3), local-first community pharmacy platform built in Quebec by a community pharmacist.

- **Patients (`/`, `/patient`, `/formulaire`, `/remise`, `/suivi`, `/soins/*`):** Prepare a structured pharmacy consultation quietly on their own phone or computer in **8 languages** (`fr`, `en`, `vi`, `es`, `el`, `it`, `zh-Hans`, `zh-Hant`) with **zero account, zero tracking cookies, and zero central patient database**, then present a QR code at the counter.
- **Quebec Pharmacists & Pharmacy Teams (`/professionnel`, `/fiche-proprietaire`, `/tableau`, `/connexion`):** Receive structured consultation requests in French at the counter, manage schedules (`Horaire`), consultations, vaccination clinics, internal lab chat (`Clavardage`), patient follow-ups, and bilingual clinical/administrative documents — all encrypted locally on the pharmacy's own devices or shared folder (`pharmacyVault`), with optional self-hosted remote sync.
- **Authorized Clinical AI / Reference Consumers (`/documents`, `/mcp`, `/soins/*`):** Read-only source-backed Quebec clinical references (INESSS, OPQ, Santé Canada, Quebec Bills 31/41/67, PIQ) with explicit provenance and zero patient data.

## Non-Negotiable Invariants
1. **Local-First & Zero Central PHI:** Patient answers remain in the patient's browser until encrypted transmission to the chosen pharmacy. No central database of real patient records is enabled by default; `pharmacyVault` encryption (`clinical/shared/vault-crypto.mjs`, `site/pharmacy-vault.js`) stays strictly client-side.
2. **Clinical Safety & Emergency Routing:** Every patient-facing clinical workflow and care guide MUST preserve clear, visible emergency routing (**911**) and **Info-Santé 811** (option 1) notices.
3. **Clinical & Legal Restraint:** Never claim automated clinical validation, Law 25 / LRSSS certification, or RAMQ billing adjudication or reimbursement guarantees. Every clinical reference requires licensed pharmacist verification at the point of care.
4. **Strict CSP & Zero Third-Party Trackers:** Pure vanilla HTML, CSS, and ES modules (`dist/` generated via `scripts/build-pages.mjs`). Strict Content Security Policy (`script-src 'self'`, `style-src 'self'`, `require-trusted-types-for 'script'`, zero inline executable scripts, zero external CDN fonts or analytics trackers).
5. **Bilingual Quebec Standard:** Primary French (`fr-CA`, OQLF-aligned vocabulary — e.g. *chiffré*, never *encrypté*) with full English (`en-CA`) parity across public pages and `/tableau`, plus 8-language support on `/formulaire`.
