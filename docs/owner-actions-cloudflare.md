# Owner actions — Cloudflare public plane

This is the exact remaining work that only the owner can authorize or supply. Nothing here was performed
in the implementation slice. Do not treat a checked item here as legal approval; record the evidence and
date elsewhere in private records.

## Cloudflare account and resources

- [x] Free plan kept (no upgrade, no purchase). 2026-11-21.
- [x] Dedicated pharmacy Cloudflare account/zone authorization in place; used only through the configured
      provider CLI/auth. 2026-11-21.
- [x] `pharmasoins-relay` (`69377506-3e53-45cf-a1a5-8544b69fa4b2`) and `pharmasoins-relay-preview`
      (`55e9fbe0-4420-45af-a3a2-478bbcfdac30`) created and recorded in `cloudflare/wrangler.toml`. 2026-11-21.
- [x] `0001_relay.sql` applied to both databases. 2026-11-21.
- [ ] **Set `OPERATOR_TOKEN`** with `npx wrangler secret put OPERATOR_TOKEN` inside `cloudflare/` and keep it
      private; until then the admin API answers `503 operator-not-configured` (deliberate). Never use the DKG
      node-operator token, a TRACaBot/marketing credential or a local relay credential.
- [x] Worker deployed (`pharmasoins-relay`, preview `pharmasoins-relay-preview`) and the Pages service
      binding `RELAY` set on both project environments; `/relay/v1/health` reports `realPatientReady:false`. 2026-11-21.
      **Redeployed 2026-11-22** (owner-approved `wrangler deploy` in `cloudflare/`, no secret, no migration):
      production version `70ffffae-0957-427c-ad85-32cb8568ab52`, preview `8f2054b9-b84f-40c1-b006-12860a44d2af`.
      Live measure: `HEAD` **200** with **0 body bytes** on `/relay/v1/{health,client-config,terms,directory}`
      (`GET` 2114/2003/4487/53 bytes), all 12 gates unresolved, admin **503** `operator-not-configured`,
      preview `/relay/v1/health` 200 with `DEMO_NOTICE` on `/relay/v1/client-config`, and `/` 200 / `/status` 200 /
      `/mcp` 401 unaffected.
      **Redeployed again 2026-11-22** after the security-review fixes (`1b0875b`, re-review verdict **ACCEPT**
      supplied for this run) with owner-approved `wrangler deploy` in `cloudflare/`, no secret and no migration:
      production version **`406d4a22-bd9a-4131-b625-87c9a71aeea8`**, preview
      **`4935748d-2da9-41d9-a88f-3a5432cffa15`**. Live proof of the `originAllowed` fix: with no `Origin` header
      `POST /relay/v1/enroll` → **400** `enrollment-invalid` and `POST /relay/v1/connector/profile` → **401**
      `connector-unauthenticated` (neither is `403 origin-refused`), while `POST /relay/v1/registration-requests`
      with `Origin: https://evil.example` still answers **403** `origin-refused`. `GET`/`HEAD` `/relay/v1/health`
      **200**/0 bytes, `readiness.clinicalReady:false`, `realPatientData:false`, 12/12 gates unresolved, admin
      **503** `operator-not-configured`.
- [ ] Verify the WebSocket upgrade for `/relay/v1/connector/socket` through the Pages binding (untested; no
      connector is enrolled yet). Do not add a public route or put a credential in the URL without checking.
- [x] **Redeploy the relay Worker after the security-review fixes — done 2026-11-22.** The `originAllowed` fix
      (non-browser connector POSTs — enrollment and the connector CLI — send no `Origin`; an absent header is
      accepted while a literal `"null"`, an empty value and a foreign origin stay refused), the admin
      `body-too-large` → `413` mapping, the validated `expiresInMs` enrollment TTL, the WebSocket
      credential-hash check and the `BODY_LIMIT_BYTES` response bound are **live** in production
      `406d4a22-bd9a-4131-b625-87c9a71aeea8` (preview `4935748d-2da9-41d9-a88f-3a5432cffa15`) from code
      `1b0875b` (re-review **ACCEPT**). No secret and no migration were involved.
