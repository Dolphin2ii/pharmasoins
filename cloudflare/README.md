# PharmaSoins central relay — Cloudflare target

Status: **deployed to the PharmaSoins Cloudflare account (synthetic-only); last Worker deploy 2026-11-22,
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

## Authority split

| State | Canonical place | Notes |
|---|---|---|
| Pharmacy identity, registration, approval | D1 | `relay_registrations`, `relay_pharmacies` |
| Enrollment tokens, connector secrets | D1 | only SHA-256 hashes; the raw secret is returned once |
| Published keys, approval and retirement | D1 | `relay_connector_keys`; conditional guarded writes |
| Revocation/replacement | D1 | a revoked connector cannot publish, poll, answer or re-activate |
| Encrypted envelope and response state | pharmacy Durable Object | `requests` table; D1 never stores ciphertext |
| One-time response consumption | pharmacy Durable Object | one synchronous DO event, single conditional update |
| Request → pharmacy routing | D1 `relay_request_index` | routing only, never authorization; the poll token hash is in the DO |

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
   Do not reuse the DKG node-operator token, a TRACaBot/marketing credential or a local relay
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

- **Schema migration (`0002_demo_sessions.sql`):** Adds `relay_demo_sessions` (SHA-256 `token_hash`, `tenant`, `created_at`, `expires_at`, `revoked_at`) with expiry and tenant lookup indexes. Apply migrations in order (`0001_relay.sql`, then `0002_demo_sessions.sql`) via `npx wrangler@4 d1 migrations apply ... --remote` before setting `DEMO_TENANT`, `DEMO_ACCESS_TOKEN`, and `DEMO_EXPIRES_AT`.
- **Session isolation & lifecycle:** `POST /relay/v1/demo/session` validates the bootstrap secret (`DEMO_ACCESS_TOKEN`, never used on data routes) and mints an `HttpOnly; SameSite=Strict; Path=/relay/v1` `ps_demo` cookie stored hashed in D1. `DELETE /relay/v1/demo/session` revokes the cookie immediately. Invalid, expired, or revoked demo credentials fail closed with `401 demo-session-invalid` (never falling back to public listings), and the Pages Function strips all non-`ps_demo` cookies and route-disallowed credentials.
- **Polling & cron cleanup:** `GET /relay/v1/responses/:requestId` and `PharmacyRelay` `POST /poll` verify pharmacy publication and live demo-session authority before returning pending state or consuming a one-time reply. `scheduled()` (`*/5` cron) prunes expired and revoked `relay_demo_sessions` rows alongside expired routing rows and rate-limit buckets.
- **Rollback & teardown:** To close the hosted founder demo without losing isolation on in-flight requests:
  1. Remove `DEMO_TENANT`, `DEMO_ACCESS_TOKEN`, and `DEMO_EXPIRES_AT` (or rotate `DEMO_EXPIRES_AT` into the past) and keep `demo-lac-mauve` unpublished (`published = 0`).
  2. Revoke remaining sessions (`DELETE FROM relay_demo_sessions WHERE revoked_at IS NULL;` or let `0002_demo_sessions.sql` stay in place while `DEMO_*` secrets are absent). Because `checkPollAuthority` rejects unpublished non-demo tenants with `404` and `resolveDemoScope` rejects any remaining `ps_demo` cookie with `401` once `DEMO_*` bindings are gone, outstanding demo tracking stays closed immediately without consuming pending DO replies.
  3. Deactivate the demo pharmacy (`relay/cloudflare-cli.mjs`) and revoke its connector when retiring the environment.

## Verification

`node --test test/cloudflare-relay.test.mjs` runs the Worker in Miniflare/workerd with real D1 and
SQLite-backed Durable Objects. It covers registration/approval/key authority, cross-pharmacy and
wrong-key refusal, wrong bearer, revocation, expiry-before-cleanup, duplicate/oversized/malformed
requests, one-time response consumption, origin refusal, admin bearer auth and the hibernating
WebSocket path. The local emulator is not live edge or load proof.
