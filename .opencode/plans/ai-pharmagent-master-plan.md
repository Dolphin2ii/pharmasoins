# AI PharmAgent — end-to-end product and delivery plan

Status: **Proposed replacement specification; planning only.** Requested after slow entry pages,
broken registration and an uncompleted demo-credential handoff. This supersedes the old master plan's
current-state statements, not the actual Git history. No implementation or real-patient authorization
is created by this document.

The complete previous working copy, including its uncommitted requirements, is preserved in
[ai-pharmagent-master-plan-pre-replan-20261117.md](ai-pharmagent-master-plan-pre-replan-20261117.md),
SHA-256 `1aee5e8d89c0d025081acff970d24f2e4d22af7d6854a69144513a1f7046bc26`.
It is historical, not a second active specification. Older consultation/collecte plans retain their
useful field/provenance contracts; their central auth, AI/DKG phases and delivery instructions do not
override current owner directions.

## 1. Product outcome and authority

Build a usable, recoverable application, not a collection of passing components:

1. A pharmacy can request participation, be independently verified, install one server package,
   control local accounts/keys/records, publish availability and eventually leave safely.
2. Staff reach a fast login, actually receive credentials, work within approved authority, reset a
   forgotten password and recover from total administrator lockout without platform password authority.
3. Patients need no account or transcribed code: select a verified pharmacy, understand draft storage,
   answer the original questionnaire, review/edit exact answers and recipient, explicitly submit once,
   and receive an honest receipt and restricted tracking.
4. Staff-issued expiring/revocable QR lets a fresh phone complete exactly one case, never the dossier.
5. Failures, ambiguous receipts, expiry, staff departure, suspension, backup and restore have defined
   behavior. No silent duplicate, recipient switch, lost accepted record or central clinical fallback.
6. Pharmacy-local custody is demonstrated on the intended system. A hosted demo/HTTPS/test count is
   not custody, clinical correctness, certification or independent review.

**GitHub is implementation truth:** private `brxtrac/aipharmagent-cg`, verified `origin/main`.
Meaningful authorized implementation runs end with scoped commit and normal push. Record exact runtime
commit separately from documentation follow-up, actual live state and blocked deployment. No secrets,
patient records, runtime config, private backups or conversations in Git. Commit is not approval/deploy.

**This pass:** read-only source/docs/public GET investigation; plan edits only; preserve previous plan;
plan-only Git record under the standing instruction. No source changes, live registration submission,
credential retrieval/reset, service/proxy/DNS/certificate changes or database access. Implementation
requires approval of the relevant slice and its consequential decisions.

Evidence must distinguish: **source present / test present / last recorded pass / deployed / verified
live now / owner accepted / externally verified**. Do not turn these into one green check.

## 2. Baseline, actual problems and evidence

Repository HEAD inspected before this update: `72d50d0` (planning pass). Deployment record names
runtime `6e792c8` (`1847de7` docs); running service files were not independently compared in this planning pass.
The existing modified master plan is **tracked**, not ignored; its pre-replan working contents are archived.
Last release *reported* 919 tests, browser suites 130/378/131 and live API/browser checks 16/23.
Those suites were **not rerun here** and independent acceptance is not established.

### Current routes and confirmed UI/code bugs

| URL/surface | Reality in this audit |
|---|---|
| `https://aipharmagent.com/staff.html` | 200, **visually broken layout** (screenshot 2026-11-18: `.topbar` placed inside `.shell` 2-column grid in `consultation.css` crushes brand/links vertically and overlaps the panel heading), cluttered mixed French/English text, links to 404 `/register.html` |
| `https://demo.aipharmagent.com/consultation/staff` | 200, hosted synthetic local-app demonstration; downloads 8 patient locales (193 KB) before boot, lacks password show/hide toggle, tracking reissue uses `location.origin` (`demo.` instead of relay origin → 404), broken `queueSearch._timer` string property debounce, counter QR generation buried inside a hidden workflow tab + closed case sidebar |
| Main origin `/register.html` and `/register.js` | **404 OpenResty** |
| Demo origin `/register.html` | **404 OpenResty**, relative link in `clinical/public/consultation/staff.html:67` targets wrong origin |
| Main public intake/tracking | Existing encrypted-envelope patient path, not authenticated/retested here |
| Main `/consultation/*`, `/collecte/*` | Legacy hosted mounts, different authority/support contract |

**Credential handoff failed acceptance:** user states no username/password received. Developer login
is not owner receipt. Do not repeat that credentials were handed over, retrieve private secrets during
planning, or reset imported real accounts to make a demo work.

**Language & UX standard (Québec `fr-CA`):** Public and entry pages (`staff.html`, `staff-discovery.js`,
`register.html`, `intake.html`, `invite.html`, `demo-origin.html`, `consultation/staff.html`) must use
clean **Québec French (`lang="fr-CA"`)** naming and headings instead of bilingual French/English blocks,
while preserving the staff Settings fr/en switch and the eight patient questionnaire locales. Reuse proven
production UX patterns already verified on this server in Réclamacie (`outils/clinical-auth`,
`outils/collecte-clinique`, `outils/vaccination`)—specifically clean outside-grid `.topbar`, centered
login card with password visibility toggle (`Afficher`/`Masquer`), prominent primary workspace CTA
(`Nouveau code QR` / `Nouvelle session`), explicit confirmation/pre-restore safety, and narrow nginx
gateway allowlists—without copying Réclamacie secrets, databases, session tokens or branding.

### Latency: measured facts versus unknown cause

Bounded public unauthenticated GETs from this host through Cloudflare YYZ, approximately 2026-11-18
02:30–02:36 UTC according to response Date headers:

- Demo document totals approximately 191/163/165 ms; central discovery 187/166/148 ms. Direct HTTPS
  had zero redirects; HTTP adds one 301. No multi-second document delay reproduced from this location.
- Staff boot approximately 332 KB decoded / 95 KB compressed, six requests including expected session
  401. Full eight-locale i18n is 193,575 bytes; equivalent fr/en module approximately 47,503 bytes.
  Staff restricts languages to fr/en only **after downloading all eight**.
