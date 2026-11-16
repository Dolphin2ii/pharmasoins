# AI PharmAgent — consultation patient module (P2 + P3 + P4 core)

Status: **P2/P3 committed and deployed; P4 (callback calendar) uncommitted, undeployed, synthetic
data only**. This is the second slice of `.opencode/plans/ai-pharmagent-consultation.md` (P4 shared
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
  the opening and required closing question for all eight locales from the file. `DEEPSEEK_API_KEY`
  is absent, so status is `assistant:"unconfigured"`, the static question sequence is used and no
  outbound request is attempted. Guardrails implemented and tested with a fake transport: strict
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

## Routes (all under `/consultation/`)

Pages: `/`, `/patient`, `/staff`, `/print/:id`, `/assets/*`, `/definition.js`, `/i18n.js`,
`/native-refusal`.
Patient API: `POST /api/accounts/register|login|logout|forgot|reset`, `GET /api/session`,
`GET /api/status`, `GET /api/pharmacies`, `GET|POST /api/consultations`,
`GET /api/consultations/:id`, `POST /api/consultations/:id/save|submit`,
`POST /api/consultations/:id/assistant/start|turn`.
Staff API: `POST /api/staff/login|logout`, `GET /api/staff/session|queue`,
`GET /api/staff/consultations/:id`, `POST /api/staff/consultations/:id/notes|complete`,
`GET /api/staff/notifications/count|notifications`, `POST /api/staff/notifications/read`.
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
confirm it. No new systemd unit, secret or nginx block is required for this slice. `deploy/` and the
nginx file were not modified.

## Verification

- `npm test`: **659/659** (73 consultation cases: 21 domain, 16 assistant, 17 HTTP, 12 calendar,
  7 privacy; the rest is the existing suite). The P4 slice adds 15 cases, 12 of them in the first
  round and 3 in fix round 1.
- `npm run check`: exit 0. `package.json` is a parent-owned dirty file with unrelated pending
  changes, so every changed JS file was also checked with `node --check` explicitly (all clean), and
  `git diff --check` reports no whitespace errors.
- Browser harness: **99 checks, 0 failed** at 1440/390/320 px, including a staff grid built from the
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
- Real pharmacists/pharmacies, real patient data, Loi 25 certification, clinical readiness.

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
- No real pharmacy directory, no DKG export, no audit trail export.
- Calendar limits: holds expire only when a calendar read or a booking transaction touches them, so a
  crashed tab leaves a window blocked for up to 10 minutes by design. Notification delivery is
  page-open only, as decided; nothing reaches a closed tab. Pages poll every 20 seconds rather than
  opening a stream, so a badge can lag up to 20 seconds.
- The staff grid takes a `datetime-local` value interpreted in the staff browser's timezone and then
  validated against `America/Toronto`; a browser outside a whole-hour North American timezone sees
  `slot-invalid` instead of a silently wrong window. The correct fix is an explicit timezone selector
  in the grid, deferred with the real pharmacy directory.
- A completed consultation keeps its booked window in the grid (`booked` is the historical record of
  the window that was used); completion does not reopen the window.
- Blocks are never pruned, and the grid has no paging or date filter in the UI; the service accepts
  `from`/`to` bounds but the dashboard asks for everything from the current window onward.
