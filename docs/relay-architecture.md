# Pharmacy custody, central relay and end-to-end envelopes

Status: implemented locally, **not deployed, not independently reviewed, not clinically ready**. Synthetic
data only. This document describes what the code actually does and what it does not do. **Staff
authentication no longer crosses this relay** (2026-11-17 replacement): it is served by the pharmacy's
own application over an encrypted outbound tunnel. See [local-staff-app.md](local-staff-app.md). The relay
keeps the accountless intake/tracking envelopes and the in-pharmacy QR invite.

## Topology

```
patient browser  ──TLS──►  aipharmagent.com (static intake page + relay + directory)
      │                        │  opaque envelopes only (intake/tracking/QR invite)
      │                        ▼
      └──application-layer─►  pharmacy connector (outbound long polling, no inbound port)

staff browser  ──HTTPS──►  pharmacy hostname ──outbound tunnel──► pharmacy server
                                  (TLS ends on the pharmacy server; the relay/CDN is not in this path)
                                  ├─ authoritative SQLite (consultations, staff auth, calendar…)
                                  └─ transient intake SQLite (forms, capabilities, receipts)
```

- The central plane stores the public pharmacy directory, connector enrollment/credential **hashes**,
  published connector **public** keys, and expiring ciphertext envelopes. It has no patient table, no
  clinical database and no pharmacy private key.
- Each pharmacy owns one SQLite database on its own server. Nothing is a central tenant database.
- The connector initiates every connection for the public flow. Staff access uses a separate
  outbound tunnel to the pharmacy's own hostname; the relay never proxies or terminates TLS for it.
  The connector's local HTTP app remains available for pharmacy workstations on the local network.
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

The relay refuses any operation outside its small `intake.*`/`tracking.*`/`invite.*` allowlist (staff
operations are refused at the boundary) and every body above the configured bound. The **connector**
independently enforces tenant, operation, capability, revision and expiry; the relay is never the
authorization. Response acceptance samples its clock **inside** the store transaction, after the write
lock, so a response that waited past the request expiry is refused rather than accepted on a stale
pre-request timestamp.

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

Key authenticity is handled differently by flow, because the flows have different key anchors:

- **Local fingerprint derivation is mandatory.** Every browser flow derives the fingerprint from the
  JWK the envelope will actually encrypt to (`keyIdFor` on the canonical public JWK) and treats the
  directory's `keyId` string as a label: label and derived value must agree, or the flow stops before
  the selection is usable. `callRelay`/`sealRequest` repeat the binding check, so an incoherent pair
  cannot reach the network. That check catches a broken or mismatched directory entry; it does not
  authenticate a coherently substituted key. Independent comparison with a value obtained outside the
  relay applies to invitation and tracking links (and to preserved verified pins), not to the
  owner-approved public self-start, which states its directory trust.
- **Staff sign-in is not a relay flow.** The pharmacy-local application (see above) receives the
  username and password directly over the pharmacy's own TLS; no connector token, envelope, relay
  request or central staff session is involved. The removed central path is documented in
  [local-staff-app.md](local-staff-app.md).
- **In-pharmacy QR form (case-bound).** New links are created by the authenticated local staff app:
  `https://<pharmacy-hostname>/consultation/invite#<one-time token>`, short-lived, revocable, case-bound
  and form-only; the token is stripped from the address bar. Links issued by the former central flow
  (`#t=<pharmacyId>:<keyId>:<token>`) remain valid until expiry/revocation and still require the
  directory label, derived fingerprint and link value to agree before the phone opens the form.
- **Public tracking link (bound capability).** The link fragment carries the pharmacy id, the exact key
  id of the session that created or reissued the link (the intake receipt or the authenticated staff
  workspace) and the bearer token. The page strips the fragment, derives the fingerprint from the
  directory JWK and requires the directory label, the derived value and the link value to agree before
  the bearer token is sealed. A directory that substitutes a coherent key therefore receives nothing. A
  link from before this binding existed carries no key id and is refused with recovery guidance
  (open the receipt link or ask the pharmacy for a new link) instead of being sent to a key discovered
  from the directory. Opening tracking never writes a "verified" key pin: a directory-discovered key is
  not authentication.
