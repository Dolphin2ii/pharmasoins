# AI PharmAgent collecte — synthetic testing slice

Updated: 2026-11-15 (review fixes R1–R7, deployment record). **Synthetic test module only.** Not clinical
validation, not Loi 25 certification, not a production patient service. Implementation is committed
locally (`599c5bc`, not pushed) and deployed for synthetic testing only — see the deployment record.

## Review findings fixed in R7

1. **Legacy submitted rows replay correctly after migration** (`clinical/collecte.mjs`)
   - Rows submitted before `submission_hash` existed migrate with a null hash. The replay path now
     derives the binding from the authoritative stored answers + narrative, never from the incoming
     request: exact replay (including reordered answer keys) stays idempotent, while an altered
     narrative or answer against a legacy row is still `submission-conflict`. A null hash does not
     become "any payload is idempotent".
   - Regression builds an R5-shaped database (submitted row, binding column dropped), reopens it so
     the additive migration re-adds the column, and asserts exact/reordered replay, altered-narrative
     and altered-answer refusal, unchanged stored payload, and the same behaviour after a second
     reopen. Fresh-schema behaviour is unchanged.
2. **Recovery installs the definition before unlocking or rendering** (`clinical/public/patient.js`)
   - Every `/pad/form` read that can be the first successful read (check state, retry, confirm,
     `already-submitted`, save reconcile) installs the returned definition and rebuilds the question
     controls from the preserved answers, re-applying the frozen state while read-only.
   - Regressions: after a failed boot with no controls, recovery through **Check state** rebuilds the
     questionnaire, keeps the checked answers and typed narrative, and unlocks the draft; recovery
     through **Retry** renders both the narrative and the question answers in the completion summary
     (without the definition the summary would list only the narrative).

## Review findings fixed in R6

1. **Failed boot keeps a recoverable snapshot** (`clinical/public/patient.js`)
   - `failSession()` (which clears the bound snapshot) is now reached only for a confirmed
     `session-unavailable`/expired session or a boot with no usable session at all. A network or
     unhandled `/pad/form` failure at boot restores the bound snapshot read-only, keeps retry/check
     available, and does not claim expiry.
   - Regression: unresolved submission → reload while `/form` fails → the typed text, snapshot id and
     retry/check affordances survive read-only → online reload restores it for editing → retry stores
     exactly that text and the summary equals the stored form. A confirmed `session-unavailable`
     (session ended server-side) still clears the snapshot and hides the affordances.
2. **Delayed reconciliation cannot undo a retry** (`clinical/public/patient.js`)
   - Submit, retry and check each take a monotonic operation token (`beginSubmitOp`). Every
     continuation checks it after its await before mutating: `reconcileSubmit`,
     `handleAlreadySubmitted` and the confirmed-success render. A stale check therefore cannot
     reopen the pending panel, rewrite the snapshot, or replace the completion panel.
   - Regressions: a check held open, then a successful retry, then the check fails → exactly one
     panel, snapshot still cleared, stored submission unchanged; double-click retry issues one
     request and keeps the captured submission id; the retry-while-submitting path is serialized by
     the existing `submitting` guard.
3. **Submission idempotency is payload-bound** (`clinical/collecte.mjs`, `clinical/collecte-store.mjs`,
   `clinical/collecte-http.mjs`, `clinical/public/patient.js`)
   - The stored submission keeps a SHA-256 binding of the normalized answers + narrative
     (`submission_hash`, additive migration). A repeated submission id replays only the exact
     payload; different text or answers is refused with `submission-conflict` (HTTP 409), and a
     different id remains `already-submitted`.
   - After any confirmed success the client renders the stored form (`/pad/form`), not the request
     payload; if the stored snapshot cannot be read back it stays explicitly read-only with
     retry/check rather than showing unverified text.
   - Regressions: exact replay (including reordered answer keys) is idempotent; same id + altered
     narrative and same id + altered answer are `submission-conflict`; persisted hash still binds
     after a database reopen; a later session submits normally; the browser summary equals the
     stored snapshot while the tampered pending record is cleared.

## Review findings fixed in R5

1. **Pending submission bound to its originating session** (`clinical/public/patient.js`, `staff.js`)
   - The snapshot stores the opaque session token it was captured under. Retry/reconcile only use a
     snapshot whose token equals the current session; anything else is discarded, so one patient's
     captured answers can never be replayed into another session (new link, same-tab navigation,
     emulated copied tab).
   - `usablePending()` is the only reader. The snapshot is cleared on session replacement,
     `session-unavailable`/expiry, `endSession`, a confirmed submission, a successful draft save, and
     acknowledged staff logout (the key list previously missed `collecte:pending-submit`).
   - A `sessionEpoch` is checked after every await in save/reconcile/submit/retry/end/mismatch so a
     stale response cannot repaint or mutate a replaced session.
   - Regressions: exact exploit (unresolved Alpha → same-tab Beta navigation with failed
     reconciliation → Beta shows only its own draft, no pending panel, nothing committed);
     copied-tab payload injection; logout removes the pending key.
2. **Reload keeps the bound local text** (`clinical/public/patient.js`)
   - Boot restores the bound snapshot into the form *before* reconciling, so a submit issued before
     the autosave persisted cannot be replaced by the older server draft. A known-uncommitted
     reconciliation keeps the snapshot until the text is persisted by a save or a confirmed submit;
     an unknown/unavailable outcome keeps it read-only; the authoritative submitted snapshot is
     always displayed separately from the local text.
   - Regression: type → submit before autosave → abort request + failed reconcile → reload → text
     retained and bound → retry persists exactly that text; the committed path already shows the
     server snapshot.
3. **Exact env directory** (`deploy/collecte-rollback.mjs`)
   - The env directory — removed as a whole — is enumerated during initial validation and again
     before execution: only `env` and the deployment marker may exist. Any extra entry, subdirectory
     or symlink refuses with `env-extra-content` / `env-symlink` / `env-special-file` before any
     mutation. Fixture asserts zero command callbacks and untouched files when an extra env file
     appears between validation and execution.
4. **Store initialization ordering** (`clinical/collecte-store.mjs`)
   - `busy_timeout` is set before the WAL transition, which is retried a bounded number of times
     only for locked/busy errors; every other error is rethrown. Error masking and unbounded retry
     are avoided.
   - New repeated test: 6 worker threads open the same file simultaneously and write in one
     transaction, 4 rounds per run (24 opens). An independent probe reproduced the old order failing
     8/36 opens with `database is locked` and the new order failing 0/36.

## Review findings fixed in R4

1. **Ambiguous submit outcome, never a false unlock or false success** (`clinical/public/patient.js`)
   - The submit captures one immutable snapshot (answers, narrative, base revision) and persists it
     with a stable submission id. The form is frozen for the whole request.
   - A lost response is reconciled before any edit: a submitted server form shows exactly what the
     server stored; a still-draft form at the captured revision is a *known uncommitted* failure and
     only then unlocks the draft (and reschedules the save); a newer draft revision goes to the
     explicit conflict choice.
   - A failed reconciliation stays in an explicit read-only pending state with only **Retry
     submission** and **Check state**, both using the same submission id, so a retry is idempotent.
   - Every `already-submitted` path (save, submit, conflict reload) now fetches and displays the
     immutable server snapshot. If the local draft differs, the local text is shown separately with
     the server-snapshot note instead of being silently discarded.
   - Regressions: committed submit with a lost ack keeps every control locked and shows the stored
     snapshot; failed reconcile stays read-only with retry/reconcile; a reload after a lost ack
     resolves to the committed snapshot; an unknown outcome after a never-delivered submit retries
     to exactly the captured snapshot; a save refused as already-submitted shows the server snapshot
     and keeps the newer local text visible; the previous frozen-form and aborted-submit regressions
     still pass.
