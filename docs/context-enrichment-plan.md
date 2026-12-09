# Context Enrichment Plan — Pharmasoins Knowledge Graph

Status: proposal · Owner: maintainers · Scope: `pharmasoins` context graph, MCP surface, and pharmacist AI grounding
Last measured: 2026-12-09

This plan lists what can be **legitimately** collected from the web to close the knowledge gaps in the
`pharmasoins` graph, and the steps to ingest it without copying protected works or weakening provenance.

---

## 1. What the graph already contains

| Asset | Count | Source of truth |
|---|---|---|
| Clinical protocols (PL 67, PL 41, PL 31, chronic) | 55 (+1 template) | `protocols/conditions/` |
| Clean-room clinical guidelines | 8 | `protocols/guidelines/` |
| Fee-schedule acts (LAM/RGAM) | 35 | `protocols/billing/` |
| Bill 67 / RAMQ decision trees | 4 (448 nodes) | `clinical/shared/pl67-decision-trees.mjs` |
| Reference catalog entries | 115 in file, 110 published | `protocols/references-catalog.json` |
| Health Canada DPD products | 160 | graph `ps:ProductMetadata` |
| Primary citations | 464 | graph `ps:PrimaryCitation` |
| Clinical calculators | 36 | protocol decision data |

## 2. Gap analysis

### 2.1 Clinical coverage gaps

- **Bill 67 examples with no protocol:** acute otitis media, otitis externa, tinea/cutaneous fungal
  infection, gout, pinworms (oxyures), scabies.
- **Chronic conditions with no guideline:** heart failure, CKD, depression/anxiety, osteoporosis,
  gout, obesity, chronic pain/opioid use, insomnia, substance use, dementia, epilepsy, IBD, psoriasis.
- **Pediatrics:** only a handful of pediatric protocols (diaper rash, thrush, pediculosis). No
  weight-based pediatric dosing reference.
- **Pregnancy/lactation:** nausea/vomiting and prenatal vitamins only; no gestational diabetes,
  pregnancy hypertension, mastitis, or lactation risk reference.
- **Geriatrics:** no deprescribing protocols despite the deprescribing fee acts, no falls/BEERS tooling.
- **Vaccination:** `clinical/shared/vaccination-domain.mjs` exists, but no PIQ schedule or vaccine
  protocol in the graph.

### 2.2 Knowledge-type gaps

| Missing layer | Why it matters for the pharmacist agent |
|---|---|
| Drug monograph facts (dose, CI, warnings) | Protocols name drugs but do not carry per-drug labels |
| Renal/hepatic dose adjustment tables | Most chronic protocols flag "adjust" without numbers |
| Interaction database | Only guideline-level interactions; no pair lookup |
| Pregnancy/lactation risk | Needed for the pregnancy and contraception protocols |
| Coverage/price/shortage per DIN | Claimability stops at the act; it cannot answer "is this covered, in stock, at what price" |
| Lab reference intervals | No interpretation support for the monitoring milestones |
| Antimicrobial stewardship (duration, local resistance) | PL 31/41 protocols lack duration/resistance context |

### 2.3 Structural gaps

- No source registry, no licence metadata, no freshness TTL per source.
- Catalog has 56 entries behind a free account: metadata only today, and must stay that way.
- No entity types for shortages, prices, vaccine schedules, or dosing rules.

---

## 3. Scrapeable source inventory (rights-aware)

Rights legend: **OPEN** = open licence that permits reuse with attribution · **ATTR** = public but
requires attribution and no bulk redistribution · **CITE** = extract short facts/quotes with citation
only, never bulk text · **PERM** = explicit permission required · **NO** = do not ingest.

### Tier A — official, high value, defensible