- [x] Worker cron `*/5` deployed with the Worker. 2026-11-21. Cleanup itself is unverified until rows exist.
- [ ] Configure platform log retention and access; record the exact value. Do not log ciphertext,
      tokens, passwords or request bodies.
- [ ] Keep `info@pharmasoins.ca` as general Email Routing only. Do not present it as a confidential
      health channel and do not add an outbound clinical mailbox without a privacy review.

## GitHub and CI

- [x] Private repository `pharmasoins/pharmasoins` created; `main` pushed from the verified tree; no secret in
      the repository and no Actions secret or webhook added. 2026-11-21.
- [x] Install the **Cloudflare Workers & Pages GitHub App** on the `pharmasoins` organization. Verified from
      `GET /orgs/pharmasoins/installations` on 2026-11-22: installation `184525582`, `app_id 85455`,
      `cloudflare-workers-and-pages`, all repositories, not suspended. 2026-11-21/22.
- [x] **Authorise the app with your own GitHub user** (separate from installing it): in the Cloudflare
      dashboard, Workers & Pages → Create → Pages → **Connect to Git**, sign in/authorise
      `cloudflare-workers-and-pages` for the `pharmasoins` org. Installing alone is not enough. Done: the
      approved create was retried against the PharmaSoins account on 2026-11-22 and answered **HTTP 200**
      (the earlier `401 / 8000011` no longer occurs), so the missing connection existed and is now complete.
      2026-11-22.
- [x] **Parallel `pharmasoins-git` Pages project created** (production branch `main`, build
      `npm run build:pages`, output `dist`, `RELAY` → production Worker and preview → preview Worker, no
      custom domain at creation, no `MCP_ORIGIN`, no new secret). Project id/subdomain
      `pharmasoins-git.pages.dev`;
      `source` bound to `pharmasoins/pharmasoins` (`repo_id 1466189860`). The Pages API create does **not**
      queue an initial build, so the first build came from the docs push to `pharmasoins/main`: deployment
      `1f356543-8e50-4e9f-8804-5c0abf860a36` (`deploy/success`) of commit `30680e5`, served at
      `https://1f356543.pharmasoins-git.pages.dev` and verified there (public pages 200 with CSP/`no-store`,
      `/relay/v1/health` `nonclinical-only` with 12 unresolved gates, `/relay/v1/terms`
      `2026-11-20-draft-1`, `/relay/v1/directory` `total: 0`, admin/`/mcp`/`/status` 503). 2026-11-22.
- [x] **Custom-domain cutover to `pharmasoins-git` performed 2026-11-22** with explicit owner approval and
      exactly two domains: `pharmasoins.ca` and `www.pharmasoins.ca` were deleted from `pharmasoins` (200 ×2)
      and created on `pharmasoins-git` (200 ×2). The two proxied CNAMEs now point to `pharmasoins-git.pages.dev`
      (TTL auto, `proxied:true`); the other eight records kept their exact ids and payloads (zone count still 10).
      **Correction to the original record:** the first attempt added the domains *before* the CNAMEs moved, so both
      stayed `verification_data: error` `"Domain is incorrectly configured"` behind a **HTTP 522**, and the claim
      that they finished `active` was wrong. Remediated 2026-11-22 by retrying validation (`PATCH`, which reproduced
      the error), then `DELETE` + `POST` of only those two domains on `pharmasoins-git`; both then went
      `initializing` → `active` with a Google edge certificate, and `https://pharmasoins.ca` / `www` answer **200**.
      Order to follow next time: move the CNAME first, then attach the domain.
      **Rollback:** the old project is kept with **no** custom domain and its manual deployment `e4e6a82b`;
      re-add the two domains to `pharmasoins` and point the same two CNAMEs back to `pharmasoins.pages.dev`.
      Do not delete the old project until the Git project has served production for a full release cycle.
