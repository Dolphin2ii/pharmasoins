# Candidate publication and separate human verification

## Active publication contract

SWM is a source-backed discovery/retrieval layer, not certification of clinical correctness. Automated WM-to-SWM publication is authorized without prepublication human clinical approval only after deterministic structure, exact source support, complete provenance, privacy, source-reuse and duplicate/version checks pass. A citation alone is insufficient. Unsupported, unresolved or blocked material stays in private WM. `scripts/publish-eligible.mjs` implements the conservative exact-excerpt path. Connected tests and first live publication/readback passed on 2026-11-02; measured evidence and limits are recorded in `dev-memory.md`.

Every automatically published payload must carry the exact label **automatically curated; not human verified**. Automated checks never create human attestations. Human verification is separate, bound to the exact verified payload, and never migrates to changed content. Confirm platform VM semantics before using VM to represent that status. Readers query SWM only, never draft fallback, and retain provenance, warnings and verification status. A pharmacist must verify clinical applicability and proposed patient-specific actions at use time; patient-service launch requires separate organization authorization.

## Existing preparation format

The following describes the existing preparation and optional legacy human-verification path, not a human-approval prerequisite for automated publication. Its legacy review flags/templates are not proof of verification and must not be relabeled as human approval by automation.

Curator proposals are local extraction suggestions, not approvals. Keep the original source draft unchanged. This command converts one matching proposal into a separate structured candidate drop; it never calls the model, DKG, or a sharing endpoint.

```sh
node scripts/prepare-review.mjs --slug SOURCE_SLUG
```

`AIPHARM_INBOX` can override the default `inbox/`. The source directory must contain `SOURCE_SLUG.jsonld`, a completed `intake.receipt.json` bound to its parsed payload (status `written`, graph `aipharmagent`, matching slug, private `working-memory`, `shared:false`), and exactly one `curator-*.proposal.json` matching its current SHA-256 source hash. A stale, malformed, ambiguous, empty, or unverifiable proposal fails closed. Resolve ambiguity manually rather than silently selecting a proposal.

The command prints a deterministic `candidate-<hash>` slug, where the hash is SHA-256 of `prepare-review:v5:<proposalHash>`, and creates:

- `inbox/<candidate-slug>/<candidate-slug>.jsonld`: structured `pharm:ClinicalCandidate` entities with jurisdiction, topic, claim, recommendation (the same claim, retained for coverage tooling), uncertainty, optional effective and inclusive end dates, and exact source quote/document/page provenance. One logical claim produces one entity. `sourceEvidence` stores all 1–10 separate supporting passages as a bounded JSON RDF literal, each with `sourceDocument`, `sourceQuote` and nullable `pageNumber`; readers return the parsed array. Compatibility fields retain the first passage. Disjoint passages are never concatenated into a supposedly contiguous quotation. Unknown primary pages remain absent; unknown passage pages remain null, not invented. Legacy split entities are not retroactively grouped.
- `inbox/<candidate-slug>/review.template.json`: payload hash, blank reviewer, all approval booleans false, and `status: "human_review"`. This is deliberately **not** the receipt filename consumed by `curate.mjs`.

Every entity has `needsHumanReview: true` and `reviewStatus: "human_review"`. Provenance uses `urn:aipharmagent:source-draft:<sourceHash>` and `urn:aipharmagent:curator-proposal:<proposalHash>`, never local file paths. SHA-256 hashes and warnings are retained. The proposal hash is over exact file bytes. The review `payloadHash` uses `curate.mjs`'s parsed-JSON hashing convention. `effectiveDate` must be null (omitted from the candidate) or an exact valid calendar `YYYY-MM-DD`, without whitespace; unknown dates must be null. Optional `endDate` accepts the same exact calendar format, null or omission, and cannot precede a known effective date. Preparation omits unknown dates. Reader results retain source/proposal fingerprints and all bounded source-wide warnings; absence of warning triples is not source approval.

Repeating preparation is idempotent only while generated files remain byte-for-byte unchanged. Changed files are never overwritten. After human edits, do not rerun preparation to refresh the hash: use the explicit command below. Keep the original source and proposal locally for verification. Older candidates containing `file://` provenance cannot pass promotion. Rerun preparation on their source to create a distinct versioned candidate; old candidates and human edits remain untouched, and new candidates require fresh human review. No approval is migrated.

Promotion recursively checks every `@id` (and string sourceDocument). Only opaque URNs and public-form HTTPS identifiers are accepted; pharmacy IDs, external HTTPS sources, `urn:aipharmagent:`, legacy `urn:pharmagent:` (rewritten as before), and test URNs remain compatible. File, HTTP, data, executable, relative-path, credential-bearing, IP-literal, and local-host identifiers are rejected before DKG calls. This is syntactic screening, not DNS resolution or proof that an external domain is public or authoritative.

Promotion accepts only `pharm:ClinicalCandidate` (or its full ontology IRI), matching the reviewed evidence reader. Legacy `ClinicalAct`, `ClinicalDocument`, and `Guideline` drops must be manually converted and reviewed again; no inbox data or approvals are migrated. Every promoted entity requires a nonblank string `claim` (at most 4000 characters), `topic` (120), `sourceQuote` (12000), and source document. `recommendation` alone is not a searchable claim. Human edits should keep `claim` and `recommendation` aligned. A present `effectiveDate` or `endDate` must be a real calendar date in exact `YYYY-MM-DD` form; omit unknown dates rather than storing null. The end date is inclusive and cannot precede the effective date. Future dates are accepted, but retrieval labels them future, not currently applicable. Existing malformed shared dates remain unknown in the reader.