- Central discovery approximately 29 KB decoded / 9 KB compressed; links wait for document → module
  → directory. All boot assets use `no-store`; compression is active. Discovery/API lack fetch deadlines.
- Login HTML has empty labels until module localization. Stalled dependencies can leave an unusable page.
- `connector/server.mjs:146–150` opens SQLite during server startup, before listening; static routes in
  `clinical/consultation/http.mjs:848–883` do not create the DB. A session GET without a cookie returns
  before account queries. Discovery queries the relay directory DB, not the pharmacy clinical DB.
- Synchronous SQLite/lock waits/password hashing can block the server, but were **not established as
  this user's delay**. Browser/network/DNS or intermittent origin contention remains possible.

These are one-location timings, not field Core Web Vitals or valid percentiles. Chrome DevTools MCP was
unavailable; installed browser navigation crashed, so no fresh browser waterfall/Lighthouse/mobile paint
result exists. Context7 lookup hit quota. Do not claim database creation causes each page load.

### Prioritized source-grounded gaps

| ID | Priority | Evidence and required response |
|---|---|---|
| G01 | P0 usability | No accepted owner credential delivery; create/confirm a dedicated synthetic pharmacist demo login (`role: 'pharmacist'`) delivered privately outside Git/docs |
| G02 | P0 usability | `site/staff.html:11-24` broken `.shell`/`.topbar` CSS overlap (`image-1.png`), bilingual clutter; `clinical/public/consultation/staff.html:67` relative `/register.html`; relay serves files at `relay/server.mjs:497-498`, proxy lacks allowlist; fix layout, Québec French naming, canonical origin link and nginx allowlist |
| G02b | P0 usability | `clinical/public/consultation/staff.js:1757` generates tracking links with `location.origin` (404 on `demo.aipharmagent.com`), line `1984` stores timer on primitive string `queueSearch`, and counter QR creation is buried behind hidden `#case-new` + deep `#case-panel` scrolling; fix relay origin config, debounce timer, prominent one-click counter QR workflow + Réclamacie-style login UX |
| G03 | P0 recovery | `clinical/consultation/store.mjs:1326–1352` deletes/replaces scope on restore, contrary to no-record-loss docs; old snapshot can remove newer accepted records from active DB |
| G04 | P0 recovery | `connector/cli.mjs:86–102` uses clinical-only `restoreDatabase` verifier for intake too, restores clinical before intake validation and omits optional running guard; actual two-store CLI rehearsal missing |
| G05 | P1 permissions | Pharmacist flag combines clinical/admin; session-only routes allow broad roleless actions including restore; approve minimal capability matrix |
| G06 | P1 authority | Review route `http.mjs:596–600` uses imported role; legacy collecte mount lacks local `staffAuth`; consolidate supported authority or label/drain legacy |
| G07 | P1 withdrawal | `publish:false` skips a profile update, does not remove existing directory entry; implement effective withdrawal/intake state |
| G08 | P1 consent | `documents.html:111` says no transmission before Send, but `intake.js:1145–1177` autosaves drafts; choose truthful collection contract |
| G09 | P1 patient evidence | Prior-file required in UI, optional at API/schema; decide public server requirement without affecting staff new-Rx |
| G10 | P1 care workflow | Completion note is not attestation; notification read is not accepted responsibility; missing contact/unreachable/overdue contract |
| G11 | P1 lifecycle | Staff provisioning/own change/role succession, complete clean-machine recovery and comprehensive audit not connected |
| G12 | P1 truth | Master/runbooks mix removed auth, optional encryption and contradictory deployed/recovery statements; reconcile current evidence |
| G13 | P2 DKG v10 compat | Local clinical DB schema lacks a non-network, strictly de-identified JSON-LD / Context Graph projection compatible with OriginTrail DKG v10 (`kg/schema/pharmagent.schema.json`, `scripts/dkg.mjs`); add deterministic local compatibility export (`optIn: false` default, zero PII export) for future release |

Inspection findings are not exhaustive vulnerability review. G03/G04 require isolated synthetic actual-CLI
reproduction, never experiments against live clinical data.

## 3. Scope: preserve, exclude, simplify

Preserve original field/question/branch IDs, private layer, consultation/new-Rx/follow-up workflows,
eight patient locales, unknown/no/refused/unanswered distinctions, technician assistance and exact
source-separated provenance, pharmacist verification, final recipient/answer review, QR, tracking,
30-minute callbacks/calendar, fr/en staff Settings, branding/home and retired writer/resources/public
Réclamacie content. Preserve all strict idempotence, receipt/backup origin and expiry safeguards.

One server installation per pharmacy; no workstation install/router forwarding/direct public pharmacy
IP. Shared neutral discovery/site and configurable self-hosting remain. A tunnel-exposed app is still
internet accessible and needs ordinary web security. No platform patient fee does not imply medicines,
professional acts or reimbursement are free/covered.

Retain local reports and only authorized aggregate export: minimization, revocation, correction,
batch/revision idempotence and small-count suppression. Time savings unmeasured or explicitly estimated.
Sponsorship needs real destination; no invented tax status/account or care/funding linkage.

**Not added:** patient AI/provider, DKG/UAL/patient graph export, prescribing/billing/claim submission,
ERP/DSQ connector, email/SMS/push, synchronized external calendar, tablet pairing, heavy identity stack,
new paid services/cloud accounts or generic workflow engine. Existing adapters stay unconfigured.
Preserve unrelated evidence/MCP/curator/timers and pharmacy graph/privacy/source-reuse policy. No
marketing/TRACaBot application credential/service/graph reuse. Do not erase useful clinical domain
logic because authentication should be simpler.

## 4. Architecture and consequential transport choice (D1)

### Current deployed synthetic topology