2. **Runtime copy has no symlinks** (`docs`, `deploy/collecte-rollback.mjs`)
   - Staging now removes `node_modules/.bin` (the only symlink, `node-which`; the service never uses
     an executable shortcut), so the read-only runtime tree contains only regular files and
     directories. The manifest generator refuses any symlink or special file.
   - A fixture stages a copy of the real `node_modules` plus the real clinical runtime and shows the
     unmodified guard refuses the `.bin` symlink and accepts the tree once it is removed.
3. **Rollback removes only verified owned entries** (`deploy/collecte-rollback.mjs`)
   - The guard walks the runtime tree and refuses any symlink, special file, extra file or unlisted
     directory before mutation. It checks expected basenames, disjoint targets, and that every
     ancestor component is a real directory, and rejects manifest entries that are absolute,
     contain `..`, or name the marker.
   - The plan lists exact files and exact directories (deepest first): the unit file, the env file,
     both markers, every verified runtime file, then only now-empty directories. No recursive delete
     over an unverified tree.
   - Execution re-validates the whole plan immediately before acting and runs `systemctl`/`docker`
     with a fixed environment so inherited variables cannot override the commands.
   - Fixture tests cover an extra file added after the manifest (refused, files untouched), a runtime
     symlink, a symlinked parent, traversal/absolute manifest entries, overlapping targets, invalid
     basenames, the executable dry-run/refusal path and ambiguous backups. No real rollback ran.

## Review findings fixed in R3

1. **Auth transition serialization:** login, boot-session and logout run through a single
   `authBusy` transaction with an epoch guard; duplicate/overlapping auth attempts are refused,
   controls are locked, and login confirms the cookie kept by the browser before showing the
   workspace. Delayed boot-session and overlapping login/logout regressions cover the reproduced
   late-Set-Cookie scenario without claiming fetch cancellation.
2. **Annotation draft binding:** changing the selected session clears the annotation draft; an
   annotation ack only clears the exact submitted draft, and a delayed ack from another session
   cannot clear or replace the current session's newer draft.
3. **Save lifecycle state machine:** `saving` remains true through reconciliation; revision is
   monotonic; edits during an in-flight save queue one follow-up save. Submit is blocked while a
   save/retry/conflict is unresolved. Delayed old-snapshot, newer-edit and conflict regressions.
4. **Immutable submit snapshot:** all patient form fields, language selector, mismatch controls and
   conflict actions are disabled and `aria-busy` is set before the submit request. The submitted
   snapshot ignores scripted/late edits. Controls are restored only when reconciliation proves the
   snapshot did not commit (see R4.1).
5. **Executable rollback guard:** `deploy/collecte-rollback.mjs` requires explicit valid UUID and
   backup dir, verifies markers, runtime file hashes, unit/env/state ownership and hashes, original
   and deployed nginx hashes, refuses ambiguity/missing/mismatched identities, and refuses to
   overwrite intervening nginx edits. Fixture tests run the guard logic; no real rollback executed.

## Review findings fixed in R2

1. **Selected-session/action binding:** opening a session clears the previous detail and actions
   immediately. Annotation/end actions require a loaded detail whose id equals `selectedSession`;
   delayed/reordered/failed reads and late action responses cannot target another session.
2. **Save-operation binding:** the operation ledger persists a canonical hash of normalized
   answers + narrative + original revision. Exact replay succeeds only for the current operation;
   differing payload/revision is `operation-conflict`; replaying an older operation after a later
   one is `operation-already-used`, never a false persistence acknowledgement.
3. **Pre-commit retry:** a save aborted before delivery reconciles to the unchanged server revision
   and retries the exact operation with bounded exponential backoff (max 5), preserving newer local
   edits. Submit cancels a pending retry and is serialized with in-flight saves.
4. **Acknowledged logout:** server logout requires a valid staff session and CSRF, persists the
   `sid` as revoked, and only then clears the cookie. The browser keeps the workspace visible on
   failure, shows an explicit retry message, and clears patient/invitation sessionStorage only after
   a confirmed logout. Regressions cover aborted logout, reload, delayed success and a late session
   read after logout.

## Review findings fixed in R1

1. **Native form leakage:** every form now has `method="post"` and
   `action="/collecte/native-refusal"`. The fallback route accepts POST only, discards the body
   unparsed, never echoes it, never redirects and returns a static "JavaScript required" page. A
   browser with JavaScript disabled or a failed `staff.js` module cannot put the username/password
   into the URL or history. Regressions cover both cases.
2. **Service isolation:** the unit runs as a new unprivileged `aipharmagent-collecte` user from a
   read-only `/opt/aipharmagent-collecte` runtime, with `ProtectHome=true`,
   `ProtectSystem=strict`, an empty capability set, and only `/var/lib/aipharmagent-collecte`
   writable. It reads a collecte-only env file (staff hash + independent session secret), never
   the project `.env`, MCP owner/reader tokens, DKG/model credentials or repository. The session
   key is derived only from `AIPHARM_COLLECTE_SESSION_SECRET`; the owner-token derivation is gone.
3. **Profile-switch mixing:** the staff browser invalidates a context epoch on every lookup,
   success, failure, logout and profile change. A late lookup/session/annotation/end response is
   ignored; dependent session detail, annotation form, invitation list, QR display link and old
   token display are cleared before the new request. Regressions delay lookups, session reads,
   annotations and end-session writes while switching profiles.
4. **Lost-save overwrite:** save now carries an operation id. A retried operation is idempotent;
   a lost response is reconciled without replacing newer local edits. A real revision conflict
   shows an explicit panel ("reload server answers" or "keep my answers") and blocks submit; it
   never auto-reloads destructively. Regressions cover a committed save with an aborted response,
   a newer edit, a stale revision, explicit keep/reload and submit during an in-flight save.
5. **No-RAMQ create race:** lookup and creation are one `BEGIN IMMEDIATE` transaction per service
   call. Two worker threads with separate SQLite connections resolve the same name+DOB and the
   same RAMQ simultaneously; exactly one creates and the other sees an explicit candidate/match.
   `SQLITE_BUSY` is returned as a typed busy refusal rather than an unhandled error.

## What exists

