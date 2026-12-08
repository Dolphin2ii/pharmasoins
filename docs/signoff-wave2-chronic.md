# Pharmacist Clinical Sign-Off Packet — Wave 2 — Chronic-Care Adjustment (`chronic-adjustment`)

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

## Review Index (9 Conditions)

| Signed | Protocol ID | Condition (FR) | Framework | Questions | Red Flags | Calculators | Nodes | Regimens | Citations | Status |
| :---: |---|---|---|---:|---:|---:|---:|---:|---:|---|
| [ ] | [`chronic-anticoagulotherapie`](#protocol-chronic-anticoagulotherapie) | Suivi et ajustement de l’anticoagulothérapie orale (Warfarine et AOD) | `chronic-adjustment` | 24 | 10 | 2 | 13 | 5 | 5 | `community-proposed` |
| [ ] | [`chronic-asthme`](#protocol-chronic-asthme) | Ajustement thérapeutique de l’asthme chronique | `chronic-adjustment` | 16 | 8 | 1 | 11 | 6 | 4 | `community-proposed` |
| [ ] | [`chronic-diabete-type-2`](#protocol-chronic-diabete-type-2) | Diabète de type 2 — Ajustement et sécurité pharmacothérapeutique | `chronic-adjustment` | 15 | 10 | 1 | 15 | 8 | 4 | `community-proposed` |
| [ ] | [`chronic-dyslipidemie`](#protocol-chronic-dyslipidemie) | Dyslipidémie — Ajustement des hypolipémiants et risque cardiovasculaire | `chronic-adjustment` | 13 | 7 | 1 | 12 | 6 | 4 | `community-proposed` |
| [ ] | [`chronic-hypertension-arterielle`](#protocol-chronic-hypertension-arterielle) | Hypertension artérielle — Ajustement et suivi thérapeutique | `chronic-adjustment` | 14 | 10 | 1 | 12 | 8 | 4 | `community-proposed` |
| [ ] | [`chronic-hypothyroidie`](#protocol-chronic-hypothyroidie) | Suivi et ajustement de l’hypothyroïdie chronique | `chronic-adjustment` | 10 | 6 | 0 | 14 | 4 | 5 | `community-proposed` |
| [ ] | [`chronic-migraine`](#protocol-chronic-migraine) | Suivi et ajustement de la migraine chronique et épisodique | `chronic-adjustment` | 11 | 7 | 0 | 8 | 7 | 3 | `community-proposed` |
| [ ] | [`chronic-mpoc`](#protocol-chronic-mpoc) | Ajustement thérapeutique de la MPOC stable | `chronic-adjustment` | 14 | 8 | 2 | 12 | 5 | 5 | `community-proposed` |
| [ ] | [`chronic-tdah`](#protocol-chronic-tdah) | Ajustement et suivi du traitement du TDAH | `chronic-adjustment` | 15 | 14 | 0 | 11 | 5 | 5 | `community-proposed` |

---

## Detailed Clinical Review Worksheets

<a id="protocol-chronic-anticoagulotherapie"></a>
### 1. `chronic-anticoagulotherapie` — Suivi et ajustement de l’anticoagulothérapie orale (Warfarine et AOD)

*EN Title:* Oral Anticoagulation Monitoring and Dose Adjustment (Warfarin and DOACs)

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-anticoagulotherapie` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | cardiologie, hematologie, soins-chroniques, geriatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS Warfarin national medical protocol, CIUSSS Capitale-Nationale DOAC v3.0 guide, Thrombosis Canada clinical guides, and OPQ Bill 67 practice framework. |

- **Summary (FR):** Protocole structuré d’évaluation et d’ajustement de la warfarine (selon le RNI et le PMN INESSS) et des anticoagulants oraux directs (selon la ClCr Cockcroft-Gault), intégrant CHA2DS2-VASc, HAS-BLED, exclusions valvulaires/SAPL/grossesse, interactions et suivi rénal.
- **Summary (EN):** Structured protocol for warfarin adjustment (INR and INESSS national protocol) and DOAC dosing (Cockcroft-Gault CrCl), integrating CHA2DS2-VASc and HAS-BLED calculators, valvular/APS/pregnancy exclusions, drug interactions, bleeding triage, and renal monitoring.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en cas d’hémorragie majeure (hématémèse, méléna, rectorragie abondante, hématurie macroscopique importante), traumatisme crânien, céphalée brutale, déficit neurologique aigu ou instabilité hémodynamique.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture pour un triage infirmier devant un saignement mineur sans signe d’alarme.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la Loi sur la pharmacie (PL 31/PL 67) et le protocole médical national de l’INESSS sur la warfarine, le pharmacien peut ajuster la posologie de l’anticoagulant selon le RNI ou la ClCr, prescrire les bilans RNI/créatinine requis et assurer le suivi interdisciplinaire.
- **Prérequis (`established-thromboembolic-indication`):** Indication d’anticoagulothérapie documentée (fibrillation auriculaire, thromboembolie veineuse, prothèse valvulaire) avec cible RNI ou posologie AOD définie. *(réf: `inesss-pmn-warfarine`)*
- **Prérequis (`recent-inr-or-cockcroft-gault`):** Résultat de RNI récent pour la warfarine ou créatininémie / ClCr calculée selon Cockcroft-Gault à jour pour les AOD. *(réf: `ciusss-cn-guide-aod`)*
- **Exclusion légale (`pregnancy-exclusion`):** Grossesse : les AOD sont contre-indiqués et la warfarine est généralement contre-indiquée (tératogénicité / hémorragie fœtale); suivi obstétrical/hématologique requis (HBPM privilégiée). *(réf: `thrombosis-canada`)*
- **Exclusion légale (`mechanical-valve-mitral-stenosis-aps`):** Valve cardiaque mécanique, sténose mitrale modérée à sévère ou syndrome des antiphospholipides (SAPL) : AOD formellement exclus — warfarine obligatoire. *(réf: `ciusss-cn-guide-aod`)*
- **Exclusion légale (`severe-renal-failure-or-major-bleed`):** Hémorragie active, RNI > 9,0, ou insuffisance rénale sous le seuil minimal d’un AOD (ClCr < 30 mL/min pour dabigatran; < 15 mL/min pour anti-Xa). *(réf: `inesss-pmn-warfarine`)*
- **Exclusion légale (`pediatric-age-exclusion`):** Patient de moins de 18 ans : l’anticoagulothérapie pédiatrique relève d’une prise en charge médicale spécialisée. *(réf: `opq-pl67`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `major-intracranial-or-gi-bleed` | `urgent-911` | Hémorragie majeure, saignement digestif, traumatisme crânien ou déficit neurologique aigu sous anticoagulant — urgence 911 immédiate. | `thrombosis-canada` |
| `minor-bleed-or-recurrent-clot` | `refer-md-same-day` | Saignement mineur persistant ou suspicion de récidive thrombotique (TVP/EP/AVC) — évaluation médicale le jour même requise. | `thrombosis-canada` |
| `pregnancy-anticoagulant-exclusion` | `refer-md-same-day` | Grossesse sous warfarine ou AOD — contre-indication fœtale exigeant une transition urgente supervisée (HBPM) par le médecin/obstétricien. | `thrombosis-canada` |
| `critical-inr-above-9` | `refer-md-same-day` | RNI > 9,0 : cesser immédiatement la warfarine et obtenir une évaluation médicale le jour même pour vitamine K1 orale et contrôle à 24 h. | `inesss-pmn-warfarine` |
| `valvular-or-aps-doac-exclusion` | `pharmacist-caution` | Valve mécanique, sténose mitrale modérée-sévère ou SAPL : les AOD sont contre-indiqués — seule la warfarine avec RNI cible approprié doit être utilisée. | `ciusss-cn-guide-aod` |
| `pediatric-age-exclusion` | `refer-md-same-day` | Patient de moins de 18 ans — l’anticoagulothérapie pédiatrique exige une évaluation médicale spécialisée. | `opq-pl67` |
| `inr-5-to-9-supratherapeutic` | `pharmacist-caution` | RNI entre 5,0 et 9,0 sans saignement : omettre 1–2 doses, rechercher la cause transitoire/interaction, recontrôler dans 24–48 h et envisager vitamine K 1 mg si risque hémorragique élevé. | `inesss-pmn-warfarine` |
| `crcl-below-30-doac-caution` | `pharmacist-caution` | ClCr Cockcroft-Gault < 30 mL/min : dabigatran CONTRE-INDIQUÉ (< 30 mL/min); vérifier l’admissibilité et la dose des anti-Xa (apixaban, rivaroxaban, édoxaban) ou privilégier la warfarine. | `health-canada-dpd` |
| `crcl-below-15-doac-exclusion` | `pharmacist-caution` | ClCr Cockcroft-Gault < 15 mL/min : tous les AOD (dabigatran, apixaban, rivaroxaban, édoxaban) sont contre-indiqués / à éviter — warfarine avec suivi RNI ou avis néphrologique requis. | `health-canada-dpd` |
| `crcl-above-95-edoxaban-nvaf-caution` | `pharmacist-caution` | ClCr Cockcroft-Gault >= 96 mL/min : si édoxaban en FA non valvulaire, efficacité réduite vs warfarine selon monographie Santé Canada — évaluer le risque thromboembolique ou privilégier un autre AOD. | `health-canada-dpd` |

#### Clinical Calculators (2)

- **`cha2ds2-vasc` — Score CHA2DS2-VASc (risque d’AVC en fibrillation auriculaire)** (8 items, 3 risk bands) *(réf: `thrombosis-canada`)*
- **`has-bled` — Score HAS-BLED (risque hémorragique sous anticoagulant)** (9 items, 2 risk bands) *(réf: `thrombosis-canada`)*

#### Decision Tree Outcomes (13)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — hémorragie majeure ou soupçon d’hémorragie intracrânienne | Tout saignement majeur digestif/systémique, traumatisme crânien ou déficit neurologique sous anticoagulant requiert des soins d’urgence immédiats (antidote / concentré prothrombinique). | `thrombosis-canada` |
| 15 | `refer-md-same-day` | Référence médicale spécialisée — patient pédiatrique (< 18 ans) | Les patients de moins de 18 ans sont exclus de l’ajustement autonome de l’anticoagulothérapie; diriger vers le pédiatre ou l’hématologue traitant. | `opq-pl67` |
| 20 | `refer-md-same-day` | Référence médicale le jour même — grossesse, RNI > 9 ou saignement/thrombose | Grossesse sous anticoagulant, RNI > 9,0, saignement mineur persistant ou suspicion de récidive thrombotique (TVP/EP/AVC) exigeant une évaluation médicale rapide. | `inesss-pmn-warfarine` |
| 22 | `refer-md-same-day` | Référence médicale urgente — AOD contre-indiqué (valve mécanique, sténose mitrale ou SAPL) | Les AOD sont formellement contre-indiqués en présence d’une valve mécanique, d’une sténose mitrale modérée à sévère ou d’un SAPL; transition urgente vers warfarine requise. | `ciusss-cn-guide-aod` |
| 24 | `refer-md-same-day` | Référence médicale urgente — dabigatran avec ClCr < 30 mL/min | Le dabigatran est éliminé à ~80 % par voie rénale et contre-indiqué lorsque la ClCr Cockcroft-Gault est < 30 mL/min; révision urgente vers warfarine ou apixaban requise. | `ciusss-cn-guide-aod` |
| 26 | `refer-md-same-day` | Référence médicale urgente — anti-Xa contre-indiqué/à éviter si ClCr < 15 mL/min | L’apixaban, le rivaroxaban et l’édoxaban sont contre-indiqués ou déconseillés lorsque la ClCr Cockcroft-Gault est < 15 mL/min; révision urgente vers warfarine ou avis néphrologique requis. | `health-canada-dpd` |
| 28 | `refer-md-72h` | Révision médicale (<= 72 h) — édoxaban avec ClCr >= 96 mL/min (avertissement FA non valvulaire) | Selon la monographie canadienne, l’édoxaban présente une tendance à une efficacité moindre vs warfarine en FA non valvulaire lorsque la ClCr > 95 mL/min; évaluer le risque thromboembolique avec le prescripteur ou privilégier un autre AOD. | `health-canada-dpd` |
| 35 | `adjust-therapy` | Warfarine avec RNI 5,0–9,0 sans saignement — omission et réduction de dose | Omettre 1 à 2 doses de warfarine, vérifier les interactions (antibiotiques, amiodarone, diète), recontrôler le RNI en 24–48 h et réduire la dose hebdomadaire de ~10–20 % (coordonner vitamine K 1 mg si risque hémorragique élevé). | `inesss-pmn-warfarine` |
| 40 | `adjust-therapy` | Ajustement de la warfarine selon le PMN INESSS (RNI sous cible ou < 5,0) | Évaluer observance, apports en vitamine K et interactions; ajuster la dose hebdomadaire de +/- 5 à 15 % selon le protocole INESSS (avec dose ponctuelle au besoin) et recontrôler le RNI dans 3 à 7 jours. | `inesss-pmn-warfarine` |
| 45 | `adjust-therapy` | Ajustement de l’AOD selon ClCr Cockcroft-Gault, critères cliniques ou interactions | Adapter l’apixaban (critères 2/3), le rivaroxaban (ClCr 15–49 et prise avec repas), le dabigatran (110 mg BID si >= 80 ans/vérapamil) ou l’édoxaban (ClCr 15–50/poids <= 60/P-gp, éviter si ClCr > 95) et éliminer les interactions majeures. | `ciusss-cn-guide-aod` |
| 55 | `test-then-treat` | FA avec CHA2DS2-VASc >= 2 — bilan rénal/hématologique et coordination d’anticoagulation | Score CHA2DS2-VASc >= 2 confirmant un risque thrombotique élevé : obtenir ClCr Cockcroft-Gault, FSC et bilan hépatique avant d’amorcer l’anticoagulant approprié avec le prescripteur. | `thrombosis-canada` |
| 65 | `observation-supportive` | HAS-BLED >= 3 : maintien sécuritaire et correction des facteurs hémorragiques modifiables | Un score HAS-BLED >= 3 impose d’optimiser la tension artérielle, de retirer les AINS/antiplaquettaires non essentiels, d’évaluer un IPP et de resserrer le suivi RNI ou rénal plutôt que d’interrompre l’anticoagulant. | `thrombosis-canada` |
| 90 | `observation-supportive` | Poursuivre le traitement anticoagulant — paramètres cibles et fonction rénale adéquats | RNI dans la cible ou posologie d’AOD concordante avec la ClCr sans signe hémorragique : renforcer l’observance, les consignes d’oubli et la surveillance périodique. | `ciusss-cn-guide-aod` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | renal-adjusted | `Apixaban` | PO | FA : 5 mg PO BID; réduire à 2,5 mg PO BID si >= 2 des 3 critères : âge >= 80 ans, poids <= 60 kg ou créatinine >= 133 umol/L (éviter si ClCr < 15 mL/min; données limitées sans recommandation posologique si ClCr 15–24 mL/min) | Chronique (FA) ou >= 3–6 mois (TEV : 10 mg BID x 7 j puis 5 mg BID) | ClCr 15–24 mL/min : données cliniques insuffisantes et aucune recommandation posologique officielle dans la monographie canadienne; éviter si ClCr < 15 mL/min. Éviter les inhibiteurs puissants doubles CYP3A4+P-gp (ou réduire de 50 % si applicable) et les inducteurs puissants (rifampicine, carbamazépine, phénytoïne, millepertuis). | `health-canada-dpd` |
| `first-line` | renal-adjusted | `Rivaroxaban` | PO | FA : 20 mg PO DIE avec le repas principal si ClCr >= 50 mL/min; réduire à 15 mg PO DIE avec nourriture si ClCr 15–49 mL/min | Chronique (FA) ou >= 3–6 mois (TEV : 15 mg BID x 21 j puis 20 mg DIE avec repas) | Les doses de 15 mg et 20 mg DOIVENT être prises avec de la nourriture pour assurer la biodisponibilité. Contre-indiqué si ClCr < 15 mL/min ou Child-Pugh B/C. | `ciusss-cn-guide-aod` |
| `first-line` | renal-adjusted | `Edoxaban` | PO | 60 mg PO DIE; réduire à 30 mg PO DIE si ClCr 15–50 mL/min, poids <= 60 kg ou inhibiteur P-gp fort (cyclosporine, dronédarone, érythromycine, kétoconazole) | Chronique (FA) ou après >= 5 jours d’anticoagulant parentéral en TEV aiguë | FA non valvulaire : éviter/réévaluer si ClCr > 95 mL/min (efficacité moindre vs warfarine); contre-indiqué si ClCr < 15 mL/min. Contre-indiqué/à éviter avec inducteurs puissants P-gp/CYP3A4 (rifampicine, carbamazépine, phénytoïne, millepertuis). Prudence si Child-Pugh B et contre-indiqué si Child-Pugh C ou coagulopathie hépatique. | `health-canada-dpd` |
| `second-line` | renal-adjusted | `Dabigatran etexilate` | PO | 150 mg PO BID si ClCr >= 50 mL/min; 110 mg PO BID si âge >= 80 ans, vérapamil concomitant ou risque hémorragique / ClCr 30–49 mL/min | Chronique (FA) ou TEV après >= 5 jours d’anticoagulant parentéral | CONTRE-INDIQUÉ si ClCr < 30 mL/min ou avec inhibiteurs puissants de la P-gp (dronédarone, kétoconazole systémique). Ne jamais ouvrir ou écraser les capsules et conserver dans l’emballage d’origine à l’abri de l’humidité. | `health-canada-dpd` |
| `special-population` | all | `Warfarin sodium` | PO | Posologie individualisée visant RNI 2,0–3,0 (ou 2,5–3,5 si valve mitrale mécanique); ajuster la dose hebdomadaire par paliers de 5–15 % selon le PMN INESSS | Chronique avec contrôle RNI toutes les 1–4 semaines (jusqu’à 6–12 sem. si très stable) | Traitement obligatoire pour valve mécanique, sténose mitrale modérée-sévère et SAPL; surveiller CYP2C9/antibiotiques (TMP-SMX, métronidazole, fluconazole) et constance alimentaire en vitamine K. | `inesss-pmn-warfarine` |

#### Follow-Up Plan (2)

- **24–48 h si RNI >= 5,0; 3–7 jours après ajustement; 4–12 semaines si stable:** RNI dans la cible thérapeutique sans ecchymose ni saignement. *Si non amélioré:* Réviser observance, médicaments récents, alcool et diète; réajuster ou référer si RNI labile ou > 9,0. *(réf: `inesss-pmn-warfarine`)*
- **ClCr Cockcroft-Gault aux 12 mois (si >= 60), aux 6 mois (si 30–59 ou >= 75 ans), aux 3 mois (si 15–29):** Stabilité de la fonction rénale, observance BID/DIE et absence de saignement ou nouvel antiplaquettaire. *Si non amélioré:* Recalculer la ClCr (poids/créatinine à jour) après déshydratation/infection aiguë; ajuster l’AOD ou référer au prescripteur si déclin sous le seuil. *(réf: `ciusss-cn-guide-aod`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-pmn-warfarine` | `INESSS` | `2019-07-01` | [Protocole médical national — Ajustement de la warfarine (No 628003)](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Ordonnances_collectives/Anticoagulotherapie/INESSS_Protocole_medical_national_Warfarine.pdf) |
| `ciusss-cn-guide-aod` | `CIUSSS de la Capitale-Nationale` | `2021-09-01` | [Guide d’utilisation des anticoagulants oraux directs (AOD) — Version 3.0](https://www.ciusss-capitalenationale.gouv.qc.ca/sites/d8/files/docs/ProfSante/Pharmacie/CRSP/Guide-AOD-version-3.0-sept-2021.pdf) |
| `thrombosis-canada` | `Thrombosis Canada` | `2025-01-01` | [Thrombosis Canada Clinical Guides — Atrial Fibrillation, DOACs, Warfarin, and Bleeding Management](https://thrombosiscanada.ca) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies canadiennes des AOD (apixaban, rivaroxaban, édoxaban, dabigatran)](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-anticoagulotherapie

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-anticoagulotherapie --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-asthme"></a>
### 2. `chronic-asthme` — Ajustement thérapeutique de l’asthme chronique

*EN Title:* Chronic Asthma Pharmacotherapy Adjustment

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-asthme` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | pneumologie, allergie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from Canadian Thoracic Society (CTS) asthma guidelines, INESSS clinical asthma management tool (2023), Health Canada DPD respiratory monographs, and OPQ Bill 67 practice framework. |

- **Summary (FR):** Démarche structurée pour évaluer la maîtrise de l’asthme selon les critères SCT/GINA, repérer les signes d’exacerbation grave nécessitant le 911, éliminer la monothérapie par BACA ou sa surutilisation (>= 2 inhalateurs/an), optimiser le traitement par CSI ou budésonide-formotérol et actualiser le plan d’action écrit.
- **Summary (EN):** Structured pathway to evaluate asthma control per CTS/GINA criteria, triage severe exacerbations requiring 911, eliminate SABA monotherapy or overuse (>= 2 canisters/year), optimize ICS or budesonide-formoterol therapy, and update the written asthma action plan.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence d’incapacité à prononcer des phrases complètes, SpO2 < 92 %, cyanose, silence auscultatoire, épuisement respiratoire, altération de la vigilance ou bronchospasme réfractaire au BACA de secours.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture en cas d’aggravation subaiguë sans signe de détresse vitale.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre du projet de loi 67 et des normes de l’OPQ, le pharmacien peut évaluer la maîtrise d’un asthme déjà diagnostiqué chez un patient présentant un faible risque de détérioration à court terme, ajuster ou amorcer un traitement d’entretien approprié et assurer la liaison avec le prescripteur.
- **Prérequis (`confirmed-asthma-diagnosis`):** Diagnostic d’asthme préalablement posé par un professionnel habilité (avec spirométrie ou confirmation clinique au dossier). *(réf: `opq-pl67`)*
- **Prérequis (`low-short-term-deterioration-risk`):** Absence de crise aiguë menaçante et vérification préalable de l’observance, de la technique d’inhalation et des facteurs déclenchants. *(réf: `inesss-asthme`)*
- **Exclusion légale (`undiagnosed-dyspnea-or-wheeze`):** Symptômes respiratoires chroniques sans diagnostic d’asthme établi ou doute diagnostique (ex. MPOC, insuffisance cardiaque) — référer au médecin. *(réf: `opq-pl67`)*
- **Exclusion légale (`preschool-or-severe-refractory`):** Enfant de moins de 6 ans, >= 2 cures de corticostéroïdes oraux (CSO) dans la dernière année ou asthme non maîtrisé sous CSI-BALA à dose modérée/élevée — suivi médical ou pneumologique requis. *(réf: `cts-asthma`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `severe-acute-asthma-911` | `urgent-911` | Signes d’exacerbation asthmatique grave (phrases impossibles, SpO2 < 92 %, cyanose, silence auscultatoire) — appeler le 911. | `cts-asthma` |
| `refractory-saba-bronchospasm-911` | `urgent-911` | Bronchospasme réfractaire au BACA de secours — orientation immédiate aux urgences (911). | `inesss-asthme` |
| `frequent-ocs-exacerbations-refer` | `refer-md-72h` | Recours à >= 2 cures de corticostéroïdes oraux sur 12 mois — risque élevé d’exacerbation grave exigeant une réévaluation médicale ou spécialisée. | `cts-asthma` |
| `unconfirmed-asthma-diagnosis` | `refer-md-72h` | Absence de diagnostic d’asthme confirmé — évaluation médicale et spirométrie requises. | `opq-pl67` |
| `saba-overuse-flag` | `pharmacist-caution` | Surutilisation du BACA (>= 2 inhalateurs/an) — marqueur majeur de maîtrise insuffisante et de risque d’exacerbation fatale. | `cts-asthma` |
| `saba-monotherapy-caution` | `pharmacist-caution` | Monothérapie par BACA sans CSI à éviter : amorcer une stratégie contenant un CSI selon la SCT et l’INESSS. | `inesss-asthme` |
| `pregnancy-asthma-stability` | `pharmacist-caution` | Grossesse ou allaitement : maintenir la maîtrise de l’asthme et privilégier le budésonide (ne pas réduire le CSI; réévaluer rapidement si aggravation). | `inesss-asthme` |
| `smoking-or-trigger-bronchospasm-caution` | `pharmacist-caution` | Tabagisme/vapotage ou déclencheurs actifs : vérifier AINS (AAS/ibuprofène) et bêtabloquants (risque de bronchospasme) et soutenir l’évitement/cessation. | `cts-asthma` |

#### Clinical Calculators (1)

- **`cts-gina-asthma-control` — Évaluation de la maîtrise de l’asthme (SCT / GINA)** (4 items, 3 risk bands) *(réf: `cts-asthma`)*

#### Decision Tree Outcomes (11)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — Exacerbation asthmatique sévère | Détresse respiratoire aiguë, désaturation < 92 %, incapacité à parler en phrases complètes ou bronchospasme réfractaire au BACA. | `cts-asthma` |
| 20 | `refer-md-72h` | Référence médicale — Diagnostic à confirmer ou enfant < 6 ans | L’ajustement d’une thérapie chronique sous le PL 67 exige un diagnostic médical établi; les enfants d’âge préscolaire requièrent une supervision médicale. | `opq-pl67` |
| 30 | `refer-specialist` | Orientation médicale / pneumologie — Exacerbations répétées (>= 2 CSO/an) | Deux cures ou plus de corticostéroïdes oraux en 12 mois signalent un asthme à haut risque nécessitant une évaluation médicale ou spécialisée. | `cts-asthma` |
| 35 | `refer-specialist` | Référence spécialisée — Asthme non maîtrisé malgré palier élevé | Un asthme demeurant non maîtrisé (>= 3 critères) malgré un CSI-BALA à dose modérée/élevée ou une trithérapie exige un bilan phénotypique spécialisé. | `inesss-asthme` |
| 40 | `adjust-therapy` | 6–11 ans : remplacer le BACA seul / surutilisé (>= 2/an) par un CSI quotidien d’entretien | Chez l’enfant de 6 à 11 ans, le budésonide-formotérol 200/6 mcg PRN/MART n’est pas approuvé au Canada : instaurer un CSI quotidien régulier (daily-ics-maintenance) avec BACA PRN et chambre d’espacement. | `inesss-asthme` |
| 42 | `adjust-therapy` | >= 12 ans : remplacer le BACA seul / surutilisé (>= 2/an) par budésonide-formotérol ou CSI | À partir de 12 ans, la monothérapie par BACA ou >= 2 inhalateurs/an impose un traitement contenant un CSI : budésonide-formotérol 200/6 mcg PRN/MART (approuvé >= 12 ans) ou CSI quotidien + BACA PRN. | `cts-asthma` |
| 50 | `observation-supportive` | Corriger d’abord technique d’inhalation, observance et déclencheurs | Avant d’augmenter le palier d’un patient déjà sous CSI, valider la technique d’inhalation avec chambre d’espacement, le rinçage buccal et la prise régulière. | `inesss-asthme` |
| 60 | `adjust-therapy` | Majorer le traitement de fond (CSI / MART >= 12 ans / CSI-BALA) et mettre à jour le plan d’action | Asthme partiellement ou non maîtrisé malgré une technique et une observance adéquates; passer au palier supérieur selon l’âge (6–11 ans : CSI ou CSI-BALA pédiatrique; >= 12 ans : MART ou CSI-BALA). | `inesss-asthme` |
| 70 | `observation-supportive` | Grossesse / allaitement — Maintenir le CSI (budésonide privilégié) et surveiller la maîtrise | Pendant la grossesse ou l’allaitement, ne pas réduire le CSI d’entretien; privilégier le budésonide si amorce/ajustement et réévaluer rapidement pour prévenir l’hypoxie materno-fœtale. | `inesss-asthme` |
| 75 | `observation-supportive` | Tabagisme / déclencheurs — Dépister AINS/bêtabloquants et soutenir la cessation | Tabac/vapotage ou déclencheurs actifs réduisent la réponse aux CSI et favorisent les crises : vérifier AINS/bêtabloquants au profil, réduire les allergènes et offrir un soutien à l’arrêt tabagique. | `cts-asthma` |
| 90 | `observation-supportive` | Asthme bien maîtrisé — poursuivre le traitement et renforcer le plan d’action | Aucun critère de non-maîtrise ni surutilisation de BACA; maintenir la dose minimale efficace de CSI et revoir le plan d’action périodiquement. | `cts-asthma` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Budesonide / Formoterol` | Inhalation | 12 ans et plus seulement — Asthme léger : 200/6 mcg (160/4,5 mcg délivré) 1 inh PRN; modéré (MART) : 1–2 inh BID + 1 inh PRN | Entretien chronique (réévaluation aux 4–12 semaines) | Approuvé uniquement >= 12 ans au Canada pour secours/MART (chez 6–11 ans sous BACA seul, préférer daily-ics-maintenance). Rincer/recracher après doses régulières; vérifier QTc et bêtabloquants. | `cts-asthma` |
| `first-line` | all | `Budesonide / Fluticasone propionate / Ciclesonide` | Inhalation | 6–11 ans (1er choix si BACA seul) ou >= 12 ans : faible dose quotidienne — budésonide 200–400 mcg/j, fluticasone 100–200 mcg/j (6–11 ans) ou 100–250 mcg/j (>= 12 ans), ciclésonide 100–200 mcg/j + BACA PRN | Entretien chronique quotidien | Toujours associer une chambre d’espacement aux aérosols-doseurs (pMDI) et rincer la bouche après chaque dose pour prévenir la candidose orale; surveiller la croissance pédiatrique. | `inesss-asthme` |
| `second-line` | all | `Fluticasone / Salmeterol or Fluticasone furoate / Vilanterol` | Inhalation | CSI-BALA quotidien si non maîtrisé sous CSI seul : fluticasone/salmétérol 100/50 mcg BID (4–11 ans) ou 250/50 mcg BID (>= 12 ans), ou fluticasone furoate/vilantérol (>= 18 ans) | Entretien chronique quotidien | Ne jamais utiliser un BALA sans CSI dans l’asthme (risque d’exacerbation grave); combiner à un BACA PRN si le BALA n’est pas le formotérol. | `cts-asthma` |
| `supportive` | all | `Salbutamol` | Inhalation | 100 mcg/inh : 1 à 2 inhalations PRN aux 4–6 h pour soulagement rapide (ou 15 min avant l’effort), uniquement avec un CSI au dossier | Au besoin | Tout besoin > 2 j/semaine ou >= 2 inhalateurs/an impose une réévaluation du traitement anti-inflammatoire de fond. | `cts-asthma` |
| `special-population` | pregnancy | `Budesonide` | Inhalation | Maintenir ou optimiser le CSI quotidien (budésonide privilégié) pour préserver la maîtrise pendant la grossesse et l’allaitement | Pendant toute la grossesse et l’allaitement | Un asthme mal maîtrisé expose la mère et le fœtus à un risque hypoxique supérieur au traitement inhalé. | `inesss-asthme` |
| `second-line` | all | `Tiotropium or Montelukast` | Inhalation / PO | Tiotropium 2,5 mcg 2 inh DIE en ajout au CSI-BALA, ou montélukast 10 mg PO DIE (4–5 mg en pédiatrie) si intolérance/rhinite associée | Entretien chronique selon réponse | Surveiller les effets neuropsychiatriques sous montélukast (mise en garde Santé Canada) et les effets anticholinergiques sous tiotropium. | `health-canada-dpd` |

#### Follow-Up Plan (3)

- **1 à 2 semaines si changement récent ou post-exacerbation:** Régression des symptômes nocturnes et baisse du recours au bronchodilatateur de secours. *Si non amélioré:* Réévaluer l’observance et la technique; orienter rapidement vers un médecin si persistance. *(réf: `inesss-asthme`)*
- **4 à 12 semaines après tout ajustement thérapeutique:** Atteinte d’un score de maîtrise SCT/GINA = 0, consommation BACA < 2 inhalateurs/an et bonne tolérance buccale. *Si non amélioré:* Vérifier technique et déclencheurs, ajuster le palier si admissible ou référer au prescripteur. *(réf: `cts-asthma`)*
- **Tous les 3 à 6 mois en entretien stable:** Maintien de la maîtrise sans CSO, suivi de la croissance pédiatrique et mise à jour des vaccins (PIQ). *Si non amélioré:* Reconsidérer l’observance, les comorbidités (rhinite, RGO) ou une révision médicale. *(réf: `inesss-asthme`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cts-asthma` | `Société canadienne de thoracologie (CTS)` | `2021-08-01` | [Canadian Thoracic Society Asthma Guidelines & Focused Mild Asthma Update](https://cts-sct.ca/guidelines) |
| `inesss-asthme` | `INESSS` | `2023-09-25` | [Prise en charge de l’asthme chez les enfants et les adultes — Outil d’aide à la prise en charge](https://www.inesss.qc.ca/publications/repertoire-des-publications.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies CSI, BALA et BACA](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-asthme

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-asthme --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-diabete-type-2"></a>
### 3. `chronic-diabete-type-2` — Diabète de type 2 — Ajustement et sécurité pharmacothérapeutique

*EN Title:* Type 2 Diabetes — Pharmacotherapy Adjustment & Safety

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-diabete-type-2` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | endocrinologie, cardiologie, nephrologie, maladies-chroniques |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from Diabetes Canada Clinical Practice Guidelines (2024 glycemic and 2025 CKD updates), INESSS national protocol framework, and OPQ Bill 67 practice standards. |

- **Summary (FR):** Démarche clinique pour ajuster la pharmacothérapie du diabète de type 2 chez l’adulte, repérer les urgences (acidocétose, SHH, hypoglycémie < 2,8 mmol/L), exclure < 18 ans et DFGe < 30, prioriser l’organoprotection (iSGLT2, AR-GLP1, finérénone), appliquer les seuils de DFGe, la pause préopératoire >= 3 j des iSGLT2 et la règle SADMANS.
- **Summary (EN):** Clinical pathway for adult type 2 diabetes therapy adjustment, metabolic emergency triage (DKA/HHS, severe hypoglycemia < 2.8 mmol/L), exclusions (< 18y, eGFR < 30), cardiorenal protection (SGLT2i, GLP-1 RA, finerenone), eGFR dosing cutoffs, >= 3-day pre-op SGLT2i hold, and SADMANS sick-day holds.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou orienter immédiatement à l’urgence devant une suspicion d’acidocétose ou d’état hyperosmolaire (vomissements, douleur abdominale, dyspnée de Kussmaul, déshydratation ou confusion — même avec glycémie modérée sous iSGLT2) ou une hypoglycémie sévère (< 2,8 mmol/L ou besoin d’aide tierce).
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture en cas d’hyperglycémie soutenue sans signe d’acidocétose, d’hypoglycémie légère corrigée ou de question urgente sur la suspension SADMANS.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Conformément à l’article 17 de la Loi sur la pharmacie, au PL 67 et aux normes de l’OPQ, le pharmacien peut ajuster la pharmacothérapie antidiabétique d’un adulte diagnostiqué à faible risque de détérioration aiguë vers la cible d’HbA1c documentée, corriger les hypoglycémies et prescrire les bilans de suivi (HbA1c, DFGe, RAC).
- **Prérequis (`confirmed-t2d-and-target`):** Diagnostic confirmé de diabète de type 2, cible d’HbA1c individualisée documentée et profil médicamenteux validé au DSQ. *(réf: `opq-pl67`)*
- **Prérequis (`recent-a1c-renal-panel`):** HbA1c (<= 3–6 mois), créatinine/DFGe et rapport albumine/créatinine urinaire (RAC) récents disponibles ou prescrits avant tout ajustement. *(réf: `diabetes-canada-cpg`)*
- **Prérequis (`glycemic-profile-verified`):** Journal d’autosurveillance glycémique ou données CGM examinés (glycémies à jeun, postprandiales, nocturnes et épisodes < 4,0 mmol/L). *(réf: `diabetes-canada-cpg`)*
- **Exclusion légale (`t1d-or-catabolic-decompensation`):** Diabète de type 1, LADA suspecté ou décompensation métabolique aiguë (acidocétose, hyperosmolarité, perte pondérale catabolique) exigeant une prise en charge médicale. *(réf: `diabetes-canada-cpg`)*
- **Exclusion légale (`pregnancy-or-gestational-diabetes`):** Grossesse, projet de conception imminent ou diabète gestationnel nécessitant une équipe spécialisée en obstétrique-endocrinologie. *(réf: `diabetes-canada-cpg`)*
- **Exclusion légale (`unexplained-severe-hypo`):** Hypoglycémies sévères récurrentes (< 2,8 mmol/L) ou non-perception des hypoglycémies d’origine indéterminée nécessitant un bilan médical. *(réf: `diabetes-canada-cpg`)*
- **Exclusion légale (`pediatric-age-exclusion`):** Âge < 18 ans — le diabète de type 2 pédiatrique relève d’une prise en charge médicale et endocrinienne spécialisée. *(réf: `opq-pl67`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `dka-hhs-emergency-911` | `urgent-911` | Tableau d’acidocétose diabétique (y compris euglycémique sous iSGLT2) ou SHH — urgence immédiate 911. | `diabetes-canada-cpg` |
| `severe-hypoglycemia-911` | `urgent-911` | Hypoglycémie sévère (< 2,8 mmol/L ou neuroglycopénie nécessitant assistance) — administrer glucagon et appeler le 911. | `diabetes-canada-cpg` |
| `pregnancy-t2d-transition` | `refer-md-same-day` | Grossesse ou projet de conception — arrêt des agents oraux/injectables non insuliniques et référence obstétricale le jour même. | `diabetes-canada-cpg` |
| `pediatric-age-exclusion` | `refer-md-same-day` | Patient de moins de 18 ans — l’ajustement du diabète de type 2 pédiatrique relève d’une supervision médicale spécialisée. | `opq-pl67` |
| `egfr-under-30-alert` | `refer-md-same-day` | DFGe < 30 mL/min/1,73 m² — metformine contre-indiquée (cesser immédiatement si prescrite) et coordination néphro-diabétique requise. | `diabetes-canada-cpg` |
| `severe-hyperkalemia` | `refer-md-same-day` | Hyperkaliémie >= 5,5 mmol/L — suspendre la finérénone / bloqueurs du SRAA et référer le jour même. | `health-canada-dpd` |
| `moderate-hyperkalemia-finerenone-hold` | `refer-md-72h` | Kaliémie > 5,0 mmol/L — ne pas amorcer la finérénone (seuil d’initiation <= 5,0 mmol/L) et réévaluer rapidement. | `health-canada-dpd` |
| `preop-sglt2i-hold-3-days` | `pharmacist-caution` | Chirurgie majeure prévue — suspendre l’iSGLT2 au moins 3 jours (>= 3 j) avant l’intervention (distinct de la règle SADMANS) pour prévenir l’acidocétose euglycémique. | `health-canada-dpd` |
| `sadmans-sick-day-hold` | `pharmacist-caution` | Maladie déshydratante aiguë — appliquer la règle SADMANS et suspendre temporairement metformine, iSGLT2, SU, IECA/ARA, diurétiques et AINS. | `diabetes-canada-cpg` |
| `recurrent-hypoglycemia-72h` | `refer-md-72h` | Hypoglycémies récurrentes (< 4,0 mmol/L) — réduire l’insuline ou la sulfonylurée et réévaluer rapidement. | `diabetes-canada-cpg` |

#### Clinical Calculators (1)

- **`t2d-priority-index` — Indice de priorité métabolique et cardiorénale (DT2)** (5 items, 3 risk bands) *(réf: `diabetes-canada-cpg`)*

#### Decision Tree Outcomes (15)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate au 911 / urgence | Acidocétose (y compris euglycémique), état hyperosmolaire ou hypoglycémie sévère (< 2,8 mmol/L) mettant la vie en danger. | `diabetes-canada-cpg` |
| 18 | `refer-md-same-day` | Référence obstétricale-endocrinienne le jour même | Grossesse ou conception prévue : remplacer les antidiabétiques non insuliniques par un protocole insulinique spécialisé. | `diabetes-canada-cpg` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (DFGe < 30, K+ >= 5,5, < 18 ans ou grossesse) | DFGe <= 29 mL/min (cesser metformine si prescrite; ne pas amorcer d’iSGLT2 de façon autonome), K+ >= 5,5 mmol/L, âge < 18 ans ou grossesse requiert une coordination médicale le jour même. | `diabetes-canada-cpg` |
| 25 | `adjust-therapy` | Suspension temporaire SADMANS durant la maladie aiguë | Risque d’IRA, d’acidose lactique et d’acidocétose euglycémique lors de déshydratation : suspendre SU, IECA/ARA, diurétiques, metformine, AINS et iSGLT2 jusqu’à reprise hydrique. | `diabetes-canada-cpg` |
| 26 | `adjust-therapy` | Suspension préopératoire de l’iSGLT2 >= 3 jours avant chirurgie majeure | Avant une chirurgie majeure ou un jeûne prolongé, suspendre l’iSGLT2 au moins 3 jours (>= 3 jours) avant l’intervention (indépendamment des règles SADMANS du jour même) et reprendre une fois l’alimentation normalisée. | `health-canada-dpd` |
| 30 | `adjust-therapy` | Cesser la metformine (DFGe < 30 mL/min) et relayer | DFGe < 30 mL/min/1,73 m² : la metformine est contre-indiquée (risque d’acidose lactique); arrêter immédiatement et coordonner un relais sécuritaire. | `diabetes-canada-cpg` |
| 35 | `adjust-therapy` | Réduire la metformine à max 1000 mg/jour (DFGe 30–44) | Entre 30 et 44 mL/min/1,73 m², limiter la metformine à 500 mg PO BID (max 1000 mg/j) et surveiller la fonction rénale tous les 3 à 6 mois. | `diabetes-canada-cpg` |
| 40 | `adjust-therapy` | Réduire la sulfonylurée ou l’insuline pour hypoglycémie | Hypoglycémies < 4,0 mmol/L sous sulfonylurée ou insuline : diminuer l’insuline basale/prandiale de 10–20 % ou réduire/remplacer la sulfonylurée par une classe sans hypoglycémie. | `diabetes-canada-cpg` |
| 42 | `refer-md-72h` | Kaliémie > 5,0 mmol/L : surseoir à la finérénone et contrôler le K+ | La finérénone est contre-indiquée à l’amorce si K+ > 5,0 mmol/L (viser <= 4,8 mmol/L) et doit être suspendue si K+ > 5,5 mmol/L; corriger le potassium avant toute introduction. | `health-canada-dpd` |
| 50 | `adjust-therapy` | Ajouter un iSGLT2 ou un AR-GLP1 pour protection cardiorénale | En présence de MCV, d’IC ou de MRC, ajouter un iSGLT2 (empagliflozine si DFGe >= 20, dapagliflozine >= 25, canagliflozine >= 30) et/ou un AR-GLP1 indépendamment de l’HbA1c. | `diabetes-canada-cpg` |
| 55 | `adjust-therapy` | MRC albuminurique (DFGe >= 25 et K+ normal) : évaluer l’ajout de finérénone | Chez l’adulte DT2 avec MRC albuminurique (RAC >= 3 mg/mmol), DFGe >= 25 mL/min et K+ <= 4,8–5,0 mmol/L sous dose maximale tolérée d’IECA/ARA +/- iSGLT2, ajouter la finérénone (10 mg DIE si DFGe 25–59; 20 mg si >= 60) avec contrôle K+/DFGe à 4 semaines. | `diabetes-canada-cpg` |
| 60 | `adjust-therapy` | Intensifier le traitement glycémique (HbA1c > 7,0 %) | HbA1c au-dessus de la cible standard <= 7,0 % : titrer la metformine si DFGe le permet ou ajouter un iSGLT2, un AR-GLP1, un iDPP-4 (sans AR-GLP1) ou de l’insuline basale. | `diabetes-canada-cpg` |
| 65 | `adjust-therapy` | Optimiser vers la cible stricte <= 6,5 % sans hypoglycémie | Cible stricte <= 6,5 % non atteinte : privilégier les classes à faible risque d’hypoglycémie et renforcer le suivi nutritionnel/physique. | `diabetes-canada-cpg` |
| 70 | `adjust-therapy` | Ajuster prudemment si HbA1c > 8,5 % sur cible assouplie | HbA1c > 8,5 % dépassant même une cible assouplie : ajuster graduellement en évitant les hypoglycémies et les chutes. | `diabetes-canada-cpg` |
| 95 | `observation-supportive` | Cible atteinte — maintenir et surveiller les complications | Glycémie et protection cardiorénale optimales; poursuivre l’éducation SADMANS, l’examen des pieds et la surveillance annuelle du RAC/DFGe. | `diabetes-canada-cpg` |

#### Therapeutic Regimens (8)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Metformin` | PO | Débuter 500 mg PO DIE–BID aux repas, augmenter progressivement jusqu’à 1000 mg PO BID (ou XR max 2000 mg/j). | Traitement chronique | Contre-indiquée en insuffisance hépatique sévère, hypoxie ou alcoolisme (risque d’acidose lactique); surveiller la vitamine B12; suspendre selon SADMANS. | `diabetes-canada-cpg` |
| `first-line` | adult | `Empagliflozin (or Dapagliflozin / Canagliflozin)` | PO | Empagliflozine 10 à 25 mg PO DIE, dapagliflozine 10 mg PO DIE ou canagliflozine 100–300 mg DIE; agent de choix pour IC et MRC. | Traitement chronique | Effet glycémique atténué sous DFGe 45, mais protection cardiorénale maintenue jusqu’à la dialyse si tolérée. Suspendre >= 3 jours avant chirurgie majeure et selon SADMANS (acidocétose euglycémique). | `diabetes-canada-cpg` |
| `second-line` | renal-adjusted | `Finerenone` | PO | 10 mg PO DIE si DFGe 25–59 (ou 20 mg PO DIE si DFGe >= 60), titrer à 20 mg DIE à 4 sem. si K+ <= 4,8 mmol/L; indiqué en DT2 + MRC albuminurique. | Traitement chronique néphro- et cardioprotecteur | Doser K+ et DFGe à 4 semaines (suspendre si K+ > 5,5 mmol/L); éviter inhibiteurs puissants CYP3A4 et suppléments potassiques. | `health-canada-dpd` |
| `first-line` | adult | `Semaglutide (or Dulaglutide / Liraglutide)` | SC / PO | Sémaglutide SC 0,25 mg/sem x 4 sem puis 0,5 à 1 mg (jusqu’à 2 mg) SC/sem (ou PO 3 -> 7–14 mg DIE), ou dulaglutide 0,75–1,5 mg SC/sem. | Traitement chronique | Titration lente pour tolérance digestive; éviter si antécédent de CMT/NEM2; surveiller rétinopathie si baisse rapide d’HbA1c; ne pas associer aux iDPP-4. | `diabetes-canada-cpg` |
| `second-line` | adult | `Gliclazide MR` | PO | 30 à 120 mg PO DIE au déjeuner (préférée au glyburide en raison d’un moindre risque d’hypoglycémie et d’accumulation rénale). | Traitement chronique | Réduire ou cesser en cas d’hypoglycémie < 4,0 mmol/L, de fragilité gériatrique ou d’ajout d’un agent à cible atteinte; suspendre selon SADMANS. | `diabetes-canada-cpg` |
| `second-line` | renal-adjusted | `Linagliptin (or Sitagliptin)` | PO | Linagliptine 5 mg PO DIE (aucun ajustement rénal) ou sitagliptine 100 mg DIE (50 mg si DFGe 30–44; 25 mg si DFGe < 30). | Traitement chronique | Neutre sur le plan cardiovasculaire (ne remplace pas iSGLT2/AR-GLP1 si MCV/IC/MRC); proscrire toute combinaison avec un AR-GLP1. | `diabetes-canada-cpg` |
| `second-line` | adult | `Insulin glargine (or Insulin degludec)` | SC | Amorcer à 10 unités (ou 0,1–0,2 U/kg) SC DIE et titrer de 1–2 unités tous les 3–7 jours vers une glycémie à jeun de 4,0–7,0 mmol/L. | Traitement chronique avec titration guidée | Réduire la dose de 10–20 % si glycémie à jeun < 4,0 mmol/L ou hypoglycémie nocturne; vérifier la technique d’injection et la disponibilité du glucagon. | `diabetes-canada-cpg` |
| `supportive` | all | `Dextrose / Glucagon` | PO / Nasal / IM | Hypo légère-modérée (< 4,0 mmol/L) : 15 g de glucides rapides PO puis recontrôle à 15 min; hypo sévère (< 2,8 mmol/L) : glucagon nasal 3 mg (ou 1 mg IM/SC) et 911. | Au besoin en situation d’hypoglycémie | — | `diabetes-canada-cpg` |

#### Follow-Up Plan (3)

- **2 à 4 semaines après ajustement thérapeutique:** Vérifier les tendances glycémiques (ASG/CGM), les hypoglycémies < 4,0 mmol/L, la tolérance digestive (metformine/AR-GLP1) et l’hydratation (iSGLT2). *Si non amélioré:* Réduire l’insuline/SU en cas d’hypoglycémie ou ralentir la titration en cas d’intolérance gastro-intestinale. *(réf: `diabetes-canada-cpg`)*
- **Aux 3 mois jusqu’à l’atteinte de la cible d’HbA1c (puis aux 6 mois):** Contrôler l’HbA1c, le DFGe et les électrolytes afin de valider l’efficacité et l’innocuité rénale. *Si non amélioré:* Escalader avec une classe complémentaire ou référer au médecin traitant si l’HbA1c demeure hors cible malgré la bithérapie/trithérapie. *(réf: `opq-pl67`)*
- **Suivi annuel des atteintes microvasculaires et vasculaires:** Vérifier la réalisation annuelle du RAC urinaire, du DFGe, de l’examen des pieds (monofilament), de l’examen rétinien, de la TA et du bilan lipidique. *Si non amélioré:* Prescrire ou recommander les dépistages manquants et orienter vers les spécialistes requis si albuminurie ou neuropathie apparaît. *(réf: `diabetes-canada-cpg`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `diabetes-canada-cpg` | `Diabetes Canada` | `2024-10-01` | [Clinical Practice Guidelines — Pharmacologic Glycemic Management of Type 2 Diabetes in Adults & CKD Updates](https://guidelines.diabetes.ca) |
| `inesss-pmn` | `INESSS` | `2026-08-01` | [Protocoles médicaux nationaux et ordonnances associées](https://www.inesss.qc.ca/thematiques/medicaments/protocoles-medicaux-nationaux-et-ordonnances-associees.html) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies antidiabétiques et finérénone](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-diabete-type-2

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-diabete-type-2 --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-dyslipidemie"></a>
### 4. `chronic-dyslipidemie` — Dyslipidémie — Ajustement des hypolipémiants et risque cardiovasculaire

*EN Title:* Dyslipidemia — Lipid-Lowering Therapy & Cardiovascular Risk Adjustment

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-dyslipidemie` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | cardiologie, metabolisme, maladies-chroniques, prevention |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CCS 2021/2022 Dyslipidemia Guidelines, INESSS PMN Hypolipémiants (April 2025), and OPQ Bill 67 practice standards. |

- **Summary (FR):** Démarche structurée pour évaluer le risque cardiovasculaire et les conditions justifiant une statine, dépister les urgences (rhabdomyolyse, pancréatite aiguë sur TG >= 10 mmol/L) et la grossesse, appliquer les seuils de C-LDL, C-non-HDL et ApoB (SCC 2021/2022), initier ou escalader statine, ézétimibe, icosapent éthyl ou anti-PCSK9 et gérer l’intolérance musculaire.
- **Summary (EN):** Structured pathway to stratify CV risk and statin-indicated conditions, screen emergencies (rhabdomyolysis, acute pancreatitis with TG >= 10 mmol/L) and pregnancy, apply CCS LDL-C/non-HDL-C/ApoB thresholds, initiate or intensify statin, ezetimibe, icosapent ethyl, or PCSK9i therapy, and manage SAMS.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou orienter immédiatement à l’urgence devant une douleur musculaire intense avec urine foncée/oligurie (rhabdomyolyse), une douleur épigastrique aiguë irradiant au dos avec vomissements (pancréatite sur hypertriglycéridémie) ou un syndrome coronarien/AVC aigu.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture pour un triage infirmier lors de douleurs musculaires légères à modérées sans signe de gravité ou d’intolérance digestive.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Selon l’article 17 de la Loi sur la pharmacie, le PL 67 et le protocole médical national de l’INESSS (sur diagnostic préalable ou ordonnance collective/individuelle), le pharmacien peut amorcer ou ajuster une statine et/ou l’ézétimibe chez l’adulte, gérer les symptômes musculaires et prescrire les bilans lipidiques et de sécurité (CK, ALT).
- **Prérequis (`prior-md-diagnosis-or-collective-order`):** Diagnostic médical préalable, ordonnance antérieure ou ordonnance collective/individuelle active encadrant l’évaluation du risque CV en prévention primaire ou secondaire chez l’adulte (>= 18 ans). *(réf: `inesss-pmn-hypolipemiants`)*
- **Prérequis (`cv-risk-and-indication-verified`):** Stratification du risque cardiovasculaire documentée (condition justifiant une statine ou score de Framingham) avec revue du DSQ. *(réf: `ccs-2022-pocket-guide`)*
- **Prérequis (`baseline-lipids-alt-renal`):** Bilan lipidique de base (C-LDL, C-non-HDL et ApoB si TG > 1,5 mmol/L), ALT et fonction rénale vérifiés avant d’amorcer ou d’escalader le traitement. *(réf: `inesss-pmn-hypolipemiants`)*
- **Prérequis (`target-intensity-initiation`):** Amorcer directement la statine à la dose d’intensité visée (les faibles doses initiales sous-thérapeutiques sont évitées selon l’INESSS 2025). *(réf: `inesss-pmn-hypolipemiants`)*
- **Exclusion légale (`pediatric-under-18`):** Patient de moins de 18 ans — prise en charge pédiatrique ou spécialisée des dyslipidémies requise. *(réf: `ccs-2022-pocket-guide`)*
- **Exclusion légale (`pregnancy-or-lactation-contraindication`):** Grossesse, désir de grossesse sans contraception ou allaitement — statines et ézétimibe contre-indiqués (cesser immédiatement). *(réf: `inesss-pmn-hypolipemiants`)*
- **Exclusion légale (`severe-hepatic-or-ck-elevation`):** Hépatopathie évolutive, élévation inexpliquée des transaminases > 3x LSN ou myopathie sévère / CK > 10x LSN exigeant un avis médical. *(réf: `inesss-pmn-hypolipemiants`)*
- **Exclusion légale (`pcsk9i-or-severe-htg`):** Hypertriglycéridémie sévère >= 10 mmol/L (risque de pancréatite), hypercholestérolémie familiale complexe ou instauration d’un anti-PCSK9 nécessitant coordination médicale. *(réf: `ccs-2022-pocket-guide`)*

#### Red Flags (7)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `pediatric-under-18-dyslipidemia` | `refer-md-same-day` | Patient < 18 ans — référence pédiatrique/spécialisée requise avant toute thérapie hypolipémiante. | `ccs-2022-pocket-guide` |
| `rhabdomyolysis-911` | `urgent-911` | Suspicion de rhabdomyolyse (myalgie grave, urines foncées ou CK > 10x LSN) — cesser la statine et appeler le 911. | `inesss-pmn-hypolipemiants` |
| `acute-pancreatitis-911` | `urgent-911` | Suspicion de pancréatite aiguë (douleur abdominale sévère avec vomissements) — orientation immédiate au 911. | `ccs-2022-pocket-guide` |
| `severe-hypertriglyceridemia-ge10` | `refer-md-same-day` | Triglycérides >= 10,0 mmol/L — risque élevé de pancréatite aiguë; avis médical le jour même pour fibrate et diète très pauvre en lipides. | `ccs-2022-pocket-guide` |
| `pregnancy-lactation-stop-lipid` | `refer-md-same-day` | Grossesse ou allaitement — cesser immédiatement la statine et l’ézétimibe et aviser le médecin traitant. | `inesss-pmn-hypolipemiants` |
| `hepatotoxicity-alt-3x` | `refer-md-72h` | Hépatopathie évolutive ou ALT > 3x LSN — suspendre la statine et obtenir une évaluation médicale dans les 72 heures. | `inesss-pmn-hypolipemiants` |
| `sams-management-caution` | `pharmacist-caution` | Symptômes musculaires légers à modérés (SAMS) — évaluer CK, TSH et interactions avant réintroduction ou ajustement. | `inesss-pmn-hypolipemiants` |

#### Clinical Calculators (1)

- **`ccs-lipid-escalation-index` — Indice d’intensification lipidique (SCC 2021/2022)** (9 items, 3 risk bands) *(réf: `ccs-2022-pocket-guide`)*

#### Decision Tree Outcomes (12)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate au 911 / urgence | Signes de rhabdomyolyse aiguë ou de pancréatite aiguë hypertriglycéridémique nécessitant une prise en charge hospitalière immédiate. | `inesss-pmn-hypolipemiants` |
| 20 | `refer-md-same-day` | Arrêt immédiat / référence médicale le jour même | Grossesse/allaitement (cesser statine et ézétimibe sans délai) ou triglycérides >= 10,0 mmol/L exposant à la pancréatite aiguë. | `ccs-2022-pocket-guide` |
| 30 | `refer-md-72h` | Suspendre la statine et réévaluer le bilan hépatique sous 72 h | Hépatopathie évolutive ou ALT > 3x LSN inexpliquée contre-indiquant la poursuite immédiate des statines. | `inesss-pmn-hypolipemiants` |
| 40 | `adjust-therapy` | Prise en charge de l’intolérance musculaire aux statines (SAMS) | Vérifier CK, TSH et interactions (CYP3A4/OATP1B1); réaliser une pause de 2–4 semaines au besoin puis réintroduire à dose réduite, un jour sur deux ou avec une autre statine +/- ézétimibe. | `inesss-pmn-hypolipemiants` |
| 50 | `refer-specialist` | Prévention secondaire au-dessus du seuil sous statine + ézétimibe : évaluer anti-PCSK9 / icosapent éthyl | Malgré une statine maximale tolérée + ézétimibe, persistance de C-LDL >= 1,8 mmol/L, C-non-HDL >= 2,4 ou ApoB >= 0,70 g/L : coordonner un anti-PCSK9 (ou icosapent éthyl si TG 1,5–5,6). | `ccs-2022-pocket-guide` |
| 52 | `adjust-therapy` | MCV sous statine avec C-LDL < 1,8 mais TG 1,5–5,6 mmol/L : évaluer icosapent éthyl | En prévention secondaire avec C-LDL maîtrisé sous statine maximale tolérée et TG à jeun entre 1,5 et 5,6 mmol/L, ajouter ou coordonner l’icosapent éthyl 2 g BID (vérifier critères RAMQ). | `ccs-2022-pocket-guide` |
| 55 | `adjust-therapy` | MCV hors seuil (LDL >= 1,8 / non-HDL >= 2,4 / ApoB >= 0,70) : haute intensité + ézétimibe | Atteindre d’abord la statine de haute intensité puis ajouter l’ézétimibe 10 mg DIE si le seuil demeure dépassé; évaluer l’icosapent éthyl si TG 1,5–5,6 mmol/L. | `ccs-2022-pocket-guide` |
| 60 | `initiate-therapy` | Amorcer une statine à la dose cible selon le risque cardiovasculaire | Condition justifiant une statine ou SRF intermédiaire avec diagnostic préalable ou ordonnance collective/individuelle active : débuter à l’intensité visée. | `inesss-pmn-hypolipemiants` |
| 62 | `refer-md-72h` | Évaluation médicale ou ordonnance collective requise avant amorce en prévention primaire | Sans diagnostic préalable ni ordonnance collective INESSS active applicable, le pharmacien ne peut amorcer de novo un hypolipémiant en prévention primaire. | `opq-pl67` |
| 68 | `refer-specialist` | Hypercholestérolémie génétique (LDL >= 5,0 initial) hors cible sous statine + ézétimibe : évaluer anti-PCSK9 | En dyslipidémie génétique avec C-LDL >= 2,5 mmol/L (ou baisse < 50 %) malgré statine de haute intensité + ézétimibe, orienter pour évaluation spécialisée / anti-PCSK9. | `ccs-2022-pocket-guide` |
| 70 | `adjust-therapy` | Prévention primaire / haut risque au-dessus des seuils SCC (LDL >= 2,0 / non-HDL >= 2,6 / ApoB >= 0,80) | Chez un patient diabétique, MRC, HF ou à haut risque avec bilan résiduel élevé (ou baisse < 50 % si LDL >= 5,0), majorer vers haute intensité ou ajouter l’ézétimibe 10 mg DIE. | `ccs-2022-pocket-guide` |
| 95 | `observation-supportive` | Aux cibles lipidiques ou faible risque — habitudes de vie et maintien | Seuils lipidiques respectés ou faible risque CV sans indication de statine; renforcer l’alimentation cardioprotectrice, l’exercice et l’abandon du tabac. | `inesss-pmn-hypolipemiants` |

#### Therapeutic Regimens (6)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Rosuvastatin` | PO | Haute intensité : 20 à 40 mg PO DIE (baisse >= 50 % C-LDL); intensité modérée : 5 à 10 mg PO DIE; réintroduction SAMS : 5 mg DIE ou 2–3 fois/semaine. | Traitement chronique | Contre-indiquée en grossesse/allaitement; vérifier les interactions (ciclosporine, gemfibrozil) et les signes de myopathie. | `ccs-2022-pocket-guide` |
| `first-line` | adult | `Atorvastatin` | PO | Haute intensité : 40 à 80 mg PO DIE; intensité modérée : 10 à 20 mg PO DIE. Option privilégiée en insuffisance rénale avancée. | Traitement chronique | Métabolisme CYP3A4 : vérifier les inhibiteurs puissants (clarithromycine, azolés, diltiazem, jus de pamplemousse); contre-indiquée en grossesse. | `inesss-pmn-hypolipemiants` |
| `second-line` | adult | `Ezetimibe` | PO | 10 mg PO DIE en ajout à la statine maximale tolérée (ou en monothérapie lors d’intolérance confirmée aux statines). | Traitement chronique | Contre-indiqué durant la grossesse/allaitement et en insuffisance hépatique modérée à sévère. | `ccs-2022-pocket-guide` |
| `second-line` | adult | `Icosapent ethyl` | PO | 2 g PO BID avec nourriture (total 4 g/jour) chez les patients avec MCV ou diabète + >= 1 facteur de risque CV sous statine et TG à jeun 1,5–5,6 mmol/L. | Traitement chronique | Surveiller un léger surrisque de fibrillation auriculaire et de saignement; vérifier les critères d’exception RAMQ. | `ccs-2022-pocket-guide` |
| `second-line` | adult | `Evolocumab (or Alirocumab)` | SC | Évolocumab 140 mg SC aux 2 semaines (ou 420 mg aux 4 semaines) ou alirocumab 75–150 mg SC aux 2 semaines en coordination médicale/RAMQ. | Traitement chronique | Réservé aux cibles non atteintes malgré statine tolérée + ézétimibe en MCV établie ou hypercholestérolémie familiale. | `ccs-2022-pocket-guide` |
| `special-population` | adult | `Fenofibrate` | PO | 145 à 160 mg PO DIE (dose réduite si DFGe 30–59; contre-indiqué si DFGe < 30) réservé à l’hypertriglycéridémie >= 10 mmol/L pour prévenir la pancréatite. | Traitement chronique sous surveillance rénale/hépatique | Ne pas utiliser de gemfibrozil avec une statine (risque majeur de rhabdomyolyse); surveiller créatinine, ALT et lithiase biliaire. | `ccs-2022-pocket-guide` |

#### Follow-Up Plan (3)

- **6 à 12 semaines après amorce ou intensification (prévention secondaire/haut risque):** Bilan lipidique (C-LDL, C-non-HDL, ApoB si TG > 1,5) et ALT/CK uniquement si symptômes; noter qu’en prévention primaire simple le recontrôle systématique est facultatif (INESSS 2025). *Si non amélioré:* Vérifier l’observance, optimiser la puissance de statine ou ajouter l’ézétimibe 10 mg DIE si les seuils demeurent dépassés. *(réf: `ccs-2022-pocket-guide`)*
- **2 à 6 semaines lors d’une gestion de SAMS:** Régression des symptômes musculaires durant la pause et tolérance de la nouvelle statine ou posologie intermittente. *Si non amélioré:* Documenter l’intolérance vraie aux statines après essai d’au moins 2 statines et envisager l’ézétimibe +/- avis médical pour thérapie non statinique. *(réf: `inesss-pmn-hypolipemiants`)*
- **Tous les 6 à 12 mois une fois le traitement stabilisé:** Maintien de l’observance, revue des interactions médicamenteuses (macrolides, azolés, diltiazem) et réévaluation du risque CV global. *Si non amélioré:* Réajuster la stratégie en cas de baisse d’observance ou de nouvel événement cardiovasculaire. *(réf: `opq-pl67`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `ccs-2022-pocket-guide` | `CCS` | `2022-07-01` | [2022 Canadian Cardiovascular Society Dyslipidemia Pocket Guide (2021 Guidelines Update)](https://ccs.ca/wp-content/uploads/2022/07/2022-Lipids-Gui-PG-EN.pdf) |
| `ccs-guidelines` | `CCS` | `2021-03-01` | [2021 Canadian Cardiovascular Society Guidelines for the Management of Dyslipidemia for the Prevention of Cardiovascular Disease in Adults](https://ccs.ca/guidelines) |
| `inesss-pmn-hypolipemiants` | `INESSS` | `2025-04-01` | [Protocole médical national — Ajustement des hypolipémiants (statines et ézétimibe) dans la prise en charge du risque cardiovasculaire](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Ordonnances_collectives/Hypolipemiants/INESSS_PMN_hypolipemiants.pdf) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-dyslipidemie

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-dyslipidemie --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-hypertension-arterielle"></a>
### 5. `chronic-hypertension-arterielle` — Hypertension artérielle — Ajustement et suivi thérapeutique

*EN Title:* Arterial Hypertension — Pharmacotherapy Adjustment & Monitoring

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-hypertension-arterielle` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | cardiologie, nephrologie, maladies-chroniques |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS PMN 628002 (August 2026), Hypertension Canada 2025 Primary Care Guideline, SQHA clinical tools, and OPQ Bill 67 practice standards. |

- **Summary (FR):** Démarche structurée pour évaluer les adultes hypertendus connus, écarter les urgences hypertensives (> 180/110 mmHg avec atteinte d’organe — 911), la grossesse/prééclampsie, l’allaitement, l’âge < 18 ans et le DFGe < 30, viser la cible universelle PAS < 130 mmHg (Hypertension Canada 2025) et planifier le suivi rénal, électrolytique et aldostérone/rénine.
- **Summary (EN):** Structured pathway for adults with diagnosed hypertension to triage emergencies (BP > 180/110 mmHg with organ damage — 911), pregnancy/preeclampsia, lactation, age < 18, and eGFR < 30, target universal SBP < 130 mmHg (Hypertension Canada 2025), titrate first-line classes, and schedule renal, K+, and aldosterone/renin labs.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou orienter vers l’urgence en présence d’une TA > 180/110 mmHg (urgence >= 180/120) avec douleur thoracique, dyspnée aiguë, déficit neurologique, confusion ou céphalée sévère, ou de signes de prééclampsie durant la grossesse.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier en dehors des heures d’ouverture ou pour une élévation tensionnelle sans signe d’atteinte aiguë d’organe.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** En vertu de l’article 17 de la Loi sur la pharmacie, du PL 67 et des normes de l’OPQ, le pharmacien peut ajuster la pharmacothérapie antihypertensive d’un patient déjà diagnostiqué présentant un faible risque de détérioration à court terme afin d’atteindre la cible documentée et prescrire les bilans de surveillance requis.
- **Prérequis (`confirmed-htn-diagnosis`):** Diagnostic d’hypertension artérielle primaire posé par un médecin ou une IPS, avec revue du DSQ, des comorbidités et de la cible tensionnelle visée. *(réf: `inesss-pmn-hta`)*
- **Prérequis (`standardized-bp-method`):** Mesures validées selon la technique standardisée (moyenne MPAD sur 7 jours, MAPA ou MPAC avec brassard adapté après 5 minutes de repos). *(réf: `sqha-hta`)*
- **Prérequis (`baseline-renal-electrolytes`):** Créatinine sérique, DFGe et ionogramme (K+, Na+) récents disponibles ou prescrits avant tout ajustement d’IECA, ARA, diurétique ou ARM. *(réf: `inesss-pmn-hta`)*
- **Prérequis (`aldosterone-renin-before-spironolactone`):** Dosage préalable de l’aldostérone et de la rénine (rapport aldostérone/rénine) obligatoire avant d’amorcer la spironolactone en HTA résistante. *(réf: `inesss-pmn-hta`)*
- **Exclusion légale (`secondary-htn-or-instability`):** HTA sévère > 180/110 mmHg (>= 180/120), hypertension secondaire suspectée, instabilité hémodynamique ou échec à 3 classes incluant un diurétique sans bilan aldostérone/rénine. *(réf: `inesss-pmn-hta`)*
- **Exclusion légale (`pregnancy-or-lactation-hypertension`):** Grossesse, trouble hypertensif gestationnel ou allaitement nécessitant un suivi médical/obstétrical conjoint; éviter IECA, ARA, ARM et thiazidiques (privilégier labétalol, nifédipine XL ou méthyldopa). *(réf: `hypertension-canada`)*
- **Exclusion légale (`severe-hyperkalemia-or-aki`):** Hyperkaliémie sévère (K+ >= 5,5 mmol/L), insuffisance rénale aiguë (hausse créatinine > 30 %) ou DFGe < 30 mL/min sans plan spécialisé. *(réf: `inesss-pmn-hta`)*
- **Exclusion légale (`pediatric-age-exclusion`):** Âge < 18 ans — l’hypertension pédiatrique requiert une évaluation et une prise en charge médicale ou pédiatrique spécialisée. *(réf: `opq-pl67`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `hypertensive-emergency-911` | `urgent-911` | Urgence hypertensive avec atteinte d’organe cible (TA > 180/110 mmHg / >= 180/120 et symptômes aigus) — appeler le 911. | `inesss-pmn-hta` |
| `preeclampsia-emergency-911` | `urgent-911` | Suspicion de prééclampsie sévère durant la grossesse — évaluation hospitalière immédiate via le 911. | `hypertension-canada` |
| `asymptomatic-severe-bp` | `refer-md-same-day` | HTA sévère asymptomatique > 180/110 mmHg (ou >= 180/120) — exclusion PMN et avis médical le jour même sans baisse brutale. | `inesss-pmn-hta` |
| `pediatric-age-exclusion` | `refer-md-same-day` | Patient de moins de 18 ans — l’hypertension pédiatrique requiert une évaluation médicale ou pédiatrique spécialisée. | `opq-pl67` |
| `egfr-under-30-alert` | `refer-md-same-day` | DFGe <= 29 mL/min (< 30) — éviter thiazidiques et spironolactone; coordination médicale et néphrologique le jour même requise. | `inesss-pmn-hta` |
| `severe-hyperkalemia` | `refer-md-same-day` | Hyperkaliémie >= 5,5 mmol/L — suspendre les agents épargneurs de potassium (IECA/ARA/ARM) et référer le jour même. | `inesss-pmn-hta` |
| `pregnancy-raas-transition` | `refer-md-same-day` | Grossesse confirmée — cesser immédiatement tout IECA, ARA, ARM ou thiazidique et coordonner un relais sécuritaire (labétalol, nifédipine XL, méthyldopa). | `hypertension-canada` |
| `lactation-antihypertensive-review` | `refer-md-72h` | Allaitement en cours — éviter IECA/ARA/ARM et thiazidiques (réduction lactée); coordonner labétalol, nifédipine XL ou méthyldopa. | `hypertension-canada` |
| `symptomatic-orthostatic-drop` | `refer-md-72h` | Hypotension orthostatique ou symptomatique — éviter d’intensifier et réduire ou espacer le traitement responsable. | `inesss-pmn-hta` |
| `dual-raas-blockade-caution` | `pharmacist-caution` | Double blocage IECA + ARA détecté — association contre-indiquée exposant à l’hyperkaliémie et l’insuffisance rénale. | `inesss-pmn-hta` |

#### Clinical Calculators (1)

- **`hta-intensity-index` — Indice de complexité et d’écart à la cible tensionnelle** (6 items, 3 risk bands) *(réf: `hypertension-canada`)*

#### Decision Tree Outcomes (12)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation immédiate au 911 / urgence | Urgence hypertensive (> 180/110 mmHg / >= 180/120 avec atteinte aiguë d’organe) ou signes d’alerte de prééclampsie sévère. | `inesss-pmn-hta` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | TA > 180/110 mmHg asymptomatique, K+ >= 5,5 mmol/L, DFGe <= 29 mL/min, âge < 18 ans ou grossesse nécessitant un relais sécuritaire. | `inesss-pmn-hta` |
| 22 | `refer-specialist` | Co-gestion spécialisée requise (pédiatrie < 18 ans ou MRC avancée DFGe < 30) | L’hypertension pédiatrique (< 18 ans) et le DFGe <= 29 mL/min relèvent d’un suivi spécialisé en pédiatrie ou néphrologie hors ajustement autonome. | `hypertension-canada` |
| 28 | `refer-md-72h` | Allaitement : coordonner une option compatible (labétalol / nifédipine XL / méthyldopa) | Durant l’allaitement, éviter ARA, ARM, thiazidiques et IECA non documentés; privilégier nifédipine XL, labétalol ou méthyldopa en coordination médicale. | `hypertension-canada` |
| 30 | `test-then-treat` | Valider la mesure par MPAD/MAPA avant d’ajuster | Écarter l’effet sarrau blanc et confirmer la charge tensionnelle réelle par un protocole d’automesure standardisé sur 7 jours. | `sqha-hta` |
| 40 | `adjust-therapy` | Corriger une association à risque ou réduire pour hypotension | Cesser sans délai l’association IECA + ARA (contre-indiquée) ou diminuer la dose responsable d’une hypotension orthostatique symptomatique. | `inesss-pmn-hta` |
| 45 | `observation-supportive` | Corriger l’observance ou retirer les agents interférents avant d’escalader | Avant d’ajouter ou majorer un antihypertenseur, résoudre les oublis et retirer les agents interférents (AINS, décongestionnants, corticoïdes, excès sodique), puis réévaluer par MPAD 7 jours. | `inesss-pmn-hta` |
| 50 | `refer-specialist` | HTA résistante (>= 3 classes) — bilan aldostérone/rénine et avis médical | TA hors cible (PAS >= 130 ou PAD >= 90 mmHg) sous >= 3 classes optimisées dont un diurétique avec observance confirmée : doser aldostérone et rénine AVANT la spironolactone (si K+ < 4,5 et DFGe >= 30) et dépister une cause secondaire. | `inesss-pmn-hta` |
| 60 | `adjust-therapy` | Intensifier la thérapie antihypertensive (PAS >= 140 mmHg) | PAS >= 140 mmHg confirmée : majorer la dose ou associer deux classes complémentaires (IECA/ARA + BCC-DHP ou diurétique thiazidique), en respectant une cible assouplie si fragilité. | `hypertension-canada` |
| 65 | `adjust-therapy` | Intensifier la thérapie antihypertensive (PAD >= 90 mmHg) | PAD >= 90 mmHg confirmée : optimiser les doses ou utiliser une bithérapie en comprimé unique selon le profil rénal et cardiovasculaire. | `inesss-pmn-hta` |
| 70 | `adjust-therapy` | Ajuster vers la cible universelle PAS < 130 mmHg (Hypertension Canada 2025) | PAS 130–139 mmHg chez un adulte non fragile tolérant bien le traitement (ou risque CV élevé) : optimiser progressivement vers la cible universelle PAS < 130 mmHg. | `hypertension-canada` |
| 95 | `observation-supportive` | À la cible — maintenir le traitement et les habitudes de vie | Pression artérielle maîtrisée selon la cible individualisée; encourager le maintien des habitudes de vie, l’observance et le suivi périodique. | `sqha-hta` |

#### Therapeutic Regimens (8)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Perindopril (or Ramipril)` | PO | Périndopril 4 à 8 mg PO DIE (ou ramipril 2,5 à 10 mg PO DIE); souvent associé en comprimé unique à un BCC-DHP ou à l’indapamide. | Traitement chronique | Contrôler K+ et créatinine/DFGe après 2–4 semaines; contre-indiqué en grossesse et à éviter en allaitement, antécédent d’angio-œdème et jamais combiné à un ARA. | `inesss-pmn-hta` |
| `first-line` | adult | `Candesartan (or Valsartan / Telmisartan)` | PO | Candésartan 8 à 32 mg PO DIE, valsartan 80 à 320 mg PO DIE ou telmisartan 40 à 80 mg PO DIE. | Traitement chronique | Contrôler K+ et créatinine/DFGe à 2–4 semaines; contre-indiqué durant la grossesse et à éviter en allaitement; exclure tout double blocage avec un IECA. | `inesss-pmn-hta` |
| `first-line` | adult | `Amlodipine` | PO | 2,5 à 10 mg PO DIE (bloqueur des canaux calciques dihydropyridinique à longue action). | Traitement chronique | Surveiller l’œdème malléolaire dose-dépendant (atténué lorsqu’associé à un IECA ou un ARA); pas de bilan électrolytique requis en monothérapie. | `hypertension-canada` |
| `first-line` | adult | `Indapamide (or Chlorthalidone)` | PO | Indapamide 1,25 à 2,5 mg PO DIE le matin (ou chlorthalidone 12,5 à 25 mg PO DIE); diurétiques de type thiazidique préférés. | Traitement chronique | Vérifier Na+, K+, acide urique et DFGe après 2–4 semaines; éviter en grossesse et en allaitement (risque de suppression lactée); inefficace si DFGe < 30 mL/min. | `inesss-pmn-hta` |
| `second-line` | adult | `Spironolactone` | PO | 12,5 à 25 mg PO DIE (max 50 mg/jour) en HTA résistante sous 3 classes optimisées, UNIQUEMENT après dosage préalable d’aldostérone et de rénine, si K+ < 4,5 et DFGe >= 30. | Traitement chronique sous surveillance étroite | Obtenir aldostérone et rénine AVANT l’amorce, puis doser K+ et créatinine à 1–2 sem. et 4 sem.; éviter si K+ >= 4,5, DFGe < 30, grossesse ou allaitement. | `inesss-pmn-hta` |
| `special-population` | pregnancy | `Labetalol` | PO | 100 à 400 mg PO BID–TID (max 2400 mg/jour) en grossesse (ou allaitement) en coordination médicale après arrêt immédiat des IECA/ARA/thiazidiques. | Grossesse ou allaitement selon suivi médical | Éviter en présence d’asthme non maîtrisé ou de bradycardie/bloc AV; option compatible avec la grossesse et l’allaitement. | `hypertension-canada` |
| `special-population` | pregnancy | `Nifedipine XL (or Methyldopa)` | PO | Nifédipine XL 30 à 120 mg PO DIE (ou méthyldopa 250 à 1000 mg PO divisé BID–TID) en grossesse ou allaitement selon coordination médicale. | Grossesse ou allaitement selon suivi médical | Ne jamais croquer ni écraser la nifédipine XL; éviter IECA/ARA/thiazidiques; surveiller céphalées/œdème et signes de prééclampsie. | `hypertension-canada` |
| `special-population` | lactation | `Nifedipine XL (or Labetalol / Methyldopa)` | PO | Nifédipine XL 30 à 120 mg PO DIE ou labétalol 100 à 400 mg PO BID–TID (ou méthyldopa) comme options de choix durant l’allaitement. | Durant l’allaitement selon suivi médical | Éviter les ARA, la spironolactone, les thiazidiques (inhibition lactée) et les IECA non validés durant l’allaitement. | `hypertension-canada` |

#### Follow-Up Plan (3)

- **2 à 4 semaines après ajout ou majoration d’IECA, ARA, diurétique ou ARM:** Vérifier K+, Na+ et créatinine/DFGe (une hausse <= 30 % de la créatinine sous IECA/ARA peut être tolérée si stable). *Si non amélioré:* Suspendre l’agent et référer rapidement si créatinine > +30 %, K+ >= 5,5 mmol/L ou hyponatrémie significative. *(réf: `inesss-pmn-hta`)*
- **4 semaines après ajustement thérapeutique:** Évaluation de la moyenne MPAD sur 7 jours, de la tolérance (vertiges, toux, œdème) et de l’observance. *Si non amélioré:* Titrer la dose ou ajouter une classe complémentaire en privilégiant les comprimés combinés à dose fixe si la cible n’est pas atteinte. *(réf: `hypertension-canada`)*
- **Tous les 3 à 6 mois une fois la cible atteinte:** Maintien des cibles tensionnelles, revue des médicaments en vente libre (AINS, décongestionnants) et suivi annuel du bilan rénal/métabolique. *Si non amélioré:* Réévaluer l’observance, répéter le bilan MPAD 7 jours et réajuster selon la tolérance clinique. *(réf: `opq-pl67`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-pmn-hta` | `INESSS` | `2026-08-01` | [Protocole médical national — Ajustement et suivi de la médication antihypertensive (N° 628002)](https://www.inesss.qc.ca/thematiques/medicaments/protocoles-medicaux-nationaux-et-ordonnances-associees/hypertension-arterielle.html) |
| `hypertension-canada` | `Hypertension Canada` | `2025-05-26` | [Hypertension Canada Guideline for the Diagnosis and Treatment of Hypertension in Adults in Primary Care](https://hypertension.ca/guidelines) |
| `sqha-hta` | `SQHA` | `2025-06-01` | [Société québécoise d’hypertension artérielle — Guides et outils cliniques en hypertension](https://sqha2.hypertension.qc.ca/publications-2/) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-hypertension-arterielle

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-hypertension-arterielle --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-hypothyroidie"></a>
### 6. `chronic-hypothyroidie` — Suivi et ajustement de l’hypothyroïdie chronique

*EN Title:* Chronic Hypothyroidism Monitoring and Dose Adjustment

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-hypothyroidie` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | endocrinologie, soins-chroniques, perinatalite, geriatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from American Thyroid Association (ATA) 2014 hypothyroidism and 2017 pregnancy thyroid guidelines, Alberta Medical Association TOP thyroid guidance, biotin immunoassay safety literature, and OPQ Bill 67 pharmacy practice standards. |

- **Summary (FR):** Démarche structurée pour réviser la lévothyroxine selon la TSH et la tolérance clinique : repérage du coma myxœdémateux et des signes cardiaques urgents, hausse empirique en grossesse, titration prudente chez l’aîné ou coronarien, gestion des interactions d’absorption et interférence de la biotine.
- **Summary (EN):** Structured workflow for reviewing levothyroxine therapy using TSH and clinical status: screening for myxedema coma and cardiac red flags, empiric pregnancy dose escalation, slow titration in older adults or CAD, absorption-timing optimization, and biotin assay interference checks.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence devant des signes de coma myxœdémateux (hypothermie, bradycardie sévère, confusion, léthargie, hyponatrémie) ou une douleur thoracique aiguë / arythmie instable.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture en l’absence de signe critique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** En vertu de la Loi sur la pharmacie du Québec (PL 31 et PL 67), le pharmacien peut ajuster la dose de lévothyroxine selon la TSH cible ou la tolérance clinique, prescrire des analyses de TSH/T4L de suivi et assurer la coordination médicale.
- **Prérequis (`confirmed-primary-hypothyroidism`):** Diagnostic préalable d’hypothyroïdie primaire établi par un médecin ou une IPS avec ordonnance active de lévothyroxine. *(réf: `ata-hypothyroidism-2014`)*
- **Prérequis (`adherence-and-lab-validity`):** Vérification de l’observance, du délai de prise à jeun, des co-administrations et d’un résultat de TSH datant d’au moins 6 à 8 semaines après la dernière modification. *(réf: `ama-top-cpg`)*
- **Exclusion légale (`central-hypothyroidism-or-cancer-suppression`):** Hypothyroïdie centrale (hypophysaire/hypothalamique), antécédent de cancer différencié de la thyroïde exigeant une suppression de TSH, ou masse/nodule thyroïdien suspect — suivi spécialisé requis. *(réf: `ata-hypothyroidism-2014`)*
- **Exclusion légale (`pediatric-or-subclinical-untreated`):** Hypothyroïdie congénitale ou pédiatrique, ou élévation subclinique isolée jamais traitée ni évaluée médicalement. *(réf: `opq-pl67`)*

#### Red Flags (6)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `myxedema-coma-or-acs` | `urgent-911` | Coma myxœdémateux suspecté (hypothermie, bradycardie, confusion, hyponatrémie) ou douleur thoracique aiguë — appeler le 911. | `ata-hypothyroidism-2014` |
| `thyrotoxicosis-or-angina` | `refer-md-same-day` | Symptômes thyrotoxiques, palpitations, nouvelle FA ou angine d’effort — évaluation médicale rapide requise. | `ata-hypothyroidism-2014` |
| `central-or-oncology-exclusion` | `refer-md-same-day` | Hypothyroïdie centrale, antécédent de cancer thyroïdien ou nodule suspect — ajustement relevant du spécialiste ou médecin traitant. | `ata-hypothyroidism-2014` |
| `pediatric-age-exclusion` | `refer-md-same-day` | Patient de moins de 18 ans — l’ajustement pédiatrique exige une supervision médicale spécialisée. | `opq-pl67` |
| `pregnancy-urgent-coordination` | `pharmacist-caution` | Grossesse confirmée : hausse empirique de ~20–30 % (si non encore faite et TSH non supprimée), dosage urgent TSH/T4L et suivi obstétrical aux 4 semaines (cible 1er trimestre < 2,5 mUI/L). | `ata-pregnancy-2017` |
| `biotin-assay-artifact` | `pharmacist-caution` | Biotine à forte dose avant prise de sang : peut faussement abaisser la TSH et élever la T4L. Cesser >= 48–72 h et répéter le bilan avant de réduire la dose. | `biotin-thyroid-interference-2020` |

#### Decision Tree Outcomes (14)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate 911 — coma myxœdémateux ou syndrome coronarien aigu | L’hypothermie, la bradycardie sévère, la confusion, l’hyponatrémie ou une douleur thoracique aiguë constituent une urgence vitale nécessitant une prise en charge hospitalière. | `ata-hypothyroidism-2014` |
| 20 | `refer-md-same-day` | Référence médicale rapide — thyrotoxicose, angine ou exclusion clinique | Présence de signes thyrotoxiques/ischémiques, d’une hypothyroïdie centrale/oncologique ou d’un patient pédiatrique exclu du protocole. | `ata-hypothyroidism-2014` |
| 22 | `observation-supportive` | Grossesse déjà majorée et TSH dans la cible — maintenir et suivre aux 4 semaines | La majoration empirique de grossesse a déjà été effectuée et la TSH atteint la cible trimestrielle (< 2,5 mUI/L au 1er trimestre); poursuivre la dose et recontrôler aux 4 semaines. | `ata-pregnancy-2017` |
| 23 | `adjust-therapy` | Grossesse déjà majorée mais TSH élevée — titration fine (12,5–25 mcg/j) et avis obstétrical | Après la hausse empirique initiale, une TSH demeurant au-dessus de la cible trimestrielle (< 2,5 mUI/L au 1er trimestre) justifie un ajustement ciblé de 12,5–25 mcg/j et un contrôle à 4 semaines. | `ata-pregnancy-2017` |
| 25 | `adjust-therapy` | Grossesse : majoration empirique immédiate + TSH urgente et avis médical | Les besoins en lévothyroxine augmentent tôt en grossesse; en l’absence de TSH supprimée, majorer empiriquement de ~20–30 % (ex. +2 comprimés/semaine), prescrire TSH urgente et viser < 2,5 mUI/L au 1er trimestre. | `ata-pregnancy-2017` |
| 28 | `test-then-treat` | Interférence possible de la biotine — suspendre >= 48–72 h et retester la TSH | La biotine à forte dose fausse les immunoessais thyroïdiens (TSH faussement basse, T4L élevée); valider les analyses après arrêt de >= 48–72 h avant de modifier la dose. | `biotin-thyroid-interference-2020` |
| 29 | `adjust-therapy` | Grossesse avec TSH abaissée/supprimée — PAS de hausse empirique; révision T4L et baisse si surdosage | TSH < 0,4 mUI/L en grossesse : ne pas appliquer la hausse de +20–30 %. Exclure la biotine, vérifier rapidement la T4L et distinguer thyrotoxicose gestationnelle vs surdosage (réduire de 12,5–25 mcg/j avec avis médical). | `ata-pregnancy-2017` |
| 35 | `observation-supportive` | Corriger l’observance ou l’absorption et recontrôler la TSH à 6–8 semaines | Avant d’augmenter la dose devant une TSH élevée, corriger la prise à jeun, l’espacement de 4 h des cations/IPP et la constance de marque, puis recontrôler la TSH dans 6 à 8 semaines. | `ata-hypothyroidism-2014` |
| 40 | `test-then-treat` | Demander ou attendre une TSH à >= 6–8 semaines post-ajustement | La longue demi-vie de la lévothyroxine (~7 jours) exige un délai d’au moins 6 à 8 semaines pour atteindre l’état d’équilibre avant d’interpréter la TSH. | `ama-top-cpg` |
| 45 | `observation-supportive` | Aîné fragile (>= 75–80 ans) avec TSH 4–6 mUI/L — cible assouplie atteinte, ne pas hausser | Chez l’adulte très âgé ou fragile (>= 75–80 ans), une TSH de 4 à 6 mUI/L est généralement acceptable selon l’ATA; maintenir la dose actuelle pour éviter fibrillation auriculaire, angine ou perte osseuse. | `ata-hypothyroidism-2014` |
| 50 | `adjust-therapy` | Majoration prudente (+12,5 mcg/j) — sujet âgé >= 65 ans ou coronarien | TSH au-dessus de la cible (en excluant une cible assouplie 4–6 mUI/L chez l’aîné fragile >= 75–80 ans) chez un patient >= 65 ans ou coronarien : augmenter strictement par palier de 12,5 mcg/j pour prévenir angine ou arythmie, puis recontrôler à 6–8 sem. | `ata-hypothyroidism-2014` |
| 55 | `adjust-therapy` | Majoration standard adulte (+25 mcg/j ou +10–20 %/sem.) selon TSH élevée | Chez l’adulte < 65 ans sans coronaropathie avec bonne observance et prise à jeun adéquate, augmenter la dose de 25 mcg/j (ou 12,5–25 mcg/j selon l’écart de TSH) et recontrôler à 6–8 semaines. | `ama-top-cpg` |
| 60 | `adjust-therapy` | Diminution de la lévothyroxine (12,5–25 mcg/j) — TSH abaissée | Une TSH abaissée (< 0,4 mUI/L) sans indication de suppression accroît le risque de fibrillation auriculaire et d’ostéoporose; réduire de 12,5–25 mcg/j et retester à 6–8 semaines. | `ata-hypothyroidism-2014` |
| 90 | `observation-supportive` | Maintenir la dose actuelle — TSH dans la cible | Patient cliniquement euthyroïdien avec TSH dans la plage cible : poursuivre la même marque et posologie, puis planifier un contrôle annuel de la TSH. | `ama-top-cpg` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Levothyroxine sodium` | PO | Ajuster par paliers de 12,5 à 25 mcg/jour (ou ~10–20 %/semaine) selon la TSH; dose d’entretien usuelle ~1,6 mcg/kg/jour | Traitement chronique continu; réévaluation TSH aux 6–8 semaines après chaque changement | Administrer à jeun 30–60 min avant le déjeuner avec de l’eau; conserver la même marque commerciale (bioéquivalence étroite). | `ata-hypothyroidism-2014` |
| `special-population` | geriatric | `Levothyroxine sodium` | PO | Approche prudente : débuter à 12,5–25 mcg/jour et augmenter par paliers de 12,5 mcg/jour toutes les 6–8 semaines | Traitement chronique; surveiller tolérance cardiaque et angine | Éviter les hausses rapides pouvant déclencher une ischémie myocardique ou une FA; chez l’aîné très âgé (> 75–80 ans), une TSH légèrement plus haute (4–6 mUI/L) peut être acceptable. | `ata-hypothyroidism-2014` |
| `special-population` | pregnancy | `Levothyroxine sodium` | PO | Hausse empirique immédiate de ~20–30 % (ex. +2 comprimés/semaine ou +25–50 mcg/j selon dose) dès confirmation de grossesse si TSH non supprimée, puis ajuster selon TSH | TSH urgente puis aux 4 semaines jusqu’à mi-grossesse; retour graduel à la dose pré-grossesse en post-partum | Espacer de >= 4 heures les vitamines prénatales contenant du fer ou du calcium; viser les cibles trimestrielles (TSH < 2,5 mUI/L au 1er trimestre). | `ata-pregnancy-2017` |
| `second-line` | all | `Levothyroxine sodium` | PO | Réduire de 12,5 à 25 mcg/jour si TSH abaissée (< 0,4 mUI/L) après exclusion d’une interférence par la biotine | Recontrôler TSH et T4L dans 6 à 8 semaines | Confirmer l’absence de cible de suppression pour cancer thyroïdien avant toute réduction. | `ata-hypothyroidism-2014` |

#### Follow-Up Plan (3)

- **Immédiat puis toutes les 4 semaines (grossesse):** Atteinte des cibles de TSH par trimestre et tolérance maternelle. *Si non amélioré:* Ajuster avec le médecin/obstétricien et vérifier l’espacement des vitamines prénatales (fer/calcium). *(réf: `ata-pregnancy-2017`)*
- **6 à 8 semaines après tout ajustement ou changement de marque:** Normalisation de la TSH dans la cible et amélioration des symptômes hypothyroïdiens ou disparition des signes de surdosage. *Si non amélioré:* Réévaluer observance, interactions médicamenteuses/alimentaires ou malabsorption (cœliaquie, H. pylori); ajuster par palier de 12,5–25 mcg ou référer. *(réf: `ama-top-cpg`)*
- **Annuellement une fois stabilisé:** TSH stable dans la cible sous dose inchangée. *Si non amélioré:* Contrôler plus tôt si variation importante de poids, début/arrêt d’œstrogènes oraux, amiodarone, lithium ou grossesse. *(réf: `ama-top-cpg`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `ata-pregnancy-2017` | `American Thyroid Association` | `2017-03-01` | [2017 Guidelines of the American Thyroid Association for the Diagnosis and Management of Thyroid Disease During Pregnancy and the Postpartum (Alexander et al., Thyroid 2017;27(3):315-389)](https://pubmed.ncbi.nlm.nih.gov/28056690/) |
| `ata-hypothyroidism-2014` | `American Thyroid Association` | `2014-12-01` | [Guidelines for the Treatment of Hypothyroidism (Jonklaas et al., Thyroid 2014;24(12):1670-1751)](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4267409/) |
| `biotin-thyroid-interference-2020` | `Medicine (Baltimore) / PubMed` | `2020-02-01` | [Assessment of biotin interference in thyroid function tests across automated immunoassays (Medicine 2020; PMID 32118725)](https://pubmed.ncbi.nlm.nih.gov/32118725/) |
| `ama-top-cpg` | `Alberta Medical Association` | `2014-04-01` | [Toward Optimized Practice (TOP) Clinical Practice Guidelines — Primary Thyroid Dysfunction](https://www.albertadoctors.org/practice/clinical-resources/clinical-practice-guidelines/) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-hypothyroidie

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-hypothyroidie --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-migraine"></a>
### 7. `chronic-migraine` — Suivi et ajustement de la migraine chronique et épisodique

*EN Title:* Chronic and Episodic Migraine Monitoring and Therapy Adjustment

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-migraine` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | neurologie, soins-chroniques, douleur, sante-feminine |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from Canadian Headache Society clinical guidelines, CMAJ migraine management guidelines, and OPQ Bill 67 pharmacy practice framework. |

- **Summary (FR):** Démarche clinique structurée pour évaluer la migraine : dépistage SNOOP10 des céphalées secondaires urgentes, contre-indications des triptans et des œstrogènes combinés (migraine avec aura), repérage de la céphalée par abus médicamenteux (CAM), traitement aigu et critères de prophylaxie.
- **Summary (EN):** Structured migraine assessment workflow covering SNOOP10 red-flag screening, triptan and combined-estrogen contraindications (migraine with aura), medication-overuse headache (MOH) detection, acute rescue regimens, preventive thresholds, and 8–12 week diary review.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence en présence de céphalée en coup de tonnerre (pic < 1 min), déficit neurologique focal, fièvre avec raideur cervicale ou purpura, œdème papillaire/baisse visuelle, convulsions ou confusion.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture en l’absence de signe d’alarme SNOOP10 critique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** En vertu de la Loi sur la pharmacie du Québec (PL 31 et PL 67), le pharmacien peut ajuster la thérapie aiguë ou prophylactique de la migraine diagnostiquée (dose, molécule selon interactions/tolérance), prévenir l’abus médicamenteux et coordonner la prise en charge médicale.
- **Prérequis (`confirmed-migraine-diagnosis`):** Diagnostic préalable de migraine établi par un médecin ou une IPS sans signe secondaire SNOOP10 nouveau ou atypique. *(réf: `chs-portal`)*
- **Prérequis (`headache-diary-and-frequency`):** Évaluation de la fréquence mensuelle des céphalées, de la présence d’aura, des jours de prise d’analgésiques/triptans et des comorbidités cardiovasculaires. *(réf: `chs-2024-guideline`)*
- **Exclusion légale (`snoop10-secondary-headache`):** Tout drapeau rouge SNOOP10 (début brutal < 1 min, nouveau > 50 ans, fièvre/raideur, déficit focal, cancer, immunosuppression, grossesse/HTA post-partum) requiert une exclusion diagnostique médicale. *(réf: `chs-portal`)*
- **Exclusion légale (`hemiplegic-or-brainstem-aura-triptan`):** Migraine hémiplégique ou avec aura du tronc cérébral (basilaire) : les triptans et dérivés de l’ergot sont contre-indiqués; suivi neurologique spécialisé recommandé. *(réf: `chs-portal`)*

#### Red Flags (7)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `snoop10-critical-911` | `urgent-911` | Drapeau rouge SNOOP10 critique (coup de tonnerre < 1 min, déficit focal, fièvre/raideur/éruption, œdème papillaire, convulsions) — urgence 911 immédiate. | `chs-portal` |
| `snoop10-secondary-same-day` | `refer-md-same-day` | Signe SNOOP10 d’alarme (début > 50 ans, cancer/immunosuppression, grossesse/HTA post-partum, céphalée positionnelle ou changement net de profil) — référence médicale urgente. | `chs-portal` |
| `pediatric-under-12-migraine` | `refer-md-same-day` | Enfant < 12 ans avec céphalée évolutive — évaluation pédiatrique médicale requise. | `opq-pl67` |
| `aura-estrogen-stroke-risk` | `pharmacist-caution` | Migraine avec aura + œstrogène combiné : contre-indication absolue (risque accru d’AVC ischémique). Cesser/substituer pour progestatif seul ou méthode non hormonale. | `chs-portal` |
| `triptan-contraindicated-alert` | `pharmacist-caution` | Contre-indication cardiovasculaire ou neurologique aux triptans — interrompre tout triptan/ergot et recourir aux AINS/antiémétiques ou gépants. | `chs-portal` |
| `moh-triptan-combo-risk` | `pharmacist-caution` | Céphalée par abus médicamenteux (CAM) suspectée : >= 10 jours/mois de triptans, analgésiques combinés ou opioïdes. | `chs-portal` |
| `moh-simple-analgesic-risk` | `pharmacist-caution` | Céphalée par abus médicamenteux (CAM) suspectée : >= 15 jours/mois d’analgésiques simples (acétaminophène ou AINS seuls). | `chs-portal` |

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — suspicion d’hémorragie sous-arachnoïdienne, méningite ou AVC | Céphalée en coup de tonnerre (< 1 min), fièvre/raideur cervicale/purpura, œdème papillaire ou déficit neurologique focal : neuro-imagerie urgente requise. | `chs-portal` |
| 20 | `refer-md-same-day` | Référence médicale rapide — exclusion secondaire (SNOOP10) ou âge < 12 ans | Enfant < 12 ans, début > 50 ans, néoplasie/immunosuppression, grossesse/post-partum avec HTA ou changement marqué du profil migraineux exigeant une évaluation médicale. | `chs-portal` |
| 25 | `adjust-therapy` | Migraine avec aura : cesser l’œstrogène combiné et basculer vers option progestative/non hormonale | L’association migraine avec aura + œstrogène combiné multiplie le risque d’AVC ischémique; interrompre l’œstroprogestatif et aviser le médecin pour alternative sécuritaire. | `chs-portal` |
| 28 | `adjust-therapy` | Contre-indication aux triptans — arrêt immédiat et passage vers AINS/antiémétique ou gépant | Éviter tout triptan et ergot devant MCAS, AVC/AIT, HTA non maîtrisée ou aura hémiplégique/basilaire; basculer vers AINS + métoclopramide ou gépant oral (>= 18 ans). | `chs-portal` |
| 30 | `adjust-therapy` | Céphalée par abus médicamenteux (CAM) : sevrage structuré + instauration/ajustement prophylactique | Prise >= 10 j/mois (triptans/combinés/opioïdes) ou >= 15 j/mois (analgésiques simples) : planifier le retrait de l’agent surutilisé, limiter les crises à <= 2 j/sem., amorcer une prophylaxie et tenir un journal. | `chs-2024-guideline` |
| 35 | `refer-specialist` | Échec après essai prophylactique adéquat (>= 8–12 sem.) — changer de classe ou évaluer anti-CGRP | Malgré un essai complet >= 8–12 semaines à dose cible, persistance de >= 4 j/mois ou crises invalidantes : changer de classe orale ou documenter l’admissibilité anti-CGRP/atogépant (>= 2 échecs). | `chs-2024-guideline` |
| 40 | `adjust-therapy` | Prophylaxie migraineuse indiquée (>= 4 j/mois ou crises invalidantes) — amorcer ou compléter l’essai | Sans essai complet préalable de 8–12 sem., amorcer ou titrer propranolol, amitriptyline, candésartan ou topiramate jusqu’à la dose cible avec journal des céphalées. | `chs-2024-guideline` |
| 90 | `observation-supportive` | Migraine épisodique contrôlée (< 4 j/mois) — traitement aigu précoce et journal | Poursuivre le traitement aigu dès le début de la phase douloureuse (< 10 j/mois), maintenir le journal des céphalées, maîtriser les déclencheurs et réévaluer dans 8–12 semaines. | `chs-portal` |

#### Therapeutic Regimens (7)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Naproxen sodium / Ibuprofen` | PO | Naproxène sodique 550 mg PO (ou ibuprofène 400–600 mg PO ou diclofénac K 50 mg PO) dès le début de la céphalée; répéter PRN après 2–4 h si requis | Usage ponctuel en crise; limiter à < 15 jours/mois (< 10 j/mois si combiné) | Vérifier contre-indications GI, rénales (ClCr < 30), cardiovasculaires et grossesse >= 20 semaines. | `chs-portal` |
| `first-line` | adult | `Sumatriptan / Rizatriptan` | PO | Sumatriptan 50–100 mg PO (ou 6 mg SC / 20 mg IN) ou rizatriptan 10 mg PO (5 mg si propranolol) dès le début de la douleur; max 2 doses/24 h | Crise aiguë seulement; limiter strictement à < 10 jours/mois pour prévenir la CAM | CONTRE-INDIQUÉ si MCAS, AVC/AIT, HTA non maîtrisée, migraine hémiplégique/basilaire ou ergot/triptan < 24 h. Administrer après la fin de l’aura. | `chs-portal` |
| `supportive` | adult | `Metoclopramide` | PO | 10 mg PO en appoint avec l’AINS ou le triptan pour nausées et gastroparésie migraineuse (max 30 mg/jour) | Ponctuel lors des crises nauséeuses (<= 5 jours consécutifs) | Surveiller somnolence, akathisie/dystonie extrapyramidale et interactions dopaminergiques. | `chs-portal` |
| `second-line` | adult | `Rimegepant / Ubrogepant` | PO | Adultes (>= 18 ans) : rimégépant 75 mg ODT DIE (max 1/24 h) ou ubrogépant 50–100 mg PO PRN (2e dose >= 2 h après, max 200 mg/24 h) | Crise aiguë lorsque triptans contre-indiqués, inefficaces ou mal tolérés (faible risque de CAM) | Approuvé >= 18 ans seulement; vérifier inhibiteurs/inducteurs puissants CYP3A4/P-gp, insuffisance hépatique/rénale sévère et couverture RAMQ. | `chs-2024-guideline` |
| `first-line` | adult | `Propranolol / Candesartan / Amitriptyline` | PO | Propranolol 40–160 mg/j (divisé ou LA); ou candésartan 8–16 mg PO DIE (utile si HTA); ou amitriptyline 10–50 mg PO HS (utile si insomnie/céphalée de tension) | Titration lente; essai minimal de 8 à 12 semaines à dose cible avant de juger l’efficacité | Propranolol : éviter si asthme/bradycardie et limiter le rizatriptan à 5 mg. Candésartan : contre-indiqué en grossesse. Amitriptyline : effets anticholinergiques. | `chs-portal` |
| `second-line` | adult | `Topiramate` | PO | Débuter à 25 mg PO HS et augmenter de 25 mg/semaine jusqu’à 50–100 mg/jour (divisé BID) | Essai de 8 à 12 semaines à dose cible | Réduire la dose de 50 % si ClCr < 70 mL/min; surveiller paresthésies, ralentissement cognitif et lithiase rénale; tératogène (contraception requise) et baisse l’éthinylestradiol à >= 200 mg/j. | `chs-2024-guideline` |
| `special-population` | adult | `Erenumab / Fremanezumab / Galcanezumab / Atogepant` | SC / PO | Adultes (>= 18 ans) : anticorps anti-CGRP mensuel/trimestriel (SC/IV) ou atogépant 10–60 mg PO DIE après échec/intolérance à >= 2 prophylaxies orales | Évaluer la réponse après 12 semaines (réduction >= 50 % des jours de migraine) | Indiqué >= 18 ans seulement; érénumab : surveiller constipation sévère et HTA nouvelle; éviter en grossesse/allaitement; vérifier autorisation RAMQ. | `chs-2024-guideline` |

#### Follow-Up Plan (2)

- **2 à 4 semaines après ajustement ou retrait de CAM:** Tolérance de la titration prophylactique, adhésion au sevrage de l’agent surutilisé et tenue du journal. *Si non amélioré:* Ralentir le palier de titration, traiter les nausées ou réviser le plan de pont thérapeutique avec le médecin. *(réf: `chs-portal`)*
- **8 à 12 semaines à dose cible:** Réduction >= 50 % des jours de migraine/mois, baisse d’intensité des crises et prise aiguë < 10 jours/mois. *Si non amélioré:* Changer de classe prophylactique ou référer/documenter l’admissibilité à un anti-CGRP et exclure toute cause secondaire. *(réf: `chs-portal`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `chs-portal` | `Canadian Headache Society` | `2025-01-01` | [Canadian Headache Society Guidelines for Acute and Preventive Migraine Management](https://www.headachesociety.ca) |
| `chs-2024-guideline` | `Canadian Headache Society` | `2024-11-08` | [Canadian Headache Society Guideline for Migraine Prevention (Medrea et al., Can J Neurol Sci 2024)](https://pubmed.ncbi.nlm.nih.gov/39511674/) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-migraine

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-migraine --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-mpoc"></a>
### 8. `chronic-mpoc` — Ajustement thérapeutique de la MPOC stable

*EN Title:* Chronic Stable COPD Pharmacotherapy Adjustment

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-mpoc` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | pneumologie, geriatrie, immunisation |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from 2023 Canadian Thoracic Society (CTS) Stable COPD Pharmacotherapy Guidelines, INSPQ Protocole d'immunisation du Québec (PIQ), Health Canada DPD monographs, and OPQ Bill 67 framework. |

- **Summary (FR):** Démarche structurée pour évaluer la dyspnée sur l’échelle mMRC (0 à 4) et le risque d’exacerbation aiguë de MPOC (EAMPOC), repérer les signes de défaillance respiratoire nécessitant le 911, optimiser la bronchodilatation (AMPA/BALA, double thérapie ou trithérapie selon le risque d’EAMPOC SCT 2023; éosinophiles selon GOLD), éviter les CSI en monothérapie, revoir les vaccins du PIQ et remettre un plan d’action.
- **Summary (EN):** Structured pathway to grade dyspnea via the mMRC scale (0–4) and AECOPD risk, triage respiratory failure requiring 911, optimize bronchodilation (LAMA/LABA, dual therapy, or triple therapy by 2023 CTS risk/dyspnea; eosinophils per GOLD), eliminate ICS monotherapy, review PIQ vaccines, and provide an AECOPD action plan.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de dyspnée sévère au repos, cyanose, confusion ou somnolence évoquant une hypercapnie, tirage marqué, hémoptysie ou signes de décompensation cardiaque droite aiguë.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture en cas d’augmentation modérée des expectorations ou de l’essoufflement sans signe de détresse vitale.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le projet de loi 67 et les normes de l’OPQ, le pharmacien peut réévaluer une MPOC déjà confirmée par spirométrie chez un patient cliniquement stable, optimiser la bronchodilatation d’entretien ou la trithérapie selon le profil SCT, soutenir la cessation tabagique et administrer les vaccins indiqués selon le PIQ.
- **Prérequis (`spirometry-confirmed-copd`):** Diagnostic de MPOC confirmé par un prescripteur autorisé avec rapport VEMS/CVF post-bronchodilatateur < 0,70 documenté. *(réf: `cts-copd`)*
- **Prérequis (`stable-non-acute-status`):** Absence de décompensation respiratoire aiguë et validation de l’adéquation du dispositif d’inhalation au débit inspiratoire du patient. *(réf: `opq-pl67`)*
- **Exclusion légale (`unconfirmed-copd-diagnosis`):** Dyspnée chronique ou toux du fumeur sans spirométrie confirmant la MPOC — référer au médecin pour diagnostic différentiel. *(réf: `opq-pl67`)*
- **Exclusion légale (`refractory-exacerbations-on-triple`):** Exacerbations fréquentes persistant sous trithérapie AMPA+BALA+CSI ou nécessité d’oxygénothérapie/biologique — suivi pneumologique requis. *(réf: `cts-copd`)*
- **Exclusion légale (`pediatric-or-early-onset-differential`):** Âge < 18 ans (MPOC exclue) ou début < 40 ans sans bilan différentiel (asthme, bronchectasies, déficit en alpha-1 antitrypsine) — évaluation médicale requise. *(réf: `gold-copd`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `copd-acute-respiratory-failure-911` | `urgent-911` | Insuffisance respiratoire aiguë ou hypercapnie suspectée (dyspnée au repos, cyanose, somnolence/confusion) — appeler le 911. | `cts-copd` |
| `copd-hemoptysis-cor-pulmonale-911` | `urgent-911` | Hémoptysie, douleur thoracique aiguë ou décompensation cardiaque droite — urgence 911. | `cts-copd` |
| `unconfirmed-copd-spirometry` | `refer-md-72h` | Absence de confirmation spirométrique — évaluation médicale et spirométrie requises. | `opq-pl67` |
| `ics-monotherapy-contraindicated` | `pharmacist-caution` | Monothérapie par CSI à éviter dans la MPOC (risque accru de pneumonie sans bénéfice bronchodilatateur isolé). | `cts-copd` |
| `lama-glaucoma-prostate-caution` | `pharmacist-caution` | Prudence avec les AMPA en cas de glaucome à angle fermé ou d’HBP symptomatique — éviter tout contact oculaire et surveiller la miction. | `health-canada-dpd` |
| `pediatric-copd-exclusion` | `refer-md-72h` | Âge < 18 ans : diagnostic de MPOC exclu (traitements MPOC non approuvés < 18 ans) — orientation médicale pour asthme ou autre pathologie respiratoire. | `health-canada-dpd` |
| `early-onset-copd-aat-check` | `pharmacist-caution` | MPOC chez un adulte < 40 ans : vérifier le diagnostic différentiel (asthme, bronchectasies) et documenter le dépistage du déficit en alpha-1 antitrypsine. | `gold-copd` |
| `low-eosinophils-gold-caution` | `pharmacist-caution` | Éosinophiles documentés < 100 cellules/µL : selon GOLD, réponse limitée au CSI et risque accru de pneumonie; la SCT 2023 ne restreint pas la trithérapie en haut risque d’EAMPOC. | `gold-copd` |

#### Clinical Calculators (2)

- **`mmrc-dyspnea-scale` — Échelle de dyspnée mMRC (0 à 4)** (4 items, 2 risk bands) *(réf: `cts-copd`)*
- **`aecopd-exacerbation-risk` — Stratification du risque d’exacerbation (EAMPOC)** (2 items, 2 risk bands) *(réf: `cts-copd`)*

#### Decision Tree Outcomes (12)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — Défaillance respiratoire / EAMPOC grave | Signes de détresse vitale, d’hypercapnie, d’hémoptysie ou de décompensation cardiaque droite aiguë. | `cts-copd` |
| 20 | `refer-md-72h` | Référence médicale — Confirmation spirométrique requise | Un diagnostic confirmé par spirométrie est requis pour ajuster la pharmacothérapie chronique de la MPOC sous le PL 67. | `opq-pl67` |
| 22 | `refer-md-72h` | Exclusion pédiatrique (< 18 ans) — Référence médicale requise | La MPOC et les associations inhalées AMPA/BALA/CSI ne sont pas établies chez les moins de 18 ans; référer au médecin pour explorer un asthme ou une autre atteinte respiratoire. | `health-canada-dpd` |
| 30 | `adjust-therapy` | Cesser la monothérapie par CSI et passer à la bronchodilatation SCT | La monothérapie par CSI est déconseillée dans la MPOC; substituer pour AMPA+BALA (ou trithérapie si haut risque d’EAMPOC). | `cts-copd` |
| 35 | `refer-specialist` | Référence pneumologique — EAMPOC persistantes sous trithérapie | Exacerbations répétées malgré AMPA+BALA+CSI : évaluer les adjuvants spécialisés (azithromycine, roflumilast, réadaptation ou biologique). | `cts-copd` |
| 40 | `adjust-therapy` | Passer à la trithérapie AMPA + BALA + CSI (haut risque d’EAMPOC selon SCT 2023) | >= 2 EAMPOC modérées ou >= 1 hospitalisation/an : la SCT 2023 recommande la trithérapie (indépendamment des éosinophiles, surtout si mMRC >= 2); GOLD appuie le CSI si éosinophiles >= 300. | `cts-copd` |
| 50 | `adjust-therapy` | Amorcer ou majorer vers la double bronchodilatation AMPA + BALA (mMRC >= 2) | Symptômes importants (mMRC >= 2) avec faible risque d’EAMPOC : la double bronchodilatation améliore dyspnée et tolérance à l’effort. | `cts-copd` |
| 55 | `refer-specialist` | Dyspnée persistante (mMRC >= 2) sous AMPA + BALA sans EAMPOC — Vérifier dispositif, réadaptation et comorbidités | Un patient déjà sous AMPA+BALA avec mMRC >= 2 et risque EAMPOC = 0 n’est pas optimalement maîtrisé : vérifier technique/débit inspiratoire/changement de molécule, réadaptation pulmonaire, comorbidités (IC, anémie, apnée) et référer. | `cts-copd` |
| 60 | `initiate-therapy` | Amorcer un entretien par AMPA ou BALA (mMRC 0–1, faible risque) | MPOC à faible fardeau symptomatique et faible risque sans bronchodilatateur longue action : amorcer un AMPA (ou BALA) plus secours PRN. | `cts-copd` |
| 65 | `refer-md-72h` | MPOC < 40 ans — Vérifier diagnostic différentiel et déficit en alpha-1 antitrypsine | Une MPOC avant 40 ans impose de confirmer l’exclusion d’un asthme ou de bronchectasies et de documenter un dosage de l’alpha-1 antitrypsine auprès du médecin. | `gold-copd` |
| 70 | `observation-supportive` | Compléter cessation tabagique, technique d’inhalation, vaccins PIQ et plan d’action | Thérapie inhalée conforme; optimiser l’arrêt tabagique, la vaccination respiratoire (PIQ), la technique d’inhalation et le plan d’action EAMPOC. | `inspq-piq` |
| 90 | `observation-supportive` | MPOC stable et optimale — poursuivre l’entretien et le suivi périodique | Traitement conforme aux lignes directrices SCT, technique validée, vaccination PIQ à jour et plan d’action en place. | `cts-copd` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Tiotropium / Umeclidinium / Glycopyrronium` | Inhalation | Tiotropium 18 mcg 1 caps inh DIE (ou 2,5 mcg 2 inh Respimat DIE) ou uméclidinium 62,5 mcg 1 inh DIE | Entretien chronique quotidien | Prudence si glaucome à angle fermé ou rétention urinaire/HBP; éviter tout contact oculaire et ne pas combiner avec un AMCA régulier. | `cts-copd` |
| `first-line` | all | `Umeclidinium / Vilanterol or Tiotropium / Olodaterol` | Inhalation | Uméclidinium/vilantérol 62,5/25 mcg 1 inh DIE, tiotropium/olodatérol 2,5/2,5 mcg 2 inh DIE ou glycopyrronium/indacatérol 50/110 mcg DIE | Entretien chronique quotidien | Choisir un dispositif adapté au débit inspiratoire du patient; surveiller effets anticholinergiques et tachycardie. | `cts-copd` |
| `second-line` | all | `Fluticasone furoate / Umeclidinium / Vilanterol or Budesonide / Glycopyrronium / Formoterol` | Inhalation | Fluticasone furoate/uméclidinium/vilantérol 100/62,5/25 mcg 1 inh DIE ou budésonide/glycopyrronium/formotérol 160/7,2/5 mcg 2 inh BID | Entretien chronique quotidien (haut risque EAMPOC) | Indiquée en haut risque d’EAMPOC selon la SCT 2023 (indépendamment des éosinophiles; GOLD appuie >= 300 cellules/µL et met en garde si < 100). Surveiller pneumonie, dysphonie et candidose buccale (rincer/recracher). | `cts-copd` |
| `supportive` | all | `Salbutamol` | Inhalation | 100 mcg/inh : 1 à 2 inhalations PRN aux 4–6 h pour soulagement rapide de la dyspnée | Au besoin | Privilégier le BACA seul comme secours lorsque le patient reçoit déjà un AMPA d’entretien (éviter la duplication anticholinergique avec l’ipratropium). | `cts-copd` |
| `special-population` | all | `Nicotine replacement therapy, Varenicline, or Bupropion SR` | Transdermal / PO | TRN combinée (timbre + forme orale PRN) ou varénicline 1 mg PO BID après titration de 7 jours (ou bupropion SR) avec suivi comportemental | 12 semaines (prolongeable au besoin) | L’arrêt tabagique ralentit le déclin du VEMS. Varénicline : ajuster si ClCr < 30 mL/min. Bupropion SR : CONTRE-INDIQUÉ si trouble/antécédent convulsif, trouble alimentaire (boulimie/anorexie), IMAO <= 14 j, sevrage aigu alcool/BZD ou autre bupropion. | `health-canada-dpd` |

#### Follow-Up Plan (3)

- **2 à 4 semaines après modification de dispositif ou post-EAMPOC:** Maîtrise de la technique d’inhalation, tolérance anticholinergique/CSI et diminution du secours PRN. *Si non amélioré:* Adapter le type d’inhalateur ou référer au médecin si dyspnée persistante ou suspicion de surinfection. *(réf: `cts-copd`)*
- **1 à 3 mois:** Amélioration du grade mMRC, réduction des symptômes à l’effort et progression de l’arrêt tabagique. *Si non amélioré:* Réévaluer le palier SCT ou coordonner une consultation médicale/pneumologique. *(réf: `cts-copd`)*
- **Suivi annuel pré-hivernal:** Mise à jour du calendrier vaccinal PIQ, révision du plan d’action écrit et bilan annuel des exacerbations. *Si non amélioré:* Référer en médecine ou pneumologie en cas de déclin fonctionnel ou d’EAMPOC répétées. *(réf: `inspq-piq`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cts-copd` | `Société canadienne de thoracologie (CTS)` | `2023-09-01` | [2023 Canadian Thoracic Society Guideline on Pharmacotherapy in Patients with Stable COPD](https://cts-sct.ca/guidelines) |
| `gold-copd` | `GOLD` | `2025-01-01` | [Global Strategy for the Diagnosis, Management, and Prevention of COPD](https://goldcopd.org/) |
| `inspq-piq` | `INSPQ` | `2025-09-01` | [Protocole d’immunisation du Québec (PIQ) — Populations avec maladies respiratoires chroniques](https://www.inspq.qc.ca/publications/protocole-d-immunisation-du-quebec-piq) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies AMPA, BALA et CSI](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-mpoc

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-mpoc --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-chronic-tdah"></a>
### 9. `chronic-tdah` — Ajustement et suivi du traitement du TDAH

*EN Title:* ADHD Pharmacotherapy Adjustment and Monitoring

| Attribute | Value |
|---|---|
| **Protocol ID** | `chronic-tdah` |
| **Framework / Category** | `chronic-adjustment` / `chronic-care` |
| **Clinical Domains** | sante-mentale, neurodeveloppement, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CADDRA Canadian ADHD Practice Guidelines (4.1e ed.), Health Canada DPD monographs (stimulants, atomoxetine, guanfacine XR), and OPQ Bill 67 practice framework. |

- **Summary (FR):** Démarche clinique pour sécuriser le suivi et l’ajustement du TDAH chez l’enfant (>= 6 ans), l’adolescent et l’adulte selon CADDRA : triage des urgences psychiatriques et cardiaques (911), dépistage des contre-indications, surveillance de la TA/FC et de la croissance pédiatrique, choix entre stimulants longue action et non-stimulants (atomoxétine, guanfacine XR) et suivi aux 2–4 semaines.
- **Summary (EN):** Clinical pathway for safe ADHD therapy adjustment and monitoring in children (>= 6 years), adolescents, and adults per CADDRA: triage of psychiatric and cardiac emergencies (911), contraindication screening, BP/HR and pediatric growth monitoring, long-acting stimulants vs non-stimulants (atomoxetine, guanfacine XR), and 2–4 week titration review.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence d’idéations suicidaires avec intention ou risque d’automutilation, de psychose ou manie aiguë, de douleur thoracique à l’effort, de syncope inexpliquée ou d’arythmie soutenue.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un soutien psychosocial ou un triage infirmier rapide hors des heures d’ouverture en l’absence de menace immédiate.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous le PL 67 (décret 1340-2026) et le Règlement sur les substances désignées (fédéral), le pharmacien peut prolonger, ajuster ou adapter un traitement déjà prescrit pour un TDAH diagnostiqué, mais NE peut PAS amorcer de novo un stimulant de l’annexe I sans ordonnance d’un prescripteur.
- **Prérequis (`confirmed-adhd-diagnosis-age-6`):** Diagnostic de TDAH établi par un clinicien autorisé chez un patient âgé de 6 ans ou plus. *(réf: `caddra-adhd`)*
- **Prérequis (`baseline-vitals-and-cardiac-screen`):** Tension artérielle, fréquence cardiaque au repos, poids/taille pédiatriques et dépistage des antécédents cardiovasculaires et IMAO documentés. *(réf: `caddra-adhd`)*
- **Exclusion légale (`undiagnosed-or-under-6`):** Enfant de moins de 6 ans ou absence de diagnostic formel de TDAH — orientation médicale/psychiatrique requise (interventions comportementales en premier lieu chez les < 6 ans). *(réf: `caddra-adhd`)*
- **Exclusion légale (`contraindicated-cardiac-or-pregnancy`):** Cardiopathie structurelle, HTA sévère, glaucome à angle fermé, prise d’IMAO dans les 14 jours ou grossesse/allaitement exigeant une décision médicale partagée spécialisée. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`de-novo-schedule-1-initiation`):** Amorce de novo d’un stimulant de l’annexe I sans ordonnance préalable — exclue en vertu du Règlement sur les substances désignées (fédéral) et du PL 67 / décret 1340-2026 (coordonner avec le prescripteur). *(réf: `federal-csr`)*

#### Red Flags (14)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `suicidal-ideation-emergency` | `urgent-911` | Idéations suicidaires actives ou risque d’automutilation — intervention de crise immédiate / 911. | `caddra-adhd` |
| `acute-psychosis-or-mania-911` | `urgent-911` | Psychose aiguë ou manie émergente — suspendre le stimulant et diriger vers l’urgence / 911. | `caddra-adhd` |
| `cardiac-exertional-emergency` | `urgent-911` | Douleur thoracique à l’effort, syncope ou arythmie suspectée — suspendre le traitement et appeler le 911. | `caddra-adhd` |
| `atomoxetine-hepatotoxicity-alert` | `refer-md-same-day` | Suspicion de toxicité hépatique sous atomoxétine (ictère, urines foncées, douleur QSD) — cesser immédiatement et référer le jour même. | `health-canada-dpd` |
| `guanfacine-abrupt-rebound-htn` | `refer-md-same-day` | Arrêt brusque de guanfacine XR : risque d’hypertension rebond et d’encéphalopathie hypertensive — évaluation urgente et sevrage graduel requis. | `health-canada-dpd` |
| `contraindicated-cardiac-glaucoma-maoi` | `refer-md-same-day` | Contre-indication majeure présente (cardiopathie structurelle, IMAO <= 14 j, glaucome à angle fermé, HTA sévère) — avis médical le jour même. | `health-canada-dpd` |
| `severe-bp-elevation` | `refer-md-same-day` | Tension artérielle systolique >= 160 mmHg (ou >= 130–140 mmHg si <= 17 ans) — suspendre toute majoration et référer pour évaluation médicale urgente. | `hypertension-canada` |
| `pediatric-or-stage1-bp-caution` | `pharmacist-caution` | PAS 130–159 mmHg : seuil d’HTA ajusté à l’âge chez les <= 17 ans (>= 130–140 mmHg) ou HTA non maîtrisée chez l’adulte (>= 140 mmHg) — recontrôler au repos et suspendre la titration. | `hypertension-canada` |
| `resting-tachycardia-severe` | `refer-md-same-day` | Tachycardie marquée au repos (FC >= 120 bpm) — suspendre toute majoration de stimulant et référer pour évaluation cardiovasculaire le jour même. | `caddra-adhd` |
| `resting-tachycardia-caution` | `pharmacist-caution` | Fréquence cardiaque élevée au repos (110–119 bpm) — confirmer au calme selon les normes pédiatriques/adultes et éviter toute augmentation de stimulant si persistante. | `caddra-adhd` |
| `resting-bradycardia-guanfacine` | `refer-md-same-day` | Bradycardie au repos (< 50 bpm; alerte critique sous guanfacine XR) — vérifier étourdissements/hypotension, ne pas cesser la guanfacine brusquement et référer le jour même. | `health-canada-dpd` |
| `pediatric-growth-deceleration` | `refer-md-72h` | Ralentissement de la croissance staturo-pondérale pédiatrique — réévaluation médicale, nutritionnelle et posologique requise. | `caddra-adhd` |
| `pregnancy-lactation-adhd-planning` | `refer-md-72h` | Grossesse ou allaitement — planification thérapeutique partagée avec le médecin traitant ou spécialiste requise. | `caddra-adhd` |
| `unconfirmed-adhd-diagnosis` | `refer-md-72h` | Absence de diagnostic formel de TDAH — évaluation clinique complète requise avant traitement. | `opq-pl67` |

#### Decision Tree Outcomes (11)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — Crise psychiatrique ou alerte cardiovasculaire | Présence d’idéations suicidaires, de psychose/manie aiguë ou de symptômes cardiaques à l’effort exigeant une prise en charge urgente. | `caddra-adhd` |
| 20 | `refer-md-same-day` | Référence médicale le jour même — Contre-indication, toxicité ou alerte TA/FC critique | Contre-indication cardiaque/IMAO/glaucome, suspicion d’hépatotoxicité à l’atomoxétine, TAS >= 160 mmHg, FC >= 120 bpm ou < 50 bpm (guanfacine), ou arrêt brusque de guanfacine XR. | `health-canada-dpd` |
| 22 | `refer-md-same-day` | HTA sévère ajustée à l’âge (<= 17 ans, PAS >= 140 mmHg) — Suspendre titration et référer le jour même | Chez l’enfant ou l’adolescent (<= 17 ans), une PAS >= 140 mmHg correspond à une HTA de stade 2 : ne pas majorer le stimulant et coordonner une évaluation médicale le jour même. | `hypertension-canada` |
| 24 | `refer-md-72h` | TA élevée ajustée à l’âge (<= 17 ans, PAS >= 130 mmHg) — Suspendre majoration et réévaluer | Chez <= 17 ans, une PAS >= 130 mmHg dépasse les seuils pédiatriques/adolescents : recontrôler avec brassard adapté, suspendre la hausse du stimulant et aviser le médecin. | `hypertension-canada` |
| 25 | `refer-md-72h` | HTA adulte non maîtrisée (PAS >= 140 mmHg) — Différer l’augmentation de stimulant | Chez l’adulte (>= 18 ans) avec PAS >= 140 mmHg, valider la TA au repos et coordonner la prise en charge tensionnelle avec le médecin avant toute majoration de stimulant. | `hypertension-canada` |
| 26 | `refer-md-72h` | Tachycardie au repos (FC >= 110 bpm) — Vérifier au calme et différer la titration | Une fréquence cardiaque au repos >= 110 bpm justifie une reprise au calme (selon l’âge pédiatrique/adulte), le report de toute hausse posologique et un avis médical. | `caddra-adhd` |
| 30 | `refer-md-72h` | Référence médicale — Diagnostic requis ou enfant < 6 ans | Sous 6 ans, les thérapies comportementales priment et la pharmacothérapie relève d’une expertise spécialisée; l’ajustement PL 67 requiert un diagnostic établi. | `caddra-adhd` |
| 40 | `refer-specialist` | Planification médicale partagée — Grossesse/allaitement ou croissance pédiatrique | La grossesse, l’allaitement et le ralentissement staturo-pondéral chez l’enfant exigent une coordination médicale étroite. | `caddra-adhd` |
| 50 | `adjust-therapy` | Ajuster ou adapter le traitement déjà prescrit (dose, horaire ou forme) | TDAH diagnostiqué avec paramètres TA/FC sécuritaires et couverture insuffisante ou tolérance sous-optimale : ajuster dans les limites du Règlement fédéral (CSR) et du PL 67 / décret 1340-2026 avec suivi aux 2–4 semaines. | `caddra-adhd` |
| 60 | `refer-md-72h` | Coordination avec le prescripteur pour amorce — Aucune amorce de novo de stimulant par le pharmacien | Sous le Règlement sur les substances désignées (fédéral) et le PL 67 / décret 1340-2026 (2026-12-09), le pharmacien peut prolonger/ajuster un stimulant déjà prescrit, mais PAS l’amorcer de novo sans ordonnance médicale; référer pour amorce (CADDRA : stimulant LA en 1re ligne). | `federal-csr` |
| 90 | `observation-supportive` | TDAH maîtrisé — Poursuivre la thérapie, mesures non pharmacologiques et suivi TA/FC | Efficacité adéquate, signes vitaux et croissance stables; maintenir le traitement, optimiser l’alimentation/sommeil et planifier le suivi. | `caddra-adhd` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Methylphenidate (OROS / ER / MLR)` | PO | OROS : amorcer 18 mg PO DIE le matin (MLR : 10–20 mg DIE); ajuster par paliers hebdomadaires de 10–18 mg selon réponse et tolérance | Traitement chronique continu (revue titration aux 2–4 sem.) | Contre-indiqué avec IMAO (<= 14 j), glaucome, HTA sévère, cardiopathie symptomatique et sténose GI sévère (OROS). Surveiller TA, FC, appétit, sommeil et croissance. | `caddra-adhd` |
| `first-line` | all | `Lisdexamfetamine` | PO | Amorcer 20 à 30 mg PO DIE le matin; augmenter par paliers de 10–20 mg à intervalles >= 7 jours | Traitement chronique continu | Promédicament longue durée; mêmes contre-indications IMAO (<= 14 j)/cardiaques/glaucome. Insuffisance rénale sévère (ClCr 15–29 mL/min) : max 50 mg/j; dialyse / ClCr < 15 : réduire à max 30 mg/j (non dialysable). Surveiller TA/FC, poids et humeur. | `health-canada-dpd` |
| `first-line` | all | `Mixed amphetamine salts XR` | PO | Enfant : amorcer 5–10 mg PO DIE le matin; adulte : 10–20 mg PO DIE le matin; augmenter de 5–10 mg/semaine selon besoin | Traitement chronique continu | Éviter les jus acides ou fortes doses de vitamine C autour de la prise (diminuent l’absorption); dépister IMAO, glaucome et troubles cardiovasculaires. | `caddra-adhd` |
| `second-line` | all | `Atomoxetine` | PO | Amorcer à 0,5 mg/kg/jour (ou 40 mg/j si >= 70 kg) x >= 7 jours, puis viser 1,2 mg/kg/jour (ou 80 mg/j) DIE ou divisé BID | Traitement chronique continu (plein effet en 4–8 semaines) | CONTRE-INDIQUÉ avec IMAO (<= 14 j) et glaucome à angle fermé. Réduire la dose à 50 % (Child-Pugh B) ou 25 % (Child-Pugh C) et avec inhibiteurs du CYP2D6 (fluoxétine/paroxétine/bupropion). Alertes Santé Canada : suicidalité précoce et hépatotoxicité grave. | `health-canada-dpd` |
| `second-line` | pediatric | `Guanfacine extended-release` | PO | Amorcer 1 mg PO DIE (matin ou soir); augmenter d’au plus 1 mg/semaine selon la réponse (monothérapie ou ajout au stimulant de 6 à 17 ans) | Traitement chronique continu (avaler entier sans repas riche en gras) | Réduire la dose de 50 % avec inhibiteur puissant/modéré du CYP3A4; ajuster à la hausse si inducteur du CYP3A4 (réduire à l’arrêt) et réduire en insuffisance rénale ou hépatique. Surveiller sédation/bradycardie/hypotension; NE JAMAIS cesser brusquement (sevrage <= 1 mg/3–7 j). | `health-canada-dpd` |

#### Follow-Up Plan (3)

- **2 à 4 semaines après amorce ou ajustement de dose:** Amélioration fonctionnelle durant les heures cibles, TA/FC stables, appétit/sommeil gérables et absence d’idées suicidaires ou de sédation excessive. *Si non amélioré:* Ajuster l’horaire, optimiser la dose ou changer de formulation/classe en coordination avec le prescripteur. *(réf: `caddra-adhd`)*
- **Tous les 3 à 6 mois en entretien stable:** Maintien de la courbe de croissance pédiatrique, stabilité cardiovasculaire, observance et absence de mésusage ou de signes hépatiques sous atomoxétine. *Si non amélioré:* Référer au médecin ou spécialiste pour réévaluer le schéma ou explorer les comorbidités (anxiété, dépression, tics). *(réf: `caddra-adhd`)*
- **Révision annuelle globale:** Pertinence continue du traitement, bilan cardiovasculaire annuel et réévaluation fonctionnelle scolaire ou professionnelle. *Si non amélioré:* Planifier une consultation médicale structurée pour révision diagnostique ou transition de soins. *(réf: `caddra-adhd`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `caddra-adhd` | `CADDRA` | `2020-01-01` | [Lignes directrices canadiennes sur le TDAH (4.1e éd.) et Guide des traitements pharmacologiques](https://www.caddra.ca/) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies stimulants, atomoxétine et guanfacine XR](https://health-products.canada.ca/dpd-bdpp) |
| `federal-csr` | `Gouvernement du Canada (Justice Laws)` | `2026-10-01` | [Controlled Substances Regulations (SOR/2025-242) — Pharmacist Authorities](https://laws-lois.justice.gc.ca/eng/regulations/SOR-2025-242/index.html) |
| `hypertension-canada` | `Hypertension Canada` | `2025-05-26` | [Hypertension Canada Guidelines (Pediatric & Adult Blood Pressure Thresholds)](https://hypertension.ca/guidelines) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id chronic-tdah

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id chronic-tdah --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---
