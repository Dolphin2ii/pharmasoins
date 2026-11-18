# Pharmacy-local staff application over an encrypted outbound tunnel

Status: **implemented and deployed as a hosted synthetic demo at `https://demo.aipharmagent.com`;
not independently reviewed or clinically ready.** No real pharmacy, patient or production data is
used. The central discovery page links only the fictional demo pharmacy. The live demo's browser TLS
ends at the Cloudflare edge and the edge→origin leg is the existing encrypted Cloudflare Tunnel; the
application and database remain on the demonstration host. That is an explicitly labelled hosted
functional test, not pharmacy-local custody, frp route isolation or a blind relay. A real deployment
still targets pharmacy-side TLS termination and the gates below.

## What changed and why

The former staff path carried password sign-in and every staff operation as encrypted operations
through the shared central relay, gated by a short-lived key-verification token. That design kept the
relay as a request/response authority for staff work and required a custom authentication protocol.

The replacement:

- serves the staff application from the **pharmacy's own server**, reached through a standard
  encrypted outbound tunnel (for example frp in TCP/HTTPS passthrough mode);
- terminates browser HTTPS **only on the pharmacy server** — not at the relay, CDN or a central Nginx;
- keeps the staff account database, password hashes, sessions, reset codes, clinical records, backups
  and keys at the pharmacy;
- leaves `aipharmagent.com` (or a fork) as public discovery/home only: it publishes the pharmacy's
  exact staff origin and the browser then navigates there. It receives no credential, session, answer
  or clinical payload and sets no staff cookie;
- removes `staff.*` operations from the relay allowlist and from the connector's relay handler. The
  relay now carries only accountless intake/tracking envelopes and the in-pharmacy QR invite.

Because the application **is internet-reachable through the tunnel**, it keeps conventional web
security (TLS, host-only cookies, CSRF, origin checks, rate limits, authorization). It is not made
private by network topology.

## Topology

```
staff browser ──HTTPS──► pharmacy hostname ──outbound tunnel──► pharmacy server
                                  (TLS terminates on the pharmacy server)

patient browser ──HTTPS──► aipharmagent.com (static discovery + encrypted envelope relay)
                                      │ opaque envelopes (accountless intake / tracking / QR invite)
                                      ▼
                                 pharmacy connector (outbound long poll)
```

- The tunnel is a transport component, not a new cryptographic protocol in this codebase. This
  repository does not implement or install it.
- The relay publishes `staffOrigin` per verified pharmacy (`relay/cli.mjs set-staff-origin`). The
  central `staff.html` lists those origins and navigates the browser there. It has no password field
  and no staff workspace script.
- The pharmacy-local application is the existing consultation HTTP service, mounted by the connector
  at `/consultation/` with its staff routes, assets, backup and reporting surface.
- Patient-facing links that belong to the platform (pharmacy registration, public intake/tracking)
  are absolute: `/consultation/definition.js` publishes `relay.origin` from `config.relay.origin`,
  and the staff page builds `${relay.origin}/register.html` and `${relay.origin}/intake.html#t=…`.
  A relative path would 404 on a pharmacy-only origin, which serves no public site.
- The staff boot loads `/consultation/staff-i18n.js` (fr+en only, versioned, bounded cache) instead of
  the eight-locale patient catalog. All patient pages keep `/consultation/i18n.js`.
- The workspace toolbar carries one-click **Nouveau code QR (comptoir)**: create a `new-rx` case,
  issue its expiring case-bound invitation, open the case and focus the QR panel (SVG, readable link,
  expiry, copy, patient sheet, revoke). The patient sheet is a standalone page with no dossier or
  history; the scanned phone reaches `/consultation/invite#<token>` with a form-only session.

## Authentication and session model

- Ordinary username + password. The password is verified on the pharmacy server against a salted,
  one-way scrypt hash (the imported snapshot's 32-byte scrypt for bootstrap accounts, the service's
  local hash for locally-set passwords). No reversible encryption, telephone credential or login OTP.
- A successful login issues an opaque 256-bit session cookie: `HttpOnly`, `SameSite=Strict`,
  `Path=/consultation`, host-only (no `Domain`), `Secure` when the configured origin is HTTPS. Writes
  require the session CSRF header and an allowed `Origin`.
- Sessions expire after 8 hours, are revocable, and are bound to the current account, pharmacy, role
  and a session epoch. Disabling an account, resetting a password or using owner recovery raises the
  epoch, so cookies issued before that change are refused on the next request.
- Account lookup and password verification are local. The relay has no staff account table, no
  session and no reset authority.

## Forgotten passwords and owner recovery

Default policy (approved):

1. A pharmacist (the local administrative role) signs in and opens **Settings → Staff accounts**.
2. They generate a **single-use reset code** for another account of the same pharmacy. The code is
   displayed once, expires after one hour, is stored only as a SHA-256 hash, and is never emailed or
   placed in a URL. Self-targeting and cross-pharmacy targeting are refused with one bounded answer.
