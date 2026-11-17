# Pharmacy custody, central relay and end-to-end envelopes

Status: implemented locally, **not deployed, not independently reviewed, not clinically ready**. Synthetic
data only. This document describes what the code actually does and what it does not do.

## Topology

```
patient browser  ──TLS──►  aipharmagent.com (static intake page + relay)
      │                        │  opaque envelopes only
      │                        ▼
      └──application-layer─►  pharmacy connector (outbound long-poll, no inbound port)
                                 │
                                 ├─ authoritative SQLite (consultations, staff, calendar…)
                                 └─ transient intake SQLite (forms, capabilities, receipts)
```

- The central plane stores the public pharmacy directory, connector enrollment/credential **hashes**,
  published connector **public** keys, and expiring ciphertext envelopes. It has no patient table, no
  clinical database and no pharmacy private key.
- Each pharmacy owns one SQLite database on its own server. Nothing is a central tenant database.
- The connector initiates every connection. No per-pharmacy public hostname, inbound port or
  certificate is required for the public flow. The connector's local HTTP app remains for pharmacy
  staff workstations on the pharmacy network.
- The default relay origin is `https://aipharmagent.com`; a fork sets its own origin in the relay and
  connector configuration. Nothing in the code hardcodes a production host.

## What the relay can and cannot do

| Relay can | Relay cannot |
|---|---|
| Publish a verified pharmacy's name/address/phone and public key | Read a request or a response body |
| Route a ciphertext envelope to the named pharmacy | Open the pharmacy database or run SQL/filesystem commands |
| See pharmacy id, operation name, request id, timestamps and envelope size | Hold or derive a pharmacy private key |
| Refuse an unverified/inactive pharmacy or a revoked connector | Forge a response into an existing request session |
| Delete expired envelopes | Recover a submitted request after it expired |

The relay refuses an operation outside its small `intake.*`/`tracking.*` allowlist and every body above
the configured bound. The **connector** independently enforces tenant, operation, capability, session,
revision and expiry; the relay is never the authorization.

Unavoidable metadata: which pharmacy is used, roughly when, request/response sizes, and the operation
class. Traffic analysis and a compromised relay's ability to deny service are not solved here.

## Envelope protocol

`clinical/shared/envelope.mjs` implements one coherent construction on WebCrypto, used by the browser
and the connector, with no new dependency:

1. Browser generates an ephemeral P-256 key pair and performs ECDH with the pharmacy's published key.
2. HKDF-SHA-256 (salt bound to request id, pharmacy id and both public keys) derives two AES-256-GCM
   keys, one per direction.
3. Each message carries a plaintext, authenticated header (`v`, `pharmacyId`, `keyId`, `requestId`,
   `operation`, `issuedAt`, `expiresAt`). The canonical header is the AES-GCM additional data, so a
   changed operation, tenant or expiry makes decryption fail.
4. The response is encrypted under the same session's *response* key: only the browser's ephemeral
   private key or the pharmacy's private key can produce or open it. The relay cannot forge one.
5. The request id is claimed once in the connector's durable replay table. The browser accepts exactly
   one response per request session. Requests and responses are bounded (96 KiB payload, 10-minute
   maximum lifetime, 60 s clock skew).
6. Capabilities (form or tracking) travel **inside** the encrypted payload, never in a URL sent to the
   relay. Tracking links keep the capability in the URL fragment, stripped on load. The one-time poll
   capability for a browser response is sent in an `x-relay-poll` header, not in the query string.

Key authenticity is handled differently by flow, because the three flows have different out-of-band
channels:

- **Local fingerprint derivation is mandatory.** Every browser flow derives the fingerprint from the
  JWK the envelope will actually encrypt to (`keyIdFor` on the canonical public JWK) and treats the
  directory's `keyId` string as an untrusted label: label and derived value must agree, or the flow
  stops before the selection is usable. `callRelay`/`sealRequest` repeat the binding check, so a
  mismatch cannot reach the network. The fingerprint is public, not a secret; the security comes from
  comparing it locally with a value obtained independently of the relay.
- **Central staff sign-in (out-of-band enrollment).** The staff page requires the **full 32-hex**
  security code read from the pharmacy connector's **local** status page (`identity.keyCode`, the
  connector's own `sha256` of the canonical public JWK, grouped for reading). The page derives the
  fingerprint from the directory JWK, refuses a label/JWK disagreement, and compares the entered code
  with the derived value **before** sending anything. Only then does it send `intake.verifyKey`; the
  connector re-checks with `timingSafeEqual` and issues a short-lived token that `staff.login`
  requires (defense in depth, not a substitute for the local check). This is a **truncated 128-bit
  fingerprint comparison**, not a signature, certificate or reviewed protocol proof; delivered
  JavaScript remains an acknowledged residual threat (malicious delivered JS can bypass any page-side
  check). A key change requires the new code; the page pins the derived fingerprint and refuses
  credentials after a change until it is verified again.