- [x] **Cloudflare API token at `/root/.config/cloudflare/pharmasoinsqc` — rotated and re-verified
      2026-11-22.** A read-only probe had hit a header-format error whose message echoed the token into an
      agent log, so that value is treated as disclosed and retired. The value now in the 0600 file
      authenticated `GET /accounts/9c082974f711f7abc681f9168cf9ffe3/pages/projects/pharmasoins-git` with
      **HTTP 200** at 2026-11-22T04:36Z, and the file's mtime is `2026-11-21T22:52:57-05:00`. **Caveat to
      re-check:** a later probe that day hit the same error path and echoed the then-current value once
      more, so if the rotated value is the one that was echoed, rotate a second time; probe scripts must
      redact error text. The retired value must not be reused anywhere. **Deferred by owner decision
      (2026-11-22):** no further rotation is requested until the product is in its final production form;
      every probe and deploy script must keep redacting error text and headers.
- [ ] Automatic production deploys stay **off** for the Git project except the default `main` push build;
      record each push's build id before treating a commit as live. Every push to `pharmasoins/main` rebuilds it.
- [ ] Keep secrets in GitHub environment secrets scoped to the deployment environment, never in PR/fork
      builds. A pull request from a fork must not receive Cloudflare credentials.
- [ ] Create separate production and preview environments with manual approval if desired. Do not enable
      an automatic production deploy until the resource ids and environment are verified.
- [ ] Confirm the workflow permissions stay `contents: read` for CI; a deployment job needs only the
      scoped Cloudflare token it uses.
- [ ] Record the exact commit, workflow run and live URL for each deployment. Repo preparation is not a
      deployment.

## DNS / domain

- [x] `pharmasoins.ca` zone active on the pharmacy account; apex and `www` serve the Pages project with a
      valid Cloudflare edge certificate. 2026-11-21. Since the 2026-11-22 cutover both hostnames serve
      `pharmasoins-git` (Git-linked) through `pharmasoins-git.pages.dev`; TLS verifies, pages answer 200 with
      `no-store`. Since the 2026-11-22 tunnel, `/status` answers **200** with `sharedClinicalReady:false` and
      `/mcp` answers **401** `reader token required` (previously both answered 503 `mcp-unavailable`).
- [x] Registrar delegates to the Cloudflare nameservers (read from the Namecheap domain API); the existing
      MX/SPF/DKIM/TXT records were preserved and DNSSEC stays disabled with no DS. An `info@pharmasoins.ca`
      Email Routing forward rule was added to the verified destination; delivery itself was not tested.
- [ ] Add DMARC (and CAA if desired) once the sending paths are settled. Neither record exists today.
- [x] **Dedicated pharmacy-only Cloudflare Tunnel for the private MCP host, created 2026-11-22** with explicit
      approval: tunnel `000a45ed-16de-49fa-999b-22dea281c6bb` (`pharmasoins-mcp`, remote config), status
      `healthy` with 4 connections; ingress allows only `mcp.pharmasoins.ca` `^/(mcp|status|health)$` →
      `http://172.18.0.1:27133` and answers `404` for every other path (`/writer` verified 404); proxied CNAME
      `mcp.pharmasoins.ca` → `000a45ed….cfargotunnel.com` (record `234488e2c11a34b37499d3f851d9f307`, TTL 1).
      Zone count is now **11**; the previous 10 records kept their exact ids and payloads. `cloudflared 2026.11.1`
      runs as `pharmasoins-mcp-tunnel.service` (**enabled**, `Type=notify`, `--no-autoupdate`), reading its token
      from `/etc/pharmasoins-mcp-tunnel/token.env` (0600, dir 0700). `MCP_ORIGIN=https://mcp.pharmasoins.ca` was
      added to `pharmasoins-git` production env vars; `NODE_VERSION 22`, the `RELAY` production/preview service
      bindings, `compatibility_date 2026-11-19` and the preview env vars were read back intact. Tunnel probes:
      `/health` 200 `{"ok":true,"contextGraphId":"aipharmagent","readerConfigured":true}`, `/status` 200 with
      `sharedClinicalReady:false`, `/mcp` 401 `reader token required`, `/writer` 404. Through the Pages proxy on
      canonical `6b015de9` of `a305d4d` the same endpoints answer 200/401, and the reader token completed the
      `initialize` → `tools/list` (4 tools, no `stage_source`) → `graph_info` (`aipharmagent`,
      `shared-working-memory`) → `search_evidence`/`get_evidence` chain with `not-human-verified` labels;
      `stage_source` was refused with `-32602`. **Rollback:** delete the `mcp` CNAME, the tunnel and the
      service, and remove `MCP_ORIGIN`; nothing else was touched.