Staff main discovery links to demo origin. Browser TLS ends at Cloudflare; existing encrypted
Cloudflare Tunnel reaches host-local/private NPM/app. Database/app are hosted, not in a pharmacy.
**Not blind to terminating edge, not custody, not frp proof.** Staff `staff.*` relay operations are refused.
Sensitive staff assets/API come from local app origin. Public patient self-start/tracking still use
centrally served scripts and encrypted envelopes through outbound long-poll; this is a second transport.
Local QR uses pharmacy-origin `/consultation/invite#token`; old relay links retain exact key binding.

### Required real-custody target ("hosted locally, viewable through `aipharmagent.com`")

**Owner-aligned architecture refinement:** `aipharmagent.com` acts as the Québec-French public portal,
verified pharmacy directory, manual registration desk, and **SNI-passthrough encrypted tunnel relay**
(`<pharmacie>.aipharmagent.com` → outbound `frp` TLS-passthrough tunnel → pharmacy Windows server).
This gives the exact user-requested experience—everything hosted locally in each pharmacy's database,
yet seamlessly reachable, viewable and editable through the `aipharmagent.com` ecosystem—**without**
making `aipharmagent.com` terminate staff TLS, hold passwords/sessions, or reconstruct fragile custom JS
E2EE RPC for every database edit.

Pharmacy owns clinical/transient databases, local auth, protected files, private TLS/clinical/backup keys
and offline recovery. Browser TLS terminates at pharmacy via standard outbound tunnel; central relay
cannot decrypt that connection, serve sensitive pharmacy JS, set staff cookies or reset passwords.
Local HTTPS/LAN access survives tunnel outage without central fallback. Configuring a hostname alone
proves nothing about transport. Platform-controlled DNS/CA/redirects retain trust/phishing risk; prefer
pharmacy-controlled hostname/certificate authority where a pharmacy provides one. Endpoint/browser/
app-update compromise remains.

### OriginTrail DKG v10 future compatibility (strict privacy boundary)

Each pharmacy's local clinical SQLite database remains strictly local and private, while its structured
case/encounter entities remain **OriginTrail DKG v10 JSON-LD compatible** for a future opt-in release:
- Reuse the repository's existing JSON-LD/Context Graph contract (`kg/schema/pharmagent.schema.json`,
  `kg/schema/pharmagent.context.jsonld`, `scripts/dkg.mjs` URI scheme `urn:pharmagent:...` /
  `https://aipharmagent.com/ka/...` and `publishStatus: "local_only"`).
- Provide a pure, non-network, deterministic local projection module (`clinical/consultation/dkg-compat.mjs`)
  that emits de-identified structural encounter/intervention JSON-LD graphs (`@context`, `@graph`, stable
  `@id`, `@type`, `publicationStatus`, `humanVerification`, provenance fields) while **stripping and
  refusing all private-layer/identifying fields** (name, RAMQ, DOB, phone, address, free-text PII).
- Default `optIn: false`; **zero automatic DKG network calls or patient data exports** occur now or without
  separate legal/privacy/owner authorization. Keep `aipharmagent` evidence graph separate.

Choose and pin an established component; prove exact per-pharmacy route ownership, peer verification,
rogue/duplicate binding refusal, replacement/revocation. Shared token plus app config is not server-side
route isolation. No platform wildcard private keys copied to pharmacies; no new custom crypto protocol.

**D1 proposed recommendation:** converge sensitive patient and staff pages/APIs on the pharmacy origin
through the same tunnel; central handles directory/registration/link-out only. Preserve capabilities,
domain logic and exact operations. This reduces permanent duplicate transport complexity, but is an
unapproved product migration, not a reflexive performance fix.

Alternative is retaining patient envelopes under the owner's earlier central-directory/first-party-JS
trust acceptance. A compromised origin can read patient plaintext before encryption or substitute a
coherent key; cryptography/pins cannot make malicious delivered JS safe. State that residual honestly.
Until D1 is approved/proven, retain working patient path and stronger invitation/tracking/independent
anchors. No dual write, clinical fork, automatic bearer forwarding or hidden fallback.

## 5. Entrance, routing and performance contract

### Routes and entry

- Home → Patient / Professionnel / Agent IA information. Professional → main discovery → exact pharmacy
  name/address/phone and hostname → local login. Do not silently pick another pharmacy.
- Canonical registration is configured central origin `/register.html`. Local staff CTA must not assume
  local `/register.html`; forks configure their own origin, relay-less installs omit/explain unavailable action.
- Deploy central registration HTML/JS, `/intake.css`, other dependencies and existing registration API
  through exact allowlists. Do not expose arbitrary files to repair 404. Follow actual CTAs through real proxy.
- Claim submission is not account creation, verification, enrollment or activation. Show reference and
  real next contact/step, never fake sent email/OTP. Test submission in isolated synthetic fixtures.
- Discovery handles initial loading, empty/malformed/unavailable directory, bounded timeout/retry, Back,
  offline/unpublished/revoked staff origin. Search/pagination must not silently hide pharmacy 51 under the
  current 50-result cap; no map service needed. Bound queries, no private existence oracles.
- Define legacy main-host account/collecte behavior explicitly, not an unexplained second login accepting
  different accounts. No inferred SSO/shared cookie domain. Private DB/keys/config/backups/recovery CLI never public.

### Smallest measured performance changes

1. Obtain a working-browser cold/reload waterfall and render/interactive timings. Separate DNS/TLS,
   TTFB, assets, module chain, session request, post-login data and rendering; request device/browser/
   network/location and approximate wait if the user's delay remains unreproduced.
2. Serve staff fr/en catalog only; keep patient eight locales unchanged. Show meaningful French login
   labels immediately, with safe English preference, loading/error/no-JS instructions; never blank controls.
3. Content-version only public non-sensitive CSS/JS/catalog/schema assets and cache narrowly. Sessions,
   clinical APIs/documents/print, credentials, resets and backups stay `no-store`. No blanket `/consultation/`
   caching, clinical service-worker cache or permissive CDN rule.
4. Operation-specific deadlines/retry. A write timeout means unknown outcome, not cancelled/unsent;
   reconcile exact operation before replacement. Discovery/session failure cannot spin forever.