| Path | Purpose |
|---|---|
| `clinical/identity.mjs` | Shared RAMQ/name/DOB rules extracted from the reviewed invitation slice; no new identifier scheme. |
| `clinical/invitation.mjs` | Existing reviewed in-memory invitation domain; now imports the shared identity helpers. Behaviour and tests unchanged. |
| `clinical/collecte.mjs` | Persistent synthetic domain: serialized patient resolution, invitations, one-time redemption, resumable session, operation-id save, submit, annotations, mismatch reports, QR binding. |
| `clinical/collecte-store.mjs` | Isolated SQLite store, `BEGIN IMMEDIATE`, conditional state/revision updates, additive `last_save_id` migration, `VACUUM INTO` backup. |
| `clinical/collecte-schema.mjs` | Versioned `collecte-test-v1` questions/codes and validation; branch `treatments=change`. |
| `clinical/i18n.mjs` | FR/EN authored staff text; FR/EN/VI/ES/EL/IT/zh-Hans/zh-Hant patient text, including conflict controls. Non-FR/EN is `draft-machine-unreviewed`. |
| `clinical/qr.mjs` | Offline QR encoder, byte mode, version 10-M; no external QR service. |
| `clinical/collecte-http.mjs` | `/collecte` Express app: verified staff login, signed cookie, CSRF/origin, rate bounds, 64 KiB body cap, CSP, native POST refusal, static pages, pad POST API. |
| `clinical/collecte-server.mjs` | Separate test service entrypoint (default `172.18.0.1:27134`, isolated test DB, independent session secret). |
| `clinical/public/*` | Staff workspace, restricted QR display, patient form, native refusal page; fictional-data banner on all surfaces. |
| `test/collecte.test.mjs` | Domain, persistence, backup, two-tenant, operation binding/idempotency, concurrency, QR KAT (19 tests). |
| `test/collecte-http.test.mjs` | Auth/CSRF/origin/tenant/body/method/header/pad/native-fallback/logout-revocation boundary (11 tests). |
| `test/collecte-concurrency.test.mjs` + `test/helpers/collecte-resolve-worker.mjs` | Two real worker threads/sqlite connections racing name+DOB and RAMQ resolution (2 tests). |
| `test/collecte-browser.mjs` | Playwright end-to-end, local QR decode, auth/submit-state-machine/session-binding/payload-idempotency/recovery/no-JS/profile/conflict regressions (199 checks, not part of `npm test`). |
| `deploy/collecte-rollback.mjs` + `test/collecte-rollback.test.mjs` | Explicit-ID rollback guard, runtime+env tree/symlink/extra-content/ownership/hash/nginx-intervention refusals, re-validation before execution; fixture tests (11 tests) including a real dependency-tree staging copy. |
| `test/helpers/collecte-open-worker.mjs` | Simultaneous store-open plus transaction worker used by the repeated contention test. |
| `deploy/aipharmagent-collecte.service` | New dedicated-user unit; does not replace or restart the evidence MCP. |
| `deploy/nginx-collecte.conf` | Targeted aipharmagent.com nginx locations; no global proxy/security change. |

## Behaviour and safeguards

- **Tenant:** each staff account is mapped to one pharmacy in server configuration. A body/query
  tenant hint is ignored. Tests use two accounts/two pharmacies and prove cross-tenant reads,
  revocations and annotations are refused.
- **Staff auth:** server-side scrypt verification of `AIPHARM_COLLECTE_STAFF_HASH` (deployment may
  copy the existing owner hash into the collecte-only env; no new shared password is invented).
  Signed HttpOnly/Secure/SameSite=Strict cookie scoped to `/collecte`, 8 h expiry; CSRF header on
  cookie writes; exact HTTPS origin check; per-client rate bounds; 401/403/404/409/413 codes only.
  No staff credential, token, body or patient value is logged.
- **Invitation:** one patient/one pharmacy, 256-bit opaque token, SHA-256 at rest, 15 min default
  (60 min max), revoke/regenerate, one atomic redemption, 2 h resumable session (12 h max).
  GET/scanner paths are 405; only the explicit POST redeems. Expiry is effective on every read and
  save. A second redemption gets the same generic refusal.
- **Pad/display:** `/collecte/display?invitation=<opaque uuid>` requires the staff cookie. The raw
  token stays only in the authenticated staff tab's `sessionStorage` and is returned once at issue.
  The display shows pharmacy test name, instructions, QR and manual link — **no name, DOB, RAMQ,
  patient id or clinical content**. No remote pairing is offered or claimed. Revoked/expired/
  redeemed invitations clear the QR and link.
- **Patient page:** `/collecte/p#<token>` reads the opaque fragment, redeems once by POST, clears
  the fragment, and keeps the session secret in `sessionStorage` so refresh resumes. The session
  view contains only id, expiry and pharmacy name. Language switching maps stable codes; answers do
  not change with the language. Draft translations are labelled unreviewed.
- **Form:** revision-bound draft save with operation-id idempotency; explicit conflict
  reconciliation; payload-bound idempotent submit by submission id (altered reuse is
  `submission-conflict`, including legacy rows with no stored binding); submitted answers
  immutable; annotations
  separate. Unknown/refused/unanswered are distinct; a branch answer is dropped when its condition
  no longer applies. Narrative is retained as original text; no translation provider is called.
- **Truthful status:** `/collecte/api/status` reports `clinicalReady:false`, no real patient data,
  isolated test DB, backup mechanism tested but not scheduled, messaging unavailable, translation
  provider none/draft, no graph patient writes, Loi 25 not certified.
- **Graph:** this module imports no graph, writer, curator, inbox or Réclamacie code and refuses any
  patient-content export by construction (no such path exists here).

## Verification performed

- `npm test`: **574/574**. The new collecte files contain 47 cases (22 domain/persistence/QR,
  11 HTTP, 3 real worker-thread concurrency, 11 rollback fixtures); the rest is the existing suite.
- `npm run check`: exit 0. New files also pass `node --check` individually (package.json was not
  edited because it already carries unrelated uncommitted work).
- Browser harness: **199 checks, 0 failed** at 1440/390/320 px, command below. It includes the
  existing end-to-end flow plus no-JS login, failed-module login, profile-switch/late-response
  isolation, same-profile two-session action binding, annotation/end-session targeting, QR-link
  replacement, conflict keep/reload, lost-save response, pre-delivery retry, submit-during-save,
  aborted/delayed/confirmed logout, delayed boot auth, overlapping login/logout, annotation draft
  binding, delayed old save snapshot, immutable submit, submit-failure restore, lost-ack committed
  submit, failed reconciliation with retry/reconcile, reload resolution, already-submitted
  server-snapshot, cross-session pending binding, copied-tab, reload text-retention, failed-boot
  retention, confirmed-expiry clearing, delayed-check/retry interleaving, double-click retry,
  tampered-payload replay, legacy-row replay and check/retry questionnaire-recovery regressions.
- Real concurrency: two worker threads with separate SQLite connections race no-RAMQ creation and
  same-RAMQ creation; exactly one patient row and the expected candidate/match result.
- QR KAT: matrices match `qrcode@1.5.4` in byte mode for three fixed inputs; jsQR decodes the
  rendered matrix to the exact invitation URL. No token was sent to an external QR service.
- Manual smoke earlier on `127.0.0.1:27999` (login → resolve → issue → QR → redeem → save → submit →
  staff detail/state); rerun after the review fixes on the loopback test fixture.

```bash
PLAYWRIGHT_CORE=/root/.openclaw/workspace/node_modules/playwright-core/index.mjs \
JSQR_MODULE=/tmp/qr-oracle/node_modules/jsqr \
CHROME_PATH=/root/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome \
node test/collecte-browser.mjs
```

## Review manifest (new/changed files)

New: `clinical/identity.mjs`, `clinical/qr.mjs`, `clinical/collecte-schema.mjs`,
`clinical/i18n.mjs`, `clinical/collecte-store.mjs`, `clinical/collecte.mjs`,
`clinical/collecte-http.mjs`, `clinical/collecte-server.mjs`,
`clinical/public/collecte.css`, `clinical/public/collecte-client.js`,
`clinical/public/staff.html`, `clinical/public/staff.js`, `clinical/public/display.html`,
`clinical/public/display.js`, `clinical/public/patient.html`, `clinical/public/patient.js`,
`clinical/public/native-refusal.html`,
`test/collecte.test.mjs`, `test/collecte-http.test.mjs`, `test/collecte-concurrency.test.mjs`,
`test/helpers/collecte-resolve-worker.mjs`, `test/helpers/collecte-open-worker.mjs`,
`test/collecte-browser.mjs`, `test/collecte-rollback.test.mjs`,
`deploy/aipharmagent-collecte.service`, `deploy/collecte-rollback.mjs`, `deploy/nginx-collecte.conf`, this file.

