# Self-hosting the relay (fork operators)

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

`demoNotice` is optional. When set, the public intake and central staff pages show it as a plain-text
banner before any data entry. It is a label for a fictional test deployment, not a security control:
it cannot enable any unverified path, and it is rejected if it contains markup or control characters.
Leave it unset for a real deployment.

If the relay shares an origin with a co-hosted local workspace, keep the central pages' workspace
imports on the relay paths (`/relay/v1/central/…`). The generated `site/central-staff.js` and
`site/central-invite.js` (built by `scripts/build-central-pages.mjs`) exist for exactly that case; do
not route `/consultation/assets/*` to the relay, because that path belongs to the local workspace.

3. Start `node relay/server.mjs --config relay.json` under your service manager. Terminate TLS at the
   reverse proxy or the proxy must set `X-Real-IP` only for a trusted peer (the relay trusts the same
   `AIPHARM_TRUSTED_PROXIES` list as the rest of the project).
4. Copy `site/intake.html`, `site/intake.js`, `site/intake.css`, `site/staff.html`,
   `site/staff-central.js`, `site/invite.html`, `site/invite-central.js` with the relay. The relay
   serves the shared staff/invite assets and generated i18n/definition modules; keep one origin.
   Regenerate the central shells after editing the shared pages with
   `node scripts/build-central-pages.mjs`.
5. Create each pharmacy and verify it. A connector cannot activate itself:

```
node relay/cli.mjs add-pharmacy --config relay.json --id pharmacie-x \
  --name "Pharmacie X" --phone "514 555 0100" --address "1 rue X" --city "Montréal"
node relay/cli.mjs verify --config relay.json --id pharmacie-x
node relay/cli.mjs enroll --config relay.json --pharmacy pharmacie-x --ttl-minutes 15
```

6. The printed enrollment token is single use. The pharmacy operator runs
   `node connector/cli.mjs enroll --config connector.json --token …` on the pharmacy server. The
   connector generates its own private key locally, exchanges the token for its own revocable
   connector id/secret, and publishes only the public key.
7. Revoke a connector with `relay/cli.mjs revoke-connector --connector <id>`; its key disappears from
   the directory immediately and its next request is refused.

## Directory and verification rules

- Only a pharmacy with `active = 1`, a non-empty `verified_at` and a live published key is routable.
- A connector may update its own name/address/phone/timezone. It cannot set `active` or `verified_at`;
  those are operator actions.
- Email domain or a phone number alone is not verification. The operator must verify the pharmacy and
  the authorized representative through a separate, out-of-band process; this repository implements
  the enforceable flag, not the verification itself.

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
