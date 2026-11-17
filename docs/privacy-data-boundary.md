# Data boundary and confidentiality statement

Status: code-inspected boundary for the current implementation. Not a Loi 25 / PIPEDA certification and
not legal advice. No real patient data was used.

## Central relay (aipharmagent.com or a fork's own relay)

| Data | Stored centrally? | Notes |
|---|---|---|
| Public directory: pharmacy name, address, city, postal code, telephone, timezone | Yes | Public matching metadata only; operator verification gates it |
| Connector public key + key id, publication time | Yes | Public key only; the private key never leaves the pharmacy |
| Connector id and secret / enrollment token | Hash only | Secrets are returned once and hashed at rest |
| Request/response bodies | Ciphertext, short-lived | AES-GCM envelopes; deleted on expiry or after one delivery |
| Patient name, date of birth, RAMQ, telephone, answers, notes, transcript, laboratories | **No** | Exist only in the pharmacy's local databases |
| Operation name, request id, timestamps, sizes | Yes | Unavoidable routing metadata |
| Central staff session token, staff username, role | **No** | Connector-local hash-only session row; token travels inside encrypted payloads |
| Staff credentials (password) | **No** | Sent only inside an envelope to the verified pharmacy key |
| Aggregate counters | Not automatically | Only through an explicitly authorized local export; no public display |

The relay cannot read an envelope, open a pharmacy database, execute SQL or fetch a file. A compromised
relay can deny service, observe metadata and, if it also controls the delivered page code or substitutes
a key on first contact, attack confidentiality. Those limits are not solved by the envelope.

## Pharmacy connector and local databases

- `consultation.sqlite`: authoritative account records, consultations, private layer, answers, notes,
  transcript, laboratories, reviews, calendar, follow-ups, notifications. Read by the owning patient
  account (if any) and the verified pharmacy staff only.
- `intake.sqlite`: transient public form drafts, hashed capabilities, durable submission receipts,
  tracking capabilities. No second editable clinical truth; a submitted case is copied into the
  authoritative database.
- Identity, enrollment credentials, session/backup keys: local protected files, never in a backup sent
  to the relay.
- Public tracking exposes status, pharmacy contact and a confirmed callback window only. It never
  exposes a name, answer, note, consultation id or staff identity.

## Accountless flow and identity

- No patient account is created for the public flow. The clinical case uses a disabled internal account
  row so the existing authorization model (owning account + tenant) continues to hold.
- A telephone number is a directory lookup key, never a credential. There is no RAMQ-based or
  name-based public recovery.
- The capability tokens are random 256-bit values stored as hashes, single scope, expiring and
  revocable; the form capability cannot read tracking and vice versa.

## Staff-visible fields

The authenticated, tenant-scoped staff worklist shows the patient name and a bounded single-line
description because the pharmacist must identify the request. Answers, notes, transcript and
laboratories remain in the authorized case view. The central relay and the patient tracking page never
receive those worklist fields.

## Retention and deletion

- Form capability: 15 minutes by default, explicit staff extension only, maximum configured bound.
- Expired/revoked unsubmitted forms: removed after a grace period.
- Submission receipts: retained until confirmed committed, then for the configured receipt period;
  unconfirmed receipts are never deleted.
- Tracking link: only while `trackingTtlMs` is explicitly configured; no hidden default.
- Authoritative clinical records: governed by the pharmacy's recordkeeping and privacy policy, not by
  this code. The repository does not invent a retention period for health records.
- Backups: encrypted snapshots are retained by the pharmacy's backup policy. The backup key is held by
  the pharmacy; losing it makes the snapshot unrecoverable.

## Analytics

Local workflow measures never include identifiers or free text. The authorized aggregate export omits
patient/case ids, hashed identifiers, clinical descriptions, exact appointment times and raw event
streams, suppresses small cells and is de-duplicated by batch id + revision. There is no automatic
sharing, no public counter and no linkage between care access and any funding permission.

## Open prerequisites before real patient use

Legal controller/privacy officer, EFVP and processor agreements, retention/deletion procedures,
incident response, a qualified pharmacist review of the machine-draft locales, Windows hosting
verification, independent security review, and an explicit decision on tracking retention and relay
operation. None of these is provided by passing tests.