Changed: `clinical/invitation.mjs` (identity helpers extracted to `identity.mjs`; exports kept for
compatibility; all 23 existing invitation tests pass unchanged).

Uncommitted docs: `docs/dev-memory.md` and `docs/features.md` carry pre-existing unrelated
Hermes/privacy changes. This slice's handoff lives in this new file so the reviewed commit does not
fold that work in. A one-line pointer may be added to dev-memory without staging the rest.

## Deployment (only after independent review and parent follow-up)

The service no longer runs from `/root/aipharmagent-cg`, no longer loads the project `.env`, and no
longer derives its key from the MCP owner token. The runtime is a copied, read-only artifact tree;
the env file contains only the staff hash and an independent session secret.

1. Preflight the exact reviewed tree: `npm test`, `npm run check`, `node --check` new files,
   browser harness, `systemd-analyze verify deploy/aipharmagent-collecte.service`.
2. **First-install-only preflight** — refuse on any unexpected existing target or identity:
   ```bash
   set -e
   for p in /opt/aipharmagent-collecte /etc/aipharmagent-collecte \
            /var/lib/aipharmagent-collecte /etc/systemd/system/aipharmagent-collecte.service; do
     test ! -e "$p" || { echo "refuse: $p already exists"; exit 1; }
   done
   ! getent passwd aipharmagent-collecte >/dev/null || { echo "refuse: service user exists"; exit 1; }
   ! systemctl is-active --quiet aipharmagent-collecte.service || { echo "refuse: service active"; exit 1; }
   DEPLOY_ID=$(cat /proc/sys/kernel/random/uuid)
   BK=/root/.config/aipharmagent/collecte-$(date -u +%Y%m%dT%H%M%SZ)
   install -d -m700 "$BK"
   cp -a /root/npm/data/nginx/proxy_host/6.conf "$BK/6.conf.original"
   cp -a deploy clinical/public "$BK/"
   printf '%s\n' "$DEPLOY_ID" > "$BK/deployment-id"
   ```
   If any preflight item exists, stop and hand it to the owner; do not adopt, overwrite or delete
   it. This is not a migration path.
3. Create the dedicated identity, read-only runtime and deployment markers:
   ```bash
   useradd --system --no-create-home --home-dir /nonexistent \
     --shell /usr/sbin/nologin aipharmagent-collecte
   install -d -m755 -o root -g root /opt/aipharmagent-collecte
   install -d -m755 -o root -g root /opt/aipharmagent-collecte/clinical
   cp -a clinical/identity.mjs clinical/qr.mjs clinical/collecte-schema.mjs \
     clinical/i18n.mjs clinical/collecte-store.mjs clinical/collecte.mjs \
     clinical/collecte-http.mjs clinical/collecte-server.mjs \
     /opt/aipharmagent-collecte/clinical/
   cp -a clinical/public /opt/aipharmagent-collecte/clinical/
   cp -a node_modules /opt/aipharmagent-collecte/node_modules
   # .bin holds executable symlinks the service never uses. Removing them keeps the runtime
   # tree symlink-free, which the rollback guard requires (it refuses any symlink).
   rm -rf /opt/aipharmagent-collecte/node_modules/.bin
   chmod -R a+rX,go-w /opt/aipharmagent-collecte
   printf '%s\n' "$DEPLOY_ID" > /opt/aipharmagent-collecte/.collecte-deployment-id
   ```
4. Build the collecte-only env without printing either value. This copies the existing owner
   password hash into the dedicated env and generates a fresh independent session secret:
   ```bash
   install -d -m750 -o root -g aipharmagent-collecte /etc/aipharmagent-collecte
   node - <<'EOF'
   const fs = require('node:fs');
   const crypto = require('node:crypto');
   const source = fs.readFileSync('/root/aipharmagent-cg/.env', 'utf8');
   const hash = (source.match(/^AIPHARM_WRITER_PASSWORD_HASH=(.*)$/m) || [])[1];
   if (!hash) throw new Error('owner hash missing');
   fs.writeFileSync('/etc/aipharmagent-collecte/env',
     `AIPHARM_COLLECTE_STAFF_HASH=${hash}\nAIPHARM_COLLECTE_SESSION_SECRET=${crypto.randomBytes(32).toString('base64url')}\n`,
     { mode: 0o600 });
   EOF
   chown root:aipharmagent-collecte /etc/aipharmagent-collecte/env
   chmod 640 /etc/aipharmagent-collecte/env
   printf '%s\n' "$DEPLOY_ID" > /etc/aipharmagent-collecte/.collecte-deployment-id
   ```
   No DKG, reader, owner, graph, model or operator token is copied. If a separate staff hash is
   preferred later, generate it with the same scrypt convention and replace only that line.
5. Install and start:
   ```bash
   install -m644 deploy/aipharmagent-collecte.service /etc/systemd/system/
   systemd-analyze verify /etc/systemd/system/aipharmagent-collecte.service
   systemctl daemon-reload
   systemctl enable --now aipharmagent-collecte.service
   printf '%s\n' "$DEPLOY_ID" > /var/lib/aipharmagent-collecte/.collecte-deployment-id
   ```
6. Verify isolation and loopback only:
   ```bash
   systemctl show -p User -p Group -p MainPID aipharmagent-collecte.service
   curl -sS http://172.18.0.1:27134/collecte/api/status
   stat -c '%a %U:%G %n' /var/lib/aipharmagent-collecte /var/lib/aipharmagent-collecte/*
   systemctl show -p MainPID aipharmagent-mcp.service
   ```
   The DB/WAL should be `0600 aipharmagent-collecte:aipharmagent-collecte`; the MCP PID must not
   change. A direct read of `/root/aipharmagent-cg/.env` by the service user should fail.