- **Public self-start (owner-approved central-directory trust, 2026-11-17).** A fresh visitor selects
  any active, verified pharmacy with a published key from the platform list and reaches the prior-file
  gate and questionnaire immediately, with no call, no code and no manual fingerprint. The page rejects a
  directory label that disagrees with the JWK it will encrypt to, then obtains the connector's short-lived
  token (`intake.verifyKey`) with the published fingerprint; `intake.create` still refuses without that
  token. **This trusts the platform directory for the pharmacy-key association. It is not independent
  pharmacy-key verification:** a malicious or compromised origin could substitute a coherent key and read
  the plaintext of a public self-start request. The owner accepted that residual risk explicitly for the
  shared origin. The page states this limitation concisely, offers the pharmacy's telephone number, and
  does not label the directory key as verified. A preserved v2 `independent` pin is a stronger anchor: if
  the directory advertises a different key, the pharmacy is not installed as a selection, no cached token
  is used, and case creation, restart, save, submit and tracking all re-check the same anchor before any
  envelope. Unavailable directory or connector states are reported
  with a retry and create no form. A separate deployment decision is needed to change this policy.
- **`intake.verifyKey` semantics (protocol gate, not authentication proof).** The connector compares the
  submitted value with its own public fingerprint and issues a short-lived token that `intake.create`
  requires. (Staff sign-in no longer uses this token or any relay operation.) Because that fingerprint is published in the directory, any client — including
  the relay itself — can submit it and obtain a token; the public page does so automatically under the
  approved trust model. The token is therefore a protocol gate for the API, not evidence that a person
  authenticated the key, that a pharmacy conversation happened, or that a request is not automated.
  Staff sign-in moved to the pharmacy's own origin and does not request this token.
- **Synthetic test exception.** The unverified path used by tests exists only when **both** the relay and
  the connector set an explicit `allowSyntheticUnverifiedIntake` flag, which each validates only for a
  loopback origin; a production HTTPS configuration is refused. The page offers it only when the relay
  reports `synthetic-unverified`, labels it unsafe, and the form is marked synthetic; it cannot be
  mistaken for a production flow.
- **The delivered JavaScript is trusted.** A compromised relay origin or build can read plaintext before
  encryption and bypass any page check, so the key-bound anchors (invitations, preserved independent
  pins, tracking links) protect their flows only while the executed first-party code is honest;
  directory-trusted public entry relies on the origin itself; staff entry is the pharmacy origin. Controls are: first-party versioned
  assets, CSP without third-party scripts, no inline script, and a reviewed release process.
  Cryptography does not solve a malicious browser or a compromised pharmacy endpoint.
- TLS is still required; the envelope is defense in depth, not a replacement for HTTPS.

## Accountless intake

1. The patient lists and searches the public directory on `/intake.html` (name, city or phone; the phone
   is optional). The relay returns only active, verified pharmacies with a published key, bounded and
   rate limited; the patient confirms the exact pharmacy. The list is not an eligibility or
   authentication statement, and no credential or identity travels through discovery.
2. Before any case exists, the connector requires a key-verification token: `intake.verifyKey` compares
   the submitted value with the full 32-hex public fingerprint and `intake.create` refuses without the
   resulting token. That value is public in the directory, so the token is a protocol gate, not proof
   that the patient authenticated the key or called the pharmacy. Under the owner-approved trust model
   the public page submits the directory fingerprint automatically. Staff sign-in does not request this
   token any more. (A loopback-only synthetic flag can bypass the token for tests.)
   `intake.create` then creates a transient case and a 32-byte capability (stored hashed), valid 15 minutes
   by default and configurable between 1 and 60 minutes. There is no sliding extension: a staff member
   must explicitly extend, which revokes the old capability and issues exactly one new one.
3. Draft saves are revision-guarded and operation-idempotent. A stale save opens an explicit conflict
   choice; nothing is silently overwritten. The prior-file answer is required on every path to case
   creation, including Back from that step, and a `no`/`unsure` answer needs the explicit second
   continue. The final review names the exact recipient (pharmacy name,
   address, phone), shows the answer summary with edit/back, and the send action is labelled with that
   pharmacy. The UI label is guidance: the connector enforces the case's tenant and the exact revision,
   and a changed selection starts a new case instead of reusing the old one.
