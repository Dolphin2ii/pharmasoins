# Relay and connector threat model (summary)

Scope: the accountless public intake, the relay transport and the pharmacy connector. This is a working
threat summary for the current code, not an audit. Synthetic data only.

## Assets

1. Patient answers, identity, callback number and the resulting clinical case (pharmacy-owned).
2. Form and tracking capabilities (bearer secrets inside envelopes).
3. Pharmacy private key and connector credential.
4. Pharmacy database and backups.
5. Availability of the intake flow and the pharmacy record.

## Adversaries and controls

| Adversary / event | Control | Residual risk |
|---|---|---|
| Network observer | TLS plus the application envelope (ECDH P-256 + HKDF + AES-256-GCM) | Traffic metadata remains visible |
| Malicious or compromised relay reading payloads | No private key; ciphertext only; no SQL/file API | Relay can deny service, observe metadata, log ciphertext |
| Relay substituting the pharmacy public key | Every flow derives the fingerprint from the actual JWK, refuses a label/JWK disagreement, and compares with a value obtained independently of the relay (local connector code, staff-issued link, patient telephone code) **before** any code, credential or patient field is sent; `callRelay`/`sealRequest` enforce the binding. Staff central also requires the connector token, and the QR link value came from the encrypted staff session | Public self-start fails closed, so a substituted key yields no form rather than unverified clinical data. The comparison is a truncated 128-bit fingerprint, not a signature or attribution of a phone call; connector generation and delivered JS remain trusted. A weaker policy would need explicit owner approval and is only reachable through a loopback-only synthetic flag |
| Staff credential phishing through a substituted key | The connector verifies the full local-connector fingerprint and issues a token that `staff.login` requires; a failed or expired verification sends the staff member back to the gate | A staff member who reads the code from a substituted page instead of the pharmacy's own connector defeats the check; the UI says not to, and the page never displays a "verified" state without the connector's token |
| Relay forging a response | Response key derived from the same ECDH session; browser accepts exactly one response | A compromised browser/JS can bypass everything |
| Replay of a request | Durable request-id claim in the connector; one response per session; bounded lifetime | Same request id reused with different ciphertext is refused |
| Tampered header/ciphertext | Header is AES-GCM AAD; open failure yields one opaque code | None beyond availability |
| Cross-pharmacy routing | Header/tenant binding in the AAD, connector tenant check, directory key match, separate databases and secrets | A relay could route ciphertext to the wrong pharmacy, which then cannot decrypt it |
| Stolen form capability | 256-bit random, hashed at rest, single scope, 15 min, single use, revocable; tracking is separate | Anyone holding the link can edit until submit/expiry (by design) |
| Stolen central staff session | Hash-only storage, 8-hour expiry, logout revocation, account/role re-check on every call, per-pharmacy cap, username throttling | A stolen token works from any network until expiry; revoke by logging out or changing the staff file and waiting for the next call |
| Stolen tracking link | Read-only, minimal status, separate expiry, staff reissue/revoke; unknown/expired/revoked look identical | Status of one request is exposed to the holder |
| Token leakage to third parties | Capability inside the envelope; tracking in the URL fragment and stripped on load; no referrer; CSP | Browser history/screenshots and the user's own device remain |
| Replayed or duplicated final submit | Stable submission id + payload hash + durable receipt; idempotent clinical commit keyed on submission id | None observed; a crash before the receipt is written loses the request (nothing was acknowledged) |
| Connector credential theft | Independent secret per connector, hashed at relay, revocable; no sharing with the node operator token | A stolen credential can impersonate that pharmacy's transport until revoked |
| Key rotation/recovery | Old key retired in the directory; previous keys kept locally; browsers must re-verify; connector re-enrolls after restore | Patients may be blocked until they verify the new code |
| Malicious delivered JavaScript | First-party assets, strict CSP, no inline/third-party script, reviewed releases | A compromised relay origin can read plaintext before encryption |
| Compromised pharmacy host | Local access controls are the boundary; the envelope ends there | Endpoint compromise is out of scope for cryptography |
| Abuse / enumeration | Directory requires an exact normalized phone; no list-all; rate limits; per-pharmacy in-flight cap; active-case cap; identical refusal codes | Phone-number probing can reveal whether a pharmacy participates (public information) |
| Oversized / slow input | Body bounds at relay and connector, 96 KiB payload, 10-minute lifetime, long-poll bounded, retries capped with backoff | Denial of service is always possible at some cost |
| Full disk / crash during submit | Receipt written before the clinical write; failed state retried; unconfirmed receipts never purged | No specific full-disk test was run |

## Explicit non-goals

- Protecting against a compromised browser, a malicious extension or a coerced patient.
- Hiding which pharmacy is contacted or when.
- Proving that a pharmacy key belongs to the pharmacy without an out-of-band trust anchor.
- Guaranteed delivery, uptime or a clinical response deadline.
- Database encryption at rest (OS volume encryption is a deployment decision).
- Closed-browser push, email, SMS or calendar auto-update.

## Operational requirements

- HTTPS with a valid certificate and no third-party script or analytics on the intake page.
- Relay state backups and a reviewed update process for the delivered page.
- Pharmacy-held backup and key-recovery procedure; a lost key is unrecoverable.
- Revoke a connector on staff departure or suspected compromise; rotate the pharmacy key if needed.
- Review the CSP and asset list at every release; do not weaken it for convenience.
