# AI PharmAgent — consultation patient module (P2 + P3 + P4 core)

Status: **P2/P3, P4 and the 2026-11-15 language/staged-form corrective round are deployed for
synthetic testing. The 2026-11-16 staff-authentication, dashboard-settings and encrypted-local-backup
slice is deployed and live-verified at the routing/authorization level.** This is the second slice of `.opencode/plans/ai-pharmagent-consultation.md` (P4 shared
30-minute callback calendar on top of the P2 patient core and P3 pharmacist core). No DKG/UAl export,
no live AI provider, no mailer, no push server, no real pharmacy. `/collecte/` is unchanged and still
served by the same process.

## What is in this slice

- Patient accounts in the same SQLite file as collecte, additive migration (`PRAGMA user_version` 4,
  raised to 5 by the calendar below):
  `patient_accounts`, `patient_sessions`, `patient_reset_tokens`, `pharmacies`, `consultations`,
  `consultation_save_operations`, `consultation_messages`, `consultation_notes`,
  `consultation_staff_revocations`, `notifications`.
- Registration, login, logout, forgot-password, password reset. Email is NFC-trimmed and lowercased;
  passwords use the existing `salt:scryptHex` convention (64-byte scrypt). The reset endpoint refuses
  with `mail-unavailable`, creates nothing and echoes nothing; the consumption path is implemented and
  tested with a token issued directly through the service.
- Two-layer consultations: a private layer (name, DOB/RAMQ, sex, address, phones, insurer,
  weight/height, allergies text, pregnancy/breastfeeding, physician, emergency contact, limitations)
  stored server-side only, and the consultation layer from the OPQ forms.
- Eight locales (`fr`, `en`, `vi`, `zh-Hans`, `zh-Hant`, `es`, `el`, `it`); only `fr`/`en` are
  authored, the other six are `draft-machine-unreviewed` and the pages show that note.
- Autosave with a revision ledger mirroring collecte: operation id + canonical payload binding,
  exact replay idempotent, `operation-conflict`, `operation-already-used`, `revision-conflict`,
  monotonic revisions. Submission is payload-bound (`submission-conflict`) and immutable.
- Submission routes to one of three seeded synthetic pharmacies (`pharmacie-test-synthetique`,
  `pharmacie-synthetique-alpha`, `pharmacie-synthetique-beta`); the chosen pharmacy gets exactly one
  notification. Cross-pharmacy staff access is refused with a 404.
- Login returns the same `invalid-credentials` refusal for an unknown email and a wrong password,
  and pays the same scrypt cost on a miss (timing parity, not a security guarantee).
- Completion is atomic: the `submitted`/`booked` transition is validated inside the write
  transaction and a refusal throws, so a refused completion (cancelled, already completed, or a
  status change arriving at the update) rolls the note back and leaves none behind.
- Pharmacist dashboard: same staff accounts and scrypt hashes as collecte, badge count, queue by
  status, case view with private layer, consultation answers, server-assembled summary with
  `missing[]` and red-flag codes (rendered as localized labels in the consultation locale),
  transcript and notes. Completion requires a documented note; the follow-up flag is stored, and the
  booked callback window is shown in the case view.
- Interview termination is persisted on the consultation, never inferred from the transcript:
  `transcript_flags` carries `{ redFlags, requestedHuman, complete }` (no migration, same JSON
  column). `complete: true` is written when the closing question is issued (provider or turn cap),
  when a red flag fires, or when the patient asks for a human. Every later `assistant/turn` returns
  that terminal state with **zero** provider calls and stores no assistant message; the patient's
  line is still recorded as their own. A new interview needs a new consultation.
- A red flag is terminal. When a validated turn carries one, the server discards the model's
  question, stores the fixed localized `draft.redFlag` text instead and returns the codes to the
  page (which shows the same catalog text in a `role="alert"` banner and disables the input). A
  human request stores no model question either: the page shows `draft.humanRequested`. The patient
  view exposes `complete`, `requestedHuman` and `redFlags`, so a reload reopens in the closed state.
- Turns are accepted only while the consultation is `draft` or `interviewing`, re-checked inside the
  write transaction so a submit that lands during the provider call gains no assistant line. One
  turn per consultation is in flight at a time: a concurrent turn returns `turn-in-progress` (409)
  without calling the provider.
