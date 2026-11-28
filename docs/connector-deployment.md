# Pharmacy connector deployment (Windows server)

Status: reference implementation and tested Linux behaviour. Windows service installation, ACLs,
reparse-point/junction behaviour, a physical backup/restore drill and an external-network test remain
**unverified on a real host**. Nothing here certifies Windows hardening.

## Prerequisites

- A Windows Server (or a supported always-on host) in the pharmacy, with a supported Node.js runtime
  (the project currently runs on Node 22) and a local disk.
- A dedicated service account. It owns the data directory and reads the protected staff file; it has no
  interactive logon and no share exposing the database.
- **No inbound port and no pharmacy-hosted public website.** The connector only makes outbound HTTPS
  requests to the relay.
- The SQLite files must live on a local volume. Do not place them on SMB shares, redirected folders,
  OneDrive/Dropbox/Google Drive/SharePoint or any sync folder. The configuration refuses well-known
  network/sync markers, but an undetected junction or provider remains a documented uncertainty.

## Layout

```
C:\ProgramData\aipharmagent\
  consultation.sqlite        authoritative clinical database (0600-equivalent ACL)
  intake.sqlite              transient public forms + durable submission receipts
  connector-identity.json    pharmacy P-256 private key (never backed up to the relay)
  relay-credentials.json     connector id + secret (single use, rotate by re-enrolling)
  .snapshot-staging\         local plaintext staging, never synced
  staff-accounts.json        imported scrypt hashes (protected)
  session.key, backup.key    32-byte independent keys
  config.json                validated configuration
D:\PharmacyBackups\          backup destination (may be a protected share)
```

## Configuration

Every value is explicit; there are no defaults for paths, keys or origins.

```json
{
  "pharmacyId": "pharmacie-x",
  "pharmacyName": "Pharmacie X",
  "dataDir": "C:\\ProgramData\\aipharmagent",
  "backupDir": "D:\\PharmacyBackups",
  "publicOrigin": "http://127.0.0.1:27135",
  "port": 27135,
  "sessionKeyFile": "C:\\ProgramData\\aipharmagent\\session.key",
  "backupKeyFile": "C:\\ProgramData\\aipharmagent\\backup.key",
  "staffAccountsFile": "C:\\ProgramData\\aipharmagent\\staff-accounts.json",
  "profile": {
    "phone": "514 555 0100",
    "address": "1 rue Exemple",
    "city": "Montréal",
    "timezone": "America/Toronto",
    "weeklyHours": [null, { "open": "09:00", "close": "18:00" }, null, null, null, null, null],
    "closedDays": [0],
    "publish": true
  },
  "relay": {
    "origin": "https://aipharmagent.com",
    "identityFile": "C:\\ProgramData\\aipharmagent\\connector-identity.json",
    "enrollmentFile": "C:\\ProgramData\\aipharmagent\\relay-credentials.json",
    "intakeTtlMs": 900000,
    "trackingTtlMs": 604800000,
    "receiptRetentionDays": 30
  }
}
```

`trackingTtlMs` has no default on purpose: the deployment must decide how long a public read-only
status link remains valid. Without it, tracking answers `tracking-unavailable` instead of keeping a
health-related status indefinitely. `receiptRetentionDays` (1–365, default 30) bounds a normally
submitted case: while the form is editable (and after submission until that deadline) the transient case
row holds a working copy of the answers; past the deadline **all** transient answer copies are cleared
(both case answer columns and any residual receipt payload), and the case is deleted once no still-valid
tracking link needs its minimal status/locale metadata. The answers themselves live in the
authoritative clinical record and in encrypted pharmacy backups. Receipts in
`prepared`/`committing`/`failed` are never deleted, keep their answers, and an expired capability of
such a pending operation is kept so the accepted operation can still be finalized. Housekeeping also
expires an abandoned editable draft at its own `expires_at` plus the existing grace period without
waiting for a visit. These values are configuration, not a production retention policy; the pharmacy
still decides its clinical record and backup retention.