5. Lazy-load workspace only if trace still warrants it; reuse modules, no new framework/bundler/font/CDN.
6. Profile event-loop/SQLite contention with synthetic data before worker/database changes. Keep password
   work factor, validation, durable commits and authority-after-lock checks.

**Proposed reference budgets:** usable discovery/login ≤2 s normal cold navigation, ≤3 s agreed mobile
profile; document TTFB p95 ≤500 ms and initial directory/session p95 ≤1 s from documented reference
location. Ratify profiles, record samples (e.g. 20 bounded sequential requests), cold/warm and payloads;
three curls cannot establish p95/CWV. Staff fr/en catalog ≤55 KB decoded is a concrete proposed size
check. Report before/after, real browser interaction readiness and private-response/stale-release cache tests.

## 6. Pharmacy onboarding and operational states

Connect existing commands with one operator-owned checklist, not a new bureaucracy:

1. **Claim:** bounded pharmacy/representative facts, contact consent, reference and actual review contact;
   no patient data/ID-document copying, automatic accounts or calls.
2. **Evidence:** separate current pharmacist-owner identity/OPQ reference/status and independent
   establishment identity/address/city/postal/official phone, source/date. OPQ lookup is not a complete
   establishment-phone API; phone control alone is not owner authority.
3. **Authority:** independent callback to sourced number, representative authority, reviewer/time/reference,
   initial/replacement/recovery intent. Handle denial/resubmission/dispute with review owner and turnaround.
4. **Install:** local preflight/keys/account bootstrap/outbound pairing; exact pending key not yet public.
5. **Approve:** current evidence/identity/exact connector/JWK fingerprint transactionally bound and consumed
   once; stale review/replacement/revoke/historical initial approval cannot bypass this.
6. **Readiness/handoff:** hostname/route/TLS, local accounts, keys/backup/restore, hours/services/contact,
   human legal/clinical gates and synthetic rehearsal. Owner receives and confirms access.
7. **Publish/accept:** independent decisions for directory listing, new intake and staff origin. Real
   activation requires explicit owner authorization, not a successful install or imported account.
8. **Maintain/exit:** evidence freshness, changed owner/phone/address/origin, dispute/suspension, replacement,
   stop intake, accepted-work reconciliation, export/retention and revocation. No platform deletion of local DB.

**D2:** documented independent human callback sufficient, or automated challenge also mandatory?
Recommend manual controlled review first; no paid SMS/voice service. Current code does not require an
OTP provider, despite old prose; real activation still needs policy approval.

| Distinct fact/action | Required effect |
|---|---|
| Verified identity | Point-in-time eligibility, not availability or clinical authority |
| Listed/unlisted | Effective visibility; unpublish withdraws existing entry, not just skips profile upload |
| Accepting/not accepting | Gate new cases server-side; preserve accepted work/tracking |
| Connector offline | Honest availability; no successful acceptance or routine callback promise |
| Staff origin enabled/revoked | Exact approved origin; no silent credential redirect on change |
| Suspended | Stop new intake; explicit accountable handling of accepted cases/tracking/staff remediation |
| Offboarded | Reconcile/export/retain lawful records, revoke routes/credentials, patient contact guidance |

D3 owner/responsible pharmacist decides existing-work behavior; do not overload `active`, `connected`,
`publish`, `verifiedAt` or notification-read timestamps to mean every state.

## 7. Accounts, permissions and real credential handoff

### Proposed minimum capability split (D4)

Clinical authority and account administration are different; small admin flag/capabilities suffices.
Current broad roleless access is not proof of approved least privilege.

| Action | Technician | Pharmacist | Pharmacy administrator/custodian | Platform operator |
|---|---|---|---|---|
| Same-pharmacy case viewing/assistance/draft labs/notes | Explicit delegation | Yes | Only clinical delegation | None |
| Clinical attestation/completion | No | Current authority | Only if also pharmacist | None |
| Callback logistics/follow-up admin | Delegated | Yes | Explicit operational delegation | None |
| Staff provision/disable/reset/role | No by default | Only if also admin | Same pharmacy | No password authority |
| Encrypted export/restore | No by default | Delegated export only | Explicit custodian privilege + recent auth | No clinical access |
| Verify/publish pharmacy/route | Representative input | Representative input | Representative input | Verified operator |

Patient capability only accesses its own exact form/tracking scope. Review all HTTP/domain callers,
UI controls and supported server mounts; hiding admin buttons is not authorization. Prevent self-escalation,
foreign targets and loss of last recoverable admin. Shared/imported account is not individual attribution.

### Complete lifecycle

- First admin bootstrapped locally by authorized pharmacy OS operator; subsequent staff creation, role
  assignment, disable/removal, admin succession and audit have one supported procedure/UI. No public
  default password, platform escrow or another project's credential snapshot prerequisite.
- Imported file is compatibility mapping, not SSO. Current local role/disable/pharmacy/epoch authority
  used everywhere, including review and legacy mounts if supported. Local accounts included in listing.
- Own-password change requires current password/recent auth and defined session invalidation; separate
  from reset-for-other. No dependence on changing a Réclamacie password.
- Forgotten password default: local admin authorizes hashed single-use one-hour reset for another
  same-pharmacy account; recipient chooses password, no email. Self-target/foreign/unauthorized refused.
  Issue/redeem/disable use current authority and post-lock clock. Reset/disable invalidates sessions.
- Total lockout: independent pharmacy-held high-entropy single-use owner credential, local CLI only,
  rotation/replay/disabled-admin semantics tested. OS admin power disclosed; no HTTP/support backdoor.
- Login password independent from sole clinical/backup key; reset cannot destroy records or imply
  recovery from a lost encryption key. Recovery of both is a distinct operational incident.
- Host-only Secure/HttpOnly/SameSite cookie, CSRF/origin, 8-hour expiry/logout/epoch. Actual current cookie
  is signed session data with random session id/CSRF, user/tenant/epoch—not opaque encrypted metadata.
  Correct docs. Rate limits respect trusted proxy attribution without spoofed headers or invisible
  whole-pharmacy lockout. Unknown-user password cost comparable; no hashing weakening for speed.