7. Insert `deploy/nginx-collecte.conf` into the existing aipharmagent.com server block (targeted
   locations only), `docker exec npm-app-1 nginx -t`, then `docker exec npm-app-1 nginx -s reload`.
   Save the exact deployed config and write the rollback manifest:
   ```bash
   cp -a /root/npm/data/nginx/proxy_host/6.conf "$BK/6.conf.deployed"
   BK="$BK" DEPLOY_ID="$DEPLOY_ID" node - <<'EOF'
   const fs = require('node:fs');
   const path = require('node:path');
   const crypto = require('node:crypto');
   const { execSync } = require('node:child_process');
   const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
   const runtime = '/opt/aipharmagent-collecte';
   const runtimeFiles = {};
   const walk = (base = '') => {
     for (const entry of fs.readdirSync(path.join(runtime, base), { withFileTypes: true })) {
       const relative = base ? path.join(base, entry.name) : entry.name;
       if (relative === '.collecte-deployment-id') continue;
       // The guard only accepts regular files and real directories: refuse anything else here.
       if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) {
         throw new Error(`unexpected runtime entry: ${relative}`);
       }
       if (entry.isDirectory()) { walk(relative); continue; }
       runtimeFiles[relative] = hash(path.join(runtime, relative));
     }
   };
   walk();
   const manifest = {
     deploymentId: process.env.DEPLOY_ID,
     serviceUser: 'aipharmagent-collecte',
     serviceUid: Number(execSync('id -u aipharmagent-collecte').toString().trim()),
     serviceGid: Number(execSync('id -g aipharmagent-collecte').toString().trim()),
     unitSha256: hash('/etc/systemd/system/aipharmagent-collecte.service'),
     envSha256: hash('/etc/aipharmagent-collecte/env'),
     nginxOriginalSha256: hash(`${process.env.BK}/6.conf.original`),
     nginxDeployedSha256: hash(`${process.env.BK}/6.conf.deployed`),
     runtimeFiles,
   };
   fs.writeFileSync(`${process.env.BK}/manifest.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
   EOF
   ```
8. HTTPS smoke: `/collecte/`, `/collecte/p`, `/collecte/api/status` (clinicalReady false),
   unauthenticated `/collecte/api/session` 401, pad GET 405, native fallback POST without query,
   and unchanged `/`, `/writer`, `/status`, `/health`. Confirm no Réclamacie host/config was touched.

No production mutation happens before parent approval. The deployment ID marker is the only
authorization rollback uses to remove a path.

## Rollback

Use the executable guard, not a wildcard or blanket nginx restore:
```bash
# Explicit deployment id and explicit backup directory. No glob, no empty id.
node deploy/collecte-rollback.mjs \
  --backup-dir /root/.config/aipharmagent/collecte-<UTC> \
  --deployment-id "$(cat /root/.config/aipharmagent/collecte-<UTC>/deployment-id)" \
  --execute
```
Before mutating anything, the helper validates: a non-empty RFC 4122 deployment id; exactly one
matching backup identity (or refuses an ambiguous `--backup-root`); expected basenames and disjoint
targets; every ancestor component is a real directory (no symlinked parent can escape the root);
deployment markers in runtime/env/state; unit file hash/ownership/mode; env file
hash/ownership/mode; state ownership/mode; the runtime tree contains exactly the manifest's regular
files plus the marker (any symlink, special file, extra file or unlisted directory refuses with
`runtime-symlink`, `runtime-special-file` or `runtime-extra-content`); every listed hash; and that
the current nginx config byte-matches the deployed copy. If the current nginx config has intervening
edits it refuses with `nginx-intervening-edits-preserved` and touches nothing. The original nginx
backup hash is verified before it is used.

After validation it stops/disables the service, restores the original nginx config, runs
`nginx -t` and reload (putting the verified deployed config back if `nginx -t` fails), then removes
only the exact validated files and now-empty directories, and preserves
`/var/lib/aipharmagent-collecte`. It never runs a recursive delete over an unverified tree, uses a
fixed environment for `systemctl`/`docker`, re-validates the whole plan immediately before
executing, and does not delete the service user. A dry run is the default; `--execute` is required.

Fixture tests (`test/collecte-rollback.test.mjs`) cover valid plans, empty/missing/invalid/mismatched
ids, missing markers, changed runtime/env/unit content, ownership/mode drift, an extra file added
after the manifest, an extra/symlinked env entry with zero execution callbacks, a runtime symlink and
a symlinked parent, path traversal/escaping manifest entries, overlapping targets, invalid target
basenames, ambiguous backups, and refusal to overwrite intervening nginx edits. One fixture stages a copy of the real `node_modules` and the real clinical
runtime: it passes only after `node_modules/.bin` (the only symlink, `node-which`) is removed.

## Deployment record — 2026-11-15 (synthetic testing)

Deployed after independent approval of fingerprint
`56aa107f1381f8ca1e61326521df9c2b0b1a6d57b6ad6b4a036b057e2c5175e7` (29-file reviewed scope),
committed locally as `599c5bc`. Not pushed.

| Item | Value |
| --- | --- |
| Deployment id | `ecf043e8-5400-4481-986f-399eb3298e77` |
| Backup dir | `/root/.config/aipharmagent/collecte-20261115T220939Z` |
| Runtime | `/opt/aipharmagent-collecte` (`root`, read-only, symlink-free, 3671 manifest files) |
| State | `/var/lib/aipharmagent-collecte/collecte-test.sqlite` (`0600 aipharmagent-collecte`) |
| Env | `/etc/aipharmagent-collecte/env` (`0640 root:aipharmagent-collecte`, staff hash + independent secret) |
| Unit | `aipharmagent-collecte.service`, UID/GID 995/982, `ProtectSystem=strict`, no capabilities |
| nginx | `proxy_host/6.conf` additive `location /collecte/` block; original and deployed copies + hashes in the backup dir |

Verified after deploy: service active and unprivileged; `api/status` 200 with `clinicalReady:false`,
`realPatientData:false`, `graph.patientWrites:false`; unauthenticated `api/session` 401; pad GET 405;
`/collecte` → `/collecte/` → 200; native fallback POST 200 without query leakage; bad login 401 and
cross-origin login 403; static asset 200; `../` traversal 404/400. The service user cannot read the
project `.env` or write the runtime. `aipharmagent-mcp` MainPID unchanged (996444), timers running,
`/`, `/writer`, `/status`, `/health`, `/mcp` (401 without token) unchanged, and reclamacie.com
(vaccination) 200.

Rollback guard accepted the real deployment in dry run (exit 0, exact file plan, state preserved).
Nothing was rolled back.

Observed nits, not fixed here: the `$hsts_header` map keys on `$scheme`, which is `http` behind the
Cloudflare tunnel, so HSTS is omitted site-wide (pre-existing, not introduced here); the collecte
location emits a duplicate `Cache-Control`/`Referrer-Policy` because the app also sets them; the bare
`/collecte` 308 resolves through the origin scheme to `http://`, which the edge upgrades.

## Deployment record — 2026-11-15 (consultation slice, in-place extension; **superseded by the deployed 2026-11-16 auth/settings/backup record in consultation.md**)

Extended the existing deployment **in place** (same unit, same service user, same env, same SQLite
file, same deployment id). Local commit `4bb38b961962035486c9bdc4c8a4d35c30e19d49`, approved and
reviewed; not pushed. **The module remains synthetic-only and the assistant remains unconfigured**
(`assistant:"unconfigured"`, no `DEEPSEEK_API_KEY`, no outbound request). No new unit, user, secret or
env key was added, and no MCP, curator, ingest, check, timer or Réclamacie component was touched.

| Item | Value |
| --- | --- |
| Deployment id (reused, same three markers) | `ecf043e8-5400-4481-986f-399eb3298e77` |
| Backup dir (mode 700) | `/root/.config/aipharmagent/collecte-20261116T004537Z` |
| Backup contents | `deployment-id`, `6.conf.original` (byte-identical `cp -a` from the previous backup), `6.conf.before` (live pre-change), `6.conf.deployed`, `runtime-before/` (`cp -a` of `/opt/aipharmagent-collecte`), `collecte-test.sqlite` + `-wal` + `-shm`, `manifest.json` (0600), `rollback-dry-run.json`, `SHA256SUMS` (0600, 3681 files) |
| Runtime | `/opt/aipharmagent-collecte`, `root:root`, files 644, dirs 755, still symlink-free, `node_modules` untouched |
| Manifest | regenerated with the documented generator, same deployment id; **3685 runtime files** (was 3671; +14 = the new module) |
| Unit / env hashes | `unitSha256 0c8bc81e49773eba866bd1f0d5103bfaa9cf17c8049d9be68e4a691f33b3d9b5`, `envSha256 c7f4b496f7096c9cd046155c4d6ff236abb0cad597a542c2b68fc8149692b65b` (unchanged) |
| nginx | `proxy_host/6.conf`: `6.conf.before` `6b1ccf2b866f9d8a9cbc50e7b9becfebb54e7c5849d047af7f12ef8f7b3ce38e` → `6.conf.deployed` `0934515972b4ae3b368e84f8be7b38bbc69c07d291745254fabc581c25a7cfe4` (`6.conf.original` still `06818b397502464042180ce45e1e15bfba2cf1acfe8307e07329db3d912d9074`) |