## Enrollment

1. The relay operator verifies the pharmacy and issues a one-time token
   (`relay/cli.mjs enroll --pharmacy …`).
2. On the pharmacy server:
   `node connector/cli.mjs enroll --config config.json --token <token>`
3. Start the connector service. On start it publishes its public key and, if `profile.publish` is true,
   its directory contact fields. It then long-polls the relay. If the credential is revoked it stops
   making authenticated calls and reports `revoked`.

The connector identity can be rotated with `connector/cli.mjs rotate-key`. A new key is published as
**pending** and stays out of the public directory until the operator approves that exact connector+key
(`relay/cli.mjs registration-approve --connector … --key …` then `approve-key --request …`) under an
approved registration for the pharmacy with `--connector-intent replacement` (or `recovery` after a
restore). The approval records the key id derived from the published JWK and is consumed by that one key:
an initial approval cannot be replayed for a later key, a different pending key is refused without
consuming it, and `initial` is never available again once a key has ever been approved. A
credential-holder cannot make a replacement key public by itself; the previous approved key keeps serving
until approval. Approving on a *different* connector revokes the superseded transport credential so it
cannot poll or answer replacement traffic; a same-connector rotation keeps it. Preserved independent pins
and key-bound links then refuse the changed key with guidance to contact the pharmacy, which is intended.

## Backup

- Existing pharmacy backup software is acceptable **only** if it captures a consistent database. The
  connector's own command is consistent by construction:
  `node connector/cli.mjs snapshot --config config.json` uses SQLite `VACUUM INTO` on a local staging
  path, encrypts the result (AES-256-GCM, pharmacy id as AAD, SHA-256) and publishes only the
  ciphertext. The live database and WAL never reach the backup folder.
- The backup key is not in the database or the snapshot. Losing it makes the snapshot unrecoverable;
  that is the point of a pharmacy-held recovery key, and it is also the operational risk.
- Snapshot both databases: the CLI snapshots `consultation.sqlite` and, when present, `intake.sqlite`.
  A submitted case is authoritative in the clinical database; the intake receipt holds only
  identity/state (never the answers) and proves the handoff while retained under
  `receiptRetentionDays`. Snapshot the intake database when the handoff proof still matters, and keep
  in mind that the encrypted snapshot itself retains the original records per the pharmacy's backup
  retention.
- A copy of a running SQLite main file is not automatically safe. Do not treat a generic file copy as
  a consistent backup without evidence.

## Restore