### Demo access acceptance

Only an explicitly authorized fabricated account may be created/rotated. Exact URL, username, role,
reset instructions and support route handed over via owner-agreed private/one-time delivery; no password
in Git/plan/public page/screenshots. If no delivery channel exists, ask instead of claiming delivery.
A public resettable demo account is a separate owner choice with isolated synthetic data and no recovery
privilege. Need clinical/admin and restricted staff synthetic acceptance fixtures, not just roleless login.
**Owner confirms receipt and first login.** This is separate from developer smoke checks (D12).

## 8. Patient collection, consent and exact delivery

### Questionnaire/entry

Eligible pharmacy search/name/address/phone; accountless no code. Ask prior file yes/no/unsure before form,
recommend usual pharmacy and explicit proceed for no/unsure; never prove a chart from that answer.
**D5 recommended:** server-require this on public self-start submission, not blindly on staff new-Rx.

Before edits inventory fields/branches from schema/new-Rx and rendered fixtures. Preserve private
identity/contact, medications/allergies, reason/symptoms/history/treatments, expectations/support and closing
disclosure; stable codes/conditional rules/unknown/refused/no/unanswered and original narrative. Define
hidden-answer retain/clear behavior; no stale hidden answer submitted without review. Minimize identifiers.

Eight locales fr/en/vi/zh-Hans/zh-Hant/es/el/it; staff fr/en independent. No auto-translation of free text.
Machine drafts not human approved. Stages/Back/Edit/errors/focus/keyboard/320–1440 px/no-JS/blocked storage
explicit. Caregiver/minor authority and lawful identifiers require pharmacy/privacy policy (D6); no public
existing-dossier lookup or inferred identity from a phone/RAMQ match. Questionnaire not emergency clearance.

### Draft transmission decision (D7)

Current encrypted autosave sends draft answers to pharmacy before final Send; transient DB contains a
working plaintext copy on protected local volume. Saying everything remains in tab until Send is false.
**Recommend:** retain autosave only after truthful pre-collection notice/permission for named-pharmacy
storage and expiry; draft is not submitted request/booking. Final Send/callback permissions separate and
unchecked. Alternative zero-transmission-until-Send means removing server autosave and acknowledging
reload/crash losses with an approved browser-storage design. Do not promise both.

Pending exact operation in tab sessionStorage is another device copy, not encrypted because TLS exists.
Explain tab/shared-device risk, strip bearer fragments, no patient localStorage dossier/third-party
analytics. Before final Send require write/readback of pending operation; blocked storage sends nothing.

### Immutable final confirmation and recovery invariants

- Full editable answer/private-field review + recipient name/address/phone + missing errors. Explicit
  Send distinct from draft saved, durable received, pharmacist acknowledged, scheduled and completed.
- Freeze exact reviewed payload/recipient/pharmacy/case/capability/revision/operation. Revalidate after
  awaits; changed edits/selection/navigation invalidate review. Stale callbacks cannot mutate other case.
- Shared id 16–128 `[A-Za-z0-9_-]`, canonical 64-hex payload hash, pharmacy and `intake_case_id` define
  one operation. Different tuple rejected before mutation. Backup roundtrip byte-exact; malformed refused.
- Durable intent/clinical commit/receipt exact-retry once after lost receipt/error/reload. Unresolved
  `prepared/committing/failed` cannot be replaced/new-sent. Timeouts/decoding errors are not authoritative unsent.
- Only originating terminal capability + both empty durable/clinical ledgers proves unsent. Unknown cap
  allocates no tombstone or existence oracle. Legacy NULL origin fails closed unless exact committed
  receipt proves it; no guess/backfill. Expired truly unsent preserves answers, new review and explicit Send.
- Revocation racing accepted commit preserves clinical row/read-only receipt, no case resurrection or
  new tracking. Authority/time governing writes read after lock, not stale preflight/no-await assumptions.
  Preserve key publication/approval/activation/response/cleanup/reconciliation concurrency regressions.

## 9. QR, clinical work, callback and follow-up

### QR and provenance

Authorized staff create correct-pharmacy new-Rx and local QR, no external QR service. Immutable case
binding; expiring/revocable token; GET/preview not redemption; explicit POST atomically redeems once into
resumable form-only session. Two phones one winner, refresh resumes, no dossier/history/other patient.
Define regenerate/revoke effect on redeemed sessions. Actual phone-camera check complements decoded tests.
Old relay links retain exact key anchors; no automatic cross-origin bearer migration.

Keep patient baseline, pre-assistance baseline, technician amendments/private provenance, final snapshot
and pharmacist attestation distinct. Never overwrite patient speech or label automation as human review.
Lab source/time/unavailable explicit, not available not normal, no fabricated DSQ. Relevant change
invalidates exact-payload review. Printed/exported patient artifact follows minimal contract: no private
layer/staff notes/model prose/internal summary silently added.

### Three worklists and care responsibility

Consultations, new-Rx including drafts, and independent follow-up children remain. Search truthful and
same-pharmacy, no global patient lookup/automatic merge. Staff verify existing-file matches locally.
**D8 recommended:** explicit responsible pharmacist acknowledgement separate from opening/read flag;
clinical completion requires note and current pharmacist attestation. Technician may prepare, not attest/
clinically finalize. Pure administrative closure gets separate label/action. Clinical content changes
invalidate review; no claim licence verification from a local role flag.

Minimum persisted operational facts: received/unassigned, assigned/in review, contact attempted,
scheduled, completed/cancelled, unreachable and overdue/needs-action. Each has actor/time/allowed
transition and patient-safe projection. Do not infer from a notification timestamp. D9 pharmacy sets
roster/hours/coverage/escalation/unread/after-hours handling; no response SLA invented. Service scope,
current effective law/qualifications, reimbursement and payment remain separate pharmacist checks.

### Callback/calendar/tracking

