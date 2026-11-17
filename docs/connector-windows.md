# Pharmacy-owned Windows connector (reference profile)

Updated 2026-11-16. Local, synthetic-only reference implementation. It is not a Windows installer, not
a Windows service, and not a claim that files stay unreadable to the pharmacy operator.

This page describes the local layout and snapshot guarantees, which still hold. The public patient flow
no longer requires a per-pharmacy inbound HTTPS endpoint: it runs through the outbound connector relay
described in [relay-architecture.md](relay-architecture.md). The deployment, enrollment, restore and
Windows verification steps are in [connector-deployment.md](connector-deployment.md).

## What this proves

- `connector/config.mjs` requires an explicit pharmacy id/name, an absolute local data directory, a
  separate backup directory, an HTTPS public origin, independent 32-byte session and backup keys, and
  a staff account file. There are no default secrets and no fallback to a central store.
- A data directory that looks network-mounted or synced (`\\server`, `/mnt`, `/media`, `/Volumes`,
  OneDrive/Dropbox/Google Drive markers) is refused for the **active** database. This is a heuristic:
  an undetected junction or sync provider remains an uncertainty.
- `connector/snapshot.mjs` takes one consistent snapshot with SQLite `VACUUM INTO ?` (the target is a
  **bound parameter**, so quotes, spaces, non-ASCII or SQL-looking path text is a literal filename) in
  a **private local staging directory** (default `<dataDir>/.snapshot-staging`, absolute, not a
  network/sync marker), encrypts it (AES-256-GCM, tenant as additional data, sha256 recorded) and
  atomically publishes only the encrypted file. The backup folder may be a user-controlled synced
  folder but receives ciphertext only; this is a point-in-time snapshot, not bidirectional sync.
- **Layout containment, verified before any plaintext exists.** `assertSnapshotLayout` runs both from
  configuration and from the snapshot entry point (callers can bypass configuration). After the
  directories exist, it compares real paths — equal, nested in either direction, or resolved through
  an existing symlinked ancestor — between the backup destination, the staging directory and the live
  database/data directory, using path-aware ancestor/descendant checks rather than string prefixes
  (a sibling such as `backups-other` is still valid; Windows comparison is case-folded). The live
  database directory and the staging directory may not be inside the backup tree, and the backup tree
  may not encompass them, because a synced folder must never receive a plaintext SQLite/WAL file.
- **Crash limit, stated precisely.** Only the local staging directory can hold an interrupted
  plaintext snapshot: a synthetic child process killed immediately after `VACUUM` leaves the staging
  file and the destination has no SQLite/WAL/SHM at any phase. Staging is cleaned in `finally`, but a
  hard crash can leave that one private local file; delete only files this connector created. The
  destination is written only after the envelope exists, so a crash can never publish plaintext.
- **Not certified:** Windows reparse points/junctions, ACL inheritance and antivirus/sync-client
  interference are not exercised by the Linux tests; an undetected junction remains a residual risk.
- `connector/server.mjs` runs the existing consultation module against that local database on
  `127.0.0.1`, bound to one tenant, for pharmacy staff on the pharmacy network. The accountless public
  form reaches the connector through the relay's authenticated outbound long-poll
  (`connector/relay-client.mjs`), not through an inbound port; the QR new-Rx form still needs a
  pharmacy-controlled HTTPS endpoint or the relay, and neither is provisioned here.
- The public intake database is a separate `intake.sqlite` file with hashed capabilities and durable
  submission receipts. It is never a second editable clinical truth; a submitted case is committed into
  the authoritative database in one transaction and the receipt reconciles a crash without duplicating
  the case.
- `connector/snapshot-cli.mjs` is the operator snapshot command and verifies the published file by
  decrypting it. No unauthenticated HTTP file API exists.

## Roles and operator-managed privilege

Staff accounts carry no clinical role on import. Only the protected account file can set
`"role": "pharmacist"`; any other value fails the file, and the importer preserves an existing role
only for the exact same username and pharmacy. Attestation requires that role server-side; a login
without it sees a truthful unavailable action. A role is not a licence verification.

## What is deliberately not implemented

- Windows service registration, ACL hardening, installer, upgrade path.
- TLS termination/provisioning for staff outside the LAN (a pharmacy-side reverse proxy or OS listener
  is required; the central relay must not terminate that origin).
- SFTP/SSH/Drive/OneDrive API transports (an OS sync client is possible, but only for the encrypted
  snapshot; tokens/OAuth apps are not configured).
- Staff access is the pharmacy-local application reached through an encrypted outbound tunnel; the
  central page is discovery only. The former relay staff gateway is removed. See
  [local-staff-app.md](local-staff-app.md).
- Database encryption at rest (OS volume encryption is a required deployment gate, not implemented by
  this runtime).
- Background push, email delivery, production migration and any real patient data. Clinical readiness
  stays false.

## Backup and sharing boundary

A snapshot is a point-in-time backup, not multi-writer sync. Restoring a snapshot can resurrect rows
that were deleted after it was taken; that must be stated to the pharmacy. The backup key is supplied
by the pharmacy and is never stored beside the snapshot.
