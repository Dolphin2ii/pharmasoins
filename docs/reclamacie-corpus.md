# Reclamacie public clinical corpus

Verified 2026-10-30, read-only. Public availability is not a clinical endorsement or a redistribution license. Human source-rights, version, clinical accuracy and PHI review remain required. No promotion or sharing was performed.

## Hosting boundary

The locally hosted site is served by the existing Nginx Proxy Manager container. Its Reclamacie server block serves static site files; `/auth/`, `/outils/collecte-clinique/` and `/outils/vaccination/` are separate application routes. They are **not** corpus sources. Discovery inspected the named proxy configuration and only PDF filenames in the static root and its `ajustements`, `formulaires` and `notes` directories. No patient application storage, access logs, authentication records or personal folders were scanned. Private host paths are deliberately absent from the public manifest.

## Public inventory

All 47 PDF URLs returned HTTP 200, with `application/pdf` for the 38 HEAD checks outside the toolbox manifest. All nine toolbox PDFs were fetched publicly and matched the corresponding static-site bytes by SHA-256. The manifest records exact original URLs, hashes, sizes and page counts. Local metadata is not proof of authorship or licensing.

**Bounded intake manifest:** `reclamacie-sources.json` contains only these nine `/ajustements/` PDFs:

| Toolbox | Pages | Bytes | Existing legacy entities | Live WM triples |
| --- | ---: | ---: | ---: | ---: |
| Anticoag | 44 | 8,018,779 | 11 | 0 |
| Asthme | 99 | 13,778,581 | 90 | 900 |
| DLP | 36 | 5,366,551 | 30 | 300 |
| DM | 114 | 11,280,724 | 112 | 1,120 |
| HTA | 42 | 2,314,774 | 42 | 420 |
| HypoT4 | 21 | 543,835 | 21 | 210 |
| MPOC | 74 | 11,184,292 | 56 | 560 |
| Migraine | 73 | 2,883,806 | 78 | 780 |
| TDAH | 94 | 4,714,279 | 82 | 820 |

The filename convention is `https://reclamacie.com/ajustements/<Toolbox>-boite-a-outil.pdf`. Exact case is preserved in the manifest.

**Other publicly served PDFs, inventoried but not enabled for intake:**

- Site root: `Entente-2022-2025.pdf`, `Formulaire-de-transfert.pdf`, `Guide_exercice_OPQ.pdf`, `Loi-41-et-31-version-coloree-vAutomne-2023.pdf`, `Resume_PL31_OPQ.pdf`, `condition_mineur.pdf`, `condition_mineur_resume.pdf`, `fr-sacs-tableau-resume-des-actes-professionnels-du-pharmacien-v1.pdf`, `infolettre_entente_2022_2025_ramq.pdf`, `manuel-pharmaciens-mars-2025.pdf`, `manuel-pharmaciens_2025-08-26.pdf`, `mvl.pdf`, `post_hospitalisation.pdf`, `prescription-for-cardiovascular-protection-with-diabetes.pdf`.
- `/formulaires/`: `<Topic>-Transfert-scanner.pdf` for Anticoag, Anxiete, Asthme, DLP, DM, Depression, HTA, HypoT4, Insomnie, MPOC, Migraine, TDAH.
- `/notes/`: `<Topic>-Notes-communautaires-scanner.pdf` for the same 12 topics.

These transfer/note filenames describe potentially blank clinical templates. Their contents were not assessed; public reachability alone must not establish that they contain no PHI. They are intentionally excluded.

## Existing ingestion versus live memory

The nine matching `kg/jsonld/*-boite-a-outil.jsonld` files contain 522 legacy entities. Their `sourceDocument` fields refer to legacy document identifiers, not original public Reclamacie URLs. No corresponding named toolbox intake receipts were found under the current inbox; that absence does not prove ingestion never happened elsewhere.

Read-only authenticated `dkgRequest('POST', '/api/query', ...)` requests used `contextGraphId: 'aipharmagent'`, separately with `view: 'working-memory'` and `view: 'shared-working-memory'`. Only counts grouped by known toolbox identifiers were returned, never source quotes or patient data.

```sparql
SELECT (COUNT(*) AS ?count) WHERE {
  ?s ?p ?o .
  FILTER(CONTAINS(LCASE(STR(?s)), "boite-a-outil"))
}
```

WM has **5,110 matching triples**, consistent with eight legacy toolboxes. Anticoag has a local legacy file but no matching WM subject in the grouped query. SWM has **zero matching triples**. Do not describe this corpus as shared, clinically ready, approved or published. Count presence does not verify the content matches the current public PDFs or is clinically valid.

## Bounded runner

```sh
node scripts/reclamacie-sources.mjs --dry-run
node scripts/reclamacie-sources.mjs --stage --limit=3
node --test test/reclamacie-sources.test.mjs
```

`stageReclamacie()` is also exported for an existing scheduler. No additional service or timer is installed. The CLI exits nonzero when any document is blocked, while returning successful document results; retries use the existing intake content/provenance idempotency.

The runner validates exact public PDF paths and hashes before staging verified public bytes through the existing `ingest()` API with `source` set to the original public URL. Temporary files are newly created private snapshots, never symlinks into the website or personal folders. Redirects are refused. It does not read local hosting paths, trust a whole directory, disable PHI guards, approve, promote or share anything.

### Explicit blockers

1. Shared intake now explicitly includes **`reclamacie.com`** (and `www.reclamacie.com`) in its public-source allowlist. The runner still checks the exact canonical host and refuses to use `--file` as an allowlist bypass; redirects remain forbidden.
2. Asthme, DM and MPOC exceed the unchanged 8 MiB intake limit and are blocked before downloading. Use a separately reviewed bounded page-extraction workflow with original URL, hash and page provenance; do not globally relax the cap for this corpus.
3. PDF OCR/text and raw metadata PHI guards remain active. A blocked template is not evidence of patient data and must not be exempted wholesale. Anticoag and other mixed/scanned PDFs can encounter the existing ten-page OCR cap.
4. The manifest pins source hashes. A revised public PDF stops staging until a human verifies and updates its provenance. Rights remain unknown even when bytes match.
5. Live bounded verification ran `node scripts/reclamacie-sources.mjs --stage --limit=3` after allowlisting. Anticoag and DLP passed public-byte hash verification but existing intake refused both with `Possible PHI in source; de-identify before intake`. Asthme was blocked before download by the 8 MiB cap. No new WM drafts or SWM promotions resulted. These failures need targeted human inspection, not a blanket guard bypass; the runner exits 1 and retains the blockers in its report.
