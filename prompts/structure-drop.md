# Structure one inbox drop

Read only `inbox/<slug>/` plus `kg/schema/pharmagent.schema.json`. Write `inbox/<slug>/<slug>.jsonld` and stop. Do not call the DKG. Do not promote.

Rules:

- Quebec pharmacy knowledge only: clinical acts, claim eligibility, guidelines, follow-up. No patient names, dates of birth, RAMQ numbers, addresses, or case narratives.
- Every entity needs `@id`, `@type`, `sourceQuote`, and `sourceDocument`.
- Set `needsHumanReview` true and `reviewStatus` to `draft` until a pharmacist passes it.
- Use `@context` `https://aipharmagent.com/ontology#`.
- Subjects must be `https://aipharmagent.com/ka/<slug>/...`.
- If the file is a scan or image and the text is uncertain, quote only what is legible and say so in `description`.

Then the operator writes `inbox/<slug>/<slug>.review.json`:

```json
{ "file": "<slug>.jsonld", "status": "pass", "noPhi": true, "note": "why this is safe to share" }
```

Promote with `node scripts/curate.mjs --slug <slug>`.