Installed runtime files (verified `sha256sum` equal to the repo files; nothing else copied):

```
5133def049d0bfd7965863d9016eb4863e06bf692828deaab904cdd5b16167fb  clinical/collecte-server.mjs
47c5e4662eb235f1f46fab1081dc23e73a9c9f837587561c8417b86bbb1671f9  clinical/collecte-store.mjs
e5896526f6e3769be50ca7931969b234f7b82434dad72b7a09942b7919c42ad2  clinical/consultation/assistant-instructions.md
b2f86537bd199c99a0b284d43ce9f5b48e5c8916518c93096e3a949263172d6d  clinical/consultation/assistant.mjs
1457eeb39532bb9aa9156426007642b84cec2d4f45e8a709fef5b3c6fcfbd757  clinical/consultation/http.mjs
3d8541a747b109c2ed89d4c4fb9474c6f4f59623e9e3f2178263627d7b708f4d  clinical/consultation/i18n.mjs
1f48113e3c82bdb3255bfe0fec98c5fb4d36a94dac13ad282ed962051c6d0709  clinical/consultation/privacy.mjs
31b3b64ec7e02fc87e9d0907c007425a522c23f341cd8cf0fd661fbe255b8937  clinical/consultation/schema.mjs
9548753c3ab27fe7f37f9497e4197e67e49bc8ae4cff3eeb6751a5ac41d52be4  clinical/consultation/service.mjs
892834d03ed3e643dc90fe6e85a83fc19e833b5adb142da83d9921a05b2437f7  clinical/consultation/store.mjs
5c3d5f959c7b3be594760781848bdbd23a474fc291aab1de5ceb5ffa4d67752b  clinical/public/consultation/consultation.css
49d505f55fc17674ad0f9a5494f0ac52f5a53fbeb5ad8055cebdd11de580f1d0  clinical/public/consultation/native-refusal.html
3e3515fcdb3aa583e7996f11887cb323d74ee167964b6f585336c485a62086ef  clinical/public/consultation/patient.html
586c8cb5a14b2983b9b9f92c4e65335c870dda511462b83171d926feedc02192  clinical/public/consultation/patient.js
11bd8753f020106bd60b7b5b864e30bbd2d49070d6ea4d8da3636bf599960639  clinical/public/consultation/staff.html
dc898553fdfc1651e9b5a24030051ca08e2c25eb24e667b60da30074bfc1b892  clinical/public/consultation/staff.js
```

`clinical/collecte-store.mjs` differs from the previously deployed copy in one hunk only: the
`user_version` write is now conditional, so the collecte store can no longer downgrade 4 to 3.

Webroot `/root/npm/data/aipharmagent.com` (644 `root:root`, only these eight written; `patient-demo.*`
and `llms.txt` untouched): `index.html b95e7ca571c80e03b0a5bc1b3678eda2a276ef6c9a0919c21e490bd7f1a267e4`,
`patient.html 1377d3a5ba6943d5c04c6c4bcb10da817141e8373c697cea8870a743a3fb69d2`,
`professionnel.html 31571e69cfb3a9370701590d07133e2aab60292b2b5931b2cd634aff2f1ca55e`,
`agent.html 8aad671a04b3662ed99e77f22f3416c69d5e63218a3a553f4af02e444e99fac1`,
`styles.css b1b5ee55fcd6189c2f9e287fb8a1d6d727c44f13642486337ec326b75bf00599`,
`site.js a42d189b91f11697d47400f5a9a2733f2aa1f67f0dcb8009d8d0753d36209ffd`,
`comment.html 301e1284b4e08a09f5cfa8d9d01154df1374937d9c1db44f766b5fb84cd7632a`,
`writer.html 91c1e9bcd0b50c41d66e58de2c14258edeb83a177a36b59498201887015484c2`.

### nginx change (surgical, `proxy_host/6.conf`)

Added after the existing `location /collecte/ { … }` block, same header/blank-line style:

```nginx
  # AI PharmAgent consultation synthetic module (targeted locations only)
  location = /consultation {
    return 308 /consultation/;
  }
  location /consultation/ {
    client_max_body_size 64k;
    proxy_pass http://172.18.0.1:27134;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
    proxy_buffering off;
    add_header Strict-Transport-Security $hsts_header always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Cache-Control "no-store" always;
  }
```

One line changed in `location / { … }`: `try_files $uri $uri/ =404;` →
`try_files $uri $uri.html $uri/ =404;`. Nothing else in the file changed. `docker exec npm-app-1
nginx -t` passed before and after the reload.

### Migration and restart

`user_version` **3 → 4** (the service migrated on boot; no hand-written DB write). All eight collecte
tables still exist and every row count is unchanged (all `0` before and after);
10 consultation/reference tables added: `consultations`, `consultation_messages`,
`consultation_notes`, `consultation_save_operations`, `consultation_staff_revocations`,
`notifications`, `patient_accounts`, `patient_reset_tokens`, `patient_sessions`, `pharmacies`
(3 seeded fictional pharmacies).

Restart: `MainPID` `534758` → `885154`, `active`/`running`, `NRestarts=0`, journal shows the normal
start line plus only the known `node:sqlite` ExperimentalWarning — no error. Nothing else restarted:
`aipharmagent-mcp` `MainPID` `996444` unchanged (before and after), the three `aipharmagent-*` timers
unchanged, `/mcp` still `401` without a token.

### Smoke

Loopback `http://172.18.0.1:27134` (before nginx): `/consultation/` 200, `/consultation/api/status`
200 with `"assistant":"unconfigured"`, `/collecte/` 200, `/collecte/api/status` 200 with no
`assistant` key.

HTTPS (`https://aipharmagent.com`), status and body sha256:

