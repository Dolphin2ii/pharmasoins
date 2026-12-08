# Pharmacist Clinical Sign-Off Packet — Wave 1 — Bill 67 (`PL 67`, Minor Ailments & Screening)

> **Clinical & Legal Restraint Notice:** All protocols in this packet currently carry `verificationStatus: "community-proposed"` and `curationLabel: "automatically curated; not human verified"`. Nothing in this document claims automated clinical validation, Law 25 certification, or RAMQ billing adjudication. Every condition preserves mandatory **911** emergency routing and **Info-Santé 811** notices, and must be independently verified by a licensed Quebec pharmacist against primary official references (INESSS, OPQ, MSSS/INSPQ, Santé Canada, CPS, RAMQ) before flipping `verificationStatus` to `"pharmacist-verified"`.

## How to Record Clinical Sign-Off

1. Review each condition below section by section (red flags, prerequisites, exclusions, decision logic, dosing regimens, follow-up plan, and primary URLs).
2. Run `node scripts/signoff-protocol.mjs --id <protocol-id>` to preview validation in dry-run mode (modifies no files).
3. Only after completing your clinical review, run:
   ```bash
   node scripts/signoff-protocol.mjs \
     --id <protocol-id> \
     --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" \
     --notes "Revue clinique complète vs guides INESSS/OPQ" \
     --apply \
     --confirm-human-pharmacist-review \
     --push-ssh <dkg-ssh-host>
   ```
   The script re-validates the protocol schema (`validateClinicalProtocol`), updates `protocols/conditions/<protocol-id>.json`, checks off the row in `docs/pharmasoins-cg-build-report.md`, and optionally recompiles + clean-replaces the single knowledge asset on the live `pharmasoins` DKG context graph.

## Review Index (10 Conditions)

