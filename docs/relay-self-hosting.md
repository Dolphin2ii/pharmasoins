# Self-hosting the relay (fork operators)

Status note (2026-11-17): staff sign-in and staff operations are **not** served by the relay. The relay
publishes each verified pharmacy's exact `staffOrigin` (operator command
`relay/cli.mjs set-staff-origin --config <file> --pharmacy <id> --origin https://<host>`) and
`/staff.html` is a discovery/redirect page. The pharmacy serves the staff application itself over an
encrypted outbound tunnel; the relay never proxies that origin or terminates its TLS. See
[local-staff-app.md](local-staff-app.md). Relay limits no longer include a large staff-backup bound.


Status: documented path; no deployment, repository fork, DNS record or certificate was created.

## What you run

The relay is one Node process (`relay/server.mjs`) plus a SQLite state file. It serves the static
intake page (`site/intake.html`, `site/intake.js`, `site/intake.css`) and the shared browser modules
(`clinical/shared/envelope.mjs`, `clinical/shared/ics.mjs`). It needs an HTTPS origin, ideally with a
CDN or reverse proxy in front.

`relay/v1` endpoints:

| Method | Path | Purpose |
|---|---|---|
| GET | `/relay/v1/health` | liveness and honest capability flags |
| GET | `/relay/v1/directory?phone=` | verified participating pharmacies by normalized phone |
| GET | `/relay/v1/directory/:id` | one pharmacy for a tracking link |
| POST | `/relay/v1/requests` | submit one opaque envelope (bounded, rate limited) |
| GET | `/relay/v1/responses/:id` | fetch the opaque response once; one-time poll capability in `x-relay-poll` header |
| POST | `/relay/v1/enroll` | one-time connector enrollment |
| GET | `/relay/v1/connector/inbox` | authenticated connector long-poll |
| POST | `/relay/v1/connector/responses/:id` | authenticated connector response |
| POST | `/relay/v1/connector/key` | publish/rotate a connector public key |
| POST | `/relay/v1/connector/profile` | publish directory contact fields |

## Steps

1. Copy the repository to the host that will run the relay. Create a state directory owned by the
   service user (mode `0700`).
2. Write a relay configuration (no defaults are accepted):

```json
{
  "stateDir": "/var/lib/aipharmagent-relay",
  "publicOrigin": "https://relay.example.org",
  "port": 27136,
  "host": "127.0.0.1",
  "demoNotice": "Fictional demonstration only — no real pharmacy or patient data",
  "limits": { "bodyBytes": 131072, "inflightPerPharmacy": 32, "requestsPerMinutePerIp": 60 }
}
```

`demoNotice` is optional. When set, the public intake/discovery pages show it as a plain-text
banner before any data entry. It is a label for a fictional test deployment, not a security control:
it cannot enable any unverified path, and it is rejected if it contains markup or control characters.
Leave it unset for a real deployment.

If the relay shares an origin with a co-hosted local workspace, keep the central invite page's imports
on the relay paths (`/relay/v1/central/…`). The generated `site/invite-central.js` (built by
`scripts/build-central-pages.mjs`) exists for exactly that case; do not route `/consultation/assets/*`
to the relay, because that path belongs to the local workspace. There is no central staff workspace
script to generate or serve.

3. Start `node relay/server.mjs --config relay.json` under your service manager. Terminate TLS at the
   reverse proxy or the proxy must set `X-Real-IP` only for a trusted peer (the relay trusts the same
   `AIPHARM_TRUSTED_PROXIES` list as the rest of the project). **Do not** terminate or proxy a
   pharmacy's staff origin at this proxy; that TLS ends on the pharmacy server.
4. Copy `site/intake.html`, `site/intake.js`, `site/intake.css`, `site/staff.html`,
   `site/staff-discovery.js`, `site/invite.html`, `site/invite-central.js`, `site/register.html`,
   `site/register.js` with the relay. The relay serves the discovery page and shared invite assets;
   keep one origin. Regenerate the central invite shell after editing the shared page with
   `node scripts/build-central-pages.mjs`. Publish each pharmacy's own staff origin with
   `relay/cli.mjs set-staff-origin`.
