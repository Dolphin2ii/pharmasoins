# AI PharmAgent — master plan and delivery record

Status: implementation in progress on `main`; deployment and live verification are recorded at the end of
this file as they are completed. This is a consolidated plan and handoff, not clinical, privacy or
production certification. It contains no credentials, private identifiers, patient data or conversation
transcripts.

Legend: **Requested** = owner requirement; **Implemented** = present in the source tree and covered by a
check; **Deployed** = copied to the live pharmacy service and smoke-checked; **Externally unverified** =
needs a person, a different operating system, or an approval this session cannot provide.

## 1. Product boundary and custody

- **Requested.** Each pharmacy owns its authoritative database on its own server. A single outbound
  connector is installed; there is no workstation install and no per-pharmacy public hosting. The shared
  `aipharmagent.com` relay is the common public origin and can be forked/self-hosted. No new DKG graph and
  no patient-facing AI are added.
- **Implemented.** Accountless intake and staff sessions are carried as encrypted envelopes between the
  browser and the pharmacy connector. `clinical/shared/envelope.mjs` derives a canonical public-JWK
  fingerprint; `relay-browser.mjs` requires the directory label to equal the actual JWK-derived key id
  before anything is sent. The relay stores only the public directory, credential hashes, published public
  keys and expiring ciphertext. Tracking stores no name, answer or consultation id.
- **Boundary, recorded honestly.** The relay sees metadata (which pharmacy, operation, timing, size). The
  browser trusts centrally delivered JavaScript. The envelope construction has not had an independent
  cryptographic review. Those limitations are not removed by a passing test suite.
- **No silent fallback.** If the connector or its local database is unavailable the request fails; there is
  no central clinical store and no automatic fallback. The hosted connector remains a Linux demonstration,
  not a pharmacy Windows server and not evidence of pharmacy-local custody.

## 2. Backup, restore and key custody

- **Requested.** The existing daily backup may be used only if it is consistent and recovery-tested; app
  snapshots are an optional fallback. At-rest protection is optional and must be described accurately.
  Restore, key custody and re-enrollment must be practical.
- **Implemented in source.** Encrypted connector backups, explicit preview/confirm restore, tenant and
  integrity validation, pre-restore snapshot, and transport-identity retirement on restore. Encrypted
  snapshots are one-way published; the live DB/WAL never go to a synced folder.
- **Not provided automatically.** Database/file encryption at rest, Windows ACLs, a physical restore drill,
  and a reviewed Windows service/installer remain unproven. The synthetic tracking retention choice (7
  days) is a demonstration setting, not a production retention policy.

## 3. Accountless patient intake and the pharmacy directory

- **Requested.** Public patients choose from a list of registered, verified, active, explicitly published
  pharmacies; the phone is optional. No credential or identity travels through phone discovery. A
  staff-issued key-bound invitation/QR and a previously verified key can give a no-manual-code start. The
  public flow must not silently pretend that a directory list, a rate limit or a spam control authenticates
  a first contact.
- **Implemented.** `GET /relay/v1/directory` now returns only active + verified + key-published pharmacies
  and accepts a name/city/phone search. The intake page lists and searches that result instead of requiring
  a memorised phone number. Staff QR links still carry the exact key id; the QR preview does not consume it.
  Unknown, inactive and unverified pharmacies are omitted.
- **Unresolved tradeoff.** For a brand-new anonymous public caller, a working no-code self-start would drop
  the independent out-of-band key check, because a malicious relay could substitute both the advertised
  JWK and its own label. The implementation keeps the independent full-fingerprint check and offers the
  low-friction staff-issued invitation path. Choosing "trusted directory, no code" is a product trust
  decision for the owner; a rate limit is abuse control, not authentication.

## 4. Patient questionnaire and prior-file question

- **Requested.** Ask before the questionnaire whether the patient already has a file at the chosen pharmacy.
  If not, recommend their usual pharmacy, while allowing an explicit request to open a file at the chosen
  pharmacy. Persist the answer as patient-authored intake evidence, not proof a chart exists and not an
  automatic authorisation. Keep every original question, validation, provenance and snapshot. Make the
  form staged, fast, keyboard/mobile accessible, with review before sending; keep eight patient locales.