- **Staff-issued QR form (bound link).** The invitation is created through the already-encrypted staff
  session. The link contains the pharmacy id, the exact key id and the one-time token in the fragment.
  The phone derives the fingerprint from the directory JWK and refuses the form unless the directory
  label, the derived value and the link value all agree; the link value came from the staff session, so
  a relay that substitutes its own key cannot satisfy it.
- **Public self-start (no pre-existing channel) — fails closed.** A patient starting on the public page
  has no out-of-band key channel by construction. The page derives the fingerprint from the directory
  JWK, rejects a label/JWK disagreement, and does **not** create a form until the patient enters the full
  32-hex code obtained from the pharmacy (for example by telephoning the number in the directory) and it
  matches the derived value **locally** before `intake.verifyKey` is sent; the connector re-checks as
  defense in depth. Clicking an acknowledgement, or copying a code the page itself displays, is not
  verification and is not offered as such. The page cannot prove the patient actually called the
  pharmacy; it requires independent input and compares, and delivered JavaScript remains trusted. If the code cannot be confirmed, no
  submission is possible; the page directs the patient to call the pharmacy or use a staff-issued link.
  Against a malicious first-contact relay, unverified public self-start would have no protection, which
  is why it is not a default path. A separate deployment-level decision would be required to accept a
  weaker policy.
- **Synthetic test exception.** The unverified path used by tests exists only when **both** the relay and
  the connector set an explicit `allowSyntheticUnverifiedIntake` flag, which each validates only for a
  loopback origin; a production HTTPS configuration is refused. The page offers it only when the relay
  reports `synthetic-unverified`, labels it unsafe, and the form is marked synthetic; it cannot be
  mistaken for a production flow.
- Centrally delivered JavaScript remains trusted: a compromised relay origin can read plaintext before
  encryption. No envelope construction fixes that.
- **The delivered JavaScript is trusted.** A compromised relay origin or build could exfiltrate the
  plaintext before encryption. Controls are: first-party versioned assets, CSP without third-party
  scripts, no inline script, and a reviewed release process. Cryptography does not solve a malicious
  browser or a compromised pharmacy endpoint.
- TLS is still required; the envelope is defense in depth, not a replacement for HTTPS.

## Accountless intake

1. The patient enters the pharmacy telephone number on `/intake.html`. The relay matches normalized,
   verified and active directory entries only. Unknown or ambiguous numbers route nothing; the patient
   confirms the exact pharmacy.
2. Before any case exists, the connector must verify the pharmacy key out of band: `intake.verifyKey`
   compares the full 32-hex fingerprint the patient obtained from the pharmacy, and `intake.create`
   refuses without the resulting token. (A loopback-only synthetic flag can bypass this for tests.)
   `intake.create` then creates a transient case and a 32-byte capability (stored hashed), valid 15 minutes
   by default and configurable between 1 and 60 minutes. There is no sliding extension: a staff member
   must explicitly extend, which revokes the old capability and issues exactly one new one.
3. Draft saves are revision-guarded and operation-idempotent. A stale save opens an explicit conflict
   choice; nothing is silently overwritten.
4. **Send to the pharmacy** requires explicit consent, a name and a callback telephone number. The
   exact payload is normalized once, hashed and committed in one transaction into the authoritative
   consultation database as a `submitted` case owned by that pharmacy, with
   `original_source = 'public-intake'`. A durable receipt is written in the intake database before the
   clinical write; a retry with the same submission id reconciles a crash after the commit and can
   never create a second case. The form capability is revoked only after the receipt is confirmed.
5. Temporary forms are a separate SQLite file with a narrow API. Cleanup deletes expired/revoked cases
   after a grace period, but **never** a receipt that is `prepared`, `committing` or `failed`. A
   committed receipt is retained for the configured retention period.
6. The staff dashboard shows the patient name and a bounded single-line description for each submitted
   case (explicit requirement), with the full detail only in the authorized case view. Answers, notes,
   transcript and laboratories are not in the worklist payload or in tracking.
