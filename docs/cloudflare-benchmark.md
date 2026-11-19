# Cloudflare relay synthetic benchmark — local emulator only

Status: local, synthetic, bounded. **Not live edge, capacity or cost proof.** No patient data, no
production resource and no paid plan was used.

## Method

- Runtime: `miniflare@4.20260730.0` / `workerd` (same Worker module, real D1 and SQLite-backed Durable
  Objects), `node --test`-style direct dispatch.
- Script: `node scripts/cloudflare-benchmark.mjs --pharmacies N --rounds R`.
- Per pharmacy: separate identity/key, enrollment, registration, manual review, approval, key approval
  and verification (the same authority sequence as the CLI).
- Per round trip: seal a synthetic payload in the browser role → `POST /relay/v1/requests` → connector
  `GET /relay/v1/connector/inbox` → decrypt locally → seal response → `POST
  /relay/v1/connector/responses/:id` → browser `GET /relay/v1/responses/:id` → decrypt once.
- Payload: small synthetic JSON (`{round, synthetic:true}`), far below the 128 KiB bound. All relay
  payloads are ciphertext.

## Results (this machine, 2026-11-19)

| Scenario | Round trips | Errors | p50 | p95 | Setup |
|---|---:|---:|---:|---:|---:|
| 8 pharmacies × 3 rounds | 24 | 0 | 258 ms | 349 ms | 991 ms |
| 30 pharmacies × 2 rounds | 60 | 0 | 901 ms | 1118 ms | 3250 ms |

The 30-pharmacy run is 60 concurrent end-to-end round trips (all pharmacies in parallel per round).
Routing rows counted 60 immediately after the run; index rows are removed by the DO alarm/cron after
expiry, not by response consumption.

These numbers are dominated by the in-process emulator and setup work. They do not predict Cloudflare
edge latency, D1 contention, Durable Object location, WebSocket hibernation wakeups or cold starts.

## Cost model (no guaranteed dollar value)

Model monthly cost from the current official pricing pages, not this table:

- Worker requests: browser submissions + polls + connector inbox/socket handshakes + admin calls.
- Durable Object requests and duration: each enqueue, delivery, response, poll and alarm; hibernating
  sockets avoid continuous duration billing while idle.
- DO storage: ciphertext + metadata per active envelope, retained only for its TTL plus cleanup lag.
- D1 rows read/written: rate-limit counters, directory reads, request-index routing and admin/approval
  writes. The local benchmark does not expose reliable D1 row counters; measure in a preview run.
- Logs/analytics retention and any paid plan baseline (US$5/month plus usage, official docs at the time
  of writing).

No paid upgrade, purchase or chargeable resource was created. When a scoped live synthetic test is
authorized, run it only against preview resources with explicit limits and record the actual billable
dimensions.
