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
- [ ] Verify the WebSocket upgrade for `/relay/v1/connector/socket` through the Pages binding (untested; no
      connector is enrolled yet). Do not add a public route or put a credential in the URL without checking.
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
- [ ] **Authorise the app with your own GitHub user** (separate from installing it): in the Cloudflare
      dashboard, Workers & Pages → Create → Pages → **Connect to Git**, sign in/authorise
      `cloudflare-workers-and-pages` for the `pharmasoins` org. Installing alone is not enough: the approved
      API create answered **HTTP 401 / `8000011` "There is an internal issue with your Cloudflare Pages Git
      installation"**, and no project was created. Do not retry the create until this dashboard connection
      exists.
- [ ] Then create a **parallel** Git-integrated Pages project (`pharmasoins-git`, production branch `main`,
      build `npm run build:pages`, output `dist`, `RELAY` → production Worker and preview → preview Worker,
      no custom domain, no `MCP_ORIGIN`), verify it on its own `*.pages.dev`, and only then move
      `pharmasoins.ca`/`www` over with separate approval: delete the CNAME, remove the custom domain from the
      direct-upload project, add it on the new project, and re-add the `RELAY` service bindings. The live
      project serves production and is **not** empty, so do not delete it first. The current deployment is a
      manual upload and is **not** Git-synced.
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
      valid Cloudflare edge certificate. 2026-11-21.
- [x] Registrar delegates to the Cloudflare nameservers (read from the Namecheap domain API); the existing
      MX/SPF/DKIM/TXT records were preserved and DNSSEC stays disabled with no DS. An `info@pharmasoins.ca`
      Email Routing forward rule was added to the verified destination; delivery itself was not tested.
- [ ] Add DMARC (and CAA if desired) once the sending paths are settled. Neither record exists today.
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