## Source and prompt migrations

Missing or mismatched intake receipts block extraction and preparation. Do not create a receipt merely to bless an edited source; restore a verifiable original or re-ingest the permitted original through guarded intake. Receipts establish local consistency, not authority or clinical approval.

The real curator runner checks that the installed pharmacy agent Markdown and any project agent file byte-match `prompts/aipharmagent-curator.md` before spawning. Deploy this pharmacy-only definition together with a prompt update; do not restart or alter unrelated agents. This file check does not certify merged configuration or model compliance.

A curator prompt change does not silently replace an existing source-matching proposal. Preserve its proposal, prepared packages and any human reviews. Explicitly archive/supersede the old proposal outside the source directory before requesting re-extraction, only when a new extraction is actually needed; do not migrate approval. Existing validated legacy proposals can still be prepared under v5 with complete evidence sets. Prior v3/v4 packages and human edits remain untouched. Review the v5 package rather than older quote fragments; approval never migrates. Promotion validates each decoded supporting passage's shape, primary-citation consistency, source eligibility and privacy—not just the JSON literal's surface text.

## Optional human verification and the legacy curate gate

1. Open the original source, proposal, candidate JSON-LD, and review template. A qualified human must verify source authority/current validity, jurisdiction, every recommendation and quotation/page, uncertainty, and privacy. Unknowns require investigation, not automatic approval. Reject or edit unsupported claims; automated quote matching is not clinical validation.
2. Edit the candidate JSON-LD as necessary. Only after completing review, set **every** accepted entity's `needsHumanReview` to `false` and `reviewStatus` to `"reviewed"`. Remove rejected entities; at least one must remain. Verify provenance still describes the evidence accurately.
3. Copy `review.template.json` to `<candidate-slug>.review.json` in the same directory. A human must enter a nonblank `reviewer`, explicitly set `sourceReviewed`, `clinicalReviewed`, `privacyReviewed`, and `noPhi` to `true`, and set `status` to `"pass"` only when each attestation is justified. Leave the template unchanged.
4. After the final payload edits, recompute the receipt's `payloadHash` locally. This command **only updates the hash**, never approval fields. Replace the example slug with the actual generated slug:

   ```sh
   node --input-type=module - candidate-OUTPUT_HASH <<'NODE'
   import fs from 'node:fs/promises';
   import path from 'node:path';
   import { payloadHash } from './scripts/curate.mjs';
   const slug = process.argv[2];
   if (!/^candidate-[a-f0-9]{64}$/.test(slug)) throw new Error('Invalid candidate slug');
   const dir = path.join(process.env.AIPHARM_INBOX || 'inbox', slug);
   const payload = JSON.parse(await fs.readFile(path.join(dir, `${slug}.jsonld`), 'utf8'));
   const receiptPath = path.join(dir, `${slug}.review.json`);
   const receipt = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
   receipt.payloadHash = payloadHash(payload);
   await fs.writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
   NODE
   ```

5. Check the existing gate without sharing:

   ```sh
   node scripts/curate.mjs --slug candidate-OUTPUT_HASH --dry-run
   ```

A passing dry run is a technical gate, not a clinical endorsement. Running legacy `curate.mjs` without `--dry-run` shares the human-reviewed payload only when its genuine exact-payload attestations pass. This legacy workflow is not the automated publisher's approval prerequisite. Never copy approval receipts from another payload or assume a matching hash proves clinical correctness. Automated publication follows the active contract above, never fabricated human attestations.

## Conservative automatic path

```sh
node --env-file=.env scripts/resolve-opq-source.mjs delegation 2,5 --stage
node --env-file=.env scripts/review-queue.mjs --slug SOURCE_SLUG
node --env-file=.env scripts/publish-eligible.mjs --slug SOURCE_SLUG --dry-run
node --env-file=.env scripts/publish-eligible.mjs --slug SOURCE_SLUG
```

Resolution retrieves only a named original under existing bounds and privacy checks. It derives a source-payload-bound `publication-eligibility.json` only when the staged original contains the exact OPQ partial-reproduction permission; it never overwrites existing rights decisions. Missing/unknown rights block publication. Current automatic rights support is intentionally OPQ-only, not a generic license inference. Publication regenerates the candidate from source/proposal/receipt rather than trusting editable prepared output. It uses the primary exact quotation as claim, keeps all original passages/warnings, adds limitations, omits inferred dates and sets jurisdiction unknown. It publishes at most one OPQ excerpt, 2,000 supporting-passage characters and one quarter of staged source text.

The immutable `automated-<payloadHash>` asset is atomically sealed/shared, not chain-published. Exact remote WM/SWM readback and per-source locking protect retries; receipts follow successful SWM verification. An absent local receipt never causes blind duplicate sharing. Unexpected remote content requires operator recovery. Stale crash locks must not be deleted until the process is confirmed stopped. These engineering checks do not establish clinical correctness or legal interpretation of reuse terms.
