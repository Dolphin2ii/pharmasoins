# Pharmasoins central relay — Cloudflare target

Status: **deployed to the Pharmasoins Cloudflare account (synthetic-only); last Worker deploy 2026-11-22,
production version `70ffffae-0957-427c-ad85-32cb8568ab52`, preview `8f2054b9-b84f-40c1-b006-12860a44d2af`.**
Production and preview D1 databases, Durable Object namespaces, the Worker and its cron exist. The
**Git-linked project `pharmasoins-git`** (production branch `main`, build `npm run build:pages`) serves
`pharmasoins.ca` and `www.pharmasoins.ca` since the 2026-11-22 cutover; the old `pharmasoins` project is kept
**domainless** as the rollback. `MCP_ORIGIN=https://mcp.pharmasoins.ca` is set on `pharmasoins-git` and that
tunnel is live. `OPERATOR_TOKEN` is unset, so the admin API fails closed. **Local source is ahead of
production:** the `originAllowed` fix (connector CLI/enrollment POSTs send no `Origin`) and the Worker
hardening described below are committed but **not deployed**; `pharmasoins-relay` still runs `70ffffae`
until a `wrangler deploy` is approved after re-review. The public site is the static Pages build; no clinical
database, no pharmacy key and no DKG data is on Cloudflare.

## What this is

- A Worker (`worker/index.mjs`) that serves `/relay/v1/*` with the existing browser API names and status
  codes.
- D1 for the public directory, registration/approval evidence, enrollment tokens (hash only), connector
  credentials (hash only), published public keys, key approval/retirement, terms acceptances and a
  routing index.
- One SQLite-backed Durable Object per pharmacy (`PharmacyRelay`) for durable, expiring encrypted
  envelopes and one-time response consumption.
- A hibernating WebSocket transport for connectors (`GET /relay/v1/connector/socket`). The existing
  HTTP inbox remains available for compatibility. The connector chooses `relay.transport: "http"` or
  `"websocket"` explicitly; there is no silent fallback.
- A bearer-only operator admin API and `relay/cloudflare-cli.mjs`. No public unauthenticated admin.

## Option A — Zero-knowledge remote access (/api/remote-vault/*)

Option A is the opt-in, zero-knowledge remote vault mirror served by
`functions/api/remote-vault/[[path]].js` on the Git-linked Pages project `pharmasoins-git`. It stores
only opaque salted auth verifiers, SHA-256 email hashes and client-encrypted AES-GCM blobs; the server
never sees the vault passphrase, keys or plaintext. Until `REMOTE_VAULT_DB` is bound,
`GET /api/remote-vault/status` fails closed with `{"ok":true,"configured":false,"authenticated":false}`.

To turn Option A live:

1. **Merge and deploy the code.** Merge the branch that contains
   `functions/api/remote-vault/[[path]].js`, `cloudflare/worker/remote-vault-core.mjs` and
   `cloudflare/remote-vault-migrations/0001_remote_vault.sql` to `main`. The Git-linked build
   `npm run build:pages` runs on `main` and ships the Function with the static site.
2. **Create the D1 database and apply the migration:**
   ```sh
   npx wrangler@4 d1 create pharmasoins-remote-vault
   npx wrangler@4 d1 execute pharmasoins-remote-vault --remote \
     --file cloudflare/remote-vault-migrations/0001_remote_vault.sql
   ```
3. **Optionally create the R2 bucket** for large encrypted snapshot blobs:
   ```sh
   npx wrangler@4 r2 bucket create pharmasoins-remote-vault
   ```
4. **Generate a random pepper** and configure **Production** bindings on the Cloudflare Pages project
   `pharmasoins-git` (Settings → Functions / Environment variables):
   ```sh
   node scripts/setup-remote-vault-cloudflare.mjs --generate-pepper
   ```
   - D1 binding `REMOTE_VAULT_DB` → `pharmasoins-remote-vault`
   - Encrypted environment secret `REMOTE_VAULT_PEPPER` (the generated value; never commit it)
   - Optional R2 binding `REMOTE_VAULT_BUCKET` → `pharmasoins-remote-vault`
   - Optional `RESEND_API_KEY` for zero-PHI email alerts on activation/recovery key rotation