Staff-assigned 30-minute window, exact time not promised; legacy patient self-booking not automatically
primary public behavior. Server enforces Toronto timezone, alignment/future, DST gaps/repeats, one-winner
concurrency, move/cancel/release and independent follow-up tasks. Record attempted/unreachable contact,
patient agreement and changed-window communication; never fake sent/delivered notification.

Tracking minimal true status/contact/window only, no name/answers/internal id/staff identity or edit.
Separate expiring/revocable bearer; issuing-key links never sent to a substituted directory key; old links
fail closed/reissue. `.ics`/Google transfer explicit/minimal and **not sync**; moved/cancelled external
export does not auto-update. Foreground notifications only, no closed-tab push. 48-hour contact guidance
not safe-waiting guarantee; validated 911/811 guidance visible without completing questionnaire.

## 10. Storage, encryption and recovery

### Storage/encryption

Server SQLite authoritative clinical store; separate transient forms/receipts, not second editable
clinical truth. No raw DB/SQL/file endpoint. Inventory every persistent copy, location/owner, protection,
purpose, retention and recovery dependency, including browser pending payload and snapshot staging.

Mandatory real-use baseline: pharmacy-side verified TLS, authenticated verified tunnel, encrypted local
volume covering DB/WAL/journals/temp/staging/relevant OS residues, restrictive service/key ACLs, consistent
encrypted backups and independent pharmacy-held offline keys/recovery. Password hashes one-way. Backup
encryption is not live-volume encryption. In-memory/unlocked compromised endpoints still expose plaintext.
No platform promise to recover lost keys.

### Restore decision D10: replacement is not preservation

Current browser scope restore deletes/replaces rows after a pre-restore snapshot; file restore replaces
DB after moving original aside. Old backup can remove newer accepted records from active service. Saved
copy is recovery evidence, not no-data-loss. Correct docs and UI before advertising routine restore.

**Recommend:** disaster replacement staged offline/isolated by authorized custodian with explicit backup
age/recovery-point/missing accepted-operation preview and cutover authorization. Operational import/merge
is distinct and deferred rather than silently overwrite history. If newer accepted work exists, reconcile
or stop for explicit custodian decision. Gate/disable routine online replacement until policy/permissions
approved. Never remove the only recoverable copy or claim arbitrary rollback preserves all current rows.

### Complete coordinated recovery

- Manifest includes clinical/intake DB, submission ledgers, credential overrides, protected account file,
  configuration/schema/runtime, independent session/backup keys, certificate/tunnel identity and recovery
  instructions. Distinguish encrypted app export from separately held keys; current export not complete
  clean-machine recovery. Existing auth restore test reuses account file and does not prove otherwise.
- Two `VACUUM INTO` snapshots not cross-file atomic. Prove quiescent recovery point or reconciliation.
- Prevalidate **both** supplied stores with correct schemas/integrity/tenant/bindings before replacing
  either. Actual CLI must not use clinical verifier on intake or alter clinical then fail intake.
- Enforce actual stopped-service/exclusive ownership, not optional test hook. Stage/validate/switch/
  rollback survives interruption each phase without unreported mixed-generation live service.
- Define capability expiry, session epochs/reset discard/recovery rotation and transport retirement/
  reenrollment/exact reapproval consistently across browser/file restore. No stale sessions/intent duplicates.
- Explicit supported v1/v2/v3 backup compatibility; wrong key/tenant/tamper/malformed identity/auth rejected
  before mutation. Actual CLI plus genuinely clean host without account fixture; newer accepted case
  versus older backup; killed process/partial two-store switch tested synthetically.
- Existing pharmacy backup software acceptable if consistent, encrypted, restore-tested. No mandatory
  redundant snapshot system. D11 assigns key/backup custodian, schedule/alerts/retention/RPO/RTO and
  physical restore proof. Never put recovery secrets/private backup in Git or public webroot.

## 11. Privacy, audit, operations and real local hosting

- Named controller/privacy officer/responsible pharmacist/custodian/on-call operator; legal applicability,
  EFVP, processor/location/subprocessor agreements and qualified clinical/locale review. Recheck old legal
  references with qualified owners, not a compliance declaration or invented clinical retention minimum.
- Separate draft/final/callback/calendar/analytics choices; withdrawal distinguishes ending contact from
  lawful professional retention. Rights access/correction/portable export needs verified identity/
  representative authority and assigned response procedure. Tracking bearer not verified identity.
- Separate retention for transient drafts/receipts/tracking, clinical records, auth/reset/audit,
  registration evidence, envelopes, technical logs and backups/holds. Seven-day demo not production policy.
  Hide not erasure, draft delete not submitted-record/account deletion. Restore can resurrect deleted data;
  document reconciliation, legal holds and backup residues.
- Preserve cleanup: both transient answer columns/receipt residual minimized after configured deadline;
  abandoned draft expiry without visit; unresolved accepted receipts/caps retained; clinical untouched;
  exact post-cleanup replay read-only. Do not discard durable origin to improve cleanup/performance.
- Complete minimal actor/tenant/object/action/time/outcome audit for clinical access/material writes,
  assistance/labs/review/assignment/callback/completion, export/restore and accounts/recovery/publication.
  No credentials/free-text clinical payloads in technical logs. Existing fragmented ledgers not full audit.
- Health: backup age/failure, disk, unresolved accepted intents, tunnel/cert/restart/release version,
  queue ownership/overdue. No PHI in public status/telemetry/dev agents/DKG/source intake. Incident response
  includes containment/revocation, evidence preservation, named communications owner and synthetic tabletop.
- Windows supported runtime/tunnel/service/installer/version/update/rollback still unproven. Dedicated
  least-privilege identity, private local DB paths, ACL inheritance/reparse/junction/sync tests; no active
  DB on SMB/OneDrive/redirected shares. Verified encrypted volume and independent offline recovery.
- One server package can manage app/tunnel/retained relay client. Do not promise one physical connection
  when current design uses long-poll plus tunnel. Valid LAN HTTPS/origin/cookie access during outage,
  no wildcard CORS/disabled TLS. Certificate renewal, hostname exit and safe metadata-only support runbook.