5. Pharmacy onboarding is a manual, evidence-backed approval. A pending request cannot activate a
   directory entry and no challenge is sent until a channel/provider is configured:

```
# The pharmacy submits /register.html (or the operator records the same fields).
node relay/cli.mjs add-pharmacy --config relay.json --id pharmacie-x \
  --name "Pharmacie X" --phone "514 555 0100" --address "1 rue X" --city "Montréal"
node relay/cli.mjs registration-list --config relay.json --status pending
# Enroll before approval: the approval records the exact pending connector and its JWK-derived key id.
node relay/cli.mjs enroll --config relay.json --pharmacy pharmacie-x --ttl-minutes 15
# The pharmacy runs the connector enroll step (below); it publishes its key as pending.
# Record separate independent evidence: the named pharmacist-owner's OPQ member status/identity from the
# OPQ member lookup, and the establishment name/address/city/postal/official phone from an independent
# official listing. OPQ is not a complete facility/phone registry.
node relay/cli.mjs registration-review --config relay.json --reference reg_… \
  --owner-name "Marie X" --owner-license <opq-reference> --owner-status verified-current \
  --owner-source-url https://www.opq.org/trouver-un-pharmacien/ --owner-retrieved-at 2026-11-17T00:00:00Z \
  --facility-id <independent-facility-reference> \
  --official-name "Pharmacie X" --official-address "1 rue X" --official-city "Montréal" \
  --official-postal "H0H 0H0" --official-phone "514 555 0100" \
  --establishment-source-url https://<independent-official-listing>/pharmacie-x \
  --establishment-retrieved-at 2026-11-17T00:00:00Z --reviewed-by operator-a
# Approve only after an independent callback to the official number confirms the representative's
# authority, the exact target pharmacy/identity and the exact pending connector and key. The live pharmacy
# record must match the reviewed name/address/city/postal/phone.
node relay/cli.mjs registration-approve --config relay.json --reference reg_… \
  --pharmacy pharmacie-x --connector <connector-id> --key <32-hex-key-id> \
  --callback-at 2026-11-17T14:00:00Z --callback-by operator-a \
  --callback-reference callback-2026-11-17-001 --representative "Marie X" --authority owner \
  --connector-intent initial
# Key publication and approval are also re-read inside their store transactions: a connector revoked
# during the HTTP fingerprint preflight cannot publish, resurrect a retired key or consume the approval.
# The approval is re-derived inside one store transaction from the CURRENT registration: evidence,
# owner status, claim/evidence mismatches, target identity, connector and exact pending key are
# re-loaded and re-validated before the decision is written. A concurrent re-review that makes the
# evidence ineligible refuses the approval instead of approving stale evidence.
# Publish exactly that reviewed key. A different key is refused and does not consume the approval.
node relay/cli.mjs approve-key --config relay.json --connector <connector-id> \
  --key <32-hex-key-id> --request reg_… --operator operator-a
node relay/cli.mjs verify --config relay.json --id pharmacie-x --request reg_…
# Activation additionally requires that this reference's key approval was CONSUMED by exactly the
# connector+key that is now the live approved directory binding for this reviewed pharmacy. An approved
# but unconsumed reference, a historical key or a superseded connector is refused
# (registration-key-approval-required / connector-key-approval-mismatch / connector-approval-mismatch).
# The JWK fingerprint is derived before the write, but the write is one synchronous store transaction
# that re-reads the approval, identity, connector and exact key material. A replacement or revocation
# that lands in between is refused instead of activating a stale reference. The connector profile route
# and record maintenance use the same synchronous re-read/write pattern, so a profile identity change
# racing activation is refused rather than applied to the newly verified record.
```
   `registration-deny --reference … --reason …` closes a request. The official phone is never taken
   from the applicant's claim alone, and a mismatched claim/evidence pair cannot be approved. Dates
   must be real UTC instants (no `2026-02-30` rollover). A second key (rotation, restore or
   re-enrollment) needs its own reviewed request for the same pharmacy with `--connector-intent
   replacement` or `recovery` (never `initial` once a key has ever been approved, including after a
   revocation), then `approve-key` with that new reference; the old approved key keeps serving until
   then. Reusing the consumed request answers `registration-approval-consumed`; approving on another
   connector revokes the superseded connector's credential in the same step (a same-connector rotation
   keeps it). Only a still-pending claim blocks a new public `/register.html` request, so an approved
   establishment can submit a replacement claim for separate review; that claim never revokes the
   existing approval by itself.
   A reviewed identity change is applied only through the explicit operator path: `deactivate --id …`
   (which drops `verified_at` and the directory entry), `add-pharmacy` with the new identity, a fresh
   review/approval whose evidence matches it, then `verify --request …`. `add-pharmacy` on a still
   verified pharmacy is refused with `pharmacy-identity-review-required`.

