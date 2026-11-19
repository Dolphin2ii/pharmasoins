# Incident response playbook (public plane)

Status: operational draft. It does not create a legal notification decision and does not replace
counsel. Never put patient identifiers, credentials, ciphertext bodies or raw logs in this repository.

## First 30 minutes

1. **Stop the bleed.** If a credential or operator token may be exposed, revoke the connector
   (`relay/cloudflare-cli.mjs revoke-connector`) and rotate the Worker secret (`wrangler secret put
   OPERATOR_TOKEN`). Do not reuse the DKG node-operator token or another project's credential.
2. **Record facts only.** Start a private incident entry outside Git: incident id, UTC start, detector,
   affected service (`pages`, `worker`, `D1`, `durable-object`, `connector`, `email`), observed symptom,
   actions taken, who acted. Do not paste patient data.
3. **Preserve evidence.** Export only the minimum sanitized platform metadata needed (timestamp, status
   code, route, request id). Never export envelope ciphertext, poll tokens, connector secrets or
   registration free text into an unapproved channel.
4. **Contain.** If the public Worker is compromised, disable the Pages service binding or route rather
   than leaving a broken trusted write path. If a pharmacy connector is compromised, revoke it and
   require a fresh enrollment + independent review for replacement.
5. **Assess.** Determine whether the event involves personal information (registration data is personal
   information), clinical data (should not be central), credentials, availability only, or a false
   receipt. Do not label a technical 202 as delivery.

## Owner / privacy officer decisions (not automated here)

- Whether a confidentiality incident must be recorded and notified under applicable law.
- Which individuals, pharmacies or authorities must be informed, and by whom.
- Whether to suspend real/synthetic intake, withdraw a pharmacy from the directory, or deactivate a
  pharmacy.
- Whether a processor (Cloudflare, GitHub, email) must be engaged.

## Recovery

- Re-deploy only from a reviewed commit; apply D1 migrations non-destructively.
- Confirm `/relay/v1/health` reports the expected nonclinical readiness and no unexpected real-patient
  readiness.
- Confirm directory publication, connector authentication, key approval and revocation with synthetic
  checks.
- A disconnected pharmacy remains disconnected: do not invent a central clinical fallback or a message
  that says a request was received when it was not.

## Register template (private, outside Git)

```
Incident id:
Detected at (UTC):
Detected by:
Services:
Symptom:
Personal information involved? yes/no/unknown
Clinical data involved? yes/no/unknown (central should be no)
Credentials involved? yes/no
Containment actions + time:
Evidence location (private):
Owner notified at:
Privacy officer decision:
Notifications made (who/when):
Root cause:
Corrective actions + owner:
Closure date:
```

No patient name, RAMQ number, telephone, answer, note, laboratory value, password or token belongs in this
register.
