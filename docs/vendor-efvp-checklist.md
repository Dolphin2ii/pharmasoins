# Vendor and EFVP checklist — Cloudflare public plane

Status: checklist for the owner/privacy officer and counsel. Empty boxes mean **unresolved**. A checked
box in this file is not legal approval and is not evidence that a contract or assessment exists.

## Processing inventory

- [ ] Confirm the legal operator/controller and the RPRP (name/title/contact).
- [ ] Confirm the purposes: public directory, pharmacy enrollment/review, encrypted relay, abuse
      protection, operational audit.
- [ ] Confirm categories of personal information: registration contact/identity claims, optional coarse
      geolocation, representative/authority evidence, terms acceptance, routing metadata, operator
      review evidence, logs.
- [ ] Confirm no central clinical data, private key, staff password or clinical session.
- [ ] Confirm retention per category, including backups, logs and CI/build artifacts. Today: undefined /
      platform setting unknown.

## Vendors and locations

- [ ] Cloudflare: plan, account owner, Workers/Pages/D1/Durable Objects/Email Routing, data location
      option, exact processing locations, subprocessor list, contract/DPA.
- [ ] GitHub: repository visibility, Actions logs, artifact retention, who can read them.
- [ ] Email: `info@pharmasoins.ca` routing destination, mailbox provider, access list, no clinical use.
- [ ] Any voice/SMS provider: not configured in this slice; do not add without a separate assessment.
- [ ] Domain/DNS registrar and any tunnel/tunnel provider.

## EFVP / Loi 25 analysis (outside-Québec transfers)

- [ ] Describe the data flow (`docs/cloudflare-data-flow.md`) and validate it against the deployed
      configuration.
- [ ] Assess sensitivity, volume, use, retention and access.
- [ ] Assess the possibility that data is processed outside Québec and the resulting risks.
- [ ] Identify mitigation: minimization, encryption in transit/at rest, access control, TTL, redaction,
      no third-party analytics.
- [ ] Record residual risk and whether the transfer is acceptable.
- [ ] Decide whether a privacy impact assessment must be updated before real-patient activation.
- [ ] Record the decision, date, owner and review date.

## Security review inputs

- [ ] Threat model the public Worker, D1, Durable Objects, Pages service binding, GitHub Actions and
      operator token.
- [ ] Verify rate limits use only platform-authenticated client identity.
- [ ] Verify no secret/PHI in logs, URLs, build previews, PR/fork builds or error responses.
- [ ] Verify revocation/replacement races and D1/DO authority split.
- [ ] Verify expiry-before-read and one-time response consumption.
- [ ] Verify backup/restore and deletion limitations are documented, not overclaimed.
- [ ] Independent security/privacy/clinical review signed off.

## Contract and professional questions

- [ ] Determine whether the service is a technology service only; do not claim it is a clinical service.
- [ ] Confirm pharmacy professional obligations, recordkeeping, identity verification and emergency
      routing.
- [ ] Confirm whether LRSSS or another regime applies and obtain counsel's opinion.
- [ ] Confirm mandatory-law carve-outs and the enforceability of the participation conditions.
- [ ] Confirm insurance, liability and the legal entity status (do not invent them).

## Real-patient launch gate

All of the following must be true and recorded by the owner, not by a config boolean:

1. Legal operator/RPRP identified.
2. EFVP completed, including outside-Québec processing.
3. Processor contracts and locations recorded.
4. LRSSS/professional opinion obtained.
5. Retention, backup and deletion schedule approved.
6. Access/correction/portability procedure and accountable owner in place.
7. Incident response and private register in place.
8. Independent security, privacy and clinical review complete.
9. Participation conditions validated by Québec counsel and versioned.
10. Explicit owner authorization to collect real patient data.

Until then: synthetic/demo only; `realPatientReady:false`.
