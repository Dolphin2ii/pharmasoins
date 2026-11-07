# Patient service: clinical boundary and implementation gate

Updated 2026-10-30. User direction: three audiences (patient, professional, AI agent); patient questionnaire with pharmacist callback, limited to verified covered services. Reuse the proven Réclamacie vaccination/collecte-clinique storage and export/import design in an isolated AI PharmAgent implementation. User-confirmed operator: Familiprix Florence Le Inc., 2500 Rue Jean-Talon E, Montréal, QC H2A 1T7; phone 514-727-8967, fax 514-727-8965. These are owner-supplied details, not an independently verified account binding; the responsible pharmacist's identity remains to be confirmed.

## Separate products, one entrance

- Patient service: confidential intake and clinical follow-up in an organization-authorized clinical system.
- Professional service: public-source review, contribution and knowledge access; no patient submissions to source intake.
- Agent service: authenticated read-only reviewed knowledge graph. No patient dossiers, clinical actions or billing connector.

The patient service must not reuse the knowledge writer, clinical graph, source inbox, scraper, curator or public status endpoint for patient data. Patient questionnaires and backups are not evidence contributions. A pharmacist can use general non-identifying questions to consult the knowledge service, but must not send a submitted questionnaire to graph tools or external browsing.

## Before enabling a real patient form

1. Inspect the existing Réclamacie code without patient records, credentials or private backups. Identify actual storage location, encryption/key handling, authentication, operator access and export/import guarantees. Similar appearance is not sufficient.
2. Verify the responsible pharmacy's identity from permitted configuration, not inference from a username. Owner confirms contact details and clinical responsibilities before publication.
3. Identify each offered service and primary payment instructions, effective dates, practitioner qualifications, patient/coverage criteria, frequency/exclusions and required documentation. A RAMQ number alone never proves eligibility. No reimbursement, prescription or callback-time guarantee.
4. Specify where the questionnaire is stored and how it reaches the pharmacist. Browser-local encryption without authorized transfer cannot create a pharmacist callback queue. Encrypting a server payload is not local-only storage.
5. Separate the patient UI/API and clinician authentication from public knowledge endpoints. Define identity/access controls, session expiry, consent/privacy notice, encryption-key custody, retention/deletion, audit logging and recovery responsibilities.
6. Export only encrypted clinical backups, with integrity/authentication checks, versioned schema, strict size validation and transactional import. Wrong key/corrupt/unsupported imports must leave existing data untouched. Avoid silent replacement or cross-pharmacy restore.
7. Provide emergency guidance before an elective intake; do not present a questionnaire as automated diagnosis or emergency triage. Require pharmacist review before treatment or billing.
8. Test synthetic records only: storage/transfer isolation, wrong keys, tampered backup, logout, access denial, restore, duplicate imports, deletion, missing consent, validation, accessibility and callback-state accuracy. Security/privacy review is a launch gate.

## Current launch state

The public patient entrance may explain the upcoming service, but no clinical questionnaire, RAMQ field, callback submission or unverified operator details should be published until the existing architecture has been inspected and the clinical deployment requirements above are satisfied. This gate does not prevent the professional/agent redesign, source discovery or synthetic backend checks.