- [x] **Relay Worker deploy decision — taken 2026-11-22.** The `HEAD` parity and the review fixes
      (`originAllowed`, the admin `413` mapping, the enrollment-TTL validation, the WebSocket credential-hash
      check and the `BODY_LIMIT_BYTES` bounds) are now live as `pharmasoins-relay`
      `406d4a22-bd9a-4131-b625-87c9a71aeea8` (preview `4935748d-2da9-41d9-a88f-3a5432cffa15`), deployed from
      `1b0875b` after re-review **ACCEPT**. Verified live: absent-`Origin` connector POSTs are no longer
      `403 origin-refused`, a foreign `Origin` still is, and admin stays `503 operator-not-configured`.
- [x] **`AIPHARM_MCP_PUBLIC_URL=https://pharmasoins.ca` set 2026-11-22** in the private host `.env` — exactly
      that one key replaced, every other line byte-identical, mode `0600` — and only `aipharmagent-mcp.service`
      was restarted (`pharmasoins-mcp-tunnel.service` untouched and still active). Verified through
      `https://pharmasoins.ca/mcp` with the reader token: `graph_info` now advertises
      `mcp: "https://pharmasoins.ca/mcp"` with `contextGraphId: aipharmagent` and `view:
      shared-working-memory`; `initialize`/`tools/list` still list only the four reader tools (`stage_source`
      absent).
- [x] Only PharmaSoins records were touched; `reclamacie.com`, `dkgswarm.com` and every other domain were
      left alone.
- [ ] Verify the WebSocket path end to end after a connector is enrolled. The Worker has no public route
      and the old IONOS service was neither modified nor stopped.

## Legal / privacy / clinical (owner or counsel)

- [ ] Identify the legal operator, RPRP and contact; do not designate Familiprix, a participating
      pharmacy or a person by assumption.
- [ ] Have Québec counsel validate the participation conditions and patient notice; update the immutable
      version/hash only through a new version.
- [ ] Complete the EFVP, including outside-Québec processing and Cloudflare/GitHub/email locations.
- [ ] Execute processor contracts and record subprocessors/locations.
- [ ] Obtain the LRSSS/professional-obligations opinion.
- [ ] Approve retention, backup and deletion schedules; document the provider backup limitation.
- [ ] Put the access/correction/portability procedure and accountable owner in operation.
- [ ] Put the incident-response playbook and private register in operation.
- [ ] Obtain independent security, privacy and clinical review.
- [ ] Decide explicitly whether to authorize real-patient collection. Until then, synthetic/demo only.

## Verification steps after any deployment

1. `GET /relay/v1/health` → nonclinical flags, all readiness gates unresolved.
2. `GET /relay/v1/directory` → only verified/active/published pharmacies.
3. Register a synthetic pharmacy with a fresh terms acceptance; confirm the acceptance row stores the
   exact version/hash and server time.
4. Review/approve/enroll/approve-key/verify with the CLI; confirm a wrong key or wrong connector is
   refused.
5. Synthetic encrypted round trip on both transports; confirm the connector sees ciphertext only in
   transit and the browser receives a one-time response.
6. Revoke the connector; confirm inbox/socket closes and polling never reports success.
7. Wait past expiry; confirm reads return expired/no message before physical cleanup.
8. Check logs for absence of tokens, ciphertext, patient answers and forwarding-header trust.
