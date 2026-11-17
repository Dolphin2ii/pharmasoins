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
health-related status indefinitely. `receiptRetentionDays` bounds committed receipts; unconfirmed ones
are never deleted.

## Enrollment

1. The relay operator verifies the pharmacy and issues a one-time token
   (`relay/cli.mjs enroll --pharmacy …`).
2. On the pharmacy server:
   `node connector/cli.mjs enroll --config config.json --token <token>`
3. Start the connector service. On start it publishes its public key and, if `profile.publish` is true,
   its directory contact fields. It then long-polls the relay. If the credential is revoked it stops
   making authenticated calls and reports `revoked`.

The connector identity can be rotated with `connector/cli.mjs rotate-key`. Browsers that pinned the
previous key will refuse until the patient verifies the new code with the pharmacy; that is intended.

## Backup

- Existing pharmacy backup software is acceptable **only** if it captures a consistent database. The
  connector's own command is consistent by construction:
  `node connector/cli.mjs snapshot --config config.json` uses SQLite `VACUUM INTO` on a local staging
  path, encrypts the result (AES-256-GCM, pharmacy id as AAD, SHA-256) and publishes only the
  ciphertext. The live database and WAL never reach the backup folder.
- The backup key is not in the database or the snapshot. Losing it makes the snapshot unrecoverable;
  that is the point of a pharmacy-held recovery key, and it is also the operational risk.
- Snapshot both databases: the CLI snapshots `consultation.sqlite` and, when present, `intake.sqlite`.
  A submitted case is authoritative in the clinical database; the intake receipt is what proves the
  handoff and is retained according to policy.
- A copy of a running SQLite main file is not automatically safe. Do not treat a generic file copy as
  a consistent backup without evidence.

## Restore

1. Stop the connector service. Do not restore over a live database.
2. `node connector/cli.mjs restore --config config.json --snapshot <file> [--intake-snapshot <file>] --confirm`
3. The command decrypts into a private temporary file, verifies SQLite integrity, the required schema,
   the pharmacy row and the absence of foreign-tenant cases **before** touching the live file. A failed
   verification leaves the original untouched. A successful restore moves the previous database aside
   as `consultation.sqlite.pre-restore-<timestamp>`.
4. The transport credential is moved aside (`*.revoked-<timestamp>`) so an old or revoked credential
   is never reused. Re-enroll with a fresh one-time token, then start the service and check the local
   health/status output.
5. The configuration file itself is not a secret; restore your backed-up `config.json` separately and
   keep the key files under the same custody as the backup key.

A restore does not restore active transient forms (they are not authoritative). Submitted cases are
restored from the clinical database; their intake receipts come from the intake snapshot if provided.

## Encryption at rest

The connector does **not** encrypt the SQLite database file. Disk/volume encryption is an OS decision.
The encrypted snapshot is not the same thing, and neither is the relay envelope. Do not describe the
database as encrypted unless the deployment actually uses a supported encrypted volume.

## Staff access

- Central: `https://<relay>/staff.html`. On first use, choose the pharmacy and enter the full 32-hex
  **security code** shown by the local connector status page (`/connector/status` →
  `identity.keyCode`, also printed by `connector/cli.mjs status`). The page derives the fingerprint from
  the published JWK, refuses a label/JWK disagreement, and compares the entered code locally before
  sending it; the connector re-checks and issues a short-lived token that `staff.login` requires
  (defense in depth). The value is a truncated public-key fingerprint, not a signed certificate, and
  delivered JavaScript remains an acknowledged residual threat.
  After a key rotation the new code must be verified again.
- Public self-start: a form is created only after the patient obtains the same full code from the
  pharmacy and the connector verifies it. Clicking an acknowledgement is not accepted. A loopback-only
  synthetic flag exists for tests and is refused for an HTTPS origin.
- Local (supported operational option): `http://127.0.0.1:27135/consultation/staff` on the pharmacy
  network, with cookie sessions. The same workspace, profile and reports are available; a deployment
  without a relay has a read-only profile.
- Staff sessions centrally are connector-issued opaque tokens stored only as hashes in
  `intake.sqlite`; the relay never sees a credential or session.
- The imported staff file is a snapshot of the source accounts; a changed source password requires a
  fresh import and a restart. Role (`pharmacist`) is operator-managed: imported logins have no role and
  cannot attest a review until the protected file says so.

## Testing on Windows (required before production)

- Install the runtime and service, set ACLs so only the service account reads the data directory and
  keys, and confirm no share exposes it.
- Verify a physical restore from the backup destination, including a failed/wrong-key attempt.
- Verify outbound connectivity through the pharmacy firewall and behaviour when it is cut: the public
  flow must be unavailable, never silently accepted.
- Confirm a Windows restart, a full disk and a killed process do not lose an acknowledged submission
  (use synthetic data).

None of these are proven by the Linux test suite.

## Hosted demonstration connector (not custody evidence)

A project-run connector may be hosted to demonstrate the central path for synthetic browser testing
(for example the `aipharmagent.com` fictional pharmacy). That process is a reference server on the
operator's own Linux host: it proves the encrypted relay flow and the staff/QR UI, and it does **not**
show that patient data stays on a pharmacy-controlled Windows server. Its `/connector/status` reports
`mode: synthetic-local`, `clinicalReady: false` and `realPatientData: false`. Do not accept real
patient data through a hosted demonstration connector, and do not describe it as pharmacy custody.