3. The recipient opens **Mot de passe oublié** on the pharmacy-local login page and chooses a new
   password (minimum 10 characters). A used, expired or invalid code answers identically. Expiry and
   single use are decided inside the store transaction, after the write lock, using a clock sampled
   there; the password change and epoch bump commit together.
4. The page states that no email is sent and that the pharmacy administrator must be contacted.

**Total administrator lockout** uses a local operator procedure, not the web:

```bash
# On the pharmacy server, as the OS administrator. Secrets are read from stdin only.
node clinical/consultation/staff-cli.mjs issue-recovery --db <consultation.sqlite> \
  --accounts <staff-accounts.json> --pharmacy <pharmacy-id>
# Print once; store offline, pharmacy-only, outside the backup folder and synced directories.

node clinical/consultation/staff-cli.mjs recover --db <consultation.sqlite> \
  --accounts <staff-accounts.json> --pharmacy <pharmacy-id> --username <admin>
```

- The recovery credential is independent of every password and of the backup encryption key. It is
  stored as a one-way hash in the pharmacy database, is single-use, and is refused on replay.
- It is never accepted by an HTTP route, the relay or support. Rotation is a new `issue-recovery`
  run; the previous credential stops working immediately.
- Bootstrap of a locally-owned password for an imported account uses
  `staff-cli.mjs bootstrap ...`. This is the explicit migration path from the imported Réclamacie
  snapshot; it does not copy or reuse another project's runtime credential.

## Backup, restore and keys

- Encrypted pharmacy backup payload version 3 adds the pharmacy-local authentication state: staff
  credential hashes, role, disabled state, session epoch and the recovery credential hash (never a
  plaintext password or the credential itself).
- A restore into the same pharmacy restores records and login authority (pending reset codes are
  discarded, session epochs are raised and the restored recovery credential is marked used, so the
  owner must rotate it locally); the ciphertext is bound to
  the tenant and key, and a wrong key, wrong tenant, tamper, malformed auth block or unknown payload
  version is refused before any write. An older backup without the auth block leaves the current
  local accounts untouched.
- Backup keys and the offline recovery credential are pharmacy-held and never escrowed centrally.
  Restoring an accepted clinical record never destroys it; rollback must not empty the authoritative
  database.

## Tunnel and TLS requirements (deployment, not implemented here)

Use an established component (e.g. frp `https2https`/TCP passthrough) after verifying the chosen
version's current documentation. Do not add a shared node token or a project-wide tunnel credential.

Required properties:

- One **outbound** connection per pharmacy; no router port forwarding, public pharmacy IP or inbound
  firewall hole.
- Each pharmacy's tunnel identity may claim **only its exact assigned hostname**; duplicate bindings,
  a second client claiming the same route, or a route for another pharmacy must fail closed. Route
  assignment, replacement and revocation are operator procedures and must be tested for the chosen
  component/version; this repository does not assume tenant isolation from a shared token.
- TLS terminates at the pharmacy application's reverse proxy/OS. The relay/CDN must **not** terminate
  or proxy the staff origin. A wrong certificate chain or hostname fails closed at the browser.
- The connector configuration (`tunnel: { provider: "frp", assignedHostname: ... }`) refuses a public
  origin that is not the assigned hostname and reports `routeIsolationVerified: false` until the
  operator actually verifies it.
- Keep physical/local access working when the tunnel is down (loopback or LAN origin). The remote
  browser gets a clear offline/retry error; there is no hidden central clinical fallback.

## Windows and encryption at rest

- One installation per pharmacy on its Windows server; no workstation installation.
- The reference runtime remains Linux-tested only. A Windows service, ACLs, installer and a physical
  restore drill are **unverified**.
- The data volume (database, WAL, journals, temporary files) must be encrypted with the OS-supported
  volume encryption, and consistent encrypted backups must use pharmacy-held independent keys.
  Volume encryption does not protect a compromised unlocked endpoint or in-memory plaintext.
- `/connector/status` reports these gates explicitly and keeps `clinicalReady: false`,
  `realPatientData: false`. Do not turn on disk encryption or change live OS accounts from this
  repository's test suite.

## Migration and rollback

- Old relay-mediated staff sessions and key-verification tokens are no longer accepted: the relay
  rejects staff operations and the connector has no staff dispatcher. No conversion of live staff
  cookies is performed; staff sign in again at the pharmacy origin.
- Imported Réclamacie accounts remain a bootstrap mapping. Preserve valid pharmacy+role bindings; set
  local passwords explicitly with `staff-cli.mjs bootstrap` (synthetic first), and disable or remove
  accounts that must not sign in. Imported accounts are not silently modified.
- No live data/schema mutation and no dual-write/clinical fork. Schema changes are additive
  (`staff_credentials`, `staff_password_resets`, `staff_recovery`, `staff_auth_audit`; payload
  version 3).
- Old central staff links (`/staff.html`) now resolve to a discovery page; bookmarks are not silently
  redirected to another pharmacy. Exact production domains/origins are the owner's decision.
- Rollback: restore the previous source tree and configuration; the local app remains usable, and the
  additive tables are inert if unused. Do not delete accepted clinical records. Do not re-enable a
  relay staff path as a temporary fallback.

## Hosted synthetic demo deployment (2026-11-17)