5. **Trigger a fresh Pages deployment** (or run
   `node scripts/setup-remote-vault-cloudflare.mjs --check`) and verify:
   ```sh
   curl -s https://pharmasoins.ca/api/remote-vault/status
   # {"ok":true,"configured":true,"authenticated":false}
   ```

`scripts/setup-remote-vault-cloudflare.mjs` is a safe operator helper: `--check` (default) probes the
status endpoint, checks Wrangler auth and the local migration and prints the next commands;
`--generate-pepper` prints a fresh 32-byte base64url value for `REMOTE_VAULT_PEPPER`; and
`--apply [--db <name>] [--with-r2]` creates the D1 database, applies the migration (and optionally the
R2 bucket) after confirming `wrangler whoami`.

## Authority split

| State | Canonical place | Notes |
|---|---|---|
| Pharmacy identity, registration, approval | D1 | `relay_registrations`, `relay_pharmacies` (`demo_only` + `CHECK` keep demo tenants unpublished) |
| Enrollment tokens, connector secrets | D1 | only SHA-256 hashes; the raw secret is returned once |
| Published keys, approval and retirement | D1 | `relay_connector_keys`; conditional guarded writes |
| Revocation/replacement | D1 | a revoked connector cannot publish, poll, answer or re-activate |
| Encrypted envelope and response state | pharmacy Durable Object | `requests` table (`staged` → `pending` → `delivered` → `ready` → `done`); D1 never stores ciphertext |
| One-time response consumption | pharmacy Durable Object | one synchronous DO event, single conditional update |
| Founder demo sessions (`ps_demo`) | demo pharmacy Durable Object | `demo_sessions` table; linearizable with one-time reply consumption |
| Request → pharmacy routing | D1 `relay_request_index` | routing only, written inside DO `/enqueue` before promotion from `staged` to `pending`; never authorization; the poll token hash is in the DO |

The DO re-reads D1 on socket connect, before every delivery batch and on every response write. If D1 is
unavailable or the binding is ambiguous, delivery fails closed. A D1/Durable Object key change cannot
be silently overwritten by a stale socket identity because the response write re-reads the connector,
its exact capability and the request's owning key.

## First-time setup (owner action)

1. Create separate production and preview resources:
   ```sh
   npx wrangler@4 d1 create pharmasoins-relay
   npx wrangler@4 d1 create pharmasoins-relay-preview
   ```
   Put both ids in `wrangler.toml`. Never share a D1 id, Durable Object namespace or secret between
   production and preview.
2. Apply migrations non-destructively:
   ```sh
   npx wrangler@4 d1 migrations apply pharmasoins-relay --remote
   npx wrangler@4 d1 migrations apply pharmasoins-relay-preview --remote --env preview
   ```
3. Generate a dedicated operator token (at least 32 random characters) and store it as a secret:
   ```sh
   npx wrangler@4 secret put OPERATOR_TOKEN
   ```
   Do not reuse the DKG node-operator token, external service credentials, or a local relay
   credential. The token is not printed by the CLI.
4. Deploy the Worker and bind it to Pages:
   ```sh
   npx wrangler@4 deploy
   ```
   In the Pages project, add a service binding named `RELAY` pointing at `pharmasoins-relay`. The Pages
   Function `functions/relay/v1/[[path]].js` forwards `/relay/v1/*` through that binding. No IONOS
   origin default and no arbitrary upstream proxy remain.
5. Optionally add a Worker route for the WebSocket path if the Pages service binding does not carry the
   upgrade in the chosen plan. `GET /relay/v1/connector/socket` must reach the Worker directly; it uses
   connector-side `Authorization` headers, never a URL credential.
6. Keep `info@pharmasoins.ca` on Email Routing as a general inbox only. It is not a confidential health
   channel and is not an outbound clinical mailbox.