- **Implemented.** A prior-file gate (`yes` / `no` / `unsure`) appears after key verification and before the
  form. `no` shows a recommendation to use the usual pharmacy and requires a second explicit continue; the
  answer is stored in the private intake layer as `priorFile`, bounded to the three values. The form is now
  five stages (identity, reason, details, further details, review) with progress, back/next, a review
  summary and unchanged question ids, conditional details and draft/save semantics.
- **Unverified.** Qualified translation review of the six machine-draft locales is still required. Real
  patient use is not enabled.

## 5. Read-only tracking, notifications and callbacks

- **Requested.** A separate restricted tracking view with a stepped timeline (pending/reviewing/scheduled/
  completed plus accurate cancelled/unreachable/offline states), pharmacist-assigned 30-minute callback
  windows, copy-link, minimal `.ics`/Google Calendar with disclosure, foreground-only notification truth,
  pharmacy contact after 48 h without a safe-waiting guarantee, and 911/811 guidance.
- **Implemented.** Tracking no longer renders the verbose read-only paragraphs, the repeated notification
  paragraphs or a retention block as the main visual. It renders a three-step timeline from the actual
  status, a separate alert for cancellation/unreachable, the callback window, a `tel:` pharmacy action,
  minimal calendar export, and a single truthful foreground notification block. The tracking capability
  stays in a URL fragment, is stripped from the address bar, and is kept in session storage for reload.
- **Performance.** The relay now holds `/responses/:requestId` for up to 15 s and answers as soon as the
  connector's ciphertext arrives; the browser no longer polls every few hundred milliseconds. Loading text
  appears only while a real request is pending. Measured before/after numbers are recorded in the deployment
  section.
- **Still bounded.** Notifications require the page to stay open. No push, SMS or email exists. The 48-hour
  contact guidance is a fallback, never a promise of safe waiting.

## 6. Staff workspace, branding and language

- **Requested.** Staff UI only French/English, default French, language in Settings, preference persisted and
  separate from the patient language. Consistent brand across central and local staff routes. The public
  professional CTA opens `/staff.html`; the legacy `/consultation/staff` remains operational. Every page has
  a way back to `/`. Remove the authenticated Resources group, irrelevant Réclamacie branding, and the
  static "Groupes de travail" public cards.
- **Implemented.** The staff top bar no longer carries a language selector; a fr/en selector lives in
  Settings and uses a staff-only storage key. The Resources nav/panel and its Réclamacie/OPQ/INESS links are
  removed. The professional page now has a concise current-workspace introduction, a `/staff.html` primary
  CTA and a legacy local-route link. A home link is present on the intake, invite and staff pages; the
  public pages already carried home links. The shared workspace CSS is the official blue/ink system.
- **Demo login.** A live synthetic sign-in was reproduced successfully; the earlier refusal was a route/
  account mismatch or an expired key verification, not a broken password. The sign-in now distinguishes
  expired connector verification and rate limiting from wrong credentials. The imported real-user accounts
  were not reset.

## 7. Public information architecture and retired writer

- **Requested.** Audit the public site against the accountless local-custody plan. Remove the obsolete
  public owner writer page, navigation and `/writer` route; keep the private writer/curator/publisher backend
  and contribution/source policy. Keep `/documents.html`. Rework public references and remove meaningless
  Réclamacie branding. Remove redundant test banners while keeping one concise notice that real personal
  information must not be used yet. Do not claim the hosted Linux demonstration is a production pharmacy or
  that clinical/privacy readiness is achieved.
- **Implemented in source.** `site/writer.html` and `site/writer.js` are deleted; public links are gone.
  The Nginx deployment removes `/writer` and `/writer-api/`. The `writer.mjs` backend and the private
  ingestion/curation code are untouched. Public patient copy lists the honest hosted presentation identity,
  not a real pharmacy adoption. One notice remains on entry: no personal information for now. Public
  professional/reference content was rewritten without Réclamacie branding.
- **UTF-8.** `site/llms.txt` was rewritten to the current accountless + central-staff reality with no writer
  or Réclamacie claims. The deployment sets `text/plain; charset=utf-8` on the live file and checks the
  served bytes.
- **Not claimed.** `docs.aipharmagent.com` is not available. The retired URL will 404 after deploy; no
  private writable endpoint remains exposed through the public proxy.

## 8. Measured reporting and voluntary support

- **Requested.** Authorized local usage reports and owner global aggregates with authorization, revocation,
  idempotence, corrections, small-count policy and no patient ids/raw events. Time savings either measured or
  explicitly estimated. Optional GitHub Sponsors docs with a real destination only, no account creation and
  no assumption of tax exemption.