- Two synthetic pharmacies on isolated intended hosts: rogue route/duplicate/revoke/replace, firewall,
  reboot/kill/full disk, upgrade/rollback, backup/clean-machine restore and local access during outage.
  Byte-forwarding TLS fixture not real tunnel isolation/Windows proof. No real activation by agent inference.

## 12. Route inventory, migration and compatibility

Build produces service/origin/audience/auth/cache/deployment/legacy inventory for central home/discovery,
registration/assets/API, local staff/app/API, local invitation, retained public envelope intake/tracking,
future local patient endpoints if D1 chosen, legacy main consultation/collecte and denied private paths.

Primary patient product accountless. Decide support/drain/retirement of legacy patient accounts/reset
mailer and old main-host staff route; preserve exports/records and explicit recovery. No mass delete,
SSO assumptions, token/cookie conversion, global redirect to another tenant or another origin seeing
private session data. Unrelated collecte/evidence services unchanged absent connected approved migration.

Before transport/auth/schema change: versioned reversible migration, backup manifest, pending accepted
work reconciliation, compatible runtime/schema, old link drain/expiry and explicit fresh review before new
payload/destination. No dual-write or bearer copying. Code rollback preserves accepted rows and reconciles
schema, never blindly restores older DB to undo release. Removed central staff RPC not a fallback.

## 13. Delivery slices and stop conditions

Small complete slices, reusing domain/services/tests. No automatic broad rewrite. Concrete bugs/renames/
missing tests later go to Build; replan only for wrong specification or new policy decision.

| Slice | Scope | Acceptance |
|---|---|---|
| S0 this pass | Current evidence/contracts/decisions; archived prior plan | Plan-only record, no source/live changes |
| S1 usable synthetic entrance | G01/G02/G02b/G06/G13, Québec-French `staff.html` layout/copy fix, canonical `/register.html` + proxy allowlist, Réclamacie-style login UX + show/hide password, prominent one-click counter QR workflow, `staff.js` tracking-origin/debounce fixes, slim `fr`/`en` staff i18n + asset caching, current-authority review role check, local DKG v10 JSON-LD compatibility projection (`optIn: false` default), secure pharmacist demo handoff | Actual CTA chain works on both origins without 404 or header overlap; counter QR generates & redeems cleanly on fresh phone; tracking link points to relay origin; measured boot payload drop; DKG v10 JSON-LD export strips all PII; owner receives synthetic pharmacist credentials and signs in |
| S2 authority lifecycle | D4, provision/own change/reset/recovery/disable/roles, supported mounts | Two roles/two pharmacies; no unauthorized admin/restore/clinical action |
| S3 full synthetic care journey | D3/D5/D7/D8/D9, withdrawal/consent/form/QR/provenance/ownership/callback/follow-up | One exact case received, pharmacist verifies/completes, true statuses/contact outcomes |
| S4 recovery before expansion | G03/G04, D10/D11, safe actual CLI/UI, bundle/clean-machine/interruption | Both stores and post-backup accepted case accounted for; no silent destructive restore |
| S5 pharmacy-local deployment proof | D1 tunnel/origin, Windows/TLS/ACL/volume/LAN/update/recovery | Two isolated synthetic pharmacies and physical restore, not hosted approximation |
| S6 controlled real pilot | Named legal/privacy/clinical/security/locale/retention/support owners | Human approvals, exact reviewed release, separately authorized pharmacy/patient scope |

S4 reproductions/sensitive restore gating can move before S2/S3. S1 can ship synthetic without guessing
production policy. D1 convergence waits until approved, but avoid expanding custom RPC meanwhile.
No slice selection authorizes paid providers/global infra or real patient migration.

## 14. Acceptance/test matrix

| Area | Required tests/evidence |
|---|---|
| Public routes | Real CTA follow central/local → HTML/JS/CSS/API, MIME/CSP, canonical origin, fixture claim receipt/error; private paths denied |
| Speed | Working browser cold/reload desktop/mobile waterfall/interactive; bounded latency samples; missing modules/timeouts; staff catalog size; private no-store and stale release checks |
| Owner handoff | Agreed private delivery, exact URL/username/role/reset support, recipient receipt and first successful login |
| Auth lifecycle | Every mounted route current authority/role/disable/epoch, cookie/CSRF/origin/tenant, provision/list/own-change/last-admin/departure/logout/restart |
| Reset/recovery | Actual HTTP and independent lock across expiry/actor revoke, single consumption, replay/foreign role/target, local owner rotation/disabled recovery, no HTTP secret endpoint, no audit leaks |
| Onboarding | Claim→evidence→callback→pending exact key→single approval→activation→staff origin→local admin handoff; deny/resubmit/mismatch/freshness/ownership and lock races |
| Availability | Publish/unpublish effective, not accepting new cases while accepted work persists, offline/suspend/offboard, origin change/revocation, duplicates, >50 discoverability |
| Patient | Field/branch parity eight locales, prior-file public server rule, no/unsure explicit continue, draft disclosure/permission, exact final recipient/payload freeze and edit invalidation |
| Delivery | Exact id/hash/tenant/case live/expired/revoked/restored, blocked sessionStorage, ambiguous network/500/decode/lost receipt/reload, durable intents, unknown caps, legacy origin |
| Concurrency | Actual HTTP/CLI independent SQLite connections/processes: revoke/replace/approval/expiry after lock/commit/cleanup/extension; old implementation fails regression where practical |
| QR | Camera/decode fresh device, preview nonconsume, two-phone one winner, resume/expiry/revoke/regenerate, wrong case/tenant, no dossier/history, storage/clipboard/popups |
| Clinical | Baseline/amendment/submission/privates separate, lab unavailable, exact review invalidation, current pharmacist authority, note/review/closure, follow-up not silently completed |
| Callbacks | Explicit responsibility/attempt/unreachable/overdue/after-hours, 30min DST/concurrent book/move/cancel, agreement/status projection, minimal export not sync/foreground only |
| Restore | Actual full CLI correct schemas/prevalidation/stopped guard; two stores; clean machine/account dependency; old backup/new accepted case; wrong key/tamper/tenant/malformed auth; interrupted phases; session/recovery/transport retirement |
| Privacy/ops | Copies/log/cache/backups mapped, rights/withdrawal/hold/deletion/restore residues, access/export/admin audit, disk/kill/restart/backup/tunnel/cert failures, no PHI public telemetry |
| Real custody | Pinned real tunnel peer/route enforcement, pharmacy-only private TLS keys, Windows ACL/reparse/volume/physical restore/local access, independent qualified reviews |
| Regression | Collecte/MCP/evidence/timers untouched, retired public routes, fr/en vs patient eight locales, generated-source parity, 320/390/768/1440 keyboard/errors/screen-reader/overflow |