| Signed | Protocol ID | Condition (FR) | Framework | Questions | Red Flags | Calculators | Nodes | Regimens | Citations | Status |
| :---: |---|---|---|---:|---:|---:|---:|---:|---:|---|
| [ ] | [`pl67-conjonctivite-bacterienne`](#protocol-pl67-conjonctivite-bacterienne) | Conjonctivite bactérienne aiguë (PL 67) | `PL67` | 8 | 6 | 0 | 5 | 5 | 5 | `community-proposed` |
| [ ] | [`pl67-douleur-legere-a-moderee`](#protocol-pl67-douleur-legere-a-moderee) | Douleur aiguë légère à modérée (PL 67) | `PL67` | 17 | 12 | 1 | 12 | 8 | 5 | `community-proposed` |
| [ ] | [`pl67-dysfonction-erectile`](#protocol-pl67-dysfonction-erectile) | Dysfonction érectile (PL 67) | `PL67` | 16 | 9 | 1 | 7 | 4 | 5 | `community-proposed` |
| [ ] | [`pl67-impetigo`](#protocol-pl67-impetigo) | Impétigo cutané aigu (PL 67) | `PL67` | 10 | 8 | 1 | 5 | 5 | 5 | `community-proposed` |
| [ ] | [`pl67-morsures-cutanees`](#protocol-pl67-morsures-cutanees) | Morsures cutanées (chien et chat) — antibioprophylaxie et triage (PL 67) | `PL67` | 15 | 11 | 1 | 4 | 5 | 8 | `community-proposed` |
| [ ] | [`pl67-onychomycose`](#protocol-pl67-onychomycose) | Onychomycose — dermatophytose unguéale (PL 67) | `PL67` | 12 | 8 | 1 | 6 | 5 | 5 | `community-proposed` |
| [ ] | [`pl67-pharyngite-streptocoque`](#protocol-pl67-pharyngite-streptocoque) | Pharyngite aiguë à streptocoque du groupe A (PL 67) | `PL67` | 16 | 6 | 1 | 6 | 8 | 5 | `community-proposed` |
| [ ] | [`pl67-prophylaxie-pre-exposition-vih`](#protocol-pl67-prophylaxie-pre-exposition-vih) | Prophylaxie préexposition au VIH — PrEP (PL 67) | `PL67` | 11 | 9 | 0 | 6 | 4 | 7 | `community-proposed` |
| [ ] | [`pl67-sinusite-bacterienne-aigue`](#protocol-pl67-sinusite-bacterienne-aigue) | Rhinosinusite bactérienne aiguë (PL 67) | `PL67` | 17 | 9 | 1 | 7 | 6 | 6 | `community-proposed` |
| [ ] | [`pl67-vaginose-bacterienne`](#protocol-pl67-vaginose-bacterienne) | Vaginose bactérienne (PL 67) | `PL67` | 14 | 13 | 0 | 5 | 6 | 4 | `community-proposed` |

---

## Detailed Clinical Review Worksheets

<a id="protocol-pl67-conjonctivite-bacterienne"></a>
### 1. `pl67-conjonctivite-bacterienne` — Conjonctivite bactérienne aiguë (PL 67)

*EN Title:* Acute Bacterial Conjunctivitis (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-conjonctivite-bacterienne` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | ophtalmologie, infectiologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CDC conjunctivitis clinical guidance, AAFP 2024 conjunctivitis review, Emergency Care BC, Québec daycare infection guide, and OPQ PL 67 framework. |

- **Summary (FR):** Triage oculaire déterministe pour écarter les urgences ophtalmiques (douleur, photophobie, baisse d’acuité, port de lentilles cornéennes à risque de kératite), différencier les formes bactériennes des conjonctivites virales ou allergiques, et encadrer la surveillance active ou l’antibiothérapie topique sous le projet de loi 67.
- **Summary (EN):** Deterministic ocular triage to rule out ophthalmic emergencies (pain, photophobia, visual change, contact lens keratitis risk), separate bacterial from viral or allergic conjunctivitis, and guide watchful waiting or topical antibiotics under Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Diriger d’urgence vers un service d’urgence ophtalmique ou composer le 911 en cas de traumatisme oculaire pénétrant, brûlure chimique, perte visuelle aiguë, photophobie intense, douleur oculaire profonde, céphalée avec nausées ou éruption vésiculaire périoculaire (suspicion de zona ophtalmique).
- **Info-Santé (811):** Utiliser le 811 pour l’orientation clinique hors heures d’ouverture en l’absence de signe d’urgence vitale ou oculaire critique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre des activités professionnelles élargies (PL 67), le pharmacien peut évaluer une conjonctivite bactérienne non compliquée et prescrire un antibiotique ophtalmique lorsque les critères cliniques et d’exclusion sont respectés.
- **Prérequis (`age-1-year-or-older-for-otc-rx`):** Enfant âgé de 1 an ou plus (ou confirmation d’indication pédiatrique sécuritaire; tout nourrisson < 1 mois ou < 1 an avec tableau atypique nécessite évaluation médicale). *(réf: `cdc-conjunctivitis`)*
- **Prérequis (`no-alarm-ocular-signs`):** Absence de baisse d’acuité visuelle, photophobie, douleur orbitaire, écoulement hyperpurulent rapide ou antécédent de maladie oculaire sévère. *(réf: `aafp-conjunctivitis-2024`)*
- **Exclusion légale (`neonate-under-1-month`):** Nourrisson de moins d’un mois (risque d’ophtalmie néonatale exigeant une prise en charge médicale immédiate). *(réf: `cdc-conjunctivitis`)*
- **Exclusion légale (`under-1-year`):** Enfant âgé de moins de 1 an — évaluation médicale requise. *(réf: `aao-conjunctivitis-2024`)*
- **Exclusion légale (`ocular-comorbidity-history`):** Antécédent d’iritis, sclérite, kératite, uvéite, glaucome à angle fermé ou chirurgie oculaire récente. *(réf: `aafp-conjunctivitis-2024`)*

#### Red Flags (6)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `vision-or-trauma-emergency` | `urgent-911` | Baisse de vision, photophobie, douleur orbitaire intense ou traumatisme oculaire — consultation ophtalmologique d’urgence immédiate. | `aafp-conjunctivitis-2024` |
| `deep-pain-or-foreign-body` | `urgent-911` | Douleur oculaire profonde ou corps étranger — urgence ophtalmique requise. | `aao-conjunctivitis-2024` |
| `hyperpurulent-or-zoster` | `urgent-911` | Écoulement hyperpurulent rapide ou éruption vésiculaire périoculaire (zona/cellulite) — référence médicale urgente. | `cdc-conjunctivitis` |
| `infant-under-1-year` | `refer-md-same-day` | Nourrisson < 12 mois (et urgence absolue si < 1 mois) — évaluation médicale immédiate requise. | `cdc-conjunctivitis` |
| `prior-ocular-disease` | `refer-md-same-day` | Antécédent de maladie oculaire structurelle ou inflammatoire — exclure une récidive par un optométriste ou médecin. | `aafp-conjunctivitis-2024` |
| `contact-lens-keratitis-caution` | `pharmacist-caution` | Porteur de lentilles cornéennes à risque élevé de kératite à Pseudomonas — cesser le port immédiatement, couvrir par fluoroquinolone topique et exiger une évaluation optométrique/médicale sous 12 à 24 h si aucune amélioration. | `cdc-conjunctivitis` |

#### Decision Tree Outcomes (5)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence ophtalmique / médicale immédiate | Présence d’un signal d’alarme oculaire (photophobie, atteinte visuelle, douleur profonde, traumatisme, écoulement hyperpurulent ou vésicules). | `aafp-conjunctivitis-2024` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (exclusion clinique) | Nourrisson de moins de 12 mois ou antécédent de pathologie oculaire à risque (iritis, kératite, glaucome à angle fermé). | `cdc-conjunctivitis` |
| 30 | `initiate-therapy` | Cesser les lentilles et amorcer une fluoroquinolone topique + suivi étroit | Chez le porteur de lentilles sans signe d’alarme cornéen franc, une couverture antipseudomonale rapide et une réévaluation clinique précoce (12–24 h) sont essentielles. | `cdc-conjunctivitis` |
| 40 | `initiate-therapy` | Antibiothérapie topique de 1re ligne (ou surveillance 48–72 h chez l’adulte léger) | Tableau mucopurulent compatible; les cas légers non porteurs de lentilles peuvent bénéficier d’une observation de 48–72 h avec mesures non pharmacologiques, tandis que l’antibiothérapie topique accélère la résolution chez l’enfant ou en milieu de garde. | `aafp-conjunctivitis-2024` |
| 90 | `observation-supportive` | Mesures de soutien et observation pendant 48 à 72 h | Tableau probablement viral ou irritatif léger sans sécrétion purulente typique; éviter les antibiotiques inutiles. | `cdc-conjunctivitis` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | pediatric | `Erythromycin` | Ophthalmic ointment | Onguent ophtalmique 0,5 % (5 mg/g), ruban d’environ 1 cm QID dans l’œil atteint | 5 à 7 jours | Formulation en onguent privilégiée en pédiatrie; brouille temporairement la vision après l’application. | `aao-conjunctivitis-2024` |
| `first-line` | all | `Polymyxin B / Gramicidin` | Ophthalmic | 1 à 2 gouttes QID (adulte) ou onguent polymyxine B / bacitracine QID | 5 à 7 jours | — | `aafp-conjunctivitis-2024` |
| `first-line` | all | `Fusidic acid` | Ophthalmic gel drops | Solution visqueuse 1 %, 1 goutte BID (2 ans et plus) | 5 à 7 jours | Posologie BID pratique favorisant l’adhésion. | `aao-conjunctivitis-2024` |
| `special-population` | contact-lens | `Ciprofloxacin` | Ophthalmic drops | Réservé aux porteurs de lentilles cornéennes en 1re intention (ou alternative à spectre ciblé) : ciprofloxacine 0,3 % QID ou moxifloxacine 0,5 % TID (1 an et plus) | 5 à 7 jours (avec contrôle obligatoire à 12–24 h) | Ne pas utiliser les fluoroquinolones de routine chez les non-porteurs de lentilles. | `cdc-conjunctivitis` |
| `second-line` | all | `Tobramycin` | Ophthalmic | Solution 0,3 % 1 goutte QID ou onguent BID à TID (2 mois et plus si option requise après avis) | 5 à 7 jours | Option de 2e intention en raison de la sensibilité conjonctivale potentielle. | `aafp-conjunctivitis-2024` |

#### Follow-Up Plan (3)

- **12 à 24 heures (porteurs de lentilles):** Régression rapide de la rougeur et absence d’apparition de douleur ou de photophobie. *Si non amélioré:* Consultation urgente en optométrie ou urgence ophtalmique pour écarter un ulcère cornéen. *(réf: `cdc-conjunctivitis`)*
- **24 heures après le début de l’antibiothérapie:** Réduction de la contagiosité; exclusion non requise en milieu de garde si l’enfant est confortable et sans sécrétions abondantes. *Si non amélioré:* Poursuivre l’hygiène oculaire stricte et surveiller l’évolution clinique. *(réf: `qc-milieu-garde`)*
- **48 heures puis 5 à 7 jours:** Amélioration nette à 48 h et résolution à 7 jours maximum. *Si non amélioré:* Référer vers un optométriste ou un service médical en l’absence d’amélioration à 48 h ou de persistance au jour 7. *(réf: `aafp-conjunctivitis-2024`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cdc-conjunctivitis` | `CDC` | `2024-04-15` | [Conjunctivitis (Pink Eye) — Clinical Guidance and Treatment](https://www.cdc.gov/conjunctivitis/treatment/index.html) |
| `aafp-conjunctivitis-2024` | `AAFP` | `2024-08-15` | [Conjunctivitis: Diagnosis and Management (Am Fam Physician 2024;110(2):134-144)](https://www.aafp.org/pubs/afp/issues/2024/0800/conjunctivitis.html) |
| `aao-conjunctivitis-2024` | `AAO` | `2024-02-12` | [Conjunctivitis Preferred Practice Pattern (2024)](https://pubmed.ncbi.nlm.nih.gov/38349295/) |
| `qc-milieu-garde` | `Gouvernement du Québec` | `2019-01-01` | [Les infections en milieu de garde — Conjonctivite bactérienne](https://cdn-contenu.quebec.ca/cdn-contenu/adm/min/famille/publications-adm/Service_de_garde/sante-securite/affiche_infection_infection-milieu-garde.pdf) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-conjonctivite-bacterienne

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-conjonctivite-bacterienne --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-douleur-legere-a-moderee"></a>
### 2. `pl67-douleur-legere-a-moderee` — Douleur aiguë légère à modérée (PL 67)

*EN Title:* Acute Mild-to-Moderate Pain (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-douleur-legere-a-moderee` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | gestion-douleur, rhumatologie-msk, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS NSAID risk algorithm, AAFP 2021 acute pain pharmacology review, BC Guidelines Pain Management Part 2 (2022), Health Canada product monographs / NSAID >= 20-week safety advisories, and OPQ Bill 67 framework. |

- **Summary (FR):** Triage clinique de la douleur aiguë bénigne (< 14 jours) afin d’exclure les urgences traumatiques, neurovasculaires et le syndrome de la queue de cheval, stratifier le risque gastro-intestinal, cardiovasculaire et rénal des AINS selon l’INESSS et intégrer l’approche PEACE & LOVE.
- **Summary (EN):** Clinical triage for acute benign pain (< 14 days) to rule out trauma, neurovascular emergencies, and cauda equina syndrome, stratify GI/CV/renal NSAID risk per INESSS, and pair analgesia with PEACE & LOVE non-pharmacologic care.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de signes de compression médullaire ou queue de cheval (anesthésie en selle, rétention/incontinence urinaire ou fécale, faiblesse motrice aiguë), membre froid/pâle sans pouls, traumatisme majeur, fracture ouverte ou céphalée en coup de tonnerre.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier si la pharmacie est fermée en l’absence de signe d’urgence aiguë.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** En vertu du projet de loi 67 et des normes de l’OPQ, le pharmacien peut évaluer une douleur aiguë légère à modérée bénigne et prescrire un analgésique, un AINS topique ou oral (avec gastroprotection au besoin) ou un adjuvant musculaire ciblé pour une courte durée.
- **Prérequis (`age-2-years-and-acute-onset`):** Patient âgé de 2 ans ou plus présentant une douleur aiguë légère à modérée évoluant depuis 14 jours ou moins. *(réf: `aafp-acute-pain-2021`)*
- **Prérequis (`cardiorenal-and-gi-risk-screened`):** Évaluation systématique des risques gastro-intestinal, cardiovasculaire, rénal et hépatique avant tout choix d’AINS ou d’acétaminophène. *(réf: `inesss-ains-algo`)*
- **Exclusion légale (`child-under-2-years`):** Enfant âgé de moins de 2 ans — évaluation médicale requise. *(réf: `opq-pl67`)*
- **Exclusion légale (`chronic-severe-or-unexplained-visceral-pain`):** Douleur > 14 jours, douleur sévère, limitation fonctionnelle majeure, déformation articulaire ou douleur abdominale/pelvienne inexpliquée. *(réf: `bc-pain-part2-2022`)*
- **Exclusion légale (`neuropathic-or-crps-alarm`):** Symptômes neurologiques, allodynie ou suspicion de syndrome douloureux régional complexe nécessitant une référence médicale rapide. *(réf: `bc-pain-part2-2022`)*

#### Red Flags (12)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `cauda-equina-vascular-or-major-trauma` | `urgent-911` | Signe de queue de cheval, ischémie de membre, traumatisme majeur ou céphalée brutale — urgence 911 immédiate. | `bc-pain-part2-2022` |
| `neuropathic-or-crps-alarm` | `refer-md-same-day` | Signe neurologique ou allodynie évoquant une radiculopathie ou un syndrome douloureux régional complexe — référence médicale rapide. | `bc-pain-part2-2022` |
| `systemic-or-structural-alarm` | `refer-md-same-day` | Signes systémiques, déformation articulaire ou douleur abdominale/pelvienne — évaluation médicale le jour même. | `aafp-acute-pain-2021` |
| `severe-pain-threshold` | `refer-md-same-day` | Douleur sévère (>= 7/10) dépassant le cadre d’une douleur légère à modérée — évaluation médicale requise. | `aafp-acute-pain-2021` |
| `child-under-2-exclusion` | `refer-md-same-day` | Enfant de moins de 2 ans — examen médical requis. | `opq-pl67` |
| `chronic-pain-over-14-days` | `refer-md-72h` | Douleur présente depuis plus de 14 jours — bilan diagnostique médical pour douleur subaiguë/chronique. | `bc-pain-part2-2022` |
| `pregnancy-ge-20-weeks-nsaid-avoidance` | `pharmacist-caution` | Grossesse >= 20 semaines — ÉVITER tout AINS systémique (avis Santé Canada : atteinte rénale fœtale/oligohydramnios dès 20 sem., et fermeture du canal artériel au 3e trimestre >= 28 sem.). Privilégier acétaminophène et avis obstétrical. | `health-canada-dpd` |
| `pregnancy-under-20-weeks-caution` | `pharmacist-caution` | Grossesse < 20 semaines — acétaminophène en 1re intention; éviter les AINS systémiques sans avis obstétrical. | `health-canada-dpd` |
| `lactation-analgesia-preference` | `pharmacist-caution` | Allaitement — privilégier l’ibuprofène ou l’acétaminophène (passage lacté minimal); éviter le célécoxib, le naproxène prolongé et les relaxants musculaires. | `health-canada-dpd` |
| `asa-nsaid-triad-allergy` | `pharmacist-caution` | Allergie AAS/AINS ou triade respiratoire — tous les AINS oraux et topiques sont contre-indiqués; utiliser l’acétaminophène (si toléré) et PEACE & LOVE. | `inesss-ains-algo` |
| `celecoxib-sulfonamide-allergy` | `pharmacist-caution` | Allergie aux sulfamidés — le célécoxib est contre-indiqué. | `health-canada-dpd` |
| `acetaminophen-hypersensitivity-warning` | `pharmacist-caution` | Hypersensibilité à l’acétaminophène ou hépatopathie aiguë — proscrire tout produit contenant de l’acétaminophène. | `aafp-acute-pain-2021` |

#### Clinical Calculators (1)

- **`nsaid-gi-risk` — Stratification du risque GI sous AINS (INESSS)** (6 items, 3 risk bands) *(réf: `inesss-ains-algo`)*

#### Decision Tree Outcomes (12)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 | Signe de syndrome de la queue de cheval, ischémie aiguë, traumatisme majeur ou céphalée explosive. | `bc-pain-part2-2022` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Douleur sévère (>= 7/10), symptôme neuropathique/SDRC, fièvre/signes systémiques, enfant < 2 ans ou douleur abdominale/pelvienne. | `aafp-acute-pain-2021` |
| 30 | `refer-md-72h` | Référence médicale (douleur > 14 j ou échec au traitement initial) | Douleur chronique (> 14 jours) ou persistante malgré un traitement adéquat (> 3 j enfant, > 7 j adulte). | `bc-pain-part2-2022` |
| 35 | `refer-md-72h` | Référence médicale (contre-indication conjointe acétaminophène et AINS) | Hypersensibilité à l’acétaminophène combinée à une contre-indication ou précaution majeure aux AINS (organique, triade AAS/AINS, grossesse >= 20 sem., atteinte cardiorénale ou risque GI >= 2) — plan analgésique médical requis en plus de PEACE & LOVE. | `aafp-acute-pain-2021` |
| 38 | `initiate-therapy` | Acétaminophène seul et PEACE & LOVE (AINS contre-indiqués) | Contre-indication organique absolue, allergie/triade AAS-AINS ou grossesse >= 20 semaines (risque rénal fœtal/oligohydramnios et canal artériel) — proscrire tout AINS systémique ou topique. | `health-canada-dpd` |
| 39 | `initiate-therapy` | Allergie à l’acétaminophène — AINS ciblé (+/- IPP) et PEACE & LOVE | Acétaminophène proscrit; confirmer l’absence de contre-indication aux AINS et employer un AINS topique (16 ans+) ou oral à dose minimale (avec IPP si score GI >= 1) en plus de PEACE & LOVE. | `aafp-acute-pain-2021` |
| 40 | `initiate-therapy` | Diclofénac topique (16 ans+) ou acétaminophène et PEACE & LOVE | Atteinte MSK périphérique localisée chez un patient >= 16 ans sans contre-indication AINS : gel 1,16 % (16 ans+, max 16 g/j) ou 2,32 % (18 ans+, max 4 g/j) avec exposition systémique minime. | `aafp-acute-pain-2021` |
| 50 | `initiate-therapy` | Analgésie épargnant les AINS oraux (acétaminophène +/- topique 16 ans+) | Prudence cardiorénale ou risque GI élevé (>= 2); éviter les AINS oraux et favoriser l’acétaminophène (+/- diclofénac topique si >= 16 ans et sans allergie). | `inesss-ains-algo` |
| 55 | `initiate-therapy` | Douleur MSK localisée (< 16 ans) — acétaminophène ou ibuprofène et PEACE & LOVE | Chez l’enfant de 2 à 15 ans, le diclofénac topique n’est pas homologué; privilégier acétaminophène (10–15 mg/kg) ou ibuprofène (5–10 mg/kg) et PEACE & LOVE. | `aafp-acute-pain-2021` |
| 60 | `initiate-therapy` | Acétaminophène prioritaire, ou AINS + IPP (risque GI modéré = 1) | Avec un facteur de risque GI (score >= 1), associer un IPP (ex. pantoprazole 40 mg ou oméprazole 20 mg DIE) à tout AINS oral, ou choisir le célécoxib si aucun antécédent CV ni allergie aux sulfamidés. | `inesss-ains-algo` |
| 70 | `initiate-therapy` | Analgésie aiguë de 1re ligne (acétaminophène ou AINS courte durée) + PEACE & LOVE | Douleur légère à modérée sans drapeau rouge ni risque GI/CV/rénal élevé; employer la dose minimale efficace pour la plus courte durée. | `aafp-acute-pain-2021` |
| 90 | `observation-supportive` | Mesures non pharmacologiques PEACE & LOVE et surveillance | Douleur minime ou contexte où l’éducation, la réassurance et la mobilisation graduelle suffisent sans médicament systémique. | `bc-pain-part2-2022` |

#### Therapeutic Regimens (8)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Acetaminophen` | PO | 500 à 1000 mg PO q4-6h PRN | Maximum 10 à 14 jours | — | `aafp-acute-pain-2021` |
| `first-line` | pediatric | `Acetaminophen` | PO | 10 à 15 mg/kg/dose PO q4-6h PRN | Maximum 3 à 5 jours | — | `aafp-acute-pain-2021` |
| `first-line` | adult | `Diclofenac` | Topical gel | Gel 1,16 % (16 ans+) : 2–4 g TID-QID PRN; Gel 2,32 % (18 ans+) : 2 g BID PRN sur la zone périphérique | Maximum 7 à 14 jours | Éviter la chaleur locale/pansement occlusif (brûlure), la peau lésée, l’allergie AAS/AINS et la grossesse >= 20 semaines; se laver les mains après application. | `health-canada-dpd` |
| `first-line` | all | `Ibuprofen` | PO | Adulte : 200 à 400 mg PO q6h PRN (max 600 mg/dose); Enfant (2 ans+) : 5 à 10 mg/kg/dose q6-8h PRN (cible ~7,5 mg/kg) | Adulte max 10–14 j; enfant max 3–5 j | AINS pédiatrique privilégié; effet plafond analgésique vers 400 mg. Préféré durant l’allaitement; éviter en grossesse >= 20 sem. (oligohydramnios/canal artériel); IPP si score GI >= 1. | `inesss-ains-algo` |
| `first-line` | all | `Naproxen` | PO | 12 ans+ et adulte : MVL 220 mg PO q8-12h PRN; sur ordonnance 250 mg q6-8h ou 500 mg q12h PRN (préférer l’ibuprofène 5–10 mg/kg q6-8h chez < 12 ans) | Adulte/12 ans+ max 10–14 j (MVL <= 5 j sans avis) | Profil CV souvent préféré parmi les AINS oraux (INESSS). Ajouter un IPP (ex. pantoprazole 40 mg ou oméprazole 20 mg DIE) si score GI >= 1; éviter en grossesse >= 20 sem. | `inesss-ains-algo` |
| `second-line` | adult | `Celecoxib` | PO | Douleur aiguë adulte : 400 mg initial (+ 200 mg PRN au jour 1), puis 200 mg PO BID PRN (ajouter IPP ex. pantoprazole 40 mg ou oméprazole 20 mg DIE si score GI >= 1) | Plus courte durée (<= 7 jours au schéma aigu 400 mg/j) | Contre-indiqué si allergie aux sulfamidés, triade AAS/AINS, pontage coronarien récent, MCV ischémique, IC/IRC sévère ou grossesse >= 20 sem.; associer IPP si score GI >= 1. | `health-canada-dpd` |
| `second-line` | adult | `Methocarbamol / Cyclobenzaprine` | PO | Méthocarbamol (co 500/750 mg) : 500–1500 mg PO QID PRN (16 ans+); ou cyclobenzaprine 5–10 mg PO HS ou TID PRN (15 ans+) | Courte durée (<= 7 jours) | Somnolence/prudence conduite automobile; cyclobenzaprine : effets anticholinergiques/chutes chez l’aîné et risque sérotoninergique avec ISRS/IRSN/IMAO (contre-indiqué avec IMAO). Vérifier les associations (acétaminophène/ibuprofène). | `aafp-acute-pain-2021` |
| `special-population` | lactation | `Acetaminophen / Ibuprofen` | PO | Allaitement : acétaminophène 500–1000 mg q4-6h PRN (max 4 g/j) ou ibuprofène 200–400 mg q6h PRN (max 1200–2400 mg/j) | Plus courte durée (<= 7–10 jours) | Options privilégiées durant l’allaitement grâce à un très faible passage dans le lait maternel; éviter le célécoxib et les relaxants musculaires. | `health-canada-dpd` |

#### Follow-Up Plan (2)

- **72 heures (pédiatrie):** Régression de la douleur chez l’enfant et reprise graduelle des activités usuelles. *Si non amélioré:* Référer vers un médecin ou une IPS si la douleur persiste ou s’aggrave au-delà de 3 jours. *(réf: `opq-pl67`)*
- **5 à 7 jours (adulte):** Soulagement fonctionnel acceptable (l’objectif est le fonctionnement quotidien, pas nécessairement zéro douleur) et bonne tolérance GI/rénale. *Si non amélioré:* Référer vers un médecin si amélioration insuffisante après 7 jours, incapacité de mise en charge ou évolution dépassant 14 jours. *(réf: `bc-pain-part2-2022`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-ains-algo` | `INESSS` | `2010-03-01` | [Algorithme d’utilisation des anti-inflammatoires non stéroïdiens (AINS)](https://www.inesss.qc.ca/publications/repertoire-des-publications/publication/algorithme-dutilisation-des-anti-inflammatoires-non-steroidiens.html) |
| `aafp-acute-pain-2021` | `AAFP` | `2021-07-01` | [Pharmacologic Therapy for Acute Pain (Am Fam Physician 2021;104(1):63-72)](https://www.aafp.org/pubs/afp/issues/2021/0700/p63.pdf) |
| `bc-pain-part2-2022` | `BC Guidelines` | `2022-02-23` | [Managing Patients with Pain in Primary Care — Part 2](https://www2.gov.bc.ca/assets/gov/health/practitioner-pro/bc-guidelines/managing_pain_part2_2022_v2.pdf) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies canadiennes et innocuité AINS >= 20 semaines](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Ordre des pharmaciens du Québec — Guide d’exercice : Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-douleur-legere-a-moderee

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-douleur-legere-a-moderee --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-dysfonction-erectile"></a>
### 3. `pl67-dysfonction-erectile` — Dysfonction érectile (PL 67)

*EN Title:* Erectile Dysfunction (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-dysfonction-erectile` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | urologie, sante-masculine, cardiovasculaire |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from the 2021 Canadian Urological Association (CUA) erectile dysfunction guideline, MedSask minor ailment guidance, Health Canada PDE5 inhibitor monographs, RAMQ Drug List exclusions, and OPQ Bill 67 regulatory standards. |

- **Summary (FR):** Évaluation clinique et cardiovasculaire de la dysfonction érectile chez l’adulte présentant un diagnostic médical préalable, intégrant le questionnaire validé IIEF-5 / SHIM, le dépistage des contre-indications aux dérivés nitrés et au riociguat, l’espacement avec les alpha-bloqueurs et l’usage des inhibiteurs de la PDE5 sous le projet de loi 67.
- **Summary (EN):** Clinical and cardiovascular evaluation of erectile dysfunction in adults with a prior medical diagnosis, incorporating the validated IIEF-5 / SHIM score, nitrate and riociguat contraindication screening, alpha-blocker spacing, and PDE5 inhibitor prescribing under Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en cas d’érection prolongée et douloureuse durant plus de 4 heures (priapisme — risque de lésion ischémique irréversible), de douleur thoracique aiguë, de syncope, d’hypotension sévère (< 90/50 mmHg) ou de perte visuelle ou auditive brutale.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un avis infirmier hors des heures d’ouverture lorsque aucun symptôme d’urgence aiguë n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre du projet de loi 67 et des normes de l’OPQ, le pharmacien peut évaluer et prescrire un inhibiteur oral de la PDE5 chez un adulte ayant déjà reçu un diagnostic médical de dysfonction érectile, après vérification de la tolérance cardiovasculaire et des interactions majeures.
- **Prérequis (`adult-with-prior-md-diagnosis`):** Patient âgé de 18 ans ou plus avec diagnostic médical antérieur confirmé de dysfonction érectile (symptômes persistants >= 3 mois). *(réf: `cua-ed-2021`)*
- **Prérequis (`cardiovascular-fitness-and-no-nitrate`):** Tolérance cardiovasculaire adéquate à l’effort (monter 2 étages sans angine ni dyspnée) et absence absolue de dérivés nitrés ou de riociguat. *(réf: `cua-ed-2021`)*
- **Exclusion légale (`no-prior-diagnosis-or-under-18`):** Âge < 18 ans ou absence de diagnostic médical préalable de dysfonction érectile (bilan cardiométabolique, hormonal et urologique requis). *(réf: `opq-pl67`)*
- **Exclusion légale (`nitrate-riociguat-or-unstable-cv`):** Usage de dérivés nitrés, nitrites récréatifs ou riociguat, maladie CV instable, hypotension < 90/50 mmHg, antécédent de priapisme, NOIAN (NAION) ou insuffisance hépatique Child-Pugh C. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`failed-two-pde5-or-nonoral-need`):** Comorbidité contributive non maîtrisée, DE d’origine médicamenteuse modifiable, demande d’option non orale ou échec documenté à deux iPDE5 optimaux. *(réf: `medsask-ed-2024`)*

#### Red Flags (9)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `priapism-or-acute-cardiovascular-911` | `urgent-911` | Priapisme en cours (> 4 h), douleur thoracique aiguë, syncope ou hypotension sévère — appeler le 911 immédiatement. | `cua-ed-2021` |
| `absolute-nitrate-or-riociguat-contraindication` | `refer-md-same-day` | Contre-indication absolue aux iPDE5 : usage de dérivés nitrés, de nitrites ou de riociguat (risque d’hypotension potentiellement fatale). | `cua-ed-2021` |
| `cardiovascular-exercise-intolerance` | `refer-md-same-day` | Intolérance cardiovasculaire à l’effort ou cardiopathie instable — l’activité sexuelle et les iPDE5 sont différés jusqu’à l’évaluation médicale. | `cua-ed-2021` |
| `priapism-history-or-pelvic-trauma` | `refer-md-same-day` | Antécédent de priapisme, facteur prédisposant hématologique ou traumatisme pelvien/génital — évaluation spécialisée requise. | `cua-ed-2021` |
| `prior-naion-contraindication` | `refer-md-same-day` | Antécédent de NOIAN (NAION) ou rétinopathie héréditaire — iPDE5 contre-indiqués/à éviter en raison du risque de perte visuelle irréversible; référer au médecin. | `health-canada-dpd` |
| `child-pugh-c-hepatic-contraindication` | `refer-md-same-day` | Insuffisance hépatique sévère (Child-Pugh C) — tous les iPDE5 sont contre-indiqués ou à éviter selon les monographies canadiennes; référer au médecin. | `health-canada-dpd` |
| `under-18-exclusion` | `refer-md-72h` | Patient âgé de moins de 18 ans — évaluation médicale requise. | `opq-pl67` |
| `alpha-blocker-or-cyp3a4-caution` | `pharmacist-caution` | Alpha-bloqueur (privilégier tamsulosine; prudence doxazosine; espacer >= 4 h pour sildénafil/vardénafil, insuffisant pour tadalafil t1/2 17,5 h) ou inhibiteur puissant CYP3A4 (contre-indique vardénafil; plafonner sildénafil/tadalafil). | `health-canada-dpd` |
| `renal-hepatic-impairment-caution` | `pharmacist-caution` | Atteinte rénale ou hépatique — l’insuffisance hépatique sévère (Child-Pugh C) est contre-indiquée/à éviter avec tous les iPDE5 (référer au médecin); éviter le vardénafil en hémodialyse et amorcer la plus faible dose en ClCr < 50 ou Child-Pugh A/B. | `health-canada-dpd` |

#### Clinical Calculators (1)

- **`iief5-shim` — Inventaire de la santé sexuelle des hommes (IIEF-5 / SHIM)** (25 items, 6 risk bands) *(réf: `cua-ed-2021`)*

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 (priapisme > 4 h ou crise CV) | Érection prolongée > 4 h ou symptôme cardiovasculaire aigu menaçant le pronostic fonctionnel ou vital. | `cua-ed-2021` |
| 20 | `refer-md-same-day` | Contre-indication absolue (nitrates, NOIAN, Child-Pugh C) ou bilan CV requis | Usage de nitrates/riociguat, intolérance cardiovasculaire à l’effort, antécédent de NOIAN (NAION), Child-Pugh C ou priapisme/traumatisme. | `cua-ed-2021` |
| 30 | `refer-md-72h` | Référence médicale (absence de diagnostic préalable ou exclusion) | Aucun diagnostic médical préalable de DE, âge < 18 ans, comorbidité non maîtrisée, cause médicamenteuse ou échec à 2 iPDE5 optimaux. | `medsask-ed-2024` |
| 40 | `observation-supportive` | Score SHIM normal (22–25) — mesures non pharmacologiques | Score IIEF-5 / SHIM dans la plage normale; privilégier la réassurance, les habitudes de vie et le counseling psychosexuel. | `cua-ed-2021` |
| 45 | `adjust-therapy` | Ajustement iPDE5 pour atteinte rénale ou hépatique (exclure Child-Pugh C) | Confirmer l’absence de Child-Pugh C (contre-indiqué/à éviter pour tous les iPDE5 — référer au médecin). Si ClCr < 50 mL/min ou Child-Pugh A/B, amorcer la plus faible dose (sildénafil 25 mg, tadalafil 5–10 mg q48–72h) et éviter vardénafil en hémodialyse. | `health-canada-dpd` |
| 50 | `initiate-therapy` | Amorcer un inhibiteur de la PDE5 avec ajustements posologiques | Diagnostic préalable confirmé, tolérance CV satisfaisante et score SHIM 5–21; ajuster à la plus faible dose si alpha-bloqueur ou inhibiteur puissant CYP3A4. | `cua-ed-2021` |
| 90 | `observation-supportive` | Compléter le score SHIM et optimiser les facteurs de risque vasculaire | Données SHIM incomplètes; finaliser les 5 questions avant de choisir un inhibiteur de la PDE5. | `cua-ed-2021` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Sildenafil` | PO | 50 mg PO PRN ~60 min avant l’activité sexuelle (ajuster 25–100 mg; débuter à 25 mg si > 65 ans, ClCr < 30, Child-Pugh A/B, inhibiteur CYP3A4 ou alpha-bloqueur) | PRN (max 1 dose/24 h; réévaluation à 2–4 semaines) | Aucun dérivé nitré dans les >= 24 h suivant une prise, même en urgence; prendre à jeun (repas gras retarde l’absorption); espacer >= 4 h d’un alpha-bloqueur stable; dyschromatopsie bleutée possible. | `health-canada-dpd` |
| `first-line` | adult | `Tadalafil` | PO | PRN : 10–20 mg PO 30–120 min avant l’activité (effet ad 36 h); Quotidien : 2,5–5 mg PO DIE | PRN max 1 dose/24 h ou DIE (réévaluation à 2–4 semaines) | Absorption indépendante des repas; aucun dérivé nitré dans les >= 48 h suivant une prise, même en urgence; demi-vie de 17,5 h (espacement 4 h insuffisant avec alpha-bloqueur : privilégier tamsulosine, prudence doxazosine). | `health-canada-dpd` |
| `first-line` | adult | `Vardenafil` | PO | Comprimé pelliculé : 10 mg PO PRN (5–20 mg) 30–60 min avant l’activité; débuter à 5 mg si > 65 ans, Child-Pugh B ou alpha-bloqueur (ODT 10 mg non interchangeable) | PRN (max 1 dose/24 h; réévaluation à 2–4 semaines) | Aucun dérivé nitré dans les >= 24 h suivant une prise; ODT contient de l’aspartame (prudence phénylcétonurie/PKU); éviter si QTc prolongé ou antiarythmiques IA/III; espacer >= 4 h d’un alpha-bloqueur stable; repas gras retarde l’absorption. | `health-canada-dpd` |
| `special-population` | adult | `Sildenafil` | PO | Si alpha-bloqueur stable (tamsulosine privilégiée; prudence doxazosine) sans hypotension orthostatique : amorcer sildénafil 25 mg ou vardénafil 5 mg espacé >= 4 h, ou tadalafil PRN 5–10 mg sous surveillance | Amorce sous surveillance tensionnelle | L’espacement >= 4 h vise surtout sildénafil/vardénafil (demi-vie tadalafil 17,5 h); ne pas amorcer d’iPDE5 si étourdissements sous alpha-bloqueur seul. | `cua-ed-2021` |

#### Follow-Up Plan (2)

- **2 à 4 semaines:** Amélioration des tentatives sexuelles, tolérance (céphalée, bouffées vasomotrices, dyspepsie, congestion nasale, myalgies) et absence d’hypotension. *Si non amélioré:* Vérifier la technique de prise (jeûne, délai, stimulation) sur 4–8 essais avant d’ajuster la dose ou changer d’iPDE5; référer au médecin après 2 échecs distincts ou renouveler 3–6 mois si efficace avec suivi médical. *(réf: `medsask-ed-2024`)*
- **Consigne immédiate à chaque prise:** Érection régressive normale après la fin de l’activité sexuelle sans trouble visuel ni auditif. *Si non amélioré:* Composer le 911 ou consulter d’urgence sans délai si une érection dure > 4 heures ou en cas de perte visuelle/auditive subite. *(réf: `cua-ed-2021`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cua-ed-2021` | `CUA / AUC` | `2021-10-01` | [Guide de pratique de l’Association des urologues du Canada : Dysfonction érectile (CUAJ 2021;15(10):R121)](https://www.cua.org/system/files/Guideline-Files/7572French_v3.pdf) |
| `medsask-ed-2024` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Erectile Dysfunction](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies iPDE5](https://health-products.canada.ca/dpd-bdpp) |
| `ramq-liste-medicaments` | `RAMQ` | `2026-01-01` | [Liste des médicaments — Section 6.2.4.1 / Règle 30 (exclusion dysfonction érectile)](https://www.ramq.gouv.qc.ca/fr/professionnels/pharmaciens) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Ordre des pharmaciens du Québec — Guide d’exercice : Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-dysfonction-erectile

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-dysfonction-erectile --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-impetigo"></a>
### 4. `pl67-impetigo` — Impétigo cutané aigu (PL 67)

*EN Title:* Acute Cutaneous Impetigo (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-impetigo` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | dermatologie, infectiologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CFP 2017 impetigo and cellulitis stewardship guidance, Québec daycare infection control guidance, MedSask minor ailment guidelines, NHS impetigo guidance, and OPQ PL 67 framework. |

- **Summary (FR):** Algorithme de triage clinique pour différencier l’impétigo non bulleux localisé des atteintes bulleuses, étendues ou profondes nécessitant une antibiothérapie orale, et encadrer le traitement topique ainsi que la prévention en milieu de garde sous le projet de loi 67.
- **Summary (EN):** Clinical triage algorithm distinguishing localized non-bullous impetigo from bullous, widespread, or deep infections requiring systemic therapy, while guiding topical antibiotics and daycare infection control under Québec Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger d’urgence vers l’hôpital en présence de fièvre élevée, altération de l’état général, déshydratation, hypotension ou décollement cutané douloureux diffus évoquant un syndrome de la peau ébouillantée staphylococcique.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour évaluation infirmière hors des heures d’ouverture en l’absence de signes de toxicité systémique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le projet de loi 67 et l’encadrement de l’OPQ, le pharmacien peut évaluer un impétigo non bulleux localisé chez le patient admissible et prescrire un antibiotique topique de 1re intention tout en dirigeant les formes compliquées vers un médecin.
- **Prérequis (`localized-non-bullous-presentation`):** Lésions superficielles localisées (au plus 2 à 3 petites plaques croûteuses jaune-miel) compatibles avec un impétigo non bulleux. *(réf: `cfp-impetigo-2017`)*
- **Prérequis (`age-outside-neonatal-period`):** Enfant âgé de plus de 2 mois ou adulte en bonne santé générale sans signe d’infection systémique ni atteinte profonde. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`neonate-under-2-months`):** Nouveau-né ou nourrisson de moins de 2 mois (risque accru de dissémination et d’infection toxinique). *(réf: `nhs-impetigo`)*
- **Exclusion légale (`bullous-widespread-or-ecthyma`):** Forme bulleuse (bulles fragiles claires), plus de 3 lésions ou atteinte étendue, ulcération profonde (ecthyma) ou cellulite associée. *(réf: `cfp-impetigo-2017`)*
- **Exclusion légale (`comorbid-or-recurrent-outbreak`):** Immunosuppression, diabète, insuffisance rénale, cardiopathie valvulaire, récidives répétées ou éclosion collective. *(réf: `medsask-minor-ailments`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `systemic-toxicity-ssss` | `urgent-911` | Signes de toxicité systémique ou de syndrome de peau ébouillantée staphylococcique — urgence médicale immédiate / 911. | `nhs-impetigo` |
| `infant-under-2-months` | `refer-md-same-day` | Nourrisson âgé de moins de 2 mois — évaluation médicale urgente le jour même. | `nhs-impetigo` |
| `bullous-or-ecthyma` | `refer-md-same-day` | Impétigo bulleux ou ecthyma suspecté — traitement topique insuffisant, évaluation médicale requise pour antibiothérapie orale. | `cfp-impetigo-2017` |
| `cellulitis-or-rapid-progression` | `refer-md-same-day` | Progression rapide ou suspicion de cellulite secondaire — référence médicale le jour même pour traitement systémique. | `cfp-impetigo-2017` |
| `widespread-multiple-plaques` | `refer-md-same-day` | Plus de 3 lésions ou atteinte cutanée étendue — antibiothérapie orale généralement préférable sur évaluation médicale. | `cfp-impetigo-2017` |
| `high-risk-comorbidity` | `refer-md-same-day` | Comorbidité à risque (immunosuppression, diabète, insuffisance rénale ou valvulopathie) — avis médical requis. | `medsask-minor-ailments` |
| `recurrent-or-outbreak-eval` | `refer-md-72h` | Récidive ou éclosion collective — référence médicale pour dépistage de portage nasal à S. aureus et gestion collective. | `medsask-minor-ailments` |
| `pregnancy-lactation-topical-caution` | `pharmacist-caution` | Grossesse ou allaitement : privilégier la mupirocine ou l’acide fusidique plutôt que l’ozénoxacine; nettoyer soigneusement le mamelon et l’aréole avant la tétée s’ils sont traités et éviter le contact peau à peau du nourrisson avec les lésions. | `medsask-minor-ailments` |

#### Clinical Calculators (1)

- **`impetigo-oral-referral-screen` — Dépistage d’extension vers antibiothérapie systémique** (4 items, 2 risk bands) *(réf: `cfp-impetigo-2017`)*

#### Decision Tree Outcomes (5)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation urgente immédiate / 911 | Signes systémiques ou suspicion de syndrome de la peau ébouillantée staphylococcique exigeant une prise en charge hospitalière. | `nhs-impetigo` |
| 20 | `refer-md-same-day` | Référence médicale le jour même pour traitement systémique ou exclusion | Nourrisson < 2 mois, impétigo bulleux, ecthyma, lésions étendues (> 3 plaques), cellulite ou comorbidité majeure. | `cfp-impetigo-2017` |
| 30 | `refer-md-72h` | Référence médicale pour récidive ou éclosion | Épisodes récurrents suggérant un portage nasal à S. aureus ou contexte d’éclosion nécessitant coordination médicale. | `medsask-minor-ailments` |
| 40 | `initiate-therapy` | Amorcer un antibiotique topique ciblé et mesures d’hygiène | Impétigo non bulleux localisé admissible sans critère d’exclusion; le traitement topique réduit la durée clinique et limite la transmission. | `cfp-impetigo-2017` |
| 90 | `observation-supportive` | Lésion atypique — nettoyage doux et confirmation diagnostique si persistance | Présentation sans croûtes jaune-miel typiques ni urgence; conseiller lavage doux et orienter vers un clinicien si l’éruption persiste ou s’étend. | `medsask-minor-ailments` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Mupirocin` | Topical cream or ointment | Mupirocine 2 % crème ou onguent en couche mince TID | 5 à 10 jours (souvent 5 à 7 jours) | 1re intention (>= 2 mois), compatible en grossesse/allaitement (nettoyer mamelon/aréole avant tétée si appliqué au sein). Précaution avec l’onguent à base de polyéthylèneglycol (PEG) sur peau étendue et lésée en insuffisance rénale (risque d’absorption systémique de PEG); préférer la crème le cas échéant. | `cfp-impetigo-2017` |
| `first-line` | all | `Fusidic acid` | Topical cream or ointment | Acide fusidique 2 % crème ou fusidate de sodium 2 % onguent TID à QID | 5 à 7 jours | Option de 1re intention bien tolérée et privilégiée avec la mupirocine en grossesse/allaitement; laver le mamelon/aréole avant la tétée si application mammaire et surveiller l’efficacité si usage topique répété. | `medsask-minor-ailments` |
| `second-line` | all | `Ozenoxacin` | Topical cream | Ozénoxacine 1 % crème en couche mince BID (2 mois et plus) | 5 jours | Utile en cas de résistance suspectée à la mupirocine ou à l’acide fusidique ou pour posologie BID. Données limitées en grossesse/allaitement : préférer mupirocine ou acide fusidique et ne jamais appliquer sur le mamelon ou le sein durant l’allaitement. | `medsask-minor-ailments` |
| `supportive` | all | `Polymyxin B / Bacitracin / Gramicidin` | Topical ointment | Onguent MVL TID si aucune ordonnance topique accessible immédiatement (efficacité inférieure) | 5 à 7 jours | Données d’efficacité limitées comparativement aux agents sur ordonnance; risque reconnu de dermatite de contact allergique à la bacitracine. | `medsask-minor-ailments` |
| `special-population` | all | `Cefalexin` | PO | Traitement oral sur évaluation médicale (ex. céphalexine ou cloxacilline; TMP-SMX ou doxycycline si SARM suspecté) pour formes étendues ou bulleuses | 7 jours (selon évaluation médicale) | La forme orale relève d’une référence médicale lorsque les seuils topiques sont dépassés. Si SARM suspecté : éviter doxycycline en grossesse, allaitement prolongé et < 8 ans; éviter TMP-SMX au 1er trim., près du terme et chez nourrisson < 2 mois. | `cfp-impetigo-2017` |

#### Follow-Up Plan (2)

- **24 heures après le début du traitement:** Diminution rapide de la contagiosité permettant le retour en milieu de garde avec lésions recouvertes. *Si non amélioré:* Maintenir l’isolement et réévaluer si extension rapide des lésions ou fièvre. *(réf: `qc-milieu-garde`)*
- **48 heures puis fin de traitement (5 à 7 jours):** Assèchement des vésicules et arrêt d’apparition de nouvelles plaques à 48 h. *Si non amélioré:* Référer vers un médecin en l’absence d’amélioration à 48 h, apparition de fièvre/cellulite ou persistance au jour 7. *(réf: `cfp-impetigo-2017`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cfp-impetigo-2017` | `Canadian Family Physician` | `2017-08-01` | [Management of impetigo and cellulitis: Simple considerations for promoting appropriate antibiotic use in skin infections (Kosar L, Laubscher T, Can Fam Physician 2017;63(8):615-619)](https://www.cfp.ca/content/cfp/63/8/615.full.pdf) |
| `qc-milieu-garde` | `Gouvernement du Québec` | `2019-01-01` | [Les infections en milieu de garde — Guide de prévention et contrôle](https://cdn-contenu.quebec.ca/cdn-contenu/adm/min/famille/publications-adm/Service_de_garde/sante-securite/affiche_infection_infection-milieu-garde.pdf) |
| `medsask-minor-ailments` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Impetigo (College of Pharmacy and Nutrition, University of Saskatchewan)](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `nhs-impetigo` | `NHS` | `2024-06-06` | [Health A to Z — Impetigo](https://www.nhs.uk/conditions/impetigo/) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-impetigo

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-impetigo --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-morsures-cutanees"></a>
### 5. `pl67-morsures-cutanees` — Morsures cutanées (chien et chat) — antibioprophylaxie et triage (PL 67)

*EN Title:* Cutaneous Dog and Cat Bites — Prophylaxis and Triage (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-morsures-cutanees` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | infectiologie, soins-de-plaies, sante-publique |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MSSS rabies PEP decision tool, MSSS dog bite reporting form 003718, INSPQ PIQ tetanus rules, INESSS wound care guide, NICE NG184, AAFP 2014 bite review, and OPQ PL 67 framework. |

- **Summary (FR):** Triage clinique des morsures cutanées de chien et de chat pour dépister les plaies profondes, infectées ou à haut risque anatomique, vérifier l’urgence antirabique et antitétanique selon le MSSS/PIQ, coordonner le signalement municipal et prescrire une antibioprophylaxie ciblée sous le projet de loi 67.
- **Summary (EN):** Clinical triage of dog and cat skin bites to screen for deep, infected, or high-risk anatomical injuries, assess rabies and tetanus PEP urgency per MSSS/PIQ, coordinate municipal reporting, and prescribe targeted antibiotic prophylaxis under Québec Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers les urgences en cas d’hémorragie non contrôlée, atteinte vasculaire, motrice ou sensitive, exposition suspecte aux tendons/articulations/os, morsure au visage ou sepsis.
- **Info-Santé (811):** Utiliser le 811 (Info-Santé) pour l’orientation rapide vers une évaluation antirabique, antitétanique ou de soins de plaie lorsque les services médicaux courants sont fermés.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre du projet de loi 67 et des normes de l’OPQ, le pharmacien peut évaluer une morsure cutanée superficielle non infectée causée uniquement par un chien ou un chat (< 24 h) et prescrire une antibioprophylaxie de courte durée lorsque les critères sont satisfaits.
- **Prérequis (`dog-or-cat-superficial-within-24h`):** Morsure superficielle uniquement de chien ou de chat avec bris cutané évaluée dans les 24 heures sans signe d’infection établie ni atteinte structurelle. *(réf: `aafp-bites-2014`)*
- **Prérequis (`rabies-tetanus-screening-completed`):** Évaluation systématique du risque de rage (outil MSSS) et du statut vaccinal contre le tétanos (PIQ) réalisée dès la prise en charge. *(réf: `msss-rage-pep`)*
- **Exclusion légale (`non-canine-feline-or-human-bites`):** Morsure humaine (dépistage VHB/VHC/VIH requis) ou morsure par animal sauvage ou non conventionnel (urgence rage). *(réf: `msss-rage-pep`)*
- **Exclusion légale (`deep-infected-delayed-or-high-risk-host`):** Plaie profonde/étendue, saignement persistant, corps étranger, atteinte faciale/génitale/articulaire/tendineuse, infection active, délai > 24 h, enfant < 5 ans, asplénie ou immunosuppression modérée à sévère. *(réf: `nice-ng184`)*
- **Exclusion légale (`no-mechanical-wound-suturing`):** Le pharmacien n’effectue ni débridement ni suture; toute plaie nécessitant soins infirmiers ou médicaux doit être orientée. *(réf: `inesss-soins-plaies`)*

#### Red Flags (11)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `hemorrhage-neurovascular-sepsis` | `urgent-911` | Saignement incoercible, déficit vasculonerveux ou toxicité systémique — urgence immédiate / 911. | `aafp-bites-2014` |
| `human-bite-referral` | `refer-md-same-day` | Morsure humaine — exclue de la prise en charge autonome (évaluation VHB/VHC/VIH, Eikenella et soins de plaie requis). | `nice-ng184` |
| `wild-animal-rabies-referral` | `refer-md-same-day` | Morsure par animal sauvage ou non conventionnel — évaluation médicale urgente requise pour prophylaxie antirabique. | `msss-rage-pep` |
| `deep-structure-or-face-genital` | `refer-md-same-day` | Plaie profonde, visage, organes génitaux ou suspicion d’atteinte articulaire/tendineuse/osseuse — référence médicale urgente. | `inesss-soins-plaies` |
| `established-bite-infection` | `refer-md-same-day` | Signes d’infection ou de cellulite déjà présents — orientation médicale le jour même pour traitement curatif. | `nice-ng184` |
| `delayed-presentation-over-24h` | `refer-md-same-day` | Plus de 24 heures écoulées depuis la morsure — évaluation médicale requise (risque élevé d’infection latente). | `aafp-bites-2014` |
| `high-risk-host-or-under-5` | `refer-md-same-day` | Enfant < 5 ans, patient asplénique ou immunosuppression modérée à sévère (risque de sepsis à Capnocytophaga) — avis médical requis. | `aafp-bites-2014` |
| `rabies-pep-unobservable-animal` | `refer-md-same-day` | Risque rabique non écarté (animal non observable 10 jours) — référence rapide pour immunoglobulines/vaccin antirabique et signalement MSSS. | `msss-rage-pep` |
| `tetanus-immunization-caution` | `pharmacist-caution` | Rappel antitétanique requis (>= 5 ans) ou immunoglobulines TIg (< 3 doses/inconnu) — organiser immédiatement la vaccination selon le PIQ. | `inspq-piq-tetanos` |
| `hand-puncture-caution` | `pharmacist-caution` | Morsure à la main ou extrémité : vigilance maximale sur les ponctions profondes (dents de chat) pouvant atteindre gaine tendineuse ou capsule — référer au moindre doute. | `aafp-bites-2014` |
| `vulnerable-host-selection-caution` | `pharmacist-caution` | Terrain vulnérable (grossesse, allaitement, diabète, hépatopathie, insuffisance veineuse) : valider la sécurité du schéma choisi (éviter doxycycline/moxifloxacine en grossesse, ajuster si ClCr < 30 mL/min) et assurer un suivi étroit à 24–48 h. | `nice-ng184` |

#### Clinical Calculators (1)

- **`bite-prophylaxis-risk` — Indice d’indication d’antibioprophylaxie (morsure chien/chat)** (5 items, 2 risk bands) *(réf: `nice-ng184`)*

#### Decision Tree Outcomes (4)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 | Hémorragie active, atteinte vasculonerveuse ou signes généraux graves exigeant soins hospitaliers immédiats. | `aafp-bites-2014` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Morsure humaine ou sauvage, plaie profonde/faciale/génitale/articulaire, infection établie, délai > 24 h, hôte à haut risque ou prophylaxie antirabique urgente. | `msss-rage-pep` |
| 30 | `initiate-therapy` | Amorcer l’antibioprophylaxie + vérification tétanos/rage/signalement | Bris cutané par chien ou chat (< 24 h) avec critère de risque (toute morsure de chat, chien à risque ou hôte vulnérable); amorcer 3–5 jours d’antibiotique, compléter le rappel tétanos si dû et coordonner le signalement municipal/évaluation MSSS (doc. 003718). | `nice-ng184` |
| 90 | `observation-supportive` | Nettoyage de plaie, vérification vaccinale et surveillance étroite | Barrière cutanée intacte ou éraflure canine mineure à faible risque; assurer lavage abondant, vérification tétanos/rage, coordination du signalement de morsure canine (doc. MSSS 003718) et vigilance infectieuse. | `inesss-soins-plaies` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Amoxicillin / Clavulanic acid` | PO | 875/125 mg PO BID | 3 à 5 jours (prophylaxie) | Couvre Pasteurella spp., Staphylococcus, Streptococcus, Capnocytophaga et anaérobies buccaux; sûr en grossesse et allaitement. Insuffisance rénale : comprimés 875/125 mg contre-indiqués si ClCr < 30 mL/min; passer à 500/125 mg BID (ClCr 10–30) ou DIE (ClCr < 10). | `nice-ng184` |
| `first-line` | pediatric | `Amoxicillin / Clavulanic acid` | PO | 25 à 45 mg/kg/jour (composante amoxicilline) PO divisé TID (formulation 4:1) ou BID (formulation 7:1) | 3 à 5 jours | Enfant < 5 ans exclu de la prise en charge autonome (référence médicale requise). Vérifier la formulation afin de garder le clavulanate <= 10 mg/kg/j; éviter 875/125 mg si ClCr < 30 mL/min. | `aafp-bites-2014` |
| `allergy-type1` | adult | `Doxycycline + Clindamycin` | PO | Doxycycline 100 mg PO BID (ou TMP-SMX 160/800 mg BID) PLUS clindamycine 300 mg QID / 450 mg TID (ou métronidazole 500 mg TID); moxifloxacine 400 mg DIE en dernier recours | 3 à 5 jours | C1G, macrolides et clindamycine seuls manquent Pasteurella. Doxycycline contre-indiquée en grossesse; éviter moxifloxacine en grossesse/allaitement; éviter TMP-SMX au 1er trim., près du terme et si nourrisson < 2 mois ou déficit G6PD. Si ClCr 15–30 mL/min, réduire TMP-SMX de 50 % (éviter si < 15). | `aafp-bites-2014` |
| `allergy-type1` | pediatric | `Trimethoprim / Sulfamethoxazole + Clindamycin` | PO | TMP-SMX 8–12 mg/kg/j (TMP) div BID [ou doxycycline 4 mg/kg/j div BID si >= 8 ans] PLUS clindamycine 30–40 mg/kg/j div TID | 3 à 5 jours | Éviter doxycycline < 8 ans; éviter TMP-SMX chez nourrisson < 2 mois ou déficit G6PD et réduire de 50 % si ClCr 15–30 mL/min (éviter si < 15). Enfant < 5 ans : évaluation médicale requise. | `aafp-bites-2014` |
| `allergy-non-type1` | all | `Cefuroxime axetil + Metronidazole / Clindamycin` | PO | Céfuroxime axétil 500 mg PO BID PLUS métronidazole 500 mg TID (ou clindamycine 300–450 mg TID) en allergie non-type 1 (INESSS 2025); éviter céfalexine/céfadroxil seuls | 3 à 5 jours | La céfuroxime axétil (2e gén., chaîne latérale distincte) est sûre en grossesse/allaitement et acceptable en allergie non-type 1 selon INESSS 2025, associée au métronidazole ou à la clindamycine pour les anaérobies; espacer la céfuroxime à q24h si ClCr < 30 mL/min. | `inesss-pen-allergy` |

#### Follow-Up Plan (2)

- **24 à 48 heures:** Absence d’érythème progressif, de chaleur, d’enflure, de pus ou de douleur croissante (infection rapide à Pasteurella). *Si non amélioré:* Consulter immédiatement un médecin ou l’urgence si apparition de signes infectieux ou raideur articulaire. *(réf: `aafp-bites-2014`)*
- **72 heures:** Évolution favorable de la cicatrisation sans altération de l’état général. *Si non amélioré:* Référence médicale obligatoire si persistance ou aggravation de la douleur, de l’œdème ou de la rougeur à 72 h. *(réf: `nice-ng184`)*

#### Primary Citations (8)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `msss-rage-pep` | `MSSS (Québec)` | `2024-04-01` | [Outil d’aide à la décision — Gestion des expositions à risque de rage](https://www.msss.gouv.qc.ca/aide-decision-app/index.php) |
| `msss-rage-signalement` | `MSSS (Québec)` | `2024-04-01` | [Formulaire de signalement — Demande d’évaluation du risque de rage d’un animal domestique mordeur (doc. 003718)](https://publications.msss.gouv.qc.ca/msss/document-003718/) |
| `inspq-piq-tetanos` | `INSPQ` | `2024-06-01` | [Protocole d’immunisation du Québec (PIQ) — Prophylaxie post-exposition tétanos et rage](https://www.inspq.qc.ca/publications/protocole-d-immunisation-du-quebec-piq) |
| `inesss-soins-plaies` | `INESSS` | `2023-01-01` | [Soins de plaies — Évaluation de la plaie et détermination du potentiel de guérison](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Rapports/Usage_optimal/Soins_de_plaies_Evaluation_VF.pdf) |
| `inesss-pen-allergy` | `INESSS` | `2025-11-01` | [Allergie présumée aux pénicillines — Évaluer les risques et optimiser l’usage des bêta-lactamines](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Rapports/Medicaments/Outil_allergies_penicillines_vfinale.pdf) |
| `nice-ng184` | `NICE` | `2020-11-04` | [Human and animal bites: antimicrobial prescribing (NICE guideline NG184)](https://www.nice.org.uk/guidance/ng184/resources/human-and-animal-bites-antimicrobial-prescribing-pdf-66142021681861) |
| `aafp-bites-2014` | `AAFP` | `2014-08-15` | [Dog and Cat Bites (Ellis R, Ellis C, Am Fam Physician 2014;90(4):239-243)](https://www.aafp.org/pubs/afp/issues/2014/0815/p239.pdf) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-morsures-cutanees

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-morsures-cutanees --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-onychomycose"></a>
### 6. `pl67-onychomycose` — Onychomycose — dermatophytose unguéale (PL 67)

*EN Title:* Onychomycosis — Fungal Nail Infection (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-onychomycose` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | dermatologie, infectiologie, soins-chroniques |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CFP 2019 toenail onychomycosis review, AAFP 2021 rapid evidence review, CIUSSS de l'Estrie dermatology algorithms, MedSask minor ailment guidelines, and OPQ PL 67 framework. |

- **Summary (FR):** Démarche clinique pour vérifier la confirmation diagnostique mycologique, écarter les dystrophies non fongiques et les terrains à haut risque (diabète, artériopathie, immunosuppression), et orienter entre traitement topique (éficonazole, ciclopirox) et prise en charge orale médicale sous le projet de loi 67.
- **Summary (EN):** Clinical pathway verifying prior mycological diagnosis, ruling out non-fungal nail mimics and high-risk hosts (diabetes, vascular disease, immunosuppression), and triaging between topical therapy (efinaconazole, ciclopirox) and physician-managed oral antifungals under Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers les urgences en cas de cellulite sévère du pied ou de l’orteil accompagnée de fièvre, frissons, traînées lymphangitiques ou ulcération infectée du pied diabétique.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en présence de douleur périunguéale aiguë sans détresse systémique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le projet de loi 67 et les directives de l’OPQ, le pharmacien peut prescrire un antifongique topique chez l’adulte présentant une onychomycose distale sous-unguéale (DLSO) confirmée, légère à modérée, en l’absence de facteur de risque ou de critère de traitement oral.
- **Prérequis (`adult-confirmed-dlso`):** Adulte (>= 18 ans) avec diagnostic antérieur confirmé par laboratoire (KOH, culture fongique ou PAS) et présentation distale sous-unguéale (DLSO). *(réf: `aafp-onychomycosis-2021`)*
- **Prérequis (`mild-to-moderate-nail-extent`):** Atteinte limitée à 3 ongles ou moins et <= 50 % de la plaque unguéale, sans atteinte de la lunule/matrice ni onycholyse sévère. *(réf: `cfp-onychomycosis-2019`)*
- **Exclusion légale (`unconfirmed-diagnosis-or-mimics`):** Absence de confirmation mycologique antérieure ou suspicion d’autre pathologie (mélanome sous-unguéal/noircissement, psoriasis avec puits unguéaux, eczéma, médicament responsable). *(réf: `ciusss-estrie-dermato`)*
- **Exclusion légale (`high-risk-foot-or-special-populations`):** Âge < 18 ans, diabète, artériopathie ou neuropathie périphérique, immunosuppression, grossesse ou allaitement. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`severe-swo-or-pso-forms`):** Onychomycose blanche superficielle (SWO), proximale sous-unguéale (PSO), > 3 ongles ou > 50 % d’atteinte nécessitant avis médical/podiatrique ou traitement oral. *(réf: `aafp-onychomycosis-2021`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `acute-periungual-cellulitis` | `urgent-911` | Cellulite périunguéale aiguë, écoulement purulent ou fièvre — évaluation médicale d’urgence requise. | `aafp-onychomycosis-2021` |
| `rule-out-melanoma-psoriasis` | `refer-md-72h` | Noircissement unguéal ou signe de dystrophie non fongique (mélanome, psoriasis, effet médicamenteux) — évaluation médicale requise. | `aafp-onychomycosis-2021` |
| `high-risk-foot-exclusion` | `refer-md-72h` | Diabète, artériopathie périphérique, neuropathie ou immunosuppression — prise en charge médicale ou podiatrique prioritaire (risque de cellulite/ulcère). | `medsask-minor-ailments` |
| `pediatric-under-18` | `refer-md-72h` | Patient de moins de 18 ans — évaluation médicale requise avant tout traitement antifongique unguéal. | `medsask-minor-ailments` |
| `pregnancy-lactation` | `refer-md-72h` | Grossesse ou allaitement — reporter les thérapies systémiques et consulter le médecin au besoin. | `aafp-onychomycosis-2021` |
| `swo-or-pso-pattern` | `refer-md-72h` | Sous-type SWO ou PSO suspecté — exclut la prise en charge autonome; orienter vers un médecin. | `ciusss-estrie-dermato` |
| `lunula-or-onycholysis-exclusion` | `refer-md-72h` | Atteinte de la lunule ou onycholyse sévère — faible réponse aux topiques, référence médicale/podiatrique indiquée. | `cfp-onychomycosis-2019` |
| `topical-failure-12-weeks` | `refer-md-72h` | Absence d’amélioration après 12 semaines de traitement topique — réévaluation médicale/podiatrique nécessaire. | `cfp-onychomycosis-2019` |

#### Clinical Calculators (1)

- **`onychomycosis-severity-index` — Indice d’étendue et d’orientation topique vs orale** (5 items, 2 risk bands) *(réf: `aafp-onychomycosis-2021`)*

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation médicale d’urgence / 911 | Infection bactérienne aiguë secondaire ou menace infectieuse du pied nécessitant prise en charge urgente. | `aafp-onychomycosis-2021` |
| 20 | `refer-md-72h` | Référence médicale ou podiatrique | Terrain à risque (diabète, artériopathie, immunosuppression), < 18 ans, grossesse, suspicion de mélanome/psoriasis, forme SWO/PSO, atteinte matricielle ou échec à 12 semaines. | `medsask-minor-ailments` |
| 30 | `refer-specialist` | Orientation médicale pour traitement antifongique oral | Atteinte > 50 % d’un ongle ou > 3 ongles : la terbinafine orale demeure nettement plus efficace que les topiques, sous réserve d’une confirmation mycologique et d’un bilan hépatique/interactions. | `aafp-onychomycosis-2021` |
| 40 | `test-then-treat` | Confirmation mycologique requise avant d’amorcer un traitement | Près de la moitié des dystrophies unguéales ne sont pas fongiques; référer pour prélèvement KOH/culture/PAS avant d’entreprendre un traitement de 48 semaines. | `ciusss-estrie-dermato` |
| 50 | `initiate-therapy` | Amorcer l’antifongique topique (DLSO confirmée, légère à modérée) | Diagnostic confirmé sans facteur d’exclusion ni atteinte sévère; prescrire l’éficonazole 10 % (ou ciclopirox 8 % si allergie), traiter tout pied d’athlète associé et fixer le suivi à 12 semaines. | `cfp-onychomycosis-2019` |
| 90 | `observation-supportive` | Mesures d’hygiène unguéale et décision partagée | Chez le patient immunocompétent sans diabète ni symptôme douloureux, le traitement demeure facultatif après discussion des attentes, de la durée (48 semaines) et de la prévention de propagation. | `cfp-onychomycosis-2019` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Efinaconazole` | Topical nail solution | Solution 10 % (indication aux ongles des orteils) : 1 goutte par ongle atteint (2 gouttes sur le gros orteil) DIE au coucher sur ongle propre et sec | 48 semaines (orteils) | Meilleure pénétration et taux de guérison parmi les topiques (indication officielle aux orteils sur 48 semaines); couper les ongles toutes les 4 semaines, désinfecter les outils et éviter le vernis cosmétique. | `aafp-onychomycosis-2021` |
| `second-line` | adult | `Ciclopirox` | Topical nail lacquer | Vernis 8 % DIE au coucher (au moins 8 h avant lavage); retirer chaque semaine à l’alcool isopropylique et limer/couper l’ongle | 24 semaines (doigts) à 48 semaines (orteils) | Taux de guérison plus faible; réserver en cas d’intolérance/allergie à l’éficonazole ou pour atteinte des ongles des mains (durée de 24 semaines aux doigts vs jusqu’à 48 semaines aux orteils, avec débridement périodique). | `aafp-onychomycosis-2021` |
| `special-population` | adult | `Terbinafine` | PO | Référence médicale : 250 mg PO DIE x 6 sem. (mains) ou 12 sem. (orteils) si atteinte > 50 % ou > 3 ongles confirmée | 6 à 12 semaines | Contre-indiquée en hépatopathie active ou chronique; déconseillée/à éviter en insuffisance rénale (ClCr <= 50 mL/min, clairance réduite). Bilan hépatique de base recommandé, vigilance hépatotoxique et dépistage CYP2D6 (ISRS, tricycliques, bêtabloquants, tamoxifène). | `ciusss-estrie-dermato` |
| `special-population` | adult | `Itraconazole` | PO | Alternative médicale : 200 mg PO DIE x 12 sem. (ou schéma pulsé 200 mg BID x 7 j/mois) pour levures ou non-dermatophytes | 12 semaines | Contre-indiqué en insuffisance cardiaque; inhibiteur puissant du CYP3A4 et suivi hépatique requis. Les capsules exigent un repas complet et une acidité gastrique adéquate : les IPP, anti-H2 et antiacides réduisent fortement l’absorption (boisson acide si inévitable). Prudence en insuffisance rénale sévère. | `aafp-onychomycosis-2021` |
| `supportive` | all | `Terbinafine / Clotrimazole` | Topical cream | Traiter simultanément tout pied d’athlète associé (terbinafine 1 % ou clotrimazole 1 % topique) pour limiter les récidives | 1 à 4 semaines selon l’agent | — | `aafp-onychomycosis-2021` |

#### Follow-Up Plan (2)

- **12 semaines (3 mois):** Arrêt de progression proximale et repousse d’ongle sain mesurable (environ 1,5 à 2 mm/mois) avec amélioration clinique (< 10 % d’extension résiduelle). *Si non amélioré:* Référer vers le médecin, l’IPS ou le podiatre en l’absence d’amélioration à 12 semaines ou si de nouveaux ongles sont touchés. *(réf: `cfp-onychomycosis-2019`)*
- **48 semaines (aspect normal à 12–18 mois):** Évaluation de la guérison clinique en fin de traitement; rappeler que la guérison mycologique ne se confirme que par laboratoire (KOH/culture). *Si non amélioré:* Orienter vers un médecin ou podiatre si les symptômes persistent après 48 semaines ou en tout temps si rougeur/chaleur périunguéale. *(réf: `aafp-onychomycosis-2021`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cfp-onychomycosis-2019` | `Canadian Family Physician` | `2019-12-01` | [Putting the fun in fungi: toenail onychomycosis (Lindblad AP et al., Can Fam Physician 2019;65(12):e513)](https://www.cfp.ca/content/cfp/65/12/e513.full.pdf) |
| `aafp-onychomycosis-2021` | `AAFP` | `2021-10-15` | [Onychomycosis: Rapid Evidence Review (Frazier WT et al., Am Fam Physician 2021;104(4):359-367)](https://www.aafp.org/pubs/afp/issues/2021/1000/p359.html) |
| `ciusss-estrie-dermato` | `CIUSSS de l’Estrie — CHUS` | `2019-10-01` | [Algorithmes de traitements pour l’approche de la première ligne dermatologique (2e éd.)](https://www.santeestrie.qc.ca/professionnels/ressources-pour-les-professionnels/algorithmes) |
| `medsask-minor-ailments` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Onychomycosis (College of Pharmacy and Nutrition, University of Saskatchewan)](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-onychomycose

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-onychomycose --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-pharyngite-streptocoque"></a>
### 7. `pl67-pharyngite-streptocoque` — Pharyngite aiguë à streptocoque du groupe A (PL 67)

*EN Title:* Acute Group A Streptococcal Pharyngitis (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-pharyngite-streptocoque` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | infectiologie, orl, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS PHAR-amygdalite GUO, INESSS 2025 penicillin allergy tool, CPS GAS pharyngitis guidance, Québec daycare infection guide, and OPQ PL 67 framework. |

- **Summary (FR):** Démarche clinique structurée pour trier les maux de gorge aigus, calculer le score de Centor modifié, décider de l’indication d’un test de détection rapide du streptocoque du groupe A (SGA) et encadrer l’antibiothérapie ou les soins de soutien selon le cadre québécois du projet de loi 67.
- **Summary (EN):** Structured clinical pathway for triaging acute sore throat, scoring modified Centor probability, determining Group A Streptococcus (GAS) rapid antigen testing, and guiding targeted antibiotic or supportive care under Québec Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de stridor, détresse respiratoire, dysphagie sévère avec incapacité d’avaler les liquides, hypersalivation, trismus, déviation uvulaire ou raideur cervicale.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier si la pharmacie est fermée ou en attente d’une consultation médicale non urgente.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le projet de loi 67 et les guides de l’OPQ, le pharmacien communautaire peut évaluer une pharyngite aiguë admissible, effectuer un prélèvement de gorge pour test rapide SGA et amorcer une antibiothérapie ciblée ou un traitement de soutien selon les résultats et les critères d’exclusion.
- **Prérequis (`age-3-or-older`):** Patient âgé de 3 ans ou plus (sauf contexte d’éclosion ou suspicion clinique particulière nécessitant avis médical). *(réf: `cps-gas-2021`)*
- **Prérequis (`symptom-onset-within-9d`):** Symptômes aigus présents depuis 9 jours ou moins sans antécédent de traitement SGA récent ni épisodes récurrents fréquents. *(réf: `inesss-pharyngite`)*
- **Prérequis (`no-swab-contraindication`):** Absence de contre-indication anatomique ou post-chirurgicale récente ORL au prélèvement pharyngé. *(réf: `opq-pl67`)*
- **Exclusion légale (`under-3-years`):** Enfant de moins de 3 ans (étiologie SGA rare et risque atypique; orienter vers un médecin). *(réf: `cps-gas-2021`)*
- **Exclusion légale (`high-complication-history`):** Antécédent de rhumatisme articulaire aigu, immunosuppression, greffe, cardiopathie à risque ou communauté à haute incidence de RAA nécessitant culture formelle. *(réf: `inesss-pharyngite`)*
- **Exclusion légale (`recent-or-recurrent-antibiotics`):** Antibiothérapie pour pharyngite au cours du dernier mois ou 3 épisodes ou plus durant les 12 derniers mois. *(réf: `inesss-pharyngite`)*

#### Red Flags (6)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `airway-compromise` | `urgent-911` | Signe de menace des voies aériennes (stridor, détresse respiratoire, hypersalivation, dysphagie absolue) — urgence 911. | `inesss-pharyngite` |
| `deep-neck-or-meningeal` | `urgent-911` | Suspicion d’abcès péri-amygdalien, épiglottite ou méningite (trismus, voix étouffée, raideur cervicale) — évaluation urgente. | `inesss-pharyngite` |
| `unilateral-or-systemic-toxicity` | `refer-md-same-day` | Atteinte unilatérale sévère, altération de l’état général ou signes de complication systémique — référence médicale le jour même. | `inesss-pharyngite` |
| `prolonged-sore-throat` | `refer-md-same-day` | Symptômes évoluant depuis plus de 9 jours — diagnostic alternatif à exclure par un médecin. | `inesss-pharyngite` |
| `pediatric-under-3` | `refer-md-same-day` | Âge inférieur à 3 ans — évaluation médicale requise. | `cps-gas-2021` |
| `culture-required-high-risk` | `refer-md-same-day` | Terrain à haut risque de RAA ou d’immunosuppression — prélèvement pour culture bactérienne et suivi médical requis. | `inesss-pharyngite` |

#### Clinical Calculators (1)

- **`modified-centor-mcisaac` — Score de Centor modifié (McIsaac)** (6 items, 2 risk bands) *(réf: `inesss-pharyngite`)*

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate aux urgences / 911 | Présence de signes évoquant une obstruction des voies respiratoires, un abcès profond ou une infection invasive. | `inesss-pharyngite` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Drapeau rouge non urgent ou critère d’exclusion clinique/légal (âge < 3 ans, > 9 jours, récidives fréquentes, contre-indication au prélèvement ou risque RAA). | `inesss-pharyngite` |
| 30 | `initiate-therapy` | Amorcer l’antibiothérapie ciblée SGA et soins de soutien | Test rapide SGA positif confirmé sans critère d’exclusion ni contre-indication. | `inesss-pharyngite` |
| 40 | `refer-md-72h` | Culture de gorge recommandée (< 15 ans) et mesures de soutien | Chez l’enfant et l’adolescent de moins de 15 ans ayant une forte suspicion clinique et un test rapide négatif, une culture bactérienne de confirmation est indiquée. | `cps-gas-2021` |
| 50 | `test-then-treat` | Effectuer un test de détection rapide SGA avant de prescrire | Score de Centor modifié >= 3 (ou symptôme avec contact étroit SGA confirmé); éviter l’antibiothérapie empirique sans preuve microbiologique. | `inesss-pharyngite` |
| 90 | `observation-supportive` | Étiologie virale probable — traitement de soutien sans antibiotique | Faible probabilité de SGA ou test rapide négatif chez l’adulte; la majorité des pharyngites aiguës guérissent spontanément avec analgésie et hydratation. | `inesss-pharyngite` |

#### Therapeutic Regimens (8)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Phenoxymethylpenicillin (Penicillin V)` | PO | 600 mg PO BID (ou 300 mg PO TID) | 10 jours | Aucune résistance clinique du SGA connue; option à spectre étroit privilégiée. | `inesss-pharyngite` |
| `first-line` | adult | `Amoxicillin` | PO | 500 mg PO BID ou 1000 mg PO DIE | 10 jours | Éviter en cas de mononucléose infectieuse suspectée (risque d’éruption maculopapuleuse). | `inesss-pharyngite` |
| `first-line` | pediatric | `Phenoxymethylpenicillin (Penicillin V)` | PO | 50 mg/kg/jour PO divisé BID (ou TID) | 10 jours | Comprimés souvent mieux tolérés au goût que la suspension; sinon préférer l’amoxicilline en suspension. | `cps-gas-2021` |
| `first-line` | pediatric | `Amoxicillin` | PO | 50 mg/kg/jour PO DIE ou divisé BID | 10 jours | — | `cps-gas-2021` |
| `allergy-non-type1` | adult | `Cefadroxil` | PO | 1000 mg PO DIE (ou céphalexine 500 mg PO BID) | 10 jours | Vérifier l’absence de réactivité croisée de chaîne latérale selon l’outil INESSS 2025. | `inesss-pen-allergy` |
| `allergy-non-type1` | pediatric | `Cefalexin` | PO | 50 mg/kg/jour PO divisé BID | 10 jours | — | `inesss-pen-allergy` |
| `allergy-type1` | all | `Azithromycin` | PO | Adulte : 500 mg PO jour 1 puis 250 mg PO DIE jours 2–5 (ou clarithromycine/clindamycine); Enfant : 12 mg/kg/jour PO DIE x 5 jours | 5 jours (macrolide) ou 10 jours (clarithromycine/clindamycine) | Taux notable de résistance du SGA aux macrolides au Québec; réserver aux allergies sévères confirmées et vérifier l’intervalle QT/interactions. | `inesss-pen-allergy` |
| `supportive` | all | `Acetaminophen` | PO | Acétaminophène ou AINS (ibuprofène) à dose usuelle selon âge/poids et contre-indications pour fièvre et odynophagie. | Selon les symptômes | — | `inesss-pharyngite` |

#### Follow-Up Plan (2)

- **24 heures après le début de l’antibiothérapie:** Réduction marquée de la contagiosité et tolérance initiale du traitement. *Si non amélioré:* Maintenir l’isolement si fièvre persistante ou tolérance orale inadéquate. *(réf: `qc-milieu-garde`)*
- **48 à 72 heures:** Diminution attendue de la fièvre et de la douleur pharyngée. *Si non amélioré:* Référer vers un médecin en cas d’aggravation, de non-réponse ou d’apparition de signes d’alarme. *(réf: `inesss-pharyngite`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-pharyngite` | `INESSS` | `2016-03-01` | [Guide d’usage optimal — Pharyngite-amygdalite chez l’enfant et l’adulte](https://www.inesss.qc.ca/formations-et-outils-cliniques/outils-cliniques/outils-par-thematiques/outils/pharyngite-amygdalite-infections-respiratoires.html) |
| `inesss-pen-allergy` | `INESSS` | `2025-11-01` | [Allergie présumée aux pénicillines — Évaluer les risques et optimiser l’usage des bêta-lactamines](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Rapports/Medicaments/Outil_allergies_penicillines_vfinale.pdf) |
| `cps-gas-2021` | `Société canadienne de pédiatrie` | `2021-07-29` | [La pharyngite à streptocoque du groupe A : guide pratique pour le diagnostic et le traitement](https://cps.ca/fr/documents/position/la-pharyngite-a-streptocoque) |
| `qc-milieu-garde` | `Gouvernement du Québec` | `2019-01-01` | [Les infections en milieu de garde — Guide de prévention et contrôle](https://cdn-contenu.quebec.ca/cdn-contenu/adm/min/famille/publications-adm/Service_de_garde/sante-securite/affiche_infection_infection-milieu-garde.pdf) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-pharyngite-streptocoque

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-pharyngite-streptocoque --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-prophylaxie-pre-exposition-vih"></a>
### 8. `pl67-prophylaxie-pre-exposition-vih` — Prophylaxie préexposition au VIH — PrEP (PL 67)

*EN Title:* HIV Pre-Exposure Prophylaxis — PrEP (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-prophylaxie-pre-exposition-vih` |
| **Framework / Category** | `PL67` / `prevention-prophylaxis` |
| **Clinical Domains** | infectiologie, prevention, sante-sexuelle |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MSSS Québec PrEP guide (2019) and 2025 PEP guide, CMAJ 2025 Canadian HIV PrEP/PEP guideline update, BC-CfE October 2025 PrEP guidance, CATIE resources, Health Canada PrEP product monographs, and OPQ Bill 67 standards. |

- **Summary (FR):** Démarche structurée pour évaluer l’admissibilité à la prophylaxie préexposition au VIH (PrEP), repérer toute exposition récente < 72 h exigeant plutôt une prophylaxie postexposition d’urgence (PPE) ou une primo-infection aiguë, prescrire les bilans biologiques préalables et encadrer le TDF/FTC, le TAF/FTC ou le cabotégravir sous le projet de loi 67.
- **Summary (EN):** Structured pathway to evaluate HIV pre-exposure prophylaxis (PrEP) eligibility, detect recent < 72 h exposures requiring urgent post-exposure prophylaxis (PEP) or acute HIV seroconversion, order baseline laboratory prerequisites, and manage TDF/FTC, TAF/FTC, or cabotegravir under Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence en cas d’agression sexuelle aiguë, de syndrome méningé ou de toxicité systémique grave. Pour toute exposition à haut risque datant de moins de 72 heures, orienter sans délai le jour même vers une urgence ou une clinique désignée pour amorcer une PPE.
- **Info-Santé (811):** Contacter Info-Santé 811 hors des heures d’ouverture pour localiser une clinique ou une urgence offrant rapidement l’évaluation de la PPE (< 72 h) ou du dépistage ITSS.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre des activités élargies du projet de loi 67, le pharmacien peut évaluer le risque d’acquisition du VIH, prescrire les analyses de laboratoire préalables obligatoires, amorcer et assurer le suivi de la PrEP chez l’adulte séronégatif admissible après vérification de résultats conformes.
- **Prérequis (`adult-hiv-negative-verified`):** Adulte (>= 18 ans) ayant un statut VIH négatif confirmé par test de 4e génération récent et aucune symptomatologie de primo-infection. *(réf: `cmaj-prep-pep-2025`)*
- **Prérequis (`baseline-renal-hbv-sti-labs`):** Bilan initial complet validé avant la remise : créatinine/DFGe, sérologies hépatite B (Ag HBs, Ac anti-HBs, Ac anti-HBc), VHA/VHC, ITSS (syphilis, chlamydia, gonorrhée), FSC/ALT et test de grossesse si pertinent. *(réf: `msss-prep-2019`)*
- **Exclusion légale (`hiv-positive-or-acute-seroconversion`):** Séropositivité au VIH ou symptômes compatibles avec une infection aiguë par le VIH dans les 12 dernières semaines (risque de résistance antirétrovirale). *(réf: `cmaj-prep-pep-2025`)*
- **Exclusion légale (`recent-exposure-under-72h`):** Exposition à haut risque dans les 72 dernières heures — la PPE d’urgence prime sur la PrEP, qui pourra être réévaluée ensuite. *(réf: `msss-ppe-2025`)*
- **Exclusion légale (`special-populations-requiring-md`):** Âge < 18 ans, hépatite B aiguë ou chronique connue (Ag HBs+), grossesse/allaitement ou ClCr < 60 mL/min pour le TDF/FTC (< 30 mL/min pour le TAF/FTC) nécessitant un suivi médical spécialisé. *(réf: `bccfe-prep-2025`)*

#### Red Flags (9)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `meningitic-or-assault-emergency` | `urgent-911` | Tableau méningé aigu, toxicité systémique grave ou agression sexuelle nécessitant soins d’urgence — appeler le 911 / urgence. | `msss-ppe-2025` |
| `urgent-pep-window-under-72h` | `refer-md-same-day` | Exposition à haut risque < 72 heures — NE PAS amorcer la PrEP; référer d’urgence le jour même pour une prophylaxie postexposition (PPE). | `msss-ppe-2025` |
| `suspected-acute-hiv-seroconversion` | `refer-md-same-day` | Symptômes de primo-infection au VIH — suspendre toute PrEP et obtenir rapidement un test VIH 4e gén. + ARN VIH plasmatique. | `cmaj-prep-pep-2025` |
| `known-hiv-positive` | `refer-md-same-day` | Statut VIH positif ou indéterminé — PrEP contre-indiquée; orienter vers une prise en charge antirétrovirale complète. | `cmaj-prep-pep-2025` |
| `under-18-specialist-review` | `refer-md-72h` | Âge < 18 ans — la PrEP peut être envisagée chez l’adolescent à risque, mais requiert un suivi médical spécialisé. | `opq-pl67` |
| `hbv-or-pregnancy-specialist` | `refer-md-72h` | Hépatite B active (risque de rebond hépatique à l’arrêt du ténofovir), grossesse ou allaitement — suivi médical collaboratif requis. | `bccfe-prep-2025` |
| `renal-impairment-tdf-contraindication` | `refer-md-72h` | ClCr < 60 mL/min — TDF/FTC contre-indiqué; évaluer TAF/FTC (si ClCr >= 30 et exposition anale) ou cabotégravir LA avec le médecin. | `bccfe-prep-2025` |
| `weight-under-35kg-exclusion` | `refer-md-72h` | Poids < 35 kg — en deçà du seuil pondéral homologué pour le TDF/FTC et le cabotégravir; évaluation médicale spécialisée requise. | `health-canada-dpd` |
| `ugt-inducer-or-chronic-nsaid-caution` | `pharmacist-caution` | Interaction majeure : les inducteurs puissants UGT1A1/UGT1A9 contre-indiquent le cabotégravir; les AINS chroniques ou à haute dose augmentent le risque de néphrotoxicité sous TDF/FTC (surveiller créatinine/DFGe). | `health-canada-dpd` |

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence médicale immédiate / 911 | Symptômes méningés sévères ou besoin de soins d’urgence suite à une agression sexuelle. | `msss-ppe-2025` |
| 20 | `refer-md-same-day` | Référence urgente le jour même (PPE < 72 h, primo-infection ou VIH+) | Une exposition < 72 h requiert une PPE immédiate, et toute primo-infection suspectée ou sérologie positive contre-indique l’amorce de PrEP. | `msss-ppe-2025` |
| 30 | `refer-specialist` | Orientation médicale spécialisée (< 18 ans, VHB+, grossesse ou ClCr < 60) | Ces populations peuvent être admissibles à la PrEP (TDF/FTC, TAF/FTC si ClCr 30–59 ou cabotégravir LA), mais exigent un encadrement médical spécialisé. | `bccfe-prep-2025` |
| 40 | `test-then-treat` | Prescrire et vérifier les bilans de base avant toute remise de PrEP | Un test VIH de 4e génération négatif récent, la créatinine/DFGe, les sérologies VHB/VHA/VHC et le dépistage ITSS sont obligatoires avant d’initier. | `msss-prep-2019` |
| 50 | `initiate-therapy` | Amorcer la PrEP (1 mois initial puis suivi trimestriel) | Bilans conformes et indication établie (ou demande éclairée selon CMAJ 2025); choisir TDF/FTC quotidien, schéma 2-1-1 (HARSAH/femmes trans, anal uniquement), TAF/FTC ou cabotégravir LA. | `cmaj-prep-pep-2025` |
| 90 | `observation-supportive` | Conseils de prévention (I=I, condoms, vaccination PIQ et dépistage ITSS) | Risque continu négligeable (ex. partenaire unique avec charge virale < 200 copies/mL maintenue >= 6 mois sous traitement optimal); maintenir dépistage ITSS et réduction des méfaits. | `catie-prep-2026` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Tenofovir disoproxil fumarate / Emtricitabine` | PO | 300 mg / 200 mg : 1 comprimé PO DIE | 1er mois (30 j) puis renouvellements aux 3 mois selon suivis | Prérequis poids >= 35 kg et ClCr >= 60 mL/min; délai de protection ~7 j (anal) et ~21 j (cervico-vaginal). Éviter les AINS chroniques/à haute dose (néphrotoxicité additive). Prise quotidienne préférée au 2-1-1 chez les femmes transgenres sous estradiol (CMAJ 2025). | `cmaj-prep-pep-2025` |
| `first-line` | adult | `Tenofovir disoproxil fumarate / Emtricitabine` | PO | Schéma 2-1-1 : 2 comprimés 2 à 24 h avant le rapport, puis 1 comprimé 24 h et 48 h après la dose d’attaque (poursuivre 1 co DIE ad 48 h après le dernier rapport) | À la demande (selon les épisodes d’exposition) | Poids >= 35 kg et ClCr >= 60 mL/min requis; validé pour expositions anales chez HARSAH/femmes trans (CMAJ 2025 préfère toutefois la prise quotidienne au 2-1-1 sous estradiol). NE PAS utiliser pour exposition vaginale ni en VHB chronique; éviter AINS chroniques/haute dose. | `cmaj-prep-pep-2025` |
| `second-line` | renal-adjusted | `Tenofovir alafenamide / Emtricitabine` | PO | 25 mg / 200 mg : 1 comprimé PO DIE (uniquement en prise quotidienne) | Continu avec suivi trimestriel | Utilisable dès ClCr >= 30 mL/min (poids >= 35 kg) ou en cas d’atteinte osseuse/rénale sous TDF; indiqué chez les HARSAH/femmes trans (exposition anale), non recommandé pour exposition vaginale. | `bccfe-prep-2025` |
| `second-line` | adult | `Cabotegravir` | IM | 600 mg/3 mL IM fessier à l’initiation (jour 1) et 1 mois plus tard (mois 2), puis tous les 2 mois (+/- 7 j). Amorce ou pont oral : 30 mg PO DIE (pont oral jusqu’à 2 mois si retard prévu) | Continu (test VIH avant chaque dose, incluant mois 2). Retard > 7 j à <= 1 mois : injecter dès que possible et reprendre q2m; > 1 mois : test VIH négatif + reprendre les 2 doses de charge. | Contre-indiqué avec inducteurs puissants UGT1A1/UGT1A9 (rifampine, carbamazépine, oxcarbazépine, phénytoïne, phénobarbital, millepertuis). Queue PK >= 12 mois à l’arrêt (risque de résistance VIH sans relai oral). Administration IM exige attestations OPQ (Décret 1340-2026 art. 10–11). | `health-canada-dpd` |

#### Follow-Up Plan (4)

- **7 jours après l’amorce:** Bonne tolérance initiale (nausées/céphalées transitoires du syndrome de démarrage) et compréhension de la prise. *Si non amélioré:* Soutenir la prise avec aliments ou au coucher; si intolérance persistante ou suspicion de primo-infection, réévaluer médicalement. *(réf: `msss-prep-2019`)*
- **1 mois (avant le 1er renouvellement oral):** Test VIH de 4e génération négatif, créatinine/DFGe stable et adhésion adéquate. *Si non amélioré:* Ne pas renouveler si VIH positif/douteux ou déclin rénal significatif; référer rapidement au médecin ou à la clinique ITSS. *(réf: `msss-prep-2019`)*
- **Mois 2 (1 mois après l’amorce — 2e injection de charge cabotégravir):** Test VIH de 4e génération négatif obligatoire (+/- ARN VIH si indiqué) avant l’administration de la 2e injection de charge de cabotégravir (fenêtre cible +/- 7 j). *Si non amélioré:* Suspendre l’injection si test VIH réactif, indéterminé ou manquant; si retard > 7 j à <= 1 mois injecter dès que possible et poursuivre q2m, si > 1 mois test VIH négatif + reprendre la charge. *(réf: `cmaj-prep-pep-2025`)*
- **Tous les 3 mois (PrEP orale) ou aux 2 mois (cabotégravir):** Test VIH de 4e génération négatif, DFGe/créatinine (PrEP orale), dépistage chlamydia/gonorrhée/syphilis, test de grossesse si pertinent et VHC/analyse d’urine annuels. *Si non amélioré:* Traiter toute ITSS détectée, évaluer TAF/FTC ou cabotégravir si baisse rénale, ou basculer vers PPE si rupture d’adhésion avec exposition < 72 h (ou pont oral cabotégravir 30 mg/j ad 2 mois). *(réf: `cmaj-prep-pep-2025`)*

#### Primary Citations (7)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `msss-prep-2019` | `MSSS` | `2019-01-01` | [La prophylaxie préexposition au virus de l’immunodéficience humaine : Guide pour les professionnels de la santé du Québec](https://publications.msss.gouv.qc.ca/msss/fichiers/2018/18-334-02W.pdf) |
| `msss-ppe-2025` | `MSSS` | `2025-02-10` | [Guide pour la prophylaxie et le suivi après une exposition au VIH, au VHB et au VHC](https://publications.msss.gouv.qc.ca/msss/fichiers/2024/24-338-01W.pdf) |
| `cmaj-prep-pep-2025` | `CMAJ / CTN+` | `2025-11-30` | [Canadian guideline on HIV pre- and postexposure prophylaxis: 2025 update](https://doi.org/10.1503/cmaj.250511-f) |
| `bccfe-prep-2025` | `BC-CfE` | `2025-10-09` | [Guidance for the Use of Pre-Exposure Prophylaxis (PrEP) for the Prevention of HIV Acquisition in British Columbia](https://bccfe.ca/wp-content/uploads/2020/06/prep_guidelines_09-oct-2025.pdf) |
| `catie-prep-2026` | `CATIE` | `2026-02-11` | [Lignes directrices canadiennes sur la PrEP au VIH, le dépistage, le traitement et les soins](https://www.catie.ca/fr/point-de-mire-sur-la-prevention/lignes-directrices-canadiennes-sur-la-prep-au-vih-le-depistage-le) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies PrEP (TDF/FTC, TAF/FTC, cabotégravir)](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Ordre des pharmaciens du Québec — Guide d’exercice : Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-prophylaxie-pre-exposition-vih

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-prophylaxie-pre-exposition-vih --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-sinusite-bacterienne-aigue"></a>
### 9. `pl67-sinusite-bacterienne-aigue` — Rhinosinusite bactérienne aiguë (PL 67)

*EN Title:* Acute Bacterial Rhinosinusitis (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-sinusite-bacterienne-aigue` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | infectiologie, orl, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS adult and pediatric rhinosinusitis optimal-use guides, INESSS 2025 penicillin allergy decision tool, CFP Canadian ABRS guidelines, Québec daycare infection guidance, and OPQ PL 67 framework. |

- **Summary (FR):** Démarche clinique structurée pour distinguer une rhinosinusite virale d’une atteinte bactérienne aiguë au moyen des critères PODS et temporels, dépister les complications orbitaires ou intracrâniennes, et encadrer l’antibiothérapie ou les soins de soutien selon le projet de loi 67.
- **Summary (EN):** Structured clinical workflow to separate viral rhinosinusitis from acute bacterial infection using PODS and temporal criteria, screen for orbital or intracranial complications, and guide targeted antibiotics or supportive care under Québec Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers les urgences en cas de trouble visuel, diplopie, limitation oculomotrice, œdème ou érythème périorbitaire, raideur cervicale, confusion, convulsions, céphalée frontale intense ou vomissements persistants.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture de la pharmacie lorsqu’aucun signe d’alarme critique n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le projet de loi 67 et les normes de l’OPQ, le pharmacien peut évaluer une rhinosinusite aiguë non compliquée chez le patient admissible et instaurer une antibiothérapie ciblée ou un traitement symptomatique en l’absence d’exclusion clinique.
- **Prérequis (`age-12-or-older`):** Patient âgé de 12 ans ou plus (les sinus frontaux et sphénoïdaux étant incomplètement développés avant cet âge, toute suspicion pédiatrique nécessite avis médical). *(réf: `inesss-rhinosinusite-enfant`)*
- **Prérequis (`acute-pods-criteria`):** Évolution aiguë (4 semaines ou moins) répondant aux critères bactériens : au moins 2 symptômes PODS avec persistance >= 10 jours, double aggravation après 5 à 7 jours ou début sévère >= 3 jours. *(réf: `cfp-abrs-2014`)*
- **Exclusion légale (`pediatric-under-12`):** Âge inférieur à 12 ans (orientation médicale obligatoire sous 6 ans et recommandée entre 6 et 11 ans en raison du développement sinusal incomplet). *(réf: `inesss-rhinosinusite-enfant`)*
- **Exclusion légale (`chronic-or-recurrent-sinusitis`):** Symptômes évoluant depuis plus de 4 semaines (rhinosinusite chronique) ou plus de 3 épisodes au cours des 12 derniers mois. *(réf: `inesss-rhinosinusite-adulte`)*
- **Exclusion légale (`anatomical-immune-dental-risk`):** Immunosuppression, chirurgie sinusale ou tamponnement nasal dans les 6 dernières semaines, foyer ou chirurgie dentaire récente, ou consommation intranasale de drogues. *(réf: `inesss-rhinosinusite-adulte`)*

#### Red Flags (9)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `orbital-cns-extension` | `urgent-911` | Signes d’extension orbitaire ou intracrânienne (œdème périorbitaire, trouble visuel, raideur cervicale, confusion) — urgence 911. | `inesss-rhinosinusite-adulte` |
| `intracranial-or-invasive-fungal` | `urgent-911` | Céphalée frontale/sphénoïdale sévère, vomissements persistants ou rhinorrhée nécrotique — urgence médicale immédiate. | `inesss-rhinosinusite-adulte` |
| `persistent-high-fever` | `refer-md-same-day` | Fièvre élevée (>= 39,0 °C) persistante depuis 3 jours ou plus — évaluation médicale le jour même. | `inesss-rhinosinusite-enfant` |
| `child-under-6-exclusion` | `refer-md-same-day` | Enfant de moins de 6 ans — prise en charge médicale requise. | `inesss-rhinosinusite-enfant` |
| `pediatric-developing-sinuses-6-11` | `refer-md-72h` | Enfant de 6 à 11 ans : développement sinusal incomplet — orienter vers un médecin pour confirmer l’indication thérapeutique. | `inesss-rhinosinusite-enfant` |
| `treatment-failure-72h` | `refer-md-same-day` | Absence d’amélioration ou aggravation après 72 h d’antibiothérapie — référence médicale requise pour traitement de 2e intention. | `inesss-rhinosinusite-adulte` |
| `medical-exclusion-context` | `refer-md-same-day` | Contexte excluant l’amorce autonome (immunosuppression, chirurgie ORL/dentaire récente, substance intranasale, récidives) — diriger vers un médecin. | `inesss-rhinosinusite-adulte` |
| `chronic-course-over-4w` | `refer-md-72h` | Symptômes persistant au-delà de 4 semaines (28 jours) — bilan médical pour rhinosinusite chronique. | `cfp-abrs-2014` |
| `pregnancy-lactation-selection-caution` | `pharmacist-caution` | Grossesse ou allaitement : privilégier l’amoxicilline (ou amoxicilline-clavulanate) si antibiothérapie requise; éviter doxycycline (contre-indiquée en grossesse), clarithromycine et décongestionnants; référer au médecin si allergie sévère aux pénicillines. | `inesss-rhinosinusite-adulte` |

#### Clinical Calculators (1)

- **`pods-abrs-score` — Score symptomatique PODS (Rhinosinusite aiguë)** (4 items, 2 risk bands) *(réf: `cfp-abrs-2014`)*

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence médicale immédiate / 911 | Signes évoquant une complication orbitaire, méningée, intracrânienne ou fongique invasive. | `inesss-rhinosinusite-adulte` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Enfant < 6 ans, fièvre élevée persistante >= 3 jours, échec thérapeutique à 72 h ou condition d’exclusion clinique. | `inesss-rhinosinusite-adulte` |
| 30 | `refer-md-72h` | Évaluation médicale dans les 72 heures | Enfant de 6 à 11 ans (développement sinusal incomplet) ou symptômes chroniques > 4 semaines nécessitant diagnostic médical. | `inesss-rhinosinusite-enfant` |
| 35 | `refer-md-72h` | Référence médicale rapide — grossesse/allaitement avec allergie sévère aux pénicillines | Critères bactériens réunis chez une personne enceinte/allaitante présentant une allergie sévère de type 1 aux pénicillines : la doxycycline est contre-indiquée et la clarithromycine est à éviter en grossesse, nécessitant une prise en charge médicale. | `inesss-pen-allergy` |
| 40 | `initiate-therapy` | Critères bactériens avec facteurs de résistance : amoxicilline-clavulanate de 1re intention | Au moins 2 critères PODS avec durée >= 10 jours, double aggravation ou gravité >= 3 jours et présence d’un facteur de résistance ou atteinte frontale : privilégier l’amoxicilline-clavulanate (ou option adaptée à l’allergie/fonction rénale). | `inesss-rhinosinusite-adulte` |
| 45 | `initiate-therapy` | Critères bactériens sans facteur de résistance : amoxicilline standard (ou observation 48–72 h si modéré) | Au moins 2 critères PODS accompagnés d’une persistance >= 10 jours, d’une double aggravation ou d’un retentissement sévère >= 3 jours sans facteur de résistance; prescrire l’amoxicilline 500 mg TID (ou option adaptée) et réserver l’observation 48–72 h aux cas modérés. | `inesss-rhinosinusite-adulte` |
| 90 | `observation-supportive` | Rhinosinusite virale probable — traitement de soutien sans antibiotique | La majorité des rhinosinusites aiguës sont virales et guérissent en 10 à 14 jours sans antibiotique; instaurer irrigation saline et soulagement symptomatique avec réévaluation si persistance. | `cfp-abrs-2014` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Amoxicillin` | PO | 500 mg PO TID | 5 jours | Option de 1re intention sans facteur de résistance ni atteinte frontale/sphénoïdale; compatible avec grossesse et allaitement. Insuffisance rénale (ClCr < 30 mL/min) : espacer à q12h (ClCr 10–30) ou q24h (ClCr < 10). | `inesss-rhinosinusite-adulte` |
| `first-line` | adult | `Amoxicillin / Clavulanic acid` | PO | 875/125 mg PO BID ou 500/125 mg PO TID | 7 jours | Indiqué si risque de résistance (antibiotique < 90 j, > 65 ans, tabac, garderie < 2 ans) ou atteinte frontale/sphénoïdale; acceptable en grossesse/allaitement. Si ClCr < 30 mL/min : comprimés 875/125 mg contre-indiqués; utiliser 500/125 mg BID (ClCr 10–30) ou DIE (ClCr < 10). | `inesss-rhinosinusite-adulte` |
| `first-line` | pediatric | `Amoxicillin` | PO | 90 mg/kg/jour PO divisé BID (ou amoxicilline-clavulanate 7:1 à 90 mg/kg/jour divisé BID si antibiotique < 30 jours) | 10 à 14 jours (au moins 5 jours sans symptôme) | Schéma pédiatrique de référence INESSS; chez les < 12 ans, la prise en charge requiert une validation médicale. Ajuster l’intervalle si ClCr < 30 mL/min et éviter les formulations 875/125 mg ou à forte teneur en clavulanate. | `inesss-rhinosinusite-enfant` |
| `allergy-non-type1` | adult | `Cefuroxime axetil` | PO | Céfuroxime axétil 250 mg PO BID x 7 jours ou céfixime 400 mg PO DIE x 10 jours | 7 à 10 jours | Vérifier la compatibilité de chaîne latérale selon INESSS 2025; compatible avec grossesse/allaitement. Insuffisance rénale : céfuroxime q24h si ClCr < 30 mL/min; réduire le céfixime si ClCr < 60 mL/min (ex. 300 mg DIE si ClCr 21–60 ou 200 mg DIE si <= 20). | `inesss-pen-allergy` |
| `allergy-type1` | adult | `Doxycycline` | PO | Doxycycline 100 mg PO BID x 10 jours (ou clarithromycine 500 mg BID / XL 1000 mg DIE x 7 jours) | 7 à 10 jours | Résistance pneumococcique notable aux macrolides/TMP-SMX; dépister CYP3A4/QTc avec clarithromycine. Doxycycline contre-indiquée en grossesse et allaitement prolongé; clarithromycine à éviter en grossesse (surtout 1er trim.) et réduire de 50 % si ClCr < 30 mL/min. | `inesss-pen-allergy` |
| `supportive` | all | `Sodium chloride 0.9% / Mometasone furoate` | Intranasal | Irrigation saline BID–QID; mométasone intranasale DIE–BID si terrain allergique; décongestionnant topique max 3 à 5 jours et analgésie PO PRN | Selon l’évolution (décongestionnant topique <= 5 jours) | Limiter les vaporisateurs décongestionnants à 3–5 jours (rhinite médicamenteuse). Éviter les décongestionnants oraux et topiques en grossesse, en hypertension non maîtrisée et chez l’enfant < 12 ans (contre-indiqués < 6 ans); privilégier l’irrigation saline. | `cfp-abrs-2014` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Diminution progressive de la douleur faciale, de la congestion et de la fièvre. *Si non amélioré:* Référer vers un médecin en cas d’aggravation ou de non-réponse à 72 h d’antibiothérapie pour considérer une 2e intention. *(réf: `inesss-rhinosinusite-adulte`)*
- **Jusqu’à 14 à 21 jours:** Résolution complète attendue pouvant s’étendre jusqu’à 3 semaines. *Si non amélioré:* Consultation médicale si symptômes persistants au-delà de 4 semaines ou apparition de tout signe d’alarme visuel ou neurologique. *(réf: `cfp-abrs-2014`)*

#### Primary Citations (6)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-rhinosinusite-adulte` | `INESSS` | `2016-11-01` | [Guide d’usage optimal — Rhinosinusite aiguë chez l’adulte](https://www.inesss.qc.ca/fileadmin/doc/CDM/UsageOptimal/Guides-serieI/Guide-Rhinosinusite-Adulte.pdf) |
| `inesss-rhinosinusite-enfant` | `INESSS` | `2017-09-01` | [Guide d’usage optimal — Rhinosinusite aiguë chez l’enfant](https://www.inesss.qc.ca/fileadmin/doc/CDM/UsageOptimal/Guides-serieI/Guide-Rhinosinusite-Enfant.pdf) |
| `inesss-pen-allergy` | `INESSS` | `2025-11-01` | [Allergie présumée aux pénicillines — Évaluer les risques et optimiser l’usage des bêta-lactamines](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Rapports/Medicaments/Outil_allergies_penicillines_vfinale.pdf) |
| `cfp-abrs-2014` | `Canadian Family Physician` | `2014-03-01` | [Canadian guidelines for acute bacterial rhinosinusitis (Kaplan A, Can Fam Physician 2014;60(3):227-234)](https://www.cfp.ca/content/cfp/60/3/227.full.pdf) |
| `qc-milieu-garde` | `Gouvernement du Québec` | `2019-01-01` | [Les infections en milieu de garde — Guide de prévention et contrôle](https://cdn-contenu.quebec.ca/cdn-contenu/adm/min/famille/publications-adm/Service_de_garde/sante-securite/affiche_infection_infection-milieu-garde.pdf) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-sinusite-bacterienne-aigue

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-sinusite-bacterienne-aigue --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl67-vaginose-bacterienne"></a>
### 10. `pl67-vaginose-bacterienne` — Vaginose bactérienne (PL 67)

*EN Title:* Bacterial Vaginosis (Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl67-vaginose-bacterienne` |
| **Framework / Category** | `PL67` / `minor-ailment-pl67` |
| **Clinical Domains** | infectiologie, sante-feminine, gynecologie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS 2025 national protocol on unusual vaginal discharge, CDC 2021 STI Treatment Guidelines for bacterial vaginosis, Health Canada product monographs, and OPQ Bill 67 practice framework. |

- **Summary (FR):** Évaluation structurée des pertes vaginales malodorantes afin de distinguer la vaginose bactérienne de la candidose vulvovaginale ou d’une ITSS, dépister les signes d’atteinte inflammatoire pelvienne et guider la prescription sécuritaire sous le projet de loi 67.
- **Summary (EN):** Structured assessment of malodorous vaginal discharge to differentiate bacterial vaginosis from vulvovaginal candidiasis or STIs, screen for pelvic inflammatory disease, and guide safe prescribing under Québec Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Diriger immédiatement vers les urgences ou composer le 911 en présence de douleur abdominale ou pelvienne aiguë intense, de fièvre élevée avec frissons, de malaise hémodynamique ou de suspicion de grossesse ectopique ou d’abcès pelvien.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture lorsque aucun signe de gravité pelvienne aiguë n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Selon les activités encadrées par le projet de loi 67 et l’OPQ, le pharmacien peut évaluer une vaginose bactérienne symptomatique non compliquée et amorcer un traitement antibactérien ciblé en l’absence de drapeau rouge ou de critère d’exclusion.
- **Prérequis (`symptomatic-adult-or-postpubertal-14-to-49`):** Patiente symptomatique âgée de 14 à 49 ans présentant des pertes homogènes malodorantes typiques sans facteur de complication. *(réf: `inesss-pertes-vaginales-2024`)*
- **Prérequis (`no-sti-or-pid-exclusion`):** Absence d’indice d’atteinte inflammatoire pelvienne, de grossesse, d’immunosuppression, de récidives fréquentes ou d’exposition ITSS non dépistée. *(réf: `cdc-bv-2021`)*
- **Exclusion légale (`age-under-14-or-50-plus`):** Âge < 14 ans ou >= 50 ans (période postménopausique exigeant d’écarter une autre pathologie gynécologique). *(réf: `opq-pl67`)*
- **Exclusion légale (`pregnancy-or-immunosuppression`):** Grossesse connue ou soupçonnée (risque obstétrical incluant travail prématuré) ou immunosuppression nécessitant un suivi médical. *(réf: `cdc-bv-2021`)*
- **Exclusion légale (`recurrent-or-post-gyn-risk`):** Trois épisodes ou plus en 12 mois, rechute sous 3 mois, échec d’un traitement récent ou geste intra-utérin/accouchement dans les 30 derniers jours. *(réf: `inesss-pertes-vaginales-2024`)*

#### Red Flags (13)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `acute-pelvic-or-systemic-emergency` | `urgent-911` | Douleur pelvienne intense ou signes infectieux systémiques graves — urgence médicale immédiate (911 / urgences). | `inesss-pertes-vaginales-2024` |
| `pid-abnormal-bleeding-or-lesions` | `refer-md-same-day` | Signes évocateurs d’atteinte inflammatoire pelvienne, de métrorragie ou d’ulcération génitale — examen clinique requis. | `inesss-pertes-vaginales-2024` |
| `pregnancy-obstetric-review` | `refer-md-same-day` | Grossesse — suivi obstétrical requis; selon l’INESSS, éviter le métronidazole oral au 1er trimestre et privilégier un traitement local si requis par le médecin. | `inesss-pertes-vaginales-2024` |
| `post-gyn-or-sti-exposure` | `refer-md-same-day` | Manipulation intra-utérine récente, partenaire symptomatique ou risque d’ITSS — examen pelvien et dépistage requis. | `inesss-pertes-vaginales-2024` |
| `age-under-14-exclusion` | `refer-md-same-day` | Âge inférieur à 14 ans — évaluation médicale requise. | `opq-pl67` |
| `age-50-plus-exclusion` | `refer-md-same-day` | Âge de 50 ans ou plus — exclure une atrophie ou autre cause gynécologique auprès d’un médecin. | `opq-pl67` |
| `immunocompromised-status-exclusion` | `refer-md-same-day` | Immunosuppression connue — évaluation médicale requise avant d’amorcer le traitement. | `cdc-bv-2021` |
| `recurrent-or-failed-bv` | `refer-md-same-day` | Récidives fréquentes (>= 3/an, rechute < 3 mois) ou échec récent — bilan diagnostique complet et schéma prolongé médical requis. | `cdc-bv-2021` |
| `nitroimidazole-allergy-select-clindamycin` | `pharmacist-caution` | Allergie vraie aux nitro-imidazolés — éviter le métronidazole (oral et gel) et sélectionner la clindamycine vaginale ou orale (si intolérance locale). | `cdc-bv-2021` |
| `alcohol-intake-guidance-nuance` | `pharmacist-caution` | Alcool prévu — les CDC 2021 ont retiré l’obligation d’abstinence, mais l’INESSS et les monographies canadiennes maintiennent la prudence (effet disulfirame); ne pas confondre avec une allergie. | `cdc-bv-2021` |
| `severe-hepatic-or-renal-caution` | `pharmacist-caution` | Atteinte hépatique sévère (Child-Pugh C) : réduire le métronidazole oral d’environ 50 % (ex. 500 mg DIE) ou privilégier la voie vaginale; surveiller l’accumulation en insuffisance rénale sévère/anurie. | `health-canada-dpd` |
| `lactation-regimen-caution` | `pharmacist-caution` | Allaitement — le gel vaginal de métronidazole 0,75 % (passage minime) est souvent privilégié; le métronidazole oral reste compatible (surveiller selles molles/muguet chez le nourrisson). | `inesss-pertes-vaginales-2024` |
| `latex-barrier-clindamycin-warning` | `pharmacist-caution` | Usage de condoms en latex ou diaphragme — éviter la crème vaginale de clindamycine à base huileuse (fragilise le latex >= 5 j post-traitement) et préférer le métronidazole oral ou gel aqueux. | `cdc-bv-2021` |

#### Decision Tree Outcomes (5)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence médicale immédiate / 911 | Symptômes pelviens sévères ou fièvre élevée évoquant une infection pelvienne compliquée ou une urgence chirurgicale. | `inesss-pertes-vaginales-2024` |
| 20 | `refer-md-same-day` | Orientation médicale prioritaire (exclusion clinique ou risque ITSS/AIP) | Présence de grossesse, âge hors 14–49 ans, immunosuppression, récidive fréquente, saignement anormal, lésion ou exposition ITSS/geste gynécologique. | `inesss-pertes-vaginales-2024` |
| 30 | `refer-md-72h` | Évaluation différentielle (candidose, trichomonase ou infection urinaire) | Signes évocateurs d’une vaginite à levures, d’une trichomonase ou d’une infection urinaire (y compris tableau mixte); nécessite un examen et prélèvement médical. | `cdc-bv-2021` |
| 40 | `initiate-therapy` | Amorcer le traitement ciblé de la vaginose bactérienne | Présentation clinique typique sans diagnostic différentiel ni exclusion; choisir métronidazole oral/gel ou clindamycine vaginale selon l’allaitement, les allergies et la contraception. | `inesss-pertes-vaginales-2024` |
| 90 | `observation-supportive` | Confirmation diagnostique clinique avant antibiothérapie | Pertes atypiques ou absence de critères cliniques clairs; éviter un traitement empirique inutile et orienter vers un examen avec pH vaginal, test KOH et dépistage ITSS. | `cdc-bv-2021` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Metronidazole` | PO | 500 mg PO BID | 7 jours | Prendre avec aliments si inconfort gastrique. CDC 2021 : abstinence alcool non requise, mais monographies canadiennes/INESSS notent prudence disulfirame (ne pas confondre avec allergie). Child-Pugh C : réduire la dose de ~50 %; prudence si ClCr sévère/anurie. Compatible latex. | `cdc-bv-2021` |
| `first-line` | adult | `Metronidazole` | Intravaginal gel | Gel vaginal 0,75 % : 1 applicateur (5 g) intravaginal DIE au coucher | 5 jours | Formule aqueuse compatible avec le latex; passage systémique minime (souvent privilégiée durant l’allaitement, pour éviter les effets GI ou en insuffisance hépatique/rénale sévère). | `inesss-pertes-vaginales-2024` |
| `first-line` | adult | `Clindamycin` | Intravaginal cream | Crème vaginale 2 % : 1 applicateur (5 g) intravaginal DIE au coucher | 7 jours | Base huileuse fragilisant les condoms en latex et diaphragmes pendant le traitement et au moins 5 jours après l’arrêt; utile si intolérance aux nitro-imidazolés. | `cdc-bv-2021` |
| `second-line` | adult | `Clindamycin` | PO | 300 mg PO BID | 7 jours | Option de rechange systémique si métronidazole et voies vaginales inappropriés; surveiller l’apparition de diarrhée associée à C. difficile. | `cdc-bv-2021` |
| `special-population` | lactation | `Metronidazole` | Intravaginal gel | Gel vaginal 0,75 % DIE x 5 j (absorption faible; métronidazole 500 mg PO BID x 7 j aussi compatible) | 5 à 7 jours | Surveiller les selles molles ou la candidose buccale chez le nourrisson allaité si la voie orale est choisie. | `inesss-pertes-vaginales-2024` |
| `special-population` | pregnancy | `Metronidazole` | PO | Prise en charge médicale en grossesse (INESSS : éviter le métronidazole oral au 1er trimestre; voie vaginale ou clindamycine selon avis obstétrical) | 7 jours (selon prescription médicale) | Le traitement de la vaginose symptomatique en grossesse réduit le risque obstétrical, mais exige une évaluation médicale/IPS et d’éviter le métronidazole oral au 1er trimestre. | `inesss-pertes-vaginales-2024` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Atténuation de l’odeur et des pertes vaginales, sans apparition de douleur pelvienne ni de fièvre. *Si non amélioré:* Référer vers un médecin ou une IPS si aggravation, fièvre, douleur pelvienne ou absence d’amélioration. *(réf: `inesss-pertes-vaginales-2024`)*
- **Fin du traitement (jour 7) et suivi ITSS:** Résolution complète des symptômes et confirmation du dépistage ITSS/VIH; noter qu’une candidose secondaire peut survenir après antibiothérapie. *Si non amélioré:* Orienter vers un examen gynécologique avec prélèvement (pH > 4,5, cellules cibles, test aux amines et TAAN ITSS) et discuter des options en cas de récidives. *(réf: `cdc-bv-2021`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-pertes-vaginales-2024` | `INESSS` | `2025-01-01` | [Protocole médical national — Pertes vaginales inhabituelles : mesures diagnostiques et traitement pharmacologique](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Ordonnances_collectives/Vaginite/INESSS_Protocole_medical_national_pertes-vaginales-inhabituelles_Final.pdf) |
| `cdc-bv-2021` | `CDC` | `2021-07-23` | [Sexually Transmitted Infections Treatment Guidelines — Bacterial Vaginosis](https://www.cdc.gov/std/treatment-guidelines/bv.htm) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies canadiennes](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Ordre des pharmaciens du Québec — Guide d’exercice : Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl67-vaginose-bacterienne

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl67-vaginose-bacterienne --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---
