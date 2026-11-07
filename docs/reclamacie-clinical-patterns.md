# Réclamacie clinical patterns: reuse assessment

Inspected code only, 2026-10-30. No credentials, patient databases or private exports opened. No Réclamacie components changed.

## User direction

Provide a patient questionnaire/callback workflow using patterns from Réclamacie vaccination and collecte clinique, with export/import recovery. Initial pharmacy should be the Pharmflo-associated operator. This is a new clinical-data scope, not permission to send patient records into the pharmacy knowledge graph.

## Verified architecture

Canonical source root `/root/npm/data/reclamacie.com/outils/` (also reachable through `/root/reclamacie`).

- `clinical-auth/server.js`, `auth-db.js`: shared authenticated gateway, scrypt passwords, hashed random sessions, secure HttpOnly SameSite cookies, CSRF/origin checks, pharmacy-scoped injected gateway context.
- `vaccination/server/`: server-backed tenant SQLite and JSON export/import. Imports check backup type/version and pharmacy ID. Frontend includes confirmation/pre-restore export.
- `collecte-clinique/`: server-backed data plus browser-local JSON clinical persistence; browser key names are pharmacy-scoped, not encrypted. Legacy shared-folder mode also writes JSON.
- Ordinary databases are opened through `node:sqlite`; no application-level database encryption found in the inspected paths. Underlying disk encryption not verified.
- User downloads are plaintext JSON. Local operator snapshots are unencrypted. The separate operator backup script encrypts compressed archives with GPG AES-256 before remote transfer; key custody and restore recovery were not tested.
- Shared pharmacy login is not individually attributable clinician authentication. Existing consent fields are not an AI-processing authorization and include preselected defaults; do not reproduce those defaults for patient privacy consent.

## Pharmacy identity

`clinical-auth/DEPLOYMENT.md` and vaccination conversion code associate username `pharmflo` with pharmacy ID `default`. This does not establish a legal pharmacy name, address, phone, responsible pharmacist or permission to publish these details. Live private database settings were not read. Obtain owner confirmation before publishing clinical-service identity.

## Reuse boundaries

Reuse design patterns for explicit restore confirmation, strict schema/version and pharmacy binding, pre-restore safety, salted passwords and tenant isolation. Do not copy databases, sessions, gateway secrets or account credentials to AI PharmAgent. Do not present plaintext localStorage or JSON backups as encrypted. A new encrypted clinical service needs separately managed authentication, encryption keys, consent, retention/deletion, audit and recovery tests.

See `patient-service-boundary.md` for launch gates. Current patient entrance remains informational until clinical configuration, responsible operator identity and verified service eligibility are established. No callback queue or RAMQ collection is live.
