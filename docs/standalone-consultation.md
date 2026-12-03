# Standalone consultation release

The patient entry point is /intake. It loads the consultation questionnaire independently of any pharmacy. Name and the written reason are required. The existing /invite path still uses the initiating pharmacy, and an invalid invitation offers the independent form.

After review, storage consent reveals the handoff choices. The callback directory is empty. The patient can still grant sharing consent and create the QR. The QR opens /remise with a random reference in the browser fragment. Opening the landing page does not read or change the request. The patient must choose to open it and present the creating browser's HttpOnly owner cookie. The browser establishes this session before creating a request and serializes the first issuance across tabs. The professional action reports that access is unavailable. If a replacement response is lost, the creating browser can retry the most recent replacement while the old code stays invalid. Pharmacy attachment, callback delivery, and email recovery are later slices.

## Local verification

Run the following from this checkout with Node 22. The suites use a temporary local D1 and fictional values.

```sh
npm ci
npm install --no-save playwright@1.65.1 jsqr@1.4.0 pngjs@7.0.0
npx playwright install chromium
node --test test/consultation-handoff.test.mjs test/pages-build.test.mjs
node test/consultation-handoff-browser.mjs
npm run check
npm run build:pages
```

## Release status and controls

Public opening is on hold. The dedicated Worker config is off and has no database binding. Pages returns 404 for handoff APIs without the dedicated service binding and refuses alternate origins, including preview aliases. Configuration and response headers also disable caching and referrers. No production credentials or stores are used by the local suite.

- Before a separate authorized opening, independently review the exact commit, the privacy and clinical release gates, and the final data notice and retention. Verify the applicable privacy assessment, approved roles and handling, genuine pharmacy acceptance and monitoring, and emergency and follow-up guidance. Apply request limits at the edge before enabling public writes.
- The consultation service has its own Worker config and D1 migration directory. A separately approved database and application keys are needed. Confirm the binding points only to that database. A same-host founder-only synthetic test needs a separate reviewed server-side identity and MFA gate, a fixture-only write path and an isolated, disposable store. This branch does not implement that gate.
- The current implementation encrypts stored form data using AES-GCM and separate application keys for encryption and for generating reference and ownership tokens. Writes require exact HTTPS origin, and the worker returns no form on scan. Do not log body, cookie, full URL or reference. The 30-minute expiry and five-minute purge cadence are draft limits for review. Document the actual D1 recovery period and key retirement before opening. Row deletion does not erase point-in-time snapshots. [Cloudflare D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
- Issue #34 is a separate opening gate. The relay code on main has the synthetic-only 409 refusal and a local no-write regression check. The deployed Worker source lacks that guard. If approved separately, bring the live relay into parity and verify the serving version before opening this workflow.
- For cutoff or rollback, keep or set the dedicated service off, remove its Pages binding, expire and retire its data and keys under the approved retention policy, and verify the public baseline, alternate-host denial, and old-link denial. Preserve the registration guard in any relay rollback.
