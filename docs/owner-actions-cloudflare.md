# Owner actions — Cloudflare public plane

This is the exact remaining work that only the owner can authorize or supply. Nothing here was performed
in the implementation slice. Do not treat a checked item here as legal approval; record the evidence and
date elsewhere in private records.

## Cloudflare account and resources

- [ ] Decide Free vs Paid. SQLite-backed Durable Objects exist on both; Free limits can fail requests and
      the Paid baseline is US$5/month **plus usage**. No plan change or purchase was made.
- [ ] Create a dedicated Cloudflare API token scoped to the pharmacy account/zone with the minimum
      Workers, Pages, D1 and (if used) route permissions. Do not grant an account-wide token and do not
      reuse another project's token.
- [ ] Create `pharmasoins-relay` and `pharmasoins-relay-preview` D1 databases; put the ids in
      `cloudflare/wrangler.toml`. Never share production and preview resources.
- [ ] Apply migrations non-destructively (see `cloudflare/README.md`).
- [ ] Set a dedicated `OPERATOR_TOKEN` secret (32+ random characters) and store it privately. Never use
      the DKG node-operator token, a TRACaBot/marketing credential or a local relay credential.
- [ ] Deploy the Worker and add the Pages service binding `RELAY`. Confirm `/relay/v1/health` reports
      `realPatientReady:false`.
- [ ] If the plan/path does not carry WebSocket upgrades through the Pages binding, add a Worker route
      for `/relay/v1/connector/socket` only. Do not put a credential in the URL.
- [ ] Configure the Worker cron trigger and confirm expired request-index/rate-limit cleanup runs.
- [ ] Configure platform log retention and access; record the exact value. Do not log ciphertext,
      tokens, passwords or request bodies.
- [ ] Keep `info@pharmasoins.ca` as general Email Routing only. Do not present it as a confidential
      health channel and do not add an outbound clinical mailbox without a privacy review.

## GitHub and CI

- [ ] Keep secrets in GitHub environment secrets scoped to the deployment environment, never in PR/fork
      builds. A pull request from a fork must not receive Cloudflare credentials.
- [ ] Create separate production and preview environments with manual approval if desired. Do not enable
      an automatic production deploy until the resource ids and environment are verified.
- [ ] Confirm the workflow permissions stay `contents: read` for CI; a deployment job needs only the
      scoped Cloudflare token it uses.
- [ ] Record the exact commit, workflow run and live URL for each deployment. Repo preparation is not a
      deployment.

## DNS / domain

- [ ] Confirm the Pages custom domain and TLS certificate for `pharmasoins.ca`.
- [ ] Add only the DNS records required for Pages/Worker; do not touch `reclamacie.com` or
      `dkgswarm.com`.
- [ ] Do not point `relay.pharmasoins.ca` at IONOS for the new target. The old IONOS service is not
      modified or stopped by this slice.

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