1. Stop the connector service. Do not restore over a live database.
2. `node connector/cli.mjs restore --config config.json --snapshot <file> [--intake-snapshot <file>] --confirm --service-stopped`
3. Before touching either live database, the command validates both snapshots individually **and** as a compatible pair (`verifyDatabasePair`: same pharmacy and every committed intake receipt, submitted intake case, and active tracking link resolves to an existing clinical consultation), writes and verifies `.restore-recovery-required` holds on each store in scope, decrypts into private temporary files, verifies SQLite integrity, schema, tenant binding and ACLs, and moves the previous database sets (`.sqlite`, `-wal`, `-shm`) aside as `*.pre-restore-<timestamp>`.
4. With `--intake-snapshot` (or an existing `intake.sqlite`), the shared recovery hold remains in place through clinical restore, intake restore, live cross-store pair verification, and transport identity retirement (`*.revoked-<timestamp>`), and is cleared only after both stores are verified consistent and old transport credentials are retired. Re-enroll with a fresh one-time token, then start the service and check the local health/status output.
5. **Operator recovery if a restore stops mid-handoff or fails rollback:**
   - **Keep the connector stopped** and do not delete `.restore-recovery-required` first. While any `*.restore-recovery-required` marker or orphaned `-wal`/`-shm` sidecar exists, `ConsultationStore`, `IntakeStore`, `validateConnectorConfig`, `startConnector`, and ordinary `connector/cli.mjs restore` all fail closed.
   - **Verify configured paths and inspect per-store markers:** Check the configured paths in `config.json` (`dataDir`, `protectedRoot`, `databaseFile`, `relay.intakeDatabaseFile`, `relay.enrollmentFile`, `relay.identityFile`) and read `<dataDir>\consultation.sqlite.restore-recovery-required` and (when present) `<dataDir>\intake.sqlite.restore-recovery-required`. Each marker records that store's `failedStep`, `originalSetPrefix`, `movedSuffixes` (e.g. `["", "-wal", "-shm"]`), `originalPreservedAs`, and `outerFailedStep`.
   - **Option A — Restore matching `*.pre-restore-<timestamp>` sets manually:** Never mix a `.sqlite` file with `-wal`/`-shm` companion files from a different point in time. Move any failed live file set aside and move each store's complete `{.sqlite, -wal, -shm}` backup set (named by `originalSetPrefix` and `movedSuffixes`) back together for both clinical and intake stores from the same point in time, reconciling committed `intake_submissions` and active `intake_tracking` rows against `consultation.sqlite`; verify `relay-credentials.json` and `connector-identity.json` are retired (`*.revoked-<timestamp>`), and delete `.restore-recovery-required` **only after** those verified files and retired credentials are in place.
   - **Option B — Retry from encrypted snapshots without dropping startup holds:** Run `node connector/cli.mjs restore --config config.json --snapshot <clinical.enc> [--intake-snapshot <intake.enc>] --confirm --service-stopped --retry-recovery`. If `intake.sqlite.restore-recovery-required` exists and the primary `intake.sqlite` file is missing, you must include `--intake-snapshot <intake.enc>` (clinical-only retry refuses so `intake` cannot be left blocked). Retry retains existing `.restore-recovery-required` startup holds and previously recorded backup paths across decrypt, snapshot/pair/capture/retention preflight, both file installs, live cross-store verification, and transport credential retirement (`*.revoked-<timestamp>`), clearing all markers **only after** all checks verify (if any retry step fails, startup remains blocked with preserved recovery details).
   - **Verify & start:** Run `node connector/cli.mjs status --config config.json` to confirm config/ACL checks pass and `.restore-recovery-required` is cleared, start the connector, and re-enroll with a fresh one-time token.
   - **Snapshot format rollback & sound legacy backup recovery:** Current tools produce `version: 2` snapshots (authenticating pre-capture `createdAt` in AES-GCM AAD) and sync/read both `version: 1` and `version: 2`, whereas legacy `version: 1` tools on older releases (`main`) reject `version: 2` (`snapshot-format-refused`). Do not downgrade connector binaries if you must restore or sync `version: 2` backups. Because legacy `version: 1` (or pre-ledger) intake backups lack authenticated capture bounds and per-case purge records (`intake-purged-committed`), automated `restore` refuses a v1 pair when clinical rows point to purged intake cases (`intake-capture-time-unverified` / `intake-missing-purge-evidence`), and requires explicit `--accept-newer` before overwriting an existing live DB from any `version: 1` snapshot. To recover from a sound legacy backup with legitimately purged intake records: keep the connector stopped, take a fresh `version: 2` baseline snapshot before decommissioning a healthy upgraded store, or extract and verify the offline `.sqlite` sets against clinical audit records (confirming missing intake rows are aged committed cases with no active draft, pending receipt, or valid tracking link), install the verified SQLite sets with Option A's sidecar/permission rules, retire transport credentials (`*.revoked-<timestamp>`), remove recovery markers only after verification, and take a fresh `version: 2` snapshot after restart.
6. The configuration file itself is not a secret; restore your backed-up `config.json` separately and
   keep the key files under the same custody as the backup key.

A restore does not restore active transient forms (they are not authoritative). Submitted cases are
restored from the clinical database; their intake receipts come from the intake snapshot if provided.

## Encryption at rest