7. Tracking is a separate read-only capability: status, pharmacy contact and a confirmed callback
   window when one exists. No name, answers, notes, consultation id or staff identity. Unknown, expired
   and revoked tokens answer identically. Tracking retention has **no default**: a deployment must set
   `trackingTtlMs` explicitly; otherwise tracking is unavailable rather than holding health-related
   status forever.

## Central staff workspace

The central page (`/staff.html`) runs the same workspace code as the local one. A bootstrap resolves the
pharmacy through the directory, requires the local-connector key code (or a previously verified pin),
and then sends only encrypted operations. Credentials, sessions and clinical payloads never reach the
relay. Sessions:

- are issued by the connector after verifying the imported staff credential locally;
- are opaque 256-bit tokens, stored only as hashes in the transient `intake.sqlite`
  (`central_staff_sessions`), with username, pharmacy, role and timestamps — no clinical data;
- expire after 8 hours, are revocable on logout, are capped per pharmacy, and are re-checked against
  the current staff file on every operation (a removed account or changed role takes effect at once);
- are kept in the browser's session storage only, never in a URL, cookie or relay row.

Every staff operation maps to the existing service method with the session's verified tenant and role:
queue/case/notes/completion, technician assistance with attribution and provenance, laboratories,
role-gated pharmacist review, follow-ups, calendar windows and bookings, invitations, public intake
management, profile editing and backup/restore. Backup envelopes use the same application envelope with
a larger bounded payload (only for `staff.backup.*`); the relay and connector enforce the bound by
operation. Password guessing is rate-limited per username at the connector and per client at the relay.

The local workspace remains a supported operational option. Without a relay, the profile is read-only
and reports still work from the clinical database.

## Pharmacy profile

`staff.profile` returns the current profile and whether the session may edit it. Only a verified
pharmacist may update name, address, city, postal code, telephone, fax, timezone, weekly hours, closed
days and the directory-publication flag. Validation rejects impossible hours, an invalid timezone or
phone, and duplicate/out-of-range closed days; the fax is stored locally and is never transmitted
automatically. A successful edit updates the local tenant label and republishes the public contact
fields to the relay; activation and verification remain operator decisions. Local status exposes the
key code staff need for central pairing.

## What is not implemented here

- Closed-browser push, email or SMS. Notifications are foreground-only when permitted; email is stated
  as unconfigured. No provider or account was created.
- Automatic calendar updates. The `.ics` export is a static file; a reschedule requires a new export.
- Database encryption at rest. The optional encrypted **backup** and SQLite are separate: SQLite itself
  is not encrypted here. Use OS volume encryption where the deployment's policy requires it.
- A public worldwide display of aggregates. This was not separately authorized, so none is shown.
  Owner-global reporting is implemented: each pharmacy exports an authorized, versioned batch and the
  owner merges batches with `scripts/aggregate-report.mjs`, which de-duplicates by batch id + revision,
  applies superseding corrections, refuses mixed contracts and small cells, and prints totals only.
  The staff settings panel shows the local workflow report and can export a batch.
- Windows service, installer, ACL hardening, TLS provisioning and a physical restore drill. Those are
  documented operator steps, not certified by Linux tests.

## DKG compatibility

Nothing in this system writes to DKG, a node, a graph or Verifiable Memory, and it adds no DKG runtime
dependency. Records keep stable opaque ids, versioned form/schema identifiers, exact submitted payloads
and provenance (`public-intake` vs patient submission vs pre-assist baseline), so a later local graph
projection can be rebuilt from the authoritative database. The existing shared professional-evidence
`aipharmagent` graph is untouched and isolated; a pharmacy contribution pipeline would be a separate,
separately authorized design.

## Analytics

Local measures are workflow events: consultations submitted, callbacks booked, consultations
completed, follow-ups completed, cancellations and intake events, computed for exact local-day bounds
(including 23-hour and 25-hour DST days). Attendance, billing and payment are reported as
`not-recorded`, never as zero. Time saved is not inferred from form duration; measured usage is
reported separately and no estimate is produced.

The global export is refused unless the deployment passes a named authorization (contract reference,
approval date, retention). It carries no patient/case ids, free text, clinical descriptions, exact
appointment times, raw events or hashed identifiers; small cells are summed; a batch id plus revision
is the de-duplication identity. There is no automatic publication and no public display.

Small-cell suppression is not an anonymity guarantee: repeated exports over overlapping periods can be
differenced, so the receiving policy must bound frequency, periods and recipients. Revoking the
authorization means stopping the export (and deleting prior batches under the contract); the connector's
local reporting and clinical work do not depend on the analytics path at all.