| # | Source | Adds | Access | Rights | Cadence |
|---|---|---|---|---|---|
| 1 | Health Canada DPD (bulk + API) | Product, DIN, ingredient, form, status | API/CSV | OPEN (OGL-Canada v2.0) | weekly |
| 2 | Health Canada Product Monographs | Dose, CI, warnings, interactions | PDF per product | CITE (manufacturer ©) | on change |
| 3 | Drug Shortages Canada | Shortage/ discontinuation status, expected dates | Public search/API | ATTR | daily |
| 4 | Health Canada recalls & safety alerts | Recalls, advisories | HTML/API | OPEN | daily |
| 5 | LégisQuébec — LAM, RGAM, Loi sur la pharmacie, Code des professions | Legal basis, scope wording | HTML | ATTR (verify reproduction terms) | monthly |
| 6 | RAMQ — Liste des médicaments (incl. 6.2.4.1, annexes) | Coverage, exceptions, section status | PDF/CSV | ATTR | monthly |
| 7 | RAMQ — Manuel des pharmaciens | Fee codes, claim modalities | PDF | ATTR | monthly |
| 8 | Données Québec / RAMQ open datasets | Prices, volumes, program data | CSV/API | OPEN | monthly |
| 9 | INESSS — PMN, GUO, avis | Quebec clinical algorithms and optimal-use guides | PDF/HTML | CITE | on publication |
| 10 | MSSS — Protocole d'immunisation du Québec (PIQ) | Vaccine schedule, eligibility | HTML/PDF | ATTR | quarterly |
| 11 | INSPQ — ITSS and vaccination guides | STI and vaccine clinical facts | PDF/HTML | CITE | quarterly |
| 12 | PHAC | National guidance, outbreaks | HTML | OPEN | weekly |
| 13 | Canada's Drug Agency (CDA-AMC) | Reimbursement recommendations, reviews | HTML/PDF | CITE | on publication |
| 14 | OPQ practice guides and standards | Professional obligations, Bill 67 guides | HTML/PDF | CITE | on publication |
| 15 | PubMed E-utilities | Guideline abstracts, PMID/DOI metadata | API | OPEN (NLM terms) | on demand |
| 16 | ClinicalTrials.gov | Trial facts behind guideline claims | API | OPEN | on demand |
| 17 | LactMed (NLM) | Lactation compatibility | HTML | OPEN | quarterly |
| 18 | CDC (STI, immunization, travel) | US public-domain clinical guidance for cross-check | HTML/PDF | OPEN (US Gov) | quarterly |
| 19 | WHO guidance | Global guidance, where no Canadian source exists | PDF | ATTR (CC BY-NC-SA — non-commercial only) | quarterly |
| 20 | CADTH/INESSS drug evaluations | Reimbursement evidence | PDF | CITE | on publication |
| 21 | Society guidelines (CTS, CCS, Diabetes Canada, Hypertension Canada, SOGC, AHS, KDIGO, GINA, GOLD) | Missing chronic guidelines | PDF/PubMed | CITE | annual |
| 22 | Quebec lab reference intervals (public lab PDFs) | Lab interpretation | PDF | ATTR per publisher | annual |
| 23 | Choosing Wisely Canada | Low-value care statements | HTML | ATTR (check licence) | annual |

### Tier B — permission or partnership required

- Provincial antibiograms and local resistance data (institutional; **PERM**).
- Full-text journal articles behind subscription (CMAJ, NEJM, BMJ, Cochrane) — **NO** beyond abstract/metadata.
- Commercial drug databases (monographs, interactions, IV compatibility) — **PERM** or licence.
- Medical calculator sites — **NO** scraping; reimplement formulas from primary literature instead.

### Tier C — hard exclusions

- Proprietary union/association toolboxes and any source already blocked by the clean-room auditors.
- Login-gated portals, paywalled content, and anything requiring bypassing a WAF, CAPTCHA, or account.
- Sources whose terms forbid automated collection (check `robots.txt` and terms per domain before enabling).

---

## 4. Enrichment architecture

```
protocols/sources/registry.json         # source, licence, rights, cadence, robots status
        │
        ▼
scripts/enrich/fetch.mjs                # robots.txt gate, 1 req/s, conditional GET, hash, raw store OUTSIDE git
        │
        ▼
scripts/enrich/extract/<source>.mjs     # SourceRecord {sourceId, locator, retrievedAt, sourceQuote<=240, facts}
        │
        ▼
clinical/shared/enrich/*.mjs            # normalizers → typed entities + validators + clean-room audit
        │
        ▼
scripts/compile-protocols-to-dkg.mjs    # ps: entities, one KA per source/type, sha clean-replace
        │
        ▼
server.mjs / pharmasoins-graph.mjs      # new read-only tools + semantic matches
        │
        ▼
scripts/refresh-sources.mjs             # TTL, diff, stale flags, change alerts
```

### 4.1 Source registry schema (Phase 0 deliverable)

```json
{
  "id": "ramq-liste-medicaments",
  "name": "Liste des médicaments",
  "authority": "RAMQ",
  "homepage": "https://www.ramq.gouv.qc.ca/...",
  "licence": { "name": "Public document — attribution", "url": "..." },
  "rightsStatus": "attribution",
  "accessMethod": "pdf",
  "robotsCheckedAt": "2026-12-09",
  "updateCadenceHours": 720,
  "entities": ["CoverageRule", "DrugListing"],
  "priority": 1,
  "status": "proposed"
}
```

### 4.2 New graph entities