The connector does **not** encrypt the SQLite database file itself. Disk/volume encryption is an OS
decision and a **required deployment gate** for the staff-app replacement: the volume must cover the
database, WAL, journals and temporary files, and backups must be consistent and encrypted with
pharmacy-held independent keys. The encrypted snapshot is not the same thing, and neither is the relay
envelope. Do not describe the database as encrypted unless the deployment actually uses a supported
encrypted volume. `/connector/status` reports `readiness.volumeEncryption` as unverified; the reference
runtime cannot measure it.

## Staff access (pharmacy-local application)

- Canonical: the pharmacy's own HTTPS origin, for example `https://<pharmacy-hostname>/consultation/staff`,
  reached through an outbound tunnel. TLS terminates on the pharmacy server — not at the relay, CDN or a
  central Nginx. The central `https://<relay>/staff.html` is a discovery page that links to the
  pharmacy's published `staffOrigin`; it has no password field and no staff session.
- The connector configuration records the tunnel assignment
  (`tunnel: { provider: "frp", assignedHostname: ... }`) and refuses a `publicOrigin` whose hostname is
  not the assigned one. The relay refuses to publish the same origin for two pharmacies
  (`relay/cli.mjs set-staff-origin --pharmacy <id> --origin https://<host>`).
- Ordinary username + password, verified on the pharmacy server (salted scrypt), with rate limits,
  tenant/role binding, host-only `HttpOnly`/`SameSite=Strict` cookies (`Secure` on HTTPS), CSRF/origin
  checks and 8-hour revocable sessions. The staff UI is the existing workspace; it keeps fr/en Settings.
- A pharmacist can issue a single-use one-hour reset code for another account, and disable/enable it;
  the recipient chooses a new password and every existing session for that account is refused. There is
  no email or central reset. Total administrator lockout uses the local operator CLI documented in
  [local-staff-app.md](local-staff-app.md); the recovery credential and backup key are pharmacy-held,
  single-use and never escrowed.
- Local/physical access remains supported for workstations on the pharmacy network. When the tunnel is
  down, the remote browser gets an explicit offline/retry error; there is no silent central fallback.
- A relay-less deployment keeps the same local staff application; the public directory profile stays
  read-only until a relay publishes the origin.
- The imported staff file is a bootstrap snapshot. A password change in the source is not single sign-on:
  set a local password explicitly with `staff-cli.mjs bootstrap` (or a pharmacist reset), keep the
  pharmacy/role mapping, and do not copy another project's runtime credential.

## Testing on Windows (required before production)

- Install the runtime and service under an unsynced local fixed NTFS `protectedRoot` (UNC, device/extended, rooted-without-drive, drive-relative, mapped network drives, synced OneDrive/Dropbox/Google Drive/iCloud folders, and reparse points are refused before any directory creation or write).
- Enforce blocked inheritance (`AreAccessRulesProtected`), trusted owner, and numeric-SID DACLs limited to the runtime identity, `NT AUTHORITY\SYSTEM` (`S-1-5-18`), and `BUILTIN\Administrators` (`S-1-5-32-544`), plus non-permissive parent directories up to a trusted OS boundary, across `dataDir`, `backupDir`, `stagingDir`, key files, config/staff/identity/enrollment files, and SQLite `.sqlite`/`-wal`/`-shm` sidecars.
- Confirm no SMB/network share exposes the protected tree.
- Verify a physical restore from the backup destination, including a failed/wrong-key attempt.
- Verify outbound connectivity through the pharmacy firewall and behaviour when it is cut: the public flow must be unavailable, never silently accepted. Repeat for the staff tunnel: loss of the tunnel must leave local access working and the remote page must show an offline/retry error.
- Verify the per-pharmacy tunnel route cannot be claimed by another client or a shared token, and that a replacement/revocation takes effect. This is external to this repository and must be tested for the chosen component/version.
- Verify the OS volume encryption (BitLocker or equivalent hardware-backed TPM encryption) covers the database, WAL, journals, staging, and temporary files, and that the pharmacy-held recovery key is stored offline (never with the platform).
- Confirm a Windows restart, a full disk and a killed process do not lose an acknowledged submission (use synthetic data).

