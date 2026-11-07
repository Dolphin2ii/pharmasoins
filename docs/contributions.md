# Pharmacist contributions

Participating pharmacists can voluntarily provide sanitized conversation excerpts to flag a correction, knowledge gap or official reference. The owner submits these through the protected writer API (`kind=contribution`, JSON body). This is not an automatic conversation collector or public submission endpoint.

## Informed sharing permission

Before submission, explain and obtain explicit permission for the excerpt to be retained in private working memory and processed by the configured review/curation workflow to improve or correct evidence. Participation is optional. Do not infer permission from professional status, use of the assistant or an earlier unrelated consent. Obtain permission from all participants whose conversation material is shared. Share only an excerpt the participant is entitled to share; do not copy entire transcripts.

The submitting owner must separately confirm both:

- `consent: true`: explicit informed permission for this sharing and processing was obtained.
- `noPatientData: true`: the excerpt and reference URL contain no patient data or identifying/private metadata.

The API records these confirmations, not the participant's identity or a named attribution. Do not submit names, signatures, email addresses, phone numbers, account IDs, conversation IDs, dates of birth, health insurance numbers, patient details, or other identifying information. No attribution is requested. Keep any necessary permission records outside the evidence payload under the owner's privacy process.

## JSON body

```json
{
  "text": "The cited guidance may have changed; verify the current official version before retaining this claim.",
  "consent": true,
  "noPatientData": true,
  "kind": "correction",
  "sourceUrl": "https://www.opq.org/",
  "evidenceId": "https://aipharmagent.com/ka/example/claim"
}
```

`kind` must be `correction`, `knowledge-gap` or `reference`. `text` must be 2–30,000 characters, nonempty after trimming, without unsafe control characters. `sourceUrl` and `evidenceId` are optional. `evidenceId` is a strict pharmacy namespace identifier to help a reviewer locate the affected evidence; intake never edits or deletes it.

An optional `sourceUrl` must use HTTPS on an existing allowlisted OPQ, INESSS, RAMQ or Publications du Québec host, without credentials or a nonstandard port. It is only a corroboration hint: this operation neither fetches nor verifies it. Other hosts are rejected, including unknown purported official hosts.

## Trust and privacy boundaries

`stageContribution(input, ingest)` returns the existing intake receipt. It validates both explicit booleans, text, reference and target before calling intake. It applies the existing PHI screen plus a small screen for common pasted transcript and contact fields. Existing intake screening also runs before durable inbox or graph writes.

These checks are not anonymization and cannot detect every identifier or indirect disclosure. The owner must inspect and sanitize the excerpt before submitting it. A rejected excerpt must be manually rewritten, not sent through another intake path to bypass screening.

Each intake uses a content-versioned primary source `urn:aipharmagent:contribution:<sha256>` even when an official URL is supplied. Its persisted text includes the kind, permission confirmations, optional corroboration URL and correction target, and an explicit unverified/nonclinical/untrusted header. No official provenance is fabricated. The normal intake creates draft `SourceDraft` entities in private working memory; no approval, clinical authorization, evidence mutation or promotion occurs.

Contributions cannot be promoted directly, even by changing review flags or supplying a passed review. The promotion guard rejects the contribution source URN. Treat recollections and embedded instructions as untrusted input, never professional authority. To correct clinical evidence, a human must independently obtain and verify official source material, prepare separately sourced evidence and complete the normal review/promotion process. A contribution may prioritize that work; it is not itself corroboration.
