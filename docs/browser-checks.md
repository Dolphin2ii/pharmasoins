# Local synthetic browser checks

`test/browser-check.mjs` is a synthetic-only harness. It serves the checked-in `site/` files from a temporary local server, mocks `/status` and `/writer-api/intake` in-process, and makes no external request, production write, model call or real booking. It is not part of `npm test` and adds no production dependency.

Use an existing Playwright installation and Chromium binary. On the host used for the 2026-11-07 checks:

```bash
PLAYWRIGHT_CORE=/root/.openclaw/workspace/node_modules/playwright-core/index.mjs \
CHROME_PATH=/root/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome \
node test/browser-check.mjs
```

The harness checks 1440/390/320 px layout, one `h1`, skip/focus keyboard paths, clipboard denial, no-JS text, status unavailable/malformed states, writer success/401/400/client URL rejection without browser storage, synthetic demo completion/edit-confirmation reset/reload reset, and no external requests. A non-zero exit or listed failure is a real test failure; mocked responses do not validate the live backend, Cloudflare edge or production writer.