| URL | Status | Body sha256 |
| --- | --- | --- |
| `/` | 200 | `b95e7ca571c80e03b0a5bc1b3678eda2a276ef6c9a0919c21e490bd7f1a267e4` |
| `/patient`, `/patient.html` | 200 | `1377d3a5ba6943d5c04c6c4bcb10da817141e8373c697cea8870a743a3fb69d2` |
| `/professionnel` | 200 | `31571e69cfb3a9370701590d07133e2aab60292b2b5931b2cd634aff2f1ca55e` |
| `/agent` | 200 | `8aad671a04b3662ed99e77f22f3416c69d5e63218a3a553f4af02e444e99fac1` |
| `/comment`, `/comment.html` | 200 | `301e1284b4e08a09f5cfa8d9d01154df1374937d9c1db44f766b5fb84cd7632a` |
| `/writer` | 200 | `91c1e9bcd0b50c41d66e58de2c14258edeb83a177a36b59498201887015484c2` |
| `/status` | 200 | `d91ca8cbbfd4013bf13b34b653169057728c891718e622130ecb2ed199a5dcf8` |
| `/health` | 200 | `2b013236d27ca680dde6725d7fc98975520ad66e40bdffd768349b5dbf407aaa` |
| `/llms.txt` | 200 | `11ceb98ffbdf7e6a6351a1dc0090e08e05bb7a9b21d0167f47930bb2720e3925` |
| `/consultation` | 308 → `/consultation/` | — |
| `/consultation/` | 200 | `3e3515fcdb3aa583e7996f11887cb323d74ee167964b6f585336c485a62086ef` |
| `/consultation/api/status` | 200 | `0e2f963a311cc4b4931ac933e4dc2e80eb45afb470c82ac2a9ca4275c1b1c93f` |
| `/consultation/api/session` (unauth) | 401 | `{"ok":false,"code":"unauthenticated"}` |
| `/consultation/api/consultations` (unauth) | 401 | `{"ok":false,"code":"unauthenticated"}` |
| `/collecte/` | 200 | `29cbbd53d8c643de44ca04f30c0c8207fd4571d6be74d932bd6990f9969c01d2` |
| `/collecte/api/status` | 200 | `dfa98bf60bc08b7cba6e0ba86237ee87bb9d1e76b63d9c31be7a3777c63c1d11` |
| `/collecte/api/session` (unauth) | 401 | `{"ok":false,"code":"unauthenticated"}` |
| POST `/collecte/native-refusal` (no query) | 200 | static "JavaScript requis" page, no echo/redirect |
| GET `/collecte/native-refusal` | 405 | — |

The authored home now carries the three audience links `/patient.html`, `/professionnel.html`,
`/agent.html` and no longer contains `status-message`, `count-documents` or `pipeline-stages`. The
same body hashes are returned by the `.html` and extensionless forms, so `/patient`, `/professionnel`,
`/agent`, `/comment` and their `.html` variants serve identical bytes.

### Rollback dry run

`node deploy/collecte-rollback.mjs --deployment-id ecf043e8-… --backup-dir <new dir>` exits **0** and
prints a full plan (verbatim copy in `<backup>/rollback-dry-run.json`):

```json
{
  "deploymentId": "ecf043e8-5400-4481-986f-399eb3298e77",
  "service": "aipharmagent-collecte.service",
  "restoreNginx": {
    "from": "/root/.config/aipharmagent/collecte-20261116T004537Z/6.conf.original",
    "to": "/root/npm/data/nginx/proxy_host/6.conf",
    "deployedCopy": "/root/.config/aipharmagent/collecte-20261116T004537Z/6.conf.deployed"
  },
  "removeFiles": [ … 3689 entries: unit, env, 2 markers, 3685 runtime files … ],
  "removeDirs": [ … 568 entries, deepest first … ],
  "preserve": [ "/var/lib/aipharmagent-collecte" ]
}
```

Nothing was rolled back. The previous backup dir was left untouched.

Observed nits, not fixed here (unchanged in kind): `$hsts_header` still keys on `$scheme`, which is
`http` behind the Cloudflare tunnel, so HSTS is omitted site-wide (pre-existing); the `/consultation/`
location repeats the server-level headers because it defines its own, and the app also sets
`Cache-Control`/`Referrer-Policy`, so those arrive twice; bare `/consultation` 308s to `http://`
through the origin scheme and the edge upgrades it; one `/comment` request failed with a transient
connection reset and three immediate retries returned 200.

Recorded honestly: the read-only `node:sqlite` probe of the *backup copy* rewrote that copy's
`collecte-test.sqlite-shm` WAL index (scratch file only). `collecte-test.sqlite`
(`f1c1d714b195aa1795c50ed2db1795613d868a07340cbf0b1a563384fdfebdcf`) and
`collecte-test.sqlite-wal` (`edfaf216b7937180fd49650f94abc819acb891c86295ee16a9f875fe4a7cfff4`) still
match the pre-probe ledger; `SHA256SUMS` was regenerated for the current backup contents.

## Deployment record — 2026-11-15 (callback calendar P4, in-place extension)

Extended the existing deployment **in place** (same unit, same service user/UID/GID 995/982, same env,
same SQLite file, same deployment id). Source: local commit `44869cd` (P4 plus the F1–F5 review fixes),
HEAD at deploy `8eb3101`; both approved and reviewed, **not pushed**. Only nine runtime files were
replaced — no new file, no unit/env/secret change, no nginx or webroot change. **The module remains
synthetic-only and the assistant remains unconfigured** (`assistant:"unconfigured"`, no provider key, no
outbound request). No MCP, curator, ingest, check, timer or Réclamacie component was touched.

| Item | Value |
| --- | --- |
| Deployment id (reused, same three markers) | `ecf043e8-5400-4481-986f-399eb3298e77` |
| Backup dir (mode 700) | `/root/.config/aipharmagent/collecte-20261116T013052Z` |
| Backup contents | `deployment-id`, `6.conf.original` (byte-identical `cp -a`; still `06818b39…`), `6.conf.before` (`0934515…`, live pre-change), `6.conf.deployed` (`0934515…`, live post-change), `runtime-before/` (`cp -a` of `/opt/aipharmagent-collecte`), `collecte-test.sqlite` + `-wal` + `-shm`, `manifest.json` (0600), `rollback-dry-run.json` (0600), `SHA256SUMS` (0600, 3695 entries) |
| Runtime | `/opt/aipharmagent-collecte`, `root:root`, files 644, dirs 755, still symlink-free (`find -type l` empty), `node_modules` untouched |
| Manifest | regenerated with the documented generator (step 7 verbatim), same deployment id; **3685 runtime files, unchanged** (nine replacements, no additions) |
| Unit / env hashes | `unitSha256 0c8bc81e49773eba866bd1f0d5103bfaa9cf17c8049d9be68e4a691f33b3d9b5`, `envSha256 c7f4b496f7096c9cd046155c4d6ff236abb0cad597a542c2b68fc8149692b65b` (unchanged) |
| nginx | not touched: live `proxy_host/6.conf` still `0934515972b4ae3b368e84f8be7b38bbc69c07d291745254fabc581c25a7cfe4`; no `nginx -t`, no reload |
| Webroot | not touched this round |

Installed runtime files (verified `sha256sum` equal to the repo files after `install -m644 -o root -g root`;
nothing else copied):

```
30da1097a59888ed4a1f0fdc24fc68d48986ecfac9523aada5d9636d53888ff6  clinical/consultation/store.mjs
93152a0c8899d9cf4fcc23fd4eb3995edd134bfe1db169aeb73e3350396dbde4  clinical/consultation/service.mjs
ef25b14874dbc80d498c4d28e9ee61d0683b16302f178ed540cb7ec4cb4c8889  clinical/consultation/http.mjs
aa316fe26006e87bb9b4dc4c67fc3ef1b0ea7c09010227932501a295094f99d3  clinical/consultation/i18n.mjs
2b251bcb5f53dd9421f9455ba0bfd692bd5f9b0391b452466041e8b7d92219fa  clinical/public/consultation/consultation.css
ee82c43df37c6df16ad05f329c8f0128863e358946b4a9ead780e1f394a51049  clinical/public/consultation/patient.html
7f08b28c3bbb9a7a0fd07dc0082d5ba10922ba838866778873423078530c0a74  clinical/public/consultation/patient.js
fa13e96fb0a891b4cd70ba133ea02fd19fd3df6fb78b8ddfa6a600ea7c09e1b2  clinical/public/consultation/staff.html
fccfda867bea89e6a8c67a4bc4cfa0846b5876c3cda45a9c7cab342085fec24f  clinical/public/consultation/staff.js
```