- **Implemented earlier / retained.** Local workflow reports and the authorized aggregate export remain the
  existing contract; no public worldwide analytics display is added. Time savings are described as not
  measured where they are not measured. Sponsorship remains preparation only; no destination or tax claim is
  invented.

## 9. Deployment, security gates and next actions

- **Authorization.** Owner authorized commit/push to the private project repository and pharmacy-only
  deployment for synthetic testing, with backups/rollback. No force push, public repo, secret publication,
  other project changes, DKG integration, real pharmacy activation or real patient data.
- **Still externally unverified:** independent security/cryptographic review; Windows service/installer/ACL/
  reparse-point and physical restore drill; production TLS/retention/public self-start policy; qualified
  review of machine-draft locales; real scheduling/calendar/notification delivery; clinical/privacy
  readiness. `clinicalReady` and `realPatientData` remain false.
- **Next owner decisions:** (1) accept the trusted-directory no-code tradeoff or keep independent
  first-contact verification; (2) approve production retention and public self-start policy; (3) schedule
  the independent crypto/privacy/clinical reviews and Windows recovery drill.

## Verification record (2026-11-17, synthetic only)

- **Source checks:** `npm test` **796/796**, `npm run check` exit 0, `git diff --check` clean.
- **Browser harnesses:** `test/browser-check.mjs` **131 checks, 0 failed**; `test/relay-intake-browser.mjs`
  **92 checks, 0 failed**; `test/consultation-browser.mjs` **378 checks, 0 failed**.
- **New regression coverage:** `test/public-ux.test.mjs` (home/retired writer, staff fr/en + Settings,
  directory eligibility, prior-file/staged intake, tracking timeline, UTF-8 `llms.txt`);
  `test/intake-service.test.mjs` (bounded `priorFile` private evidence). The browser harnesses cover the
  staged questionnaire, tracking reload, QR form, staff language preference, initial callback booking and
  the retired routes.
- **Live deployment and Playwright:** **62 checks, 0 failed** at `https://aipharmagent.com` — public pages
  and honest copy, UTF-8 `llms.txt`, pharmacy list without a phone, prior-file gate, five-stage form, save
  and submit, tracking timeline/reload/phone action, `demo.staff` key gate/login, fr/en Settings preference,
  correct queue/case, 30-minute window creation and initial callback assignment, tracking scheduled step
  and calendar export, QR new-Rx form, logout, legacy local route, and 404 for `/writer`,
  `/writer-api/intake`, `/connector/status` and an unknown directory id. Screenshots inspected:
  `/tmp/opencode/final-staff-case-1440.png`, `/tmp/opencode/final-tracking-390.png`.
- **Measured synthetic latency (single runs, not an SLA):** directory list ~0.10–0.23 s; key verification
  8.9 s before → 0.83–1.33 s after; submit 4.84 s → 2.84–3.34 s; first tracking status 3.50 s → 0.76–1.10 s.
  Cause of the improvement: the relay now holds `/responses/:requestId` up to 15 s instead of the browser
  polling every 150–900 ms.
- **Deployed routes:** `/`, `/patient.html`, `/professionnel.html`, `/agent.html`, `/documents.html`,
  `/llms.txt`, `/intake.html`, `/staff.html`, `/invite.html`, `/consultation/staff`, `/collecte/` return
  200; `/writer`, `/writer-api/intake`, `/connector/status` and unknown directory ids return 404.
- **Deployment backups:** `/root/.config/aipharmagent/ux-20261117T033538Z` (webroot, Nginx host,
  relay/connector configs, pre-change `/opt` tarball). Nginx `nginx -t` passed before reload. Only the
  relay, demo connector and collecte units were restarted.
- **Commit/push:** code and UX commit `91810e2` (public/staff/intake/directory/long-poll/writer retirement),
  collecte banner cleanup commit `5c2a0a8`, both pushed to `origin/main` on the private repository. The
  deployed `/opt` files were byte-matched by `cmp` after the final restart.
- **Not done:** independent cryptographic/security/privacy review, Windows service/ACL/installer/reparse
  and physical restore drill, production retention/public self-start decision, qualified review of
  machine-draft locales, push/email/SMS delivery, real pharmacy activation or real patient data. No
  production-readiness or clinical claim.
