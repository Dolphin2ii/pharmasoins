# Manual source intake runbook (RAMQ, oversized Réclamacie)

Automation never bypasses access controls. Sources behind a Cloudflare Managed Challenge (RAMQ
`www.ramq.gouv.qc.ca`, HTTP 403 with `cf-mitigated: challenge`) and documents above the shared
8 MiB acquisition cap are staged by an operator instead.

## RAMQ (Manuel des pharmaciens, Infolettres)

1. Download the PDF manually in a normal browser. Do not script the challenge.
2. Keep the exact official URL and note the download date.
3. Stage it through the bounded CLI, which keeps the provenance, the PHI screen and the private
   working-memory layer:

   ```sh
   node scripts/intake.mjs --file ~/Documents/notebot/AI\ PharmAgent/manuel.pdf \
     --source 'https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/manuel-pharmaciens' \
     --slug ramq-manuel
   ```

   The Obsidian folder `/home/miniclaw/Documents/notebot/AI PharmAgent/` is the only vault folder the
   vault stage reads. Never place patient information there.
4. `intake.mjs` writes a private draft, a receipt and the source SHA-256. Curation, reuse checks and
   publication stay separate; nothing is shared automatically.

## Oversized Réclamacie PDFs (asthme, DM, MPOC)

`reclamacie-sources.mjs` reports `oversized-manual-required` for the three manifest entries above
8 MiB instead of failing the cycle. To stage one:

1. Download the PDF manually and confirm its size and SHA-256 against `reclamacie-sources.json`.
2. Split it by page range into parts under 8 MiB, e.g. `pdftk input.pdf cat 1-40 output part1.pdf`.
3. Run `node scripts/intake.mjs --file part1.pdf --source '<manifest url>' --slug reclamacie-<id>-p1`
   for each part, then record the manual split in the review note.
4. The source stays private working memory until the reuse and human-review gates pass.

## Large official HTML/PDF above the 256 KiB draft cap

`intake.mjs` splits an oversized document deterministically into `part i/N` assets that share the
same `sourceSha256` and `sourceDocument`, each under 256 KiB, so review and publication stages keep
their bound. No manual step is needed; the parts stay private and unreviewed.