## Operator commands

```sh
export PHARMASOINS_OPERATOR_TOKEN='...'
node relay/cloudflare-cli.mjs list --url https://pharmasoins.ca
node relay/cloudflare-cli.mjs add-pharmacy --url ... --id pharmacie-x --name 'Pharmacie X' --phone 5145550101
node relay/cloudflare-cli.mjs registration-list --url ...
node relay/cloudflare-cli.mjs registration-review --url ... --reference reg_... --owner-name ... \
  --owner-license ... --owner-source-url ... --owner-retrieved-at ... --owner-status verified-current \
  --facility-id ... --official-name ... --official-address ... --official-city ... --official-phone ... \
  --establishment-source-url ... --establishment-retrieved-at ... --reviewed-by ...
node relay/cloudflare-cli.mjs registration-approve --url ... --reference ... --pharmacy ... \
  --connector ... --key ... --callback-at ... --callback-by ... --callback-reference ... \
  --representative ... --authority owner --connector-intent initial
node relay/cloudflare-cli.mjs approve-key --url ... --connector ... --key ... --request ...
node relay/cloudflare-cli.mjs verify --url ... --id pharmacie-x --request ...
node relay/cloudflare-cli.mjs enroll --url ... --pharmacy pharmacie-x
node relay/cloudflare-cli.mjs revoke-connector --url ... --connector ...
node relay/cloudflare-cli.mjs readiness --url ...
```

The sequence is the same as the local relay: enroll → pending key → review → approve → approve-key →
verify. An approval is consumed for exactly one connector+key. A replacement revokes the superseded
connector atomically. `verify` activates only the reviewed identity and the consumed key.

## Cost and limits (current official docs, checked 2026-11-18)

- SQLite-backed Durable Objects are available on both Free and Paid plans. Free limits can fail
  requests; the Paid baseline is **US$5/month plus usage**.
  <https://developers.cloudflare.com/durable-objects/platform/pricing/>
- Hibernating WebSockets avoid continuous duration billing while a socket is idle.
- Jurisdiction options are documented as EU/US/FedRAMP. `enam` is best effort, **not** a Canada or
  Québec residency guarantee. <https://developers.cloudflare.com/durable-objects/reference/data-location/>
- No zero-downtime, unlimited capacity, sub-millisecond latency or fixed-$5 total claim is made.

Model monthly cost from requests, duration, storage and D1 rows read/written for the actual traffic.
No paid upgrade, purchase or chargeable resource is created by this repository.

## Readiness and privacy

`/relay/v1/health` always reports `authorization: "nonclinical-only"`, `clinicalEnabled: false`,
`clinicalData: false`, `holdsPrivateKeys: false`, `realPatientData: false` and
`readiness.realPatientReady: false` with named unresolved gates. A configuration flag is reported as
`ignoredReadinessConfiguration`, never honoured. Real-patient collection is blocked until the owner
supplies the legal/privacy/clinical/security evidence named in `docs/owner-actions-cloudflare.md`.

The relay sees ciphertext and identifying routing/registration metadata. It does not see patient
answers, pharmacy private keys, staff passwords or clinical sessions. Cloudflare is a trusted hosting
provider for the public plane and the relay metadata; this design does **not** move clinical records or
DKG to Cloudflare.

## Founder demo scope (HD2 / DEMO-01) — migration, cleanup and rollback