For implementation run targeted suites then `npm test`, `npm run check`, `git diff --check`, applicable
installed browser harnesses and separately authorized live smoke. Existing relevant suites include
`staff-local-auth`, `relay-response-authority`, `relay-key-authority`, `relay-activation-atomic`,
`relay-cli-key-approval`, `relay-registration`, `intake-service`, `consultation-backup`, `connector-restore`,
`consultation-overhaul`, `local-app-tls`, `relay-e2e` and public/consultation/relay browser harnesses.
Inspect actual fixtures/scripts, synthetic only, mock provider/graph writes. No unapproved tool installs.
Record browser failure as incomplete, not passing. Passing suites not human clinical/security acceptance.

## 15. Release and review discipline

1. Verify actual repo/private remote/base/status, preserve user modifications. Explicit owned files,
   generated parity, route/asset manifests and sanitized runtime dependencies.
2. Build one approved slice, include callers/fixtures/config/exports/docs; reproduce bugs and add small
   failing regressions. Preserve trust-boundary validation/data-loss handling, no unrelated cleanup.
3. Independent parent-level connected review when authorized, not failed nested review presented as
   acceptance. Internal check not independent. Concrete findings return to Build directly; specification
   errors/policy scope return to owner/Plan, no unbounded automatic review-patch loop.
4. Scoped commit/normal push to private GitHub including candidate/blocked status. Do not silently leave
   plan outside record. No forcepush or private/runtime inclusion; source recording not release approval.
5. Authorized synthetic deploy only: consistent private runtime/config/data/proxy backup and recovery
   procedure first, quiesce affected pharmacy writers; preserve other hosts/DNS/tunnel rules. Exact
   committed runtime; publish origin only after healthy. No unverified TLS/cache/authorization weakening.
6. Verify actual HTTPS termination, byte parity, public dependency route chain, denied private files and
   end-to-end owner journey with correct synthetic privileges. No real account resets/patient records.
7. Update `docs/dev-memory.md`, affected `docs/features.md` and connected architecture/privacy/runbooks
   with exact runtime/docs commits, verified push, backup, components/restarts, real URL/tests/gaps and
   owner handoff. Historical text labeled, not contradictory present-tense append-only narrative.
8. Failure: safe scoped rollback/reconciliation preserves accepted records; factual GitHub/live state
   and exact missing permission reported. No DB reset or old central RPC fallback to make smoke pass.

Last **recorded**, not newly verified backup: `/root/.config/aipharmagent/release-demo-20261117T171002Z/`.
Source backup: `/root/.config/aipharmagent/worktree-pre-local-app-20261117T145932Z.tar.gz`.
Git source not backup for excluded records/keys. Pharmacy services only when authorized; no unrelated
restart/DKG/VM/wiki promotion. Prior deployment approval not blanket production/architecture permission.

## 16. Decisions and accountable owners

Recommended defaults need approval; production-only decisions do not block synthetic S1.

| ID | Decision | Recommendation / owner | Blocks |
|---|---|---|---|
| D1 | Final patient/staff transport | One pharmacy-origin tunnel app; owner/security | Transport migration/S5 |
| D2 | Manual callback or automated challenge | Controlled independent manual callback first; owner/operator | Real activation |
| D3 | Unpublish/suspend accepted work | Stop new intake, preserve responsible handling/tracking; owner/pharmacist | S3 |
| D4 | Admin vs clinical vs technician | Small capability split, restore/custody explicit; owner/pharmacy | S2 |
| D5 | Prior-file server evidence | Required public self-start, not staff new-Rx; owner | S3 |
| D6 | Representative/minor consent/identity | Qualified pharmacy/privacy policy | Real collection |
| D7 | Autosave vs zero transmission | Honest permission before pharmacy draft autosave; owner/privacy | S3 collection contract |
| D8 | Clinical completion/review | Current pharmacist attestation + responsible acknowledgement; clinical owner | S3 |
| D9 | Callback roster/hours/escalation | Named pharmacy owners, true attempts/agreement | Operational acceptance |
| D10 | Disaster replacement vs merge | Offline isolated recovery, no routine silent online replacement; custodian/owner | S4/privileged restore exposure |
| D11 | Keys/backups/RPO/RTO/retention | Pharmacy custodian, independent offline keys, physical drill | S4/S5/real use |
| D12 | Credential delivery/legacy support | Private one-time handoff, explicit legacy support/drain; owner | S1 acceptance/migration |
| D13 | Legal/clinical/locale/security/audit policy | Named qualified approvals and current references | Real pilot |

## 17. This planning pass: completion boundary

Read full previous master plan and relevant consultation/collecte plans, current handoff/features,
local auth/architecture/privacy/recovery docs and connected code. Parallel read-only source exploration
and public GET checks supplied the findings above; no unit suite or valid browser trace rerun.

Archived previous working plan and rewrote current end-to-end specification, preserving useful
questionnaire/provenance/idempotence/reporting requirements and explicitly filling account/onboarding/
availability/consent/clinical responsibility/restore/Windows/privacy/operations gaps.

No source fixes, live changes, credential disclosure/reset, private DB inspection or independent
security/clinical acceptance. Plan-only Git record requested under the standing source-of-truth rule;
implementation/deployment remains a separate approval. Do not report these planned fixes as completed.
