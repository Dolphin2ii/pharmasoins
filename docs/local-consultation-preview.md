# Local Step 1 preview

Open [the local preview](http://127.0.0.1:8788/) on the Windows machine running it. This checkout stacks the connected workflow on Step 1 revision `60866d04`.

From this checkout, run `npm ci` once if dependencies are missing. Then use these commands:

```powershell
node scripts/local-preview.mjs start
node scripts/local-preview.mjs reload
node scripts/local-preview.mjs stop
```

`start` launches the preview in the background. After editing `site/`, run `reload` and refresh the browser. Reload rebuilds the production Pages assets and keeps the temporary database. For changes to Worker code or to start a fresh database, run `stop` and then `start`.

Use fictional entries only. The preview runs the Pages proxy and Workers against disposable Miniflare databases. The loopback adapter maps the local origin into the HTTPS request checks and redraws QR links for `127.0.0.1`. Production files retain their HTTPS behavior. The preview can check the rendered site and consultation flow. Cloudflare edge routing and cross-device handoff require a hosted environment.

For an opted-in private network address, keep the local certificate and private key in ignored files named `preview-lan-<IP>.crt` and `preview-lan-<IP>.key`. The certificate must name that IP as a subject alternative name. Use only fictional entries on the private preview. Clients must trust the intended certificate. On this machine the files are already in the Step 1 preview checkout.

```powershell
$env:LOCAL_PREVIEW_TLS_DIR = (Resolve-Path ../local-consultation-preview/data).Path
node scripts/local-preview.mjs start --lan-host 192.168.7.190
node scripts/local-preview.mjs stop --lan-host 192.168.7.190
```

HTTPS on port 8789 forwards to the running loopback instance. It uses the same temporary D1 and changes QR links to the HTTPS origin. Stopping HTTPS leaves loopback active.

The QA candidate can run alongside the existing preview with `LOCAL_PREVIEW_PORT=8791` and `LOCAL_PREVIEW_LAN_PORT=8792`. Use those variables for every command managing that candidate. The HTTPS listener uses the existing certificate for the IP with separate local control files.

The launcher enables the isolated phone fixtures. A fresh database has no callback-enabled pharmacy. Use `514-111-1111` to register the first fixture. The displayed verification code and a separate authority confirmation open the local dashboard. To recover a request, use a fictional email ending in `.invalid`, `.example`, or `.test` on intake. The recovery link appears privately on the owner’s request page, and no email is sent.

### Local lifetimes and QA

The claim code is valid for 30 minutes. The launcher defaults to 60 minutes for a prepared draft, 24 hours from pharmacy receipt for an attached case, and 15 minutes for a recovery link. Set `LOCAL_PREVIEW_DRAFT_MINUTES`, `LOCAL_PREVIEW_CASE_MINUTES` or `LOCAL_PREVIEW_RECOVERY_MINUTES` before starting to vary those clocks within the validated local ranges. Every deadline is capped by the preview cutoff, the recovery clock is also capped by the request deadline, and stopping the instance discards its database. These defaults apply to the disposable local test. Production retention, custody, clinical follow-up and privacy wording await independent approval.

| Finding | Local verification |
| --- | --- |
| QR, draft, case and recovery expiry | `test/consultation-lifetime.test.mjs` advances a fixed clock across 30 minutes, recovery expiry, draft purge and case purge. It checks received and callback cases, another owner, cross-pharmacy isolation and ineligible staff. |
| Replacement and revocation | The Worker test and Chromium flow verify closed-case and patient-timeline survival after replacement and revocation. |
| Callback receipt, timeline and picker | Chromium checks the named pharmacy and location, selection prompt, QR fallback, the unscheduled receipt and the dated request event. |
| Language and saved requests | Chromium checks an English intake in a browser previously using French, all eight callback status labels, readable dates, distinct request labels and same-origin recovery in a separate browser context. |
| Privacy and mobile | Site and Chromium checks distinguish related flows, verify focus after claim and status save, and hit-test mobile navigation near the header. |

For the LAN listener, a client explicitly configured to trust the issued public certificate verified its exact SHA-256 fingerprint and received HTTP 200. Default Chrome on the Windows host still rejected the self-signed issuer on November 29, 2026. System trust was left in place. Reachability and browser trust on the founder’s device are unverified.
