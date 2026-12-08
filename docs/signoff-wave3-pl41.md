# Pharmacist Clinical Sign-Off Packet — Wave 3B — Legacy `PL 41` Reconciled to 2026 `PL 67` (27 Conditions)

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

## Review Index (27 Conditions)

| Signed | Protocol ID | Condition (FR) | Framework | Questions | Red Flags | Calculators | Nodes | Regimens | Citations | Status |
| :---: |---|---|---|---:|---:|---:|---:|---:|---:|---|
| [ ] | [`pl41-acne-mineure`](#protocol-pl41-acne-mineure) | Acné vulgaire mineure (comédonienne ou mixte légère sans nodule ni kyste) — PL 41 -> PL 67 | `PL41` | 11 | 13 | 1 | 5 | 7 | 3 | `community-proposed` |
| [ ] | [`pl41-aphtes-buccaux`](#protocol-pl41-aphtes-buccaux) | Aphtes buccaux (stomatite aphteuse mineure) — PL 41 / PL 67 | `PL41` | 10 | 10 | 1 | 6 | 4 | 3 | `community-proposed` |
| [ ] | [`pl41-candidose-cutanee`](#protocol-pl41-candidose-cutanee) | Candidose cutanée / intertrigo à Candida (PL 41 / PL 67) | `PL41` | 11 | 10 | 1 | 6 | 6 | 3 | `community-proposed` |
| [ ] | [`pl41-candidose-orale`](#protocol-pl41-candidose-orale) | Candidose oropharyngée (adulte, inhalateur CSI et prothèse dentaire) — PL 41 / PL 67 | `PL41` | 11 | 9 | 1 | 10 | 4 | 4 | `community-proposed` |
| [ ] | [`pl41-cessation-tabagique`](#protocol-pl41-cessation-tabagique) | Cessation tabagique — Évaluation et pharmacothérapie (PL 41 / PL 67) | `PL41` | 11 | 8 | 1 | 8 | 5 | 4 | `community-proposed` |
| [ ] | [`pl41-conjonctivite-allergique`](#protocol-pl41-conjonctivite-allergique) | Conjonctivite allergique (PL 41 / PL 67) | `PL41` | 8 | 7 | 0 | 5 | 5 | 4 | `community-proposed` |
| [ ] | [`pl41-contraception-hormonale`](#protocol-pl41-contraception-hormonale) | Contraception hormonale et transition post-COU (PL 41 / PL 67) | `PL41` | 9 | 11 | 0 | 11 | 4 | 4 | `community-proposed` |
| [ ] | [`pl41-contraception-orale-urgence`](#protocol-pl41-contraception-orale-urgence) | Contraception orale d’urgence (PL 41 / PL 67) | `PL41` | 9 | 8 | 0 | 9 | 4 | 4 | `community-proposed` |
| [ ] | [`pl41-dermatite-atopique`](#protocol-pl41-dermatite-atopique) | Dermatite atopique / eczéma léger à modéré (PL 41 / PL 67) | `PL41` | 9 | 6 | 1 | 8 | 5 | 3 | `community-proposed` |
| [ ] | [`pl41-dermatite-contact`](#protocol-pl41-dermatite-contact) | Dermatite de contact allergique ou irritative (PL 41 / PL 67) | `PL41` | 10 | 10 | 1 | 7 | 5 | 3 | `community-proposed` |
| [ ] | [`pl41-diarrhee-voyageur`](#protocol-pl41-diarrhee-voyageur) | Diarrhée du voyageur — Prévoyage et prise en charge (PL 41 / PL 67) | `PL41` | 12 | 7 | 1 | 9 | 6 | 3 | `community-proposed` |
| [ ] | [`pl41-dysmenorrhee-primaire`](#protocol-pl41-dysmenorrhee-primaire) | Dysménorrhée primaire (PL 41 / PL 67) | `PL41` | 9 | 10 | 0 | 7 | 4 | 4 | `community-proposed` |
| [ ] | [`pl41-dyspepsie-reflux`](#protocol-pl41-dyspepsie-reflux) | Dyspepsie et reflux gastro-œsophagien (RGO) — PL 41 / PL 67 | `PL41` | 11 | 10 | 1 | 10 | 5 | 3 | `community-proposed` |
| [ ] | [`pl41-erytheme-fessier`](#protocol-pl41-erytheme-fessier) | Érythème fessier du nourrisson et candidose du siège (PL 41 / PL 67) | `PL41` | 10 | 6 | 0 | 6 | 5 | 4 | `community-proposed` |
| [ ] | [`pl41-hemorroides`](#protocol-pl41-hemorroides) | Hémorroïdes symptomatiques (PL 41 / PL 67) | `PL41` | 11 | 10 | 0 | 7 | 6 | 3 | `community-proposed` |
| [ ] | [`pl41-herpes-labial`](#protocol-pl41-herpes-labial) | Herpès labial récidivant — feu sauvage (PL 41 / PL 67) | `PL41` | 11 | 8 | 0 | 8 | 7 | 3 | `community-proposed` |
| [ ] | [`pl41-infection-urinaire-femme`](#protocol-pl41-infection-urinaire-femme) | Infection urinaire non compliquée chez la femme (PL 41 / PL 67) | `PL41` | 12 | 10 | 0 | 10 | 4 | 4 | `community-proposed` |
| [ ] | [`pl41-mal-aigu-montagnes`](#protocol-pl41-mal-aigu-montagnes) | Prophylaxie du mal aigu des montagnes (PL 41 / PL 67) | `PL41` | 14 | 8 | 1 | 7 | 5 | 4 | `community-proposed` |
| [ ] | [`pl41-muguet-pediatrique`](#protocol-pl41-muguet-pediatrique) | Muguet buccal pédiatrique (nourrisson et duo mère-enfant) — PL 41 / PL 67 | `PL41` | 9 | 6 | 1 | 6 | 4 | 4 | `community-proposed` |
| [ ] | [`pl41-nausees-vomissements-grossesse`](#protocol-pl41-nausees-vomissements-grossesse) | Nausées et vomissements de la grossesse (NVP) (PL 41 / PL 67) | `PL41` | 12 | 9 | 1 | 7 | 8 | 5 | `community-proposed` |
| [ ] | [`pl41-pediculose`](#protocol-pl41-pediculose) | Pédiculose du cuir chevelu — poux de tête (PL 41 / PL 67) | `PL41` | 8 | 5 | 0 | 7 | 5 | 5 | `community-proposed` |
| [ ] | [`pl41-prophylaxie-antibiotique-valve`](#protocol-pl41-prophylaxie-antibiotique-valve) | Prophylaxie antibiotique de l’endocardite infectieuse (PL 41 / PL 67) | `PL41` | 9 | 7 | 1 | 8 | 6 | 4 | `community-proposed` |
| [ ] | [`pl41-prophylaxie-cytoprotectrice-ains`](#protocol-pl41-prophylaxie-cytoprotectrice-ains) | Prophylaxie cytoprotectrice chez les patients à risque sous AINS (PL 41 / PL 67) | `PL41` | 13 | 7 | 1 | 7 | 4 | 4 | `community-proposed` |
| [ ] | [`pl41-prophylaxie-paludisme`](#protocol-pl41-prophylaxie-paludisme) | Prophylaxie du paludisme (malaria) (PL 41 / PL 67) | `PL41` | 9 | 7 | 1 | 8 | 5 | 4 | `community-proposed` |
| [ ] | [`pl41-rhinite-allergique`](#protocol-pl41-rhinite-allergique) | Rhinite allergique saisonnière ou apériodique (PL 41 / PL 67) | `PL41` | 10 | 8 | 1 | 5 | 5 | 3 | `community-proposed` |
| [ ] | [`pl41-supplementation-vitaminique-perinatalite`](#protocol-pl41-supplementation-vitaminique-perinatalite) | Supplémentation vitaminique en périnatalité et prévention des ATN (PL 41 / PL 67) | `PL41` | 11 | 4 | 1 | 8 | 3 | 3 | `community-proposed` |
| [ ] | [`pl41-vaginite-levure`](#protocol-pl41-vaginite-levure) | Candidose vulvovaginale — vaginite à levures (PL 41 / PL 67) | `PL41` | 10 | 9 | 0 | 7 | 5 | 4 | `community-proposed` |

---

## Detailed Clinical Review Worksheets

<a id="protocol-pl41-acne-mineure"></a>
### 1. `pl41-acne-mineure` — Acné vulgaire mineure (comédonienne ou mixte légère sans nodule ni kyste) — PL 41 -> PL 67

*EN Title:* Mild Acne Vulgaris (Comedonal or Mild Mixed Without Nodules or Cysts) — Bill 41 -> Bill 67

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-acne-mineure` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, medecine-generale, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CMAJ 2016 Canadian clinical practice guideline for acne management (Asai et al.), Health Canada Drug Product Database monographs and isotretinoin risk-management guidance, and OPQ Bill 67 practice framework. |

- **Summary (FR):** Algorithme de triage et de prise en charge topique de l’acné comédonienne ou mixte légère sans nodule, kyste ni cicatrice (transition PL 41 -> PL 67 / Décret 1340-2026), intégrant le dépistage prépubertaire (< 8 ans), la compatibilité BPO/rétinoïdes/dapsone, l’épargne antibiotique et le Programme de prévention de la grossesse pour l’isotrétinoïne.
- **Summary (EN):** Triage and topical care pathway for mild comedonal or mild mixed acne without nodules, cysts, or scarring (Bill 41 -> Bill 67 / Decree 1340-2026), covering prepubertal (< 8 yr) endocrine screening, BPO/retinoid/dapsone compatibility, antibiotic stewardship, pregnancy retinoid avoidance, and isotretinoin PPP referral.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en cas d’anaphylaxie médicamenteuse (angio-œdème, urticaire généralisée, dyspnée) ou d’acné fulminans fébrile avec ulcérations nécrotiques et arthralgies sévères.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en présence d’irritation cutanée intense ou de poussée douloureuse sans signe d’alarme systémique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** À compter du 2026-12-09 (Décret 1340-2026, PL 67), le pharmacien évalue et prescrit de façon autonome pour l’acné mineure sans exiger le diagnostic ni l’ordonnance <= 5 ans de l’ancien règlement PL 41 (2018), toujours applicables en transition avant le 2026-12-09; l’acné mineure est une exception nommée à la Règle 30.
- **Prérequis (`mild-comedonal-without-nodules`):** Présentation limitée aux comédons ouverts/fermés et papules superficielles légères, sans nodule profond, kyste ni cicatrice. *(réf: `cmaj-acne-2016`)*
- **Prérequis (`pl67-autonomous-scope-and-age`):** Admissibilité autonome dès le 2026-12-09 sans ordonnance antérieure <= 5 ans (transition <= 5 ans avant le 2026-12-09); respecter l’âge minimal >= 12 ans des monographies canadiennes et exclure < 8 ans. *(réf: `opq-pl67`)*
- **Exclusion légale (`nodulocystic-or-scarring-acne`):** Acné modérée à sévère, nodulokystique (nodules > 5 mm), cicatricielle, conglobata ou réfractaire — référence médicale ou dermatologique requise. *(réf: `cmaj-acne-2016`)*
- **Exclusion légale (`prepubertal-under-8yr-endocrine`):** Acné prépubertaire (< 8 ans) nécessitant un bilan endocrinien (puberté précoce, hyperplasie surrénalienne); entre 8 et 11 ans, les topiques sur ordonnance sont hors monographie (< 12 ans). *(réf: `health-canada-dpd`)*
- **Exclusion légale (`isotretinoin-or-pregnancy-retinoid`):** Grossesse ou projet de grossesse (contre-indication des rétinoïdes topiques/tazarotène) ou prise/indication d’isotrétinoïne orale encadrée par un programme de prévention. *(réf: `health-canada-dpd`)*

#### Red Flags (13)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `anaphylaxis-or-acne-fulminans` | `urgent-911` | Signes d’anaphylaxie ou d’acné fulminans systémique — composer le 911 / urgence immédiate. | `cmaj-acne-2016` |
| `prepubertal-acne-under-8` | `refer-md-72h` | Acné prépubertaire chez un enfant < 8 ans — référence médicale/endocrinienne requise (puberté précoce, hyperplasie surrénalienne). | `cmaj-acne-2016` |
| `pediatric-8-to-11-monograph-caution` | `pharmacist-caution` | Enfant < 12 ans : les monographies canadiennes des rétinoïdes topiques et de clindamycine/BPO ciblent les >= 12 ans; privilégier BPO 2,5 % doux ou avis médical. | `health-canada-dpd` |
| `multiple-acne-topical-allergy` | `refer-md-72h` | Allergies multiples aux agents topiques de 1re ligne — orientation médicale/dermatologique requise. | `health-canada-dpd` |
| `single-acne-topical-allergy-caution` | `pharmacist-caution` | Allergie topique documentée (BPO, rétinoïde ou clindamycine) : éviter formellement l’agent en cause et choisir une alternative sécuritaire. | `health-canada-dpd` |
| `nodulocystic-or-scarring-referral` | `refer-md-72h` | Acné nodulokystique, cicatricielle ou à pustules profondes — référence médicale/dermatologique rapide pour prévenir les cicatrices permanentes. | `cmaj-acne-2016` |
| `isotretinoin-ppp-oversight` | `refer-md-72h` | Isotrétinoïne orale : exigence stricte du Programme de prévention de la grossesse (2 tests négatifs initiaux, 2 contraceptions efficaces, suivi mensuel, aucun don de sang) — gestion médicale. | `health-canada-dpd` |
| `hyperandrogenism-or-secondary` | `refer-md-72h` | Suspicion de SOPK/hyperandrogénie ou d’acné médicamenteuse — évaluation médicale indiquée. | `cmaj-acne-2016` |
| `refractory-12-weeks` | `refer-md-72h` | Absence de réponse après 8 à 12 semaines d’observance adéquate — référence médicale pour escalade thérapeutique. | `cmaj-acne-2016` |
| `pregnancy-retinoid-contraindication` | `pharmacist-caution` | Grossesse ou projet de grossesse : tous les rétinoïdes topiques (trétinoïne, adapalène, tazarotène) sont contre-indiqués ou évités; privilégier acide azélaïque ou BPO <= 5 %. | `health-canada-dpd` |
| `bpo-tretinoin-oxidation` | `pharmacist-caution` | Le BPO oxyde la trétinoïne classique (non microsphère) et réduit son efficacité : appliquer le BPO le matin et la trétinoïne au coucher, ou choisir adapalène / trétinoïne en microsphères. | `cmaj-acne-2016` |
| `bpo-dapsone-staining` | `pharmacist-caution` | L’application simultanée de BPO et de dapsone topique colore temporairement la peau/les poils en jaune-orangé : nettoyer la peau et espacer matin/soir. | `health-canada-dpd` |
| `avoid-antibiotic-monotherapy` | `pharmacist-caution` | Éviter toute monothérapie d’antibiotique topique (risque de résistance de Cutibacterium acnes) : toujours associer au BPO et cesser l’antibiotique une fois l’inflammation résolue. | `cmaj-acne-2016` |

#### Clinical Calculators (1)

- **`acne-severity-triage` — Indice de gravité et d’admissibilité en pharmacie** (6 items, 2 risk bands) *(réf: `cmaj-acne-2016`)*

#### Decision Tree Outcomes (5)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 | Suspicion de réaction allergique grave ou d’acné fulminans fébrile. | `cmaj-acne-2016` |
| 20 | `refer-md-72h` | Référence médicale ou dermatologique / endocrinienne | Acné prépubertaire (< 8 ans), nodules/kystes/cicatrices, atteinte inflammatoire modérée à sévère, allergies multiples, suspicion hormonale, isotrétinoïne ou échec à 8–12 sem. | `cmaj-acne-2016` |
| 30 | `initiate-therapy` | Amorcer un traitement topique anti-acnéique ciblé (PL 67 >= 12 ans) | Acné comédonienne ou mixte légère sans nodule (>= 12 ans) : dès le 2026-12-09 (Décret 1340-2026), l’exigence d’ordonnance <= 5 ans est levée (avant le 2026-12-09, limiter au BPO MVL Règle 30 sans ordonnance <= 5 ans). | `cmaj-acne-2016` |
| 40 | `observation-supportive` | BPO <= 5 % MVL (Règle 30), soins doux et évaluation médicale (8–11 ans ou transition) | Entre 8 et 11 ans (< 12 ans des monographies Rx) ou en transition sans ordonnance <= 5 ans avant le 2026-12-09, privilégier le BPO 2,5–5 % MVL (exception Règle 30) et un avis médical au besoin. | `opq-pl67` |
| 90 | `observation-supportive` | Soins cutanés non comédogènes et réévaluation à 8–12 semaines | Privilégier le nettoyage doux, l’hydratation sans huile et le suivi clinique structuré. | `cmaj-acne-2016` |

#### Therapeutic Regimens (7)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Benzoyl peroxide` | Topical gel, wash, or lotion | Peroxyde de benzoyle 2,5 % à 5 % DIE (matin) ou BID en couche mince sur toute la zone atteinte | 8 à 12 semaines puis maintien au besoin | Limiter à <= 5 % (efficacité égale à 10 % avec moins d’irritation). Décolore textiles et cheveux. Compatible avec adapalène/trétinoïne microsphères; espacer de la trétinoïne classique (oxydation) et de la dapsone (teinte jaune-orangé). | `cmaj-acne-2016` |
| `first-line` | all | `Adapalene / Tretinoin microsphere` | Topical gel or cream | Adapalène 0,1 % gel/crème ou trétinoïne en microsphères 0,04–0,1 % gel DIE au coucher (1 soir sur 2 les 2 premières semaines si peau sensible) | 8 à 12 semaines (poursuite en maintien) | Monographies canadiennes : >= 12 ans (innocuité < 12 ans non établie). Contre-indiqué en grossesse ou projet de grossesse. L’adapalène et la trétinoïne en microsphères résistent à l’oxydation par le BPO et sont photostables. | `cmaj-acne-2016` |
| `first-line` | all | `Adapalene / Benzoyl peroxide` | Topical gel | Adapalène 0,1 % + peroxyde de benzoyle 2,5 % gel en mince couche DIE au coucher sur peau sèche | 8 à 12 semaines | Monographies canadiennes : >= 12 ans (non indiqué < 12 ans). Association fixe stable de 1re intention contre comédons et papules légères. Contre-indiquée en grossesse; hydrater pour limiter la xérodermie. | `cmaj-acne-2016` |
| `second-line` | all | `Clindamycin / Benzoyl peroxide` | Topical gel | Clindamycine 1 % + peroxyde de benzoyle 5 % gel DIE si papulopustules légères associées | Maximum 8 à 12 semaines puis relai sans antibiotique | Monographies canadiennes : >= 12 ans (innocuité < 12 ans non établie). Ne jamais prescrire clindamycine ou érythromycine topique en monothérapie ni avec un antibiotique oral (résistance). Cesser dès amélioration. | `cmaj-acne-2016` |
| `special-population` | pregnancy | `Azelaic acid / Benzoyl peroxide` | Topical gel | Acide azélaïque 15 % gel BID ou peroxyde de benzoyle 2,5–5 % DIE-BID sur surfaces limitées | 8 à 12 semaines selon tolérance | Options privilégiées durant la grossesse (rétinoïdes/tazarotène proscrits) et chez les >= 12 ans selon l’usage clinique (monographies acné >= 12 ans; acide azélaïque non étudié < 12 ans). Éviter l’acide salicylique étendu. | `health-canada-dpd` |
| `special-population` | all | `Isotretinoin` | PO | Référence médicale/dermatologique pour acné nodulokystique ou cicatricielle (schéma spécialisé) | 16 à 24 semaines (suivi mensuel médical) | Tératogène majeur : Programme de prévention de la grossesse obligatoire au Canada (2 tests négatifs avant, contraception double efficace 1 mois avant/pendant/1 mois après, test mensuel, aucun don de sang). | `health-canada-dpd` |
| `supportive` | all | `Salicylic acid` | Topical cleanser or leave-on | Nettoyant à l’acide salicylique 0,5–2 % DIE si intolérance au BPO et aux rétinoïdes | 8 à 12 semaines | Efficacité moindre que les rétinoïdes/BPO; éviter chez les < 2 ans et limiter la surface chez l’enfant (risque de salicylisme). | `cmaj-acne-2016` |

#### Follow-Up Plan (2)

- **1 à 2 semaines:** Évaluation précoce de la tolérance cutanée (érythème, desquamation, brûlure) et rappel d’une possible poussée transitoire initiale. *Si non amélioré:* Espacer à 1 soir sur 2, utiliser une crème hydratante non comédogène ou passer à une formule crème/aqueuse moins irritante. *(réf: `cmaj-acne-2016`)*
- **8 à 12 semaines:** Réduction attendue des comédons et papules superficielles après un cycle complet de renouvellement folliculaire de 8 à 12 semaines. *Si non amélioré:* Vérifier l’observance et l’application sur toute la zone (pas seulement ponctuelle); référer vers un médecin/dermatologue en cas d’échec ou d’apparition de nodules/cicatrices. *(réf: `cmaj-acne-2016`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cmaj-acne-2016` | `CMAJ` | `2016-02-02` | [Management of acne: Canadian clinical practice guideline (Asai Y et al., CMAJ 2016;188(2):118-126)](https://www.cmaj.ca/content/188/2/118) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Rétinoïdes, peroxyde de benzoyle et prévention de la grossesse sous isotrétinoïne](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-acne-mineure

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-acne-mineure --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-aphtes-buccaux"></a>
### 2. `pl41-aphtes-buccaux` — Aphtes buccaux (stomatite aphteuse mineure) — PL 41 / PL 67

*EN Title:* Oral Aphthous Ulcers (Minor Canker Sores) — Bill 41 / Bill 67

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-aphtes-buccaux` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | stomatologie, orl, soins-primaires |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MedSask minor ailment guidelines for canker sores, Health Canada Drug Product Database (DPD) Canadian monographs and topical anesthetic safety advisories, and OPQ Bill 67 / Bill 41 professional practice framework. |

- **Summary (FR):** Évaluation clinique des ulcérations buccales bénignes (aphtes mineurs < 1 cm) afin d’exclure tout ulcère persistant > 14 jours (carcinome épidermoïde), les formes majeures/herpétiformes ou les maladies systémiques (Behçet, MII), et d’encadrer les soins topiques sécuritaires (triamcinolone, benzydamine, prudence stricte avec la lidocaïne visqueuse) selon la transition PL 41 vers PL 67.
- **Summary (EN):** Clinical assessment of benign minor oral aphthous ulcers (< 1 cm) to rule out non-healing lesions > 14 days (oral squamous cell carcinoma), major/herpetiform variants, and systemic disease (Behçet, IBD), while guiding safe topical therapy (triamcinolone paste, benzydamine rinse, cautious viscous lidocaine) under Québec Bill 41 / Bill 67 alignment.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou orienter vers l’urgence en cas d’œdème des voies aériennes, stridor, incapacité d’avaler la salive/liquides, décollement muqueux étendu (type Stevens-Johnson) ou signes de méthémoglobinémie/toxicité après anesthésique topique (cyanose, dyspnée, convulsions).
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture lorsque aucun signe d’urgence aiguë n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Initiée sous le cadre PL 41/PL 31 et harmonisée avec le PL 67 et les guides de l’OPQ, l’évaluation des aphtes buccaux bénins permet au pharmacien de prescrire un corticostéroïde topique en pâte dentaire ou un traitement symptomatique adapté après exclusion des ulcères atypiques ou systémiques.
- **Prérequis (`minor-aphthous-phenotype`):** Ulcère rond ou ovale peu profond (< 1 cm) sur muqueuse non kératinisée (lèvre, joue, plancher buccal), base gris-jaunâtre avec halo érythémateux, évoluant depuis 14 jours ou moins. *(réf: `medsask-minor-ailments`)*
- **Prérequis (`absence-systemic-or-infectious-cause`):** Absence d’ulcération herpétique active, de candidose buccale non traitée, d’atteinte systémique ou de présentation néoplasique suspecte. *(réf: `opq-pl67`)*
- **Exclusion légale (`non-healing-ulcer-over-14d`):** Ulcère persistant depuis plus de 14 jours, bordure indurée/surélevée ou lésion indolore chronique (exclure un carcinome épidermoïde buccal par évaluation médicale/dentaire). *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`major-or-herpetiform-ulcers`):** Aphte majeur (>= 1 cm), profond avec potentiel cicatriciel ou forme herpétiforme regroupant de multiples micro-ulcérations confluentes. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`systemic-behcet-ibd-immune`):** Symptômes systémiques associés : fièvre, perte de poids, ulcères génitaux ou uvéite (maladie de Behçet), diarrhée chronique (MII/cœliaque), carence martiale/B12 ou déficit immunitaire. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`pediatric-under-2-lidocaine-exclusion`):** Enfant âgé de moins de 2 ans : évaluation médicale requise et contre-indication formelle à la lidocaïne visqueuse (risque de méthémoglobinémie, convulsions et aspiration). *(réf: `health-canada-dpd`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `airway-or-sjs-emergency` | `urgent-911` | Obstruction respiratoire, dysphagie totale ou décollement muqueux sévère (SJS) — urgence médicale immédiate / 911. | `health-canada-dpd` |
| `non-healing-ulcer-gt-14d` | `refer-md-same-day` | Ulcère buccal persistant > 14 jours — référence médicale/dentaire obligatoire pour exclure un carcinome épidermoïde. | `medsask-minor-ailments` |
| `major-indurated-or-herpetiform` | `refer-md-same-day` | Aphte majeur (>= 1 cm), forme herpétiforme étendue ou bordure indurée — évaluation médicale ou dentaire requise. | `medsask-minor-ailments` |
| `systemic-behcet-ibd-immune` | `refer-md-same-day` | Signes systémiques évocateurs (Behçet, MII, fièvre, carence ou immunosuppression) — bilan médical requis. | `medsask-minor-ailments` |
| `pediatric-under-2-eval` | `refer-md-same-day` | Enfant < 2 ans — évaluation médicale requise (et interdiction stricte de lidocaïne visqueuse). | `health-canada-dpd` |
| `drug-or-radiation-mucositis` | `refer-md-72h` | Ulcération possiblement médicamenteuse ou post-radique — aviser le prescripteur ou l’équipe traitante. | `medsask-minor-ailments` |
| `active-oral-infection-steroid-ban` | `pharmacist-caution` | Infection buccale suspectée : ne jamais appliquer de pâte de triamcinolone (risque d’aggravation herpétique ou fongique). | `health-canada-dpd` |
| `anesthetic-allergy-or-methemoglobinemia-ban` | `pharmacist-caution` | Allergie aux anesthésiques ou déficit en G6PD / risque de méthémoglobinémie : PROSCRIRE la lidocaïne visqueuse et la benzocaïne; utiliser la pâte de triamcinolone ou un gel barrière sans anesthésique. | `health-canada-dpd` |
| `severe-eating-pain-hydration-caution` | `pharmacist-caution` | Douleur buccale importante gênant l’alimentation — optimiser la protection pré-repas (benzydamine si admissible / gel barrière), surveiller l’hydratation et référer si incapacité à boire. | `medsask-minor-ailments` |
| `pregnancy-lactation-aphthous-caution` | `pharmacist-caution` | Grossesse ou allaitement — déconseiller le rince-bouche à la benzydamine (données limitées); privilégier rinçages salins, gel barrière ou pâte de triamcinolone 0,1 % en mince couche courte durée si nécessaire. | `health-canada-dpd` |

#### Clinical Calculators (1)

- **`aphthous-complexity-screen` — Score de triage des ulcérations buccales** (5 items, 2 risk bands) *(réf: `medsask-minor-ailments`)*

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate aux urgences / 911 | Atteinte des voies aériennes, dysphagie absolue, suspicion de réaction muqueuse bulleuse grave ou toxicité anesthésique. | `health-canada-dpd` |
| 20 | `refer-md-same-day` | Référence médicale ou dentaire prioritaire | Ulcère > 14 jours (carcinome à exclure), lésion >= 1 cm ou herpétiforme, signes de Behçet/MII/immunosuppression ou enfant < 2 ans. | `medsask-minor-ailments` |
| 30 | `refer-md-72h` | Évaluation médicale dans les 72 h (cause médicamenteuse ou infection active) | Suspicion d’ulcération iatrogène ou d’infection buccale virale/fongique contre-indiquant les corticostéroïdes topiques. | `health-canada-dpd` |
| 35 | `initiate-therapy` | Aphte mineur avec douleur alimentaire marquée — bithérapie topique pré-repas et suivi hydratation | Aphte mineur (< 1 cm, <= 14 j) gênant l’alimentation sans dysphagie 911 ni infection : associer pâte de triamcinolone 0,1 % au coucher/après repas et benzydamine (ou gel barrière/salin si grossesse ou < 6 ans), en proscrivant lidocaïne/benzocaïne si allergie ou G6PD. | `medsask-minor-ailments` |
| 40 | `initiate-therapy` | Amorcer un traitement topique ciblé (triamcinolone / benzydamine) et suivi | Aphte mineur typique (< 1 cm, <= 14 j) sans signal d’alarme ni infection active; la pâte de triamcinolone 0,1 % accélère la cicatrisation et la benzydamine soulage la douleur. | `medsask-minor-ailments` |
| 90 | `observation-supportive` | Soins protecteurs de soutien et réévaluation diagnostique si persistance | Présentation atypique sans drapeau rouge aigu; conseiller rinçage salin, dentifrice sans LSS et avis médical/dentaire si l’ulcère persiste ou s’aggrave. | `medsask-minor-ailments` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Triamcinolone acetonide` | Topical oral dental paste | Pâte dentaire 0,1 % : presser doucement une petite noisette (sans frotter) pour former un mince film sur la lésion sèche BID–TID après les repas et surtout au coucher | Jusqu’à guérison (max 7 jours sans avis) | Ne pas utiliser en présence d’herpès, de candidose ou d’infection buccale; utilisation locale parcimonieuse <= 7 j privilégiée si requise en grossesse/allaitement; cesser et référer si non amélioré à J7 ou non guéri à J14. | `medsask-minor-ailments` |
| `first-line` | all | `Benzydamine hydrochloride` | Oromucosal rinse | Rince-bouche 0,15 % : gargariser ou rincer 15 mL pendant 30 à 60 secondes puis recracher toutes les 1,5 à 3 heures au besoin (diluer 1:1 avec de l’eau si picotement) | 5 à 7 jours au besoin | ÉVITER durant la grossesse et l’allaitement (données insuffisantes selon la monographie canadienne) et chez l’enfant incapable de recracher (< 6 ans). Peut causer un engourdissement passager : éviter boissons chaudes/mastication 30–60 min. | `health-canada-dpd` |
| `second-line` | adult | `Lidocaine hydrochloride` | Topical viscous solution | Solution visqueuse 2 % : tamponner localement avec un coton-tige sur l’aphte isolé uniquement avant un repas (ne pas se gargariser ni avaler) | Usage bref <= 3 à 5 jours | MISE EN GARDE STRICTE : risque de méthémoglobinémie, de toxicité neurologique/cardiaque et d’aspiration pulmonaire ou fausse route par abolition du réflexe nauséeux (attendre >= 60 min avant de manger/boire). | `health-canada-dpd` |
| `supportive` | all | `Sodium chloride / Mucoadhesive barrier gel` | Topical oral rinse or gel | Rinçage salin tiède (1/2 c. à thé de sel dans 250 mL d’eau) QID ou gel barrière sans anesthésique avant les repas; acétaminophène PO PRN si douleur marquée | 7 à 14 jours selon les symptômes | — | `medsask-minor-ailments` |

#### Follow-Up Plan (2)

- **7 jours:** Atténuation notable de la douleur et début de réépithélialisation muqueuse sans apparition de nouvelles lésions ni de signes infectieux. *Si non amélioré:* Cesser la pâte de triamcinolone en l’absence d’amélioration à 7 jours et orienter vers un médecin ou dentiste. *(réf: `medsask-minor-ailments`)*
- **14 jours:** Guérison complète attendue en 7 à 14 jours pour tout aphte mineur bénin. *Si non amélioré:* Référence médicale ou dentaire obligatoire pour tout ulcère persistant > 14 jours afin d’exclure un carcinome épidermoïde ou une maladie systémique (Behçet, MII, carence). *(réf: `medsask-minor-ailments`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `medsask-minor-ailments` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Canker Sores (Oral Aphthous Ulcers)](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies canadiennes et avis sur la lidocaïne visqueuse](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-aphtes-buccaux

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-aphtes-buccaux --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-candidose-cutanee"></a>
### 3. `pl41-candidose-cutanee` — Candidose cutanée / intertrigo à Candida (PL 41 / PL 67)

*EN Title:* Cutaneous Candidiasis / Candidal Intertrigo (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-candidose-cutanee` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, infectiologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from Canadian Paediatric Society position statement on outpatient antifungal therapy (updated 2024), MedSask Minor Ailment superficial fungal/candidiasis guidance, and OPQ Bill 67 practice framework. |

- **Summary (FR):** Démarche clinique pour reconnaître la candidose des plis cutanés (érythème rouge vif avec papules satellites), écarter cellulite, abcès, sepsis, diabète non maîtrisé et immunosuppression, proscrire la monothérapie par stéroïde puissant et orienter vers les imidazolés topiques ou la nystatine avec assèchement des plis.
- **Summary (EN):** Clinical pathway for flexural cutaneous candidiasis (beefy-red erythema with satellite papules): screen out cellulitis, abscess, sepsis, uncontrolled diabetes, and immunosuppression; avoid unopposed potent steroid monotherapy; and treat with topical imidazoles or nystatin plus skin-fold drying.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence devant une fièvre élevée, frissons, hypotension, douleur disproportionnée, crépitement, abcès fluctuant ou cellulite nécrosante rapidement progressive.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en présence d’intertrigo douloureux ou suintant sans fièvre ni signes systémiques.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** À compter du 2026-12-09 (Décret 1340-2026, PL 67), le pharmacien évalue la candidose cutanée localisée et prescrit un antifongique topique sans l’ancien délai de 5 ans sur l’ordonnance préalable (requis avant le 2026-12-09 sous PL 41), tout en utilisant au besoin les options MVL/Règle 30.
- **Prérequis (`localized-flexural-candidiasis`):** Atteinte cutanée superficielle localisée aux plis (inguinal, sous-mammaire, axillaire, abdominal ou siège) sans cellulite ni atteinte systémique. *(réf: `cps-antifungals-2024`)*
- **Prérequis (`prior-diagnosis-and-5yr-rx`):** Dès le 2026-12-09 (Décret 1340-2026), l’ordonnance préalable <= 5 ans n’est plus exigée pour prescrire (transition <= 5 ans avant cette date); clotrimazole, miconazole et nystatine cutanée demeurent accessibles hors ordonnance et via Règle 30. *(réf: `opq-pl67`)*
- **Exclusion légale (`cellulitis-abscess-sepsis`):** Cellulite bactérienne secondaire, abcès, infection des tissus mous profonds ou signes de sepsis — orientation d’urgence. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`uncontrolled-diabetes-immunosuppression`):** Diabète mal maîtrisé, immunosuppression (VIH, chimiothérapie, greffe, corticothérapie systémique), intertrigo étendu ou réfractaire. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`persistent-post-pharmacist-rx`):** Symptômes persistants/récurrents après une première prescription du pharmacien, ou suspicion de pathologie chronique/systémique non diagnostiquée. *(réf: `opq-pl67`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `cellulitis-abscess-sepsis` | `urgent-911` | Suspicion de cellulite profonde, abcès ou sepsis systémique — composer le 911 / urgence immédiate. | `medsask-minor-ailments` |
| `neonate-under-1-month` | `refer-md-same-day` | Nouveau-né (< 1 mois) présentant une candidose étendue ou cutanée — évaluation pédiatrique le jour même. | `cps-antifungals-2024` |
| `uncontrolled-diabetes-immunosuppression` | `refer-md-same-day` | Diabète non maîtrisé ou immunosuppression — référence médicale requise (risque d’extension et bilan/traitement oral possible). | `medsask-minor-ailments` |
| `extensive-or-post-rx-recurrence` | `refer-md-72h` | Intertrigo étendu ou récidive après traitement antérieur — évaluation médicale pour culture/KOH, bilan métabolique ou fluconazole oral. | `opq-pl67` |
| `paronychia-or-nail-spread` | `refer-md-72h` | Atteinte chronique péri-unguéale ou interdigitale — orientation médicale pour diagnostic différentiel et traitement ciblé. | `medsask-minor-ailments` |
| `two-week-antifungal-failure` | `refer-md-72h` | Échec après 1 à 2 semaines de traitement antifongique adhérent — référer pour exclure psoriasis inversé, érythrasma, tinea ou résistance. | `medsask-minor-ailments` |
| `dual-antifungal-allergy` | `refer-md-72h` | Allergie aux azolés et à la nystatine — orientation médicale pour ciclopirox ou alternative diagnostique. | `medsask-minor-ailments` |
| `single-class-topical-allergy` | `pharmacist-caution` | Allergie à une classe antifongique (azolé ou nystatine) : prescrire uniquement la classe non allergène. | `cps-antifungals-2024` |
| `pregnancy-lactation-topical-preference` | `pharmacist-caution` | Grossesse/allaitement : privilégier les antifongiques topiques (clotrimazole, miconazole, nystatine), éviter le fluconazole oral et essuyer le résidu avant la tétée si application mammaire. | `cps-antifungals-2024` |
| `avoid-unopposed-potent-steroid` | `pharmacist-caution` | Cesser immédiatement tout corticostéroïde puissant ou isolé : l’usage non opposé dans les plis aggrave la prolifération fongique et cause une atrophie cutanée rapide. | `cps-antifungals-2024` |

#### Clinical Calculators (1)

- **`candidiasis-complexity-screen` — Dépistage de complexité et d’orientation médicale** (6 items, 2 risk bands) *(réf: `medsask-minor-ailments`)*

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 — Cellulite sévère, abcès ou sepsis | Signes de toxicité systémique, d’abcès profond ou de cellulite progressive nécessitant une prise en charge hospitalière. | `medsask-minor-ailments` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Nouveau-né < 1 mois, diabète non maîtrisé ou immunosuppression exposant à un risque accru de dissémination. | `cps-antifungals-2024` |
| 30 | `refer-md-72h` | Référence médicale — forme étendue, atypique ou échec à 1–2 semaines | Récidive post-prescription, périonyxis, lésion atypique hors plis ou échec topique nécessitant bilan mycologique ou fluconazole oral. | `medsask-minor-ailments` |
| 40 | `initiate-therapy` | Amorcer ou prescrire un antifongique topique ciblé + hygiène des plis | Tableau classique (>= 1 mois) et admissibilité PL 41 / PL 67 (ordonnance <= 5 ans en transition ou évaluation autonome dès 2026-12-09) : prescrire imidazolé, nystatine, kétoconazole ou ciclopirox et cesser tout stéroïde isolé. | `cps-antifungals-2024` |
| 50 | `initiate-therapy` | Amorcer un antifongique topique (PL 67 >= 2026-12-09 ou imidazolé/nystatine MVL) + assèchement | Tableau typique (>= 1 mois) sans exclusion majeure ni ordonnance <= 5 ans : amorcer clotrimazole 1 %, miconazole 2 % ou nystatine topique (ou prescription autonome dès 2026-12-09 sous Décret 1340-2026 / Règle 30) et réévaluer à 1–2 semaines. | `cps-antifungals-2024` |
| 90 | `observation-supportive` | Diagnostic à préciser — assèchement doux et évaluation médicale si persistance | Absence de papules satellites typiques : exclure intertrigo irritatif, psoriasis inversé, érythrasma ou dermatophytose si les lésions persistent. | `medsask-minor-ailments` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Clotrimazole` | Topical cream | Clotrimazole 1 % crème en couche mince BID sur les plaques et 1–2 cm en périphérie | 14 jours (poursuivre quelques jours après disparition) | Couvre à la fois Candida et les dermatophytes (utile si doute tinea/Candida); peut endommager le latex si application périnéale/génitale. | `cps-antifungals-2024` |
| `first-line` | all | `Miconazole` | Topical cream | Miconazole 2 % crème en couche mince BID sur les plis atteints ou au siège | 14 jours | Très efficace dans la candidose cutanée et fessière; surveiller les interactions warfarine uniquement en cas d’application étendue sous occlusion. | `cps-antifungals-2024` |
| `first-line` | all | `Nystatin` | Topical cream, ointment, or powder | Nystatine 100 000 UI/g crème, onguent ou poudre BID à TID (poudre utile dans les plis très humides) | 14 jours | Spectre limité strictement à Candida (inefficace contre les dermatophytes/tinea); préférer un imidazolé si l’origine dermatophytique est possible. | `cps-antifungals-2024` |
| `second-line` | all | `Ketoconazole / Ciclopirox` | Topical cream | Kétoconazole 2 % crème DIE ou ciclopirox 1 % crème/lotion BID (option sur ordonnance si admissible) | 14 jours (jusqu’à 2–4 semaines si résolution lente) | Éviter la terbinafine en 1re intention : les allylamines sont moins actives contre Candida que les azoles ou la nystatine. | `medsask-minor-ailments` |
| `supportive` | all | `Zinc oxide / Dimethicone barrier paste` | Topical paste | Appliquer une pâte barrière à l’oxyde de zinc par-dessus l’antifongique ou aux changements de couche | Durant toute la phase humide/friction | Proscrire tout corticostéroïde puissant ou monothérapie stéroïdienne; en inflammation aiguë sévère, seule l’hydrocortisone 0,5–1 % brève (<= 3–5 j) AVEC antifongique est tolérable. | `cps-antifungals-2024` |
| `special-population` | adult | `Fluconazole` | PO | Référence médicale si atteinte étendue/réfractaire ou immunosuppression (ex. 150 mg/semaine x 2–4 sem. ou schéma quotidien) | 2 à 4 semaines selon avis médical | Vérifier les interactions CYP3A4/CYP2C9, l’intervalle QT et éviter en grossesse. | `medsask-minor-ailments` |

#### Follow-Up Plan (2)

- **1 à 2 semaines:** Pâlissement de l’érythème rouge vif, disparition des papules satellites et baisse de la macération/prurit. *Si non amélioré:* Vérifier l’assèchement des plis, l’arrêt complet de tout corticostéroïde isolé et l’observance BID; référer vers un médecin si stagnation ou aggravation. *(réf: `cps-antifungals-2024`)*
- **2 à 4 semaines:** Guérison cutanée complète et maintien des mesures d’hygiène/barrière pour prévenir les récidives. *Si non amélioré:* Référer vers un médecin pour prélèvement KOH/culture, dépistage d’un diabète ou prescription antifongique orale si les lésions persistent au-delà de 2–4 semaines. *(réf: `medsask-minor-ailments`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cps-antifungals-2024` | `Société canadienne de pédiatrie` | `2024-11-21` | [Les antifongiques pour traiter des mycoses pédiatriques courantes dans un contexte ambulatoire](https://cps.ca/fr/documents/position/les-antifongiques-pour-traiter-des-mycoses-pediatriques-courantes-dans-un-contexte-ambulatoire) |
| `medsask-minor-ailments` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Cutaneous Candidiasis and Superficial Fungal Infections](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-candidose-cutanee

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-candidose-cutanee --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-candidose-orale"></a>
### 4. `pl41-candidose-orale` — Candidose oropharyngée (adulte, inhalateur CSI et prothèse dentaire) — PL 41 / PL 67

*EN Title:* Oropharyngeal Candidiasis (Adult, Inhaled Steroid & Denture Care) — Bill 41 / Bill 67

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-candidose-orale` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | infectiologie, stomatologie, pneumologie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from IDSA 2016 candidiasis clinical practice guideline (Pappas et al.), Canadian Paediatric Society (CPS) 2021/2024 antifungal guidance, Health Canada DPD nystatin/fluconazole monographs, and OPQ Bill 67 / Bill 41 standards. |

- **Summary (FR):** Démarche structurée pour évaluer la candidose orale chez l’adulte (post-CSI, prothèse dentaire, antibiothérapie ou xérostomie), exclure l’atteinte œsophagienne et l’immunosuppression inexpliquée, comparer la nystatine topique QID au fluconazole oral avec dépistage CYP3A4/CYP2C9/QT/grossesse, et corriger la technique d’inhalation et l’hygiène prothétique.
- **Summary (EN):** Structured pathway to evaluate adult oral candidiasis (ICS inhalers, dentures, antibiotics, xerostomia), exclude esophageal extension and unexplained immunosuppression, weigh topical nystatin QID against oral fluconazole with CYP3A4/CYP2C9/QT/pregnancy checks, and optimize spacer rinsing and denture disinfection.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou orienter vers l’urgence en présence de détresse respiratoire, œdème laryngé, dysphagie totale avec incapacité d’avaler les liquides, déshydratation sévère ou malaise hémodynamique.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture lorsqu’aucun signe de gravité aiguë n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Évoluant du cadre PL 41 (historiquement centré sur la candidose orale post-inhalateur de corticostéroïdes) vers les activités du PL 67 et de l’OPQ, le pharmacien évalue la candidose buccale non compliquée de l’adulte et prescrit un antifongique topique ou oral sécuritaire en excluant l’atteinte œsophagienne ou l’immunosuppression sous-jacente.
- **Prérequis (`uncomplicated-oral-candidiasis`):** Plaques blanchâtres crémeuses détachables laissant une muqueuse érythémateuse (ou stomatite prothétique / chéilite angulaire) chez un adulte présentant un facteur local ou iatrogène identifiable. *(réf: `idsa-candidiasis-2016`)*
- **Prérequis (`ddi-qt-pregnancy-verified`):** Dépistage systématique des interactions CYP3A4/CYP2C9 (warfarine, statines, tacrolimus), de l’allongement de l’intervalle QT, de la fonction rénale/hépatique et d’une grossesse avant tout azolé oral. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`esophageal-candidiasis-symptoms`):** Dysphagie, odynophagie ou douleur rétrosternale à la déglutition évoquant une candidose œsophagienne (évaluation médicale urgente requise). *(réf: `health-canada-dpd`)*
- **Exclusion légale (`unexplained-immunosuppression`):** Candidose buccale sans facteur déclenchant local évident, suspicion de VIH/SIDA non diagnostiqué, chimiothérapie active, neutropénie ou hémopathie. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`refractory-over-14-days`):** Candidose réfractaire persistant > 14 jours malgré adhésion complète ou récidives fréquentes nécessitant culture/prélèvement et bilan systémique (diabète, anémie, VIH). *(réf: `cps-antifungals`)*
- **Exclusion légale (`pregnancy-oral-fluconazole-avoid`):** Grossesse connue ou soupçonnée : éviter le fluconazole oral (risque d’avortement spontané et de malformations cardiaques); privilégier la nystatine topique. *(réf: `health-canada-dpd`)*

#### Red Flags (9)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `airway-or-severe-dehydration` | `urgent-911` | Détresse respiratoire, incapacité d’avaler les liquides ou déshydratation sévère — urgence 911. | `health-canada-dpd` |
| `esophageal-candidiasis-alarm` | `refer-md-same-day` | Dysphagie, odynophagie ou douleur rétrosternale — suspicion de candidose œsophagienne nécessitant une évaluation médicale. | `health-canada-dpd` |
| `unexplained-immunocompromise` | `refer-md-same-day` | Immunosuppression (VIH, chimiothérapie, neutropénie) ou muguet récidivant inexpliqué — référence médicale le jour même. | `health-canada-dpd` |
| `refractory-candidiasis-gt-14d` | `refer-md-72h` | Candidose réfractaire persistant > 14 jours — bilan médical requis (diabète, VIH, prélèvement/résistance ou leucoplasie). | `cps-antifungals` |
| `pediatric-age-under-18` | `refer-md-same-day` | Patient âgé de moins de 18 ans — orienter vers le protocole pédiatrique (pl41-muguet-pediatrique); avis médical urgent si < 1 mois ou prématuré. | `cps-antifungals` |
| `dual-antifungal-allergy` | `refer-md-same-day` | Allergie sévère aux azolés et à la nystatine — orientation médicale le jour même pour option alternative. | `idsa-candidiasis-2016` |
| `single-class-antifungal-allergy` | `pharmacist-caution` | Allergie documentée à une classe (azolé ou nystatine) : sélectionner strictement l’antifongique non allergène. | `health-canada-dpd` |
| `fluconazole-ddi-qt-caution` | `pharmacist-caution` | Risque majeur CYP2C9/CYP3A4 ou QT avec le fluconazole (warfarine, statine, torsades de pointes) : privilégier la nystatine topique. | `health-canada-dpd` |
| `fluconazole-pregnancy-avoidance` | `pharmacist-caution` | Grossesse : éviter le fluconazole oral (risque tératogène/fausse couche); choisir la nystatine topique. | `health-canada-dpd` |

#### Clinical Calculators (1)

- **`oral-candidiasis-risk-screen` — Stratification du risque de candidose compliquée** (5 items, 3 risk bands) *(réf: `health-canada-dpd`)*

#### Decision Tree Outcomes (10)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate aux urgences / 911 | Détresse respiratoire, incapacité de boire ou déshydratation aiguë nécessitant une prise en charge hospitalière immédiate. | `health-canada-dpd` |
| 20 | `refer-md-same-day` | Référence médicale le jour même ou protocole pédiatrique (< 18 ans) | Dysphagie/odynophagie/douleur rétrosternale, immunosuppression, allergie double, muguet adulte sans facteur local ou âge < 18 ans (orienter vers pl41-muguet-pediatrique; avis médical urgent si < 1 mois/prématuré). | `health-canada-dpd` |
| 25 | `refer-md-same-day` | Référence médicale — allergie à la nystatine avec contre-indication/risque au fluconazole | Une allergie à la nystatine combinée à une grossesse, une atteinte hépatique/rénale ou un risque CYP/QT majeur exige une évaluation médicale. | `idsa-candidiasis-2016` |
| 30 | `refer-md-72h` | Référence médicale pour candidose réfractaire > 14 jours | Non-guérison au-delà de 14 jours exigeant un prélèvement mycologique et un dépistage glycémique/immunitaire. | `cps-antifungals` |
| 40 | `initiate-therapy` | Privilégier la nystatine topique QID (sécuritaire en grossesse, atteinte hépatique/rénale, allergie azolée et CYP/QT) | En présence de grossesse, d’atteinte hépatique ou rénale (ClCr <= 50 mL/min), d’allergie azolée, de warfarine, de statine CYP3A4 ou de risque QT, la nystatine topique évite l’exposition systémique, l’accumulation et les interactions du fluconazole. | `health-canada-dpd` |
| 42 | `initiate-therapy` | Amorcer le fluconazole oral (allergie à la nystatine sans frein CYP/QT/grossesse) | Allergie à la nystatine chez un adulte sans grossesse ni risque CYP/QT/hépatique/rénal : fluconazole oral 100–200 mg/j selon l’IDSA et hygiène CSI/prothèses. | `idsa-candidiasis-2016` |
| 45 | `initiate-therapy` | Amorcer la nystatine topique QID (voie topique réalisable) et corriger CSI/prothèses | Adulte admissible avec voie topique QID réalisable et facteur local identifié : la nystatine en suspension QID x 7–14 j est privilégiée en 1re intention. | `idsa-candidiasis-2016` |
| 48 | `initiate-therapy` | Amorcer le fluconazole oral DIE (intolérance topique / atteinte étendue, CYP/QT/grossesse exclus) | Adulte avec intolérance topique QID, charge sucrée problématique ou plaques étendues, sans grossesse ni risque CYP/QT/hépatique/rénal : fluconazole 200 mg J1 puis 100–200 mg DIE. | `idsa-candidiasis-2016` |
| 50 | `initiate-therapy` | Amorcer l’antifongique ciblé (nystatine QID ou fluconazole oral) et corriger CSI/prothèses | Candidose buccale non compliquée de l’adulte (>= 18 ans) avec facteur local identifié; traiter 7–14 jours et corriger la cause (chambre d’espacement/rinçage ou désinfection des prothèses). | `idsa-candidiasis-2016` |
| 90 | `observation-supportive` | Présentation atypique — hygiène buccale et confirmation diagnostique | Lésions non évocatrices de candidose typique (ex. langue saburrale bénigne, lichen plan, leucoplasie fixe); orienter vers un dentiste ou médecin si persistance. | `cps-antifungals` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Nystatin` | Oral suspension (swish and swallow) | Suspension orale 100 000 UI/mL : 4 à 6 mL (400 000–600 000 UI) PO QID; rincer toute la bouche pendant >= 1–2 min (retirer les prothèses avant) puis avaler | 7 à 14 jours (poursuivre 48 h après disparition des plaques) | Absorption systémique négligeable (compatible grossesse, warfarine et allongement QT). Contient généralement du saccharose (risque carieux si xérostomie) et nécessite 4 prises/jour après les repas. | `cps-antifungals` |
| `second-line` | adult | `Fluconazole` | PO | 200 mg PO au jour 1, puis 100 à 200 mg PO DIE (habituellement 100 mg/jour en candidose oropharyngée légère à modérée) | 7 à 14 jours | ALERTE CYP3A4/CYP2C9, QT, HÉPATIQUE/RÉNALE ET GROSSESSE : éviter en grossesse; prudence si atteinte hépatique (toxicité/transaminases) ou rénale (ClCr <= 50 mL/min); dépister warfarine, statines CYP3A4, médicaments QT, sulfonylurées et tacrolimus. | `idsa-candidiasis-2016` |
| `special-population` | pregnancy | `Nystatin` | Oral suspension (swish and swallow) | 5 mL (500 000 UI) PO QID après les repas en rinçage buccal complet pendant 1 à 2 min; privilégier au fluconazole oral durant la grossesse | 7 à 14 jours | — | `health-canada-dpd` |
| `supportive` | all | `Clotrimazole / Nystatin` | Topical cream | Si chéilite angulaire associée : crème clotrimazole 1 % ou nystatine 100 000 UI/g sur les commissures labiales BID–TID (et barrière protectrice entre applications) | 7 à 14 jours | — | `cps-antifungals` |

#### Follow-Up Plan (2)

- **7 jours:** Diminution nette des plaques blanchâtres et de la sensation de brûlure buccale; vérification de l’adhésion QID, du rinçage post-CSI et du retrait nocturne des prothèses. *Si non amélioré:* Vérifier la technique d’application/prothèses ou référer vers un médecin en cas d’aggravation ou d’apparition de dysphagie. *(réf: `health-canada-dpd`)*
- **14 jours (fin de traitement):** Disparition complète des lésions muqueuses (maintenir le traitement 48 h après la guérison clinique). *Si non amélioré:* Référence médicale requise si persistance au jour 14 afin d’exclure une résistance, un diabète, un déficit immunitaire ou une lésion précancéreuse. *(réf: `cps-antifungals`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cps-antifungals` | `Société canadienne de pédiatrie` | `2024-11-21` | [Les antifongiques pour traiter des mycoses pédiatriques courantes dans un contexte ambulatoire](https://cps.ca/fr/documents/position/les-antifongiques-pour-traiter-des-mycoses-pediatriques-courantes-dans-un-contexte-ambulatoire) |
| `idsa-candidiasis-2016` | `IDSA (Clinical Infectious Diseases)` | `2016-02-15` | [Clinical Practice Guideline for the Management of Candidiasis: 2016 Update by the Infectious Diseases Society of America (Pappas PG et al., Clin Infect Dis 2016;62(4):e1-e50)](https://academic.oup.com/cid/article/62/4/e1/2462830) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies canadiennes (nystatine, fluconazole) et avis d’innocuité](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-candidose-orale

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-candidose-orale --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-cessation-tabagique"></a>
### 5. `pl41-cessation-tabagique` — Cessation tabagique — Évaluation et pharmacothérapie (PL 41 / PL 67)

*EN Title:* Smoking Cessation — Assessment and Pharmacotherapy (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-cessation-tabagique` |
| **Framework / Category** | `PL41` / `prevention-prophylaxis` |
| **Clinical Domains** | prevention, pneumologie, cardiologie, sante-mentale |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CTFPHC 2025 Tobacco Smoking Cessation Guideline, CAMH CAN-ADAPTT Guideline, Health Canada DPD/NHP monographs (NRT, varenicline, bupropion SR, cytisine), and OPQ Bill 67 guide (2026-10-14). |

- **Summary (FR):** Démarche préventive structurée pour évaluer la dépendance nicotinique via l’indice HSI, dépister les urgences cardiovasculaires/psychiatriques (911) et la grossesse, prévenir la toxicité par désinduction du CYP1A2 (clozapine, olanzapine, théophylline, warfarine), respecter les contre-indications du bupropion SR et l’ajustement rénal de la varénicline (ClCr < 30), et choisir entre TRN combinée, varénicline, bupropion SR ou cytisine avec suivi à 1–2 et 4–12 semaines.
- **Summary (EN):** Preventive cessation pathway using the Heaviness of Smoking Index (HSI), screening unstable CV/psychiatric crises (911) and pregnancy, preventing CYP1A2 de-induction toxicity (clozapine, olanzapine, theophylline, warfarin), enforcing bupropion SR contraindications and varenicline CrCl < 30 dosing, selecting combination NRT, varenicline, bupropion SR, or cytisine, and scheduling 1–2 wk and 4–12 wk behavioral follow-up.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de douleur thoracique aiguë/SCA instable, déficit neurologique d’AVC ou crise psychiatrique aiguë avec idéation suicidaire imminente.
- **Info-Santé (811):** Orienter vers Info-Santé 811 (ou le volet psychosocial 811) hors des heures d’ouverture pour soutien urgent lors de détresse émotionnelle ou d’effets indésirables préoccupants sans danger vital immédiat.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** La loi 41 (2018) autorisait uniquement la prescription autonome des TRN sans ordonnance; dès le 2026-12-09 (PL 67 / Décret 1340-2026 art. 2(3), Règle 31), le pharmacien peut prescrire de façon autonome les TRN ainsi que la varénicline et le bupropion SR (annexe I), recommander la cytisine (PSN) et coordonner la désinduction CYP1A2.
- **Prérequis (`adult-motivation-and-hsi-scored`):** Fumeur âgé de 18 ans ou plus prêt à entreprendre une démarche de cessation ou de réduction vers l’arrêt, avec score HSI et bilan médicamenteux complets. *(réf: `camh-can-adaptt`)*
- **Prérequis (`cyp1a2-and-contraindication-screen`):** Vérification préalable des substrats du CYP1A2 (clozapine, olanzapine, théophylline, warfarine), de la fonction rénale (varénicline) et du seuil convulsif (bupropion SR). *(réf: `health-canada-dpd`)*
- **Exclusion légale (`unstable-acs-stroke-or-psych-crisis`):** Syndrome coronarien aigu récent/instable (<= 2 semaines), AVC aigu ou crise suicidaire/psychiatrique active -> urgence 911 et prise en charge médicale spécialisée. *(réf: `camh-can-adaptt`)*
- **Exclusion légale (`pregnancy-lactation-or-youth`):** Grossesse, allaitement ou âge < 18 ans : privilégier d’abord l’intervention comportementale intensive et coordonner avec le médecin/obstétricien avant toute pharmacothérapie. *(réf: `camh-can-adaptt`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `unstable-acs-stroke-911` | `urgent-911` | Événement cardiovasculaire instable (SCA <= 2 semaines, angine instable, AVC aigu) — appeler le 911 / soins médicaux d’urgence. | `camh-can-adaptt` |
| `psychiatric-crisis-911` | `urgent-911` | Crise psychiatrique ou idéation suicidaire active — urgence 911 / évaluation psychiatrique immédiate avant toute démarche. | `camh-can-adaptt` |
| `pregnancy-lactation-referral` | `refer-md-72h` | Grossesse ou allaitement : counseling comportemental intensif d’abord; si TRN intermittente nécessaire, coordonner avec le médecin/obstétricien (proscrire varénicline, bupropion, cytisine). | `camh-can-adaptt` |
| `youth-under-18-referral` | `refer-md-72h` | Patient de moins de 18 ans — privilégier le counseling comportemental et coordonner avec le médecin pour toute pharmacothérapie hors indication. | `camh-can-adaptt` |
| `cyp1a2-deinduction-toxicity-alert` | `pharmacist-caution` | ALERTE DÉSINDUCTION CYP1A2 : l’arrêt du tabac (même avec TRN/vapotage) augmente en 3–14 jours les taux de clozapine, olanzapine, théophylline et l’INR sous warfarine. Réduire la dose et doser/contrôler dès le jour d’arrêt. | `camh-can-adaptt` |
| `bupropion-strict-contraindication` | `pharmacist-caution` | Bupropion SR CONTRE-INDIQUÉ (convulsions, trouble alimentaire, sevrage alcool/BZD ou IMAO <= 14 j) — choisir TRN ou varénicline. | `health-canada-dpd` |
| `varenicline-renal-crcl-lt-30` | `pharmacist-caution` | ClCr < 30 mL/min : plafonner la varénicline à 0,5 mg DIE x 3 j puis 0,5 mg BID max (ou 0,5 mg DIE max si dialyse); surveiller nausées et humeur. | `health-canada-dpd` |
| `neuropsychiatric-monitoring-caution` | `pharmacist-caution` | Antécédent psychiatrique : suivi rapproché à 1–2 semaines (agitation, dépression, insomnie ou changement comportemental sous varénicline/bupropion ou sevrage). | `health-canada-dpd` |

#### Clinical Calculators (1)

- **`heaviness-of-smoking-index` — Indice de gravité du tabagisme (HSI — Heaviness of Smoking Index)** (8 items, 3 risk bands) *(réf: `camh-can-adaptt`)*

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 — SCA instable, AVC ou crise psychiatrique | Stabiliser toute urgence cardiovasculaire ou psychiatrique avant d’entreprendre une pharmacothérapie de cessation. | `camh-can-adaptt` |
| 20 | `refer-md-72h` | Counseling intensif + coordination médicale (grossesse, allaitement ou < 18 ans) | Approche comportementale en 1re intention; avis médical/obstétrical requis avant toute TRN intermittente et évitement des agents oraux. | `camh-can-adaptt` |
| 30 | `adjust-therapy` | Planifier l’arrêt avec réduction proactive des substrats CYP1A2 et suivi TDM/INR | La désinduction du CYP1A2 dès l’arrêt du tabac augmente fortement la clozapine, l’olanzapine, la théophylline et l’INR de la warfarine (même sous TRN). | `camh-can-adaptt` |
| 32 | `adjust-therapy` | Bupropion SR contre-indiqué — substituer par TRN combinée ou varénicline | Antécédent de convulsions, trouble alimentaire, sevrage alcool/BZD ou IMAO <= 14 j : proscrire le bupropion SR et choisir la TRN combinée ou la varénicline (selon ClCr). | `health-canada-dpd` |
| 34 | `adjust-therapy` | Varénicline avec ClCr < 30 mL/min — ajustement rénal obligatoire (max 0,5 mg BID) | ClCr < 30 mL/min : plafonner la varénicline à 0,5 mg DIE x 3 j puis 0,5 mg BID max (0,5 mg DIE max si dialyse) ou choisir la TRN combinée; valider le dépistage complet. | `health-canada-dpd` |
| 40 | `initiate-therapy` | Amorcer TRN combinée, varénicline, bupropion SR ou cytisine + suivi comportemental | Dépendance modérée à élevée (HSI >= 3) ou demande pharmacologique sans contre-indication majeure : associer pharmacothérapie et suivi à 1–2 et 4–12 semaines. | `ctfphc-cessation-2025` |
| 50 | `observation-supportive` | Counseling comportemental, services J’ARRÊTE et TRN ponctuelle si besoin | Dépendance faible confirmée (HSI 0–2) sans drapeau rouge ni demande d’agent oral : soutien comportemental structuré et option de TRN simple au besoin. | `camh-can-adaptt` |
| 95 | `test-then-treat` | Compléter l’évaluation (âge, SCA/AVC, crise psychiatrique, grossesse, CYP1A2, HSI) | Données insuffisantes pour amorcer une pharmacothérapie ou conclure à une faible dépendance : compléter d’abord le score HSI et les dépistages de sécurité. | `camh-can-adaptt` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Nicotine patch + fast-acting Nicotine (gum / lozenge / inhaler / oral spray)` | Transdermal + Oral/Buccal | Timbre 21 mg/24 h (6 sem.) -> 14 mg (2 sem.) -> 7 mg (2 sem.) si >= 10 cig/j (ou début 14 mg si < 10 cig/j) PLUS gomme/pastille 2–4 mg, vaporisateur 1 mg ou inhalateur 10 mg PRN pour envies aiguës | 8 à 12 semaines (jusqu’à 24 sem. si besoin) | Alterner le site cutané du timbre; retirer au coucher si rêves intenses/insomnie. Pour gomme/pastille : mâcher puis parquer contre la joue, sans café ni jus 15 min avant. La TRN ne maintient pas l’induction du CYP1A2. | `camh-can-adaptt` |
| `first-line` | adult | `Varenicline` | PO | 0,5 mg PO DIE jours 1–3, 0,5 mg BID jours 4–7, puis 1 mg PO BID (arrêt tabagique cible jours 8–14 ou jusqu’à la semaine 5) | 12 semaines (+ 12 sem. possibles pour consolider l’abstinence) | Prendre avec aliments et grand verre d’eau pour limiter les nausées. Surveiller rêves vifs, insomnie et humeur/comportement (suivi 1–2 sem.). | `health-canada-dpd` |
| `first-line` | adult | `Bupropion hydrochloride SR` | PO | 150 mg PO DIE x 3 jours, puis 150 mg PO BID (espacés d’au moins 8 h; 2e dose avant 16–17 h pour éviter l’insomnie); arrêt tabagique à 1–2 semaines | 7 à 12 semaines | CONTRE-INDIQUÉ si convulsions, trouble alimentaire, sevrage alcool/BZD, tumeur SNC ou IMAO <= 14 j; prudence en HTA non maîtrisée (surveiller la TA). Ne pas écraser ni couper; vérifier CYP2B6/2D6. | `health-canada-dpd` |
| `second-line` | adult | `Cytisine` | PO | 1,5 mg PO dégressif sur 25 jours : J1–3 (1 caps q2h max 6/j), J4–12 (q2,5h max 5/j), J13–16 (q3h max 4/j), J17–20 (q5h max 3/j), J21–25 (1–2/j); arrêt total <= J5 | 25 jours | Produit de santé naturel sans ordonnance; éviter en grossesse, allaitement, maladie coronarienne instable, AVC récent ou avec varénicline. | `health-canada-dpd` |
| `special-population` | pregnancy | `Nicotine intermittent fast-acting (gum / lozenge / inhaler)` | Buccal / Inhalation | Soutien comportemental intensif d’abord; si échec et aval médical/obstétrical, privilégier une TRN intermittente (gomme/pastille 2 mg) plutôt que le timbre 24 h | Durée minimale efficace avec réévaluation obstétricale | Si un timbre est requis pour envies matinales sévères, retirer au coucher (16 h). Éviter varénicline, bupropion SR et cytisine. | `camh-can-adaptt` |

#### Follow-Up Plan (2)

- **1 à 2 semaines après la date d’arrêt:** Maîtrise des symptômes de sevrage, observance et tolérance (nausées, insomnie, irritation cutanée, humeur), et surveillance clinique/biologique CYP1A2 (INR, clozapinémie/effets sédatifs, théophyllinémie). *Si non amélioré:* Majorer l’appoint rapide de TRN ou ajuster la posologie/molécule si envies intenses, et aviser sans délai le prescripteur en cas de signes de toxicité CYP1A2 ou de changement d’humeur. *(réf: `camh-can-adaptt`)*
- **4 à 12 semaines:** Maintien de l’abstinence, sevrage progressif des paliers de timbre ou évaluation d’une prolongation de la thérapie et du maintien de l’ajustement des doses CYP1A2. *Si non amélioré:* En cas de rechute, déculpabiliser, réévaluer les déclencheurs et proposer une stratégie combinée ou différente sans retard; réajuster les substrats CYP1A2 si reprise du tabagisme actif. *(réf: `camh-can-adaptt`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `ctfphc-cessation-2025` | `CTFPHC / GÉCSSP` | `2025-08-25` | [Recommendations on interventions for tobacco smoking cessation in adults in Canada (CMAJ 2025;197(8):E846-E861)](https://pubmed.ncbi.nlm.nih.gov/40854602/) |
| `camh-can-adaptt` | `CAMH / CAN-ADAPTT` | `2012-01-01` | [Canadian Smoking Cessation Clinical Practice Guideline & Pharmacotherapy Tools](https://www.camh.ca/en/professionals/mental-health-and-addiction-resources/smoking-cessation-resources/tools-and-resources) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) et BDPSNH — TRN, varénicline, bupropion SR et cytisine](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-cessation-tabagique

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-cessation-tabagique --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-conjonctivite-allergique"></a>
### 6. `pl41-conjonctivite-allergique` — Conjonctivite allergique (PL 41 / PL 67)

*EN Title:* Allergic Conjunctivitis (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-conjonctivite-allergique` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | ophtalmologie, allergologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CDC conjunctivitis clinical guidance, AAFP 2024 conjunctivitis review, Health Canada DPD ophthalmic monographs, and the OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche de triage ophtalmique pour différencier la conjonctivite allergique (prurit bilatéral et larmoiement) des urgences oculaires (baisse visuelle, photophobie, douleur profonde, traumatisme, kératite sur lentilles cornéennes, écoulement unilatéral mucopurulent), amorcer un collyre à double action (olopatadine, kétotifène) avec larmes sans conservateur et prévenir le rebond aux vasoconstricteurs ou l’usage non supervisé de corticoïdes.
- **Summary (EN):** Ocular triage pathway separating allergic conjunctivitis (bilateral itching and watery tearing) from eye emergencies (vision loss, photophobia, deep pain, trauma, contact-lens keratitis, unilateral mucopurulent discharge), initiating dual-action antihistamine/mast-cell stabilizer drops (olopatadine, ketotifen) plus preservative-free tears, and preventing vasoconstrictor rebound redness or unsupervised ophthalmic steroids.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence ophtalmologique en cas de perte/baisse visuelle aiguë, photophobie sévère, douleur oculaire profonde, brûlure chimique, traumatisme pénétrant, éruption vésiculaire périoculaire (zona) ou céphalée avec nausées.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture pour un triage infirmier lors d’une rougeur oculaire sans perte visuelle, sans douleur profonde ni port de lentilles cornéennes.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 41 (2018), le pharmacien pouvait prescrire un traitement ophtalmique antiallergique avec diagnostic préalable et ordonnance <= 5 ans. Sous les décrets PL 67 (en vigueur le 2026-12-09), la conjonctivite allergique relève de la prescription autonome pour problèmes courants selon les critères cliniques.
- **Prérequis (`bilateral-pruritic-presentation`):** Prurit oculaire bilatéral prédominant avec rougeur conjonctivale diffuse et larmoiement clair/filamenteux, sans baisse visuelle ni douleur. *(réf: `aafp-conjunctivitis-2024`)*
- **Prérequis (`age-2-years-minimum`):** Patient âgé de 2 ans ou plus (vérifier l’âge minimal autorisé selon la concentration : >= 2 ans olopatadine 0,7 %, >= 3 ans olopatadine 0,1 % et kétotifène 0,025 %, >= 16 ans olopatadine 0,2 %). *(réf: `health-canada-dpd`)*
- **Exclusion légale (`vision-pain-photophobia-trauma`):** Baisse d’acuité visuelle, photophobie, douleur oculaire profonde, traumatisme/brûlure chimique ou suspicion de zona ophtalmique -> urgence immédiate 911. *(réf: `cdc-conjunctivitis`)*
- **Exclusion légale (`contact-lens-keratitis-exclusion`):** Porteur de lentilles cornéennes avec œil rouge aigu, douleur ou sécrétions : suspendre les lentilles et diriger d’urgence en optométrie/ophtalmologie pour écarter une kératite. *(réf: `aafp-conjunctivitis-2024`)*
- **Exclusion légale (`unilateral-mucopurulent-or-under-2`):** Atteinte unilatérale, sécrétions mucopurulentes épaisses ou enfant < 2 ans -> orientation médicale ou vers le protocole de conjonctivite bactérienne. *(réf: `cdc-conjunctivitis`)*

#### Red Flags (7)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `vision-pain-photophobia-911` | `urgent-911` | Baisse visuelle, photophobie ou douleur oculaire profonde — urgence ophtalmologique immédiate / 911. | `aafp-conjunctivitis-2024` |
| `trauma-chemical-zoster-911` | `urgent-911` | Traumatisme, brûlure chimique ou zona ophtalmique suspecté — urgence immédiate / 911 (rincer abondamment si chimique). | `cdc-conjunctivitis` |
| `contact-lens-keratitis-urgent` | `refer-md-same-day` | Risque de kératite sur lentilles cornéennes — retirer les lentilles immédiatement et examen urgent à la lampe à fente (optométriste/ophtalmologiste). | `aafp-conjunctivitis-2024` |
| `unilateral-or-mucopurulent-differential` | `refer-md-same-day` | Tableau unilatéral ou mucopurulent atypique pour une allergie — évaluer étiologie bactérienne, virale ou cornéenne le jour même. | `cdc-conjunctivitis` |
| `pediatric-under-2-referral` | `refer-md-same-day` | Enfant de moins de 2 ans — évaluation médicale requise. | `health-canada-dpd` |
| `vasoconstrictor-and-steroid-warning` | `pharmacist-caution` | Cesser les collyres vasoconstricteurs (hyperémie rebond / conjonctivite médicamenteuse) et proscrire tout corticoïde ophtalmique sans examen à la lampe à fente. | `aafp-conjunctivitis-2024` |
| `contact-lens-allergy-pause` | `pharmacist-caution` | Suspendre le port des lentilles cornéennes durant les symptômes aigus (ou attendre >= 15 min après un collyre avec conservateur; privilégier les larmes sans conservateur). | `aafp-conjunctivitis-2024` |

#### Decision Tree Outcomes (5)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence ophtalmique immédiate / 911 | Baisse visuelle, photophobie, douleur profonde, traumatisme, brûlure ou zona mettant en jeu le pronostic visuel. | `aafp-conjunctivitis-2024` |
| 20 | `refer-optometrist-urgent` | Référence urgente en optométrie / ophtalmologie (lentilles cornéennes) | Tout œil rouge douloureux ou inhabituel chez un porteur de lentilles cornéennes exige d’exclure d’urgence un ulcère ou une kératite infectieuse. | `aafp-conjunctivitis-2024` |
| 30 | `refer-md-same-day` | Évaluation médicale le jour même (tableau non allergique ou < 2 ans) | Présentation unilatérale, mucopurulente ou enfant < 2 ans nécessitant d’écarter une infection bactérienne, virale ou autre cause. | `cdc-conjunctivitis` |
| 40 | `initiate-therapy` | Amorcer un collyre à double action + larmes sans conservateur | Conjonctivite allergique bilatérale typique sans alarme : olopatadine ou kétotifène topique en 1re intention avec compresses froides. | `aafp-conjunctivitis-2024` |
| 90 | `observation-supportive` | Larmes artificielles sans conservateur, compresses froides et réévaluation | Lorsque le prurit bilatéral allergique est incertain, soutenir la surface oculaire et réévaluer rapidement en optométrie si persistance. | `cdc-conjunctivitis` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Olopatadine` | Ophthalmic drops | Olopatadine 0,1 % (1 goutte BID, >= 3 ans), 0,2 % (1 goutte DIE, >= 16 ans) ou 0,7 % (1 goutte DIE, >= 2 ans) dans chaque œil atteint | Pendant la saison allergique ou jusqu’à résolution | Médicament d’annexe I (sur ordonnance au Canada); antihistaminique H1 + stabilisateur des mastocytes à action rapide. Retirer les lentilles cornéennes avant l’instillation et attendre >= 10–15 min (mieux : pause des lentilles durant la poussée). | `health-canada-dpd` |
| `first-line` | all | `Ketotifen` | Ophthalmic drops | Kétotifène fumarate 0,025 % solution ophtalmique : 1 goutte dans chaque œil aux 8 à 12 heures (BID), dès 3 ans | Durant l’exposition allergique; réévaluer si aucune amélioration à 48–72 h ou si usage > 2 semaines | Option à double action accessible sans ordonnance (annexe II/III) mais admissible à la Règle 30 en conjonctivite allergique. Contient du BAK : retirer les lentilles avant l’usage. | `aafp-conjunctivitis-2024` |
| `supportive` | contact-lens | `Preservative-free artificial tears (Carboxymethylcellulose / Hyaluronic acid)` | Ophthalmic drops | 1 à 2 gouttes QID à au besoin dans chaque œil (fioles unidose ou flacon sans agent de conservation, réfrigérées au besoin) | En continu selon le confort oculaire | Rince et dilue mécaniquement les allergènes sans toxicité épithéliale; espacer d’au moins 5–10 min des gouttes médicamenteuses. Sûr en grossesse, allaitement et pédiatrie. | `aafp-conjunctivitis-2024` |
| `second-line` | all | `Cetirizine / Loratadine / Bilastine` | PO | Antihistaminique oral de 2e génération DIE (ex. cétirizine 10 mg, loratadine 10 mg, bilastine 20 mg) uniquement si rhinite allergique concomitante | Durant la poussée rhino-conjonctivale | Moins efficace et plus lent que les collyres pour les symptômes oculaires isolés; peut assécher le film lacrymal et majorer l’irritation sans larmes artificielles. | `aafp-conjunctivitis-2024` |
| `supportive` | all | `Avoid Naphazoline / Tetrahydrozoline / Unsupervised Ophthalmic Steroids` | Ophthalmic drops (counseling) | Proscrire l’usage prolongé de vasoconstricteurs (<= 3 j max ou à éviter) et ne jamais initier de corticoïde ophtalmique sans examen à la lampe à fente | Règle de sécurité permanente | Les vasoconstricteurs induisent une hyperémie rebond sévère (conjonctivite médicamenteuse); les corticoïdes non supervisés exposent au glaucome, cataracte et aggravation d’ulcère herpétique. | `aafp-conjunctivitis-2024` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Diminution nette du prurit et de la rougeur sans apparition de douleur, photophobie ni sécrétions purulentes. *Si non amélioré:* Orientation urgente vers un optométriste ou un médecin pour examen à la lampe à fente et révision diagnostique. *(réf: `aafp-conjunctivitis-2024`)*
- **2 semaines:** Tolérance du collyre, reprise sécuritaire éventuelle des lentilles et besoin d’un traitement saisonnier continu. *Si non amélioré:* Référer en optométrie/allergologie si symptômes réfractaires (kérato-conjonctivite vernale ou atopique à exclure). *(réf: `cdc-conjunctivitis`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cdc-conjunctivitis` | `CDC` | `2024-04-15` | [Conjunctivitis (Pink Eye) — Clinical Guidance and Treatment](https://www.cdc.gov/conjunctivitis/treatment/index.html) |
| `aafp-conjunctivitis-2024` | `AAFP` | `2024-08-15` | [Conjunctivitis: Diagnosis and Management (Am Fam Physician 2024;110(2):134-144)](https://www.aafp.org/pubs/afp/issues/2024/0800/conjunctivitis.html) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Collyres olopatadine et kétotifène](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-conjonctivite-allergique

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-conjonctivite-allergique --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-contraception-hormonale"></a>
### 7. `pl41-contraception-hormonale` — Contraception hormonale et transition post-COU (PL 41 / PL 67)

*EN Title:* Hormonal Contraception & Post-EC Transition (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-contraception-hormonale` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | sante-sexuelle, gynecologie, prevention |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INSPQ Protocole de contraception du Québec (2024), SOGC Canadian Contraception Consensus guidelines, Health Canada DPD monographs, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche structurée pour évaluer l’admissibilité à une contraception hormonale (combinée ou à progestatif seul), dépister les signes d’urgence thrombotique/hypertensive (ACHES), appliquer les contre-indications de catégorie 4 (INSPQ/OMS), gérer le délai de 5 jours post-ulipristal vs l’amorce rapide post-lévonorgestrel et encadrer le suivi de la pression artérielle à 3 mois.
- **Summary (EN):** Structured pathway to evaluate hormonal contraception eligibility (combined or progestin-only), screen ACHES/thrombotic/hypertensive emergencies, apply WHO/INSPQ Category 4 estrogen contraindications, manage the 5-day post-ulipristal delay versus quick-start after levonorgestrel EC, and schedule 3-month blood pressure follow-up.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence devant tout signe ACHES ou vasculaire aigu : douleur abdominale intense, douleur thoracique/dyspnée/hémoptysie (embolie pulmonaire), céphalée brutale ou déficit neurologique/visuel (AVC), œdème/douleur unilatérale du mollet (TVP) ou crise hypertensive (PA >= 180/120 mmHg).
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en présence d’effets indésirables modérés ou de saignements inhabituels sans signe d’alarme aigu.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous l’ancien cadre PL 41, le pharmacien pouvait prescrire une contraception hormonale à la suite d’une contraception orale d’urgence (max. 6 mois). Sous le PL 67 (décrets en vigueur le 2026-12-09), le pharmacien peut prescrire la contraception hormonale de façon autonome sans COU préalable jusqu’à 6 mois (plus prolongation jusqu’à 6 mois).
- **Prérequis (`pregnancy-excluded-and-counseling`):** Grossesse raisonnablement exclue (ou protocole d’amorce rapide avec contraception barrière et test à 3 semaines post-rapport non protégé). *(réf: `inspq-contraception-2024`)*
- **Prérequis (`bp-documented-for-chc`):** Mesure et consignation récente de la pression artérielle obligatoires avant toute prescription de contraceptif hormonal combiné (CHC) contenant un estrogène. *(réf: `inspq-contraception-2024`)*
- **Prérequis (`cat4-contraindication-screen`):** Vérification exhaustive des critères d’admissibilité médicale OMS/INSPQ (catégories 3 et 4) et des interactions inductrices enzymatiques avant la sélection de la méthode. *(réf: `sogc-contraception`)*
- **Exclusion légale (`cat4-estrogen-contraindications`):** Contre-indications absolues (catégorie 4) aux CHC : migraine avec aura, tabagisme >= 15 cig/j à >= 35 ans, PA >= 160/100 mmHg ou maladie vasculaire, antécédent de TEV/EP ou thrombophilie, post-partum < 21 j (prudence jusqu’à 42 j), cancer du sein, tumeur hépatique ou cirrhose décompensée. *(réf: `inspq-contraception-2024`)*
- **Exclusion légale (`cat4-all-hormonal-methods`):** Cancer du sein actuel ou antérieur, maladie hépatique sévère décompensée, tumeur hépatique ou saignement vaginal anormal non investigué : éviter toute contraception hormonale et référer au médecin. *(réf: `inspq-contraception-2024`)*
- **Exclusion légale (`post-ulipristal-immediate-block`):** Ne pas débuter ni reprendre un contraceptif progestatif (CHC, PPS ou DMPA) dans les 5 jours suivant la prise d’acétate d’ulipristal 30 mg (antagonisme pharmacologique réduisant l’efficacité de la COU). *(réf: `inspq-contraception-2024`)*

#### Red Flags (11)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `aches-or-vte-crisis` | `urgent-911` | Signe ACHES, soupçon de TVP/EP/AVC ou crise hypertensive — cesser immédiatement tout estroprogestatif et appeler le 911 / urgence. | `inspq-contraception-2024` |
| `pregnancy-or-unexplained-bleeding` | `refer-md-same-day` | Grossesse suspectée ou saignement vaginal inexpliqué — ne pas amorcer de contraception hormonale; orienter pour évaluation médicale. | `inspq-contraception-2024` |
| `breast-cancer-or-liver-cat4` | `refer-md-72h` | Cancer du sein, tumeur hépatique ou cirrhose sévère (catégorie 4 pour toute méthode hormonale) — référer pour option non hormonale (DIU au cuivre). | `inspq-contraception-2024` |
| `migraine-aura-chc-cat4` | `pharmacist-caution` | Migraine avec aura : CHC contre-indiqué (catégorie 4 — risque d’AVC). Opter pour une méthode sans estrogène (PPS, DMPA ou DIU). | `inspq-contraception-2024` |
| `smoker-35-plus-chc-cat4` | `pharmacist-caution` | Tabagisme >= 15 cig/j à >= 35 ans : CHC contre-indiqué (catégorie 4). Privilégier PPS, DMPA ou DIU et soutenir la cessation tabagique. | `inspq-contraception-2024` |
| `htn-160-100-or-vascular-cat4` | `refer-md-72h` | PA >= 160/100 mmHg ou maladie vasculaire : CHC formellement contre-indiqué (catégorie 4); évaluation médicale de l’HTA et méthode sans estrogène requises. | `inspq-contraception-2024` |
| `vte-thrombophilia-chc-cat4` | `pharmacist-caution` | Antécédent de TEV/EP ou thrombophilie : CHC contre-indiqué (catégorie 4). Privilégier PPS, DMPA ou DIU après validation du risque thrombotique. | `inspq-contraception-2024` |
| `postpartum-vte-chc-cat4` | `pharmacist-caution` | Post-partum < 21–42 jours : risque thromboembolique et d’allaitement contre-indiquant le CHC; amorcer plutôt PPS (ou DIU/DMPA selon moment). | `inspq-contraception-2024` |
| `enzyme-inducer-or-lamotrigine-interaction` | `pharmacist-caution` | Interaction majeure : les inducteurs enzymatiques réduisent l’efficacité des CHC/PPS (préférer DMPA 150 mg IM ou DIU); les estrogènes diminuent les taux de lamotrigine (éviter CHC). | `sogc-contraception` |
| `pediatric-menarche-specialist-check` | `pharmacist-caution` | Âge <= 13,9 ans : vérifier la ménarche, la confidentialité/consentement aux soins (14 ans au Québec) et assurer un suivi pédiatrique ou médical rapproché. | `sogc-contraception` |
| `perimenopause-vte-cv-review` | `pharmacist-caution` | Âge >= 50 ans : réévaluer le risque cardiovasculaire et thromboembolique lié aux estrogènes, les critères de périménopause et le passage vers une option sans estrogène ou l’arrêt contraceptif. | `sogc-contraception` |

#### Decision Tree Outcomes (11)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence médicale immédiate / 911 (signes ACHES / TEV / crise hypertensive) | Présence de symptômes évocateurs de thromboembolie veineuse, d’AVC, de complication hépatique ou d’urgence hypertensive. | `inspq-contraception-2024` |
| 20 | `refer-md-same-day` | Référence médicale (grossesse suspectée ou saignement inexpliqué) | La contraception hormonale doit être suspendue jusqu’à l’exclusion d’une grossesse ou l’investigation du saignement utérin. | `inspq-contraception-2024` |
| 30 | `refer-md-72h` | Orientation médicale (cancer du sein, atteinte hépatique sévère ou PA >= 160/100) | Contre-indication absolue à toute méthode hormonale (sein/foie) ou nécessité d’évaluation médicale de l’hypertension sévère tout en évitant les estrogènes. | `inspq-contraception-2024` |
| 35 | `adjust-therapy` | Différer l’amorce hormonale de 5 jours après l’acétate d’ulipristal | Pour préserver l’efficacité de l’ulipristal 30 mg, attendre au moins 5 jours (120 h) avant de débuter un CHC, une PPS ou le DMPA; utiliser des condoms durant ce délai et la période de protection initiale (7 j) puis faire un test de grossesse à 3 semaines. | `inspq-contraception-2024` |
| 40 | `refer-specialist` | Orientation pour pose de DIU (cuivre ou hormonal) ou implant | Méthode réversible de longue durée (LARC) privilégiée par la patiente ou indiquée en urgence (DIU au cuivre <= 7 jours post-rapport non protégé); assurer une méthode pont sécuritaire en attendant le rendez-vous. | `sogc-contraception` |
| 42 | `initiate-therapy` | Inducteur CYP3A4 ou lamotrigine : privilégier DMPA 150 mg IM ou DIU (PPS possible si lamotrigine seule) | Les inducteurs enzymatiques forts du CYP3A4 réduisent l’efficacité des CHC et des PPS : recommander DMPA 150 mg IM q12–13 sem. ou un DIU. Si lamotrigine seule sans inducteur CYP3A4, éviter les estrogènes et opter pour PPS, DMPA ou DIU. | `sogc-contraception` |
| 45 | `initiate-therapy` | Prescrire une méthode sans estrogène (PPS ou DMPA) — CHC contre-indiqué ou PPS/DMPA souhaitée | Contre-indication de catégorie 4 aux estrogènes (migraine avec aura, tabac >= 35 ans, antécédent TEV/EP ou post-partum récent) ou préférence sans estrogène (sans inducteur CYP3A4) : sélectionner PPS (noréthindrone/drospirénone) ou DMPA 150 mg IM. | `inspq-contraception-2024` |
| 50 | `test-then-treat` | Mesurer et documenter la pression artérielle avant d’amorcer un CHC | La prise de PA est un prérequis sécuritaire obligatoire avant la prescription d’estrogènes (CHC); une PPS peut être envisagée si la mesure ne peut être obtenue immédiatement. | `inspq-contraception-2024` |
| 55 | `initiate-therapy` | Amorce immédiate (Quick-Start) post-lévonorgestrel + condoms 7 jours | Contrairement à l’ulipristal, la contraception hormonale peut débuter le jour même après le lévonorgestrel 1,5 mg avec utilisation rigoureuse du condom pendant 7 jours et test de grossesse 3 semaines après le rapport non protégé. | `inspq-contraception-2024` |
| 90 | `initiate-therapy` | Amorcer le contraceptif hormonal combiné (durée <= 6 mois, suivi à 3 mois) | Aucune contre-indication de catégorie 3/4 identifiée et PA documentée conforme; remettre la méthode choisie (pilule, timbre ou anneau) avec explication de l’amorce rapide (7 j de condoms) ou au jour 1 des règles et des règles d’oubli. | `opq-pl67` |
| 95 | `test-then-treat` | Compléter le dépistage (PA, grossesse/saignement, catégories 3/4 OMS/INSPQ) avant d’amorcer un CHC | Données préalables incomplètes : documenter la pression artérielle, exclure une grossesse ou un saignement inexpliqué et vérifier les contre-indications aux estrogènes et interactions médicamenteuses avant toute prescription hormonale. | `inspq-contraception-2024` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Ethinyl estradiol / Levonorgestrel (or Desogestrel / Norgestimate / Drospirenone)` | PO | 1 comprimé PO à heure fixe chaque jour (schéma 21/7, 24/4 ou continu selon le produit et les objectifs cliniques) | Prescription initiale max. 6 mois (+ prolongation jusqu’à 6 mois sous PL 67) | Réservé aux patientes sans contre-indication de catégorie 4 aux estrogènes et avec PA < 140/90 mmHg. Amorce rapide : condoms x 7 jours (attendre 5 jours si ulipristal récent). | `inspq-contraception-2024` |
| `second-line` | adult | `Ethinyl estradiol / Norelgestromin patch or Ethinyl estradiol / Etonogestrel vaginal ring` | Transdermal / Vaginal | Timbre : 1 timbre/semaine x 3 semaines puis 1 semaine sans timbre; Anneau vaginal : 1 anneau pendant 21 jours puis 7 jours de retrait | Jusqu’à 6 mois (avec suivi à 3 mois) | Mêmes contre-indications de catégorie 4 que les COC; efficacité réduite du timbre rapportée à >= 90 kg; enseigner la conduite en cas de décollement ou d’expulsion. | `sogc-contraception` |
| `first-line` | lactation | `Norethindrone 0.35 mg or Drospirenone 4 mg (Progestin-Only Pill)` | PO | Noréthindrone 0,35 mg PO DIE en continu (sans pause) OU drospirénone 4 mg PO DIE (schéma 24/4) | Jusqu’à 6 mois (+ prolongation PL 67) | Option de choix si migraine avec aura, tabagisme >= 35 ans, post-partum/allaitement ou antécédent TEV. Fenêtre d’oubli très stricte de 3 h pour la noréthindrone (condoms 48 h si > 3 h) vs 24 h pour la drospirénone (condoms 7 j si retard > 24 h); vérifier K+ si drospirénone avec risques d’hyperkaliémie. | `inspq-contraception-2024` |
| `special-population` | adult | `Medroxyprogesterone acetate (DMPA)` | IM | 150 mg IM toutes les 12 à 13 semaines (fenêtre maximale de 14 semaines avant exclusion de grossesse et méthode d’appoint) | Renouvellement trimestriel (attestation d’administration OPQ requise si injecté en pharmacie) | Non affecté par les inducteurs enzymatiques hépatiques; attendre 5 jours après ulipristal avant l’injection; informer du retour parfois retardé de la fertilité et de la réversibilité de la baisse de densité minérale osseuse. | `sogc-contraception` |

#### Follow-Up Plan (3)

- **3 semaines après la COU ou retard menstruel > 7 jours:** Test de grossesse urinaire négatif confirmant l’efficacité de la COU et l’absence de grossesse avant la poursuite. *Si non amélioré:* Si test positif ou douteux, cesser immédiatement les hormones et orienter rapidement vers un suivi obstétrical ou clinique. *(réf: `inspq-contraception-2024`)*
- **3 mois après l’initiation:** Mesure de contrôle de la pression artérielle (< 140/90 mmHg sous CHC), vérification de l’adhésion, disparition des métrorragies d’adaptation et absence de céphalées/aura ou signes ACHES. *Si non amélioré:* Cesser le CHC et référer si PA >= 160/100 ou nouvelle migraine avec aura; ajuster le progestatif/dosage ou basculer vers PPS/DIU en cas d’intolérance persistante. *(réf: `inspq-contraception-2024`)*
- **6 mois (renouvellement PL 67) puis annuellement:** Réévaluation des critères de catégorie 3/4, mesure de PA annuelle, mise à jour du dépistage ITSS/col utérin et prolongation jusqu’à 6 mois additionnels si stable. *Si non amélioré:* Orienter vers le médecin ou l’IPS si apparition d’un nouveau facteur de risque cardiovasculaire ou désir de LARC. *(réf: `opq-pl67`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inspq-contraception-2024` | `INSPQ` | `2024-05-01` | [Protocole de contraception du Québec (mise à jour 2024)](https://www.inspq.qc.ca/sites/default/files/2024-05/3277-protocole-contraception-quebec-2024.pdf) |
| `sogc-contraception` | `SOGC` | `2017-04-01` | [SOGC Clinical Practice Guideline No. 329 — Canadian Contraception Consensus (Part 4 of 4): Combined Hormonal Contraception](https://doi.org/10.1016/j.jogc.2016.10.005) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Contraceptifs hormonaux et acétate d’ulipristal](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-contraception-hormonale

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-contraception-hormonale --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-contraception-orale-urgence"></a>
### 8. `pl41-contraception-orale-urgence` — Contraception orale d’urgence (PL 41 / PL 67)

*EN Title:* Emergency Oral Contraception (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-contraception-orale-urgence` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | sante-sexuelle, gynecologie, prevention |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INSPQ Protocole de contraception du Québec (2024), SOGC Emergency Contraception Clinical Practice Guidelines, Health Canada DPD monographs, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche pour prescrire la contraception d’urgence après rapport non protégé (<= 72 h, 72–120 h, > 120 h -> DIU au cuivre <= 7 j), orienter grossesse ectopique ou agression sexuelle (911/811/CAVAC + PPE VIH < 72 h), adapter selon poids/IMC et inducteurs CYP3A4, imposer le délai de 5 j post-ulipristal, gérer vomissements (< 2–3 h) et allaitement et fixer le test de grossesse à 3 semaines.
- **Summary (EN):** Structured pathway for emergency contraception after unprotected sex (<= 72 h, 72–120 h, > 120 h -> copper IUD <= 7 d), routing ectopic/sexual assault emergencies (911/811/CAVAC + HIV PEP < 72 h), tailoring by weight/BMI and CYP3A4 inducers, enforcing the 5-day post-ulipristal progestin delay, managing < 2–3 h vomiting and lactation, and scheduling a 3-week pregnancy test.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de douleur abdominale ou pelvienne aiguë intense, métrorragie inhabituelle ou syncope (grossesse ectopique), ou suite à une agression sexuelle aiguë (soins médicaux/médico-légaux, PPE VIH < 72 h et prophylaxie ITSS).
- **Info-Santé (811):** Orienter vers Info-Santé 811 (ou les centres désignés / CAVAC en contexte d’agression) pour un triage infirmier ou un soutien confidentiel hors des heures d’ouverture.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 41 (et déjà antérieurement au Québec), le pharmacien peut prescrire et servir de façon autonome une contraception orale d’urgence (lévonorgestrel ou acétate d’ulipristal) sans diagnostic médical ni ordonnance préalable. Sous le PL 67 (2026-12-09), il peut aussi amorcer directement une contraception hormonale continue sans exiger de COU préalable.
- **Prérequis (`upsi-within-120h-for-oral-ec`):** Rapport sexuel non protégé ou bris/oubli contraceptif survenu depuis <= 120 heures (5 jours) pour la COU orale, ou <= 7 jours (168 h) pour orientation urgente vers un DIU au cuivre. *(réf: `inspq-contraception-2024`)*
- **Prérequis (`no-known-pregnancy`):** Absence de grossesse connue (en cas d’incertitude sans retard prolongé, la COU ne nuit pas à une grossesse déjà implantée mais est inefficace si l’implantation a eu lieu). *(réf: `inspq-contraception-2024`)*
- **Exclusion légale (`established-pregnancy-or-ectopic`):** Grossesse confirmée ou retard menstruel prolongé évoquant une grossesse déjà implantée ou ectopique : effectuer un test de grossesse et orienter vers un suivi médical. *(réf: `inspq-contraception-2024`)*
- **Exclusion légale (`over-120h-oral-ineffective`):** Délai > 120 heures (5 jours) depuis l’exposition : la COU orale n’est plus efficace; orienter d’urgence pour pose d’un DIU au cuivre si <= 7 jours (168 h), sinon test de grossesse et suivi médical. *(réf: `inspq-contraception-2024`)*
- **Exclusion légale (`severe-hepatic-or-ulipristal-progestin-conflict`):** Insuffisance hépatique sévère ou asthme sévère mal maîtrisé sous corticoïdes oraux : éviter l’ulipristal; ne jamais amorcer de progestatif dans les 5 jours suivant l’ulipristal. *(réf: `health-canada-dpd`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `ectopic-or-sexual-assault-911` | `urgent-911` | Douleur pelvienne intense/ectopique suspectée ou agression sexuelle aiguë — diriger au 911 / urgence (soins médico-légaux, PPE VIH < 72 h, soutien CAVAC/811). | `inspq-contraception-2024` |
| `established-pregnancy-check` | `refer-md-same-day` | Grossesse connue ou retard menstruel prolongé — effectuer un test de grossesse avant toute COU et assurer le suivi médical. | `inspq-contraception-2024` |
| `window-121-to-168h-copper-iud` | `refer-md-same-day` | Délai > 120 heures (5 à 7 jours) : la COU orale n’est plus efficace; orienter le jour même pour pose urgente d’un DIU au cuivre (<= 7 jours). | `inspq-contraception-2024` |
| `window-over-168h-late` | `refer-md-72h` | Délai > 7 jours (168 h) : trop tard pour la COU orale et le DIU d’urgence; réaliser un test de grossesse (à >= 3 sem. post-rapport) et consulter. | `inspq-contraception-2024` |
| `cyp3a4-inducer-warning` | `pharmacist-caution` | Inducteur CYP3A4 : éviter l’ulipristal; privilégier le DIU au cuivre, sinon doubler la dose de lévonorgestrel à 3 mg PO x 1 (efficacité possiblement réduite). | `sogc-contraception` |
| `weight-bmi-reduced-lng-efficacy` | `pharmacist-caution` | Poids >= 70–75 kg ou IMC >= 25–30 : efficacité du lévonorgestrel diminuée; privilégier le DIU au cuivre ou l’ulipristal 30 mg (sans jamais refuser la COU orale si DIU indisponible). | `inspq-contraception-2024` |
| `recent-progestin-upa-antagonism` | `pharmacist-caution` | Progestatif pris dans les 5 derniers jours (ex. oubli de pilule) : risque d’antagonisme pharmacologique avec l’ulipristal; préférer le lévonorgestrel (<= 72 h) ou le DIU au cuivre. | `inspq-contraception-2024` |
| `hiv-pep-screen-72h` | `pharmacist-caution` | Risque d’exposition VIH < 72 h : amorcer ou référer d’urgence pour prophylaxie postexposition VIH (PPE) et dépistage ITSS sans retard. | `inspq-contraception-2024` |

#### Decision Tree Outcomes (9)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 / Hôpital (ectopique ou agression sexuelle aiguë) | Douleur abdominale aiguë ou agression sexuelle nécessitant des soins d’urgence, médico-légaux, PPE VIH < 72 h et soutien CAVAC/811. | `inspq-contraception-2024` |
| 20 | `refer-md-same-day` | Référence le jour même (grossesse à exclure ou DIU au cuivre 121–168 h) | Au-delà de 120 h (jusqu’à 7 j), seul le DIU au cuivre est efficace; en cas de retard menstruel important, exclure une grossesse en cours. | `inspq-contraception-2024` |
| 30 | `refer-md-72h` | Délai > 7 jours : test de grossesse et consultation médicale/contraceptive | Aucune méthode de contraception d’urgence n’agit au-delà de 7 jours; planifier un test de grossesse et une contraception continue si négatif. | `inspq-contraception-2024` |
| 35 | `refer-specialist` | Orientation rapide DIU au cuivre (<= 7 j) + COU orale pont immédiate si <= 120 h | Le DIU au cuivre est la contraception d’urgence la plus efficace (> 99 %) quel que soit le poids ou les inducteurs CYP3A4; remettre une COU orale immédiatement en cas d’attente pour la pose. | `inspq-contraception-2024` |
| 40 | `adjust-therapy` | Inducteur CYP3A4 : double dose de lévonorgestrel 3 mg PO x 1 (éviter ulipristal) + orienter DIU cuivre | Les inducteurs CYP3A4 réduisent fortement l’ulipristal; si le DIU au cuivre est refusé ou inaccessible, prescrire lévonorgestrel 3 mg PO (2 x 1,5 mg) en dose unique. | `sogc-contraception` |
| 50 | `initiate-therapy` | Prescrire acétate d’ulipristal 30 mg PO x 1 (72–120 h ou >= 70–75 kg) + délai 5 j progestatifs | Ulipristal 30 mg maintient son efficacité ad 120 h et reste supérieur au lévonorgestrel dès >= 70–75 kg / IMC >= 25 (sans progestatif ni inducteur CYP3A4 récent). Exiger 5 jours complets avant toute contraception hormonale. | `inspq-contraception-2024` |
| 55 | `refer-specialist` | 72–120 h avec progestatif récent (< 5 j) : orienter DIU cuivre (<= 7 j) ou avis clinique UPA vs LNG | Entre 72 et 120 h après un progestatif récent (< 5 j), l’ulipristal subit un antagonisme récepteur et le LNG perd en efficacité : le DIU au cuivre (<= 7 j) est fortement recommandé (ou évaluation clinique rapide pour le choix oral de secours). | `inspq-contraception-2024` |
| 60 | `initiate-therapy` | Prescrire lévonorgestrel 1,5 mg PO x 1 (<= 72 h) ou ulipristal 30 mg + amorce rapide possible | Dans les <= 72 h sans surpoids ni inducteur CYP3A4 (ou après oubli de pilule progestative/allaitement), le lévonorgestrel 1,5 mg est efficace et permet une reprise immédiate de la contraception hormonale (condoms 7 j). | `inspq-contraception-2024` |
| 90 | `test-then-treat` | Préciser l’heure d’exposition, le poids et les interactions avant de remettre la COU | Documenter sans délai les heures depuis le rapport (<= 72 h vs 72–120 h vs > 120 h), l’absence de douleur ectopique, le poids/IMC et les inducteurs CYP3A4 pour sélectionner la COU optimale. | `inspq-contraception-2024` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Ulipristal acetate` | PO | 30 mg PO en dose unique le plus tôt possible (jusqu’à 120 h / 5 jours) | 1 dose unique | OBLIGATOIRE : attendre 5 j (120 h) après l’ulipristal avant toute contraception hormonale + condoms 5 j + 7 j. Répéter si vomissement < 3 h. Éviter si inducteur CYP3A4 ou progestatif < 5 j. Allaitement : la monographie canadienne (ella) conseille de jeter le lait 7 j (ou préférer LNG <= 72 h), mais l’INSPQ 2024 permet de poursuivre sans interruption après une tétée. | `inspq-contraception-2024` |
| `first-line` | adult | `Levonorgestrel` | PO | 1,5 mg PO en dose unique le plus tôt possible (optimal <= 72 h; utilisable ad 120 h seulement si UPA/DIU impossible) | 1 dose unique | Efficacité réduite à >= 70–75 kg / IMC >= 25 et faible à >= 80 kg / IMC >= 30. Répéter la dose si vomissement < 2–3 h. Compatible avec l’allaitement sans interruption. Permet une amorce rapide (jour 0) d’un CHC/PPS avec condoms x 7 jours. | `inspq-contraception-2024` |
| `special-population` | adult | `Levonorgestrel (double dose for CYP3A4 inducers)` | PO | 3 mg PO en dose unique (2 comprimés de 1,5 mg) si prise d’inducteur CYP3A4 et DIU au cuivre impossible | 1 dose unique | Le DIU au cuivre demeure le choix optimal sous inducteur enzymatique; avertir que l’efficacité de la double dose reste moins certaine; répéter 3 mg si vomissement < 2–3 h. | `sogc-contraception` |
| `first-line` | all | `Copper Intrauterine Device (Cu-IUD referral)` | Intrauterine (clinic referral) | Orientation urgente pour insertion d’un DIU au cuivre dans les <= 7 jours (168 h) suivant le rapport non protégé | Efficacité d’urgence > 99 % + contraception continue 5 à 10 ans | Méthode de choix si délai > 72–120 h, poids >= 75–80 kg / IMC >= 30 ou inducteur CYP3A4; exclure infection pelvienne active/grossesse préalable; fournir COU orale en pont si <= 120 h. | `inspq-contraception-2024` |

#### Follow-Up Plan (1)

- **3 semaines après le rapport non protégé (ou retard menstruel > 7 jours):** Test de grossesse urinaire négatif confirmant l’efficacité de la COU (les règles peuvent être avancées ou retardées de quelques jours). *Si non amélioré:* Si test positif ou douteux, douleur pelvienne ou saignement anormal, orienter rapidement vers un suivi médical/obstétrical (exclure grossesse ectopique); si négatif, consolider la contraception continue. *(réf: `inspq-contraception-2024`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inspq-contraception-2024` | `INSPQ` | `2024-05-01` | [Protocole de contraception du Québec (mise à jour 2024)](https://www.inspq.qc.ca/sites/default/files/2024-05/3277-protocole-contraception-quebec-2024.pdf) |
| `sogc-contraception` | `SOGC` | `2015-10-01` | [SOGC Canadian Contraception Consensus (Part 1 of 4) — Chapter 3: Emergency Contraception (Black A et al., J Obstet Gynaecol Can 2015;37(10):936–942)](https://pubmed.ncbi.nlm.nih.gov/26606712/) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Lévonorgestrel et acétate d’ulipristal](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-contraception-orale-urgence

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-contraception-orale-urgence --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-dermatite-atopique"></a>
### 9. `pl41-dermatite-atopique` — Dermatite atopique / eczéma léger à modéré (PL 41 / PL 67)

*EN Title:* Mild-to-Moderate Atopic Dermatitis / Eczema (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-dermatite-atopique` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, allergologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from 2025 Canadian Consensus Guidelines for the Management of Atopic Dermatitis with Topical Therapies (Gooderham et al.), Health Canada DPD monographs, and OPQ Bill 67 framework. |

- **Summary (FR):** Démarche clinique pour évaluer les poussées de dermatite atopique, écarter l’eczéma herpétique, la cellulite et les atteintes sévères ou chez les < 2 ans, stratifier la puissance des dermocorticoïdes par région anatomique, intégrer les inhibiteurs de calcineurine et maintenir la barrière cutanée aux céramides.
- **Summary (EN):** Clinical pathway for atopic dermatitis flares: screen out eczema herpeticum, bacterial cellulitis, widespread severe flares, and infants < 2 years; stratify topical corticosteroid potency by anatomical site; integrate calcineurin inhibitors; and sustain daily ceramide emollient barrier therapy.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence en cas d’eczéma herpétique suspecté (bouquets rapides de vésicules monomorphes perforées, fièvre, léthargie, atteinte péri-oculaire), d’érythrodermie diffuse ou de sepsis sur cellulite.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture lors d’une poussée prurigineuse aiguë sans fièvre ni atteinte oculaire ou herpétique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** À compter du 2026-12-09 (Décret 1340-2026, PL 67), le pharmacien évalue et prescrit de façon autonome pour une poussée de dermatite atopique légère à modérée (>= 2 ans) avec dermocorticoïde faible à modéré sans l’ancien délai d’ordonnance <= 5 ans (requis avant le 2026-12-09). La dermatite atopique est une exception nommée à la Règle 30.
- **Prérequis (`mild-to-moderate-steroid-potency`):** Atteinte cutanée maîtrisable par un corticostéroïde topique de puissance faible à modérée sans besoin de puissance élevée ni d’agent systémique. *(réf: `opq-pl67`)*
- **Prérequis (`age-2-years-and-pl67-scope`):** Patient âgé de 2 ans ou plus; dès le 2026-12-09 (Décret 1340-2026), l’exigence PL 41 d’ordonnance antérieure <= 5 ans est levée (maintenue avant le 2026-12-09). *(réf: `canadian-ad-2025`)*
- **Exclusion légale (`pediatric-under-2-years`):** Nourrisson ou enfant de moins de 2 ans — évaluation médicale requise avant toute prescription de pharmacien. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`high-potency-or-systemic-disease`):** Poussée sévère étendue, plaques palmoplantaires épaisses exigeant une puissance élevée/très élevée ou besoin d’agent systémique/biologique/anti-JAK. *(réf: `canadian-ad-2025`)*
- **Exclusion légale (`herpetic-or-bacterial-superinfection`):** Eczéma herpétique, surinfection bactérienne (croûtes jaunâtres, pus, cellulite) ou doute diagnostique (psoriasis, gale, mycose). *(réf: `canadian-ad-2025`)*

#### Red Flags (6)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `eczema-herpeticum-emergency` | `urgent-911` | Suspicion d’eczéma herpétique (vésicules monomorphes rapides, fièvre, atteinte oculaire) — urgence médicale 911 / antiviral systémique immédiat. | `canadian-ad-2025` |
| `secondary-bacterial-cellulitis` | `refer-md-same-day` | Surinfection bactérienne ou cellulite secondaire suspectée — référence médicale le jour même. | `canadian-ad-2025` |
| `severe-widespread-flare` | `refer-md-72h` | Poussée sévère étendue ou érythrodermie — évaluation médicale pour stéroïde puissant, photothérapie ou traitement systémique. | `canadian-ad-2025` |
| `pediatric-under-2-referral` | `refer-md-72h` | Enfant âgé de moins de 2 ans — évaluation médicale pédiatrique recommandée pour confirmer le diagnostic et la posologie. | `health-canada-dpd` |
| `palmoplantar-high-potency-need` | `refer-md-72h` | Plaques palmoplantaires épaisses : nécessitent souvent un dermocorticoïde de puissance élevée hors plafond PL 41 — avis médical. | `opq-pl67` |
| `pregnancy-lactation-tcs-caution` | `pharmacist-caution` | Grossesse/allaitement : émollient quotidien en base; si TCS faible à modéré requis, appliquer en couche mince sans occlusion et nettoyer le mamelon après la tétée s’il est traité. | `health-canada-dpd` |

#### Clinical Calculators (1)

- **`ad-site-potency-triage` — Stratification par site anatomique et sévérité** (5 items, 3 risk bands) *(réf: `canadian-ad-2025`)*

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 — Eczéma herpétique ou sepsis | Risque viral disséminé ou atteinte oculaire menaçant la vision exigeant un traitement antiviral IV/oral urgent. | `canadian-ad-2025` |
| 20 | `refer-md-same-day` | Référence médicale le jour même — Infection secondaire | Présence de signes de cellulite ou d’impétiginisation secondaire nécessitant une antibiothérapie appropriée. | `canadian-ad-2025` |
| 30 | `refer-md-72h` | Référence médicale (< 2 ans, atteinte sévère ou palmoplantaire) | Enfant < 2 ans, poussée étendue ou plaques palmoplantaires nécessitant une puissance élevée ou une évaluation diagnostique. | `canadian-ad-2025` |
| 35 | `adjust-therapy` | Ajuster vers un inhibiteur de calcineurine (TCI) sans atrophie + véhicule adapté | Intolérance aux stéroïdes ou atteinte chronique visage/plis (>= 2 ans) : privilégier tacrolimus/pimécrolimus (ou relai proactif) avec véhicule adapté à la morphologie (crème si suintant, onguent si sec, lotion si cuir chevelu) et émollient aux céramides. | `canadian-ad-2025` |
| 38 | `initiate-therapy` | Amorcer corticothérapie topique adaptée au site et à la morphologie + émollient | Dès le 2026-12-09 (Décret 1340-2026), prise en charge autonome >= 2 ans sans délai de 5 ans : puissance faible (visage/plis) ou modérée (tronc/membres/cuir chevelu), véhicule adapté (crème suintante, onguent sec, lotion pileuse); Règle 30 couvre hydrocortisone 0,5 % MVL. | `canadian-ad-2025` |
| 40 | `initiate-therapy` | Amorcer corticothérapie topique adaptée au site + émollient quotidien (PL 67) | Patient >= 2 ans : dès le 2026-12-09 (Décret 1340-2026), l’exigence PL 41 <= 5 ans est levée (avant le 2026-12-09 sans Rx <= 5 ans, limiter à hydrocortisone 0,5 % MVL Règle 30 + émollients); choisir puissance faible (visage/plis) ou modérée (tronc/membres). | `canadian-ad-2025` |
| 50 | `observation-supportive` | Réparation de barrière aux céramides, Règle 30 (hydrocortisone 0,5 % MVL) et transition | En transition pré-2026-12-09 sans Rx <= 5 ans ou sans site précisé, amorcer l’émollient sans parfum et l’hydrocortisone 0,5 % MVL (exception nommée Règle 30 pour dermatite atopique) et confirmer l’admissibilité clinique. | `opq-pl67` |
| 90 | `observation-supportive` | Maintien quotidien par émollients sans parfum et suivi | Renforcer l’hydratation de la barrière cutanée et réévaluer l’évolution à 2–4 semaines. | `canadian-ad-2025` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Hydrocortisone / Desonide` | Topical cream or ointment | Hydrocortisone 0,5 % ou 1 % crème/onguent (ou désonide 0,05 %) en couche mince BID sur le visage ou les plis | 7 à 14 jours puis espacement à l’amélioration | Privilégier la crème dans les plis et au visage. Éviter toute application chronique sur les paupières (risque de glaucome et cataracte). | `canadian-ad-2025` |
| `first-line` | all | `Betamethasone valerate / Mometasone / Triamcinolone` | Topical cream, ointment, or lotion | Bétaméthasone valérate 0,05–0,1 % crème, mométasone 0,1 % crème DIE ou triamcinolone 0,1 % BID sur le tronc et les membres | 2 à 4 semaines pour la poussée aiguë | Choisir onguent pour plaques sèches épaissies, crème pour suintement aigu, lotion au cuir chevelu. Limiter à une puissance modérée sous la loi 41 (note : mométasone onguent = puissance élevée). | `canadian-ad-2025` |
| `second-line` | all | `Tacrolimus / Pimecrolimus` | Topical ointment or cream | Tacrolimus 0,03 % (2–15 ans) ou 0,1 % (>= 16 ans) onguent BID, ou pimécrolimus 1 % crème (>= 3 mois) BID sur zones sensibles | Jusqu’à résolution, puis maintien proactif 2–3 fois/semaine au besoin | Option sans stéroïde idéale au visage, paupières et plis (zéro atrophie). Sensation transitoire de chaleur les premiers jours. Contre-indiqué sur infection active. | `health-canada-dpd` |
| `supportive` | all | `Ceramide / Petrolatum emollient` | Topical cream or ointment | Application généreuse d’émollient sans parfum riche en céramides >= BID sur tout le corps (maintien continu) | Quotidien à long terme | Appliquer dans les 3 minutes suivant le bain tiède; espacer de 15–30 minutes de l’application du dermocorticoïde. | `canadian-ad-2025` |
| `supportive` | all | `Hydroxyzine / Diphenhydramine` | PO | Adjuvant ponctuel au coucher uniquement en cas d’insomnie liée au prurit (non systématique) | Court terme au coucher si nécessaire | Le prurit atopique est peu histaminergique : les antihistaminiques non sédatifs sont inefficaces. Alerte Santé Canada (QT/torsades) pour l’hydroxyzine : éviter si QT long, bradycardie ou hypokaliémie; plafonds 100 mg/j (50 mg/j si >= 65 ans; 2 mg/kg/j max 80 mg/j si <= 40 kg; éviter < 2 ans). Prudence sédation/effets anticholinergiques. | `health-canada-dpd` |

#### Follow-Up Plan (2)

- **7 jours:** Vérification précoce de l’atténuation du prurit/érythème, de la tolérance locale aux excipients et de l’absence de signe infectieux. *Si non amélioré:* Ajuster la formulation (excipient différent) si brûlure sans aggravation, vérifier l’observance et référer au médecin si aggravation ou infection. *(réf: `canadian-ad-2025`)*
- **2 à 4 semaines:** Résolution de la poussée permettant l’arrêt ou l’espacement du dermocorticoïde tout en poursuivant l’émollient quotidien (ou maintien proactif TCI). *Si non amélioré:* Référer vers un médecin ou dermatologue en cas de persistance après 2–4 semaines, de rechutes fréquentes ou de besoin d’inhibiteur de PDE4/JAK ou de traitement systémique. *(réf: `canadian-ad-2025`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `canadian-ad-2025` | `Dermatology and Therapy (Consensus canadien)` | `2025-04-25` | [Canadian Consensus Guidelines for the Management of Atopic Dermatitis with Topical Therapies (Gooderham MJ et al., Dermatol Ther 2025;15(6):1467-1485)](https://pmc.ncbi.nlm.nih.gov/articles/PMC12092898/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Corticostéroïdes topiques et inhibiteurs de calcineurine](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-dermatite-atopique

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-dermatite-atopique --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-dermatite-contact"></a>
### 10. `pl41-dermatite-contact` — Dermatite de contact allergique ou irritative (PL 41 / PL 67)

*EN Title:* Allergic or Irritant Contact Dermatitis (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-dermatite-contact` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, allergologie, premiere-ligne |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MedSask Minor Ailment and Self-Care Guidelines (Contact Dermatitis), Health Canada DPD topical corticosteroid monographs, and OPQ Bill 67 professional activities guide. |

- **Summary (FR):** Algorithme de triage pour différencier la dermatite de contact irritative de la forme allergique, dépister l’anaphylaxie, l’inhalation d’urushiol, l’œdème facial/oculaire ou l’atteinte > 20 % de la surface corporelle, guider l’éviction/lavage du déclencheur et prescrire un dermocorticoïde adapté au site.
- **Summary (EN):** Triage pathway separating irritant from allergic contact dermatitis, screening for anaphylaxis, urushiol smoke inhalation, facial/ocular swelling, or > 20% BSA involvement, guiding immediate allergen removal/washing, and selecting site-appropriate topical corticosteroids.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 en cas d’anaphylaxie (urticaire généralisée, angio-œdème oro-laryngé, bronchospasme), de détresse respiratoire après inhalation de fumée d’herbe à puce (urushiol) ou de brûlure chimique caustique.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en présence d’éruption localisée prurigineuse sans signe respiratoire, oculaire ou infectieux.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Évoluant du cadre PL 41 vers le Règlement sur l’amorce et la modification d’une thérapie médicamenteuse (annexe I, PL 31) puis les décrets PL 67 du 2026-12-09, le pharmacien peut évaluer une dermatite de contact allergique localisée et prescrire un dermocorticoïde de puissance faible à modérée.
- **Prérequis (`localized-allergic-contact-pattern`):** Atteinte localisée (<= 20 % surface corporelle) évocatrice d’une dermatite de contact sans signe d’infection ni œdème facial/oculaire/génital. *(réf: `medsask-minor-ailments`)*
- **Prérequis (`low-to-moderate-tcs-ceiling`):** Traitement topique limité aux corticostéroïdes de puissance faible à modérée adaptés à la minceur cutanée du site atteint. *(réf: `opq-pl67`)*
- **Exclusion légale (`extensive-bsa-or-facial-edema`):** Surface atteinte > 20 %, atteinte aiguë du visage/paupières/organes génitaux ou vésication sévère requérant une corticothérapie orale. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`systemic-fever-or-infection`):** Fièvre, malaise systémique, suintement purulent ou cellulite secondaire exigeant une prise en charge médicale le jour même. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`high-potency-steroid-required`):** Dermatite sévère des paumes/plantes ou plaques résistantes nécessitant un dermocorticoïde fluoré de puissance élevée. *(réf: `opq-pl67`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `anaphylaxis-or-smoke-inhalation` | `urgent-911` | Anaphylaxie ou inhalation de fumée d’urushiol (détresse respiratoire) — composer immédiatement le 911. | `medsask-minor-ailments` |
| `caustic-chemical-burn` | `urgent-911` | Brûlure chimique caustique aiguë — rincer abondamment à l’eau et obtenir une évaluation d’urgence / 911. | `medsask-minor-ailments` |
| `ocular-facial-genital-swelling` | `refer-md-same-day` | Œdème oculaire, facial ou génital aigu — évaluation médicale le jour même (corticothérapie orale souvent requise). | `medsask-minor-ailments` |
| `extensive-bsa-fever-infection` | `refer-md-same-day` | Atteinte > 20 % de la surface corporelle, fièvre systémique ou surinfection — référence médicale le jour même. | `medsask-minor-ailments` |
| `pediatric-under-2-referral` | `refer-md-72h` | Enfant âgé de moins de 2 ans — évaluation médicale pédiatrique requise avant toute corticothérapie topique. | `health-canada-dpd` |
| `refractory-past-7-days` | `refer-md-72h` | Absence d’amélioration après 7 jours malgré l’éviction du déclencheur — avis médical pour autre diagnostic ou tests épicutanés. | `medsask-minor-ailments` |
| `avoid-fluorinated-steroids-thin-skin` | `pharmacist-caution` | Visage, aines, aisselles ou plis : proscrire les corticostéroïdes fluorés ou de puissance élevée (risque d’atrophie, vergetures, dermatite périorale); limiter à l’hydrocortisone faible. | `health-canada-dpd` |
| `pregnancy-lactation-tcs-caution` | `pharmacist-caution` | Grossesse/allaitement : prioriser l’éviction et les compresses; si TCS requis, limiter à une puissance faible à modérée sur petite surface (nettoyer le mamelon avant la tétée). | `health-canada-dpd` |
| `ongoing-allergen-exposure` | `pharmacist-caution` | Déclencheur non encore lavé ou écarté : lavage cutané/textile immédiat et éviction stricte indispensables pour éviter l’échec thérapeutique. | `medsask-minor-ailments` |
| `palmoplantar-thick-skin-caution` | `pharmacist-caution` | Paumes/plantes : pénétration limitée des stéroïdes faibles/modérés; orienter vers un médecin si une puissance élevée s’avère nécessaire. | `opq-pl67` |

#### Clinical Calculators (1)

- **`contact-dermatitis-triage` — Score d’orientation irritative vs allergique et sévérité** (5 items, 3 risk bands) *(réf: `medsask-minor-ailments`)*

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 | Anaphylaxie, détresse respiratoire par fumée d’urushiol ou brûlure chimique caustique. | `medsask-minor-ailments` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Œdème oculaire, facial ou génital, surface > 20 %, fièvre ou surinfection bactérienne nécessitant souvent un traitement oral. | `medsask-minor-ailments` |
| 30 | `refer-md-72h` | Référence médicale — âge < 2 ans ou échec à 7 jours | Enfant < 2 ans ou éruption persistant au-delà de 7 jours malgré l’éviction : confirmation diagnostique, posologie pédiatrique sécuritaire ou tests épicutanés. | `medsask-minor-ailments` |
| 38 | `initiate-therapy` | Laver/écarter d’abord le déclencheur + amorcer corticostéroïde topique ciblé | Exposition toujours active (>= 2 ans, dermatite allergique <= 20 % BSA) : lavage immédiat peau/ongles/vêtements/animaux indispensable avec le TCS adapté au site (faible en pédiatrie ou zones minces) sinon récidive certaine. | `medsask-minor-ailments` |
| 40 | `initiate-therapy` | Amorcer corticostéroïde topique adapté au site + éviction | Dermatite de contact allergique localisée (<= 20 % BSA, >= 2 ans) sans signe d’alarme; choisir puissance faible non fluorée sur visage/aines/aisselles et en pédiatrie, ou modérée sur tronc/membres adultes. | `medsask-minor-ailments` |
| 50 | `observation-supportive` | Dermatite irritative : retrait du déclencheur et réparation de barrière | L’éviction des savons/solvants et les émollients épais priment; un stéroïde faible de courte durée peut apaiser l’inflammation résiduelle. | `medsask-minor-ailments` |
| 90 | `observation-supportive` | Mesures apaisantes, éviction et réévaluation à 7 jours | En cas de mécanisme incertain sans gravité, conseiller lavage doux, compresses fraîches et suivi clinique à 7 jours. | `medsask-minor-ailments` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Hydrocortisone / Desonide` | Topical cream | Hydrocortisone 0,5 % à 1 % crème (ou désonide 0,05 %) en couche mince BID sur visage, cou, aines ou aisselles | 7 à 14 jours maximum sur zones minces | Ne jamais appliquer de stéroïde fluoré ou puissant sur le visage, les paupières, les aines ou les aisselles (atrophie cutanée, télangiectasies, dermatite périorale, risque oculaire). | `health-canada-dpd` |
| `first-line` | adult | `Triamcinolone / Betamethasone valerate / Hydrocortisone valerate` | Topical cream or ointment | Triamcinolone 0,1 %, bétaméthasone valérate 0,05–0,1 % ou hydrocortisone valérate 0,2 % en couche mince BID sur tronc ou membres (adultes) | 7 à 14 jours | Restriction pédiatrique : chez l’enfant, limiter aux dermocorticoïdes de faible puissance (hydrocortisone 0,5–1 %) sur courte durée (avis MD si < 2 ans) afin d’éviter l’absorption/suppression surrénalienne. Crème si suintant, onguent si sec; éviter néomycine/bacitracine. | `medsask-minor-ailments` |
| `supportive` | all | `Aluminum acetate / Calamine / Colloidal oatmeal` | Topical compress or bath | Compresses humides d’acétate d’aluminium (Burow) 15–20 min TID pour assécher les vésicules suintantes; bains d’avoine colloïdale ou calamine | Jusqu’à assèchement des vésicules (3 à 7 jours) | Éviter les crèmes topiques de diphénhydramine ou de benzocaïne en raison d’un risque élevé d’allergie de contact secondaire. | `medsask-minor-ailments` |
| `supportive` | all | `Diphenhydramine / Hydroxyzine / Cetirizine` | PO | Usage nocturne ponctuel d’un antihistaminique sédatif uniquement si le prurit empêche le sommeil (efficacité antiprurigineuse directe limitée) | Quelques nuits au besoin | Le prurit de la dermatite de contact est non histaminergique : les antihistaminiques oraux de 2e génération n’améliorent pas l’éruption ni la démangeaison (sauf urticaire). Prudence anticholinergique, somnolence diurne, chutes et excitation pédiatrique avec les 1re génération. | `medsask-minor-ailments` |
| `special-population` | all | `Prednisone` | PO | Référence médicale pour schéma oral dégressif sur 14 à 21 jours si > 20 % BSA, visage/paupières/organes génitaux ou urushiol sévère | 14 à 21 jours avec décroissance progressive | Un arrêt trop rapide (ex. cure courte de 5–6 jours) entraîne fréquemment un rebond sévère de la dermatite à l’urushiol. | `medsask-minor-ailments` |

#### Follow-Up Plan (2)

- **7 jours:** Diminution nette de l’érythème et du prurit, assèchement des vésicules et confirmation que le déclencheur a été lavé et écarté. *Si non amélioré:* Rechercher une exposition cachée persistante (vêtements, chaussures, outils, pelage d’animal, transfert par les mains/ongles) et référer vers un médecin si aucune amélioration à 7 jours. *(réf: `medsask-minor-ailments`)*
- **14 jours:** Guérison complète permettant l’arrêt du dermocorticoïde et le maintien des mesures d’éviction. *Si non amélioré:* Référer vers un médecin ou allergologue/dermatologue pour réévaluation diagnostique ou tests épicutanés en cas de persistance ou récidive. *(réf: `medsask-minor-ailments`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `medsask-minor-ailments` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Contact Dermatitis (College of Pharmacy and Nutrition, University of Saskatchewan)](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies des corticostéroïdes topiques](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-dermatite-contact

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-dermatite-contact --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-diarrhee-voyageur"></a>
### 11. `pl41-diarrhee-voyageur` — Diarrhée du voyageur — Prévoyage et prise en charge (PL 41 / PL 67)

*EN Title:* Travellers' Diarrhea — Standby Therapy & Management (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-diarrhee-voyageur` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | medecine-des-voyages, gastroenterologie, infectiologie, prevention |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CATMAT Statement on Travellers' Diarrhea (CCDR 2015), INSPQ Santé-Voyage Guide, Health Canada fluoroquinolone safety notices, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche clinique en santé-voyage pour trier les signes de gravité (dysenterie, fièvre >= 38,5 °C, déshydratation sévère/choc, durée > 14 jours), prescrire le traitement de réserve prévoyage ou prendre en charge la diarrhée légère à modérée non compliquée : réhydratation orale (SRO), précautions du lopéramide et du sous-salicylate de bismuth, et choix entre azithromycine et ciprofloxacine selon la résistance régionale.
- **Summary (EN):** Travel-health clinical pathway for triaging severe alarm signs (dysentery, fever >= 38.5 °C, severe dehydration/shock, > 14 days duration), prescribing pre-travel standby kits or treating uncomplicated mild-to-moderate illness: oral rehydration salts (ORS), loperamide and bismuth subsalicylate contraindications, and azithromycin vs ciprofloxacin selection based on regional resistance.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de déshydratation sévère (anurie, hypotension, syncope orthostatique, confusion/léthargie, incapacité totale à boire), de diarrhée sanglante abondante avec instabilité ou de fièvre élevée avec prostration.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture si l’hydratation orale est tolérée sans instabilité hémodynamique ou pour planifier une évaluation médicale post-voyage.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le prolongement de la loi 41 et du projet de loi 67 (OPQ), le pharmacien peut évaluer le voyageur avant le départ ou au retour et prescrire une antibiothérapie de réserve ou ciblée ainsi que des mesures de réhydratation et de soutien lorsque les critères d’exclusion sont absents.
- **Prérequis (`travel-risk-or-uncomplicated-td-verified`):** Voyage prévu vers une destination à risque intermédiaire/élevé (trousse de réserve) ou diarrhée aiguë non sanglante et afébrile (<= 14 jours) sans signe de gravité. *(réf: `catmat-td-2015`)*
- **Prérequis (`resistance-and-safety-screened`):** Vérification de la destination (Asie du Sud/Sud-Est -> résistance aux fluoroquinolones), de l’âge, de la grossesse, des allergies et des interactions médicamenteuses (QT, cations, anticoagulants). *(réf: `inspq-sante-voyage`)*
- **Exclusion légale (`active-dysentery-high-fever-or-dehydration`):** Dysenterie active (selles sanglantes/mucopurulentes), fièvre >= 38,5 °C ou déshydratation sévère/instabilité : évaluation médicale immédiate ou urgence requise; proscrire le lopéramide. *(réf: `catmat-td-2015`)*
- **Exclusion légale (`persistent-over-14d-or-infant-under-2`):** Diarrhée persistant > 14 jours post-voyage (bilan parasitaire/coproculture requis) ou enfant < 2 ans (risque de déshydratation rapide et contre-indication du lopéramide) : orientation médicale. *(réf: `inspq-sante-voyage`)*
- **Exclusion légale (`post-travel-malaria-endemic-fever`):** Fièvre au retour d’une zone impaludée (< 3 mois) : considérer comme une urgence médicale pour éliminer d’abord un paludisme grave. *(réf: `inspq-sante-voyage`)*

#### Red Flags (7)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `post-travel-malaria-fever-911` | `urgent-911` | Fièvre au retour d’une zone impaludée (< 3 mois) — URGENCE 911 / hôpital pour frottis sanguin immédiat afin d’éliminer un paludisme à P. falciparum. | `inspq-sante-voyage` |
| `severe-dehydration-or-shock-911` | `urgent-911` | Déshydratation sévère, hypotension, confusion, anurie ou vomissements incoercibles — urgence 911 / hôpital immédiate. | `catmat-td-2015` |
| `active-dysentery-or-high-fever` | `refer-md-same-day` | Selles sanglantes (dysenterie) ou fièvre >= 38,5 °C — évaluation médicale le jour même (exclure paludisme si zone endémique) et INTERDICTION STRICTE du lopéramide. | `catmat-td-2015` |
| `infant-under-2-diarrhea` | `refer-md-same-day` | Enfant de moins de 2 ans — évaluation médicale rapide requise; le lopéramide et le sous-salicylate de bismuth sont strictement contre-indiqués. | `inspq-sante-voyage` |
| `persistent-diarrhea-over-14d` | `refer-md-72h` | Diarrhée persistant > 14 jours post-voyage — référence médicale pour recherche de parasites (Giardia, Cryptosporidium, Entamoeba) et coproculture. | `catmat-td-2015` |
| `bismuth-salicylate-contraindication` | `pharmacist-caution` | Éviter le sous-salicylate de bismuth (grossesse, < 18 ans / risque de syndrome de Reye, allergie AAS ou anticoagulant). | `catmat-td-2015` |
| `macrolide-allergy-qt-caution` | `pharmacist-caution` | Allergie aux macrolides ou risque d’allongement QT : éviter l’azithromycine; évaluer la ciprofloxacine (si adulte non enceinte hors Asie du Sud/Sud-Est) ou le bismuth/SRO, sinon référer. | `catmat-td-2015` |

#### Clinical Calculators (1)

- **`catmat-td-severity-and-antibiotic-index` — Indice CCMTMV de sévérité et d’indication antibiotique (Diarrhée du voyageur)** (4 items, 3 risk bands) *(réf: `catmat-td-2015`)*

#### Decision Tree Outcomes (9)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — déshydratation sévère, choc ou fièvre post-voyage en zone palustre | Instabilité hémodynamique, anurie, confusion ou fièvre au retour d’une zone impaludée (< 3 mois) : urgence hospitalière immédiate (réanimation IV / frottis palustre). | `catmat-td-2015` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (dysenterie, fièvre >= 38,5 °C ou âge < 2 ans) | Infection entérique invasive potentielle, besoin d’exclure un paludisme si fièvre au retour d’une zone à risque, ou risque élevé de déshydratation pédiatrique; proscrire le lopéramide. | `catmat-td-2015` |
| 30 | `refer-md-72h` | Référence médicale — diarrhée persistante > 14 jours (bilan parasitaire) | Au-delà de 14 jours, une parasitose (Giardia, Cryptosporidium, amibiase), une colite post-antibiotique ou une malabsorption post-infectieuse doit être explorée par coproculture et examen ovules/parasites. | `inspq-sante-voyage` |
| 35 | `refer-md-72h` | Référence médicale — allergie macrolide / QT avec Asie du Sud/Sud-Est, grossesse ou < 18 ans | L’azithromycine est contre-indiquée alors que les fluoroquinolones sont inefficaces (Asie du Sud/Sud-Est) ou contre-indiquées (grossesse, < 18 ans) : coordination médicale requise. | `catmat-td-2015` |
| 36 | `observation-supportive` | Diarrhée légère non compliquée — SRO et traitement symptomatique sans antibiotique | La diarrhée du voyageur légère guérit spontanément en 3 à 5 jours; l’antibiotique n’est pas requis. Privilégier SRO et lopéramide (ou sous-salicylate de bismuth si adulte éligible). | `catmat-td-2015` |
| 37 | `adjust-therapy` | Allergie macrolide / QT (adulte hors Asie, non enceinte) — alternative ciprofloxacine ou bismuth | Chez l’adulte >= 18 ans non enceinte voyageant hors Asie du Sud/Sud-Est : substituer l’azithromycine par ciprofloxacine (après vérification QT/tendon/allaitement) ou sous-salicylate de bismuth + SRO. | `catmat-td-2015` |
| 40 | `initiate-therapy` | Prescrire la trousse de réserve prévoyage (SRO + azithromycine +/- lopéramide/bismuth) | Évaluation prévoyage sans drapeau rouge ni allergie macrolide : fournir SRO, azithromycine de réserve et conseils d’amorce uniquement si diarrhée modérée à sévère. | `catmat-td-2015` |
| 50 | `initiate-therapy` | Traiter une diarrhée active modérée/sévère non sanglante et afébrile (SRO + azithromycine) | Diarrhée active <= 14 j perturbant les activités sans fièvre >= 38,5 °C, sang ni allergie macrolide : réhydratation orale et cure courte d’azithromycine. | `catmat-td-2015` |
| 95 | `test-then-treat` | Compléter le triage (contexte, drapeaux rouges, destination et âge) avant de prescrire | Évaluation incomplète : vérifier le contexte (prévoyage vs retour), exclure sang/fièvre >= 38,5 °C/déshydratation sévère/durée > 14 j et valider la destination avant toute prescription. | `catmat-td-2015` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `supportive` | all | `Oral rehydration salts (WHO low-osmolarity ORS)` | PO | Reconstituer 1 sachet selon le mode d’emploi dans 1 L d’eau potable/embouteillée; boire à petites gorgées fréquentes après chaque selle liquide | Toute la durée de la diarrhée | Mesure essentielle à tout âge, particulièrement chez le jeune enfant, la femme enceinte et l’aîné; jeter la solution après 24 h (ou 12 h à température ambiante). | `catmat-td-2015` |
| `first-line` | adult | `Azithromycin` | PO | 500 mg PO DIE x 3 jours OU dose unique de 1 000 mg PO x 1 (fractionnée si nausées; privilégier 3 j si dysenterie/fièvre en voyage) | 1 à 3 jours | Premier choix absolu pour l’Asie du Sud/Sud-Est (résistance du Campylobacter aux fluoroquinolones) et option privilégiée durant la grossesse si antibiothérapie requise; vérifier l’intervalle QT. | `catmat-td-2015` |
| `first-line` | pediatric | `Azithromycin` | PO | 10 mg/kg/jour PO DIE x 3 jours (>= 6 mois) | 3 jours | Option antibiotique privilégiée en pédiatrie; orienter rapidement vers un médecin si l’enfant est âgé de < 2 ans, très léthargique ou présente du sang/fièvre. | `inspq-sante-voyage` |
| `second-line` | adult | `Ciprofloxacin` | PO | 500 mg PO BID x 1 à 3 jours (ou 750 mg PO dose unique) — HORS Asie du Sud/Sud-Est uniquement | 1 à 3 jours | MISES EN GARDE SANTÉ CANADA : tendinopathie/rupture tendineuse, neuropathie périphérique, effets SNC, allongement QT, dysglycémie et photosensibilité; CONTRE-INDIQUÉ durant la grossesse et < 18 ans; espacer des cations (fer, calcium, magnésium, bismuth). | `catmat-td-2015` |
| `supportive` | adult | `Loperamide` | PO | 4 mg PO initialement, puis 2 mg PO après chaque selle liquide (max 8 mg/jour en automédication; max 16 mg/jour si prescrit) pendant <= 48 h | Max 48 heures | CONTRE-INDICATION ABSOLUE si fièvre >= 38,5 °C, selles sanglantes/dysenterie ou enfant < 2 ans; éviter chez < 12 ans sans avis médical. Cesser si aucune amélioration après 48 h ou douleur abdominale intense. | `catmat-td-2015` |
| `supportive` | adult | `Bismuth subsalicylate` | PO | Traitement léger : 524 mg (2 comprimés) PO q30–60 min PRN (max 8 doses/j); Prévention courte (< 3 sem.) : 524 mg PO QID aux repas et coucher | Max 2 jours (traitement) ou <= 3 semaines (prévention) | ÉVITER durant la grossesse, chez les < 18 ans (syndrome de Reye), en allergie à l’AAS/salicylés, sous anticoagulants ou en IR grave. Prévenir de la coloration noire bénigne des selles/langue (à distinguer d’un véritable méléna); espacer des fluoroquinolones. | `catmat-td-2015` |

#### Follow-Up Plan (2)

- **24 à 48 heures après le début du traitement:** Diminution de la fréquence des selles, tolérance adéquate des liquides oraux et apyrexie. *Si non amélioré:* Consulter un médecin sans délai si aggravation, apparition de sang/fièvre >= 38,5 °C, signes de déshydratation ou persistance > 48 h malgré l’antibiothérapie. *(réf: `catmat-td-2015`)*
- **Au retour ou si durée > 14 jours:** Résolution complète des symptômes digestifs et absence de fièvre dans les 3 mois suivant le retour d’une zone tropicale. *Si non amélioré:* Orientation médicale pour examen des selles (parasites/culture) si > 14 jours; urgence immédiate si fièvre post-voyage en zone impaludée. *(réf: `inspq-sante-voyage`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `catmat-td-2015` | `CCMTMV / ASPC` | `2015-11-05` | [Déclaration sur la diarrhée du voyageur — Comité consultatif de la médecine tropicale et de la médecine des voyages](https://www.canada.ca/en/public-health/services/reports-publications/canada-communicable-disease-report-ccdr/monthly-issue/2015-41/ccdr-volume-41-11-november-5-2015/ccdr-volume-41-11-november-5-2015-statement-travellers-diarrhea.html) |
| `inspq-sante-voyage` | `INSPQ` | `2025-01-01` | [Guide d’intervention santé-voyage — Diarrhée du voyageur](https://www.inspq.qc.ca/sante-voyage/guide) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-diarrhee-voyageur

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-diarrhee-voyageur --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-dysmenorrhee-primaire"></a>
### 12. `pl41-dysmenorrhee-primaire` — Dysménorrhée primaire (PL 41 / PL 67)

*EN Title:* Primary Dysmenorrhea (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-dysmenorrhee-primaire` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | gynecologie, douleur, sante-feminine |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from SOGC Primary Dysmenorrhea Clinical Practice Guidelines, INESSS NSAID utilization algorithm (Algorithme AINS), Health Canada DPD safety warnings, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche structurée pour prendre en charge les crampes menstruelles cycliques typiques (dysménorrhée primaire), dépister les urgences (grossesse ectopique, AIP, abdomen aigu -> 911), écarter les drapeaux rouges de dysménorrhée secondaire (début > 25 ans, dyspareunie, ménorragies, saignement intermenstruel, échec AINS/CHC) et optimiser les AINS programmés dès le début des règles avec protection GI/rénale/grossesse >= 20 sem., chaleur locale et suivi à 1–3 cycles.
- **Summary (EN):** Structured pathway for primary dysmenorrhea: triage emergencies (ectopic pregnancy, PID, acute abdomen -> 911), screen out secondary dysmenorrhea red flags (new onset > 25 yr, dyspareunia, heavy menorrhagia, intermenstrual bleeding, NSAID/CHC failure), initiate scheduled NSAIDs at or just before menses onset with GI/renal/pregnancy >= 20 wk warnings, pair local heat/exercise, and follow up at 1–3 cycles.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence en présence de douleur abdominale ou pelvienne unilatérale brutale avec retard menstruel ou syncope (grossesse ectopique), défense/rebond abdominal, fièvre élevée avec frissons (AIP/appendicite) ou hémorragie vaginale massive.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en présence de douleur menstruelle modérée sans fièvre, retard de règles ni signe péritonéal.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 41 (2015), le pharmacien pouvait prescrire un AINS d’ordonnance (ex. naproxène ou acide méfénamique) pour la dysménorrhée primaire si la patiente avait un diagnostic médical et une ordonnance datant de <= 2 ans. Sous le PL 67 (2026-12-09), l’évaluation et la prescription autonomes s’appliquent dès qu’une cause secondaire est écartée.
- **Prérequis (`cyclic-menstrual-cramping-onset`):** Crampes sus-pubiennes cycliques typiques débutant dans les heures précédant ou suivant le flux menstruel, durant 48–72 heures, avec histoire débutant peu après la ménarche (<= 25 ans). *(réf: `sogc-guidelines`)*
- **Prérequis (`prior-dx-2yr-pl41-transition`):** Sous le PL 41 antérieur au 2026-12-09, ordonnance antérieure <= 2 ans requise pour un AINS d’ordonnance; sous le PL 67, l’amorce autonome s’applique selon l’algorithme AINS de l’INESSS. *(réf: `opq-pl67`)*
- **Exclusion légale (`secondary-dysmenorrhea-red-flags`):** Apparition inaugurale après 25 ans, douleur progressive ou hors menstruations, dyspareunie profonde, ménorragies abondantes avec caillots/anémie ou saignements intermenstruels/post-coïtaux : référer pour évaluation (endométriose, adénomyose, fibromes). *(réf: `sogc-guidelines`)*
- **Exclusion légale (`nsaid-absolute-contraindications`):** Ulcère peptique/hémorragie digestive active, ClCr < 30 mL/min, insuffisance cardiaque ou hépatique sévère, allergie AINS/asthme à l’AAS ou grossesse (notamment >= 20 semaines) : proscrire les AINS. *(réf: `inesss-ains`)*
- **Exclusion légale (`refractory-to-nsaids-and-chc`):** Douleur menstruelle ne répondant pas à un AINS bien pris à dose optimale (+/- contraception hormonale) après 3 cycles consécutifs : orientation médicale/gynécologique requise. *(réf: `sogc-guidelines`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `ectopic-pid-or-acute-abdomen` | `urgent-911` | Suspicion de grossesse ectopique, d’AIP ou d’abdomen aigu — composer immédiatement le 911 / urgence. | `sogc-guidelines` |
| `new-onset-after-25` | `refer-md-72h` | Début à > 25 ans — évaluation gynécologique requise pour exclure une cause secondaire (fibromes, endométriose, adénomyose). | `sogc-guidelines` |
| `dyspareunia-flag` | `refer-md-72h` | Dyspareunie profonde ou douleur hors menstruations — orientation médicale requise (endométriose ou pathologie pelvienne). | `sogc-guidelines` |
| `abnormal-bleeding-flag` | `refer-md-same-day` | Saignements intermenstruels ou post-coïtaux — examen pelvien et bilan médical requis. | `sogc-guidelines` |
| `heavy-menorrhagia-anemia` | `refer-md-72h` | Ménorragies importantes ou signes d’anémie — bilan martial/hémoglobine et investigation utérine requis. | `sogc-guidelines` |
| `refractory-to-nsaids-chc` | `refer-md-72h` | Échec aux AINS bien pris ou aux CHC (>= 3 cycles) — référer pour bilan d’endométriose ou évaluation gynécologique. | `sogc-guidelines` |
| `pregnancy-avoid-nsaids` | `refer-md-same-day` | Grossesse confirmée ou possible : proscrire les AINS (risque rénal fœtal/oligohydramnios dès >= 20 sem. et canal artériel) et évaluer médicalement toute douleur pelvienne. | `health-canada-dpd` |
| `nsaid-contraindication-alert` | `pharmacist-caution` | Contre-indication GI, rénale, CV ou allergique aux AINS : proscrire les AINS, privilégier chaleur locale/acétaminophène ou discuter contraception hormonale (PL 67). | `inesss-ains` |
| `gi-risk-ppi-gastroprotection` | `pharmacist-caution` | Risque gastro-intestinal accru sous AINS (antécédent d’ulcère, âge avancé, ISRS ou corticoïde) : associer une gastroprotection par IPP durant l’AINS ou privilégier acétaminophène / contraception hormonale. | `inesss-ains` |
| `hormonal-contraception-option-desired` | `pharmacist-caution` | Patiente intéressée par une contraception hormonale : évaluer CHC, PPS ou DIU-LNG (très efficaces sur la dysménorrhée primaire) selon le protocole de contraception PL 67. | `sogc-guidelines` |

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 / Hôpital — Ectopique, AIP ou abdomen aigu | Douleur brutale unilatérale, retard menstruel, syncope, fièvre ou signes péritonéaux nécessitant une évaluation hospitalière immédiate. | `sogc-guidelines` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (grossesse ou saignement intermenstruel/post-coïtal) | Toute grossesse ou métrorragie inhabituelle exclut la dysménorrhée primaire simple et interdit les AINS. | `sogc-guidelines` |
| 30 | `refer-md-72h` | Référence médicale — Suspicion de dysménorrhée secondaire | Début > 25 ans, dyspareunie, ménorragies sévères ou échec aux AINS/CHC après 3 cycles exigent une échographie pelvienne ou un avis gynécologique. | `sogc-guidelines` |
| 40 | `adjust-therapy` | AINS contre-indiqués — Chaleur locale, acétaminophène ou contraception hormonale | Lorsque les AINS sont contre-indiqués (ulcère, ClCr < 30, allergie AINS, anticoagulant), recommander la chaleur locale/exercice, l’acétaminophène ou évaluer une contraception hormonale. | `inesss-ains` |
| 50 | `initiate-therapy` | Amorcer un AINS programmé dès le début des règles + chaleur locale (suivi 1–3 cycles) | Dysménorrhée primaire typique sans drapeau rouge ni contre-indication aux AINS : prescrire ibuprofène, naproxène ou acide méfénamique en prises régulières 2–3 j dès le début des règles (avec IPP si risque GI; évaluer contraception hormonale si souhaitée). | `sogc-guidelines` |
| 60 | `initiate-therapy` | AINS MVL programmé (ibuprofène/naproxène) ou amorce autonome PL 67 (dès 2026-12-09) | Sans ordonnance antérieure <= 2 ans avant le 2026-12-09, utiliser l’ibuprofène ou le naproxène MVL à dose régulière (Règle 30) dès le début des règles; dès le 2026-12-09 (PL 67), prescription autonome d’AINS ou contraception hormonale si souhaitée. | `opq-pl67` |
| 90 | `test-then-treat` | Compléter le dépistage de dysménorrhée secondaire et des risques AINS | Vérifier l’absence de grossesse, les drapeaux rouges secondaires (âge > 25 ans, dyspareunie, saignement anormal) et les contre-indications GI/rénales aux AINS avant de traiter. | `inesss-ains` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Ibuprofen` | PO | 400 mg PO q4–6h en prise régulière dès les premières crampes ou le début des règles (jusqu’à 600 mg q6h sur ordonnance) | 2 à 3 premiers jours du cycle menstruel | Prendre avec aliments; bloquer tôt la synthèse des prostaglandines. Éviter si ulcère actif, ClCr < 30 mL/min, HTA/IC non maîtrisée ou grossesse (strictement proscrit >= 20 sem.). | `sogc-guidelines` |
| `first-line` | adult | `Naproxen / Naproxen sodium` | PO | Naproxène 500 mg PO dose initiale puis 250 mg q6–8h ou 500 mg q12h régulier (ou naproxène sodique 550 mg puis 275 mg q6–8h / 550 mg q12h) | 2 à 3 premiers jours des règles | Demi-vie longue permettant un schéma q12h pratique (utile contre les crampes nocturnes); profil CV plus neutre parmi les AINS, mais mêmes précautions GI, rénales et grossesse >= 20 sem. | `inesss-ains` |
| `second-line` | adult | `Mefenamic acid` | PO | 500 mg PO dose initiale dès le début des règles ou douleurs, puis 250 mg PO q6h avec aliments | 2 à 3 jours (ne jamais dépasser 7 jours) | Option utile si ménorragie légère associée ou réponse partielle à l’ibuprofène/naproxène; cesser si diarrhée ou éruption; proscrire en insuffisance rénale, ulcère et grossesse. | `sogc-guidelines` |
| `supportive` | adult | `Acetaminophen` | PO | 500 à 1000 mg PO q4–6h au besoin (lorsque les AINS sont contre-indiqués) | Durant les 2 à 3 jours douloureux | Moins efficace que les AINS car n’inhibe pas les prostaglandines utérines périphériques; associer chaleur locale ou évaluer une contraception hormonale selon le protocole dédié. | `sogc-guidelines` |

#### Follow-Up Plan (1)

- **Après 1 à 3 cycles menstruels:** Réduction marquée des crampes et reprise des activités quotidiennes avec prise précoce et régulière de l’AINS (sans effets GI ou rénaux). *Si non amélioré:* Envisager un changement d’AINS ou une contraception hormonale (COC, PPS, DIU-LNG) si éligible, ou référer au médecin/gynécologue après 3 cycles d’échec pour investiguer une dysménorrhée secondaire (endométriose). *(réf: `sogc-guidelines`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `sogc-guidelines` | `SOGC` | `2017-05-01` | [SOGC Clinical Practice Guideline No. 345 — Primary Dysmenorrhea Consensus Guideline (J Obstet Gynaecol Can 2017;39(7):585–595)](https://doi.org/10.1016/j.jogc.2016.12.023) |
| `inesss-ains` | `INESSS` | `2010-03-31` | [Algorithme d’utilisation des anti-inflammatoires non stéroïdiens (AINS)](https://www.inesss.qc.ca/publications/repertoire-des-publications/publication/algorithme-dutilisation-des-anti-inflammatoires-non-steroidiens.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Ibuprofène, naproxène, acide méfénamique et avis AINS grossesse](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-dysmenorrhee-primaire

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-dysmenorrhee-primaire --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-dyspepsie-reflux"></a>
### 13. `pl41-dyspepsie-reflux` — Dyspepsie et reflux gastro-œsophagien (RGO) — PL 41 / PL 67

*EN Title:* Dyspepsia and Gastroesophageal Reflux (GERD) — Bill 41 / Bill 67

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-dyspepsie-reflux` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | gastroenterologie, soins-primaires, geriatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS 2016 report on optimal long-term use of proton pump inhibitors, Deprescribing.org PPI deprescribing algorithm (Farrell et al. 2017), and OPQ Bill 67 / Bill 41 professional framework. |

- **Summary (FR):** Triage clinique de la dyspepsie et du RGO chez l’adulte afin d’exclure d’emblée un syndrome coronarien aigu (911) et les signaux d’alarme digestifs (dont apparition inaugurale > 55–60 ans), d’encadrer antiacides, alginates, anti-H2 (ajustement ClCr < 50 mL/min) ou IPP de courte durée (revue clopidogrel/CYP2C19 et risques à long terme) et d’amorcer la déprescription selon l’INESSS et Deprescribing.org.
- **Summary (EN):** Clinical triage of adult dyspepsia and GERD to rule out acute coronary syndrome (911) and GI alarm signs (including new onset > 55–60 yr), guide antacids, alginates, H2RAs (famotidine CrCl < 50 adjustment), or short-course PPIs (clopidogrel/CYP2C19 and long-term harm review), and structure PPI deprescribing tapers per INESSS and Deprescribing.org.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de douleur ou oppression thoracique rétrosternale (surtout à l’effort ou irradiant au bras/mâchoire/dos), dyspnée, diaphorèse, syncope, hématémèse, méléna ou vomissements incoercibles.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture lorsque les signaux d’urgence cardiaque ou hémorragique sont absents.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Issu du cadre PL 41/PL 31 et réconcilié avec le PL 67 et les normes de l’OPQ, ce protocole encadre l’évaluation du reflux et de la dyspepsie bénigne sans drapeau rouge, la prescription ou l’ajustement d’un traitement antisécrétoire ciblé, l’ajustement rénal de la famotidine et la déprescription structurée des IPP.
- **Prérequis (`adult-typical-gerd-or-dyspepsia`):** Adulte (>= 18 ans) présentant pyrosis typique, régurgitation acide ou inconfort épigastrique sans signe d’alarme cardiovasculaire ni digestif. *(réf: `inesss-ipp-2016`)*
- **Prérequis (`ddi-renal-and-indication-screened`):** Vérification de l’usage d’AINS, d’une interaction clopidogrel/CYP2C19, de la fonction rénale (ClCr < 50 mL/min pour famotidine) et de la pertinence d’une déprescription IPP. *(réf: `deprescribing-ppi`)*
- **Exclusion légale (`cardiac-chest-pain-mimic`):** Douleur thoracique rétrosternale suspecte d’ischémie cardiaque, dyspnée, sueurs froides ou malaise syncopal (urgence 911 — ne jamais présumer un RGO sans bilan). *(réf: `inesss-ipp-2016`)*
- **Exclusion légale (`upper-gi-alarm-signs`):** Signaux d’alarme digestifs : dysphagie, odynophagie, hématémèse, méléna, perte de poids involontaire, anémie ferriprive ou vomissements persistants. *(réf: `inesss-ipp-2016`)*
- **Exclusion légale (`new-onset-over-55-60`):** Apparition inaugurale (nouvelle) de dyspepsie ou de reflux non investigué chez un adulte âgé de > 55 à 60 ans (endoscopie / avis médical requis). *(réf: `inesss-ipp-2016`)*
- **Exclusion légale (`continuous-ppi-protective-indications`):** Ne pas déprescrire un IPP en autonomie si œsophage de Barrett, œsophagite sévère (grade C/D), antécédent d’ulcère hémorragique ou prise chronique d’AINS à haut risque. *(réf: `deprescribing-ppi`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `cardiac-acs-emergency` | `urgent-911` | Douleur thoracique suspecte de syndrome coronarien aigu — urgence médicale immédiate / 911. | `inesss-ipp-2016` |
| `gi-bleed-obstruction-911` | `urgent-911` | Hématémèse, méléna ou vomissements persistants — urgence digestive immédiate / 911. | `inesss-ipp-2016` |
| `gi-alarm-dysphagia-weight-anemia` | `refer-md-same-day` | Signaux d’alarme digestifs (dysphagie, odynophagie, amaigrissement, anémie ferriprive) — référence médicale urgente pour endoscopie. | `inesss-ipp-2016` |
| `pediatric-under-18` | `refer-md-same-day` | Patient < 18 ans — la dyspepsie et le RGO pédiatriques exigent une évaluation médicale. | `opq-pl67` |
| `age-over-55-check-new-onset` | `pharmacist-caution` | Âge > 55 ans : confirmer qu’il ne s’agit pas de symptômes inauguraux non investigués nécessitant une endoscopie. | `inesss-ipp-2016` |
| `clopidogrel-cyp2c19-interaction` | `pharmacist-caution` | Interaction clopidogrel/CYP2C19 : éviter l’oméprazole et l’ésoméprazole (préférer pantoprazole/rabéprazole ou anti-H2). | `inesss-ipp-2016` |
| `renal-famotidine-adjustment` | `pharmacist-caution` | ClCr < 50 mL/min : réduire la dose de famotidine de 50 % ou espacer q36–48 h (risque de confusion) et éviter les antiacides Mg/Al en IRC sévère. | `inesss-ipp-2016` |
| `barrett-or-chronic-nsaid-keep-ppi` | `pharmacist-caution` | Indication protectrice continue (Barrett, œsophagite grade C/D, ulcère hémorragique ou AINS à risque) : ne pas interrompre l’IPP sans avis médical. | `deprescribing-ppi` |
| `nsaid-ulcerogenic-exposure-caution` | `pharmacist-caution` | Prise régulière d’AINS, AAS, corticostéroïde ou bisphosphonate — évaluer l’arrêt d’un AINS non essentiel ou le maintien d’une gastroprotection IPP avant toute déprescription. | `inesss-ipp-2016` |
| `pregnancy-gerd-stepped-caution` | `pharmacist-caution` | Grossesse ou allaitement — approche graduée : mesures de vie + carbonate de calcium/alginate -> famotidine -> oméprazole; ÉVITER sous-salicylate de bismuth et bicarbonate de sodium. | `inesss-ipp-2016` |

#### Clinical Calculators (1)

- **`upper-gi-alarm-and-age-screen` — Dépistage des signaux d’alarme et d’âge (> 55–60 ans)** (5 items, 3 risk bands) *(réf: `inesss-ipp-2016`)*

#### Decision Tree Outcomes (10)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate aux urgences / 911 (SCA ou hémorragie digestive) | Douleur thoracique évocatrice de syndrome coronarien aigu ou saignement/obstruction digestive haute nécessitant les urgences sans délai. | `inesss-ipp-2016` |
| 20 | `refer-md-same-day` | Référence médicale prioritaire (signaux d’alarme ou < 18 ans) | Dysphagie, odynophagie, amaigrissement, anémie ferriprive ou âge < 18 ans exigeant une évaluation médicale. | `inesss-ipp-2016` |
| 25 | `refer-md-72h` | Référence médicale pour symptômes inauguraux > 55–60 ans | Apparition récente de dyspepsie ou de reflux chez un adulte > 55 ans non investigué exigeant d’écarter une pathologie œsogastrique. | `inesss-ipp-2016` |
| 32 | `observation-supportive` | Maintien de la gastroprotection IPP et suivi des risques à long terme | Présence d’œsophage de Barrett, d’œsophagite grade C/D, d’antécédent d’ulcère hémorragique ou d’exposition chronique aux AINS/ulcérogènes : ne pas déprescrire l’IPP sans avis médical. | `deprescribing-ppi` |
| 38 | `adjust-therapy` | Amorcer un plan de déprescription IPP (réduction de dose, prise au besoin ou arrêt) | Cure IPP >= 4–8 sem complétée après exclusion confirmée de Barrett/grade C-D/ulcère et d’exposition chronique AINS/ulcérogène : appliquer la déprescription (Règle 33) en gérant le rebond acide. | `deprescribing-ppi` |
| 39 | `test-then-treat` | Vérifier l’indication IPP (Barrett, grade C/D, ulcère, AINS) avant toute déprescription | Sous IPP au long cours avec statut Barrett/œsophagite sévère ou exposition AINS/ulcérogène non documenté : confirmer l’indication initiale avant d’amorcer un sevrage. | `deprescribing-ppi` |
| 42 | `initiate-therapy` | RGO de grossesse/allaitement — traitement gradué sécuritaire (CaCO3/alginate -> famotidine -> oméprazole) | En grossesse/allaitement sans signal d’alarme : mesures hygiéno-diététiques et carbonate de calcium/alginate en 1re ligne, famotidine puis oméprazole si persistance; proscrire bismuth et NaHCO3. | `inesss-ipp-2016` |
| 45 | `initiate-therapy` | Amorcer anti-H2 (ajusté ClCr) ou IPP courte durée (4–8 sem) + mesures de vie | Symptômes fréquents (>= 2 j/semaine) sans signal d’alarme; choisir anti-H2 ou IPP 4–8 semaines (pantoprazole/rabéprazole si clopidogrel) avec réévaluation planifiée. | `inesss-ipp-2016` |
| 55 | `initiate-therapy` | Antiacides/alginates ou anti-H2 au besoin et correction des facteurs déclencheurs | Pyrosis ou dyspepsie occasionnelle (< 2 j/semaine); privilégier un soulagement rapide sans suppression acide continue. | `inesss-ipp-2016` |
| 90 | `observation-supportive` | Mesures hygiéno-diététiques, révision des AINS et suivi à 2–4 semaines | En l’absence de drapeau rouge, optimiser les mesures non pharmacologiques, cesser tout AINS non essentiel et réévaluer si les symptômes persistent. | `inesss-ipp-2016` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Calcium carbonate / Alginates` | PO | Antiacide ou complexe alginate-bicarbonate après les repas et au coucher au besoin pour neutralisation rapide et barrière mécanique anti-reflux | Au besoin à court terme (réévaluer si > 2 semaines) | Espacer >= 2 h de la lévothyroxine, quinolones, tétracyclines et du fer; éviter les sels de magnésium/aluminium si ClCr < 30 mL/min. | `inesss-ipp-2016` |
| `first-line` | renal-adjusted | `Famotidine` | PO | 10 à 20 mg PO BID (ou 20 mg au coucher / PRN); si ClCr < 50 mL/min : réduire de 50 % (10–20 mg DIE) ou espacer aux 36 à 48 heures | 2 à 4 semaines (ou secours durant sevrage IPP) | Tolérance (tachyphylaxie) possible après quelques semaines d’usage continu; risque de confusion chez l’aîné si dose non ajustée à la fonction rénale. | `inesss-ipp-2016` |
| `first-line` | adult | `Pantoprazole / Rabeprazole / Omeprazole` | PO | Pantoprazole 40 mg, rabéprazole 20 mg ou oméprazole 20 mg PO DIE 30–60 min avant le premier repas pour RGO/dyspepsie fréquente | Cure initiale ciblée de 4 à 8 semaines puis réévaluation | CLOPIDOGREL (CYP2C19) : éviter oméprazole/ésoméprazole et préférer pantoprazole ou rabéprazole. Risques à long terme (INESSS) : hypomagnésémie, carence en B12, diarrhée à C. difficile, fractures osseuses et néphrite interstitielle. | `inesss-ipp-2016` |
| `second-line` | geriatric | `Proton Pump Inhibitor (Deprescribing Taper)` | PO | Après >= 4–8 sem asymptomatiques sans Barrett/grade C-D/AINS à risque : réduire de 50 % ou passer de BID à DIE x 2–4 sem, puis prise au besoin ou arrêt avec anti-H2/antiacide de secours | Suivi à 4 semaines et 12 semaines après réduction/arrêt | Prévenir d’un rebond d’acidité transitoire durant les semaines 1–2; ne reprendre la dose antérieure que si les symptômes gênants persistent >= 3–7 jours et réévaluer médicalement. | `deprescribing-ppi` |
| `special-population` | pregnancy | `Calcium carbonate / Alginate -> Famotidine -> Omeprazole` | PO | Approche graduée en grossesse : 1) carbonate de calcium 500–1000 mg PRN ou alginate (vérifier Na+) -> 2) famotidine 20 mg BID -> 3) oméprazole 20 mg DIE (données gravidiques les plus abondantes) si réfractaire | Plus courte durée efficace selon les symptômes | ÉVITER le sous-salicylate de bismuth (risque hémorragique/fœtal des salicylates) et le bicarbonate de sodium (alcalose/rétention sodée); espacer le calcium >= 2 h du fer prénatal. | `inesss-ipp-2016` |

#### Follow-Up Plan (2)

- **2 à 4 semaines:** Contrôle du pyrosis et de la dyspepsie ou tolérance du rebond acide durant les 2 premières semaines de réduction d’IPP. *Si non amélioré:* Référer vers un médecin si échec du traitement symptomatique ou apparition de dysphagie/anémie/perte de poids; ajuster la stratégie de sevrage si rebond >= 3–7 jours. *(réf: `inesss-ipp-2016`)*
- **8 semaines (et 12 semaines si sevrage):** Réévaluation formelle après 8 semaines d’IPP afin d’éviter une reconduction chronique injustifiée et initier l’algorithme de déprescription si résolu. *Si non amélioré:* Orienter vers le médecin traitant pour bilan diagnostique (H. pylori, endoscopie) si symptômes réfractaires à 8 semaines ou rechute répétée à l’arrêt. *(réf: `deprescribing-ppi`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-ipp-2016` | `INESSS` | `2016-05-01` | [Usage optimal à long terme des inhibiteurs de la pompe à protons — Avis](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Rapports/Medicaments/INESSS_Avis_IPP_2016.pdf) |
| `deprescribing-ppi` | `Deprescribing.org` | `2017-05-01` | [Algorithme clinique et lignes directrices pour la déprescription des inhibiteurs de la pompe à protons (Farrell et al.)](https://deprescribing.org/) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-dyspepsie-reflux

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-dyspepsie-reflux --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-erytheme-fessier"></a>
### 14. `pl41-erytheme-fessier` — Érythème fessier du nourrisson et candidose du siège (PL 41 / PL 67)

*EN Title:* Infant Diaper Dermatitis and Candidal Diaper Rash (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-erytheme-fessier` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, pediatrie, infectiologie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CPS antifungal position statement (2021, reaffirmed 2024), CPS child health diaper guidance, Health Canada DPD topical monographs, and OPQ PL 41 / PL 67 standards. |

- **Summary (FR):** Triage clinique de l’érythème fessier pour distinguer la dermatite irritative simple de la surinfection à Candida albicans (lésions satellites, plis inguinaux) et des drapeaux rouges infectieux ou systémiques, encadrant les barrières à l’oxyde de zinc, les antifongiques topiques, l’interdiction des corticoïdes fluorés sous occlusion et le suivi à 48–72 h et 7 jours.
- **Summary (EN):** Clinical triage of diaper dermatitis distinguishing simple irritant rash from Candida albicans superinfection (satellite lesions, skin folds) and infectious or systemic red flags, guiding zinc oxide barrier care, topical antifungals, strict avoidance of potent fluorinated steroids under occlusion, and 48–72 h / 7-day follow-up.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence hospitalière en présence de fièvre, léthargie, refus de boire, déshydratation, bulles, ulcérations profondes, saignement actif, cellulite purulente ou décollement cutané douloureux.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture lorsque les signes d’alerte systémiques ou purulents sont absents.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre du projet de loi 41 (et des activités élargies du projet de loi 67), le pharmacien évalue l’érythème fessier non compliqué, recommande les soins barrières en vente libre et prescrit au besoin un antifongique topique (ou une hydrocortisone faible brève selon l’indication) lorsque les critères d’exclusion sont écartés.
- **Prérequis (`typical-diaper-morphology`):** Érythème irritatif limité aux surfaces convexes ou candidose classique rouge vif atteignant les plis avec papules/pustules satellites, sans signe de cellulite ni bulle. *(réf: `cps-antifungals`)*
- **Prérequis (`infant-over-1-month`):** Nourrisson âgé de 1 mois ou plus, alerte, bien hydraté et apyrétique. *(réf: `cps-child-health`)*
- **Prérequis (`pl41-prior-dx-verification`):** L’exigence PL 41 de diagnostic ou d’ordonnance antérieure s’applique uniquement en transition avant le 2026-12-09; dès le 2026-12-09 (Décret 1340-2026), l’évaluation est autonome et l’érythème fessier relève de l’exception Règle 30 (incluant nystatine/imidazolés topiques). *(réf: `opq-pl67`)*
- **Exclusion légale (`neonate-under-1-month`):** Nouveau-né de moins de 1 mois présentant une éruption aiguë, extensive ou fébrile (évaluation médicale rapide obligatoire). *(réf: `cps-child-health`)*
- **Exclusion légale (`systemic-or-severe-local-signs`):** Fièvre, léthargie, bulles, ulcères, saignement important ou écoulement purulent évoquant une surinfection bactérienne invasive. *(réf: `cps-antifungals`)*
- **Exclusion légale (`potent-steroid-ban`):** Interdiction stricte d’utiliser un corticostéroïde topique fluoré ou de puissance modérée à élevée (ex. bétaméthasone, triamcinolone ou association antifongique-corticoïde) sous l’occlusion de la couche. *(réf: `cps-antifungals`)*
- **Exclusion légale (`extradiaper-or-persistent-over-7d`):** Muguet buccal concomitant nécessitant traitement oral, atteinte cutanée hors siège ou persistance au-delà de 7 jours malgré soins adéquats. *(réf: `cps-child-health`)*

#### Red Flags (6)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `systemic-illness-diaper-rash` | `urgent-911` | Fièvre, léthargie, refus de boire ou toxicité systémique — urgence médicale immédiate / 911. | `cps-child-health` |
| `bullae-ulcers-bleeding-purulence` | `urgent-911` | Bulles, ulcérations, saignement marqué ou cellulite purulente — évaluation urgente / 911 requise. | `cps-antifungals` |
| `neonate-under-1-month` | `refer-md-same-day` | Nourrisson de moins de 1 mois — prudence néonatale accrue et évaluation médicale le jour même. | `cps-child-health` |
| `oral-thrush-or-extradiaper` | `refer-md-72h` | Muguet buccal associé ou lésions hors siège — évaluation médicale pour traitement systémique/oropharyngé ou diagnostic différentiel. | `cps-antifungals` |
| `persistent-over-7-days` | `refer-md-72h` | Érythème persistant plus de 7 jours — consulter un médecin pour écarter dermatite séborrhéique, psoriasis ou carence. | `cps-child-health` |
| `potent-steroid-occlusion-hazard` | `pharmacist-caution` | Exposition antérieure à un corticoïde fluoré ou puissant sous couche — cesser immédiatement et surveiller atrophie/surinfection. | `cps-antifungals` |

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate aux urgences / 911 | Signes de toxicité systémique, fièvre, léthargie, bulles, ulcères, saignement sévère ou cellulite purulente. | `cps-child-health` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (nouveau-né < 1 mois) | Chez le nourrisson de moins d’un mois, la barrière cutanée immature justifie une évaluation médicale rapide avant toute prescription autonome. | `cps-child-health` |
| 30 | `refer-md-72h` | Évaluation médicale sous 48–72 h (persistance > 7 j, échec barrière/antifongique ou muguet) | Échec au traitement initial après 48–72 h, évolution > 7 jours, muguet buccal ou atteinte hors siège exigeant confirmation diagnostique. | `cps-antifungals` |
| 40 | `initiate-therapy` | Candidose fessière suspectée — antifongique topique + pâte à l’oxyde de zinc | Atteinte des plis et lésions satellites typiques de Candida albicans : amorcer clotrimazole 1 %, miconazole 2 % ou nystatine sous la pâte barrière (valider l’admissibilité PL 41/PL 67 pour nystatine). | `cps-antifungals` |
| 50 | `adjust-therapy` | Érythème irritatif très inflammatoire sans infection — barrière renforcée +/- hydrocortisone 0,5–1 % brève | Une fois toute candidose ou infection bactérienne exclue chez >= 1 mois, un court secours d’hydrocortisone <= 1 % (max 3–5 j) peut être discuté; proscrire tout corticoïde fluoré ou puissant. | `cps-antifungals` |
| 90 | `observation-supportive` | Érythème fessier irritatif simple — hygiène douce, air libre et oxyde de zinc | En l’absence de lésions satellites ou de drapeaux rouges, les changements fréquents de couches, l’aération et une couche généreuse de pâte à l’oxyde de zinc résolvent la majorité des cas. | `cps-child-health` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | pediatric | `Zinc oxide` | Topical | Pâte ou onguent protecteur à 15–40 % appliqué en couche épaisse à chaque changement de couche (par-dessus l’antifongique le cas échéant) | À chaque changement jusqu’à guérison et en prévention | Éponger uniquement les selles superficielles sans frotter la pâte résiduelle propre à chaque change. | `cps-child-health` |
| `first-line` | pediatric | `Clotrimazole` | Topical | Crème topique à 1 % appliquée BID sur peau propre et sèche, avant la pâte à l’oxyde de zinc | 7 à 14 jours (poursuivre 48–72 h après disparition des lésions) | Imidazolé de choix en candidose fessière; vérifier la tolérance locale et éviter les formulations combinées avec stéroïde puissant. | `cps-antifungals` |
| `first-line` | pediatric | `Miconazole` | Topical | Crème topique à 2 % appliquée BID sur la zone atteinte et les lésions satellites, suivie d’oxyde de zinc | 7 à 14 jours | Alternative imidazolée équivalente au clotrimazole pour Candida albicans. | `cps-antifungals` |
| `first-line` | pediatric | `Nystatin` | Topical | Crème ou onguent à 100 000 unités/g appliqué BID à QID aux changements de couche | 7 à 14 jours | Non absorbée par voie cutanée. Au fédéral (Liste des drogues sur ordonnance), la crème/onguent de nystatine pour usage cutané est exemptée d’ordonnance (annexe II/III hors ordonnance, contrairement à la suspension orale), mais demeure prescriptible sous l’exception Règle 30 pour l’érythème fessier; les imidazolés agissent souvent plus vite. | `health-canada-dpd` |
| `second-line` | pediatric | `Hydrocortisone` | Topical | Crème à 0,5 % (max 1 %) appliquée BID en couche mince sur inflammation non infectée sévère | Maximum 3 à 5 jours | À éviter en présence de candidose active non traitée; les corticoïdes fluorés ou puissants causent atrophie, vergetures et suppression surrénalienne sous couche. | `health-canada-dpd` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Diminution visible de la rougeur, de l’inconfort au change et arrêt d’apparition de pustules satellites. *Si non amélioré:* Revoir le diagnostic (surinfection bactérienne ou candidose si non encore traitée) et diriger vers un médecin en cas d’aggravation, de pus ou de fièvre. *(réf: `cps-antifungals`)*
- **7 jours:** Guérison complète ou quasi complète de la peau du siège. *Si non amélioré:* Référer vers un médecin ou une IPS si l’éruption persiste au-delà de 7 jours malgré l’observance des soins. *(réf: `cps-child-health`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cps-antifungals` | `Société canadienne de pédiatrie` | `2024-11-21` | [Les antifongiques pour traiter des mycoses pédiatriques courantes dans un contexte ambulatoire](https://cps.ca/fr/documents/position/les-antifongiques-pour-traiter-des-mycoses-pediatriques-courantes-dans-un-contexte-ambulatoire) |
| `cps-child-health` | `Société canadienne de pédiatrie — Soins de nos enfants` | `2022-07-01` | [L’érythème fessier](https://soinsdenosenfants.cps.ca/handouts/pregnancy-and-babies/diaper_rash) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies topiques (nystatine, clotrimazole, miconazole, hydrocortisone)](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-erytheme-fessier

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-erytheme-fessier --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-hemorroides"></a>
### 15. `pl41-hemorroides` — Hémorroïdes symptomatiques (PL 41 / PL 67)

*EN Title:* Symptomatic Hemorrhoids (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-hemorroides` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | gastroenterologie, soins-primaires |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MedSask Minor Ailments Hemorrhoids guidance, Health Canada Drug Product Database (DPD) anorectal and laxative monographs, and OPQ Québec pharmacy practice guidelines. |

- **Summary (FR):** Démarche de triage clinique pour les hémorroïdes externes ou internes non compliquées : exclusion des saignements digestifs graves, thrombose aiguë < 72 h et pathologies colorectales >= 50 ans, prise en charge par fibres solubles, hydratation, bains de siège, PEG 3350 et topiques de courte durée sans vasoconstricteur à risque.
- **Summary (EN):** Structured triage workflow for uncomplicated internal or external hemorrhoids: excludes severe GI bleeding, acute < 72 h thrombosis, and >= 50 y colorectal alarm signs while guiding soluble fiber, hydration, sitz baths, PEG 3350, and short-course topical therapy without unsafe vasoconstrictors.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de rectorragie abondante ou continue, de selles noires goudronneuses (méléna) ou rouge foncé, de pâleur/anémie aiguë, d’étourdissements orthostatiques ou de syncope.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture en l’absence de signe hémorragique ou infectieux grave.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre de la Loi 41 / Loi 31 et de la transition vers le projet de loi 67, le pharmacien communautaire peut évaluer des symptômes hémorroïdaires bénins chez l’adulte admissible, recommander les soins de soutien et prescrire un traitement topique ciblé de courte durée lorsqu’aucun critère d’exclusion n’est présent.
- **Prérequis (`adult-18-plus-typical-symptoms`):** Patient adulte (>= 18 ans) présentant un prurit, un inconfort anal ou un saignement rouge vif minime typique d’hémorroïdes bénignes. *(réf: `medsask-hemorrhoids`)*
- **Prérequis (`alarm-and-vasoconstrictor-screened`):** Absence de drapeau rouge digestif ou périnéal et vérification des contre-indications aux vasoconstricteurs topiques et corticoïdes locaux. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`pediatric-under-18`):** Âge inférieur à 18 ans (pathologie rare en pédiatrie nécessitant d’exclure fissure, polype ou maladie inflammatoire intestinale). *(réf: `medsask-hemorrhoids`)*
- **Exclusion légale (`age-50-new-bleed-or-cancer-risk`):** Premier épisode de rectorragie à >= 50 ans, perte de poids involontaire, modification persistante du transit ou anémie inexpliquée. *(réf: `medsask-hemorrhoids`)*
- **Exclusion légale (`thrombosis-abscess-or-fissure`):** Thrombose hémorroïdaire aiguë très douloureuse < 72 h (fenêtre chirurgicale), fièvre, abcès périanal, fissure anale sévère ou prolapsus irréductible. *(réf: `medsask-hemorrhoids`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `severe-rectal-bleeding-or-melena` | `urgent-911` | Saignement rectal abondant/foncé, méléna, anémie symptomatique ou étourdissements — urgence 911 immédiate. | `medsask-hemorrhoids` |
| `acutely-thrombosed-under-72h` | `refer-md-same-day` | Thrombose hémorroïdaire aiguë sévère (< 72 h) — référence urgente le jour même (fenêtre optimale d’excision chirurgicale). | `medsask-hemorrhoids` |
| `perianal-abscess-fissure-or-fever` | `refer-md-same-day` | Fièvre, suspicion d’abcès périanal ou fissure anale aiguë sévère — examen médical le jour même requis. | `medsask-hemorrhoids` |
| `age-50-new-bleed-or-cancer-warning` | `refer-md-same-day` | Saignement nouveau >= 50 ans, perte de poids ou changement du transit — investigation médicale (coloscopie) requise. | `medsask-hemorrhoids` |
| `pediatric-under-18` | `refer-md-same-day` | Patient de moins de 18 ans — orientation médicale requise pour exclure une cause pédiatrique sous-jacente. | `opq-pl67` |
| `prolapsed-or-refractory-7d` | `refer-md-72h` | Prolapsus irréductible ou symptômes persistant > 7 jours — consultation médicale requise. | `medsask-hemorrhoids` |
| `phenylephrine-pregnancy-avoidance` | `pharmacist-caution` | Grossesse ou allaitement — ÉVITER la phényléphrine topique; privilégier psyllium, hydratation, bains de siège, PEG 3350 et barrière au zinc (ou hydrocortisone <= 7 j si indiqué). | `health-canada-dpd` |
| `phenylephrine-cv-maoi-avoidance` | `pharmacist-caution` | HTA, coronaropathie (MCAS), hyperthyroïdie, glaucome ou IMAO — ÉVITER STRICTEMENT la phényléphrine topique (absorption systémique vasopressive). | `health-canada-dpd` |
| `topical-infection-or-allergy-caution` | `pharmacist-caution` | Infection locale ou allergie topique — proscrire l’hydrocortisone sur peau infectée et éviter les anesthésiques locaux sensibilisants. | `health-canada-dpd` |
| `constipation-straining-priority` | `pharmacist-caution` | Constipation ou efforts de poussée — associer prioritairement psyllium (avec >= 250 mL d’eau), PEG 3350, hydratation 1,5–2 L/j et correction posturale aux toilettes. | `medsask-hemorrhoids` |

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 | Saignement rectal abondant/foncé, méléna ou retentissement hémodynamique/anémie aiguë exigeant une évaluation hospitalière urgente. | `medsask-hemorrhoids` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Âge < 18 ans, thrombose aiguë < 72 h (fenêtre chirurgicale), suspicion d’abcès/fissure/fièvre ou saignement nouveau >= 50 ans / perte de poids / trouble du transit. | `medsask-hemorrhoids` |
| 30 | `refer-md-72h` | Référence médicale (symptômes > 7 j ou prolapsus irréductible) | Prolapsus ne se réduisant pas ou persistance au-delà de 7 jours nécessitant une évaluation proctologique ou endoscopique. | `medsask-hemorrhoids` |
| 35 | `initiate-therapy` | Traitement du transit (psyllium / PEG 3350) + bains de siège + topique courte durée (<= 7 j) | Hémorroïdes bénignes accompagnées de constipation/poussée : corriger impérativement la dureté des selles (psyllium ou PEG 3350 + hydratation) avec bains de siège et topique <= 7 j (exclure phényléphrine si grossesse/HTA/MCAS/IMAO). | `medsask-hemorrhoids` |
| 40 | `initiate-therapy` | Mesures hygiéno-diététiques + traitement topique courte durée (<= 7 j) | Adulte avec hémorroïdes bénignes sans drapeau rouge ni infection : associer psyllium, hydratation, bains de siège (+/- PEG 3350) et topique hydrocortisone/pramoxine <= 7 j ou barrière au zinc (exclure phényléphrine si grossesse, HTA, MCAS ou IMAO). | `medsask-hemorrhoids` |
| 50 | `observation-supportive` | Soins de soutien sans corticoïde (fibres, bains de siège, barrière au zinc) et avis médical si infection | Infection périanale ou allergie aux stéroïdes/anesthésiques : éviter l’hydrocortisone et les anesthésiques locaux; soutenir le transit et vérifier la peau périnéale. | `health-canada-dpd` |
| 90 | `observation-supportive` | Mesures conservatrices (fibres, hydratation, bains de siège) et réévaluation diagnostique | Symptômes peu caractéristiques sans critère d’urgence; recommander les mesures non pharmacologiques de base et orienter vers un médecin si le tableau demeure incertain. | `medsask-hemorrhoids` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Psyllium` | PO | 3,4 à 10 g/jour (ex. 1 c. à thé ~3,4 g dans 240 mL d’eau 1 à 3 fois/jour, titrer graduellement) | Usage quotidien continu pour prévenir les récidives | Boire immédiatement avec >= 250 mL d’eau pour éviter une occlusion œsophagienne ou fécale; espacer d’au moins 2 heures des autres médicaments oraux. | `medsask-hemorrhoids` |
| `first-line` | all | `Macrogol (Polyethylene glycol 3350)` | PO | 17 g dissous dans 240 mL de liquide PO DIE jusqu’à obtention de selles molles formées sans poussée | Courte durée (7 à 14 jours) ou selon évaluation | Laxatif osmotique non irritant privilégié durant la grossesse et chez l’aîné; suspendre en cas de diarrhée liquide ou de douleur abdominale inexpliquée. | `medsask-hemorrhoids` |
| `first-line` | adult | `Hydrocortisone / Pramoxine (or Cinchocaine)` | Rectal / Topical | Onguent ou crème (hydrocortisone 0,5–1 % +/- pramoxine 1 %) en couche mince ou 1 suppositoire BID–TID et après chaque selle | Maximum strict de 7 jours consécutifs | MISE EN GARDE : > 7 jours risque atrophie muqueuse. Risque élevé d’allergie de contact/sensibilisation aux anesthésiques locaux (cinchocaïne/dibucaïne) et d’absorption systémique muqueuse en grossesse/allaitement (privilégier l’oxyde de zinc; éviter sur muqueuse ulcérée ou infectée). | `health-canada-dpd` |
| `supportive` | all | `Zinc oxide` | Topical / Rectal | Onguent ou suppositoire à l’oxyde de zinc (+/- pramoxine) BID–TID et après la toilette périanale | 7 à 14 jours selon les symptômes | Option sans stéroïde ni vasoconstricteur adaptée à la grossesse, à l’allaitement et aux patients hypertendus/cardiaques. | `medsask-hemorrhoids` |
| `supportive` | all | `Acetaminophen` | PO | 500 à 1000 mg PO q4–6h PRN pour l’inconfort périanal aigu | Courte durée (3 à 7 jours) | Privilégier l’acétaminophène aux AINS oraux en présence de saignements hémorroïdaires afin de ne pas majorer le risque hémorragique. | `health-canada-dpd` |
| `second-line` | adult | `Phenylephrine` | Rectal / Topical | Onguent ou suppositoire 0,25 % BID–QID (jusqu’à 4 applications/jour après les selles) seulement si aucun autre agent n’est approprié | Maximum 7 jours | CONTRE-INDIQUÉ / À PROSCRIRE en grossesse, hypertension, coronaropathie (MCAS), hyperthyroïdie, glaucome à angle fermé, rétention urinaire/HBP ou prise d’IMAO (absorption systémique possible). | `health-canada-dpd` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Diminution de la douleur, du prurit et des saignements, tolérance digestive du psyllium/PEG 3350 et selles molles sans poussée. *Si non amélioré:* Référer le jour même si apparition d’une douleur aiguë brutale (< 72 h thrombose), de fièvre, de rectorragie abondante ou d’échec au ramollissement des selles. *(réf: `medsask-hemorrhoids`)*
- **7 jours (arrêt du corticostéroïde topique):** Résolution des symptômes aigus et arrêt impératif de l’hydrocortisone topique à J7 pour prévenir l’atrophie cutanée. *Si non amélioré:* Orienter vers un médecin pour examen anorectal/coloscopie si les saignements ou la gêne persistent au-delà de 7 jours ou récidivent fréquemment. *(réf: `health-canada-dpd`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `medsask-hemorrhoids` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Hemorrhoids (University of Saskatchewan)](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies canadiennes (préparations anorectales et laxatifs osmotiques)](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-hemorroides

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-hemorroides --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-herpes-labial"></a>
### 16. `pl41-herpes-labial` — Herpès labial récidivant — feu sauvage (PL 41 / PL 67)

*EN Title:* Recurrent Herpes Labialis — Cold Sore (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-herpes-labial` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, infectiologie, soins-primaires |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MedSask minor ailment cold sore guidelines, Health Canada DPD antiviral product monographs, and OPQ PL 41 / PL 67 standards. |

- **Summary (FR):** Algorithme de triage de l’herpès labial récidivant visant à écarter l’atteinte oculaire, l’eczéma herpeticum, l’immunosuppression et le risque néonatal, à amorcer un antiviral oral dans la fenêtre < 48 h (valacyclovir ou famciclovir avec ajustement selon CrCl) ou une option topique, et à encadrer la protection UV et la référence si non-guérison à 7–10 jours.
- **Summary (EN):** Triage workflow for recurrent cold sores to rule out ocular HSV, eczema herpeticum, immunocompromise, and neonatal risk, initiate oral antivirals within the < 48 h window (valacyclovir or famciclovir with CrCl renal adjustment) or topical options, and guide UV lip prophylaxis and 7–10 day non-healing referral.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger d’urgence en ophtalmologie/hôpital en présence de photophobie, douleur oculaire, trouble visuel, vésicules périoculaires ou sur le nez, d’éruption vésiculaire rapide sur eczéma (eczéma herpeticum) avec fièvre, ou de signes d’infection chez un nouveau-né exposé.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors heures d’ouverture en l’absence de signes oculaires, neurologiques ou d’eczéma herpeticum.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le projet de loi 41 (et l’élargissement du projet de loi 67), le pharmacien peut évaluer un herpès labial récidivant non compliqué et amorcer un traitement antiviral oral ou topique précoce chez le patient admissible exempt de drapeaux rouges.
- **Prérequis (`recurrent-prodrome-within-48h`):** Prodrome typique (picotement, brûlure, démangeaison) ou vésicules labiales précoces apparues depuis moins de 48 heures (idéalement < 24 h) pour un bénéfice optimal du traitement oral. *(réf: `medsask-minor-ailments`)*
- **Prérequis (`immunocompetent-age-12-plus`):** Patient immunocompétent âgé de 12 ans ou plus pour les schémas oraux à haute dose selon les monographies canadiennes. *(réf: `health-canada-dpd`)*
- **Prérequis (`pl41-prior-cold-sore-dx`):** Sous PL 41, confirmation d’un diagnostic médical ou d’une ordonnance antérieure d’herpès labial au dossier (condition levée lors de l’entrée en vigueur du PL 67). *(réf: `opq-pl67`)*
- **Exclusion légale (`ocular-or-periocular-hsv`):** Photophobie, douleur oculaire, baisse visuelle ou vésicules périoculaires (risque de kératite herpétique -> urgence ophtalmique). *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`eczema-herpeticum-or-systemic`):** Dissémination vésiculaire sur dermatite atopique/eczéma (eczéma herpeticum), fièvre élevée ou gingivostomatite sévère empêchant l’hydratation. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`immunocompromised-or-extensive-lesions`):** Immunosuppression, lésions étendues ou atypiques, >= 6 épisodes/an justifiant une prophylaxie médicale ou lésion non guérie > 10 jours. *(réf: `medsask-minor-ailments`)*
- **Exclusion légale (`child-under-12-systemic-ban`):** Enfant de moins de 12 ans nécessitant évaluation médicale avant toute prescription antivirale systémique. *(réf: `health-canada-dpd`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `ocular-hsv-emergency` | `urgent-911` | Symptômes oculaires (photophobie, douleur, baisse visuelle) ou vésicules périoculaires — urgence ophtalmique / 911. | `medsask-minor-ailments` |
| `eczema-herpeticum-emergency` | `urgent-911` | Suspicion d’eczéma herpeticum ou toxicité systémique — urgence médicale immédiate / 911. | `medsask-minor-ailments` |
| `immunocompromised-or-extensive` | `refer-md-same-day` | Terrain immunodéprimé ou lésions étendues/atypiques — évaluation médicale le jour même requise. | `medsask-minor-ailments` |
| `non-healing-10-days` | `refer-md-72h` | Lésion labiale non guérie après 7 à 10 jours — orienter vers un médecin pour écarter surinfection ou lésion néoplasique. | `medsask-minor-ailments` |
| `pediatric-under-12-oral` | `refer-md-72h` | Âge < 12 ans — avis médical requis avant antiviral oral; privilégier mesures de soutien. | `health-canada-dpd` |
| `neonate-transmission-warning` | `pharmacist-caution` | Contact avec un nouveau-né : risque grave d’herpès néonatal — interdire les baisers, couvrir la lésion et laver les mains rigoureusement. | `medsask-minor-ailments` |
| `pregnancy-lactation-antiviral-choice` | `pharmacist-caution` | Grossesse ou allaitement — privilégier le valacyclovir (ou l’acyclovir) si un antiviral oral est requis et éviter le famciclovir faute de données humaines suffisantes. | `health-canada-dpd` |
| `antiviral-hypersensitivity-caution` | `pharmacist-caution` | Allergie aux antiviraux nucléosidiques — proscrire valacyclovir, famciclovir et acyclovir; privilégier le docosanol 10 % ou les mesures de soutien (ou avis médical). | `health-canada-dpd` |

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence ophtalmique ou hospitalière immédiate / 911 | Risque de kératite herpétique menaçant la vue ou d’eczéma herpeticum nécessitant un traitement antiviral intraveineux/spécialisé urgent. | `medsask-minor-ailments` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (immunosuppression / atteinte étendue) | L’herpès labial chez l’hôte immunodéprimé ou les lésions étendues exigent une prise en charge médicale prolongée et adaptée. | `medsask-minor-ailments` |
| 30 | `refer-md-72h` | Orientation médicale (non-guérison 7–10 j, < 12 ans ou >= 6 épisodes/an) | Persistance au-delà de 10 jours, âge < 12 ans pour thérapie systémique ou récidives fréquentes (>= 6/an) relevant d’une prophylaxie suppressive. | `medsask-minor-ailments` |
| 35 | `adjust-therapy` | Allergie antivirale — éviter valacyclovir/famciclovir/acyclovir; docosanol 10 % ou soutien | En présence d’hypersensibilité aux antiviraux nucléosidiques, ne pas initier valacyclovir, famciclovir ou acyclovir; recommander docosanol 10 % topique (si >= 12 ans), soins de soutien ou avis médical. | `health-canada-dpd` |
| 40 | `adjust-therapy` | Antiviral oral <= 48 h avec réduction posologique rénale (CrCl < 60 mL/min) | En insuffisance rénale (CrCl < 50 pour valacyclovir ou < 60 pour famciclovir), réduire impérativement la dose selon le palier de CrCl pour prévenir la neurotoxicité. | `health-canada-dpd` |
| 50 | `initiate-therapy` | Amorcer valacyclovir ou famciclovir oral précoce (< 48 h) ou topique | Traitement initié au prodrome ou < 48 h : valacyclovir 2 g PO q12h x 1 j ou famciclovir 1500 mg x 1 dose (préférer valacyclovir si grossesse/allaitement; docosanol/acyclovir topique si voie orale refusée). | `medsask-minor-ailments` |
| 55 | `test-then-treat` | Vérifier CrCl / DFGe avant d’amorcer valacyclovir 2 g q12h ou famciclovir | Fonction rénale inconnue (< 48 h) : évaluer les facteurs de néphropathie/âge et confirmer la CrCl avant une haute dose orale (ou amorcer docosanol 10 % topique en attendant). | `health-canada-dpd` |
| 90 | `observation-supportive` | Présentation > 48 h — soins de soutien, prévention UV et hygiène néonatale | Au-delà de 48 heures ou au stade croûteux, les antiviraux apportent un gain clinique minime; prioriser analgésie, hydratation labiale, FPS >= 30 et suivi à 7–10 jours. | `medsask-minor-ailments` |

#### Therapeutic Regimens (7)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Valacyclovir` | PO | 2000 mg PO aux 12 heures pour 1 journée (2 doses au total), amorcé au prodrome (< 48 h) | 1 jour (2 doses) | Réduire la dose si CrCl < 50 mL/min; assurer une bonne hydratation; option orale privilégiée si traitement requis en grossesse ou allaitement. | `health-canada-dpd` |
| `special-population` | renal-adjusted | `Valacyclovir` | PO | CrCl >= 50 : 2000 mg q12h x 1 j; CrCl 30–49 : 1000 mg q12h x 1 j; CrCl 10–29 : 500 mg q12h x 1 j; CrCl < 10 / hémodialyse : 500 mg dose unique (après dialyse) | 1 jour (ou dose unique si CrCl < 10) | Un surdosage rénal expose à une confusion, somnolence ou néphrotoxicité cristalline. | `health-canada-dpd` |
| `first-line` | adult | `Famciclovir` | PO | 1500 mg PO en dose unique dès le prodrome ou < 48 h (alternative : 750 mg PO q12h x 1 jour) | Dose unique (1 jour) | Ajuster si CrCl < 60 mL/min; éviter en grossesse ou allaitement par manque de données cliniques humaines. | `health-canada-dpd` |
| `special-population` | renal-adjusted | `Famciclovir` | PO | CrCl >= 60 : 1500 mg dose unique; CrCl 40–59 : 750 mg dose unique; CrCl 20–39 : 500 mg dose unique; CrCl < 20 / hémodialyse : 250 mg dose unique (après dialyse) | Dose unique | Vérifier l’absence de grossesse/allaitement et administrer après la séance chez le patient hémodialysé. | `health-canada-dpd` |
| `second-line` | all | `Docosanol` | Topical | Crème à 10 % en vente libre appliquée 5 fois par jour dès les premiers picotements | Jusqu’à guérison (max 10 jours) | Âge >= 12 ans; raccourcit modestement la durée (~0,5 à 1 jour) comparé aux antiviraux oraux; appliquer avec un coton-tige propre. | `medsask-minor-ailments` |
| `second-line` | all | `Acyclovir` | Topical | Crème ou onguent topique à 5 % appliqué 5 fois par jour (aux 4 h éveillé) dès le prodrome | 4 à 5 jours | Efficacité clinique inférieure aux antiviraux oraux; privilégier la voie orale dans les 48 h lorsque admissible. | `medsask-minor-ailments` |
| `supportive` | all | `Zinc oxide / SPF 30 lip balm + Acetaminophen` | Topical / PO | Baume labial FPS >= 30 en prophylaxie solaire + gelée de pétrole sur croûtes + acétaminophène/ibuprofène au besoin pour douleur locale | Continu (FPS) / PRN (analgésie) | — | `medsask-minor-ailments` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Absence de progression vésiculaire extensive, de douleur oculaire, de photophobie ou de fièvre. *Si non amélioré:* Orientation immédiate aux urgences/ophtalmologie si signes oculaires ou eczéma herpeticum. *(réf: `medsask-minor-ailments`)*
- **7 à 10 jours:** Assèchement complet et cicatrisation de la lésion labiale sans surinfection purulente. *Si non amélioré:* Référer vers un médecin si la lésion persiste ou saigne au-delà de 7 à 10 jours (impétiginisation ou autre diagnostic à exclure). *(réf: `medsask-minor-ailments`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `medsask-minor-ailments` | `MedSask` | `2024-07-29` | [Minor Ailment and Self-Care Guidelines — Herpes Labialis (Cold Sores)](https://medsask.usask.ca/professional-practice/minor-ailment-guidelines.php) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies valacyclovir, famciclovir, acyclovir et docosanol](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-herpes-labial

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-herpes-labial --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-infection-urinaire-femme"></a>
### 17. `pl41-infection-urinaire-femme` — Infection urinaire non compliquée chez la femme (PL 41 / PL 67)

*EN Title:* Uncomplicated Urinary Tract Infection in Women (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-infection-urinaire-femme` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | infectiologie, urologie, sante-feminine |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS Guide d'usage optimal — Infection urinaire chez les personnes de 14 ans et plus, INESSS urinary antibiotic portal, Health Canada DPD monographs, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche structurée pour trier les symptômes urinaires aigus chez la femme de 14 ans et plus, repérer d’emblée la pyélonéphrite ou l’urosepsis (911), écarter grossesse, sexe masculin, sonde/anomalie urologique, récidives fréquentes et vaginite/ITSS, et guider le choix entre nitrofurantoïne, TMP-SMX et fosfomycine selon la ClCr et les allergies.
- **Summary (EN):** Structured pathway to triage acute urinary symptoms in females aged 14 years and older, rapidly identify pyelonephritis or urosepsis (911), exclude pregnancy, male sex, catheter/urologic abnormality, frequent recurrences, and vaginitis/STI, and guide nitrofurantoin, TMP-SMX, or fosfomycin selection by CrCl and allergy status.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de fièvre élevée (> 38 °C), frissons intenses, douleur lombaire ou à l’angle costo-vertébral (pyélonéphrite), nausées/vomissements empêchant l’hydratation orale, confusion ou hypotension (urosepsis).
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture devant des symptômes urinaires aigus sans fièvre, douleur lombaire ni vomissements.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 41 (2015/2018), le pharmacien peut prescrire un traitement pour une cystite aiguë non compliquée chez la femme ayant reçu un diagnostic médical et une ordonnance dans les 5 dernières années, avec au plus 1 épisode traité en 6 mois et 2 en 12 mois. Sous le PL 67 (2026-12-09), l’évaluation autonome s’étend aux cas simples sans ordonnance antérieure requise.
- **Prérequis (`female-14-plus-uncomplicated`):** Personne de sexe féminin à la naissance âgée de 14 ans ou plus présentant des symptômes typiques de cystite basse aiguë (dysurie, pollakiurie, impériosité) sans atteinte haute. *(réf: `inesss-guo-iu`)*
- **Prérequis (`frequency-threshold-met`):** Fréquence admissible : moins de 2 épisodes traités au cours des 6 derniers mois ET moins de 3 épisodes au cours des 12 derniers mois (sinon investigation médicale requise). *(réf: `opq-pl67`)*
- **Prérequis (`prior-dx-under-pl41-transition`):** Sous le cadre PL 41 antérieur au 2026-12-09, diagnostic et ordonnance antérieure <= 5 ans exigés; dès l’entrée en vigueur du PL 67, l’amorce autonome s’applique selon le jugement clinique. *(réf: `opq-pl67`)*
- **Exclusion légale (`male-or-under-14`):** Sexe masculin (considéré comme infection urinaire compliquée / prostatite potentielle) ou âge < 14 ans : référence médicale obligatoire pour culture d’urine et bilan. *(réf: `inesss-guo-iu`)*
- **Exclusion légale (`pregnancy-catheter-or-urologic`):** Grossesse connue ou soupçonnée, sonde urinaire, anomalie anatomique/fonctionnelle des voies urinaires, geste urologique récent ou immunosuppression : culture et suivi médical requis. *(réf: `inesss-guo-iu`)*
- **Exclusion légale (`recurrent-uti-or-vaginitis-sti`):** >= 2 infections en 6 mois ou >= 3 en 12 mois, rechute < 2–4 semaines post-traitement, ou présence d’écoulement vaginal/urétral évoquant vaginite ou ITSS : évaluation médicale requise. *(réf: `inesss-urinary-portal`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `pyelonephritis-or-urosepsis` | `urgent-911` | Suspicion de pyélonéphrite ou d’urosepsis (fièvre, douleur au flanc/CVA, frissons, nausées/vomissements) — urgence 911 / hôpital. | `inesss-guo-iu` |
| `male-sex-complicated-uti` | `refer-md-same-day` | Sexe masculin — toute infection urinaire chez l’homme est gérée comme compliquée (culture d’urine et bilan prostatique requis). | `inesss-guo-iu` |
| `pediatric-under-14` | `refer-md-same-day` | Âge < 14 ans — hors du champ du guide adulte INESSS; évaluation pédiatrique et culture requises. | `inesss-guo-iu` |
| `pregnancy-urine-culture-needed` | `refer-md-same-day` | Grossesse — culture d’urine et suivi médical le jour même obligatoires (risque de pyélonéphrite et d’accouchement prématuré). | `inesss-guo-iu` |
| `catheter-urologic-or-immunosuppression` | `refer-md-same-day` | Sonde urinaire, anomalie urologique ou immunosuppression — infection compliquée exigeant culture et prise en charge médicale. | `inesss-guo-iu` |
| `recurrent-uti-threshold` | `refer-md-72h` | Infections récidivantes (>= 2 en 6 mois ou >= 3 en 12 mois) ou échec récent — culture d’urine et bilan médical requis. | `opq-pl67` |
| `vaginitis-or-sti-differential` | `refer-md-72h` | Écoulement vaginal ou risque d’ITSS — exclure cervicite/chlamydia/gonorrhée/vaginite avant toute antibiothérapie urinaire. | `inesss-guo-iu` |
| `crcl-under-30-avoid-nitrofurantoin` | `pharmacist-caution` | ClCr < 30 mL/min — éviter la nitrofurantoïne (et TMP-SMX si ClCr < 15–30); coordonner avec médecin/IPS l’évaluation bénéfice-risque de la fosfomycine 3 g (prudence si ClCr < 30/dialyse) ou autre option. | `inesss-guo-iu` |
| `tmpsmx-warfarin-or-hyperkalemia` | `pharmacist-caution` | Interaction majeure avec TMP-SMX (augmentation marquée du RNI sous warfarine, hyperkaliémie avec IECA/ARA) : privilégier nitrofurantoïne ou fosfomycine. | `health-canada-dpd` |
| `prior-rx-pl41-transition-caution` | `pharmacist-caution` | Absence d’ordonnance <= 5 ans : prescription autonome admissible dès l’entrée en vigueur du PL 67 (2026-12-09); avant cette date, orientation médicale requise sous le PL 41. | `opq-pl67` |

#### Decision Tree Outcomes (10)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 / Hôpital — Pyélonéphrite ou urosepsis suspecté | Fièvre, frissons, douleur au flanc/CVA ou vomissements évoquent une infection urinaire haute ou invasive nécessitant une évaluation médicale immédiate. | `inesss-guo-iu` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (homme, < 14 ans, grossesse, sonde/immunosuppression) | Ces contextes exigent une culture d’urine et un choix antibiotique encadré par un médecin ou une IPS. | `inesss-guo-iu` |
| 30 | `refer-md-72h` | Référence médicale (récidives fréquentes ou diagnostic différentiel vaginite/ITSS) | >= 2 épisodes en 6 mois, >= 3 en 12 mois, rechute récente ou écoulement vaginal/risque d’ITSS nécessitent un bilan microbiologique. | `opq-pl67` |
| 35 | `test-then-treat` | Estimer la fonction rénale (ClCr) avant de sélectionner l’antibiotique | La clairance de la créatinine est inconnue : vérifier/estimer la ClCr (>= 30 vs < 30 mL/min) afin de confirmer la sécurité de la nitrofurantoïne ou du TMP-SMX. | `inesss-guo-iu` |
| 40 | `adjust-therapy` | ClCr < 30 mL/min : éviter nitrofurantoïne et coordonner avis MD/IPS (bénéfice-risque fosfomycine) | À ClCr < 30 mL/min, proscrire la nitrofurantoïne (et TMP-SMX si < 15–30) : coordonner avec le médecin/IPS l’analyse bénéfice-risque de la fosfomycine 3 g x 1 (prudence si ClCr < 30 ou dialyse) ou culture. | `inesss-guo-iu` |
| 43 | `initiate-therapy` | Amorcer fosfomycine 3 g PO x 1 (nitrofurantoïne et TMP-SMX tous deux contre-indiqués) | Cystite non compliquée admissible (ClCr >= 30) avec contre-indication à la nitrofurantoïne/G6PD ET interaction warfarine/hyperkaliémie au TMP-SMX : prescrire fosfomycine 3 g PO x 1 dose (vérifier date PL 67 2026-12-09 si pas d’ordonnance <= 5 ans). | `inesss-guo-iu` |
| 45 | `initiate-therapy` | Amorcer TMP-SMX DS BID x 3 j ou fosfomycine 3 g PO x 1 (éviter nitrofurantoïne / G6PD) | Cystite non compliquée admissible (ClCr >= 30, sans interaction warfarine/K+) avec allergie nitrofurantoïne ou déficit G6PD : prescrire TMP-SMX DS BID x 3 j ou fosfomycine 3 g PO x 1 (applicable sous PL 67 dès le 2026-12-09 si pas d’ordonnance <= 5 ans). | `inesss-guo-iu` |
| 48 | `initiate-therapy` | Amorcer nitrofurantoïne 100 mg BID x 5 j ou fosfomycine 3 g PO x 1 (éviter TMP-SMX) | Allergie aux sulfamidés, exposition récente au TMP-SMX ou prise de warfarine/IECA/ARA/épargneur de K+ (ClCr >= 30) : prescrire nitrofurantoïne 100 mg BID x 5 j ou fosfomycine 3 g x 1 en évitant TMP-SMX (vérifier date PL 67 2026-12-09 si pas d’ordonnance <= 5 ans). | `inesss-guo-iu` |
| 50 | `initiate-therapy` | Amorcer le traitement de 1re intention (nitrofurantoïne 5 j, TMP-SMX 3 j ou fosfomycine 1 dose) | Femme >= 14 ans admissible (ClCr >= 30, sans allergie ni interaction warfarine/K+) : nitrofurantoïne 100 mg BID x 5 j privilégiée (TMP-SMX DS BID x 3 j ou fosfomycine 3 g x 1 en alternative). Autonome dès le 2026-12-09 (PL 67) même sans ordonnance <= 5 ans. | `inesss-guo-iu` |
| 90 | `test-then-treat` | Compléter l’évaluation clinique et exclure toute complication avant de prescrire | Confirmer le sexe, l’âge (>= 14 ans), les symptômes typiques, la ClCr et l’absence de fièvre, grossesse, sonde, récidives fréquentes ou vaginite/ITSS avant toute prescription. | `inesss-guo-iu` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Nitrofurantoin (monohydrate/macrocrystals)` | PO | 100 mg PO BID avec aliments | 5 jours | Éviter si ClCr < 30 mL/min (inefficace dans l’urine et risque de toxicité pulmonaire/neuropathie); éviter à terme en grossesse (>= 38 sem.) et en déficit G6PD; colore l’urine en brun. | `inesss-guo-iu` |
| `first-line` | adult | `Trimethoprim / Sulfamethoxazole (TMP-SMX)` | PO | 160 mg / 800 mg (DS) : 1 comprimé PO BID | 3 jours | Éviter si allergie aux sulfamidés, résistance locale d’E. coli >= 20 %, usage récent (< 3 mois), ClCr < 15–30 mL/min ou 1er trimestre/terme de grossesse. Interaction majeure avec warfarine (RNI), IECA/ARA (hyperkaliémie) et méthotrexate. | `inesss-guo-iu` |
| `first-line` | renal-adjusted | `Fosfomycin tromethamine` | PO | 3 g (1 sachet) dissous dans un demi-verre d’eau froide PO en dose unique | 1 dose unique | Option si allergies multiples, évitement nitrofurantoïne/TMP-SMX ou ClCr >= 30; si ClCr < 30 mL/min ou dialyse, coordonner avis MD/IPS (bénéfice-risque, élimination réduite). Éradication légèrement moindre que nitrofurantoïne 5 j; éviter le métoclopramide. | `inesss-guo-iu` |
| `supportive` | adult | `Acetaminophen (or Phenazopyridine short-term)` | PO | Acétaminophène 500–1000 mg PO q6h PRN (max 4 g/j) pour inconfort sus-pubien; phénazopyridine max 48 h si dysurie sévère | 1 à 2 jours (phénazopyridine max 48 h) | Éviter la phénazopyridine si ClCr < 50 mL/min ou déficit G6PD (colore l’urine en orange vif et tache les lentilles cornéennes); ne jamais masquer une absence de réponse à l’antibiotique. | `health-canada-dpd` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Amélioration franche de la dysurie, de la pollakiurie et de l’urgence mictionnelle, sans apparition de fièvre ni de douleur lombaire. *Si non amélioré:* Orienter vers le médecin ou l’IPS pour culture d’urine et ajustement selon antibiogramme; diriger d’urgence (911/hôpital) si fièvre, frissons, douleur au flanc ou vomissements. *(réf: `inesss-guo-iu`)*
- **Fin de traitement et prévention des récidives:** Disparition complète des symptômes urinaires et absence de candidose vulvovaginale secondaire post-antibiotique. *Si non amélioré:* En cas de rechute rapide (< 2–4 sem.) ou d’atteinte du seuil >= 2 en 6 mois / >= 3 en 12 mois, référer au médecin pour culture et bilan urologique/prophylactique. *(réf: `inesss-urinary-portal`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-guo-iu` | `INESSS` | `2023-12-01` | [Guide d’usage optimal — Infection urinaire chez les personnes de 14 ans et plus](https://www.inesss.qc.ca/formations-et-outils-cliniques/outils-cliniques/outils-par-types/guides-dusage-optimal/outils/infection-urinaire.html) |
| `inesss-urinary-portal` | `INESSS` | `2023-12-01` | [Usage optimal des traitements d’une infection urinaire chez les personnes de 14 ans et plus](https://www.inesss.qc.ca/publications/repertoire-des-publications/publication/usage-optimal-des-traitements-dune-infection-urinaire-chez-les-personnes-de-14-ans-et-plus.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Nitrofurantoïne, TMP-SMX, Fosfomycine](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-infection-urinaire-femme

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-infection-urinaire-femme --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-mal-aigu-montagnes"></a>
### 18. `pl41-mal-aigu-montagnes` — Prophylaxie du mal aigu des montagnes (PL 41 / PL 67)

*EN Title:* Acute Mountain Sickness Prophylaxis (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-mal-aigu-montagnes` |
| **Framework / Category** | `PL41` / `prevention-prophylaxis` |
| **Clinical Domains** | medecine-des-voyages, prevention, pneumologie, neurologie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from Wilderness Medical Society 2024 Acute Altitude Illness Guidelines (Luks et al.), 2018 revised Lake Louise AMS Score, INSPQ Santé-Voyage Guide, Health Canada acetazolamide monograph, and OPQ Bill 67 standards. |

- **Summary (FR):** Évaluation prévoyage et triage en altitude pour prévenir le mal aigu des montagnes (MAM) lors d’une ascension rapide >= 2 500–2 800 m, repérer d’emblée les signes d’OCHA ou d’OPHA imposant une descente immédiate (911), calculer le score de Lake Louise révisé et encadrer l’acétazolamide et l’acclimatation graduelle selon le cadre PL 41 / PL 67.
- **Summary (EN):** Pre-travel and altitude triage pathway to prevent acute mountain sickness (AMS) during rapid ascent >= 2,500–2,800 m, detect HACE or HAPE emergencies requiring immediate descent (911), score the revised Lake Louise AMS scale, and guide acetazolamide prophylaxis and staged acclimatization under Québec Bill 41 / Bill 67.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 (ou déclencher les secours d’évacuation) et entreprendre une descente immédiate devant tout signe d’œdème cérébral (ataxie, confusion, hallucinations) ou pulmonaire (dyspnée au repos, toux spumeuse rosée, cyanose, râles).
- **Info-Santé (811):** Orienter vers Info-Santé 811 au Québec ou vers une ligne de télémédecine voyage si la pharmacie est fermée et qu’aucun signe de détresse neurologique ou respiratoire n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Historiquement sous la loi 41, le pharmacien pouvait prescrire la prophylaxie du mal aigu des montagnes par acétazolamide tout en excluant la dexaméthasone et le sildénafil. Le cadre du projet de loi 67 (OPQ) actualise l’évaluation préventive et la prise en charge en santé-voyage.
- **Prérequis (`rapid-ascent-altitude-risk`):** Voyage prévu avec ascension rapide vers une altitude de sommeil >= 2 500–2 800 m ou antécédent documenté de MAM malgré une montée graduelle. *(réf: `wms-altitude-2024`)*
- **Prérequis (`contraindications-and-pregnancy-screened`):** Absence d’allergie sévère aux sulfamidés, d’insuffisance rénale ou hépatique grave, de désordre électrolytique sévère ou de grossesse au 1er trimestre. *(réf: `inspq-sante-voyage`)*
- **Exclusion légale (`prior-hace-hape-or-extreme-risk`):** Antécédent d’OCHA ou d’OPHA, ou nécessité d’une prophylaxie par dexaméthasone, nifédipine ou sildénafil/tadalafil (exclue sous l’ancien règlement PL 41; requiert avis médical ou habilitation PL 67 confirmée). *(réf: `opq-pl67`)*
- **Exclusion légale (`acetazolamide-organic-contraindication`):** Hypersensibilité grave aux sulfamidés, insuffisance rénale/hépatique sévère, acidose métabolique, hypokaliémie/hyponatrémie marquée ou grossesse au 1er trimestre. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`cardiopulmonary-altitude-clearance`):** Cardiopathie décompensée, hypertension pulmonaire, MPOC sévère ou drépanocytose nécessitant une autorisation médicale avant l’exposition hypoxique. *(réf: `inspq-sante-voyage`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `hace-cerebral-edema` | `urgent-911` | OCHA suspecté (ataxie, confusion, hallucinations) — DESCENTE IMMÉDIATE de 300–1 000 m, oxygène et secours d’urgence / 911. | `wms-altitude-2024` |
| `hape-pulmonary-edema` | `urgent-911` | OPHA suspecté (dyspnée au repos, toux spumeuse rosée, cyanose, râles) — DESCENTE IMMÉDIATE, repos absolu, O2 et urgence 911. | `wms-altitude-2024` |
| `prior-hace-hape-or-extreme-ascent` | `refer-md-same-day` | Antécédent d’OCHA/OPHA ou ascension extrême > 3 500 m — évaluation médicale requise (options dexaméthasone/nifédipine/sildénafil exclues sous l’ancien PL 41). | `opq-pl67` |
| `acetazolamide-contraindication` | `refer-md-72h` | Contre-indication à l’acétazolamide (allergie sévère aux sulfamidés, insuffisance rénale/hépatique grave, trouble électrolytique) — avis médical requis. | `health-canada-dpd` |
| `cardiopulmonary-comorbidity-altitude` | `refer-md-72h` | Comorbidité cardiorespiratoire sévère ou drépanocytose — autorisation médicale requise avant tout séjour en haute altitude. | `inspq-sante-voyage` |
| `pregnancy-acetazolamide-caution` | `pharmacist-caution` | Grossesse ou allaitement — éviter l’acétazolamide au 1er trimestre (risque tératogène théorique); obtenir l’avis obstétrical avant l’exposition en altitude. | `inspq-sante-voyage` |
| `pediatric-under-4-altitude-eval` | `refer-md-72h` | Enfant < 4 ans (<= 3,9 ans) — évaluation médicale/pédiatrique requise avant un séjour en haute altitude (symptômes de MAM atypiques et posologie délicate). | `wms-altitude-2024` |
| `acetazolamide-ddi-caution` | `pharmacist-caution` | Interaction acétazolamide : éviter avec AAS haute dose (acidose/toxicité SNC); prudence et coordination médicale si topiramate (acidose/calculs), lithium (clairance modifiée) ou diurétiques (hypokaliémie/déshydratation). | `health-canada-dpd` |

#### Clinical Calculators (1)

- **`lake-louise-ams-score` — Score de Lake Louise révisé (2018) — Mal aigu des montagnes** (12 items, 4 risk bands) *(réf: `wms-altitude-2024`)*

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Descente immédiate et secours d’urgence (911) — OCHA/OPHA | Signes d’alarme d’œdème cérébral ou pulmonaire de haute altitude mettant la vie en danger; la descente immédiate est prioritaire. | `wms-altitude-2024` |
| 20 | `refer-md-same-day` | MAM modéré à sévère actif — descente et avis médical urgent | Score de Lake Louise >= 6 avec céphalée : stopper l’ascension, entreprendre la descente et obtenir une évaluation médicale rapide. | `wms-altitude-2024` |
| 22 | `refer-md-same-day` | Référence médicale voyage (antécédent OCHA/OPHA ou ascension extrême) | Terrain à très haut risque pouvant nécessiter dexaméthasone, nifédipine ou inhibiteur PDE5 (hors du champ historique PL 41). | `opq-pl67` |
| 25 | `observation-supportive` | MAM léger actif — arrêt d’ascension, repos et surveillance | Score de Lake Louise >= 3 avec céphalée : ne jamais amorcer une simple prophylaxie ni monter plus haut tant que les symptômes persistent; descendre si aggravation. | `wms-altitude-2024` |
| 30 | `refer-md-72h` | Référence médicale prévoyage (< 4 ans, contre-indication, grossesse ou comorbidité) | Âge < 4 ans, contre-indication à l’acétazolamide, grossesse ou atteinte cardiorespiratoire nécessitant une planification médicale individualisée. | `inspq-sante-voyage` |
| 40 | `initiate-therapy` | Amorcer l’acétazolamide en prophylaxie + plan d’acclimatation | Évaluation prévoyage sans céphalée active (Lake Louise céphalée = 0) pour ascension rapide >= 2 500 m (ou antécédent de MAM) sans contre-indication; débuter 24 h avant la montée. | `wms-altitude-2024` |
| 90 | `observation-supportive` | Faible risque — acclimatation graduelle sans prophylaxie médicamenteuse | Altitude < 2 500 m ou montée lente et progressive sans antécédent de MAM; privilégier les paliers d’acclimatation et l’hydratation. | `wms-altitude-2024` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Acetazolamide` | PO | 125 mg PO q12h (2 fois par jour), débuté 24 heures avant l’ascension >= 2 500–2 800 m | Poursuivre durant l’ascension et jusqu’à 48 heures après l’atteinte de l’altitude maximale de sommeil (ou dès le début de la descente) | Paresthésies fréquentes, polyurie, dysgueusie (boissons gazeuses) et photosensibilité. Éviter si allergie grave aux sulfamidés, grossesse 1er trim. ou AAS haute dose; surveiller interactions topiramate, lithium et diurétiques. | `wms-altitude-2024` |
| `first-line` | pediatric | `Acetazolamide` | PO | 2,5 mg/kg/dose PO q12h, débuté 24 heures avant l’ascension >= 2 500–2 800 m | Jusqu’à 48 heures à l’altitude maximale atteinte | Surveiller l’hydratation et les paresthésies; avis pédiatrique obligatoire chez l’enfant < 4 ans (symptômes de MAM atypiques) et vérifier les interactions (topiramate, diurétiques, salicylates). | `wms-altitude-2024` |
| `special-population` | adult | `Dexamethasone` | PO | Option médicale alternative : 4 mg PO q12h en prophylaxie si intolérance/allergie à l’acétazolamide (ou 4 mg q6h en traitement OCHA) | Durée brève d’ascension selon ordonnance médicale; ne favorise pas l’acclimatation | Historiquement exclue de la prescription autonome PL 41; masque les symptômes sans accélérer l’acclimatation (risque de rebond à l’arrêt). | `opq-pl67` |
| `special-population` | adult | `Nifedipine` | PO | Option médicale spécialisée si antécédent d’OPHA : nifédipine LP 30 mg PO q12h (ou sildénafil/tadalafil sur ordonnance médicale) | Durant le séjour en altitude selon prescription du médecin / clinique santé-voyage | Le sildénafil et la nifédipine ne relèvent pas du protocole historique PL 41; vérifier interactions (nitrates contre-indiqués avec sildénafil) et hypotension. | `wms-altitude-2024` |
| `supportive` | all | `Ibuprofen` | PO | Analgésie d’appoint de la céphalée d’altitude : acétaminophène 500–1 000 mg ou ibuprofène 400–600 mg PO q6–8h PRN | Ponctuel durant l’acclimatation | Ne jamais masquer une céphalée progressive pour continuer l’ascension si d’autres symptômes du score de Lake Louise sont présents. | `wms-altitude-2024` |

#### Follow-Up Plan (2)

- **1 à 2 jours avant le départ (ou 24 h après le début):** Tolérance à l’acétazolamide (paresthésies légères attendues, absence d’éruption allergique ou d’intolérance digestive). *Si non amélioré:* Cesser l’acétazolamide et consulter un médecin en cas d’éruption cutanée, d’œdème ou d’effet indésirable sévère. *(réf: `inspq-sante-voyage`)*
- **Premières 24 à 48 heures au-dessus de 2 500 m:** Score de Lake Louise < 3 et absence de céphalée progressive, d’ataxie ou de dyspnée au repos. *Si non amélioré:* Interrompre l’ascension; descendre immédiatement de 300 à 1 000 m et contacter les secours (911/évacuation) si OCHA ou OPHA. *(réf: `wms-altitude-2024`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `wms-altitude-2024` | `Wilderness Medical Society` | `2024-03-01` | [Wilderness Medical Society Clinical Practice Guidelines for the Prevention, Diagnosis, and Treatment of Acute Altitude Illness: 2024 Update (Luks AM et al., Wilderness Environ Med 2024;35(1 Suppl):2S-19S; PMID 37833187)](https://doi.org/10.1016/j.wem.2023.05.013) |
| `inspq-sante-voyage` | `INSPQ` | `2025-01-01` | [Guide d’intervention santé-voyage — Mal des montagnes et séjour en haute altitude](https://www.inspq.qc.ca/sante-voyage/guide) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographie de l’acétazolamide](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-mal-aigu-montagnes

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-mal-aigu-montagnes --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-muguet-pediatrique"></a>
### 19. `pl41-muguet-pediatrique` — Muguet buccal pédiatrique (nourrisson et duo mère-enfant) — PL 41 / PL 67

*EN Title:* Pediatric Oral Thrush (Infant & Mother-Infant Dyad) — Bill 41 / Bill 67

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-muguet-pediatrique` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | pediatrie, infectiologie, perinatalite |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from Canadian Paediatric Society (CPS) antifungal guidelines for common pediatric infections, CHU Sainte-Justine pediatric and lactation thrush care principles, and OPQ Bill 67 / Bill 41 standards. |

- **Summary (FR):** Triage pédiatrique du muguet buccal chez le nourrisson né à terme (>= 1 mois) et l’enfant afin d’écarter la déshydratation, la fièvre néonatale, la prématurité, l’immunosuppression et l’atteinte œsophagienne, tout en coordonnant la nystatine orale QID (poursuivie 48 h après guérison), le traitement simultané des mamelons lors de l’allaitement et la stérilisation des suçons/biberons.
- **Summary (EN):** Pediatric triage of oral thrush in healthy term infants (>= 1 month) and children to exclude dehydration, neonatal fever, prematurity, immunodeficiency, and esophageal refusal, while coordinating topical oral nystatin QID (continued 48 h past clearance), simultaneous maternal nipple treatment during breastfeeding, and pacifier/bottle sterilization.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers les urgences pédiatriques si le nourrisson présente fièvre (>= 38,0 °C chez le jeune bébé), léthargie, détresse respiratoire, refus complet de boire ou signes de déshydratation (couches sèches, fontanelle creusée, pleurs sans larmes).
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier pédiatrique hors des heures d’ouverture lorsque aucun signe de gravité aiguë n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Réconciliant la pratique PL 41/PL 31 avec les décrets du PL 67 et l’encadrement de l’OPQ, ce protocole guide l’évaluation sécuritaire du muguet pédiatrique non compliqué (>= 1 mois à terme) ainsi que la prise en charge simultanée du duo mère-enfant allaité et les références urgentes des nouveau-nés.
- **Prérequis (`term-immunocompetent-over-1mo`):** Nourrisson né à terme âgé d’au moins 1 mois (>= 4 semaines) ou enfant immunocompétent, afébrile, s’hydratant bien (mouillage adéquat des couches). *(réf: `cps-antifungals`)*
- **Prérequis (`breastfeeding-dyad-evaluated`):** Vérification systématique de l’allaitement maternel et des symptômes mammaires afin de traiter le duo mère-enfant simultanément. *(réf: `chusj-pediatrie`)*
- **Exclusion légale (`neonate-under-1-month`):** Nouveau-né âgé de moins de 1 mois (< 28–30 jours) : évaluation médicale le jour même obligatoire (risque d’infection invasive ou de sepsis). *(réf: `cps-antifungals`)*
- **Exclusion légale (`preterm-or-immunocompromised`):** Prématurité (éviter la nystatine orale hyperosmolaire chez le prématuré) ou déficit immunitaire connu/suspecté, exposition VIH ou corticothérapie systémique. *(réf: `cps-antifungals`)*
- **Exclusion légale (`esophageal-refusal-or-dehydration`):** Refus alimentaire persistant, pleurs marqués à la déglutition évoquant une œsophagite ou signes de déshydratation (< 4–6 couches mouillées/24 h). *(réf: `chusj-pediatrie`)*
- **Exclusion légale (`refractory-beyond-14d`):** Persistance du muguet au-delà de 14 jours malgré application topique conforme et stérilisation rigoureuse des sucettes/biberons. *(réf: `cps-antifungals`)*

#### Red Flags (6)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `neonatal-dehydration-fever-911` | `urgent-911` | Fièvre du nourrisson, léthargie, détresse respiratoire ou déshydratation aiguë — urgence pédiatrique immédiate / 911. | `cps-antifungals` |
| `neonate-under-1-month` | `refer-md-same-day` | Nouveau-né de moins de 1 mois — évaluation médicale obligatoire le jour même. | `cps-antifungals` |
| `preterm-or-immunocompromised` | `refer-md-same-day` | Prématurité (contre-indication à la nystatine hyperosmolaire) ou déficit immunitaire — référence médicale urgente. | `cps-antifungals` |
| `esophageal-feeding-refusal` | `refer-md-same-day` | Refus des boires ou douleur œsophagienne à la déglutition — évaluation médicale requise le jour même. | `chusj-pediatrie` |
| `refractory-thrush-gt-14d` | `refer-md-72h` | Muguet persistant > 14 jours — référence pédiatrique pour évaluer le fluconazole oral ou rechercher un facteur sous-jacent. | `cps-antifungals` |
| `concomitant-diaper-candidiasis` | `pharmacist-caution` | Candidose fessière concomitante : traiter aussi la zone du siège avec un antifongique topique en crème pour éviter les récidives. | `cps-antifungals` |

#### Clinical Calculators (1)

- **`pediatric-thrush-triage-score` — Score de triage pédiatrique du muguet buccal** (5 items, 3 risk bands) *(réf: `cps-antifungals`)*

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate aux urgences pédiatriques / 911 | Fièvre chez le jeune nourrisson, détresse respiratoire, léthargie ou signes de déshydratation aiguë. | `cps-antifungals` |
| 20 | `refer-md-same-day` | Référence pédiatrique le jour même | Nouveau-né < 1 mois, prématurité, déficit immunitaire ou refus alimentaire évoquant une atteinte œsophagienne. | `cps-antifungals` |
| 30 | `refer-md-72h` | Référence médicale dans les 72 h pour muguet > 14 jours | Non-guérison après 14 jours nécessitant une réévaluation pédiatrique (fluconazole oral mg/kg ou recherche de cause sous-jacente). | `cps-antifungals` |
| 40 | `initiate-therapy` | Traiter simultanément le nourrisson (nystatine orale) et la mère (crème mamelon/aréole) + stérilisation | Allaitement maternel en cours : le traitement conjoint mère-bébé pendant toute la cure (+ 48 h après guérison) est indispensable pour éviter les réinfections croisées. | `chusj-pediatrie` |
| 50 | `initiate-therapy` | Amorcer la nystatine orale pédiatrique et stériliser tétines et biberons | Muguet buccal non compliqué chez un nourrisson >= 1 mois nourri au biberon; badigeonnage après les boires QID x 7–14 j et stérilisation quotidienne. | `cps-antifungals` |
| 90 | `observation-supportive` | Dépôt lacté bénin probable ou lésion atypique — vérification douce et suivi | Dépôt lingual s’essuyant facilement sans rougeur sous-jacente; rassurer sur les résidus de lait et consulter un médecin si des plaques adhérentes apparaissent. | `soins-enfants-muguet` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | pediatric | `Nystatin` | Topical oral suspension (buccal swab/dropper) | Suspension orale 100 000 UI/mL : 1 à 2 mL (100 000–200 000 UI) QID après les boires; appliquer moitié dans chaque joue, sur les gencives et la langue avec un coton-tige/compresse propre ou compte-gouttes | 7 à 14 jours (poursuivre au moins 48 heures après la disparition complète des plaques) | Appliquer APRÈS le boire (éviter de nourrir pendant ~30 min); ne pas gicler au fond de la gorge. CONTRE-INDIQUÉ chez les prématurés (osmolalité élevée). Éviter le gel oral de miconazole (risque d’étouffement / non homologué au Canada). | `cps-antifungals` |
| `first-line` | lactation | `Clotrimazole / Miconazole / Nystatin` | Topical cream (nipple and areola) | Crème clotrimazole 1 %, miconazole 2 % ou nystatine 100 000 UI/g : appliquer une mince couche sur les deux mamelons et aréoles APRÈS chaque tétée, en même temps que le traitement du bébé | 7 à 14 jours (poursuivre 48 h après disparition des symptômes du duo mère-enfant) | Laisser sécher à l’air; essuyer délicatement tout excédent visible avant la tétée suivante (sans savonner agressivement). Si douleur mammaire profonde persistante, référer pour écarter vasospasme, mastite ou mauvaise prise du sein. | `chusj-pediatrie` |
| `supportive` | pediatric | `Nystatin / Clotrimazole` | Topical cream | Si érythème fessier fongique concomitant : crème de nystatine 100 000 UI/g ou clotrimazole 1 % BID–QID aux changements de couche (pâte barrière à l’oxyde de zinc par-dessus au besoin) | 7 à 14 jours | — | `cps-antifungals` |
| `second-line` | pediatric | `Fluconazole` | PO | Option médicale en cas d’échec documenté après 14 jours de nystatine conforme : dose de charge 6 mg/kg PO au jour 1 (max 400 mg au jour 1), puis 3 mg/kg PO DIE (max 200 mg/j; suspension orale ajustée au poids exact) | 7 à 14 jours (selon avis pédiatrique) | Relève d’une évaluation médicale pédiatrique; vérifier l’intervalle QT, la fonction hépatique/rénale et les interactions CYP. | `cps-antifungals` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Maintien d’une bonne hydratation (couches mouillées normales), absence de fièvre et tolérance de l’application buccale et mammaire. *Si non amélioré:* Orientation médicale immédiate en cas de fièvre, refus alimentaire, diminution des couches mouillées ou aggravation. *(réf: `chusj-pediatrie`)*
- **7 à 14 jours (+ 48 h après disparition):** Disparition complète des plaques buccales chez l’enfant et des symptômes mammaires chez la mère, avec maintien des mesures de stérilisation. *Si non amélioré:* Référer vers le pédiatre ou médecin si persistance au jour 14 pour envisager le fluconazole oral et rechercher un facteur récidivant. *(réf: `cps-antifungals`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cps-antifungals` | `Société canadienne de pédiatrie` | `2024-11-21` | [Les antifongiques pour traiter des mycoses pédiatriques courantes dans un contexte ambulatoire](https://cps.ca/fr/documents/position/les-antifongiques-pour-traiter-des-mycoses-pediatriques-courantes-dans-un-contexte-ambulatoire) |
| `chusj-pediatrie` | `CHU Sainte-Justine` | `2025-01-01` | [CHU Sainte-Justine — Soutien pendant l’allaitement : muguet (candidose buccale et mammaire)](https://www.chusj.org/fr/Soins-services/A/Allaitement/Soutien-pendant-l-allaitement/Mon-bebe-n-arrive-pas-a-prendre-le-sein-ou-s-acc/Autres-situations) |
| `soins-enfants-muguet` | `Société canadienne de pédiatrie — Soins de nos enfants` | `2018-08-01` | [Le muguet (candidose buccale du nourrisson)](https://soinsdenosenfants.cps.ca/handouts/pregnancy-and-babies/thrush) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-muguet-pediatrique

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-muguet-pediatrique --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-nausees-vomissements-grossesse"></a>
### 20. `pl41-nausees-vomissements-grossesse` — Nausées et vomissements de la grossesse (NVP) (PL 41 / PL 67)

*EN Title:* Nausea and Vomiting of Pregnancy (NVP) (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-nausees-vomissements-grossesse` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | gastroenterologie, perinatalite, sante-feminine |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from SOGC NVP Clinical Practice Guidelines (PUQE-24 and stepped therapy), Le CRAT teratogen/pregnancy monographs, CHU Sainte-Justine perinatal guidance, APES QT risk tool, and OPQ Bill 41 / Bill 67 practice standards. |

- **Summary (FR):** Évaluation structurée des nausées et vomissements de la grossesse intégrant le score validé PUQE-24 (léger 3–6, modéré 7–12, sévère >= 13), le dépistage urgent de l’hyperémèse gravidique, le retrait temporaire du fer prénatal avec maintien de l’acide folique, la doxylamine/pyridoxine (10/10 mg LI ou 20/20 mg LP) en 1re ligne, les options de 2e ligne (dimenhydrinate, métoclopramide, ondansétron) et le suivi à 48–72 h et 1 semaine.
- **Summary (EN):** Structured triage for nausea and vomiting of pregnancy integrating validated PUQE-24 scoring (mild 3–6, moderate 7–12, severe >= 13), urgent hyperemesis gravidarum screening, temporary prenatal iron substitution with folic acid, first-line doxylamine/pyridoxine (10/10 mg IR or 20/20 mg XR), second-line agents (dimenhydrinate, metoclopramide, ondansetron), and 48–72 h / 1-week follow-up.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence obstétricale en cas d’incapacité à tolérer les liquides >= 24 h, d’urine très foncée/oligurie ou cétonurie, de perte de poids > 5 %, d’étourdissements orthostatiques, d’hématémèse, de douleur au QSD ou de fièvre.
- **Info-Santé (811):** Orienter vers Info-Santé 811 ou la ligne périnatale hors des heures d’ouverture si la patiente tolère de petites gorgées de liquide sans signe d’hyperémèse gravidique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la Loi 41 / Loi 31 et la transition vers le projet de loi 67, le pharmacien communautaire peut évaluer les nausées et vomissements reliés à la grossesse, calculer le score PUQE-24, prescrire un traitement périnatal de première ligne et coordonner rapidement les soins médicaux en cas d’hyperémèse.
- **Prérequis (`confirmed-pregnancy-and-early-onset`):** Grossesse confirmée avec début typique des nausées/vomissements avant 9–10 semaines d’aménorrhée et sans autre cause aiguë. *(réf: `sogc-nvp`)*
- **Prérequis (`puqe24-and-hydration-assessed`):** Calcul du score PUQE-24, évaluation de la tolérance liquidienne, du poids, des apports en acide folique/fer et du risque tératogène/QT si 2e ligne. *(réf: `chu-sainte-justine`)*
- **Exclusion légale (`hyperemesis-gravidarum-or-puqe-13`):** Hyperémèse gravidique ou score PUQE-24 >= 13 (intolérance liquidienne 24 h, cétonurie, perte de poids > 5 %, orthostatisme, QSD/fièvre) : évaluation médicale/IV urgente requise. *(réf: `sogc-nvp`)*
- **Exclusion légale (`late-onset-after-9-10-weeks`):** Apparition initiale des vomissements après 9–10 semaines de grossesse, fièvre, diarrhée sanglante ou douleur abdominale focale (exclure cholécystite, pyélonéphrite, appendicite, prééclampsie). *(réf: `sogc-nvp`)*

#### Red Flags (9)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `hg-dehydration-ketonuria-weight-loss` | `urgent-911` | Hyperémèse gravidique grave (intolérance liquidienne >= 24 h, urine foncée/cétonurie, perte de poids > 5 % ou orthostatisme) — urgence 911 / hôpital. | `sogc-nvp` |
| `hg-hematemesis-ruq-fever` | `urgent-911` | Hématémèse, douleur au QSD/épigastrique, fièvre, ictère, céphalée/vision trouble ou saignement utérin — urgence obstétricale immédiate (911). | `sogc-nvp` |
| `late-onset-or-non-nvp-differential` | `refer-md-same-day` | Début > 9–10 semaines ou symptômes atypiques — évaluation médicale le jour même pour exclure une cause non gravidique. | `sogc-nvp` |
| `prenatal-iron-aggravation` | `pharmacist-caution` | Fer prénatal aggravant les NVP — suspendre temporairement les suppléments contenant du fer et maintenir l’acide folique seul (0,4–1 mg/j ou 5 mg si haut risque) jusqu’à amélioration. | `sogc-nvp` |
| `first-trimester-ondansetron-cleft-counseling` | `pharmacist-caution` | 1er trimestre (< 12 sem.) : réserver l’ondansétron aux échecs réfractaires (doxylamine/pyridoxine, dimenhydrinate, métoclopramide) après discussion du faible signal potentiel de fente labio-palatine. | `le-crat` |
| `ondansetron-qt-serotonin-constipation` | `pharmacist-caution` | Risque QT (APES) ou sérotoninergique présent — éviter l’ondansétron (risque aggravé par l’hypokaliémie/hypomagnésémie des vomissements) et prévenir la constipation. | `apes-qt-tool` |
| `maoi-or-eps-contraindication` | `pharmacist-caution` | IMAO ou antécédent d’épilepsie/SEP — contre-indication à la doxylamine (si IMAO) ou au métoclopramide (si épilepsie/dyskinésie); adapter avec le médecin. | `chu-sainte-justine` |
| `gestational-age-10wk-onset-check` | `pharmacist-caution` | Âge gestationnel >= 10 semaines — confirmer que les NVP ont débuté avant 9–10 semaines; si début initial >= 10 sem., référer le jour même pour exclure une cause non gravidique. | `sogc-nvp` |
| `first-trimester-gestational-age-lt-12wk` | `pharmacist-caution` | Grossesse < 12 semaines (1er trimestre) — privilégier doxylamine/pyridoxine et éviter l’ondansétron sauf échec réfractaire après discussion éclairée (faible signal de fente labio-palatine). | `le-crat` |

#### Clinical Calculators (1)

- **`puqe-24` — Score PUQE-24 (Quantification des nausées et vomissements de grossesse sur 24 h)** (15 items, 4 risk bands) *(réf: `sogc-nvp`)*

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence obstétricale / 911 (hyperémèse gravidique sévère) | Intolérance liquidienne >= 24 h, cétonurie/oligurie, perte de poids > 5 %, orthostatisme, hématémèse, douleur QSD ou fièvre exigeant une réhydratation IV urgente. | `sogc-nvp` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (PUQE-24 >= 13 ou début atypique) | Score PUQE-24 >= 13 (NVP sévères) ou apparition après 9–10 semaines de grossesse nécessitant un bilan obstétrical et une prise en charge parentérale/multimodale. | `sogc-nvp` |
| 25 | `refer-md-72h` | Contre-indication IMAO / épilepsie / SEP / glaucome — ne pas amorcer doxylamine ni métoclopramide; coordination médicale | La prise d’IMAO contre-indique formellement la doxylamine, et l’épilepsie ou un antécédent de dyskinésie/dystonie proscrit le métoclopramide; coordonner une alternative sécuritaire avec le médecin ou l’obstétricien. | `chu-sainte-justine` |
| 30 | `refer-md-72h` | Escalade de 2e ligne (dimenhydrinate, métoclopramide ou ondansétron) et coordination médicale | Échec ou intolérance à la doxylamine/pyridoxine à dose optimale avec PUQE-24 >= 7 : envisager dimenhydrinate ou métoclopramide <= 5 j (réserver l’ondansétron aux échecs après dépistage 1er trimestre/QT/constipation) avec suivi médical. | `chu-sainte-justine` |
| 40 | `initiate-therapy` | NVP modérées (PUQE-24 : 7–12) — amorcer doxylamine/pyridoxine (10/10 mg LI ou 20/20 mg LP) | Traitement de 1re intention sûr durant toute la grossesse (SOGC / Le CRAT / CHU Sainte-Justine); substituer temporairement le fer par l’acide folique si nécessaire et planifier un suivi à 48–72 h. | `sogc-nvp` |
| 50 | `initiate-therapy` | NVP légères (PUQE-24 : 3–6) — diète fractionnée + pyridoxine/gingembre (ou doxylamine/pyridoxine PRN) | Symptômes légers : optimiser les petits repas secs fréquents, retirer temporairement le fer si nauséabond (garder l’acide folique) et proposer pyridoxine 10–25 mg ou gingembre 250 mg QID. | `sogc-nvp` |
| 90 | `observation-supportive` | Compléter le score PUQE-24 et amorcer les mesures hygiéno-diététiques | Score PUQE-24 incomplet : recueillir les trois paramètres sur 24 h et prodiguer les conseils nutritionnels et de suivi en attendant la stratification complète. | `sogc-nvp` |

#### Therapeutic Regimens (8)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | pregnancy | `Doxylamine / Pyridoxine` | PO | 10 mg / 10 mg à libération retardée (LI) : 2 comprimés au coucher (HS); ajouter 1 co le matin et 1 co en mi-après-midi au besoin | Selon l’évolution des NVP (souvent jusqu’à 14–16 semaines, sevrage graduel) | Prendre à jeun avec un verre d’eau sans écraser. Somnolence fréquente (prudence conduite automobile); éviter IMAO et excès d’autres sédatifs. | `sogc-nvp` |
| `first-line` | pregnancy | `Doxylamine / Pyridoxine` | PO | 20 mg / 20 mg à libération prolongée (LP) : 1 comprimé au coucher (HS); ajouter 1 co le matin si les symptômes persistent | Selon l’évolution des NVP, avec sevrage progressif | Avaler entier sans couper ni croquer; privilégier si l’observance à 2 prises/jour est plus facile ou la tolérance matinale meilleure. | `chu-sainte-justine` |
| `first-line` | pregnancy | `Pyridoxine (Vitamin B6)` | PO | 10 à 25 mg PO TID–QID (toutes les 6–8 heures) en monothérapie pour NVP légères | Selon les symptômes (réévaluation à 1 semaine) | Calculer l’apport total de vitamine B6 si associée à la doxylamine/pyridoxine ou aux vitamines prénatales afin de prévenir une neuropathie sensorielle. | `sogc-nvp` |
| `first-line` | pregnancy | `Ginger (Zingiber officinale)` | PO | 250 mg d’extrait standardisé de rhizome séché PO QID avant les repas | 1 à 4 semaines selon tolérance et soulagement | Utiliser des produits certifiés standardisés; prudence si anticoagulants/antiplaquettaires ou reflux gastrique (RGO). | `sogc-nvp` |
| `supportive` | pregnancy | `Folic acid` | PO | Suspendre temporairement la multivitamine contenant du fer si aggravante et substituer par acide folique 0,4 à 1 mg PO DIE (ou 5 mg/j si risque élevé d’anomalie du tube neural) | Jusqu’à stabilisation des NVP (typiquement fin du 1er trimestre / 12–16 semaines) | Réintroduire progressivement le fer (ou une forme mieux tolérée/un jour sur deux) dès l’amélioration des nausées pour prévenir l’anémie gravidique. | `sogc-nvp` |
| `second-line` | pregnancy | `Dimenhydrinate` | PO / PR | 25 à 50 mg PO ou PR q4–6h PRN (éviter la prise proche du terme en raison d’un effet ocytocique potentiel à fortes doses) | Courte durée / traitement d’appoint | Somnolence et effets anticholinergiques additifs avec la doxylamine; vérifier la compatibilité Le CRAT / CHU Sainte-Justine selon le trimestre. | `chu-sainte-justine` |
| `second-line` | pregnancy | `Metoclopramide` | PO | 5 à 10 mg PO TID avant les repas | Courte durée (<= 5 jours recommandés par Santé Canada pour prévenir la dyskinésie tardive) | Données rassurantes pendant toute la grossesse (Le CRAT / SOGC), mais surveiller akathisie/dystonie aiguë et limiter la durée continue <= 5 jours. | `le-crat` |
| `second-line` | pregnancy | `Ondansetron` | PO / ODT | 4 à 8 mg PO ou ODT q8h PRN pour NVP réfractaires aux traitements antérieurs | Plus courte durée nécessaire avec réévaluation obstétricale | 1er trimestre (< 12 sem.) : informer du faible signal potentiel de fente labio-palatine avant décision partagée. Dépister QT (APES, K+/Mg2+ bas), sérotonine et prévenir la constipation. | `chu-sainte-justine` |

#### Follow-Up Plan (2)

- **48 à 72 heures:** Baisse du score PUQE-24, maintien des apports liquidiens avec urine claire régulière, tolérance de la doxylamine/pyridoxine (somnolence gérable) et arrêt temporaire du fer si nauséabond. *Si non amélioré:* Titrer jusqu’à la dose maximale de doxylamine/pyridoxine (40/40 mg/j), envisager une 2e ligne ou diriger vers l’urgence/obstétrique si PUQE-24 >= 13 ou déshydratation. *(réf: `sogc-nvp`)*
- **1 semaine:** Stabilisation du poids corporel (perte < 5 %), contrôle durable des nausées au score PUQE-24 et poursuite de l’acide folique quotidien. *Si non amélioré:* Coordonner une consultation obstétricale/médicale pour bilan complet et thérapie multimodale; planifier la réintroduction du fer dès la fin des NVP. *(réf: `chu-sainte-justine`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `sogc-nvp` | `SOGC` | `2016-12-01` | [Directive clinique no 339 — Prise en charge des nausées et vomissements durant la grossesse (Campbell K et al., J Obstet Gynaecol Can 2016;38(12):1127-1137; PMID 27986189)](https://doi.org/10.1016/j.jogc.2016.08.009) |
| `le-crat` | `Le CRAT` | `2026-01-01` | [Centre de référence sur les agents tératogènes — Nausées et vomissements gravidiques](https://www.lecrat.fr/) |
| `chu-sainte-justine` | `CHU Sainte-Justine` | `2026-01-01` | [Centre IMAGe / Périnatalité — Guide thérapeutique des nausées et vomissements de la grossesse](https://www.chusj.org/) |
| `apes-qt-tool` | `APES` | `2024-12-05` | [Outil d’évaluation du risque d’allongement de l’intervalle QT](https://www.apesquebec.org/system/files/2024-12/20241205_RPECA_outil_QT.pdf) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-nausees-vomissements-grossesse

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-nausees-vomissements-grossesse --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-pediculose"></a>
### 21. `pl41-pediculose` — Pédiculose du cuir chevelu — poux de tête (PL 41 / PL 67)

*EN Title:* Pediculosis Capitis — Head Lice (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-pediculose` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, parasitologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MSSS 2019 Head Lice Intervention Guide (19-271-08W), INSPQ pediculicide evaluation (pub. 784), CDC head lice clinical guidance, CPS head lice clinical update (2025), and OPQ PL 41 / PL 67 standards. |

- **Summary (FR):** Protocole de triage et de traitement de la pédiculose du cuir chevelu exigeant la confirmation de poux vivants (jamais traiter des lentes sèches seules), écartant impétigo secondaire, adénopathies cervicales, cils/sourcils et < 2 ans/grossesse, comparant agents physiques non neurotoxiques et pyréthrinoïdes (résistance, J0 + J9–10), peignage humide et politique de non-exclusion scolaire au Québec.
- **Summary (EN):** Triage and treatment protocol for head lice requiring live-louse confirmation (never treating empty nits alone), screening secondary impetigo, cervical nodes, eyelash/eyebrow involvement, and age < 2 yr/pregnancy, comparing non-neurotoxic physical agents vs pyrethroids (resistance note, Day 0 + Day 9–10 repeat), wet combing, and Québec no-exclusion daycare/school policy.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou consulter d’urgence en présence de cellulite étendue du cuir chevelu avec fièvre élevée, signes toxiques ou réaction allergique respiratoire sévère après l’application d’un pédiculicide.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en cas de doute pédiatrique (< 2 ans), grossesse ou irritation légère sans signes systémiques.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le projet de loi 41 (et l’encadrement élargi du projet de loi 67), le pharmacien confirme l’infestation active de poux de tête, prescrit ou recommande un pédiculicide adapté (couvert selon les critères RAMQ sur ordonnance) et enseigne le peignage humide ainsi que le retrait inutile de l’exclusion scolaire.
- **Prérequis (`live-louse-visually-confirmed`):** Confirmation visuelle d’au moins un pou vivant mobile au cuir chevelu ou au peigne fin mouillé; ne jamais traiter des lentes vides ou sèches isolées. *(réf: `inspq-pediculicide`)*
- **Prérequis (`age-2-years-or-older-standard`):** Âge de 2 ans ou plus (et >= 4 ans pour le myristate d’isopropyle / cyclométhicone selon la monographie canadienne) pour les pédiculicides usuels. *(réf: `cps-head-lice`)*
- **Exclusion légale (`eyelash-or-eyebrow-lice`):** Présence de poux ou de lentes aux cils ou sourcils : ne jamais appliquer de pédiculicide du cuir chevelu près des yeux; référer au médecin / ophtalmologiste. *(réf: `cdc-head-lice`)*
- **Exclusion légale (`secondary-impetigo-or-nodes`):** Surinfection bactérienne du cuir chevelu (impétigo purulent, croûtes suintantes, abcès, fièvre) ou adénopathies cervicales douloureuses -> référence médicale. *(réf: `cps-head-lice`)*
- **Exclusion légale (`infant-under-2-or-pregnancy`):** Enfant de moins de 2 ans ou femme enceinte/allaitante : privilégier le peignage humide mécanique ou demander un avis médical avant agent chimique (perméthrine 1 % permise >= 2 mois avec prudence). *(réf: `inspq-pediculicide`)*

#### Red Flags (5)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `scalp-cellulitis-or-allergic-emergency` | `urgent-911` | Cellulite extensive fébrile ou réaction respiratoire/allergique aiguë — urgence médicale / 911. | `cps-head-lice` |
| `secondary-impetigo-or-lymphadenopathy` | `refer-md-same-day` | Impétigo secondaire du cuir chevelu ou adénopathies cervicales — référence médicale le jour même pour antibiothérapie. | `cps-head-lice` |
| `eyelash-eyebrow-infestation` | `refer-md-same-day` | Infestation des cils ou sourcils — proscrire tout pédiculicide près des yeux et référer au médecin le jour même. | `cdc-head-lice` |
| `infant-under-2-years` | `refer-md-72h` | Enfant de moins de 2 ans — privilégier le peignage humide avec revitalisant et obtenir un avis médical avant tout agent topique. | `cps-head-lice` |
| `pregnancy-lactation-caution` | `pharmacist-caution` | Grossesse ou allaitement — privilégier le peignage humide mécanique; vérifier l’innocuité si traitement pharmacologique requis. | `inspq-pediculicide` |

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate aux urgences / 911 | Signes de cellulite systémique ou de détresse respiratoire/allergique aiguë. | `cps-head-lice` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (impétigo, adénopathies ou cils/sourcils) | Une surinfection bactérienne nécessite souvent une antibiothérapie et les poux des cils/sourcils exigent un retrait spécialisé sans pédiculicide oculaire. | `cdc-head-lice` |
| 30 | `observation-supportive` | Aucun pou vivant confirmé — ne pas traiter; peignage humide diagnostique | Ne jamais prescrire de pédiculicide pour des lentes sèches/vides seules ou un simple prurit; effectuer un peignage humide avec revitalisant tous les 3–4 jours pour vérifier. | `inspq-pediculicide` |
| 40 | `refer-md-72h` | Enfant < 2 ans — peignage humide immédiat et avis médical | Chez les < 2 ans, amorcer le peignage humide au revitalisant et orienter vers le médecin/IPS (perméthrine 1 % permise >= 2 mois uniquement sous avis adapté). | `cps-head-lice` |
| 50 | `adjust-therapy` | Privilégier agent physique non neurotoxique ou peignage humide | Échec pyréthrinoïde (résistance), allergie chrysanthèmes/asthme ou grossesse/allaitement : choisir diméthicone ou myristate d’isopropyle/cyclométhicone (ou peignage humide en grossesse). | `inspq-pediculicide` |
| 60 | `initiate-therapy` | Amorcer pédiculicide (J0 + J9–10) + peignage humide + dépistage familial | Infestation active confirmée >= 2 ans : privilégier un agent physique non neurotoxique (ou perméthrine 1 % / pyréthrines selon tolérance) avec 2e application obligatoire au J9–10. | `cps-head-lice` |
| 90 | `observation-supportive` | Peignage humide de surveillance et éducation familiale | Dépister les contacts étroits au peigne fin mouillé et appliquer uniquement un traitement ciblé si des poux vivants sont découverts. | `cdc-head-lice` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | pediatric | `Dimethicone` | Topical | Saturer les cheveux secs de la racine aux pointes, laisser agir selon la monographie (ex. 30–45 min ou 8 h), peigner et laver; répéter aux jours 9–10 | 2 applications (J0 et J9–10) | Agent physique par asphyxie sans résistance neurotoxique connue; âge >= 2 ans; tenir éloigné des flammes ou du sèche-cheveux pendant l’application. | `inspq-pediculicide` |
| `first-line` | pediatric | `Isopropyl myristate / Cyclomethicone` | Topical | Appliquer sur cheveux secs jusqu’à saturation, laisser agir 10 minutes, rincer à l’eau tiède et peigner; répéter au jour 7 (ou J9–10) et au besoin J14 | 2 à 3 applications (J0, J7 / J9–10) | Dissout la cire protectrice du pou (déshydratation); non neurotoxique; âge >= 4 ans selon la monographie canadienne (Resultz); protéger les yeux. | `cps-head-lice` |
| `second-line` | pediatric | `Permethrin` | Topical | Après shampoing sans revitalisant sur cheveux essorés, appliquer la crème-rince à 1 % pour 10 minutes puis rincer; répéter obligatoirement aux jours 9–10 | 2 applications (J0 et J9–10) | Résistance fréquente aux pyréthrinoïdes documentée; ne pas utiliser de revitalisant avant application (bloque la fixation); étiqueté >= 2 mois mais prudence < 2 ans. | `cdc-head-lice` |
| `second-line` | pediatric | `Pyrethrins / Piperonyl butoxide` | Topical | Appliquer sur cheveux secs pour 10 minutes, faire mousser à l’eau tiède, rincer et peigner; répéter aux jours 9–10 | 2 applications (J0 et J9–10) | Contre-indiqué si allergie aux chrysanthèmes ou herbe à poux; prudence en asthme; âge >= 2 ans; résistance fréquente. | `inspq-pediculicide` |
| `special-population` | pregnancy | `Hair conditioner + fine-tooth nit comb` | Topical | Enduire généreusement les cheveux mouillés de revitalisant ordinaire et peigner mèche par mèche au peigne fin aux 3–4 jours pendant 2 semaines (J1, J5, J9, J13, J17) | 14 à 17 jours (aux 3–4 jours) | Approche de 1re intention chez < 2 ans et en grossesse/allaitement; excellent complément à tout pédiculicide. | `cps-head-lice` |

#### Follow-Up Plan (2)

- **24 à 48 heures après le jour 0:** Absence de poux vigoureux et mobiles au peignage humide de contrôle. *Si non amélioré:* Si des poux actifs persistent après une application conforme de pyréthrinoïde, changer vers un agent physique non neurotoxique (diméthicone ou myristate d’isopropyle). *(réf: `inspq-pediculicide`)*
- **Jours 9 à 10 (puis contrôle jour 14):** Deuxième application effectuée pour éliminer les nymphes nouvellement écloses avant qu’elles ne pondent; cuir chevelu sans pou vivant au jour 14. *Si non amélioré:* Vérifier l’observance des contacts familiaux, corriger la technique d’application ou référer vers un médecin si réinfestation réfractaire ou surinfection. *(réf: `cdc-head-lice`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inspq-pediculicide` | `INSPQ` | `2008-05-01` | [Avis sur l’efficacité des pédiculicides et stratégie d’intervention en pédiculose du cuir chevelu (publication 784)](https://www.inspq.qc.ca/pdf/publications/784-Pediculicide.pdf) |
| `cdc-head-lice` | `CDC` | `2024-05-15` | [About Head Lice — Clinical Overview, Treatment, and School Guidance](https://www.cdc.gov/lice/about/head-lice.html) |
| `cps-head-lice` | `Société canadienne de pédiatrie` | `2025-09-11` | [Les infestations par les poux de tête : une mise à jour clinique](https://cps.ca/fr/documents/position/poux-de-tete) |
| `msss-pediculose` | `MSSS Québec` | `2019-12-01` | [Guide d’intervention — Pédiculose du cuir chevelu (publication 19-271-08W)](https://publications.msss.gouv.qc.ca/msss/fichiers/2019/19-271-08W.pdf) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-pediculose

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-pediculose --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-prophylaxie-antibiotique-valve"></a>
### 22. `pl41-prophylaxie-antibiotique-valve` — Prophylaxie antibiotique de l’endocardite infectieuse (PL 41 / PL 67)

*EN Title:* Antibiotic Prophylaxis for Infective Endocarditis (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-prophylaxie-antibiotique-valve` |
| **Framework / Category** | `PL41` / `prevention-prophylaxis` |
| **Clinical Domains** | cardiologie, infectiologie, medecine-dentaire, prevention |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from AHA 2007 Infective Endocarditis Prevention Guidelines, AHA 2021 Viridans Group Streptococcal IE Scientific Statement, INESSS 2025 Penicillin Allergy decision tool, and OPQ Bill 67 practice framework. |

- **Summary (FR):** Vérification stricte de l’indication d’antibioprophylaxie de l’endocardite infectieuse (EI) chez les porteurs de valve prothétique ou de cardiopathie à très haut risque avant une intervention dentaire admissible, dépistage d’EI active (911), stratification des allergies aux pénicillines selon l’INESSS 2025 et éviction de la clindamycine selon l’AHA.
- **Summary (EN):** Strict verification of infective endocarditis (IE) antibiotic prophylaxis eligibility in prosthetic-valve or highest-risk cardiac patients prior to qualifying dental procedures, active IE emergency screening (911), INESSS 2025 penicillin-allergy stratification, and AHA-aligned clindamycin removal.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence devant toute fièvre inexpliquée, frissons, nouveau souffle cardiaque, signes emboliques (AVC, pétéchies, lésions cutanées) ou dyspnée aiguë après une intervention dentaire ou cardiaque pour éliminer une endocardite infectieuse.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture si le patient ne présente aucun signe infectieux aigu mais s’interroge sur l’admissibilité avant un rendez-vous dentaire à venir.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le prolongement de la loi 41 et du projet de loi 67 (OPQ), le pharmacien peut prescrire une antibioprophylaxie pré-interventionnelle chez le patient porteur d’une cardiopathie à très haut risque lorsque l’indication dentaire et le profil allergique sont conformes aux lignes directrices.
- **Prérequis (`highest-risk-cardiac-verified`):** Condition cardiaque à très haut risque confirmée : valve ou matériel prothétique (TAVI/anneau), antécédent d’EI, cardiopathie congénitale cyanogène admissible ou valvulopathie post-greffe cardiaque. *(réf: `aha-ie-2007`)*
- **Prérequis (`qualifying-dental-procedure`):** Intervention dentaire impliquant la manipulation de la gencive, de la région périapicale ou une perforation de la muqueuse buccale. *(réf: `aha-vgs-ie-2021`)*
- **Exclusion légale (`non-qualifying-cardiac-conditions`):** Prolapsus valvulaire mitral (PVM), bicuspidie aortique isolée, souffle fonctionnel ou endoprothèse coronarienne SANS valve prothétique ni antécédent d’EI : prophylaxie NON indiquée. *(réf: `aha-ie-2007`)*
- **Exclusion légale (`non-qualifying-gi-gu-or-routine-dental`):** Interventions GI ou GU de routine, ou actes dentaires sans atteinte gingivale/muqueuse (radiographie, examen, ajustement orthodontique) : prophylaxie NON recommandée. *(réf: `aha-vgs-ie-2021`)*
- **Exclusion légale (`unable-oral-or-active-infection`):** Incapacité d’avaler par voie orale (requiert dose IV/IM), suspicion d’endocardite active ou chirurgie respiratoire/cutanée infectée nécessitant coordination médicale. *(réf: `aha-vgs-ie-2021`)*

#### Red Flags (7)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `suspected-infective-endocarditis` | `urgent-911` | Fièvre inexpliquée, nouveau souffle ou signes emboliques post-intervention — urgence 911 / hôpital pour hémocultures et échocardiographie (éliminer une EI). | `aha-ie-2007` |
| `unable-oral-route-iv-im` | `refer-md-same-day` | Voie orale impossible — référer à l’équipe médicale/dentaire pour prophylaxie parentérale IM/IV 30–60 min avant l’intervention. | `aha-vgs-ie-2021` |
| `uncertain-cardiac-indication` | `refer-md-72h` | Diagnostic cardiaque à confirmer avant d’initier ou d’écarter l’antibioprophylaxie — vérifier auprès du cardiologue/médecin traitant. | `aha-ie-2007` |
| `respiratory-or-infected-tissue-md` | `refer-md-72h` | Intervention respiratoire invasive ou sur tissu infecté — coordonner l’antibioprophylaxie ciblée (anti-staphylococcique/streptococcique) avec le médecin. | `aha-ie-2007` |
| `non-qualifying-mvp-bav-caution` | `pharmacist-caution` | PVM ou bicuspidie aortique isolée sans antécédent d’EI : l’AHA exclut explicitement ces conditions de la prophylaxie antibiotique. | `aha-ie-2007` |
| `chronic-beta-lactam-switch-caution` | `pharmacist-caution` | Déjà sous bêta-lactamine chronique/récente : choisir un agent non bêta-lactamine (azithromycine ou doxycycline si non enceinte) en raison de la résistance des streptocoques viridans. | `aha-vgs-ie-2021` |
| `pregnancy-lactation-doxycycline-caution` | `pharmacist-caution` | Grossesse ou allaitement : ÉVITER la doxycycline; privilégier l’azithromycine si allergie de type 1 aux pénicillines (amoxicilline/céfalexine sûres si absence d’allergie). | `aha-vgs-ie-2021` |

#### Clinical Calculators (1)

- **`aha-ie-prophylaxis-eligibility` — Vérification d’admissibilité AHA à la prophylaxie de l’EI** (2 items, 2 risk bands) *(réf: `aha-vgs-ie-2021`)*

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Évaluation d’urgence (911) pour éliminer une endocardite infectieuse | Fièvre inexpliquée, nouveau souffle ou signes emboliques après un acte à risque : urgence médicale et bilan par hémocultures avant antibiothérapie. | `aha-ie-2007` |
| 20 | `refer-md-same-day` | Référence pour prophylaxie parentérale IM/IV | Le patient ne peut pas recevoir la dose orale; administration parentérale 30–60 min avant l’acte requise. | `aha-vgs-ie-2021` |
| 30 | `refer-md-72h` | Référence médicale pour confirmation cardiaque ou acte non dentaire | Statut cardiaque imprécis ou acte invasif respiratoire/cutané infecté nécessitant une coordination avec le médecin. | `aha-ie-2007` |
| 35 | `adjust-therapy` | Grossesse + allergie sévère aux pénicillines — proscrire doxycycline, choisir azithromycine | En grossesse avec allergie de type 1 / toxidermie grave aux pénicillines, la doxycycline est contre-indiquée : prescrire l’azithromycine 500 mg (ou coordonner avec le médecin si macrolide contre-indiqué). | `aha-vgs-ie-2021` |
| 36 | `adjust-therapy` | Bêta-lactamine chronique en cours — substituer par azithromycine (ou doxycycline si non enceinte) | Chez un patient déjà sous pénicilline/amoxicilline en continu, ne pas doubler l’amoxicilline ni choisir une céphalosporine : prescrire l’azithromycine (ou doxycycline si >= 8 ans et non enceinte). | `aha-vgs-ie-2021` |
| 40 | `initiate-therapy` | Prescrire la dose unique d’antibioprophylaxie 30–60 min avant l’acte | Cardiopathie à très haut risque et acte dentaire admissible confirmés (score AHA = 3); sélectionner l’agent selon l’allergie INESSS 2025 sans clindamycine. | `aha-vgs-ie-2021` |
| 90 | `observation-supportive` | Antibioprophylaxie NON indiquée — soins dentaires et hygiène buccale | PVM, bicuspidie simple, soin dentaire non traumatique ou endoscopie GI/GU : éviter les antibiotiques inutiles et promouvoir le brossage et suivi dentaire. | `aha-vgs-ie-2021` |
| 95 | `test-then-treat` | Compléter l’évaluation cardiaque, dentaire et allergique | Données insuffisantes : confirmer la cardiopathie, l’acte dentaire, l’absence de fièvre post-intervention, la voie orale, le statut allergique, la bêta-lactamine chronique et la grossesse avant toute décision. | `aha-vgs-ie-2021` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Amoxicillin` | PO | 2 g PO en dose unique 30 à 60 minutes avant l’intervention | Dose unique (rattrapage toléré jusqu’à 2 h après uniquement si oubli) | Si le patient prend déjà une pénicilline ou amoxicilline quotidienne (ex. prophylaxie RAA), privilégier une autre classe (azithromycine/clarithromycine ou doxycycline) en raison de souches résistantes. | `aha-vgs-ie-2021` |
| `first-line` | pediatric | `Amoxicillin` | PO | 50 mg/kg PO en dose unique 30 à 60 minutes avant l’intervention | Dose unique | Si l’enfant reçoit déjà une pénicilline ou amoxicilline quotidienne, substituer par une autre classe (azithromycine ou doxycycline si >= 8 ans) pour éviter les souches résistantes. | `aha-vgs-ie-2021` |
| `allergy-non-type1` | all | `Cefalexin` | PO | Adulte : 2 g PO dose unique 30–60 min avant; Enfant : 50 mg/kg PO dose unique (max 2 g) | Dose unique | Option INESSS 2025 si allergie retardée bénigne non-type 1; éviter toutefois la céfalexine en réaction récente (< 5 ans) à l’amoxicilline/ampicilline (similarité de chaîne latérale R1) ou si anaphylaxie/SJS/TEN/DRESS. | `inesss-pen-allergy` |
| `allergy-type1` | all | `Azithromycin` | PO | Azithromycine ou clarithromycine — Adulte : 500 mg PO dose unique; Enfant : 15 mg/kg PO dose unique (max 500 mg), 30–60 min avant | Dose unique | Note AHA 2021 : la CLINDAMYCINE a été retirée des schémas prophylactiques en raison du risque grave d’infection à C. difficile et d’effets indésirables. Vérifier l’intervalle QT et les interactions CYP3A4 (clarithromycine). | `aha-vgs-ie-2021` |
| `allergy-type1` | all | `Doxycycline` | PO | Adulte et enfant >= 45 kg : 100 mg PO dose unique; Enfant < 45 kg : 2,2 mg/kg PO dose unique, 30–60 min avant | Dose unique | Ajoutée par l’AHA 2021 pour remplacer la clindamycine; prendre avec un grand verre d’eau en position assise/debout; éviter durant la grossesse (préférer azithromycine). | `aha-vgs-ie-2021` |
| `special-population` | all | `Ampicillin` | IV | Si voie orale impossible (équipe médicale/dentaire) : ampicilline 2 g IM/IV (50 mg/kg enfant) ou céfazoline/ceftriaxone 1 g IM/IV (50 mg/kg enfant) 30–60 min avant | Dose unique pré-interventionnelle | — | `aha-vgs-ie-2021` |

#### Follow-Up Plan (2)

- **30 à 60 minutes avant l’intervention dentaire:** Prise confirmée de la dose unique et absence de réaction d’hypersensibilité aiguë. *Si non amélioré:* En cas de réaction allergique aiguë, activer le 911; si la dose a été oubliée juste avant l’acte, elle peut exceptionnellement être prise jusqu’à 2 h après. *(réf: `aha-vgs-ie-2021`)*
- **1 à 8 semaines suivant l’intervention:** Apyrexie et absence de malaise systémique ou de signes emboliques. *Si non amélioré:* Orientation d’urgence (911 / hôpital) si fièvre inexpliquée, frissons ou essoufflement apparaissent. *(réf: `aha-ie-2007`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `aha-ie-2007` | `AHA` | `2007-10-09` | [Prevention of Infective Endocarditis: Guidelines From the American Heart Association (Wilson W et al., Circulation 2007;116:1736-1754)](https://www.ahajournals.org/doi/abs/10.1161/circulationaha.106.183095) |
| `aha-vgs-ie-2021` | `AHA` | `2021-04-15` | [Prevention of Viridans Group Streptococcal Infective Endocarditis: A Scientific Statement From the American Heart Association (Wilson WR et al., Circulation 2021;143:e963-e978)](https://www.ahajournals.org/doi/10.1161/CIR.0000000000000969) |
| `inesss-pen-allergy` | `INESSS` | `2025-10-02` | [Allergie présumée aux pénicillines — Évaluer les risques et optimiser l’usage des bêta-lactamines](https://www.inesss.qc.ca/publications/repertoire-des-publications/publication/allergie-aux-penicillines.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-prophylaxie-antibiotique-valve

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-prophylaxie-antibiotique-valve --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-prophylaxie-cytoprotectrice-ains"></a>
### 23. `pl41-prophylaxie-cytoprotectrice-ains` — Prophylaxie cytoprotectrice chez les patients à risque sous AINS (PL 41 / PL 67)

*EN Title:* Gastroprotective Prophylaxis in High-Risk NSAID Patients (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-prophylaxie-cytoprotectrice-ains` |
| **Framework / Category** | `PL41` / `prevention-prophylaxis` |
| **Clinical Domains** | gastroenterologie, prevention, rhumatologie, geriatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS/CdM NSAID Optimal Use Algorithm, INESSS/CdM PPI Optimal Use Principles, Health Canada pregnancy NSAID safety communication (>= 20 weeks), and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Évaluation et prévention des complications gastro-intestinales induites par les AINS selon l’INESSS : dépistage d’urgence 911 d’hémorragie digestive (hématémèse, méléna, syncope), exclusion des AINS si ulcère actif, DFGe < 30 mL/min ou grossesse >= 20 semaines, stratification déterministe du risque GI, choix d’IPP (pantoprazole si clopidogrel / CYP2C19), contre-indication absolue du misoprostol en grossesse et réévaluation vers la déprescription.
- **Summary (EN):** INESSS-grounded evaluation and prevention of NSAID-induced GI complications: 911 emergency detection of acute GI bleeding (hematemesis, melena, syncope), NSAID avoidance in active PUD, eGFR < 30 mL/min, or pregnancy >= 20 weeks, deterministic GI risk stratification, PPI selection (pantoprazole over omeprazole with clopidogrel / CYP2C19), strict misoprostol pregnancy ban, and NSAID/PPI minimization.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence devant tout signe d’hémorragie digestive aiguë (hématémèse / vomissements marc de café, méléna / selles noires goudronneuses, rectorragie, syncope, hypotension ou douleur épigastrique brutale transfixiante).
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture en l’absence de saignement ou de douleur aiguë grave afin d’obtenir un triage infirmier.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le prolongement de la loi 41 et du cadre élargi du projet de loi 67 (OPQ), le pharmacien peut prescrire une prophylaxie cytoprotectrice par IPP chez un patient admissible exposé à un AINS (ou optimiser le schéma vers un IPP sécuritaire) après exclusion des saignements actifs et contre-indications.
- **Prérequis (`verified-nsaid-or-low-dose-asa-exposure`):** Exposition actuelle ou prévue à un AINS systémique (ou combinaison à risque GI élevé) ne pouvant être remplacée d’emblée par l’acétaminophène ou un traitement topique/non pharmacologique. *(réf: `inesss-ains-algo`)*
- **Prérequis (`gi-risk-and-interaction-stratified`):** Stratification des facteurs de risque GI (âge >= 65 ans, ulcère antérieur, dose élevée d’AINS, AAS/antiplaquettaire, anticoagulant, corticostéroïde, ISRS), du risque CV et de l’interaction clopidogrel-CYP2C19. *(réf: `inesss-principes-ipp`)*
- **Exclusion légale (`active-gi-bleed-or-active-pud`):** Saignement digestif actif (urgence 911) ou ulcère gastroduodénal actif non guéri : proscrire tout AINS et orienter immédiatement vers un médecin. *(réf: `inesss-ains-algo`)*
- **Exclusion légale (`ckd-egfr-under-30-or-pregnancy-20w`):** Insuffisance rénale grave (DFGe < 30 mL/min) ou grossesse >= 20 semaines : les AINS systémiques sont contre-indiqués/à éviter et le misoprostol est formellement proscrit pendant toute la grossesse. *(réf: `inesss-ains-algo`)*

#### Red Flags (7)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `acute-gi-bleed-911` | `urgent-911` | Hémorragie digestive aiguë suspectée (hématémèse, méléna, syncope, choc) — urgence 911 immédiate et arrêt immédiat de tout AINS. | `inesss-ains-algo` |
| `active-pud-or-ckd-egfr-under-30` | `refer-md-same-day` | Ulcère actif ou DFGe < 30 mL/min / IC décompensée — proscrire tout AINS systémique et orienter vers le médecin pour prise en charge et analgésie sécuritaire. | `inesss-ains-algo` |
| `pregnancy-20w-nsaid-avoidance` | `refer-md-same-day` | Grossesse >= 20 semaines — AINS systémiques (toxicité rénale fœtale/oligohydramnios/canal artériel) et misoprostol (abortif) formellement contre-indiqués. | `health-canada-nsaid-pregnancy-20w` |
| `pregnancy-under-20w-misoprostol-ban` | `refer-md-72h` | Grossesse < 20 semaines — MISOPROSTOL STRICTEMENT CONTRE-INDIQUÉ; éviter aussi les AINS systémiques et orienter vers le médecin/obstétricien pour analgésie sécuritaire. | `health-canada-nsaid-pregnancy-20w` |
| `moderate-ckd-triple-whammy-htn-caution` | `pharmacist-caution` | ALERTE RÉNAL/CV (DFGe 30–59, « triple whammy » AINS + IECA/ARA + diurétique, lithium, méthotrexate ou HTA non maîtrisée) : éviter l’AINS systémique et aviser le médecin. | `inesss-ains-algo` |
| `clopidogrel-cyp2c19-ppi-caution` | `pharmacist-caution` | Prise de clopidogrel : ÉVITER l’oméprazole et l’ésoméprazole (inhibition CYP2C19 diminuant l’activation du clopidogrel); prescrire plutôt le pantoprazole. | `inesss-principes-ipp` |
| `anticoagulant-nsaid-bleed-caution` | `pharmacist-caution` | Anticoagulant + AINS : risque majeur d’hémorragie digestive et systémique — éviter l’AINS si possible; si indispensable, associer obligatoirement un IPP et aviser le médecin. | `inesss-ains-algo` |

#### Clinical Calculators (1)

- **`inesss-nsaid-gi-risk` — Score déterministe de risque gastro-intestinal sous AINS (INESSS)** (8 items, 3 risk bands) *(réf: `inesss-ains-algo`)*

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — hémorragie digestive aiguë suspectée | Hématémèse, méléna, syncope ou douleur épigastrique aiguë grave : cesser immédiatement l’AINS et appeler le 911. | `inesss-ains-algo` |
| 20 | `refer-md-same-day` | Référence médicale le jour même et éviction des AINS (ulcère actif, DFGe < 30 ou grossesse >= 20 sem.) | Contre-indication absolue aux AINS systémiques; cessez l’AINS, proscrire le misoprostol si grossesse et orienter vers le médecin pour alternative sécuritaire et prise en charge. | `inesss-ains-algo` |
| 25 | `refer-md-72h` | Référence médicale — grossesse < 20 sem. (éviter AINS, misoprostol proscrit) | En grossesse < 20 semaines, privilégier les alternatives sans AINS et obtenir une révision médicale/obstétricale plutôt que d’amorcer célécoxib + IPP; misoprostol formellement proscrit. | `health-canada-nsaid-pregnancy-20w` |
| 30 | `initiate-therapy` | Risque GI élevé (>= 2 ou ulcère compliqué) — IPP obligatoire (pantoprazole si clopidogrel) + célécoxib si CV faible / déprescrire l’AINS | Risque GI élevé : privilégier l’arrêt de l’AINS; si indispensable et faible risque CV, célécoxib + IPP (pantoprazole si clopidogrel). Si MCV, IC ou HTA non maîtrisée : éviter TOUT AINS systémique. | `inesss-ains-algo` |
| 40 | `initiate-therapy` | Risque GI modéré (1 facteur) — prescrire la gastroprotection par IPP (pantoprazole/oméprazole) et minimiser l’AINS | Présence d’un facteur de risque GI modéré : prescrire pantoprazole 20–40 mg DIE (obligatoire si clopidogrel) ou oméprazole 20 mg DIE durant la prise de l’AINS tout en visant la dose minimale. | `inesss-principes-ipp` |
| 50 | `observation-supportive` | Risque GI faible (0 facteur) — IPP non requis; minimisation et déprescription de l’AINS | Aucun facteur de risque GI identifié : éviter la surprescription d’IPP; maintenir l’AINS à la dose minimale efficace pour une durée brève et substituer par acétaminophène ou topique dès que possible. | `inesss-principes-ipp` |
| 95 | `test-then-treat` | Compléter le dépistage (saignement GI, DFGe/ulcère, grossesse, facteurs de risque et clopidogrel) | Évaluation incomplète : exclure tout saignement actif, ulcère actif, DFGe < 30 mL/min et grossesse, puis recueillir l’ensemble des facteurs de risque GI avant de prescrire un IPP. | `inesss-ains-algo` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Pantoprazole` | PO | 20 mg à 40 mg PO DIE (30 à 60 minutes avant le déjeuner) | Strictement limitée à la durée de l’exposition à l’AINS | IPP privilégié chez les patients sous CLOPIDOGREL (inhibition CYP2C19 minimale comparée à l’oméprazole). Réévaluer pour déprescrire dès l’arrêt de l’AINS. | `inesss-principes-ipp` |
| `first-line` | adult | `Omeprazole` | PO | 20 mg PO DIE (30 à 60 minutes avant le déjeuner) | Durée de la prise d’AINS uniquement | PROSCRIRE en association avec le CLOPIDOGREL (inhibition du CYP2C19 réduisant l’effet antiplaquettaire; utiliser plutôt le pantoprazole). Espacer les sels de fer/vitamine B12 si usage prolongé. | `inesss-principes-ipp` |
| `second-line` | adult | `Celecoxib + Pantoprazole` | PO | Célécoxib 100 mg PO BID (ou 200 mg DIE) + pantoprazole 40 mg PO DIE — si très haut risque GI ET faible risque CV | Durée la plus courte possible avec réévaluation périodique | Contre-indiqué si allergie aux sulfamidés, MCV établie/AVC/IC/HTA non maîtrisée (éviter TOUT AINS systémique en haut risque CV), DFGe < 30 mL/min ou grossesse >= 20 sem. L’ajout d’AAS annule l’épargne GI. | `inesss-ains-algo` |
| `special-population` | adult | `Misoprostol (strictly non-pregnant; PPI preferred)` | PO | 200 mcg PO BID à QID avec aliments (rarement utilisé en raison des diarrhées/crampes; IPP nettement mieux toléré) | Durée de l’AINS chez un patient non susceptible d’être enceint | CONTRE-INDICATION ABSOLUE EN GROSSESSE (agent abortif/utérotonique et malformations fœtales) et chez toute personne en âge de procréer sans contraception hautement efficace confirmée. | `inesss-ains-algo` |

#### Follow-Up Plan (2)

- **2 à 4 semaines après l’amorce de la gastroprotection:** Absence de dyspepsie, de douleur épigastrique ou de signe de saignement digestif, et observance à l’IPP. *Si non amélioré:* Suspendre l’AINS et référer au médecin si symptômes gastriques persistants; composer le 911 si méléna ou hématémèse. *(réf: `inesss-ains-algo`)*
- **À l’arrêt de l’AINS (ou tous les 3 à 6 mois si traitement chronique):** Réévaluation de la nécessité de poursuivre l’AINS et arrêt ou sevrage de l’IPP en l’absence d’autre indication. *Si non amélioré:* Envisager un sevrage progressif (demi-dose ou aux 2 jours pendant 2–4 semaines) si l’IPP était pris > 8 semaines pour éviter l’hyperacidité rebond. *(réf: `inesss-principes-ipp`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-ains-algo` | `INESSS` | `2010-03-31` | [Algorithme d’utilisation des anti-inflammatoires non stéroïdiens (AINS)](https://www.inesss.qc.ca/publications/repertoire-des-publications/publication/algorithme-dutilisation-des-anti-inflammatoires-non-steroidiens.html) |
| `inesss-principes-ipp` | `INESSS` | `2010-03-31` | [Principes d’usage optimal des inhibiteurs de la pompe à protons (IPP)](https://www.inesss.qc.ca/publications/repertoire-des-publications/publication/usage-optimal-a-long-terme-des-inhibiteurs-de-la-pompe-a-protons.html) |
| `health-canada-nsaid-pregnancy-20w` | `Santé Canada` | `2021-06-08` | [Labelling update regarding the use of non-steroidal anti-inflammatory drugs (NSAIDs) beyond 20 weeks of pregnancy](https://recalls-rappels.canada.ca/en/alert-recall/labelling-update-regarding-use-non-steroidal-anti-inflammatory-drugs-nsaids-beyond-20) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-prophylaxie-cytoprotectrice-ains

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-prophylaxie-cytoprotectrice-ains --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-prophylaxie-paludisme"></a>
### 24. `pl41-prophylaxie-paludisme` — Prophylaxie du paludisme (malaria) (PL 41 / PL 67)

*EN Title:* Malaria Chemoprophylaxis (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-prophylaxie-paludisme` |
| **Framework / Category** | `PL41` / `prevention-prophylaxis` |
| **Clinical Domains** | medecine-des-voyages, infectiologie, prevention, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CATMAT Canadian Recommendations for the Prevention and Treatment of Malaria (CCDR 2018), CDC Yellow Book Malaria guidance, INSPQ Santé-Voyage Guide, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Évaluation prévoyage et triage post-voyage du paludisme selon le CCMTMV, le CDC Yellow Book et l’INSPQ : détection d’urgence 911 de toute fièvre dans les 3 mois suivant le retour (frottis sanguin immédiat), sélection de la chimioprophylaxie selon la résistance à la chloroquine, dépistage du déficit en G6PD avant la primaquine, contre-indications neuropsychiatriques/cardiaques de la méfloquine, grossesse et protection antivectorielle.
- **Summary (EN):** Pre-travel malaria chemoprophylaxis and post-travel fever triage grounded in CATMAT, CDC Yellow Book, and INSPQ: 911 emergency routing for post-travel fever within 3 months (STAT malaria smear), chloroquine-resistance regimen selection, mandatory G6PD screening before primaquine/tafenoquine, mefloquine psychiatric/seizure/cardiac exclusions, pregnancy stratification, and vector protection.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** URGENCE MÉDICALE 911 : toute fièvre, frissons, céphalée, confusion, ictère ou malaise survenant dans les 3 mois (jusqu’à 1 an) suivant un séjour en zone impaludée doit être évalué IMMÉDIATEMENT à l’urgence avec frottis sanguin / TDR pour éliminer Plasmodium falciparum.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture uniquement pour des questions non urgentes prévoyage en l’absence totale de fièvre ou de symptôme post-retour.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le prolongement de la loi 41 et du cadre élargi du projet de loi 67 (OPQ), le pharmacien peut prescrire la chimioprophylaxie antipaludique adaptée au profil de résistance de la destination et aux facteurs individuels, après exclusion des contre-indications organiques et neuropsychiatriques.
- **Prérequis (`verified-malaria-endemic-itinerary`):** Itinéraire vérifié avec exposition significative à une zone impaludée selon les cartes INSPQ/CDC/CCMTMV (distinction stricte des zones sensibles vs résistantes à la chloroquine). *(réf: `catmat-malaria-2018`)*
- **Prérequis (`agent-specific-safety-screening`):** Dépistage systématique : fonction rénale (ClCr >= 30 mL/min pour atovaquone-proguanil), grossesse/âge, antécédents psychiatriques/convulsions/conduction cardiaque (méfloquine) et statut G6PD (primaquine/tafenoquine). *(réf: `cdc-yellowbook-malaria`)*
- **Exclusion légale (`post-travel-febrile-illness`):** Patient fébrile au retour d’une zone impaludée (< 3 mois à 1 an) : urgence médicale absolue (911); le pharmacien ne doit jamais initier de traitement empirique ni retarder le frottis sanguin. *(réf: `catmat-malaria-2018`)*
- **Exclusion légale (`g6pd-unscreened-or-deficient-8-aminoquinoline`):** Déficit en G6PD connu ou statut G6PD non vérifié par analyse quantitative : contre-indication formelle à la primaquine et à la tafenoquine (risque d’hémolyse intravasculaire grave). *(réf: `catmat-malaria-2018`)*
- **Exclusion légale (`pregnancy-with-compounded-contraindications`):** Grossesse en zone résistante à la chloroquine avec contre-indication à la méfloquine (ou nourrisson < 5 kg / comorbidité complexe) : référence en clinique santé-voyage ou obstétrique pour réévaluer le voyage. *(réf: `inspq-sante-voyage`)*

#### Red Flags (7)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `post-travel-malaria-fever-emergency` | `urgent-911` | Fièvre au retour d’une zone impaludée (<= 3 mois) — URGENCE 911 / hôpital pour frottis sanguin immédiat (éliminer Plasmodium falciparum). | `catmat-malaria-2018` |
| `g6pd-deficiency-primaquine-ban` | `pharmacist-caution` | Déficit en G6PD (ou statut inconnu) : primaquine et tafénoquine formellement proscrites (risque d’anémie hémolytique aiguë grave). | `catmat-malaria-2018` |
| `mefloquine-neuropsychiatric-cardiac-ci` | `pharmacist-caution` | Antécédent psychiatrique, convulsions ou trouble de conduction : méfloquine contre-indiquée; opter pour atovaquone-proguanil ou doxycycline. | `cdc-yellowbook-malaria` |
| `pregnancy-malaria-teratogen-and-severity` | `refer-md-72h` | Grossesse et voyage en zone impaludée : risque élevé de paludisme grave; doxycycline et atovaquone-proguanil évitées (et primaquine proscrite). Avis obstétrical/santé-voyage recommandé. | `inspq-sante-voyage` |
| `severe-renal-atovaquone-proguanil-ci` | `pharmacist-caution` | ClCr < 30 mL/min : éviter l’atovaquone-proguanil (risque d’accumulation du proguanil); privilégier la doxycycline ou la méfloquine. | `catmat-malaria-2018` |
| `infant-under-5kg-malaria-exclusion` | `refer-md-72h` | Nourrisson < 5 kg : exclu de la chimioprophylaxie antipaludique standard en pharmacie (atovaquone-proguanil et méfloquine non recommandés < 5 kg) — orienter en clinique santé-voyage/pédiatrie. | `catmat-malaria-2018` |
| `mefloquine-insufficient-lead-time` | `pharmacist-caution` | Départ <= 14 jours : délai insuffisant pour évaluer la tolérance de la méfloquine (amorce requise 2–3 sem. avant); privilégier atovaquone-proguanil ou doxycycline (1–2 j avant). | `catmat-malaria-2018` |

#### Clinical Calculators (1)

- **`malaria-prophylaxis-constraint-index` — Indice de complexité de sélection de la chimioprophylaxie palustre** (6 items, 3 risk bands) *(réf: `catmat-malaria-2018`)*

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — fièvre post-voyage en zone impaludée | Toute fièvre <= 3 mois (jusqu’à 1 an) après un séjour en zone impaludée est un paludisme jusqu’à preuve du contraire; un frottis sanguin/TDR d’urgence est vital. | `catmat-malaria-2018` |
| 15 | `refer-specialist` | Orientation spécialisée — nourrisson < 5 kg exclu de la chimioprophylaxie standard | Chez le nourrisson < 5 kg, l’atovaquone-proguanil, la méfloquine et la doxycycline ne sont pas admissibles : référer en clinique santé-voyage / pédiatrie (et privilégier la protection physique). | `catmat-malaria-2018` |
| 20 | `refer-specialist` | Orientation clinique santé-voyage / obstétrique (grossesse, < 5 kg ou cumul de CI) | Grossesse en zone endémique (éviter doxycycline, atovaquone-proguanil et primaquine), poids < 5 kg ou cumul de contre-indications aux 3 options de 1re ligne. | `inspq-sante-voyage` |
| 25 | `refer-specialist` | Orientation santé-voyage — délai <= 14 j avec ClCr < 30 et âge < 8 ans | Délai <= 14 jours insuffisant pour amorcer la méfloquine 2–3 sem. avant le départ alors que l’atovaquone-proguanil (ClCr < 30) et la doxycycline (< 8 ans) sont contre-indiquées. | `catmat-malaria-2018` |
| 30 | `observation-supportive` | Aucune chimioprophylaxie — protection antivectorielle uniquement | Destination sans transmission palustre ou à risque très faible où les répulsifs (DEET/icaridine) et moustiquaires suffisent selon l’INSPQ et le CCMTMV. | `inspq-sante-voyage` |
| 40 | `initiate-therapy` | Prescrire la chloroquine (zone sensible documentée uniquement) + protection antivectorielle | Destination exclusivement sensible à la chloroquine sans fièvre post-voyage chez un voyageur >= 5 kg non enceinte; débuter 1–2 sem. avant et poursuivre 4 sem. après. | `catmat-malaria-2018` |
| 50 | `initiate-therapy` | Prescrire la chimioprophylaxie pour zone résistante à la chloroquine + protection antivectorielle | Zone résistante à la chloroquine chez un voyageur >= 5 kg admissible : sélectionner atovaquone-proguanil (si ClCr >= 30), doxycycline (si >= 8 ans) ou méfloquine (si aucune CI et >= 2–3 sem. avant départ). | `catmat-malaria-2018` |
| 95 | `test-then-treat` | Compléter le dépistage (fièvre au retour, carte de résistance, ClCr, grossesse, CI méfloquine) | Renseignements insuffisants pour sécuriser la prescription : vérifier l’itinéraire exact, la fonction rénale, les contre-indications psychiatriques/convulsives, la grossesse et l’absence de fièvre post-retour. | `catmat-malaria-2018` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Atovaquone / Proguanil` | PO | Adulte & > 40 kg : 250/100 mg PO DIE; Enfant (5–8 kg : 1/2 cp péd.; > 8–10 kg : 3/4 cp; > 10–20 kg : 1 cp péd. 62,5/25 mg; > 20–30 kg : 2 cp; > 30–40 kg : 3 cp) avec repas gras ou lait | 1–2 jours avant, chaque jour sur place et 7 jours après le départ | Monographie Santé Canada : approuvée >= 11 kg; le dosage 5–10 kg (1/2 à 3/4 cp péd.) repose sur le CCMTMV/CDC hors monographie. ÉVITER si ClCr < 30 mL/min, grossesse ou allaitement d’un nourrisson < 5 kg. Répéter si vomissement < 1 h. | `catmat-malaria-2018` |
| `first-line` | all | `Doxycycline` | PO | Adulte & >= 45 kg : 100 mg PO DIE; Enfant >= 8 ans (< 45 kg) : 2 mg/kg PO DIE (max 100 mg/j) | 1–2 jours avant, chaque jour sur place et 28 jours (4 semaines) après la sortie | Prendre avec aliments et grand verre d’eau en position assise/debout >= 30 min avant le coucher (œsophagite); écran solaire FPS >= 30 (photosensibilité); ÉVITER en grossesse et < 8 ans; compatible en allaitement. | `cdc-yellowbook-malaria` |
| `first-line` | all | `Mefloquine` | PO | 1x/semaine (cp 250 mg sel) — > 45 kg : 1 cp (250 mg); 31–45 kg : 3/4 cp; 20–30 kg : 1/2 cp; 10–19 kg : 1/4 cp; 5–9 kg : 5 mg/kg sel (éviter < 5 kg) | 2–3 semaines avant (évaluer la tolérance), hebdomadaire sur place et 4 semaines après | CONTRE-INDIQUÉE si dépression, anxiété, psychose, antécédent psychiatrique, épilepsie ou trouble de conduction cardiaque. Cesser immédiatement et substituer dès l’apparition d’insomnie, rêves intenses, anxiété ou changement d’humeur. | `catmat-malaria-2018` |
| `special-population` | all | `Chloroquine phosphate` | PO | Adulte : 500 mg sel (300 mg base) PO 1x/semaine; Enfant : 5 mg base/kg PO 1x/semaine (max 300 mg base) — ZONES SENSIBLES UNIQUEMENT | 1–2 semaines avant, hebdomadaire sur place et 4 semaines après | Inefficace en zone résistante; sûre durant la grossesse et l’allaitement si zone sensible. Surveiller rétinopathie (usage prolongé), poussée de psoriasis et intervalle QT. | `catmat-malaria-2018` |
| `second-line` | adult | `Primaquine` | PO | Adulte : 30 mg base (52,6 mg sel) PO DIE; Enfant : 0,5 mg base/kg PO DIE (max 30 mg base) avec aliments | 1–2 jours avant, chaque jour sur place et 7 jours après le départ | EXIGE un dosage quantitatif G6PD normal avant prescription (même exigence pour la tafénoquine, réservée aux >= 18 ans Santé Canada / >= 16 ans FDA non enceintes). Contre-indiquée en grossesse et allaitement sans statut G6PD du nourrisson. | `catmat-malaria-2018` |

#### Follow-Up Plan (2)

- **Avant le départ (surtout sous méfloquine débutée 2–3 sem. avant):** Tolérance neuropsychiatrique et digestive satisfaisante avant l’entrée en zone impaludée. *Si non amélioré:* Substituer rapidement vers l’atovaquone-proguanil ou la doxycycline en cas de rêves intenses, anxiété, insomnie ou intolérance sous méfloquine. *(réf: `catmat-malaria-2018`)*
- **Fin de la cure post-retour et jusqu’à 3 mois (ou 1 an) post-voyage:** Observance complète des doses post-retour et absence de fièvre, frissons ou syndrome viral. *Si non amélioré:* Activer le 911 / urgence hospitalière immédiatement si une fièvre survient afin d’effectuer frottis et TDR antipalustre sans délai. *(réf: `catmat-malaria-2018`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `catmat-malaria-2018` | `CCMTMV / ASPC` | `2018-04-05` | [Recommandations canadiennes pour la prévention et le traitement du paludisme](https://www.canada.ca/en/public-health/services/reports-publications/canada-communicable-disease-report-ccdr/monthly-issue/2018-44/issue-4-april-5-2018/article-1-canadian-recommendations-prevention-treatment-malaria.html) |
| `cdc-yellowbook-malaria` | `CDC` | `2024-05-01` | [CDC Yellow Book — Travel-Associated Infections & Diseases: Malaria](https://www.cdc.gov/yellow-book/hcp/travel-associated-infections-diseases/malaria.html) |
| `inspq-sante-voyage` | `INSPQ` | `2025-01-01` | [Guide d’intervention santé-voyage — Paludisme](https://www.inspq.qc.ca/sante-voyage/guide) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-prophylaxie-paludisme

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-prophylaxie-paludisme --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-rhinite-allergique"></a>
### 25. `pl41-rhinite-allergique` — Rhinite allergique saisonnière ou apériodique (PL 41 / PL 67)

*EN Title:* Seasonal or Perennial Allergic Rhinitis (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-rhinite-allergique` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | allergologie, orl, pediatrie, geriatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from the 2024 Focused Allergic Rhinitis Practice Parameter for Canada (Ellis et al., Allergy Asthma Clin Immunol, PMC11311964), Health Canada DPD respiratory monographs, and the OPQ Bill 67 practice framework. |

- **Summary (FR):** Démarche clinique pour trier la rhinite allergique, détecter l’anaphylaxie/crise d’asthme (911) et les signes d’alarme unilatéraux ou de rhinorrhée cérébrospinale, privilégier les corticostéroïdes intranasaux (vaporisation latérale) et antihistaminiques non sédatifs, éviter les agents sédatifs de 1re génération en gériatrie et limiter les décongestionnants topiques à <= 3–5 jours.
- **Summary (EN):** Clinical pathway for allergic rhinitis triage: screen anaphylaxis/asthma flares (911) and unilateral/epistaxis/CSF leak alarms, prioritize intranasal corticosteroids (lateral nozzle aim) and 2nd-generation non-sedating oral antihistamines or INAH/INCS combos, avoid 1st-gen sedating agents in older adults/drivers, and cap topical decongestants at <= 3–5 days.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence d’angio-œdème des lèvres/langue/gorge, de stridor, d’urticaire généralisée avec dyspnée, de respiration sifflante aiguë ou de crise d’asthme sévère.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture pour un triage infirmier si la rhinite s’accompagne de symptômes atypiques sans signe d’anaphylaxie ni détresse respiratoire.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 41 (2018), le pharmacien pouvait prescrire en rhinite allergique avec diagnostic et ordonnance antérieure <= 5 ans. Sous les décrets PL 67 (en vigueur le 2026-12-09), la rhinite allergique devient un problème courant admissible à l’évaluation et à la prescription autonome selon les critères cliniques.
- **Prérequis (`typical-bilateral-allergic-symptoms`):** Symptômes bilatéraux typiques (prurit nasal, éternuements en salves, rhinorrhée aqueuse claire, congestion nasale) sans signe d’alarme structurel ou infectieux. *(réf: `canadian-ar-2024`)*
- **Prérequis (`age-2-years-and-molecule-fit`):** Patient âgé de 2 ans ou plus avec vérification de l’âge pédiatrique minimal propre à chaque molécule intranasale ou orale selon la monographie canadienne. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`infant-under-2-years`):** Enfant âgé de moins de 2 ans — évaluation médicale requise avant toute pharmacothérapie antiallergique. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`unilateral-epistaxis-csf-or-severe-pain`):** Obstruction nasale unilatérale fixe, polypose suspectée, épistaxis récurrente, écoulement unilatéral clair post-traumatique (fuite de LCR), anosmie ou douleur faciale sévère. *(réf: `canadian-ar-2024`)*
- **Exclusion légale (`anaphylaxis-or-acute-asthma`):** Signes d’anaphylaxie, angio-œdème ou bronchospasme asthmatique aigu -> urgence 911 immédiate. *(réf: `opq-pl67`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `anaphylaxis-asthma-emergency` | `urgent-911` | Anaphylaxie, angio-œdème ou crise d’asthme aiguë — composer immédiatement le 911. | `opq-pl67` |
| `unilateral-epistaxis-csf-referral` | `refer-md-same-day` | Obstruction unilatérale, épistaxis récurrente, fuite suspectée de LCR ou douleur faciale sévère — évaluation médicale/ORL rapide. | `canadian-ar-2024` |
| `pediatric-under-2-referral` | `refer-md-same-day` | Enfant de moins de 2 ans — évaluation médicale requise. | `health-canada-dpd` |
| `pl41-to-pl67-prior-rx-check` | `pharmacist-caution` | Première présentation ou ordonnance > 5 ans : sous le PL 41 antérieur au 2026-12-09, une ordonnance <= 5 ans était requise; dès le 2026-12-09 (PL 67), la prescription autonome s’applique (Règle 30). | `opq-pl67` |
| `rhinitis-medicamentosa-caution` | `pharmacist-caution` | Risque de rhinite médicamenteuse : cesser oxymétazoline/xylométazoline (limite stricte <= 3–5 j) et relayer par CSI intranasal + irrigation saline. | `health-canada-dpd` |
| `avoid-first-gen-sedating-ah` | `pharmacist-caution` | Éviter tout antihistaminique sédatif de 1re génération (diphenhydramine, chlorphéniramine, hydroxyzine) — critères de Beers, somnolence et risque de chute/accident. | `canadian-ar-2024` |
| `avoid-oral-decongestant-htn` | `pharmacist-caution` | Éviter la pseudoéphédrine et la phényléphrine orales en HTA non maîtrisée, coronaropathie ou grossesse. | `health-canada-dpd` |
| `pregnancy-lactation-ar-caution` | `pharmacist-caution` | Grossesse/allaitement : privilégier l’irrigation saline; si besoin, budésonide intranasal ou cétirizine/loratadine (éviter décongestionnants au 1er trimestre). | `health-canada-dpd` |

#### Clinical Calculators (1)

- **`ar-therapy-tier-score` — Stratification thérapeutique de la rhinite allergique** (4 items, 4 risk bands) *(réf: `canadian-ar-2024`)*

#### Decision Tree Outcomes (5)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 — Anaphylaxie ou crise d’asthme | Signes d’atteinte respiratoire ou d’angio-œdème menaçant les voies aériennes. | `opq-pl67` |
| 20 | `refer-md-same-day` | Référence médicale — Signe d’alarme ORL ou âge < 2 ans | Exclusion d’une masse, sinusite compliquée, fuite de LCR, épistaxis récurrente ou évaluation pédiatrique < 2 ans. | `canadian-ar-2024` |
| 30 | `initiate-therapy` | Amorcer vaporisateur combiné INAH/CSI (>= 6 ans) ou optimiser technique | Chez les patients >= 6 ans réfractaires au CSI seul (avec technique vérifiée et sans signe d’alarme), le combo INAH/CSI offre un soulagement supérieur et rapide (15–30 min). | `canadian-ar-2024` |
| 40 | `initiate-therapy` | Amorcer CSI intranasal (ou AH2 non sédatif) + hygiène nasale | Tableau allergique typique (>= 2 ans) sans exclusion : CSI en 1re intention si congestion ou persistance; AH2 non sédatif si symptômes légers/intermittents ou préférence patient (vérifier date PL 67 2026-12-09 si pas d’ordonnance <= 5 ans). | `canadian-ar-2024` |
| 90 | `observation-supportive` | Irrigation saline isotonique et contrôle environnemental | Mesures de base sûres à tout âge et réévaluation si les symptômes persistent ou s’aggravent. | `canadian-ar-2024` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Mometasone / Fluticasone / Budesonide / Ciclesonide` | Intranasal spray | Mométasone 50 mcg (2 vap/narine DIE >= 12 ans; 1 vap 3–11 ans), fluticasone furoate (>= 2 ans) ou propionate (>= 4 ans), budésonide (>= 6 ans), ciclésonide (>= 6 ans RAS, >= 12 ans RAP; >= 12 ans au Canada) | Quotidien durant la saison ou en continu si apériodique | Diriger l’embout latéralement vers le coin externe de l’œil (loin de la cloison nasale; main droite -> narine gauche) pour éviter épistaxis et perforation septale. Effet maximal en 1–2 semaines. | `canadian-ar-2024` |
| `first-line` | all | `Cetirizine / Loratadine / Fexofenadine / Bilastine / Rupatadine` | PO | Bilastine 10 mg DIE (4–11 ans et >= 16 kg), 20 mg DIE (>= 12 ans); rupatadine liq. 2,5 mg (10–25 kg) ou 5 mg (>= 25 kg) DIE (2–11 ans), 10 mg DIE (>= 12 ans); cétirizine 2,5–5 mg/j (2–5 ans), 5–10 mg DIE (>= 6 ans); loratadine 5 mg (2–9 ans / <= 30 kg), 10 mg (>= 10 ans / > 30 kg); fexofénadine 30 mg BID (6–11 ans), 60 mg BID ou 180 mg DIE (>= 12 ans) | Au besoin ou quotidien durant l’exposition | Agents peu/non sédatifs privilégiés (fexofénadine/bilastine sans somnolence; bilastine à jeun sans jus de fruit; rupatadine à éviter avec inhibiteurs CYP3A4). Proscrire les antihistaminiques de 1re génération en gériatrie/conduite. | `health-canada-dpd` |
| `second-line` | all | `Azelastine-Fluticasone / Olopatadine-Mometasone` | Intranasal spray | Azélastine/fluticasone 137/50 mcg : 1 vap/narine BID (>= 6 ans), ou olopatadine/mométasone : 1 vap/narine BID (6–11 ans) ou 2 vap/narine BID (>= 12 ans) | Traitement continu durant les poussées modérées à sévères | Association en dispositif unique plus efficace que CSI + AH oral selon les lignes directrices canadiennes 2024; début d’action en 15–30 min. Incliner la tête légèrement vers l’avant pour limiter l’arrière-goût amer. | `canadian-ar-2024` |
| `supportive` | adult | `Oxymetazoline / Xylometazoline` | Intranasal spray | Oxymétazoline 0,05 % ou xylométazoline 0,1 % : 1–2 vap/narine BID–TID en pont court terme si congestion extrême | STRICTEMENT <= 3 à 5 jours consécutifs | Dépasser 3–5 jours provoque une rhinite médicamenteuse (congestion rebond). Éviter chez < 6–12 ans selon la concentration, en grossesse et en HTA non maîtrisée. | `health-canada-dpd` |
| `special-population` | pregnancy | `Budesonide intranasal / Cetirizine / Loratadine` | Intranasal / PO | Irrigation saline d’abord; si insuffisant, budésonide intranasal 64 mcg 1–2 vap/narine DIE, ou cétirizine 10 mg / loratadine 10 mg PO DIE | Dose minimale efficace pendant la période symptomatique | Éviter les décongestionnants oraux (pseudoéphédrine, phényléphrine) durant la grossesse, particulièrement au 1er trimestre. | `health-canada-dpd` |

#### Follow-Up Plan (2)

- **1 à 2 semaines:** Évaluation de l’efficacité du CSI (pic à 1–2 sem.), vérification de la technique latérale (absence d’épistaxis) et sevrage réussi d’un éventuel décongestionnant topique. *Si non amélioré:* Corriger la technique d’application/irrigation saline ou passer vers l’association intranasale INAH/CSI si observance adéquate. *(réf: `canadian-ar-2024`)*
- **4 semaines:** Maîtrise globale nasale/oculaire et vérification de l’absence de symptômes asthmatiques associés. *Si non amélioré:* Référer au médecin ou allergologue pour tests cutanés/IgE spécifiques et considération d’immunothérapie allergénique (sublinguale ou sous-cutanée). *(réf: `canadian-ar-2024`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `canadian-ar-2024` | `CSACI / Allergy, Asthma & Clinical Immunology` | `2024-08-08` | [Focused allergic rhinitis practice parameter for Canada (Ellis AK et al., Allergy Asthma Clin Immunol 2024;20:45)](https://pmc.ncbi.nlm.nih.gov/articles/PMC11311964/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Corticostéroïdes intranasaux et antihistaminiques](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-rhinite-allergique

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-rhinite-allergique --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-supplementation-vitaminique-perinatalite"></a>
### 26. `pl41-supplementation-vitaminique-perinatalite` — Supplémentation vitaminique en périnatalité et prévention des ATN (PL 41 / PL 67)

*EN Title:* Perinatal Vitamin & Folic Acid Supplementation (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-supplementation-vitaminique-perinatalite` |
| **Framework / Category** | `PL41` / `prevention-prophylaxis` |
| **Clinical Domains** | perinatalite, prevention, gynecologie-obstetrique, nutrition |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from SOGC Clinical Practice Guideline on Folic Acid and Multivitamin Supplementation (No. 427, 2022), Health Canada Prenatal Folic Acid & Vitamin A nutrition guidance, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Stratification périconceptionnelle du risque d’anomalies du tube neural (ATN) en 3 paliers selon la SOGC et Santé Canada (faible 0,4 mg, modéré 1,0 mg, élevé 4–5 mg/jour jusqu’à 12 semaines de gestation puis 0,4–1,0 mg), dépistage préalable de la carence en vitamine B12 avant les fortes doses, éviction stricte des excès de vitamine A préformée (> 10 000 UI/jour) et optimisation de l’absorption du fer prénatal.
- **Summary (EN):** Periconceptional 3-tier neural tube defect (NTD) risk stratification grounded in SOGC and Health Canada guidelines (low 0.4 mg, moderate 1.0 mg, high 4–5 mg/day through 12 weeks GA then step-down to 0.4–1.0 mg), B12 deficiency screening before high-dose folate, strict avoidance of excess preformed vitamin A (> 10,000 IU/day), and prenatal iron absorption spacing.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en cas de convulsion active, déficit neurologique focal aigu, ataxie sévère brutale, déshydratation grave sur hyperémèse gravidique ou réaction anaphylactique.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture en l’absence de drapeau rouge aigu pour un soutien infirmier périnatal.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le prolongement de la loi 41 et du cadre élargi du projet de loi 67 (OPQ), le pharmacien peut évaluer les facteurs de risque périnataux et prescrire une supplémentation en acide folique et multivitamines prénatales (0,4 mg, 1 mg ou 4–5 mg selon le palier SOGC) dès la préconception.
- **Prérequis (`periconceptional-or-pregnant-lactating-status`):** Personne en âge de procréer planifiant une grossesse (>= 2–3 mois avant conception), susceptible d’être enceinte, enceinte ou en période post-partum/allaitement. *(réf: `sogc-folic-acid`)*
- **Prérequis (`ntd-b12-and-vitamin-a-screened`):** Évaluation des 3 paliers de risque d’ATN (SOGC), vérification du risque de carence en vitamine B12 avant > 1 mg/j de folate et vérification de la limite de vitamine A préformée (<= 10 000 UI/jour). *(réf: `health-canada-folic-acid`)*
- **Exclusion légale (`uninvestigated-neuro-seizure-or-severe-gi`):** Symptômes neurologiques inexpliqués, convulsions mal maîtrisées, malabsorption grave non investiguée ou exposition à un rétinoïde systémique tératogène : référence médicale urgente requise. *(réf: `sogc-folic-acid`)*
- **Exclusion légale (`unscreened-b12-deficiency-high-dose-folate`):** Risque ou soupçon de carence en vitamine B12 (véganisme strict, chirurgie bariatrique, anémie macrocytaire, metformine/IPP prolongés) : doser la B12 sérique avant d’administrer > 1 mg/j d’acide folique. *(réf: `health-canada-folic-acid`)*

#### Red Flags (4)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `acute-seizure-neuro-emergency-911` | `urgent-911` | Convulsions actives, déficit neurologique aigu ou déshydratation sévère — urgence 911 immédiate. | `sogc-folic-acid` |
| `teratogenic-excess-vitamin-a-or-retinoid` | `refer-md-same-day` | Vitamine A préformée > 10 000 UI/jour ou rétinoïde systémique — risque tératogène majeur; CESSER immédiatement et consulter le médecin le jour même. | `health-canada-folic-acid` |
| `antiseizure-or-folate-antagonist-md-review` | `refer-md-72h` | Anticonvulsivant (valproate, carbamazépine, etc.) ou antagoniste du folate : coordination médicale requise pour optimiser le traitement tératogène et ajuster la dose de folate. | `sogc-folic-acid` |
| `b12-deficiency-masking-caution` | `refer-md-72h` | Risque de carence en vitamine B12 ou symptômes neurologiques : l’acide folique > 1 mg/j peut masquer l’anémie mégaloblastique tout en laissant progresser les lésions nerveuses — doser la B12 sérique. | `health-canada-folic-acid` |

#### Clinical Calculators (1)

- **`sogc-ntd-folate-risk-tier` — Stratification SOGC du risque d’anomalies du tube neural (ATN) en 3 paliers** (6 items, 3 risk bands) *(réf: `sogc-folic-acid`)*

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — convulsions, déficit neurologique aigu ou hyperémèse grave | Situation médicale ou obstétricale aiguë nécessitant une stabilisation immédiate aux urgences. | `sogc-folic-acid` |
| 20 | `refer-md-same-day` | Référence médicale le jour même — excès de vitamine A (> 10 000 UI) ou rétinoïde | Risque tératogène grave imposant l’arrêt immédiat du rétinoïde ou du supplément excédentaire de rétinol et un suivi obstétrical sans délai. | `health-canada-folic-acid` |
| 25 | `refer-md-72h` | Coordination médicale <= 72 h — risque de carence B12 ou anticonvulsivant/antagoniste du folate | Doser la vitamine B12 sérique avant toute supplémentation > 1 mg/j d’acide folique (éviter le masquage hématologique) et coordonner avec le médecin la sécurité de l’anticonvulsivant ou de l’antagoniste du folate. | `health-canada-folic-acid` |
| 28 | `adjust-therapy` | Palier > 12 sem. GA / post-partum — réduire à 0,4–1,0 mg/jour en entretien | Après 12 semaines de gestation ou en post-partum/allaitement, la fermeture du tube neural est achevée : réduire la dose de 4–5 mg (ou 1,0 mg) vers 0,4–1,0 mg/jour d’acide folique via multivitamine prénatale. | `sogc-folic-acid` |
| 30 | `initiate-therapy` | Prescrire acide folique 4–5 mg/jour (risque élevé <= 12 sem. GA) + suivi à 12 semaines | Antécédent personnel/partenaire ou de grossesse antérieure d’ATN en préconception ou <= 12 sem. GA : 4–5 mg/j jusqu’à 12 semaines (puis 0,4–1,0 mg/j), sans carence B12 ni doublement de multivitamine. | `sogc-folic-acid` |
| 40 | `initiate-therapy` | Prescrire acide folique 1,0 mg/jour (risque modéré <= 12 sem. GA) | Facteur modéré (diabète, obésité, malabsorption, histoire familiale) en préconception ou <= 12 sem. GA : 1,0 mg/j jusqu’à 12 semaines puis 0,4–1,0 mg/j. | `sogc-folic-acid` |
| 50 | `initiate-therapy` | Recommander/prescrire multivitamine prénatale avec 0,4 mg/jour d’acide folique (risque faible) | Aucun facteur de risque modéré ni élevé : multivitamine prénatale standard (0,4 à 1,0 mg d’acide folique, vitamine B12, fer et vitamine D) dès >= 2–3 mois préconception jusqu’à 4–6 sem. post-partum/allaitement. | `health-canada-folic-acid` |
| 95 | `test-then-treat` | Compléter la stratification ATN en 3 paliers, le dépistage B12 et la limite de vitamine A | Données insuffisantes pour déterminer le palier de dose (0,4 mg, 1,0 mg ou 4–5 mg) : évaluer l’ensemble des facteurs de risque d’ATN, l’âge gestationnel, les anticonvulsivants, le risque B12 et l’apport en vitamine A. | `sogc-folic-acid` |

#### Therapeutic Regimens (3)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | pregnancy | `Folic acid + Prenatal multivitamin (0.4 mg tier)` | PO | Multivitamine prénatale quotidienne fournissant 0,4 mg à 1,0 mg d’acide folique, >= 2,6 mcg de vitamine B12, 16–27 mg de fer et 400–600 UI de vitamine D | Dès >= 2–3 mois avant la conception, pendant toute la grossesse et 4–6 semaines post-partum (ou toute la durée de l’allaitement) | Vérifier que la vitamine A préformée (rétinol) reste très inférieure à 10 000 UI/jour (privilégier le bêta-carotène). Espacer le fer de >= 2 heures du calcium, antiacides et IPP. | `sogc-folic-acid` |
| `first-line` | pregnancy | `Folic acid + Prenatal multivitamin (1.0 mg tier)` | PO | 1,0 mg/jour d’acide folique (via multivitamine prénatale dosée à 1 mg + vitamine B12) jusqu’à 12 semaines de gestation, puis 0,4–1,0 mg/jour ensuite | >= 3 mois préconception jusqu’à 12 semaines GA (puis palier d’entretien 0,4–1,0 mg jusqu’à 4–6 sem. post-partum/allaitement) | Indiqué si diabète préexistant, obésité (IMC > 30 SOGC / >= 35 Santé Canada), anticonvulsivant/antagoniste, malabsorption GI ou ATN familial. Doser la B12 si facteur de carence et limiter la vitamine A < 10 000 UI/j. | `sogc-folic-acid` |
| `special-population` | pregnancy | `Folic acid (high-dose 4–5 mg) + 1 Prenatal multivitamin` | PO | 4 à 5 mg/jour au total jusqu’à 12 sem. GA : 1 multivitamine prénatale (0,4–1 mg) + 3 à 4 cp de 1 mg d’acide folique (total 4 mg), OU 5 mg/j en cp unique + MV sans acide folique/avis MD (aucun cp de 4 mg au Canada); réduire à 0,4–1,0 mg/j après 12 sem. | >= 3 mois préconception jusqu’à 12 semaines GA, suivi d’un palier à 0,4–1,0 mg/jour jusqu’à 4–6 sem. post-partum/allaitement | NE JAMAIS doubler/multiplier les comprimés de multivitamines prénatales (risque de toxicité tératogène en vitamine A > 10 000 UI et surcharge en fer). Exclure une carence en vitamine B12 avant > 1 mg/j pour éviter le masquage hématologique. | `health-canada-folic-acid` |

#### Follow-Up Plan (2)

- **À 12 semaines de gestation (fin du 1er trimestre):** Fermeture du tube neural complétée et réduction planifiée des doses élevées (4–5 mg ou 1 mg) vers 0,4–1,0 mg/jour. *Si non amélioré:* Vérifier l’observance, l’état nutritionnel, la tolérance digestive au fer et les résultats sériques de vitamine B12/ferritine avec le clinicien périnatal. *(réf: `sogc-folic-acid`)*
- **4 à 6 semaines post-partum et durant l’allaitement:** Poursuite de la multivitamine prénatale à 0,4–1,0 mg d’acide folique tant que l’allaitement se poursuit. *Si non amélioré:* Réévaluer les apports en fer, vitamine D et calcium en cas de fatigue post-partum ou de carence persistante. *(réf: `health-canada-folic-acid`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `sogc-folic-acid` | `SOGC` | `2022-06-01` | [Directive clinique — Supplémentation en acide folique et multivitamines pour la prévention des anomalies congénitales (No 427)](https://pubmed.ncbi.nlm.nih.gov/35691683/) |
| `health-canada-folic-acid` | `Santé Canada / ASPC` | `2022-01-01` | [Acide folique, grossesse saine et prévention des anomalies du tube neural](https://www.canada.ca/fr/sante-publique/services/prevention/maladies-et-affections/acide-folique-grossesse-saine.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-supplementation-vitaminique-perinatalite

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-supplementation-vitaminique-perinatalite --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl41-vaginite-levure"></a>
### 27. `pl41-vaginite-levure` — Candidose vulvovaginale — vaginite à levures (PL 41 / PL 67)

*EN Title:* Vulvovaginal Candidiasis — Yeast Vaginitis (Bill 41 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl41-vaginite-levure` |
| **Framework / Category** | `PL41` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | gynecologie, infectiologie, sante-feminine |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS Protocole médical national — Pertes vaginales inhabituelles, PHAC Canadian STI Guidelines (vulvovaginal candidiasis), Health Canada DPD monographs, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche structurée pour évaluer la vaginite à levures (prurit vulvaire et pertes blanches caillebotées sans odeur de poisson), repérer les signes d’AIP ou de grossesse ectopique (911), écarter âge < 12 ans, postménopause inaugurale, CVV récidivante (>= 4/an), diabète mal maîtrisé et ITSS, imposer la voie vaginale 7 jours en grossesse (proscrire le fluconazole oral) et vérifier les interactions du fluconazole et les incompatibilités latex.
- **Summary (EN):** Structured pathway for vulvovaginal candidiasis (vulvar pruritus and thick curdy odorless discharge): screen out PID or ectopic pregnancy (911), exclude age < 12 yr, new-onset postmenopausal onset, RVVC (>= 4/yr), uncontrolled diabetes, and STI risk; enforce 7-day intravaginal azoles ONLY in pregnancy (avoid oral fluconazole); and screen fluconazole QT/CYP interactions and oil-based latex warnings.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence devant une douleur abdominale ou pelvienne aiguë intense, fièvre élevée avec frissons, malaise hémodynamique ou suspicion de grossesse ectopique ou d’abcès pelvien.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en présence d’inconfort vulvovaginal sans douleur pelvienne, fièvre ni saignement anormal.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 41, le pharmacien pouvait prescrire un antifongique sur ordonnance (ex. fluconazole oral ou terconazole) si la patiente avait un diagnostic et une ordonnance <= 5 ans, tandis que clotrimazole et miconazole intravaginaux demeurent accessibles sans ordonnance. Sous le PL 67 (2026-12-09), la prescription autonome s’applique sans exiger d’ordonnance antérieure lorsque les critères cliniques sont remplis.
- **Prérequis (`typical-vvc-12-to-premenopause`):** Patiente âgée de >= 12 ans (post-ménarche et préménopausée, ou déjà investiguée après ménopause) avec prurit vulvaire et leucorrhées blanches épaisses sans mauvaise odeur. *(réf: `inesss-pertes-vaginales`)*
- **Prérequis (`uncomplicated-non-recurrent`):** Épisode non compliqué (< 4 épisodes en 12 mois), glycémie contrôlée, absence d’immunosuppression et absence de signe d’AIP, de métrorragie ou d’ITSS. *(réf: `phac-sti-vvc`)*
- **Exclusion légale (`age-under-12-or-new-postmenopausal`):** Âge < 12 ans (prépubertaire) ou premier épisode inaugural après la ménopause : examen médical obligatoire pour écarter carence estrogénique, dermatose ou néoplasie. *(réf: `phac-sti-vvc`)*
- **Exclusion légale (`rvvc-uncontrolled-dm-or-immune`):** Candidose vulvovaginale récidivante (>= 4 épisodes/an), diabète mal maîtrisé ou immunosuppression (VIH, chimiothérapie, corticoïdes systémiques) : culture fongique et suivi médical requis. *(réf: `phac-sti-vvc`)*
- **Exclusion légale (`pid-bleeding-or-sti-suspicion`):** Douleur pelvienne, dyspareunie profonde, fièvre, saignement vaginal inexpliqué, ulcérations génitales ou suspicion d’ITSS / vaginose bactérienne / trichomonase : orientation médicale. *(réf: `inesss-pertes-vaginales`)*
- **Exclusion légale (`oral-fluconazole-banned-in-pregnancy`):** Grossesse : le fluconazole oral est strictement déconseillé/contre-indiqué (risque tératogène et d’avortement spontané); utiliser UNIQUEMENT un azolé topique intravaginal pendant 7 jours (avec avis prénatal si doute). *(réf: `inesss-pertes-vaginales`)*

#### Red Flags (9)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `acute-pelvic-emergency` | `urgent-911` | Douleur pelvienne intense, fièvre ou suspicion d’AIP compliquée / grossesse ectopique — urgence 911 / hôpital. | `inesss-pertes-vaginales` |
| `under-12-prepubertal` | `refer-md-same-day` | Âge < 12 ans — vaginite prépubertaire nécessitant une évaluation pédiatrique médicale. | `phac-sti-vvc` |
| `postmenopausal-new-onset` | `refer-md-same-day` | Apparition inaugurale après la ménopause — examen médical requis pour exclure atrophie, lichen ou néoplasie. | `phac-sti-vvc` |
| `unexplained-bleeding-or-sti` | `refer-md-same-day` | Saignement vaginal inexpliqué, ulcérations génitales ou suspicion d’ITSS — examen pelvien et dépistage TAAN requis. | `inesss-pertes-vaginales` |
| `recurrent-vvc-4-or-more` | `refer-md-72h` | CVV récidivante (>= 4 épisodes/an) ou échec récent — culture vaginale (espèces non albicans) et schéma médical prolongé requis. | `phac-sti-vvc` |
| `uncontrolled-diabetes-or-immune` | `refer-md-72h` | Diabète mal maîtrisé ou immunosuppression — évaluation médicale pour bilan métabolique et durée adaptée (7–14 j). | `phac-sti-vvc` |
| `pregnancy-topical-only-warning` | `pharmacist-caution` | Grossesse : PROSCRIRE le fluconazole oral; employer EXCLUSIVEMENT un azolé topique intravaginal pendant 7 jours (clotrimazole ou miconazole). | `inesss-pertes-vaginales` |
| `fluconazole-qt-cyp-interaction` | `pharmacist-caution` | Risque QT ou interaction CYP2C9/CYP3A4 (warfarine, amiodarone, statines, sulfonylurées) — éviter le fluconazole oral et choisir un azolé intravaginal. | `health-canada-dpd` |
| `oil-based-cream-latex-warning` | `pharmacist-caution` | Les crèmes et ovules intravaginaux à base d’huile fragilisent les condoms en latex et diaphragmes durant le traitement et 3 à 5 jours après (opter pour fluconazole oral hors grossesse/interaction ou autre contraception). | `phac-sti-vvc` |

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 — Douleur pelvienne aiguë, fièvre ou ectopique | Douleur pelvienne intense ou fièvre évoquant une atteinte inflammatoire pelvienne ou une grossesse ectopique. | `inesss-pertes-vaginales` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (< 12 ans, postménopause inaugurale, saignement ou ITSS) | Exclusion clinique nécessitant un examen gynécologique/pédiatrique et des prélèvements microbiologiques. | `phac-sti-vvc` |
| 30 | `refer-md-72h` | Référence médicale (CVV récidivante >= 4/an, diabète non maîtrisé ou immunosuppression) | Nécessite une culture fongique (espèce non albicans) et un schéma thérapeutique prolongé ou d’entretien. | `phac-sti-vvc` |
| 40 | `initiate-therapy` | Grossesse : azolé intravaginal topique 7 jours UNIQUEMENT (proscrire fluconazole oral) | Chez la femme enceinte présentant une candidose typique sans signe d’alarme, seuls les imidazolés topiques intravaginaux x 7 jours (clotrimazole ou miconazole) sont sécuritaires; le fluconazole oral est strictement évité. | `inesss-pertes-vaginales` |
| 50 | `initiate-therapy` | Azolé intravaginal (clotrimazole, miconazole ou terconazole) — éviter fluconazole oral (QT/CYP) | En présence d’interaction CYP2C9/CYP3A4 (ex. warfarine) ou de risque d’allongement du QT, privilégier un antifongique intravaginal avec avertissement latex si crème/ovule huileux. | `health-canada-dpd` |
| 60 | `initiate-therapy` | Traiter la CVV non compliquée (fluconazole 150 mg PO x 1 ou azolé intravaginal) | Patiente non enceinte sans interaction QT/CYP ni exclusion : efficacité équivalente entre fluconazole 150 mg PO x 1 (compatible latex) et les azolés intravaginaux (clotrimazole, miconazole ou terconazole). | `inesss-pertes-vaginales` |
| 90 | `test-then-treat` | Préciser le diagnostic (vaginose bactérienne, trichomonase ou ITSS à écarter) | Tableau atypique ou dépistage incomplet : écarter une vaginose bactérienne (odeur de poisson) ou une ITSS avant de traiter empiriquement contre Candida. | `inesss-pertes-vaginales` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `special-population` | pregnancy | `Clotrimazole / Miconazole (intravaginal 7 days)` | Intravaginal | Clotrimazole crème 1 % (ou miconazole crème 2 % / ovule 100 mg) : 1 applicateur/ovule intravaginal au coucher | 7 jours (schéma complet de 7 jours obligatoire en grossesse) | SEULE classe recommandée durant la grossesse; proscrire formellement le fluconazole oral. Prudence avec l’applicateur profond en fin de grossesse (appliquer doucement); éviter la voie orale. | `inesss-pertes-vaginales` |
| `first-line` | adult | `Fluconazole` | PO | 150 mg PO en dose unique (patiente non enceinte uniquement) | 1 dose unique (effet clinique maximal en 48–72 h ad 7 j) | PROSCRIRE en grossesse; compatible à dose unique de 150 mg durant l’allaitement (éviter doses répétées/prolongées; préférer topique si doute). Dépister QT, hépatopathie et interactions CYP2C9/CYP3A4 (warfarine, statines, sulfonylurées, amiodarone). Compatible avec le latex. | `inesss-pertes-vaginales` |
| `first-line` | adult | `Clotrimazole` | Intravaginal | Crème 1 % x 6–7 j, crème 2 % x 3 j, crème 10 % x 1 dose, ou comprimés vaginaux 200 mg HS x 3 j / 500 mg x 1 dose (+ crème externe PRN max 7 j) | 1 à 7 jours selon la concentration | Les véhicules huileux fragilisent les condoms en latex et diaphragmes pendant le traitement et au moins 3 à 5 jours après. Option sûre si interaction fluconazole/QT. | `inesss-pertes-vaginales` |
| `first-line` | adult | `Miconazole` | Intravaginal | Crème 2 % x 7 j, crème 4 % x 3 j, ou ovules 100 mg HS x 7 j / 400 mg HS x 3 j / 1200 mg x 1 dose | 1 à 7 jours selon la teneur | Base huileuse incompatible avec le latex (condoms/diaphragmes); très faible absorption systémique, mais prudence théorique sur le RNI avec warfarine si muqueuse très lésée. | `inesss-pertes-vaginales` |
| `second-line` | adult | `Terconazole` | Intravaginal | Crème vaginale 0,4 % : 1 applicateur HS x 7 j (ou crème 0,8 % / ovule 80 mg HS x 3 j) | 3 à 7 jours | Hors grossesse (éviter en grossesse et au 1er trimestre; privilégier clotrimazole/miconazole 7 j si enceinte; faible passage systémique en allaitement). Avertir de la fragilisation des condoms/diaphragmes en latex durant 3 à 5 j post-application. | `inesss-pertes-vaginales` |

#### Follow-Up Plan (1)

- **7 jours après l’amorce:** Disparition complète ou quasi complète du prurit vulvaire, de l’irritation et des pertes épaisses. *Si non amélioré:* Référer vers un médecin ou une IPS pour examen pelvien, microscopie/pH, culture fongique (espèces non albicans comme C. glabrata) et dépistage ITSS/diabète. *(réf: `inesss-pertes-vaginales`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-pertes-vaginales` | `INESSS` | `2025-01-01` | [Protocole médical national — Pertes vaginales inhabituelles : mesures diagnostiques et traitement pharmacologique](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Ordonnances_collectives/Vaginite/INESSS_Protocole_medical_national_pertes-vaginales-inhabituelles_Final.pdf) |
| `phac-sti-vvc` | `ASPC / PHAC` | `2024-01-01` | [PHAC STBBI Guides for Health Professionals — STI-associated syndromes: Vaginitis](https://www.canada.ca/en/public-health/services/infectious-diseases/sexual-health-sexually-transmitted-infections/canadian-guidelines/stbbi-associated-syndromes/vaginitis.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Fluconazole, clotrimazole, miconazole et terconazole](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl41-vaginite-levure

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl41-vaginite-levure --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---