- **Schema migration (`0002_demo_isolation.sql`):** Adds `relay_pharmacies.demo_only` (`0 | 1`) with `CHECK (demo_only IN (0, 1) AND (demo_only = 0 OR published = 0))` so a designated demo tenant stays unpublished server-side even after `DEMO_*` bindings are removed. Apply migrations in order (`0001_relay.sql`, then `0002_demo_isolation.sql`) via `npx wrangler@4 d1 migrations apply ... --remote` before setting `DEMO_TENANT`, `DEMO_ACCESS_TOKEN`, and `DEMO_EXPIRES_AT`.
- **Session isolation, durable routing ordering & revocation/consumption ordering:** `POST /relay/v1/demo/session` validates the bootstrap secret (`DEMO_ACCESS_TOKEN`, never used on data routes), requires an active verified demo pharmacy, marks `demo_only = 1, published = 0`, and mints an `HttpOnly; SameSite=Strict; Path=/relay/v1` `ps_demo` cookie stored hashed in the demo `PharmacyRelay` Durable Object (`demo_sessions`). `DELETE /relay/v1/demo/session` revokes the cookie directly in that same DO. Invalid, expired, or revoked credentials fail closed with `401 demo-session-invalid` (never falling back to public listings), and the Pages Function strips all non-`ps_demo` cookies and route-disallowed credentials. `POST /relay/v1/requests` validates the request and fails closed (`503`) if a stale-index `/status` check fails, then delegates acceptance to DO `/enqueue`. Inside `PharmacyRelay` `/enqueue` (both ordinary and demo paths), the request is first inserted in non-deliverable `state = 'staged'` (invisible to `#broadcast()`, `/connect`, `/next`, `/response`, and `/poll`), `relay_request_index` is written in D1, demo session/expiry is synchronously re-verified with zero `await`, and only then is the row promoted `staged -> pending` and `#broadcast()` scheduled. On D1 error, conflict, or mid-write session revocation/expiry, the DO removes the `staged` row and issues a scoped rollback `DELETE` only for its own D1 row (never deleting a conflicting tenant's row).
- **Unpublished demo enforcement & linearizable poll:** `upsertPharmacy`, `setPublished`, `activateVerified`, `deactivatePharmacy`, and `POST /relay/v1/connector/profile` clamp `published = 0` whenever `DEMO_TENANT` matches or `demo_only = 1` in D1. `GET /relay/v1/responses/:requestId` checks D1 `checkPollAuthority`, then `PharmacyRelay` `POST /poll` rechecks the DO `demo_sessions` row, request expiry, and ready reply synchronously with zero `await` between session check and one-time consumption, so any revocation completed before consumption leaves the reply ready and unconsumed.
- **DO alarm & cron cleanup:** The DO `alarm()` and `POST /cleanup` delete expired `demo_sessions` and `requests`; `scheduled()` (`*/5` cron) prunes expired `relay_request_index` and `relay_rate_limits` rows in D1 and invokes DO `/cleanup` on `DEMO_TENANT` when bound.
- **Ordered teardown & rollback:** To retire the hosted founder demo without losing isolation on in-flight requests:
  1. Close session issuance first (rotate `DEMO_EXPIRES_AT` into the past or delete `DEMO_ACCESS_TOKEN` / `DEMO_EXPIRES_AT` while keeping `DEMO_TENANT` and `demo_only = 1, published = 0`). Existing `ps_demo` cookies fail closed with `401` without consuming ready replies.
  2. Revoke the demo connector and deactivate the demo pharmacy (`relay/cloudflare-cli.mjs`) while `DEMO_TENANT` is still present (`deactivate` also preserves `demo_only = 1, published = 0` and calls DO `/demo-session/revoke-all` to clear all active demo sessions).
  3. Remove `DEMO_TENANT` and any remaining `DEMO_*` bindings last. Because `demo_only = 1` and `published = 0` remain enforced in D1 across profile updates and lifecycle writes, the tenant stays invisible in `/relay/v1/directory` and `/relay/v1/directory/:id` and tracking stays closed without consuming pending DO replies.

## Verification

`node --test test/cloudflare-relay.test.mjs` runs the Worker in Miniflare/workerd with real D1 and
SQLite-backed Durable Objects. It covers registration/approval/key authority, cross-pharmacy and
wrong-key refusal, wrong bearer, revocation, expiry-before-cleanup, duplicate/oversized/malformed
requests, one-time response consumption, origin refusal, admin bearer auth and the hibernating
WebSocket path. The local emulator is not live edge or load proof.