4. **Send to the pharmacy** requires explicit consent, a name and a callback telephone number. The page
   freezes the exact reviewed payload with its recipient/capability/revision binding when Send is chosen,
   so an edit or navigation during the drain/first await cannot change what is transmitted; it revalidates
   the lifecycle immediately before sealing. The exact payload is normalized once, hashed and committed in
   one transaction into the authoritative consultation database as a `submitted` case owned by that
   pharmacy, with `original_source = 'public-intake'`. The clinical row also records the originating
   intake case. A durable receipt is written in the intake database before the clinical write; a retry
   with the same submission id reconciles a crash after the commit and can never create a second case.
   A submission id is one exact operation: every submit/recovery/finalization path requires the same
   pharmacy, the same canonical payload hash and the same originating case. The identifier contract is
   one shared rule (16–128 characters of `[A-Za-z0-9_-]`, with a 64-hex payload hash): the connector,
   the consultation service, the encrypted export, row validation and restore all accept exactly that
   range and preserve the value byte-for-byte. A present value that fails it refuses the whole restore
   rather than being silently nulled, because a dropped id would let the same operation commit twice. A request that can prove a
   case (live, expired or revoked capability) must match it, so a revoked capability cannot claim
   another case's submission; an unknown capability proves none and cannot bypass a known case's
   authorization. A live/restored form, a missing temporary form or a partial cross-store commit that
   names that id for anything else receives a bounded `submission-conflict` before any receipt, tracking
   link, case status or clinical row is touched; an identical original operation is finalized exactly
   once. Rows written before the originating-case column existed have no recorded origin: they **fail
   closed** as `intake-reconcile-required` for manual pharmacy reconciliation, and are trusted only when
   a durable committed intake receipt proves the same case, submission id, payload hash and
   consultation. A NULL origin is never a wildcard, never guessed and never backfilled. The form
   capability is revoked only after the receipt is confirmed.
   The final action is refused unless the exact pending submission id and payload can be written to and
   read back from tab session storage; otherwise nothing is transmitted and the reviewed answers stay on
   screen with honest guidance (no localStorage or server fallback). That record blocks autosave and case
   replacement and is replayed byte-for-byte until the connector answers. Only a confirmed receipt, or the
   connector's authoritative `intake-unsent`, clears it — and only `intake-unsent` offers a new form with
   the reviewed answers. The connector reconciles the durable `intake_submissions` intent (pharmacy,
   payload hash, case) before the clinical ledger, so an accepted operation that may still commit
   (`prepared`/`committing`/`failed`) answers `intake-reconcile-required` instead of `intake-unsent`.
   `intake-unsent` is decided only for a request whose (revoked or expired) capability proves its own
   case, when that case is terminal (revoked/expired) and both ledgers are empty for the exact id; this
   covers the first Send after the form deadline and every exact retry alike, so an expired form cannot
   loop on `intake-expired`. It writes nothing. An unknown capability proves no case, so a caller that merely knows an id gets the
   same bounded `intake-reconcile-required` whether or not the id exists, and allocates no durable row:
   an id alone cannot reserve, pre-empt or cancel an operation. No abort/tombstone table is written.
   `already-submitted`/`submission-conflict` is terminal and asks the patient to contact the pharmacy. A post-commit receipt-write failure, an opening/decoding error, a transport
   failure or any unknown code keeps the exact operation pending: it may follow a successful commit, so
   it is never reported as "unsent" and never replaced automatically.