6. The printed enrollment token is single use. The pharmacy operator runs
   `node connector/cli.mjs enroll --config connector.json --token …` on the pharmacy server. The
   connector generates its own private key locally, exchanges the token for its own revocable
   connector id/secret, and publishes only the public key — pending operator approval of that exact key
   (step 5). An authenticated connector cannot make a replacement key public by itself.
7. Revoke a connector with `relay/cli.mjs revoke-connector --connector <id>`; its key disappears from
   the directory immediately and its next request is refused.

## Directory and verification rules

- Only a pharmacy with `active = 1`, a non-empty `verified_at` and a live published key is routable.
- A connector may update its own published name/address/city/postal/phone only through an approved
  re-review; the connector refuses those changes locally before saving, and the relay store refuses the
  same protected identity on the authenticated profile route, so a stolen connector credential cannot
  rewrite it either. It cannot set `active` or `verified_at`; those are operator actions.
  Hours/fax/timezone/closed days remain ordinary settings.
- A replacement connector key is published as pending and is not directory-visible until the operator
  approves that exact key under an approved, unconsumed registration that recorded that connector and key
  id with a matching intent; the previous approved key keeps serving. Approving on a different connector
  revokes the superseded transport; one approved connector per pharmacy.
- Deploying the registration page requires proxying `/register.html` and `/register.js` from the relay
  alongside the intake/staff/invite pages; without those allowlist entries the CTA will 404. No live
  routing was changed by this candidate.
- Email domain or a phone number alone is not verification. In Québec, OPQ licenses pharmacist owners
  rather than premises (NAPRA notes this Quebec difference:
  `https://www.napra.ca/fr/ressources/pharmacies-en-ligne/`, retrieved 2026-11-17), and the OPQ member
  directory (`https://www.opq.org/trouver-un-pharmacien/`, retrieved 2026-11-17) is a member lookup, not
  a complete real-time facility/phone catalogue with a documented machine API. Verify the named
  pharmacist-owner's current OPQ status, take the establishment address/official phone from an
  independent official establishment/banner listing, then confirm the representative's authority and
  connector intent by an independent callback to that number. Record source URL, retrieval date and
  stable facility identity; do not store identity documents or claim regulatory certification. Phone
  control alone, a submitted phone number, a self-attested profile or an imported account is not
  authority. OTP/voice delivery remains unavailable until an approved provider is configured, so the
  challenge state stays `unverified` and manual callback review is the honest path. Verified phone
  changes, a change of owner, directory publication and duplicate/shared-number claims need a fresh
  review; the synthetic demonstration pharmacy remains demo-only and is not a real verification.

## Operational notes

- Envelopes expire whether or not they are collected; the relay deletes expired rows every minute.
- The relay stores credential **hashes** and public keys, never secrets. Do not enable request-body
  logging at the proxy: a body is ciphertext, but logging it still creates a retention problem.
- A reload or restart loses no state and needs no migration for the current schema; back up the relay
  state file (directory, enrollments, keys) as ordinary configuration data.
- Changing the relay origin is a configuration change on both sides. Existing browsers have pinned the
  pharmacy key, not the relay origin, but an origin change is an operational decision that must be
  communicated to pharmacies.
- Update integrity: the intake page is first-party code. Keep CSP as delivered (no third-party script,
  no inline script), version assets with the rest of the site, and review every change that can read a
  plaintext form. A compromised relay origin can exfiltrate plaintext before encryption; no
  application-layer protocol can fix that.
