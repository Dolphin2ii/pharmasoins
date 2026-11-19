# Cloudflare public-plane data flow and retention inventory

Status: factual inventory for the prepared Cloudflare relay. It is not a Loi 25/PIPEDA certification,
not legal advice, and not a claim that retention is lawful for real patient data. Real-patient
collection remains blocked by `docs/owner-actions-cloudflare.md`.

## Data flow

```
Patient browser (public site, static Pages)
  -> /relay/v1/requests (ciphertext envelope + routing metadata)
  -> Pages Function -> service binding -> Worker
  -> D1 routing row (request id, pharmacy id, timestamps, expiry)
  -> one Durable Object per pharmacy (ciphertext, poll-token hash, expiry, response ciphertext)

Pharmacy connector
  -> authenticated HTTPS (HTTP inbox) or hibernating WebSocket with Authorization header
  -> Durable Object -> decrypts locally with the pharmacy private key
  -> local clinical/intake databases (pharmacy-controlled)
```

## Public plane inventory

| Data | Where | Why | Retention / unknown |
|---|---|---|---|
| Public directory: name, address, city, postal code, phone, timezone, staff origin | D1 `relay_pharmacies` | discovery and matching | no automatic purge is promised; owner must set a schedule |
| Registration claim: establishment and owner/representative names, roles, contact, optional note | D1 `relay_registrations` | manual review and anti-impersonation | undefined; launch blocker |
| Optional coarse geolocation (3 decimals, rounded accuracy) | D1 `relay_registrations.geo_json` | advisory duplicate/claim signal | undefined; no vendor |
| Operator review evidence: source URL, retrieval instant, facility id, verified identity/status, reviewer, callback reference | D1 `relay_registrations.evidence_json` / `decision_json` | accountability for approval | undefined; launch blocker |
| Terms acceptance: exact version/hash, representative, declared authority, fallback acknowledgement, server timestamp | D1 `relay_terms_acceptances` | immutable evidence of the exact presented draft | undefined; do not backfill |
| Enrollment token / connector secret | D1 hash only | one-time enrollment / authentication | expired/revoked rows remain as history unless a documented schedule removes them |
| Public connector key and key id | D1 `relay_connector_keys` | browser encryption and directory | historical rows kept for replacement/revocation evidence |
| Request/response envelopes | Durable Object SQLite | opaque relay | TTL 5 s–15 min; expired rows are deleted on alarm/cleanup and refused on read even if cleanup lags |
| Poll-token hash, request id, key id, state, timestamps | Durable Object SQLite | one-time delivery | deleted with the envelope |
| Request routing row | D1 `relay_request_index` | find the right DO without exposing pharmacy selection in the poll URL | deleted by the DO alarm/cron after expiry |
| Rate-limit counters | D1 `relay_rate_limits` | abuse protection | deleted after 24 h by cron |
| Operational events (kind, pharmacy id, bounded meta) | D1 `relay_events` | audit | no automatic retention promise yet |
| Worker request logs / analytics | Cloudflare platform | operations | redacted; no ciphertext, token, password or patient answer is intentionally logged. Exact platform log retention is a vendor setting and remains **unknown** |
| GitHub source, Actions logs, build artifacts | GitHub | source and CI | no secrets or PHI; exact retention is a GitHub setting and remains **unknown** |
| `info@pharmasoins.ca` | Cloudflare Email Routing | general inquiries only | no outbound mailbox and no confidential health channel; do not send patient information |

## What is never stored centrally

- Patient name, date of birth, RAMQ, telephone, answers, notes, transcript, laboratories or documents.
- Pharmacy private keys, staff passwords, staff sessions or clinical databases.
- Plaintext request/response payloads, poll tokens or connector secrets.
- DKG graph data, source-ingestion artifacts or VM/SWM content.

## Backups, recovery and deletion limits

- D1 and Durable Object storage are managed Cloudflare services. Platform storage recovery, point-in-
  time restore and backup retention are vendor features whose exact configuration and retention are
  **unknown** until the owner records them. A SQL `DELETE` removes the live row; it is **not** a promise
  that every provider backup or log copy is instantly erased.
- Expiry is enforced at every public/authenticated read, not only by cleanup. Cleanup is deliberately
  best-effort and bounded.
- Destructive deletion of clinical records remains a pharmacy-local decision under an owner-approved
  retention schedule. This repository does not invent a clinical retention period or a backup-wipe
  guarantee.

## Threats and trust boundaries

- The relay sees ciphertext and identifying metadata (who registered, which pharmacy, timing, size).
- The public site and browser code are platform-distributed. A compromised central origin could
  substitute a key or read plaintext before encryption; the envelope does not remove that trust.
- Cloudflare is a subprocessor/trusted hosting provider for the public plane. This is not a claim of
  Canadian/Québec residency or of anonymity.
- A disconnected pharmacy cannot receive new intake. The public site and central relay can survive a
  home/pharmacy outage, but there is no central clinical fallback and no indefinite offline queue.