### Migration and restart

`user_version` **4 → 5** (the service migrated on boot; no hand-written DB write; every observation below
was made on a scratch copy, never against the live file). All 18 pre-existing tables still exist and every
row count is unchanged — all `0` except `pharmacies` `3 → 3` — and `calendar_blocks` was added at `0` rows.
Indexes added: `calendar_blocks_slot`, `calendar_blocks_booking`, `calendar_blocks_grid`. No index dropped.

Restart: `MainPID` `885154` → `1021006`, `active`/`running`, `NRestarts=0`, `ExecMainStatus=0`. Journal for
the restart window holds only the stop/start lines, the known `node:sqlite` ExperimentalWarning and the
normal start line (`aipharmagent collecte test service 172.18.0.1:27134 pharmacy
pharmacie-test-synthetique`) — no error. Listener re-bound on `172.18.0.1:27134`. Nothing else restarted:
`aipharmagent-mcp` `MainPID` `996444` unchanged, the three `aipharmagent-*` timers unchanged (32 timer
lines before and after), `/mcp` still `401` with the identical body.

### Smoke

Loopback `http://172.18.0.1:27134`:

| URL | Status | Body |
| --- | --- | --- |
| `/consultation/` | 200 | patient page, calendar panel present |
| `/consultation/api/status` | 200 | `"assistant":"unconfigured"` |
| `/collecte/` | 200 | — |
| `/collecte/api/status` | 200 | no `assistant` key |
| `/consultation/api/calendar/patient/blocks?consultationId=x` (unauth) | 401 | `{"ok":false,"code":"unauthenticated"}` |
| `/consultation/api/calendar/staff/blocks` (unauth) | 401 | `{"ok":false,"code":"unauthenticated"}` |
| `/consultation/api/calendar/patient/notifications` (unauth) | 401 | `{"ok":false,"code":"unauthenticated"}` |

HTTPS (`https://aipharmagent.com`), status and body sha256:

| URL | Status | Body sha256 |
| --- | --- | --- |
| `/consultation/`, `/consultation/patient` | 200 | `ee82c43df37c6df16ad05f329c8f0128863e358946b4a9ead780e1f394a51049` |
| `/consultation/staff` | 200 | `fa13e96fb0a891b4cd70ba133ea02fd19fd3df6fb78b8ddfa6a600ea7c09e1b2` |
| `/consultation/assets/consultation.css` | 200 | `2b251bcb5f53dd9421f9455ba0bfd692bd5f9b0391b452466041e8b7d92219fa` |
| `/consultation/assets/patient.js` | 200 | `7f08b28c3bbb9a7a0fd07dc0082d5ba10922ba838866778873423078530c0a74` |
| `/consultation/assets/staff.js` | 200 | `fccfda867bea89e6a8c67a4bc4cfa0846b5876c3cda45a9c7cab342085fec24f` |
| `/consultation/api/status` | 200 | `0e2f963a311cc4b4931ac933e4dc2e80eb45afb470c82ac2a9ca4275c1b1c93f` (`"assistant":"unconfigured"`) |
| `/consultation/api/calendar/patient/blocks?consultationId=x` (unauth) | 401 | `32b1e7505f3802c46e7c69ad273383e5e3632d79c4fb4d8030d7cb6495832f22` |
| `/consultation/api/calendar/staff/blocks` (unauth) | 401 | same codes-only body |
| `/consultation/api/calendar/patient/notifications` (unauth) | 401 | same codes-only body |
| `/` | 200 | `b95e7ca571c80e03b0a5bc1b3678eda2a276ef6c9a0919c21e490bd7f1a267e4` |
| `/patient` | 200 | `1377d3a5ba6943d5c04c6c4bcb10da817141e8373c697cea8870a743a3fb69d2` |
| `/collecte/` | 200 | `29cbbd53d8c643de44ca04f30c0c8207fd4571d6be74d932bd6990f9969c01d2` |
| `/collecte/api/status` | 200 | `dfa98bf60bc08b7cba6e0ba86237ee87bb9d1e76b63d9c31be7a3777c63c1d11` (no `assistant`) |
| `/mcp` (no token) | 401 | `a413afde16a65f32c7fd9cfd91d62db9b1590ef5abc8a6c2c857870000f4bba4` (identical before/after) |

The served `patient.js` contains the `/api/calendar/patient/blocks`, `/api/calendar/patient/notifications`
calls, `Notification.requestPermission()` and `new Notification(...)`; `staff.js` contains the
`/api/calendar/staff/blocks` grid calls. The `/consultation/` pages now serve the calendar.

### Rollback dry run

`node deploy/collecte-rollback.mjs --deployment-id ecf043e8-… --backup-dir <new dir>` exits **0** with
empty stderr and prints a full plan (verbatim copy in `<backup>/rollback-dry-run.json`):

```json
{
  "deploymentId": "ecf043e8-5400-4481-986f-399eb3298e77",
  "service": "aipharmagent-collecte.service",
  "restoreNginx": {
    "from": "/root/.config/aipharmagent/collecte-20261116T013052Z/6.conf.original",
    "to": "/root/npm/data/nginx/proxy_host/6.conf",
    "deployedCopy": "/root/.config/aipharmagent/collecte-20261116T013052Z/6.conf.deployed"
  },
  "removeFiles": [ … 3689 entries: unit, env, 2 markers, 3685 runtime files … ],
  "removeDirs": [ … 568 entries, deepest first … ],
  "preserve": [ "/var/lib/aipharmagent-collecte" ]
}
```

Nothing was rolled back. The previous backup dir `/root/.config/aipharmagent/collecte-20261116T004537Z`
was left untouched.

Recorded honestly: reading the pre/post DB state used scratch copies under `/tmp/opencode`, so neither the
live file nor the backup copy was opened by the probe. The live `collecte-test.sqlite` hash therefore
changed only through the service's own migration and WAL checkpoint during restart (main file
`ec95127c…` → `c540e3b7…`, `-wal`/`-shm` rewritten) — expected, not an outside write. Container/common
nits from the previous records are unchanged.

## Not established

- No Cloudflare edge behavior beyond the smoke above, real phone camera scan, or real tablet hardware test.
- No scheduled backup/restore drill for the test DB; only the `VACUUM INTO` mechanism is proven.
- No translation review; non-FR/EN text is explicitly an unreviewed draft.
- No SMS/email provider, no real patient data, no clinical validation, no Loi 25/P-39.1 compliance.
- `node:sqlite` is a Node experimental feature and logs an ExperimentalWarning; no fallback store
  is implemented. The schema now has `PRAGMA user_version = 2` and an additive `last_save_id`
  migration for the local test DB, but no general migration runner.
- Individual clinician identity, audit retention and key custody remain owner/privacy decisions.
  The dedicated service identity and env reduce secret exposure but do not constitute a privacy
  or security certification.
- The persistent service mirrors the reviewed in-memory patient-resolution rules instead of sharing
  one resolver. Both paths are tested, but a future refactor should extract a single resolver to
  prevent drift.
- The save-operation ledger and revoked-staff-session table are not pruned. That is bounded by test
  usage here, but a production retention/cleanup policy is not designed.
- The runtime copy includes the project `node_modules`; it contains code only, not the project
  `.env`, data, graph credentials or model credentials. A future minimal production dependency
  install is preferable.