None of these are proven by the Linux test suite. Interactive second-account Windows OS isolation must also be tested against a dedicated unprivileged standard account on the target Windows host when running multi-user verification.

## Stage 1 Windows demo exceptions vs gated production requirements

The Stage 1 Windows demo profile (`demo-lac-mauve` on a developer Windows 11 host) uses documented **demo-only** exceptions under strict guardrails:

- **Demo-only exceptions:**
  - Runs under an approved non-elevated interactive Windows demo account with **disposable synthetic credentials** and **synthetic fixtures only** (`clinicalReady: false`, `realPatientData: false`).
  - Serves the local staff console over plain loopback HTTP (`http://127.0.0.1:<port>/consultation/staff`) without setting the `Secure` attribute on the loopback session cookie.
- **Unchanged even in demo mode:**
  - All Windows file-protection and path-guard checks remain enforced: mandatory fixed local NTFS `protectedRoot` (including the connector config file itself), raw UNC/device/drive-relative/network/synced/reparse rejection prior to normalization, read-only Windows preflight across all configured secret/relay/database paths before first write, numeric-SID DACL + parent-chain enforcement, private first-write creation, and atomic restore verification/rollback.
  - **Application-level encryption and access controls (active in Stage 1 demo):** application-level column encryption (`dbEncryptionKeyFile`, protecting sensitive answer/note/document columns in SQLite before write), NTFS DACL + owner + `protectedRoot` boundary enforcement across keys, config, stores, staging, and backups, independently keyed encrypted backup snapshots (`backupKeyFile`), and TOTP MFA + scrypt staff auth with isolated demo credentials.
  - **Separate from full-volume OS encryption:** application-level field encryption and NTFS access controls do **not** replace full-volume OS encryption (`BitLocker` or equivalent hardware-backed TPM encryption), because SQLite database headers/indexes/metadata, WAL frames before checkpoint, OS pagefile/temp buffers, and filesystem metadata still depend on verified volume-level encryption before clinical or production use.
- **Gated production requirements (mandatory before any real pharmacy or clinical use):**
  - Dedicated least-privilege Windows service identity (separate from interactive human administrator/user sessions) owning the service and `protectedRoot`.
  - Verified OS full-volume encryption covering the entire storage volume hosting secret, database, WAL, staging, and temp locations.
  - Independently keyed encrypted backups with tested physical restore and wrong-key refusal.
  - Pharmacy-controlled HTTPS termination with `Secure` session cookies and verified firewall/tunnel route isolation.

## Hosted synthetic staff-origin demo (2026-11-17)

`https://demo.aipharmagent.com` currently demonstrates the pharmacy-local staff application with the
fictional demo pharmacy. Browser TLS terminates at the Cloudflare edge (valid `*.aipharmagent.com`
certificate); the edge→origin leg is the existing encrypted Cloudflare Tunnel; NPM proxies only `/`
(honest notice) and `/consultation/` to the app, and the app binds a private bridge address for that
colocated terminator. The relay publishes this single `staffOrigin` for discovery only.

This is a **hosted functional test**, not pharmacy-local custody, not frp route isolation and not a
blind relay. A real pharmacy deployment needs pharmacy-side TLS termination, a pharmacy-controlled
hostname, and the Windows/volume/ACL/restore gates. Do not copy this hosting pattern as a production
claim. Rollback/backup facts are recorded in `docs/dev-memory.md`.

## Hosted demonstration connector (not custody evidence)

A project-run connector may be hosted to demonstrate the central path for synthetic browser testing
(for example the `aipharmagent.com` fictional pharmacy). That process is a reference server on the
operator's own Linux host: it proves the encrypted relay flow and the accountless/QR UI, and it does **not**
show that patient data stays on a pharmacy-controlled Windows server. Its `/connector/status` reports
`mode: synthetic-local`, `clinicalReady: false` and `realPatientData: false`. Do not accept real
patient data through a hosted demonstration connector, and do not describe it as pharmacy custody.