- Origin: `https://demo.aipharmagent.com/` → `/consultation/staff`. DNS is a proxied CNAME to the
  existing Cloudflare Tunnel; the edge certificate covers `*.aipharmagent.com` (verified, no bypass).
  The tunnel has one added ingress rule for this hostname; all pre-existing rules were retained and
  compared. NPM has one host-scoped `proxy_host/12.conf` serving `/` (honest notice) and
  `/consultation/` (plus the backup upload bound) to the app; `/connector/status`, config and unknown
  paths are 404. The app binds a private Docker-bridge address for the colocated terminator; it is not
  public. No zone-wide SSL mode change, new provider/cost, origin private key or real pharmacy was added.
- Runtime source `6e792c8` deployed to `/opt/aipharmagent-relay` and
  `/opt/aipharmagent-demo-connector`; source dirs and the public webroot allowlist were byte-compared.
  Only relay and demo connector were restarted; collecte was untouched.
- Private backup before change:
  `/root/.config/aipharmagent/release-demo-20261117T171002Z/` (quiesced runtime/config/DB tar with
  SQLite integrity checks, prior NPM/tunnel/DNS state). Rollback removes the demo DNS/ingress/NPM host
  and restores the previous trees; additive tables and accepted synthetic records are preserved.
- Live checks: trusted certificate and redirect; wrong/right login, cookie flags, CSRF, cross-origin,
  logout/session invalidation, private-path denials; central discovery → demo origin; full synthetic
  patient intake to receipt/tracking; QR form-only phone page; desktop and 390 px. Admin reset/owner
  recovery and callback/calendar remain local-fixture or unexercised live. `frp`, Windows, volume/ACL,
  restore drill, independent review and real-patient use remain open.

## Verification actually run (synthetic)

- `npm test` **919/919**, `npm run check` exit 0, `git diff --check` clean on this tree.
- `test/staff-local-auth.test.mjs` (9 tests): right/wrong login and cookie flags; cross-origin refusal;
  single-use expiring admin-issued reset; self/foreign/pharmacist-only refusals; reset invalidation of
  live sessions; disable/enable; concurrent single consumption; expiry after the lock; owner recovery
  single use + no HTTP route + audit redaction; bootstrap binding; encrypted backup restore of auth;
  rate limiting; private route/static-file denial.
- `test/local-app-tls.test.mjs`: real HTTPS through a byte-forwarding tunnel model; the forwarding hop
  sees TLS records only (no request line, field name or synthetic password); wrong hostname and
  missing trust fail closed; the forwarder has no TLS context.
- `test/relay-response-authority.test.mjs` (4 tests): including a response that waited behind an
  independent SQLite write lock past the request expiry — refused 409, request pending, no payload,
  header or `responded_at`; the clock is sampled after the lock.
- `test/relay-e2e.test.mjs` (6 tests): staff authentication local; relay refuses `staff.*`; relay
  stores no password/name/answer/session; directory origin assignment refuses duplicates; QR invite
  still works.
- Browser: `relay-intake-browser.mjs` **130/0**, `consultation-browser.mjs` **378/0**,
  `browser-check.mjs` **131/0** (local login, local reset flow, QR, tenant isolation, patient flows).

Not proven: a real frp run and route-isolation test, a Windows service/ACL/restore drill, volume
encryption, real DNS/CA certificates, independent security/cryptographic review, qualified locale or
clinical review. Do not describe any of those as done.

## Wave 3 staff flows (2026-11-18, local; not deployed)

- The dashboard is schedule-first with `Horaire | Patients | Historique`, a 420 px quick editor and a
  month calendar; the full dossier replaces the view.
- A patient who cannot use the QR form is served without it: `Mode saisie technicien` on a counter or
  phone case opens `Soumettre pour le patient (personnel)`, which requires the recorded patient
  consent, stores the staff actor/time and the pre-entry baseline, and labels the provenance
  `staff-assisted-submission`. The pharmacist review and completion are unchanged and still required.
- `Associer à un dossier patient` links a case to an existing dossier only after an explicit choice;
  dossiers are opaque tenant-local ids and matching identity fields are never merged automatically.
- Attachments are bounded per tenant so the encrypted export can always restore them; the public proxy
  must allow the bounded document upload (3 MiB) for the pharmacy origin.

## Deployed state (2026-11-18, synthetic demo)

- Live assets are served from the two pharmacy services only: `aipharmagent-relay` and
  `aipharmagent-demo-connector`, with the public pages mirrored in `/root/npm/data/aipharmagent.com/`.
  The staff app cache version is `?v=20261118w8`; central intake assets are `20261118-ux-5`.
- Live Playwright verification on `demo.aipharmagent.com` and `aipharmagent.com`: 75 checks, 0 failed
  (QR counter journey, staff-assisted submission, phone slot, public self-booking, security negatives,
  responsive widths). Synthetic data only; `clinicalReady:false`, `realPatientData:false`.
- The demo document upload is proxied with a bounded 3 MiB `documents` location while every other route
  keeps the 64k default. Rollback material is under `/root/.config/aipharmagent/release-wave3-*`.