| Entity | Key facts |
|---|---|
| `ps:DrugLabel` | indication, dose, CI, warnings, interactions, source monograph |
| `ps:DosingRule` | population, renal/hepatic band, dose, max, source |
| `ps:InteractionPair` | agent A, agent B, severity, mechanism, management |
| `ps:CoverageRule` | DIN/ingredient, list section, exception criteria, date |
| `ps:PricePoint` | DIN, price, payer, effective date |
| `ps:ShortageAlert` | DIN/ingredient, status, start/end, source |
| `ps:VaccineScheduleEntry` | age, risk group, product, doses, PIQ reference |
| `ps:LabInterval` | analyte, unit, low/high, population, lab source |
| `ps:StewardshipRule` | indication, first-line, duration, resistance caveat |

### 4.3 Non-negotiable guardrails

1. **No full-text in Git.** Raw fetches stay in scratch storage with a manifest; only facts, short
   quotes (≤ 240 chars), and provenance are committed.
2. **No PHI.** Every record passes the same PII screen as protocols/guidelines.
3. **Citation or nothing.** No fact without `sourceQuote`, `sourceDocument`, `retrievedAt`, and a
   licence identifier.
4. **No automated clinical claims.** Derived statements stay `community-proposed` /
   `automatically curated; not human verified` until a pharmacist signs off.
5. **No bypass.** If `robots.txt` disallows, or a login/paywall/WAF blocks, the source is disabled and
   recorded as `permission-required` — never worked around.
6. **Freshness is visible.** Time-sensitive entities carry TTL and a `stale` flag surfaced in tools.

---

## 5. Phased roadmap

### Phase 0 — Foundation (1–2 days)
- Add `protocols/sources/registry.json` + validator + `scripts/enrich/fetch.mjs`.
- Record baseline gap metrics and enable the rights gate in `scripts/check.mjs`.
- **Gate:** registry validates; fetcher refuses a disallowed `robots.txt` fixture; zero new files in `docs/` with blocked names.

### Phase 1 — Money, coverage, stock, vaccines (1 week, highest claimability value)
- Sources 1, 3, 4, 6, 7, 8, 10.
- Entities: `CoverageRule`, `PricePoint`, `ShortageAlert`, `VaccineScheduleEntry`.
- Tools: `check_coverage(din|ingredient)`, `get_shortage(din)`, `get_price(din)`, `get_vaccine_schedule(age|risk)`.
- **Gate:** 100% of records cite a RAMQ/Health Canada URL; no price or coverage claim without a date;
  DPD count extended beyond 160 with status verification.

### Phase 2 — Missing chronic guidelines (2 weeks)
- Sources 15, 21, 9, 12, 13.
- Add 6 guidelines: heart failure, CKD, depression/anxiety, osteoporosis, obesity, chronic pain.
- **Gate:** each passes `validate-protocols`, `audit-guidelines` (≤ 2 eight-word shingles), 911/811,
  and live URL checks; sign-off packets regenerated.

### Phase 3 — Bill 67 / Bill 41 protocol gaps (1–2 weeks)
- Add otitis media, otitis externa, tinea, gout, pinworms, scabies; link each to its billing act.
- **Gate:** PL 67 scope criteria and 6.2.4.1 exclusions respected; claimability maps to a real act id.

### Phase 4 — Drug knowledge layer (2–3 weeks)
- Sources 2, 17, 18, 5, 22.
- Entities: `DrugLabel`, `DosingRule`, `InteractionPair`, `LabInterval`.
- **Gate:** renal/hepatic bands trace to a monograph; interactions carry severity + management; no
  speculative pairs.

### Phase 5 — Continuous refresh (ongoing)
- `scripts/refresh-sources.mjs` with per-source TTL, diffing, stale flags, and a change digest.
- **Gate:** stale ratio < 5%; every change produces a diff and a provenance update; no silent overwrite.

---

## 6. KPIs

| Metric | Target |
|---|---|
| Protocols with ≥ 2 official citations | 100% |
| Billing acts linked to a clinical protocol | ≥ 80% |
| Sources with licence + robots status recorded | 100% |
| Forbidden-host citations | 0 |
| PHI findings in committed knowledge | 0 |
| Clean-room overlap above threshold | 0 |
| Time-sensitive data older than TTL | < 5% |
| Coverage of top 200 dispensed DINs | ≥ 90% |

## 7. Risks

| Risk | Mitigation |
|---|---|
| Licence breach | Rights registry + gate before fetch; cite-only defaults; legal review of Tier B |
| WAF/anti-bot blocking | Disable source, record `permission-required`; prefer official APIs and open data |
| Silent content drift | Hash + diff + TTL + stale flags; never overwrite without a provenance update |
| Extraction errors | Schema validation + quotation requirement + human review queue |
| Maintenance cost | One extractor per source; shared normalizers; refresh automation |

## 8. Immediate next step

Phase 0 is self-contained and low-risk: create the source registry, the fetch gate, and the baseline
metrics. It unlocks every later phase without touching clinical content, and it makes the rights
posture auditable before any new data enters the graph.