- Advice, reassurance and directive phrasing is rejected in all eight locales (plus dose patterns),
  applied to the assistant's next question only; patient-quoted `collected` text and red flags are not
  filtered for advice (they would reject the patient's own words).
- Assistant boundary `clinical/consultation/assistant.mjs`: loads
  `clinical/consultation/assistant-instructions.md` at runtime and preserves its version line; parses
  the opening and required closing question for all eight locales from the file. No environment
  variable configures the provider, so status is `assistant:"unconfigured"`, the static question
  sequence is used and no outbound request is attempted. An explicit validated opt-in (provider plus a
  nonempty `approvedAssessmentRef` and key) is required; in C1 even a complete opt-in is refused for an
  external endpoint, so only an injected in-process test transport is accepted. Guardrails implemented and tested with a fake transport: strict
  JSON schema, unknown keys rejected, one retry then static fallback, 12-turn cap, advice/dosage
  rejection, private-value rejection, closing question always last, and the captured outbound
  payload asserted to contain no private value.
- Print/PDF: server-rendered `/consultation/print/:id` with print CSS and a “print or save as PDF”
  action. It carries **patient-authored content only**: the consultation answers, the fixed question
  labels, red-flag labels rendered server-side from the stored codes, the date, the pharmacy name and
  the « recueilli par l'assistant; non vérifié par une personne » notice. It has no assistant prose, no
  summary narrative, no raw code and never the private layer. Access is limited to the owning patient
  session or staff of the target pharmacy. A patient may take the PDF to a non-connected pharmacy:
  the answers are theirs and stay. When a callback window is booked, the document also shows the
  window (a fixed label plus the booked time) and the sentence saying the pharmacist calls within it
  and that an exact time is not guaranteed.
- Callback calendar (P4): additive migration to `PRAGMA user_version` 5 adding `calendar_blocks`
  (`id`, `pharmacy_id`, `starts_at`, `state`, `consultation_id`, `hold_expires_at`, `created_by`,
  `created_at`, `updated_at`, `revision`) with two partial unique indexes. Staff open single windows
  or a range of 30-minute steps, see the grid, move a booked case and withdraw a window; the patient
  holds a window for 10 minutes and confirms, sees the booked window, cancels the booking, and gets an
  in-app badge plus an optional browser notification while the page stays open. A staff account only
  ever sees its own pharmacy's grid, and a block or consultation id from another pharmacy is a
  not-found.

## Staff authentication, dashboard settings and encrypted backups (2026-11-16, deployed)

- **Imported Réclamacie accounts (snapshot, not SSO).** `scripts/import-staff-accounts.mjs` copies the
  source `clinical-auth` SQLite files to a private temporary directory, reads only `accounts` and
  `pharmacies`, and writes a protected `aipharmagent-staff-accounts` file. The five source accounts
  (`pharmflo`, `pharmhochelaga`, `pharmlacordaire`, `pharmle`, `pharmta`) map to their own verified
  pharmacies; display names come from the source pharmacy rows plus
  `deploy/consultation/pharmacy-names.json` for the placeholder `default` tenant. The source-auth row for
  `default` is literally named `default`; the earlier displayed `Pharmacie Danny Ho` was derived from
  that tenant's `pharmacist_name` practitioner setting, not a pharmacy name, and was owner-corrected
  on 2026-11-16 to `Familiprix Florence Le Inc.` (the first owner-confirmed participating pharmacy).
  The source database,
  session table, patient tables, gateway secret and tokens are neither read nor copied. The script
  hashes the source files before and after, refuses a change, and writes the destination atomically
  (0600 then installed 0640 `root:aipharmagent-collecte`). A second run is idempotent.
- **Password verification.** The imported hashes use the source scrypt parameters exactly:
  N=32768, r=8, p=1, 16-byte salt, 32-byte key, `maxmem` 64 MiB. `verifyImportedPassword` is pinned to
  those parameters; unknown usernames pay the same cost (`verifyStaffMiss`). No plaintext or
  reversible value is stored. The password is verified only at login; sessions keep the existing
  8-hour signed staff cookie, origin check, CSRF check, rate limit and revocation table.
- **Tenant mapping is server-side.** A request supplies `username` and `password` only. The session
  carries the pharmacy id from the verified account mapping; every queue, case, calendar, settings and
  backup operation scopes to that id. Real tenants are inserted additively with `connected=0` and
  `synthetic=0`, so the patient pharmacy picker cannot route a consultation to them while real-patient
  use is unauthorized. The three synthetic tenants remain separate, `connected=1`, and were renamed
  to neutral “Environnement de validation — 1/2/3” labels; no historical case was moved or deleted.
- **Snapshot limit.** Login throttling is the existing per-client-IP bucket, not the source service's per-account+address lockout; Cloudflare client-IP attribution through the proxy is still unresolved. A password change in Réclamacie is not observed automatically. Re-run the
  import and restart `aipharmagent-collecte.service`; the source database has no disabled-account
  column, so all five accounts are active.
- **Dashboard.** The pharmacist page follows the vaccination-page pattern: sticky top bar with
  pharmacy name, language, sync status, notifications badge, settings and sign-out; a Montreal-day
  date navigator; a 30-minute window grid with state chips and move/withdraw actions; a waiting-list
  button and panel listing `submitted` cases (no confirmed callback time); booked cases in the
  calendar; completed and follow-up-flagged cases in separate tabs; and a right-hand case editor with
  the private layer, answers, unverified summary, transcript, notes, completion and follow-up flag.
  A completed follow-up case has no new booking path in this version; it stays visible rather than
  being silently dropped. Queue payloads still carry no private value, answer text or transcript.
- **Settings.** Theme is a per-browser preference (`system`/`light`/`dark`, CSS variables and
  `prefers-color-scheme`), remembered in `localStorage` with a blocked-storage fallback. The
  notification preference is also per-browser, requests permission only from the explicit button,
  respects a disabled preference even when permission is granted, and is honest that an alert only
  appears while the tab is open. No push service, service worker or VAPID key was added. Account and
  password guidance state that the password is changed in Réclamacie and re-imported here.
- **Encrypted local backup.** `clinical/consultation/backup.mjs` wraps an AES-256-GCM envelope with
  `format`, `version`, `pharmacyId`, `iv`, `tag` and base64 ciphertext; the tenant id is authenticated
  as additional data. The key is a 32-byte base64 value in the service environment
  (`AIPHARM_CONSULTATION_BACKUP_KEY`), never in the database, export, webroot or download. Without a
  key the endpoints return `backup-unavailable` and the UI says so; there is no dummy or remote
  destination.
- **Scope and restore.** The export contains only that pharmacy's consultations, messages, notes,
  notifications and calendar blocks. It contains no patient accounts, sessions, password hashes,
  API secrets or other tenants. Restore first offers an authenticated preview (decrypt + validate + counts, no write), then requires a staff session, same origin, CSRF, `confirm: true`,
  the authenticated tenant id, version/format checks, field-by-field row validation, bounded counts
  (5000 consultations / 20000 messages / 20000 notes / 20000 notifications / 10000 blocks) and a
  4 MiB decrypted payload cap; tampered, wrong-key, wrong-tenant, malformed and oversize payloads are
  refused. The previous scope is written as an encrypted pre-restore snapshot in
  `/var/lib/aipharmagent-collecte/backups` (0600) before the single transaction replaces the scope;
  a refusal rolls back. No automatic pruning policy was added.
- **Submission identity in the backup (local candidate, not deployed; additive, format stays version 2).**
  A consultation that arrived through the accountless public intake carries its originating intake case
  (`intake_case_id`) plus the exact `submission_id`/`submission_hash`. The scoped export, restore
  projection and row validation carry that identity end to end, so an encrypted round trip preserves
  the binding. The identifier contract is shared with the connector: 16–128 characters of
  `[A-Za-z0-9_-]` and a 64-hex payload hash, accepted at every create/submit/replay path and preserved
  byte-for-byte. A **present** value that fails the contract, a hash without its id (or the reverse),
  or an origin without the recorded operation refuses the whole restore (`backup-invalid`) before any
  write, and the pre-restore snapshot is unaffected; a genuinely old backup with the fields absent
  restores them as NULL (legacy ambiguity, reconciled by the pharmacy — never invented, guessed or
  backfilled). No column is reassigned, added to a different tenant or mass-migrated. A snapshot
  produced by the rejected build that nulled a long id while keeping the origin is refused rather than
  restored; the operator keeps the pre-restore copy and reconciles manually.
- **Deployment.** Same collecte unit and state directory. The unit now sets
  `AIPHARM_CONSULTATION_STAFF_FILE=/var/lib/aipharmagent-collecte/staff-accounts.json` and
  `AIPHARM_CONSULTATION_BACKUP_DIR=/var/lib/aipharmagent-collecte/backups`; the key is appended to
  `/etc/aipharmagent-collecte/env` (0640) and was not copied anywhere else. Nginx gained one longer
  prefix, `location /consultation/api/staff/backup/` with `client_max_body_size 6m`; `nginx -t`
  passed and the container reloaded. The deployed runtime inventory is scoped to the
  consultation/collecte modules: modified `clinical/collecte-server.mjs`,
  `clinical/consultation/{store,service,http,i18n}.mjs`,
  `clinical/public/consultation/{staff.html,staff.js,patient.html,patient.js,consultation.css}`,
  plus new `clinical/consultation/{staff-accounts,backup,print-document}.mjs`. Three unrelated
  repo modules (`clinical/invitation.mjs`, `clinical/invitation-api.mjs`, `clinical/workflow.mjs`)
  were briefly copied by the tree sync, are imported by nothing in this service, and were removed
  from the runtime; the final manifest (3688 files, including unchanged `node_modules`) reflects the
  scoped tree. Public site: `site/{index,patient,professionnel}.html`. One unit file, one env key and
  one nginx location; no new unit, service or route prefix. A fresh
  deployment backup holds the previous runtime, a consistent `VACUUM INTO` SQLite snapshot, the
  previous unit/env/nginx/site files and a regenerated rollback manifest; the rollback dry run exited
  0 and preserves the state directory (including the imported accounts and backup snapshots). A rollback
  used to withdraw access must also remove the account file and the env key manually.

## Language, staged patient form and grouped workspace (corrective round, 2026-11-15, deployed 2026-11-16)

This round corrects the first UI/language pass in place. It adds no provider, no graph write, no
accountless connected submission and no new service; the synthetic boundaries above still hold.

- **Locale resolution.** Valid `?lang=` (the eight codes above) beats a stored preference, which beats
  the account locale, then `fr`. A selector change is the visit's explicit preference: it updates
  `localStorage` and `history.replaceState`, so a refresh cannot revert it. Blocked storage and
  invalid values fall back safely; there is no browser-language negotiation and no locale in any
  clinical value, URL payload or history state beyond the preference itself.
- **Draft locale.** Opening an editable draft with no explicit visit preference adopts the saved
  locale; an explicit preference is persisted (same revision-bound write) before the next localised
  question is presented. Immutable submitted/booked/completed/cancelled records are never rewritten by
  the display selector.
- **`POST /api/consultations/:id/save` with an optional `locale`.** Answers and locale are written in
  one revision increment inside the same transaction with the same ownership, revision and editable
  checks. An omitted-locale caller keeps the legacy binding hash and byte-identical replay behaviour;
  a locale-aware caller binds the locale into the operation, so the same operation+payload replays
  idempotently while a changed locale or payload is `operation-conflict`. Invalid locale, stale
  revision, foreign account and immutable records refuse with no partial effect, and the response
  carries the authoritative `revision` and `locale`.
- **Locale vs assistant turn.** A locale-bound save during an in-flight turn is refused
  `turn-in-progress` (409, retryable) using the existing in-flight set, and the client retries. As
  defence in depth, the turn's write transaction replaces its reply with the static question in the
  saved locale if the locale changed, so an old-language provider result can never be appended.
  Historical messages, `transcript_flags` and turn counts are never rewritten.
- **Pending static question.** `/consultation/definition.js` also serves `staticOrder`, `turnCap`,
  `opening` and `closing`. The page renders the unanswered static question in the selected language at
  the same deterministic position without a turn or a provider call; answered entries keep their
  stored text plus a `lang` attribute, so model prose is never shown as translated.
- **Print.** `/consultation/print/:id?lang=` localises fixed labels only (missing/invalid → saved
  locale), links carry the display language, and the body is built by one shared renderer,
  `print-document.mjs`, served to the browser at `/consultation/print-document.js` and used by the
  guest print view. Private values, model prose, staff notes and secrets stay out; printing mutates
  nothing.
- **Staged patient form.** Stage 1 reason + `forSelf`; stage 2 grouped symptom/history/product/support
  fields with a collapsed advanced group; stage 3 review (editable answers, `notProvided` for missing)
  and delivery. The `other` disclosure question is the last consultation question before review. The
  live draft object is the only render source, so a language change, relabel or autosave cannot rebuild
  a control from stale server answers. One primary action per stage, focus moves to the stage heading,
  field errors sit next to their field and are linked with `aria-describedby`.
- **Guest preparation.** Memory only: no clinical API write, no private identifying field, no fake
  account. Review and local print/PDF work without an account; the UI states nothing is sent, that a
  refresh loses the work and that the patient must hand the document to the pharmacy. Optional sign-in
  at review transfers the prepared public answers **once** into a new owned draft on the same
  revision-bound save, keeping the language and landing on review.
- **Races.** Saves are serialised through a chain with an immutable snapshot (consultation id, base
  revision, operation id, both layers, locale), bounded retry (three attempts), stale-case response
  guarding, revision-conflict reporting with a confirmed reload, and a flush before navigation, submit
  and every assistant turn. Double submit is guarded before the first await.
- **Public entries.** `site/professionnel.html` now leads with the workspace: title and H1 are the
  local pharmacist workspace, the above-fold CTA is `/consultation/staff`, and a compact grouped
  overview (Consultations / Rappels / Dossiers) describes the real capabilities. Sources, contribution
  and the inventory are secondary under stable anchors (`#references`, `#obsidian`) and no clinical
  claim is added. `site/patient.html` keeps one primary start link and a distinct secondary
  `/consultation/?view=signin`; `view=signin` is the only extra URL state, is non-sensitive, opens the
  account panel once and is removed when consumed (a session always wins, and cancelling returns to
  the start panel or the prepared guest review).
- **Professional workspace.** The staff page is schedule-first: a Montreal-day date navigator, a
  30-minute window grid, a waiting-list panel, a case editor and a settings dialog. The in-page nav
  switches queue/calendar/resources, a case can return without a reload, and focus moves to the
  case heading. Local tools come first; Réclamacie, OPQ and INESSS remain labelled as non-integrated
  external links, and the settings dialog offers theme, notification and encrypted-backup controls. The username label no
  longer reads as an email, the patient's language preference never touches the staff preference, and
  unsent note and completion text survive a switch of the display language and the 20-second case
  refresh. Because the queue payload deliberately carries no private value or answer text, a row is
  identified by state, submission time and the language the patient used for the interview (the
  non-private session identity available here); opening a case acknowledges only that case's staff
  notifications, so the badge keeps counting other unread requests. Unsent staff text belongs to the
  case it was typed in: switching folders never carries it to another patient and reopening the case
  restores it, while a late note or case response for a folder the pharmacist already left is
  discarded. Completing a case re-reads it so the heading, the stored note and the hidden completion
  panel match the server. The staff page title follows the staff display language and a blocked
  browser storage degrades to French instead of stopping the workspace from loading.
- **Print details.** A draft's manual PDF is dated from its last saved update instead of a blank date;
  the guest print preview is discarded on a language change so a stale-language document is never
  handed over.

## Routes (all under `/consultation/`)

Pages: `/`, `/patient`, `/staff`, `/print/:id`, `/assets/*`, `/definition.js`, `/i18n.js`,
`/native-refusal`.
Patient API: `POST /api/accounts/register|login|logout|forgot|reset`, `GET /api/session`,
`GET /api/status`, `GET /api/pharmacies`, `GET|POST /api/consultations`,
`GET /api/consultations/:id`, `POST /api/consultations/:id/save|submit`,
`POST /api/consultations/:id/assistant/start|turn`.
Staff API: `POST /api/staff/login|logout`, `GET /api/staff/session`,
`GET /api/staff/queue?status=…` or `?followUp=1`, `GET /api/staff/consultations/:id`,
`POST /api/staff/consultations/:id/notes|complete`,
`GET /api/staff/notifications/count|notifications`, `POST /api/staff/notifications/read` (an optional
`consultationId` acknowledges only that case), `GET /api/staff/backup/status`,
`POST /api/staff/backup/export`, and `POST /api/staff/backup/restore` (`preview:true` or
`confirm:true`).
Calendar API (`/consultation/api/calendar/…`): staff `GET|POST /staff/blocks`,
`POST /staff/blocks/:id/cancel`, `POST /staff/consultations/:id/move`; patient
`GET /patient/blocks?consultationId=`, `POST /patient/blocks/:id/hold|confirm`,
`POST /patient/consultations/:id/cancel`, `GET /patient/notifications`,
`POST /patient/notifications/read`.

Cookies: `consultation_patient` (opaque 43-char token + HMAC, `Path=/consultation`, HttpOnly,
SameSite=Strict, Secure) and `consultation_staff` (signed payload, same path). Both signatures are
derived from the existing `sessionKey` with distinct purpose strings. Mutations require a same-origin
request and the CSRF header (`x-consultation-csrf`). Responses set `no-store`, `no-referrer`,
`nosniff`, `X-Frame-Options: DENY` and a restrictive CSP.

## Privacy boundary

The private layer is read only by the owning patient (their own draft), the authenticated pharmacist
of the target pharmacy, and the print access check (which drops it). It is never part of the queue
list, notification payload, assistant request, assistant transcript, summary, or print document. The
assistant receives presence booleans (e.g. `hasAllergies`) and the redacted transcript.

`clinical/consultation/privacy.mjs` provides the ONE normalizer used by both the provider-output
scanner and the transcript redactor: NFKC first (full-width digits/letters fold), then lower case,
then diacritics stripped (NFD + combining marks dropped), then zero-width/format characters removed.
Matching is separator-insensitive for numbers, so `12/04/1985`, `12 avril 1985`, `April 12, 1985`,
`85-04-12`, `(514) 555-0123`, `514.555.0123`, `+1 514 555 0123` and full-width `１６８` all resolve to
the same shapes as the stored value. Dates match 8- and 6-digit day/month/year permutations plus a
window of three numeric/month tokens in any order; phones match the digit-only run (7+ digits) and
the last seven digits; numbers match their decimal forms including `71,5`/`71.50`. Single-token
alphanumeric codes (RAMQ, health numbers, postal-style codes, up to 24 characters) match
separator-insensitively across the whole string, so `TRJL 850412 99`, `TRJL-850412-99` and
`TRJL85041299` are the same value. Multi-token free text is matched token by token: every distinctive
token of four characters or more is its own matcher (function and address words such as `de`, `la`,
`rue`, `est`, `the`, `street`, `avenue` are excluded), so a partial mention such as `pénicilline`,
`amélie coté` or `1234 rue Sainte-Catherine Est` is still identifying. Enum codes (`sex`, `pregnant`,
`breastfeeding`) are not identifying so they are not matchers. A bare year, a bare two-digit number,
a non-phone-length digit value, or an ordinary clinical number such as `7/10`, `120/80` or `1,7 m`
cannot trigger a match.

Every string a provider turn returns — the next question and the whole `collected` object (keys and
values, recursively) — is scanned before anything is stored or summarized. A match rejects the entire
turn: no partial output, no stored flags, single retry then the static fallback. The patient's own
message is redacted with the same normalizer before storage (including two-character free-text values
and reformatted dates/phones/numbers). The advice/dose filter applies to the assistant's own question
only: `collected` may quote the patient and is covered by the privacy scan instead. A provider turn
whose `locale` differs from the consultation locale is rejected (`locale-mismatch`), so the closing
question cannot be rendered in the wrong language.

`redFlags` is a closed enum, not free text: `chest-pain`, `dyspnea`, `neuro-deficit`,
`severe-bleeding`, `anaphylaxis`, `suicidal-ideation`, `severe-abdominal-pain`, `infant-fever`,
`suspected-overdose`, `pregnancy-emergency`, `other-urgent`. Any other value — an unknown code, a free
string, an object, an attempted private value — rejects the whole turn (`invalid-red-flags`), so no
model-authored prose can reach the summary, the transcript flags, a notification or the print page.
Codes are stored; `clinical/consultation/i18n.mjs` renders the label in the consultation locale for
all eight locales (`redFlagLabels`, `redFlagLabel`). `buildSummary` also drops anything that is not a
known code, so a legacy free-text flag can never reappear in a stored summary.

A red flag ends the interview server-side: the model's next question is discarded, the stored and
returned assistant message is `CATALOG[locale].draft.redFlag`, `complete` is forced to true, and a
later turn on a consultation with stored flags returns the same fixed state without calling the
provider or storing the patient's message. The page renders that same catalog string from a local
lookup (never from the response body) inside a `role="alert"` region and disables input and send.

## Callback calendar (P4)

A window is a **callback slot, not an appointment**: the pharmacist calls during the 30 minutes and
the UI says an exact time is not promised. All eight catalogs carry that sentence
(`calendar.note`), and the patient copy never uses « conseil ».

- **Blocks.** `starts_at` is epoch milliseconds; `ends_at` is derived as `starts_at + 1800000` and is
  never stored. A start is accepted only when it is aligned to `:00`/`:30` in `America/Toronto`,
  checked against the real local clock (not an assumed UTC offset), so a 29-, 31- or 45-minute window
  is simply not expressible and returns `slot-invalid`. A window whose 30 minutes have already
  elapsed is refused with the same `slot-invalid`; a window still in progress stays legal, so the
  bound is the window's end, not its start. Staff create one window or a range of up to 16
  consecutive 30-minute steps in a single transaction; an existing window in the range refuses the
  whole range with `slot-exists`.
- **Double-booking guard.** `UNIQUE (pharmacy_id, starts_at)` restricted to rows whose state is not
  `cancelled`, plus `UNIQUE (consultation_id)` where `state = 'booked'`. Inside `BEGIN IMMEDIATE` the
  loser of a race gets the UNIQUE error or re-reads a taken window and receives `slot-taken`; it can
  never write a second booking. A withdrawn (`cancelled`) row is excluded from both indexes, so the
  same time can be offered again.
- **Hold-then-confirm.** A patient holds an open window for 10 minutes (`state = 'held'`,
  `hold_expires_at`), and only their own consultation can confirm it. Confirming re-checks the window
  and the consultation status inside the write transaction, then sets the block to `booked` and the
  consultation to `booked` in the same transaction. A second hold by the same patient releases the
  previous window, so one patient never blocks two windows. Expiry is judged on the row read *before*
  the lazy release, so a patient whose own hold lapsed is told `hold-expired`; a window someone else
  took is still `slot-taken`.
- **Lazy expiry.** Holds expire on read (every calendar read and every booking transaction releases
  `held` rows whose `hold_expires_at` has passed). There is no sweep timer:
  `shortcut: lazy hold expiry, upgrade to a scheduled sweep if hold churn ever matters`.
- **Status rules.** Only `submitted` becomes `booked`; a patient cancel returns the consultation to
  `submitted` (still waiting for a callback) and reopens the window; a `completed` or `cancelled`
  consultation cannot be held, confirmed, moved or cancelled. Every transition is checked inside the
  write transaction (the round-5 rule).
- **Move (staff).** One transaction releases the old window, assigns an open one and writes exactly
  one patient notification `booking-moved` carrying `{ from, to }`. No other consultation is touched.
  Moving onto the same window is a no-op with no notification.
- **Staff cancel.** Withdrawing an open or held window sets it `cancelled`. Cancelling a *booked*
  window also returns the consultation to `submitted` and writes one patient `booking-cancelled`
  notification, so a staff cancel never silently drops a patient's callback.
- **Notifications.** The existing `notifications` table, `audience = 'patient'`, kinds
  `booking-confirmed`, `booking-moved`, `booking-cancelled`; unread patient rows are counted by
  joining the consultation's account, and read state is cleared by the badge button. The staff badge
  counts and clears `audience = 'staff'` rows only, so a confirm adds one to each audience and a staff
  mark-read never clears the patient's own badge. A confirm writes
  one staff and one patient `booking-confirmed`; a move writes one patient row; a patient cancel
  writes a staff row; a staff cancel of a booking writes a patient row.
- **Delivery limit (owner-confirmed).** In-app badge plus `new Notification(...)` only while the page
  is open: no service worker, no VAPID keys, no push server. `Notification.requestPermission()` sits
  behind the « Activer les notifications » button, a denial or an unsupported browser silently falls
  back to the badge, and the copy states that the alert only appears while the page stays open. The
  pages poll every 20 seconds; the first poll after load only records the current state so an old row
  never raises a notification.
- **Cross-pharmacy / cross-patient.** Staff read, create, cancel and move are scoped by the pharmacy
  in the signed staff cookie; a block or consultation id from another pharmacy is `slot-not-found`
  (404) or `consultation-not-found` (404) and changes nothing. A patient list, hold and confirm are
  scoped by their own account and consultation; another account's consultation id is a not-found. A
  patient sees every live window of their pharmacy (taken ones disabled with their state as the
  explanation), never the pharmacy's other data.
- **Refusal codes.** `slot-invalid` (400, misaligned, out-of-range or already finished), `slot-exists`
  (409), `slot-taken` (409), `hold-expired` (409), `not-bookable` (409), `slot-not-found` (404),
  `consultation-not-found` (404), `pharmacy-unavailable` (404), `busy` (409, a SQLite write lock held by
  another connection: nothing was written and the request can be retried), plus the existing
  CSRF/origin/auth refusals. Bodies stay codes-only.

## Wiring

`clinical/collecte-server.mjs` now also opens a second SQLite connection to the same file and mounts
the consultation module on the same app/unit (`mountConsultation`). `/collecte/` handlers, cookies,
routes and headers are unchanged; the collecte test suite and a smoke test of the real entry point
confirm it. No new systemd unit or process is required. The 2026-11-16 slice adds one nginx location for
larger backup uploads and two environment values on the same unit; see the deployment section above.

## Verification

- **2026-11-16 deployed slice:** `npm test` **706/706** (new cases for the imported-account format and
  source scrypt parameters, username-to-pharmacy mapping and duplicate refusal, account-only
  idempotent import with an unchanged source and no patient-table content, HTTP login with imported
  hashes, encrypted backup round-trip, tamper/wrong-key/wrong-tenant/missing-confirmation refusals,
  backup HTTP auth/origin/CSRF/confirmation, the empty imported-tenant backup/preview/restore with patient-picker exclusion, and the follow-up queue); `npm run check` exit 0;
  `git diff --check` clean; `test/consultation-browser.mjs` **294 checks, 0 failed** (adds a Tokyo
  device creating a Montreal wall-time window); `test/browser-check.mjs` **failures: []**. Local
  screenshots at 1440/768/390/320 px, light and dark, and live login screenshots were inspected.
  Live HTTPS: `/`, `/patient.html`, `/professionnel.html`, `/consultation/staff`,
  `/consultation/api/status`, `/collecte/`, `/writer`, `/status` and `/health` all 200; the patient
  page has no `?lang=` links; wrong credentials 401, unauthenticated queue/backup 401, bad origin 403;
  served staff HTML/JS/CSS byte-match the scoped source. **Not verified:** an accepted login for an
  actual imported account (no authorized password was supplied; no guessing or brute force was
  attempted), and an authenticated live backup/restore. Those remain explicit verification limits,
  not readiness claims.
- **2026-11-15 corrective round:** `npm test` **670/670** (six new cases in the
  consultation files: all eight locale saves, idempotent replay, locale/payload conflicts,
  invalid/stale/foreign/immutable refusals, the in-flight turn race, the static-position parity, and
  the HTTP locale/print/definition routes, plus the per-case staff notification case; the rest of the
  delta in the same tree belongs to unrelated concurrent work); `npm run check` exit 0;
  `git diff --check` clean; `test/consultation-browser.mjs` **285
  checks, 0 failed** in Chromium at 1440/768/390/320 px (all eight locales at 320 px: entry, stage 1/2,
  review, print; guest print; save/offline/conflict/double-submit races; hostile-string escaping;
  grouped staff workspace and pharmacy isolation); `test/browser-check.mjs` **166 checks, 0 failed**.
  The consultation harness also proves the real public secondary link, the professional CTA target,
  two-draft isolation, staff locale separation and localized staff title, queue labels following the
  display language, both unsent staff fields, per-case draft restoration, a discarded late case/note
  response, one-case-only notification acknowledgement, the badge remaining for the second unread
  case, completion refreshing heading and note, blocked storage booting the staff page, and
  back-to-queue.
  Full-page 320 px screenshots (Greek and Traditional Chinese) and the 390 px queue were inspected in
  `/tmp/opencode/consultation-*.png`. Chromium-only; no iOS/Safari or real-hardware claim.
- Earlier baseline: `npm test`: **659/659** (73 consultation cases: 21 domain, 16 assistant, 17 HTTP, 12 calendar,
  7 privacy; the rest is the existing suite). The P4 slice adds 15 cases, 12 of them in the first
  round and 3 in fix round 1.
- `npm run check`: exit 0. `package.json` is a parent-owned dirty file with unrelated pending
  changes, so every changed JS file was also checked with `node --check` explicitly (all clean), and
  `git diff --check` reports no whitespace errors.
- P4-era browser harness: **99 checks, 0 failed** at 1440/390/320 px, including a staff grid built from the
  UI (`:15` refusal included), a keyboard-only hold (Tab from the print link into the slot list, then
  Enter) and a keyboard-only confirm, `aria-pressed` on the held slot, the hold countdown, the booked
  window in the case view, a staff move, the patient badge appearing and clearing, one native
  notification fired for a row that arrived while the page was open (stubbed `Notification`), the
  denied-permission fallback, and no overflow at any width.
- Concurrency probe (`/tmp/opencode/calendar-race-probe.mjs`, ported into
  `test/consultation-calendar.test.mjs`): two separate Node processes confirm the same held window on
  one SQLite file, starting at the same millisecond. Repeated runs print one `{"ok":true}` and one
  `{"ok":false,"code":"slot-taken"}`, `booked rows: 1`, `consultation status: booked` and exactly one
  staff and one patient `booking-confirmed` row; the winner varies between runs.
- Fix-round probe (`/tmp/opencode/p4-fix-probe.mjs`, ported into the two consultation test files):
  confirm after the 10-minute hold prints `{"ok":false,"code":"hold-expired"}` with the window back to
  `open` and the consultation still `submitted`; a start 10 days or 1 hour in the past prints
  `{"ok":false,"code":"slot-invalid"}` while the same start at 29 minutes past its opening still
  succeeds; one confirm leaves 3 unread rows of which the staff badge counts 2 (and 1 once the
  submission row is read), and a staff mark-read leaves the patient's row unread; with a second
  connection holding `BEGIN IMMEDIATE`, the confirm and the staff completion routes answer
  `409 {"ok":false,"code":"busy"}` and the block state, consultation status, notification count and
  note count are unchanged.
- Local smoke of `clinical/collecte-server.mjs` on a loopback port with a temporary DB: both
  `/collecte/api/status` and `/consultation/api/status` answer, `user_version` is 5, and the calendar
  tables and both partial indexes exist. No service was restarted or deployed.
- `PRAGMA user_version` is monotonic in both stores: each writes its version only when the current
  value is lower. A fresh database ends at 5, a v4 database written by the previous consultation
  slice is raised to 5 without rebuilding anything, re-opening collecte keeps 5, and a genuine v2
  database still migrates forward (3 then 5).
- French patient copy uses no « conseil »; `JSON.stringify(CATALOG.fr)` is asserted to be free of the
  word, and the calendar notes state the 30-minute window, the missing exact time and the open-tab
  limit in French and English.

## Deliberately deferred

- P5 live provider: key storage, spend cap, voice (`SpeechRecognition`), provider-backed
  conversations. The adapter (`createDeepSeekTransport`) and guardrails exist but are unused.
- P6 DKG/UAl export, opt-in interventions, curator/privacy gates.
- Push notifications: no service worker, no VAPID keys, no notification server (owner-confirmed scope
  for P4). Opening hours, recurrence rules and a month view for the grid are out of scope.
- P1 landing/routing pages (`/patient`, `/professionnel`, `/agent` on the site) are parent-owned.
- Real mailer, email verification, account deletion, MFA.
- Real-patient routing to a real pharmacy, real patient data, Loi 25 certification, clinical readiness.

## Ambiguities and choices

1. **“Same staff login as collecte, reuse it.”** The collecte cookie is `Path=/collecte`, so a browser
   does not send it to `/consultation/`. Rather than mount the pharmacist pages under `/collecte/`
   (which would break the “everything under `/consultation/`” requirement) or change the collecte
   cookie, the module issues a second staff cookie with the same accounts/hashes, a distinct purpose
   string and server-side revocation.
2. **`PRAGMA user_version`.** Both stores now only raise the version (`< 3` / `< 4`), so neither can
   downgrade the other. The collecte store gained this two-line guard without any DDL or behaviour
   change; the rest of collecte is untouched.
3. **Forgot-password.** With no mailer, the endpoint refuses without creating a token (nothing to
   leak). Token issue remains a service method for tests and a future mailer.
4. **Consent and the PDF.** There is no separate consent checkbox: submitting to a chosen pharmacy is
   the consent to share, and the print document always omits the private layer. A separate consent
   record is deferred to the real-use phase.
5. **Red flags are codes.** The provider may only return the documented code list; the server stores
   the code and renders the label, so red-flag prose is impossible by construction rather than
   filtered. No model runs in the static fallback, so no automated red-flag screening is invented,
   and the consultation layer keeps an explicit associated-symptoms field the pharmacist reads.
6. **Terminal state lives in `transcript_flags`.** The column already existed as JSON, so adding
   `complete`/`requestedHuman` needs no migration; the transcript stays an audit of what was said,
   not the source of truth for whether the interview is over.
7. **Summary content and the print split.** The model may only supply short neutral phrases for the
   transcript; the summary object is assembled by the server from the patient's consultation answers
   and always labelled unverified. The print/PDF is narrower still: patient-authored answers, fixed
   labels and red-flag labels only, with no assistant prose, because a PDF leaves the system and can
   be handed to a non-connected pharmacy. The authenticated pharmacist dashboard keeps the full case
   (consultation answers, transcript, notes and the summary codes). The booked callback window is
   included when one exists: it is a fixed label plus the patient's own booking time, not model text.
8. **Two cancels, one route each.** "Cancel" means different things to the two roles, so the routes
   differ: the patient cancels *their booking* (`POST /patient/consultations/:id/cancel` → window
   open again, consultation `submitted`), while staff cancel a *window*
   (`POST /staff/blocks/:id/cancel`). A staff cancel of a booked window cancels that booking too and
   notifies the patient, so no staff action can leave a patient with a booking that no longer exists.
   Withdrawing an open window keeps the row as `cancelled` (excluded from both partial indexes) rather
   than deleting it, so the audit trail survives and the slot can be offered again.
9. **Notification symmetry.** Confirm reaches both audiences (the pharmacist must know the window is
   taken, the patient gets a receipt). A move notifies only the affected patient. A patient cancel
   notifies staff; a staff cancel notifies the patient. The patient never gets a notification for an
   action they just took themselves.
10. **The grid shows taken windows.** Patients see every live window of their pharmacy, with booked or
    held ones disabled and labelled by state, so a disabled button always carries its reason. No other
    patient's consultation id, name or answer is exposed: the flag is a boolean `mine`.

## Known limitations

- Réclamacie identities are an imported **snapshot**, not SSO. The source's host-only
  `__Host-clinical_session` cookie and gateway-injected pharmacy id are not reused cross-site; there
  is no credential prompt for Réclamacie and no live session bridge. Each imported username is bound
  server-side to its verified pharmacy. A password change in Réclamacie requires re-running the
  import and restarting `aipharmagent-collecte.service`; the source has no disabled-account flag.
  An accountless guest can prepare and print but cannot deliver to a connected pharmacy: that needs
  an owned local account and a separate identity contract, not a cross-site cookie or iframe.
- The 2026-11-15 corrective round and the 2026-11-16 auth/settings/backup slice are **deployed**; the
  live staff page, public entries and `print-document.mjs` were shipped and smoke-checked. Acceptance
  of an actual imported password and an authenticated live backup/restore were not exercised because
  no authorized credential was supplied; no guessing or brute force was attempted.
- Six locales are machine drafts and still need qualified translation review; the patient free text is
  never auto-translated.
- Assistant unconfigured; transcripts use the static sequence and do not adapt to answers.
- No mailer, no email verification, no password-strength policy beyond length.
- Rate limiting is in-process (per instance) and resets on restart.
- Two SQLite connections per process to the same file (collecte + consultation); WAL and
  `busy_timeout` are set on both, and the concurrency tests still pass. A write lock that outlasts the
  5-second `busy_timeout` is answered `409 busy` with nothing written, so the caller retries; the
  assistant turn route keeps its generic 500 for that case.
- The staff cookie is stateless except for a revocation table; it has no idle timeout beyond 8 hours.
- Date matching recognises English, French, Spanish, Italian and Greek month names in the form
  `12 avril 1985`/`April 12, 1985`; other locale month spellings are covered only by numeric dates.
- The privacy scanner is deliberately conservative: a false positive rejects one provider turn and
  falls back to the static sequence, never losing the patient's message. Token matching means a
  common surname or city name present in the private layer can match unrelated text; privacy wins.
- The reviewer's independent formatting matrix (22 leak rows, 12 benign rows) is ported as a test.
- Red-flag labels for six locales are machine drafts like the rest of those catalogs; the codes
  themselves are language-independent.
- Translations for six locales are machine drafts and must be reviewed before real use (the new
  calendar strings included).
- No public real-pharmacy directory and no patient routing to a real tenant. Five imported staff tenants exist for dashboard access with `connected=0`; no DKG export and no audit-trail export. AI PharmAgent is a neutral multi-pharmacy platform: Familiprix Florence Le Inc. is the first owner-confirmed participating pharmacy, not a platform-wide identity. A neutral participating-pharmacy list with a map/distance view is **deferred**: it needs verified participation for each pharmacy plus a user-consent and location-privacy design, and is not implemented or authorized here.
- Calendar limits: holds expire only when a calendar read or a booking transaction touches them, so a
  crashed tab leaves a window blocked for up to 10 minutes by design. Notification delivery is
  page-open only, as decided; nothing reaches a closed tab. Pages poll every 20 seconds rather than
  opening a stream, so a badge can lag up to 20 seconds.
- The staff grid interprets its `datetime-local` value as Montreal wall time regardless of the
  device timezone (two-pass DST-safe conversion), and the server still validates `America/Toronto`.
  A Tokyo-timezone browser test creates a 10:00 Montreal window. There is no separate timezone
  selector; a device in a half-hour offset still enters Montreal wall time, so a selector would be an
  optional convenience, not a correctness fix.
- A completed consultation keeps its booked window in the grid (`booked` is the historical record of
  the window that was used); completion does not reopen the window.
- Blocks are never pruned. The dashboard filters by one Montreal day with previous/next/today and a
  date input; there is no month view or multi-day paging beyond that navigation. The service accepts
  explicit `from`/`to` bounds.

## Review corrections — 2026-11-16 (local, not deployed)

- Staff queue: the §Nouvelle ordonnance§ workflow lists the verified tenant's new-Rx drafts plus later states; ordinary patient drafts and other tenants are excluded. A created case survives leaving/reloading and can be reopened.
- Technician assistance and provenance: `POST /api/staff/consultations/:id/assist` is staff-session, tenant, revision and operation-idempotent, new-Rx only. Its operation contract binds case id, tenant, verified staff actor, base revision, the exact normalized public/private payload and the comment (`amendmentBinding`); a replay returns the stored result (resulting revision and creation time), never today's review or revision, and a reused operation id with different inputs is `operation-conflict`. The pre-first-assist state is captured atomically before the first staff mutation. `original_public_answers` is that baseline when assistance happened before submission (it may be empty and is labelled « Aucune réponse initiale du patient » / « Base avant assistance »), or the submitted patient answers when nobody assisted (`original_source='patient-submission'`). The exact payload the patient submitted is stored separately (`submitted_*`) and the case view returns `originalAnswers.{source,empty}` plus `submittedAnswers`; staff-authored text is never shown as patient testimony. Any amendment supersedes the current pharmacist review (history retained). Concurrent phone save/submit yields an explicit revision conflict; the technician editor mirrors the case revision unless it holds unsaved typed edits, so a patient's later answers are not silently re-saved as the technician draft.
- QR phone form: three stages (context, conditional details, review), identity optional and collapsed; a new-Rx submit does not require name or RAMQ. Conditional details are required only for a positive parent answer and are omitted when inactive.
- Suivi: calendar is the main pane with the follow-up list beside it; new-Rx/consultation never show the calendar; mobile active case replaces both with a Back control. The rendered placeholder and accessible name state exactly what the filter searches (reference, due date, priority), and the server matches the short case reference, child id, due date, priority code, the localized priority label in all eight catalogs, state and parent kind. Notes and patient answers are not searchable.
- Phone conflict recovery: a stale phone save or submit opens a focused conflict panel. The unsent local answers stay on the device and on screen, and the patient explicitly chooses « Charger la version de la pharmacie » (authorised `/api/invite/case` snapshot, local values replaced only by that click) or « Réappliquer mes modifications » (retained local answers saved on the current revision). Nothing is auto-resubmitted; a submitted, revoked or expired capability is stated and shows no recovery.
- Restore verification: before preview or any write, a decrypted v2 backup must recompute each amendment's exact binding and each current review's payload digest, with the reviewer mapped to `pharmacist` for the same tenant by the server's protected staff mapping. Forged roles/actors, altered answers, private layer or private provenance, laboratories, amendment actor/hash, unknown source enum or a recorded original without a declared source refuse `backup-invalid` with no mutation. Provenance is canonical: `patient-submission` requires the original to equal the submitted payload with no baseline, `pre-assist-baseline` requires the original to equal the baseline (both public and private layers); a current review additionally requires a declared source and submitted snapshot, and the review digest now covers the source and every original/baseline/submitted snapshot, so a coordinated original+snapshot rewrite that keeps the old digest is refused. The write side mirrors this: a legacy case without that evidence cannot be attested (`review-evidence-missing`), so no current review can turn the tenant's later backups into unrestorable files. Superseded reviews stay historical and are never promoted; a historical row whose actor is no longer a trusted pharmacist of the same tenant also refuses the restore, because the backup alone cannot establish that authority. v1 envelopes restore with no current verification; earlier v2 backups with missing, forged or inconsistent provenance fail closed.
- Private provenance is part of the case view and the staff panels: `originalAnswers.privateAnswers` and `submittedAnswers.privateAnswers` are mapped with the same null-versus-empty rule as the public half (a stored `{}` is an empty snapshot, `NULL` is no snapshot), values render escaped and labelled in the display language, the empty pre-assistance baseline shows « Aucune réponse initiale du patient » with no value, and the effective private field stays visibly distinct from both patient-evidence panels. Queue, patient, print and invitation payloads never carry these snapshots.
- The amendment comment is normalized and redacted once with the payload's private matchers *before* the operation hash, and the stored canonical comment is what the binding and the restore recompute, matching the patient-save path. A raw or modified stored comment/hash refuses the restore; a replay whose normalized input redacts to the same canonical comment returns only the stored revision and creation time, while a genuinely different comment under a reused operation id is `operation-conflict`. Earlier rows whose stored comment and pre-redaction hash disagree cannot be reconstructed safely and fail closed on restore.
- Notifications: granted permission is honoured without a second enable step; default permission is requested only inside the booking-confirmation gesture before awaits; denied/unsupported are stated without nagging; no closed-browser push or email delivery is claimed. Contact email is stored unverified with `emailDelivery:unconfigured`.
- Roles: only the protected staff file can assign `role: "pharmacist"` (exact value); any other value fails the file. Imported logins remain role-less until the owner sets it, and the UI shows attestation as unavailable rather than a failing button. The importer preserves a trusted role only for the same username and pharmacy. A role is not a licence check.
- Snapshot staging and containment: `connector/snapshot.mjs` stages the plaintext `VACUUM INTO` file in a private local directory and publishes only the encrypted envelope. The layout check (`assertSnapshotLayout`) runs from configuration and again in the snapshot entry point after the directories exist, computes real paths including symlinked ancestors, and refuses equal or nested overlap in either direction between the backup destination, the staging directory and the live database/data directory (a sibling with a shared name prefix is still allowed). It runs before any plaintext temp file. `VACUUM INTO ?` is a bound parameter, so a target path containing quotes, spaces, non-ASCII or SQL-looking text is a literal filename. A synthetic crash after `VACUUM` leaves plaintext only in local staging; the destination never sees SQLite/WAL/SHM. Windows reparse points/junctions and ACLs are not certified by these Linux tests.
- Verification of this corrective round: `npm test` **760/760**, `npm run check` exit 0, `git diff --check` clean, `node --check` on the touched modules; `test/consultation-browser.mjs` **387 checks, 0 failed** and `test/browser-check.mjs` **166 checks, 0 failed**. The browser journey asserts a pre-submit technician correction stays labelled as a non-patient baseline after the phone re-applies and submits, the conflict panel preserves the unsent phone values and both explicit choices, the exact review is invalidated, and the Suivi hint/label/filter agree in all eight languages. It also submits a synthetic patient phone, enters a different technician phone, and asserts the opened original/submitted panels show only the patient value with its localized label while the effective field keeps the technician value and the empty baseline panel exposes no private value. Screenshots `/tmp/opencode/consultation-conflict-390.png`, `consultation-origin-baseline-1440.png`, `consultation-provenance-1440.png` and `consultation-suivi-search-1440.png` were inspected along with the existing assist/follow-up/dark/mobile shots. The independent review probe `/tmp/opencode/review-probe.mjs` no longer reproduces the private-mapping or redacted-comment defects and gets `backup-invalid` for its forged-source restore (the expected rejection). Restore trust and snapshot containment are synthetic unit tests; no live backup/restore, Windows runtime or deployment was tested.

## Central custody, public intake and tracking — 2026-11-16 (local, not deployed)

- This section supersedes the earlier statements in this document that the staff queue carries no patient name or description, and that no accountless public submission exists.

- The public first-iteration journey no longer requires an account. `/intake.html` (served by the relay
  origin) looks up a verified pharmacy by telephone, asks the caller to confirm the exact pharmacy and
  opens the general consultation form. The browser encrypts every request to that pharmacy's published
  key; the central relay only forwards opaque envelopes. The protocol, trust model and honest limits
  are in [relay-architecture.md](relay-architecture.md).
- A new-Rx QR form still exists for in-person technician work; it is unchanged and still needs a
  pharmacy-controlled endpoint (or the relay) that is not provisioned here.
- Final submission commits the exact answers into the authoritative consultation database with
  `original_source='public-intake'` and creates exactly one queue case. A durable intake receipt
  (stable submission id + exact payload hash) reconciles a crash after the commit; it cannot create a
  second case, and an unconfirmed receipt is never cleaned up. The form capability is revoked only
  after that receipt is confirmed.
- The authenticated staff worklist now shows the patient's name and a bounded single-line description
  (`patientName`, `patientDescription`) in addition to state/time/kind/language. The patient-facing
  lists do not get those fields. Answers, notes, transcript and laboratories remain only in the
  authorized case view.
- Tracking is a separate read-only capability with its own expiry (explicit deployment setting, no
  default). It shows received/scheduled/completed/cancelled plus pharmacy contact and a confirmed
  callback window; never name, answers or internal ids. A confirmed window can be exported as a
  static `.ics` file or opened in Google Calendar (explicit external-service disclosure); the tracking
  link is included only on explicit opt-in and the file does not update on reschedule.
- Staff can list open/submitted public forms and explicitly extend (new capability, old one revoked),
  cancel, or reissue a tracking link from the local workspace (`/api/staff/intake/…`).
- Local analytics counts workflow events (submitted, booked, completed, follow-ups, cancellations,
  intake events) on exact local-day bounds; attendance/billing/payment are `not-recorded`, and time
  saved is not estimated. A versioned aggregate export exists behind an explicit authorization and
  small-cell suppression; nothing is published or displayed centrally.
- **Staff application is pharmacy-local** (replacement, 2026-11-17): the workspace is served at the
  pharmacy's own HTTPS origin through an encrypted outbound tunnel; TLS terminates on the pharmacy
  server, never on the relay/CDN. `/staff.html` centrally is a discovery/redirect page that publishes
  the pharmacy's `staffOrigin` and holds no password field, workspace script or session. Login is
  ordinary username + password verified on the pharmacy server (salted scrypt), with host-only
  `HttpOnly`/`SameSite=Strict` cookies (`Secure` on HTTPS), CSRF/origin checks, rate limits,
  tenant/role binding and 8-hour revocable sessions. A pharmacist can issue a single-use one-hour reset
  code for another account (or disable it); reset/disable invalidate existing sessions through a session
  epoch. Owner recovery is a local operator CLI procedure with a single-use hashed credential; there is
  no central reset endpoint and no email. Queue/case/notes, assistance with provenance, laboratories,
  pharmacist review, follow-ups, calendar, invitations, public-intake management, profile, reports and
  encrypted backup/restore run against the local database. The relay refuses every `staff.*` operation
  and the connector has no staff dispatcher. Public self-start keeps the approved directory-trust model
  (no manual code); the in-pharmacy QR page stays case-bound and form-only. See
  [local-staff-app.md](local-staff-app.md).
- Encrypted backup payload **version 3** adds the local staff authentication block (credential hashes,
  role, disabled state, session epoch, recovery hash). A malformed auth block refuses the whole restore
  before any write; an older backup without it leaves current local accounts untouched.
- **Pharmacy profile** is editable by a verified pharmacist (fax, timezone, weekly hours, closed days,
  directory publication) with validation; the fax is local and never sends automatically. The reviewed
  public identity (name, address, city, postal code, phone) is refused before the local commit and by the
  relay store, so it changes only through a fresh registration review and activation; the typed draft is
  kept and the error explains why. A deployment without a relay has a read-only profile.
- **Owner reporting**: staff settings show a local workflow report (submitted, booked, completed,
  follow-ups, cancellations, public forms; attendance/billing/payment are `not-recorded`) and can export
  an authorized versioned aggregate. `scripts/aggregate-report.mjs` merges exported batches, dedupes
  batch id + revision, applies superseding corrections, refuses mixed contracts/small cells and prints
  totals only. No public counter is displayed.
- Verification: see `docs/dev-memory.md` for the exact counts of the run after these changes. Windows
  service/ACL, TLS, push/email, database encryption at rest and independent (including cryptographic)
  review remain external gates.

## Wave 3 clinical-safety corrections (2026-11-18, local; not committed, not deployed)

These replace earlier behaviour that could produce a clinical number or a "human verified" claim from
unproven input. Each is a connected change in `calculators.mjs`, `service.mjs`, `store.mjs`,
`staff.js`/`staff.html`, `invite.js`, `site/intake.js` and their tests.

- **Age.** `calculateAge(dateOfBirth)` accepts an exact date of birth only. A RAMQ `YYMMDD` prefix has
  no century (1926 and 2026 share `26`), so it is never used to derive an age: with a RAMQ but no DOB
  the metric stays `null`, ClCr stays unavailable and the dossier states that an exact DOB is required.
  Cockcroft-Gault is refused without age, sex, actual weight, a dated creatinine and µmol/L units.
- **Framingham.** The transcribed 10-year CHD points table is labelled as unvalidated and is not
  emitted until the pharmacist explicitly acknowledges the model for that case. The result carries the
  model id, horizon, `verified:false` and its limitations. "HTA" or "hypertension" in the condition
  list is no longer read as treated hypertension: only the explicit treatment field counts, and
  leaving it unanswered keeps the risk unavailable instead of choosing a column.
- **AI-facing copy.** `Copier (codes structurés pour IA)` is a structural whitelist, not a redaction
  filter: only `kind`, `channel`, enum/numeric answer codes, analyte availability codes and vital kind
  codes are emitted. Names, free text, notes, attachments, dates and the pharmacy identity cannot
  appear, even when typed into an answer. The complete copy is labelled as the identifying local
  record for the pharmacy software. Nothing is transmitted anywhere by either action.
- **Attestation digest v2.** A pharmacist review now binds the exact answers, laboratories, vital
  signs, each document's content hash with its context, the clinical assessment and the evidence
  provenance. A restore recomputes the same digest; a changed or removed vital/document/meta refuses
  the whole restore. Pre-version-9 (v1) attestations stay in history with reason
  `legacy-digest-version` and are never treated as current again (including after a restore).
- **Staff-assisted submission.** When the patient cannot fill the QR form, an authenticated staff
  member submits with them through `POST /api/staff/consultations/:id/assisted-submit`: explicit
  patient consent (collection + record retention) is required, the actor and time are stored, the
  pre-entry baseline is kept, `original_source = staff-assisted-submission`, and no label presents the
  entry as patient speech. The operation is revision-bound and idempotent; the pharmacist still
  reviews and completes. Backups accept and re-verify that source.
- **Patient dossiers.** Grouping is an explicit staff-confirmed association between cases of one
  pharmacy, addressed by an opaque `p_<uuid>`. Matching name/DOB is only a search hint, never a merge;
  a RAMQ is never an entity id or URL segment; a cross-tenant association is refused.
- **Attachments and recovery.** A tenant's attachments are capped at 2 MiB total so an accepted file
  always fits the 4 MiB encrypted export; a further upload is refused with `document-storage-full`
  before storage. The deploy must also bound the proxy body for the document route (3 MiB) instead of
  inheriting the 64 KiB general limit.
- **Slot binding and races.** The chosen window remains part of the submission hash; the consent
  record is written once. Two independent processes submitting the same window produce exactly one
  booking and one honest waiting-list receipt (`booked:false, conflict:true`), and a replay returns the
  same real outcome, never a second booking or a fabricated confirmation.
