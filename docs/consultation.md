# AI PharmAgent — consultation patient module (P2 + P3 core)

Status: **uncommitted, undeployed, synthetic data only**. This is the first slice of
`.opencode/plans/ai-pharmagent-consultation.md` (P2 patient core + P3 pharmacist core). No calendar,
no DKG/UAl export, no live AI provider, no mailer, no real pharmacy. `/collecte/` is unchanged and
still served by the same process.

## What is in this slice

- Patient accounts in the same SQLite file as collecte, additive migration (`PRAGMA user_version` 4):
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
  transcript and notes. Completion requires a documented note; the follow-up flag is stored (no
  calendar yet).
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
  the answers are theirs and stay.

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

## Wiring

`clinical/collecte-server.mjs` now also opens a second SQLite connection to the same file and mounts
the consultation module on the same app/unit (`mountConsultation`). `/collecte/` handlers, cookies,
routes and headers are unchanged; the collecte test suite and a smoke test of the real entry point
confirm it. No new systemd unit, secret or nginx block is required for this slice. `deploy/` and the
nginx file were not modified.

## Verification

- `npm test`: **634/634** (58 new consultation cases: 21 domain, 16 assistant, 14 HTTP, 7 privacy;
  the rest is the existing suite).
- `npm run check`: exit 0. `package.json` is a parent-owned dirty file with unrelated pending
  changes, so the new files were also checked with `node --check` explicitly (all clean).
- Browser harness: **62 checks, 0 failed** at 1440/390/320 px: registration, keyboard tab order,
  autosave, assistant opening/next question, submit, print/PDF leak checks, mobile read-only view,
  login error, mail-unavailable message, locale switch, pharmacist badge/queue/case/note/completion
  gate, the red-flag banner (`role="alert"`, fixed catalog text, disabled input and send), a
  completed interview reloading with the finished notice and disabled controls, and no external
  requests or page errors.
- Local smoke of `clinical/collecte-server.mjs` on a loopback port with a temporary DB: both
  `/collecte/api/status` and `/consultation/api/status` answer, `user_version` is 4, and the
  consultation tables exist. No service was restarted or deployed.
- `PRAGMA user_version` is monotonic in both stores: each writes its version only when the current
  value is lower. Re-opening collecte after consultation keeps 4, and a genuine v2/v3 database is
  still migrated forward (3 then 4).
- French patient copy uses no « conseil »; the assistant note now says « L’assistant ne fournit aucun
  avis clinique. » and the other seven locales carry the equivalent "no clinical opinion" wording.

## Deliberately deferred

- P4 calendar: blocks, hold/confirm/move/cancel, patient notifications on a move.
- P5 live provider: key storage, spend cap, voice (`SpeechRecognition`), provider-backed
  conversations. The adapter (`createDeepSeekTransport`) and guardrails exist but are unused.
- P6 DKG/UAl export, opt-in interventions, curator/privacy gates.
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
   record is deferred to the calendar/real-use phase.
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
   (consultation answers, transcript, notes and the summary codes).

## Known limitations

- Assistant unconfigured; transcripts use the static sequence and do not adapt to answers.
- No mailer, no email verification, no password-strength policy beyond length.
- Rate limiting is in-process (per instance) and resets on restart.
- Two SQLite connections per process to the same file (collecte + consultation); WAL and
  `busy_timeout` are set on both, and the concurrency tests still pass.
- The staff cookie is stateless except for a revocation table; it has no idle timeout beyond 8 hours.
- Date matching recognises English, French, Spanish, Italian and Greek month names in the form
  `12 avril 1985`/`April 12, 1985`; other locale month spellings are covered only by numeric dates.
- The privacy scanner is deliberately conservative: a false positive rejects one provider turn and
  falls back to the static sequence, never losing the patient's message. Token matching means a
  common surname or city name present in the private layer can match unrelated text; privacy wins.
- The reviewer's independent formatting matrix (22 leak rows, 12 benign rows) is ported as a test.
- Red-flag labels for six locales are machine drafts like the rest of those catalogs; the codes
  themselves are language-independent.
- Translations for six locales are machine drafts and must be reviewed before real use.
- No real pharmacy directory, no calendar, no DKG export, no audit trail export.
