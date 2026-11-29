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

The launcher enables the isolated phone fixtures. A fresh database has no callback-enabled pharmacy. Use `514-111-1111` to register the first fixture. The displayed verification code and a separate authority confirmation open the local dashboard. To recover a request, use a fictional email ending in `.invalid`, `.example`, or `.test` on intake. The recovery link appears privately on the owner’s request page, and no email is sent.