5. Temporary forms are a separate SQLite file with a narrow API. Cleanup deletes expired/revoked cases
   after a grace period, but **never** a receipt that is `prepared`, `committing` or `failed`, and it
   keeps the expired capability of such an accepted operation so the patient can still finalize it.
   A normally submitted case keeps its working answers in the transient case row until the configured
   `receiptRetentionDays` (1–365, default 30); past that, **all** transient answer copies are cleared
   (both case answer columns and any residual receipt payload) and the case is deleted once no
   still-valid tracking link needs its minimal status/locale metadata. Tracking has its own configured
   lifetime, independent of receipts. The answers remain in the authoritative clinical record (and in
   encrypted pharmacy backups, which follow the pharmacy's backup retention). Housekeeping also expires
   an abandoned editable draft at its own `expires_at` plus the existing grace period without waiting
   for a patient visit, and never discards a case with an unresolved receipt. After cleanup, the clinical ledger still answers an exact replay read-only; a
   NULL-origin legacy row then fails closed to manual pharmacy reconciliation.
6. The staff dashboard shows the patient name and a bounded single-line description for each submitted
   case (explicit requirement), with the full detail only in the authorized case view. Answers, notes,
   transcript and laboratories are not in the worklist payload or in tracking.
7. Tracking is a separate read-only capability: status, pharmacy contact and a confirmed callback
   window when one exists. No name, answers, notes, consultation id or staff identity. The link carries
   the exact key id of the session that issued it; the page requires directory label = derived
   fingerprint = link value before sending the bearer, and refuses a legacy link that has no key id.
   Unknown, expired and revoked tokens answer identically. Tracking retention has **no default**: a
   deployment must set `trackingTtlMs` explicitly; otherwise tracking is unavailable rather than holding
   health-related status forever.

## Staff application (pharmacy-local, superseding the central workspace)

Staff sign-in and every staff operation are served by the pharmacy's own HTTP application at its own
HTTPS origin, reached through the outbound tunnel. The central `/staff.html` is a **discovery page
only**: it lists verified pharmacies that published a `staffOrigin` and navigates the browser there. It
contains no password field, no workspace script and no session.

- Plain username + password verified on the pharmacy server (salted scrypt), with rate limits,
  pharmacy/role binding, host-only `HttpOnly`/`SameSite=Strict` cookies (`Secure` on HTTPS), CSRF and
  origin checks, 8-hour sessions and revocation.
- Password reset is a local pharmacy-admin-authorized single-use expiring code; owner recovery is a
  local operator CLI procedure. No central reset endpoint and no email provider.
- All staff surfaces (queue, case, notes, assistance, labs, review, follow-ups, calendar, invitations,
  public-intake management, profile, reports, encrypted backup/restore) run against the local database.
- The in-pharmacy QR invitation remains case-bound, short-lived and revocable and opens a form-only phone
  page. New links are generated on the pharmacy's own origin; already-issued relay links remain
  capability-bound until expiry/revocation.
- The relay and connector accept no `staff.*` operation. The former encrypted staff session table,
  key-verification gate and relay request/response lifecycle are not mounted; their removal is recorded
  in `docs/local-staff-app.md`.

Local physical access remains supported for pharmacy workstations; a relay-less deployment keeps the
same staff application, with a read-only public profile until a relay publishes the origin.

## Pharmacy onboarding and impersonation controls

Approval is a single transactional gate: the operator CLI re-loads the current registration, evidence,
owner status, mismatches, target identity, connector and exact pending key and re-runs every blocker
before writing the decision, so a concurrent re-review refuses rather than approves stale evidence.

A public `/register.html` form records a **claim only**: name, establishment address, submitted phone,
named pharmacist-owner, representative/role and contact. It creates no pharmacy, no directory row, no
staff account and no challenge; the response returns a reference and `phoneControl: "unverified"`. A
still-pending duplicate claim by phone is refused without revealing the other request.

Only a still-open (pending) claim blocks a new public request. An approved or denied request stays as
history, so a replacement/recovery can be submitted and reviewed separately; a new claim can never revoke
an existing approval just by naming the same phone, and the approved record is the unchanged audit trail.
Simultaneous duplicate pending claims are closed by a unique partial index as well as the read check.

The operator then, in this order:

1. issues a single-use enrollment token (`enroll`) for the existing establishment. At this point the
   pharmacy need not be verified yet, but a pending reviewed claim must exist for its phone; the
   connector publishes its key as **pending** (not directory-visible);
2. records independent evidence (`registration-review`): an https source URL, retrieval date, stable
   facility identity, the establishment name/address/city/postal-code/official phone from an
   independent official listing, and the named pharmacist-owner's current OPQ status. NAPRA notes that
   Québec licenses pharmacist owners rather than premises
   (`https://www.napra.ca/fr/ressources/pharmacies-en-ligne/`), and the OPQ member directory
   (`https://www.opq.org/trouver-un-pharmacien/`) is a member lookup, not a complete real-time
   facility/phone catalogue and has no documented machine API (both retrieved 2026-11-17).
   Claim/evidence differences are reported, never auto-cleared;
3. approves (`registration-approve --connector … --key …`) only with a licensed-owner status, matching
   claim/evidence fields, a matching representative and an independent callback to the official number
   (time, reviewer, reference, authority). The approval records **the exact pending connector and the
   key id derived from its published JWK**, bound to the pharmacy id and the reviewed establishment
   identity. A target with the same phone but a different name/address/city, or a key that is not the
   one whose JWK fingerprint was checked, is refused;
4. publishes that key (`approve-key --connector … --key … --request …`). The store refuses any key other
   than the recorded pair **without consuming** the approval; the approval is consumed by the one key it
   authorizes. `connector-intent` semantics are enforced: `initial` only while the pharmacy has never had
   an approved key (historical, independent of current visibility/revocation/retirement),
   `replacement`/`recovery` only when it has. A revocation therefore never restores initial eligibility;
5. verifies (`verify --request …`), which requires the approved request, **the key approval it actually
   consumed**, that exact connector+key still being the live approved directory binding (recomputed JWK
   fingerprint included), and a live record still matching the reviewed identity. The fingerprint
   preflight is not write authority: one synchronous store transaction re-reads every authority input,
   binds the fingerprint to the exact re-read JWK, and writes `active`/`verified_at`. An approved but
   unconsumed request, a historical key or a superseded connector can never activate, and a replacement,
   revocation or identity change during the preflight is refused. Re-running the same exact binding is
   idempotent.

A replacement or recovery key does not displace the directory's working key before approval, and a
credential-holder cannot make it public alone. Publication and approval re-read the current connector
and pharmacy inside their synchronous write transactions: a revocation that lands during the HTTP
fingerprint preflight refuses the publication without resurrecting a retired key, consuming the
reviewed decision or revoking the working connector. Same-key republication is idempotent and keeps its
approval. **One approved connector per pharmacy:** when a replacement is approved on a different
connector, the superseded connector is revoked in the same transaction (credential and keys), so it can
no longer poll for, answer or publish for that pharmacy. A connector poll re-reads its credential and
the live approved binding after every await and immediately before it claims or returns anything, so a
poll that was already waiting when the replacement happened is refused (401) and receives nothing;
delivery is also restricted to envelopes addressed to the connector's current live key. A
same-connector key rotation keeps that connector's credential and authority, and a rotation observed
during a wait is picked up by the next authority read. Requests already delivered to the superseded connector were
encrypted to the old key and can only expire or be retried; they cannot be answered for the new key.
Response acceptance is its own transactional decision, not an artifact of handler ordering: the
credential snapshot and `touchConnector` are advisory, and `/connector/responses/:requestId` re-reads
inside one synchronous `BEGIN IMMEDIATE` the current unrevoked connector and credential hash, the
request's pharmacy, its `pending`/`delivered` unexpired state and the connector's ownership of an
approved key matching the request header's `keyId`, then writes the ready state and ciphertext in that
same transaction. A revocation or replacement that commits while a response waits therefore refuses it
(401) and leaves the request pending with no payload or timestamp; a late answer to an already-delivered
request stays valid for the same still-live connector across a same-connector key rotation.
Preserved independent pins and key-bound links refuse a changed key.

No OTP/SMS/voice provider is configured, so no challenge is sent and phone control is never reported as
verified. A changed owner or official phone, a published directory edit, duplicate/shared numbers and a
changed connector key require a fresh review. Audit rows keep public establishment facts, reviewer
identity and status only. The synthetic demonstration pharmacy is demo-only and is not evidence of this
process.

## Pharmacy profile

The local `staff.profile` route returns the current profile and whether the local pharmacist role may
edit it. Only that role may update fax, timezone, weekly hours, closed days and the
directory-publication flag. Validation rejects impossible hours, an invalid timezone or phone, and
duplicate/out-of-range closed days; the fax is stored locally and is never transmitted automatically.
The reviewed public identity (name, address, city, postal code and phone) cannot be changed here: the
connector refuses it before the local commit with an explicit error and keeps the typed draft, and the
relay store independently refuses the same protected change on its authenticated connector-profile
route, because a connector credential is not a verifier.
The profile writer and the record-maintenance writer re-read the verified identity and compare protected
fields inside one synchronous write transaction, and activation does the same, so a profile edit racing
an activation is refused after the activation commits and a profile change committed first makes
activation refuse the reviewed identity mismatch. A genuine identity change needs a fresh registration
review and activation, so the directory, the patient's final confirmation and tracking cannot silently
diverge from the reviewed record. Local status
still exposes the connector fingerprint for support and optional comparison; it is not a sign-in
requirement.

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
